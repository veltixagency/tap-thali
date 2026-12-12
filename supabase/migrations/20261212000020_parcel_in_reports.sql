-- =====================================================================
-- 0020 PARCELS IN REPORTS + DAY-END TOTALS
-- * Sales / Today's sales / daily chart / top items now include paid parcels.
-- * New: money by payment method (cash / UPI / card) for tables + parcels.
-- * History lists parcels too (kind = 'parcel', token instead of table).
-- The old functions are kept as *_tables and wrapped, so table numbers stay exact.
-- =====================================================================

alter function public.owner_analytics(date, date) rename to owner_analytics_tables;
alter function public.owner_analytics_tables(date, date) set schema app_private;
alter function public.owner_history(date, date, integer) rename to owner_history_tables;
alter function public.owner_history_tables(date, date, integer) set schema app_private;

create or replace function public.owner_analytics(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
  v_base       jsonb;
  v_p_sales    numeric(12,2);
  v_p_tax      numeric(12,2);
  v_p_sub      numeric(12,2);
  v_p_cost     numeric(12,2);
  v_p_count    integer;
  v_sales      numeric(12,2);
  v_bills      integer;
begin
  v_base := app_private.owner_analytics_tables(p_from, p_to); -- also checks: owner only, valid dates
  select s.restaurant_id into v_restaurant from public.staff s
   where s.user_id = (select auth.uid()) and s.role = 'owner';

  -- paid parcel rounds, by the IST day they were paid
  select coalesce(sum(r.total), 0), coalesce(sum(r.tax_total), 0), coalesce(sum(r.subtotal), 0),
         count(distinct r.parcel_id)
    into v_p_sales, v_p_tax, v_p_sub, v_p_count
    from public.parcel_rounds r
   where r.restaurant_id = v_restaurant and r.status = 'paid'
     and app_private.ist_date(r.paid_at) between p_from and p_to;

  select coalesce(sum(mi.cost_price * i.qty), 0) into v_p_cost
    from public.parcel_items i
    join public.parcel_rounds r on r.id = i.round_id and r.status = 'paid'
    left join public.menu_items mi on mi.id = i.menu_item_id
   where r.restaurant_id = v_restaurant and app_private.ist_date(r.paid_at) between p_from and p_to;

  v_sales := (v_base ->> 'sales')::numeric + v_p_sales;
  v_bills := (v_base ->> 'bills')::integer + v_p_count;

  return v_base || jsonb_build_object(
    'table_sales', (v_base ->> 'sales')::numeric,
    'parcel_sales', v_p_sales,
    'parcel_orders', v_p_count,
    'sales', v_sales,
    'bills', v_bills,
    'avg_bill', case when v_bills > 0 then round(v_sales / v_bills, 2) else 0 end,
    'subtotal', (v_base ->> 'subtotal')::numeric + v_p_sub,
    'tax', (v_base ->> 'tax')::numeric + v_p_tax,
    'cost', (v_base ->> 'cost')::numeric + v_p_cost,
    'profit', (v_base ->> 'profit')::numeric + v_p_sub - v_p_cost,
    -- money by payment method (tables + parcels), for the day-end cash count
    'by_method', (
      select jsonb_build_object(
        'cash', coalesce(sum(x.amount) filter (where x.method = 'cash'), 0),
        'upi',  coalesce(sum(x.amount) filter (where x.method = 'upi'), 0),
        'card', coalesce(sum(x.amount) filter (where x.method = 'card'), 0))
      from (
        select p.method, p.amount from public.payments p
          join public.table_sessions ts on ts.id = p.session_id and ts.status = 'paid'
         where p.restaurant_id = v_restaurant and p.reversed_at is null
           and app_private.ist_date(ts.paid_at) between p_from and p_to
        union all
        select r.pay_method, r.total from public.parcel_rounds r
         where r.restaurant_id = v_restaurant and r.status = 'paid'
           and app_private.ist_date(r.paid_at) between p_from and p_to
      ) x),
    'top_items', coalesce((
      select jsonb_agg(jsonb_build_object('name', y.name, 'qty', y.qty, 'sales', y.sales)
                       order by y.qty desc, y.sales desc, y.name)
        from (
          select name, sum(qty) as qty, sum(sales) as sales from (
            select (e ->> 'name') as name, (e ->> 'qty')::numeric as qty, (e ->> 'sales')::numeric as sales
              from jsonb_array_elements(v_base -> 'top_items') e
            union all
            select i.name_snapshot, i.qty, i.line_total
              from public.parcel_items i
              join public.parcel_rounds r on r.id = i.round_id and r.status = 'paid'
             where r.restaurant_id = v_restaurant and app_private.ist_date(r.paid_at) between p_from and p_to
          ) z group by name order by sum(qty) desc, sum(sales) desc, name limit 10) y), '[]'::jsonb),
    'daily', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'sales', d.sales, 'bills', d.bills) order by d.day)
        from (
          select day, sum(sales) as sales, sum(bills) as bills from (
            select (e ->> 'day')::date as day, (e ->> 'sales')::numeric as sales, (e ->> 'bills')::int as bills
              from jsonb_array_elements(v_base -> 'daily') e
            union all
            select app_private.ist_date(r.paid_at), sum(r.total), count(distinct r.parcel_id)
              from public.parcel_rounds r
             where r.restaurant_id = v_restaurant and r.status = 'paid'
               and app_private.ist_date(r.paid_at) between p_from and p_to
             group by 1
          ) z group by day) d), '[]'::jsonb));
end;
$$;

-- History: table bills (as before, kind 'table') + parcels that finished (kind 'parcel').
create or replace function public.owner_history(p_from date, p_to date, p_table_number integer default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
  v_tables     jsonb;
  v_parcels    jsonb := '[]'::jsonb;
begin
  v_tables := app_private.owner_history_tables(p_from, p_to, p_table_number); -- checks staff + dates
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());

  if p_table_number is null then
    select coalesce(jsonb_agg(row_to_json(x)::jsonb), '[]'::jsonb) into v_parcels
      from (
        select p.id, p.token_no as bill_no, null::integer as table_number,
               case when p.paid_total > 0 then 'paid' else 'unpaid_closed' end as status,
               (select coalesce(sum(r.subtotal), 0) from public.parcel_rounds r where r.parcel_id = p.id and r.status = 'paid') as subtotal,
               0 as discount_total,
               (select coalesce(sum(r.tax_total), 0) from public.parcel_rounds r where r.parcel_id = p.id and r.status = 'paid') as tax_total,
               0 as round_off,
               p.paid_total as grand_total, p.created_at as opened_at,
               coalesce(p.handed_at, p.closed_at) as closed_at,
               (select max(r.paid_at) from public.parcel_rounds r where r.parcel_id = p.id) as paid_at,
               p.customer_name as close_note,
               (select string_agg(distinct r.pay_method, '+' order by r.pay_method) from public.parcel_rounds r
                 where r.parcel_id = p.id and r.status = 'paid') as methods,
               (select coalesce(sum(i.qty), 0) from public.parcel_items i
                  join public.parcel_rounds r on r.id = i.round_id and r.status = 'paid'
                 where r.parcel_id = p.id) as item_count,
               'parcel' as kind
          from public.parcels p
         where p.restaurant_id = v_restaurant and p.status in ('handed', 'closed')
           and app_private.ist_date(coalesce(p.handed_at, p.closed_at)) between p_from and p_to
         order by coalesce(p.handed_at, p.closed_at) desc
         limit 1000) x;
  end if;

  return coalesce((
    select jsonb_agg(e order by (e ->> 'closed_at') desc)
      from (select e || jsonb_build_object('kind', coalesce(e ->> 'kind', 'table')) as e
              from jsonb_array_elements(v_tables || v_parcels) e) z), '[]'::jsonb);
end;
$$;

revoke execute on function app_private.owner_analytics_tables(date, date) from public, anon, authenticated;
revoke execute on function app_private.owner_history_tables(date, date, integer) from public, anon, authenticated;
revoke execute on function public.owner_analytics(date, date) from public, anon;
revoke execute on function public.owner_history(date, date, integer) from public, anon;
grant execute on function public.owner_analytics(date, date) to authenticated;
grant execute on function public.owner_history(date, date, integer) to authenticated;
