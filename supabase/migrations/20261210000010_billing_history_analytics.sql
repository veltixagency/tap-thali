-- =====================================================================
-- 0010 BILLING DETAIL, HISTORY, ANALYTICS (step 4)
--  * order_items.cost_snapshot: cost price frozen when the order is placed
--    (profit stays correct even if the owner later edits cost price)
--  * owner_get_session now also returns payments, close note and undo deadline
--  * owner_history(): closed bills by IST date range (+ table filter)
--  * owner_analytics(): all numbers computed in SQL, Asia/Kolkata days and hours
-- =====================================================================

alter table public.order_items
  add column cost_snapshot numeric(10,2) check (cost_snapshot is null or cost_snapshot >= 0);

create or replace function app_private.set_cost_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  select mi.cost_price into new.cost_snapshot from public.menu_items mi where mi.id = new.menu_item_id;
  return new;
end;
$$;
create trigger set_cost_snapshot before insert on public.order_items
  for each row execute function app_private.set_cost_snapshot();

-- Indian calendar day of a timestamp.
create or replace function app_private.ist_date(p_ts timestamptz)
returns date
language sql
immutable
set search_path = ''
as $$
  select (p_ts at time zone 'Asia/Kolkata')::date;
$$;

-- ---------------------------------------------------------------------
-- Table / bill detail for staff (adds payments + undo deadline)
-- ---------------------------------------------------------------------
create or replace function public.owner_get_session(p_session_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
begin
  select * into v_session from public.table_sessions ts where ts.id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_session.restaurant_id, 'any');
  perform app_private.expire_stale_orders(v_session.restaurant_id);
  return app_private.session_bill_json(v_session.id, null, true) || jsonb_build_object(
    'close_note', v_session.close_note,
    'undo_until', case when v_session.status = 'paid' then v_session.paid_at + interval '5 minutes' end,
    'server_time', now(),
    'payments', coalesce((
      select jsonb_agg(jsonb_build_object('id', p.id, 'method', p.method, 'amount', p.amount,
                                          'marked_at', p.marked_at, 'reversed', p.reversed_at is not null)
                       order by p.marked_at)
        from public.payments p where p.session_id = v_session.id), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- History: closed bills (paid / closed unpaid) between two IST dates
-- ---------------------------------------------------------------------
create or replace function public.owner_history(p_from date, p_to date, p_table_number integer default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
begin
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
  if v_restaurant is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;

  return coalesce((
    select jsonb_agg(row_to_json(x)::jsonb order by x.closed_at desc)
      from (
        select ts.id, ts.bill_no, t.number as table_number, ts.status, ts.subtotal, ts.discount_total,
               ts.tax_total, ts.round_off, ts.grand_total, ts.opened_at, ts.closed_at, ts.paid_at,
               ts.close_note,
               (select string_agg(distinct p.method, '+' order by p.method) from public.payments p
                 where p.session_id = ts.id and p.reversed_at is null) as methods,
               (select coalesce(sum(oi.qty), 0) from public.order_items oi
                  join public.orders o on o.id = oi.order_id
                 where o.session_id = ts.id and o.status = 'accepted' and oi.status = 'active') as item_count
          from public.table_sessions ts
          join public.tables t on t.id = ts.table_id
         where ts.restaurant_id = v_restaurant
           and ts.status in ('paid', 'unpaid_closed')
           and app_private.ist_date(ts.closed_at) between p_from and p_to
           and (p_table_number is null or t.number = p_table_number)
         order by ts.closed_at desc
         limit 1000
      ) x), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------
-- Analytics (owner only). Sales = paid bills, by the IST day they were paid.
-- Profit = (items − discount) − cost of items. Tax is not profit (it goes to the government).
-- ---------------------------------------------------------------------
create or replace function public.owner_analytics(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
  v_result     jsonb;
begin
  select s.restaurant_id into v_restaurant from public.staff s
   where s.user_id = (select auth.uid()) and s.role = 'owner';
  if v_restaurant is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;

  with paid as (
    select ts.* from public.table_sessions ts
     where ts.restaurant_id = v_restaurant and ts.status = 'paid'
       and app_private.ist_date(ts.paid_at) between p_from and p_to
  ),
  lines as (
    select oi.*, o.placed_at, p.id as sid
      from paid p
      join public.orders o on o.session_id = p.id and o.status = 'accepted'
      join public.order_items oi on oi.order_id = o.id and oi.status = 'active'
  )
  select jsonb_build_object(
    'from', p_from, 'to', p_to,
    'sales', (select coalesce(sum(grand_total), 0) from paid),
    'bills', (select count(*) from paid),
    'avg_bill', (select coalesce(round(avg(grand_total), 2), 0) from paid),
    'subtotal', (select coalesce(sum(subtotal), 0) from paid),
    'discounts', (select coalesce(sum(discount_total), 0) from paid),
    'tax', (select coalesce(sum(tax_total), 0) from paid),
    'cost', (select coalesce(sum(cost_snapshot * qty), 0) from lines),
    'items_missing_cost', (select count(distinct menu_item_id) from lines where cost_snapshot is null),
    'profit', (select coalesce(sum(subtotal - discount_total), 0) from paid)
              - (select coalesce(sum(cost_snapshot * qty), 0) from lines),
    'rejected_orders', (select count(*) from public.orders o
                         where o.restaurant_id = v_restaurant and o.status = 'rejected'
                           and app_private.ist_date(o.placed_at) between p_from and p_to),
    'unpaid_closes', (select count(*) from public.table_sessions ts
                       where ts.restaurant_id = v_restaurant and ts.status = 'unpaid_closed'
                         and app_private.ist_date(ts.closed_at) between p_from and p_to),
    'unpaid_amount', (select coalesce(sum(grand_total), 0) from public.table_sessions ts
                       where ts.restaurant_id = v_restaurant and ts.status = 'unpaid_closed'
                         and app_private.ist_date(ts.closed_at) between p_from and p_to),
    'by_table', coalesce((select jsonb_agg(jsonb_build_object('table_number', x.number, 'sales', x.sales, 'bills', x.bills)
                                           order by x.sales desc, x.number)
                            from (select t.number, sum(p.grand_total) as sales, count(*) as bills
                                    from paid p join public.tables t on t.id = p.table_id
                                   group by t.number) x), '[]'::jsonb),
    'top_items', coalesce((select jsonb_agg(jsonb_build_object('name', x.name, 'qty', x.qty, 'sales', x.sales)
                                            order by x.qty desc, x.sales desc, x.name)
                             from (select name_snapshot as name, sum(qty) as qty, sum(line_total) as sales
                                     from lines group by name_snapshot
                                     order by sum(qty) desc, sum(line_total) desc, name_snapshot limit 10) x), '[]'::jsonb),
    'hourly', coalesce((select jsonb_agg(jsonb_build_object('hour', x.h, 'orders', x.n) order by x.h)
                          from (select extract(hour from o.placed_at at time zone 'Asia/Kolkata')::int as h, count(*) as n
                                  from paid p join public.orders o on o.session_id = p.id and o.status = 'accepted'
                                 group by 1) x), '[]'::jsonb),
    'daily', coalesce((select jsonb_agg(jsonb_build_object('day', x.d, 'sales', x.sales, 'bills', x.bills) order by x.d)
                         from (select app_private.ist_date(paid_at) as d, sum(grand_total) as sales, count(*) as bills
                                 from paid group by 1) x), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

revoke execute on function public.owner_history(date, date, integer) from public, anon, authenticated;
revoke execute on function public.owner_analytics(date, date) from public, anon, authenticated;
revoke execute on function public.owner_get_session(uuid) from public, anon, authenticated;
revoke execute on function app_private.set_cost_snapshot() from public, anon, authenticated;
revoke execute on function app_private.ist_date(timestamptz) from public, anon, authenticated;
grant execute on function public.owner_history(date, date, integer) to authenticated;
grant execute on function public.owner_analytics(date, date) to authenticated;
grant execute on function public.owner_get_session(uuid) to authenticated;
