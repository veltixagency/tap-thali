-- =====================================================================
-- 0003 BUSINESS HELPERS (private, not callable from the app)
-- Bill maths, expiry, staff permission checks, geo distance.
-- Errors are raised as short UPPER_CASE codes; the frontend maps them to
-- friendly text, so no SQL details ever reach a user.
-- =====================================================================

-- Staff permission gate used by every owner_* function.
-- p_need: 'any' | 'owner' | 'discount' | 'payment'
create or replace function app_private.require_staff(p_restaurant_id uuid, p_need text default 'any')
returns public.staff
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_staff public.staff;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  select * into v_staff from public.staff s
   where s.restaurant_id = p_restaurant_id and s.user_id = (select auth.uid());
  if not found then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if (p_need = 'owner' and v_staff.role <> 'owner')
     or (p_need = 'discount' and v_staff.role <> 'owner' and not v_staff.can_discount)
     or (p_need = 'payment' and v_staff.role <> 'owner' and not v_staff.can_mark_paid) then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  return v_staff;
end;
$$;

-- Is the restaurant allowed to take orders right now?
create or replace function app_private.restaurant_is_live(p_restaurant public.restaurants)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_restaurant.is_active
     and (p_restaurant.plan_expires_at is null or p_restaurant.plan_expires_at > now());
$$;

-- Distance in metres between two points (haversine).
create or replace function app_private.distance_m(lat1 double precision, lng1 double precision,
                                                  lat2 double precision, lng2 double precision)
returns integer
language sql
immutable
set search_path = ''
as $$
  select round(2 * 6371000 * asin(sqrt(
           power(sin(radians(lat2 - lat1) / 2), 2)
           + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2))))::integer;
$$;

-- A session that has no pending and no accepted rounds left is cancelled,
-- so the table becomes free again (e.g. first round rejected or expired).
create or replace function app_private.cancel_session_if_empty(p_session_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.table_sessions ts
     set status = 'cancelled', closed_at = now()
   where ts.id = p_session_id
     and ts.status = 'open'
     and not exists (select 1 from public.orders o
                      where o.session_id = ts.id and o.status in ('pending', 'accepted'));
end;
$$;

-- Pending rounds older than 10 minutes become 'expired'.
create or replace function app_private.expire_stale_orders(p_restaurant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
begin
  for v_session in
    update public.orders o
       set status = 'expired'
     where o.restaurant_id = p_restaurant_id and o.status = 'pending' and o.expires_at <= now()
    returning o.session_id
  loop
    perform app_private.cancel_session_if_empty(v_session);
  end loop;
end;
$$;

-- THE bill calculation. The only place totals are computed.
create or replace function app_private.recalculate_session_total(p_session_id uuid)
returns public.table_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session   public.table_sessions;
  v_tax_pct   numeric;
  v_subtotal  numeric(12,2);
  v_discount  numeric(12,2);
  v_tax       numeric(12,2);
  v_raw       numeric(12,2);
  v_grand     numeric(12,2);
begin
  select r.tax_percent into v_tax_pct
    from public.table_sessions ts join public.restaurants r on r.id = ts.restaurant_id
   where ts.id = p_session_id;

  select coalesce(sum(oi.line_total), 0) into v_subtotal
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
   where o.session_id = p_session_id and o.status = 'accepted' and oi.status = 'active';

  select coalesce(sum(
           case when d.type = 'flat' then least(d.value, base.amount)
                else round(base.amount * d.value / 100, 2) end), 0)
    into v_discount
    from public.discounts d
    cross join lateral (
      select case
               when d.order_item_id is null then v_subtotal
               else coalesce((select oi.line_total from public.order_items oi
                               join public.orders o on o.id = oi.order_id
                              where oi.id = d.order_item_id and oi.status = 'active'
                                and o.status = 'accepted'), 0)
             end as amount
    ) base
   where d.session_id = p_session_id and d.removed_at is null;

  v_discount := least(v_discount, v_subtotal);
  v_tax      := round((v_subtotal - v_discount) * v_tax_pct / 100, 2);
  v_raw      := v_subtotal - v_discount + v_tax;
  v_grand    := round(v_raw, 0);

  update public.table_sessions ts
     set subtotal = v_subtotal, discount_total = v_discount, tax_total = v_tax,
         round_off = v_grand - v_raw, grand_total = v_grand
   where ts.id = p_session_id
  returning * into v_session;

  return v_session;
end;
$$;

-- Uncapped sum of discounts, used to refuse a discount bigger than the bill.
create or replace function app_private.discount_requested_total(p_session_id uuid)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(case when d.type = 'flat' then d.value
                           else round(ts.subtotal * d.value / 100, 2) end), 0)
    from public.discounts d
    join public.table_sessions ts on ts.id = d.session_id
   where d.session_id = p_session_id and d.removed_at is null and d.order_item_id is null;
$$;

-- Bill as JSON (shared by the customer and owner views).
create or replace function app_private.session_bill_json(p_session_id uuid, p_viewer uuid, p_for_staff boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', ts.id,
    'status', ts.status,
    'bill_no', ts.bill_no,
    'table_number', t.number,
    'subtotal', ts.subtotal,
    'discount_total', ts.discount_total,
    'tax_total', ts.tax_total,
    'round_off', ts.round_off,
    'grand_total', ts.grand_total,
    'opened_at', ts.opened_at,
    'bill_requested_at', ts.bill_requested_at,
    'paid_at', ts.paid_at,
    'closed_at', ts.closed_at,
    'rounds', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id,
               'round_no', o.round_no,
               'status', o.status,
               'is_mine', o.device_user_id = p_viewer,
               'customer_name', case when p_for_staff or o.device_user_id = p_viewer then o.customer_name end,
               'note', case when p_for_staff or o.device_user_id = p_viewer then o.note end,
               'reject_reason', o.reject_reason,
               'placed_at', o.placed_at,
               'expires_at', o.expires_at,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', oi.id,
                          'name', oi.name_snapshot,
                          'qty', oi.qty,
                          'unit_price', oi.unit_price_snapshot,
                          'modifiers', oi.modifiers_snapshot,
                          'line_total', oi.line_total,
                          'status', oi.status) order by oi.created_at, oi.id)
                   from public.order_items oi where oi.order_id = o.id), '[]'::jsonb)
             ) order by o.round_no)
        from public.orders o where o.session_id = ts.id), '[]'::jsonb),
    'discounts', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id, 'type', d.type, 'value', d.value,
               'order_item_id', d.order_item_id,
               'reason', case when p_for_staff then d.reason end) order by d.created_at)
        from public.discounts d where d.session_id = ts.id and d.removed_at is null), '[]'::jsonb),
    'upi', case when ts.status in ('bill_requested', 'open') and r.upi_id is not null and ts.grand_total > 0 then
             jsonb_build_object('upi_id', r.upi_id, 'payee_name', coalesce(r.upi_payee_name, r.name),
                                'amount', ts.grand_total,
                                'note', 'Table ' || t.number || ' - Bill #' || ts.bill_no)
           end
  )
  from public.table_sessions ts
  join public.tables t on t.id = ts.table_id
  join public.restaurants r on r.id = ts.restaurant_id
  where ts.id = p_session_id;
$$;
