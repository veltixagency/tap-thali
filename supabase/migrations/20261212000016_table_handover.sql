-- =====================================================================
-- 0016 TABLE HANDOVER
-- 1. Bill lock: after "Ask for bill" no new order joins the bill by surprise.
--    A guest on the bill taps "Order more" to unlock it.
-- 2. Counter: staff can move a bill to the counter. The table is free at once
--    for new guests; the old bill waits under "Pending payments".
-- 3. Table move: staff can move a running bill to another free table.
-- 4. A new phone scanning a busy table is told so (see customer_get_my_session).
-- =====================================================================

alter table public.table_sessions drop constraint if exists table_sessions_status_check;
alter table public.table_sessions add constraint table_sessions_status_check
  check (status in ('open', 'bill_requested', 'at_counter', 'paid', 'unpaid_closed', 'cancelled'));
alter table public.table_sessions
  add column if not exists counter_at timestamptz,
  add column if not exists moved_from_table_id uuid references public.tables (id) on delete set null,
  add column if not exists moved_at timestamptz;
create index if not exists table_sessions_counter on public.table_sessions (restaurant_id)
  where status = 'at_counter';

-- ---------------------------------------------------------------------
-- Which running bill does this phone use when it scans this table?
-- 1. the table's own running bill, else
-- 2. a running bill this phone is on that staff moved AWAY from this table.
-- p_member_only: only return a bill this phone is already on.
-- Returns a row with id = null when there is none. Locks the row.
-- ---------------------------------------------------------------------
create or replace function app_private.session_for_device(p_table_id uuid, p_uid uuid, p_member_only boolean default false)
returns public.table_sessions
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
begin
  select ts.* into v_session from public.table_sessions ts
   where ts.table_id = p_table_id and ts.status in ('open', 'bill_requested')
     and (not p_member_only or exists (select 1 from public.session_devices sd
                                        where sd.session_id = ts.id and sd.device_user_id = p_uid))
   for update;
  if found then
    return v_session;
  end if;
  select ts.* into v_session from public.table_sessions ts
    join public.session_devices sd on sd.session_id = ts.id and sd.device_user_id = p_uid
   where ts.moved_from_table_id = p_table_id and ts.status in ('open', 'bill_requested')
   order by ts.moved_at desc
   limit 1
   for update of ts;
  return v_session;
end;
$$;

create or replace function public.customer_place_order(
  p_qr_token        text,
  p_items           jsonb,
  p_idempotency_key text,
  p_customer_name   text default null,
  p_note            text default null,
  p_lat             double precision default null,
  p_lng             double precision default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_existing  public.orders;
  v_table     public.tables;
  v_rest      public.restaurants;
  v_session   public.table_sessions;
  v_order_id  uuid;
  v_round     integer;
  v_bill_no   integer;
  v_geo       text := 'unknown';
  v_dist      integer;
  v_name      text := nullif(btrim(p_customer_name), '');
  v_note      text := nullif(btrim(p_note), '');
  v_line      jsonb;
  v_opt       jsonb;
  v_item      public.menu_items;
  v_option    record;
  v_item_id   uuid;
  v_option_id uuid;
  v_qty       integer;
  v_opt_qty   integer;
  v_unit      numeric(12,2);
  v_mods      jsonb;
  v_seen      uuid[];
  v_lines     jsonb := '[]'::jsonb;
begin
  -- 1. who is calling
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;

  -- 2. idempotency: the same key from the same phone returns the same order
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select * into v_existing from public.orders o where o.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.device_user_id <> v_uid then
      raise exception 'INPUT_INVALID' using errcode = 'P0001';
    end if;
    return jsonb_build_object('order_id', v_existing.id, 'session_id', v_existing.session_id,
                              'round_no', v_existing.round_no, 'status', v_existing.status,
                              'duplicate', true);
  end if;

  if char_length(v_name) > 40 or char_length(v_note) > 200 then
    raise exception 'INPUT_TOO_LONG' using errcode = 'P0001';
  end if;

  -- 3. table + lock (serialises all orders on one table)
  if p_qr_token is null or char_length(p_qr_token) not between 20 and 64 then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_table from public.tables t where t.qr_token = p_qr_token and t.is_active for update;
  if not found then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_rest from public.restaurants r where r.id = v_table.restaurant_id;

  -- 4. restaurant and table rules
  if not app_private.restaurant_is_live(v_rest) then
    raise exception 'RESTAURANT_PAUSED' using errcode = 'P0001';
  end if;
  if v_rest.strict_mode and not v_table.is_open then
    raise exception 'TABLE_CLOSED' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.blocked_devices b
              where b.restaurant_id = v_rest.id and b.device_user_id = v_uid) then
    raise exception 'DEVICE_BLOCKED' using errcode = 'P0001';
  end if;

  perform app_private.expire_stale_orders(v_rest.id);

  -- 5. spam limits
  if exists (select 1 from public.orders o
              where o.device_user_id = v_uid and o.status = 'pending' and o.expires_at > now()) then
    raise exception 'PENDING_ORDER_EXISTS' using errcode = 'P0001';
  end if;
  if (select count(*) from public.orders o
       where o.device_user_id = v_uid and o.placed_at > now() - interval '10 minutes') >= 5 then
    raise exception 'TOO_MANY_ORDERS' using errcode = 'P0001';
  end if;

  -- 6. validate items and compute prices from the database
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'ITEMS_INVALID' using errcode = 'P0001';
  end if;

  for v_line in select value from jsonb_array_elements(p_items)
  loop
    begin
      v_item_id := (v_line ->> 'item_id')::uuid;
      v_qty     := (v_line ->> 'qty')::integer;
    exception when others then
      raise exception 'ITEMS_INVALID' using errcode = 'P0001';
    end;
    if v_item_id is null or v_qty is null or v_qty not between 1 and 20
       or (v_line ? 'options' and jsonb_typeof(v_line -> 'options') <> 'array') then
      raise exception 'ITEMS_INVALID' using errcode = 'P0001';
    end if;

    select i.* into v_item
      from public.menu_items i
      join public.categories c on c.id = i.category_id
     where i.id = v_item_id and i.restaurant_id = v_rest.id
       and i.deleted_at is null and i.is_available
       and c.is_active and c.deleted_at is null;
    if not found then
      raise exception 'ITEM_UNAVAILABLE' using errcode = 'P0001';
    end if;

    v_unit := v_item.price;
    v_mods := '[]'::jsonb;
    v_seen := '{}';

    for v_opt in select value from jsonb_array_elements(coalesce(v_line -> 'options', '[]'::jsonb))
    loop
      begin
        v_option_id := (v_opt ->> 'option_id')::uuid;
        v_opt_qty   := coalesce((v_opt ->> 'qty')::integer, 1);
      exception when others then
        raise exception 'OPTION_INVALID' using errcode = 'P0001';
      end;
      if v_option_id is null or v_opt_qty not between 1 and 10 or v_option_id = any (v_seen) then
        raise exception 'OPTION_INVALID' using errcode = 'P0001';
      end if;
      v_seen := v_seen || v_option_id;

      select op.id, op.name, op.price, g.id as group_id, g.name as group_name into v_option
        from public.modifier_options op
        join public.modifier_groups g on g.id = op.group_id
       where op.id = v_option_id and g.item_id = v_item.id
         and op.deleted_at is null and op.is_available and g.deleted_at is null;
      if not found then
        raise exception 'OPTION_INVALID' using errcode = 'P0001';
      end if;

      v_unit := v_unit + v_option.price * v_opt_qty;
      v_mods := v_mods || jsonb_build_object('option_id', v_option.id, 'name', v_option.name,
                                             'group', v_option.group_name, 'price', v_option.price,
                                             'qty', v_opt_qty, 'group_id', v_option.group_id);
    end loop;

    -- every group's min/max rule (counted in units)
    if exists (
      select 1 from public.modifier_groups g
       where g.item_id = v_item.id and g.deleted_at is null
         and coalesce((select sum((m ->> 'qty')::integer) from jsonb_array_elements(v_mods) m
                        where (m ->> 'group_id')::uuid = g.id), 0) not between g.min_select and g.max_select
    ) then
      raise exception 'OPTION_INVALID' using errcode = 'P0001';
    end if;

    v_lines := v_lines || jsonb_build_object(
      'item_id', v_item.id, 'name', v_item.name, 'unit_price', v_item.price, 'qty', v_qty,
      'mods', (select coalesce(jsonb_agg(m - 'group_id'), '[]'::jsonb) from jsonb_array_elements(v_mods) m),
      'line_total', round(v_unit * v_qty, 2));
  end loop;

  -- 7. find or open the table's session (one per table, guaranteed by an index)
  --    (a phone whose bill the staff moved to another table keeps ordering on that bill)
  v_session := app_private.session_for_device(v_table.id, v_uid);
  if v_session.id is null then
    update public.restaurants r set last_bill_no = r.last_bill_no + 1
     where r.id = v_rest.id returning r.last_bill_no into v_bill_no;
    insert into public.table_sessions (restaurant_id, table_id, bill_no)
    values (v_rest.id, v_table.id, v_bill_no)
    returning * into v_session;
  elsif v_session.status = 'bill_requested' then
    -- Bill lock: once the bill is asked, nothing new is added by surprise.
    -- Someone on this bill taps "Order more" first (customer_order_more).
    raise exception 'BILL_LOCKED' using errcode = 'P0001';
  end if;

  insert into public.session_devices (session_id, restaurant_id, device_user_id)
  values (v_session.id, v_rest.id, v_uid)
  on conflict do nothing;

  select coalesce(max(o.round_no), 0) + 1 into v_round from public.orders o where o.session_id = v_session.id;
  if v_round > 100 then
    raise exception 'TOO_MANY_ORDERS' using errcode = 'P0001';
  end if;

  -- 8. location signal (never blocks, only informs the owner)
  if p_lat is not null and p_lng is not null and v_rest.geo_lat is not null and v_rest.geo_lng is not null
     and p_lat between -90 and 90 and p_lng between -180 and 180 then
    v_dist := app_private.distance_m(v_rest.geo_lat, v_rest.geo_lng, p_lat, p_lng);
    v_geo := case when v_dist <= v_rest.geo_radius_m then 'inside' else 'far' end;
  end if;

  -- 9. save the round
  insert into public.orders (restaurant_id, session_id, round_no, device_user_id, idempotency_key,
                             customer_name, note, geo_status, geo_distance_m)
  values (v_rest.id, v_session.id, v_round, v_uid, p_idempotency_key, v_name, v_note, v_geo, v_dist)
  on conflict (idempotency_key) do nothing
  returning id into v_order_id;

  if v_order_id is null then
    -- the same key arrived twice at the same moment; return the first one
    select * into v_existing from public.orders o where o.idempotency_key = p_idempotency_key;
    if v_existing.device_user_id <> v_uid then
      raise exception 'INPUT_INVALID' using errcode = 'P0001';
    end if;
    return jsonb_build_object('order_id', v_existing.id, 'session_id', v_existing.session_id,
                              'round_no', v_existing.round_no, 'status', v_existing.status,
                              'duplicate', true);
  end if;

  insert into public.order_items (restaurant_id, order_id, menu_item_id, name_snapshot,
                                  unit_price_snapshot, qty, modifiers_snapshot, line_total)
  select v_rest.id, v_order_id, (l ->> 'item_id')::uuid, l ->> 'name', (l ->> 'unit_price')::numeric,
         (l ->> 'qty')::integer, l -> 'mods', (l ->> 'line_total')::numeric
    from jsonb_array_elements(v_lines) l;

  return jsonb_build_object('order_id', v_order_id, 'session_id', v_session.id,
                            'round_no', v_round, 'status', 'pending', 'duplicate', false);
end;
$$;

create or replace function public.customer_request_bill(p_qr_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_session public.table_sessions;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;

  v_session := app_private.session_for_device(
    (select t.id from public.tables t where t.qr_token = p_qr_token), v_uid, true);
  if v_session.id is null then
    raise exception 'NO_ACTIVE_SESSION' using errcode = 'P0001';
  end if;

  perform app_private.expire_stale_orders(v_session.restaurant_id);

  if exists (select 1 from public.orders o where o.session_id = v_session.id and o.status = 'pending') then
    raise exception 'PENDING_ORDER_EXISTS' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.orders o where o.session_id = v_session.id and o.status = 'accepted') then
    raise exception 'NOTHING_TO_BILL' using errcode = 'P0001';
  end if;

  update public.table_sessions ts
     set status = 'bill_requested', bill_requested_at = coalesce(ts.bill_requested_at, now())
   where ts.id = v_session.id;
  perform app_private.recalculate_session_total(v_session.id);

  return jsonb_build_object('session', app_private.session_bill_json(v_session.id, v_uid, false));
end;
$$;

-- ---------------------------------------------------------------------
-- Guest: "Order more" after the bill was asked (unlocks the bill).
-- Only a phone already on this bill can do it.
-- ---------------------------------------------------------------------
create or replace function public.customer_order_more(p_qr_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_session public.table_sessions;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  v_session := app_private.session_for_device(
    (select t.id from public.tables t where t.qr_token = p_qr_token), v_uid, true);
  if v_session.id is null then
    raise exception 'NO_ACTIVE_SESSION' using errcode = 'P0001';
  end if;
  if v_session.status = 'bill_requested' then
    update public.table_sessions ts set status = 'open', bill_requested_at = null
     where ts.id = v_session.id;
  end if;
  return jsonb_build_object('session_id', v_session.id, 'status', 'open');
end;
$$;

-- ---------------------------------------------------------------------
-- Guest: this phone's bill (+ what is happening at the table right now)
-- ---------------------------------------------------------------------
create or replace function app_private.customer_get_my_session_impl(p_qr_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_table   public.tables;
  v_session uuid;
  v_live    public.table_sessions;
  v_moved   integer;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if p_qr_token is null or char_length(p_qr_token) not between 20 and 64 then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_table from public.tables t where t.qr_token = p_qr_token;
  if not found then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;

  perform app_private.expire_stale_orders(v_table.restaurant_id);

  -- this phone's bill: running here, moved from here, at the counter, or finished in the last 2 hours
  select ts.id into v_session
    from public.table_sessions ts
    join public.session_devices sd on sd.session_id = ts.id and sd.device_user_id = v_uid
   where (ts.table_id = v_table.id or ts.moved_from_table_id = v_table.id)
     and (ts.status in ('open', 'bill_requested', 'at_counter') or ts.closed_at > now() - interval '2 hours')
   order by (ts.status in ('open', 'bill_requested', 'at_counter')) desc, ts.opened_at desc
   limit 1;

  -- the table's own running bill (it may belong to other people)
  select * into v_live from public.table_sessions ts
   where ts.table_id = v_table.id and ts.status in ('open', 'bill_requested');

  if v_session is not null then
    select t.number into v_moved from public.table_sessions ts join public.tables t on t.id = ts.table_id
     where ts.id = v_session and ts.table_id <> v_table.id;
  end if;

  return jsonb_build_object(
    'session', case when v_session is not null
                    then app_private.session_bill_json(v_session, v_uid, false) end,
    'table_has_active_session', v_live.id is not null,
    'table_session_status', v_live.status,
    'table_session_mine', coalesce(v_live.id = v_session, false),
    'moved_to_table', v_moved);
end;
$$;

-- ---------------------------------------------------------------------
-- Owner actions on bills: now also work for bills waiting at the counter
-- ---------------------------------------------------------------------
create or replace function app_private.owner_mark_item_impl(p_order_item_id uuid, p_status text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_item    public.order_items;
  v_order   public.orders;
  v_session public.table_sessions;
begin
  if p_status not in ('active', 'not_served', 'cancelled') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select * into v_item from public.order_items oi where oi.id = p_order_item_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  select * into v_order from public.orders o where o.id = v_item.order_id;
  v_session := app_private.lock_session_for_staff(v_order.session_id, 'discount');

  if v_order.status <> 'accepted' or v_session.status not in ('open', 'bill_requested', 'at_counter') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;

  update public.order_items oi set status = p_status where oi.id = v_item.id;
  v_session := app_private.recalculate_session_total(v_session.id);
  perform app_private.audit(v_item.restaurant_id, 'item_marked', 'order_items', v_item.id::text,
                            jsonb_build_object('status', v_item.status), jsonb_build_object('status', p_status));
  return jsonb_build_object('order_item_id', v_item.id, 'status', p_status, 'grand_total', v_session.grand_total);
end;
$$;

create or replace function app_private.owner_add_discount_impl(
  p_session_id uuid, p_type text, p_value numeric, p_reason text, p_order_item_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session  public.table_sessions;
  v_reason   text := nullif(btrim(p_reason), '');
  v_line     numeric;
  v_id       uuid;
begin
  v_session := app_private.lock_session_for_staff(p_session_id, 'discount');
  if v_session.status not in ('open', 'bill_requested', 'at_counter') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  if v_reason is null or char_length(v_reason) not between 2 and 200 then
    raise exception 'REASON_REQUIRED' using errcode = 'P0001';
  end if;
  if p_type not in ('flat', 'percent') or p_value is null or p_value <= 0
     or (p_type = 'percent' and p_value > 100) or p_value > 100000 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;

  v_session := app_private.recalculate_session_total(v_session.id);

  if p_order_item_id is not null then
    select oi.line_total into v_line
      from public.order_items oi join public.orders o on o.id = oi.order_id
     where oi.id = p_order_item_id and o.session_id = v_session.id
       and o.status = 'accepted' and oi.status = 'active';
    if not found then
      raise exception 'NOT_FOUND' using errcode = 'P0001';
    end if;
    if p_type = 'flat' and p_value > v_line then
      raise exception 'DISCOUNT_TOO_LARGE' using errcode = 'P0001';
    end if;
  end if;

  insert into public.discounts (restaurant_id, session_id, order_item_id, type, value, reason, created_by)
  values (v_session.restaurant_id, v_session.id, p_order_item_id, p_type, p_value, v_reason, (select auth.uid()))
  returning id into v_id;

  if p_order_item_id is null and app_private.discount_requested_total(v_session.id) > v_session.subtotal then
    raise exception 'DISCOUNT_TOO_LARGE' using errcode = 'P0001';
  end if;

  v_session := app_private.recalculate_session_total(v_session.id);
  perform app_private.audit(v_session.restaurant_id, 'discount_added', 'discounts', v_id::text, null,
                            jsonb_build_object('type', p_type, 'value', p_value, 'reason', v_reason,
                                               'order_item_id', p_order_item_id));
  return jsonb_build_object('discount_id', v_id, 'grand_total', v_session.grand_total,
                            'discount_total', v_session.discount_total);
end;
$$;

create or replace function app_private.owner_remove_discount_impl(p_discount_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_discount public.discounts;
  v_session  public.table_sessions;
begin
  select * into v_discount from public.discounts d where d.id = p_discount_id and d.removed_at is null;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  v_session := app_private.lock_session_for_staff(v_discount.session_id, 'discount');
  if v_session.status not in ('open', 'bill_requested', 'at_counter') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  update public.discounts d set removed_at = now() where d.id = v_discount.id;
  v_session := app_private.recalculate_session_total(v_session.id);
  perform app_private.audit(v_session.restaurant_id, 'discount_removed', 'discounts', v_discount.id::text,
                            to_jsonb(v_discount), null);
  return jsonb_build_object('grand_total', v_session.grand_total);
end;
$$;

create or replace function app_private.owner_mark_paid_impl(p_session_id uuid, p_payments jsonb)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
  v_sum     numeric(12,2) := 0;
  v_p       jsonb;
  v_method  text;
  v_amount  numeric(12,2);
begin
  v_session := app_private.lock_session_for_staff(p_session_id, 'payment');
  if v_session.status not in ('open', 'bill_requested', 'at_counter') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  perform app_private.expire_stale_orders(v_session.restaurant_id);
  if exists (select 1 from public.orders o where o.session_id = v_session.id and o.status = 'pending') then
    raise exception 'PENDING_ORDERS' using errcode = 'P0001';
  end if;

  v_session := app_private.recalculate_session_total(v_session.id);

  if p_payments is null or jsonb_typeof(p_payments) <> 'array' or jsonb_array_length(p_payments) > 3 then
    raise exception 'PAYMENT_INVALID' using errcode = 'P0001';
  end if;
  for v_p in select value from jsonb_array_elements(p_payments)
  loop
    begin
      v_method := v_p ->> 'method';
      v_amount := (v_p ->> 'amount')::numeric;
    exception when others then
      raise exception 'PAYMENT_INVALID' using errcode = 'P0001';
    end;
    if v_method not in ('upi', 'cash', 'card') or v_amount is null or v_amount <= 0 then
      raise exception 'PAYMENT_INVALID' using errcode = 'P0001';
    end if;
    v_sum := v_sum + v_amount;
  end loop;
  if v_sum <> v_session.grand_total then
    raise exception 'PAYMENT_TOTAL_MISMATCH' using errcode = 'P0001';
  end if;

  insert into public.payments (restaurant_id, session_id, method, amount, marked_by)
  select v_session.restaurant_id, v_session.id, x ->> 'method', (x ->> 'amount')::numeric, (select auth.uid())
    from jsonb_array_elements(p_payments) x;

  update public.table_sessions ts
     set status = 'paid', paid_at = now(), closed_at = now()
   where ts.id = v_session.id;
  -- a bill paid at the counter must not touch the table (new guests may be sitting there)
  if v_session.status <> 'at_counter' then
    update public.tables t set is_open = false where t.id = v_session.table_id;
  end if;

  perform app_private.audit(v_session.restaurant_id, 'payment_done', 'table_sessions', v_session.id::text,
                            jsonb_build_object('status', v_session.status),
                            jsonb_build_object('status', 'paid', 'payments', p_payments,
                                               'grand_total', v_session.grand_total));
  return jsonb_build_object('session_id', v_session.id, 'status', 'paid', 'grand_total', v_session.grand_total);
end;
$$;

create or replace function app_private.owner_close_unpaid_impl(p_session_id uuid, p_note text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
  v_note    text := nullif(btrim(p_note), '');
begin
  v_session := app_private.lock_session_for_staff(p_session_id, 'payment');
  if v_session.status not in ('open', 'bill_requested', 'at_counter') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  if v_note is null or char_length(v_note) not between 2 and 200 then
    raise exception 'REASON_REQUIRED' using errcode = 'P0001';
  end if;

  update public.orders o
     set status = 'rejected', reject_reason = 'Table closed', decided_at = now(), decided_by = (select auth.uid())
   where o.session_id = v_session.id and o.status = 'pending';
  v_session := app_private.recalculate_session_total(v_session.id);
  update public.table_sessions ts
     set status = 'unpaid_closed', close_note = v_note, closed_at = now()
   where ts.id = v_session.id;
  -- a bill paid at the counter must not touch the table (new guests may be sitting there)
  if v_session.status <> 'at_counter' then
    update public.tables t set is_open = false where t.id = v_session.table_id;
  end if;

  perform app_private.audit(v_session.restaurant_id, 'closed_unpaid', 'table_sessions', v_session.id::text,
                            jsonb_build_object('status', v_session.status),
                            jsonb_build_object('note', v_note, 'grand_total', v_session.grand_total));
  return jsonb_build_object('session_id', v_session.id, 'status', 'unpaid_closed');
end;
$$;

create or replace function app_private.owner_decide_cancel_impl(p_order_id uuid, p_allow boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order   public.orders;
  v_session public.table_sessions;
begin
  select * into v_order from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  v_session := app_private.lock_session_for_staff(v_order.session_id, 'discount');
  if v_order.cancel_requested_at is null then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  if v_order.cancel_result is not null then
    return jsonb_build_object('order_id', v_order.id, 'cancel_result', v_order.cancel_result);
  end if;

  if p_allow then
    if v_session.status not in ('open', 'bill_requested', 'at_counter') then
      raise exception 'SESSION_CLOSED' using errcode = 'P0001';
    end if;
    update public.order_items oi set status = 'cancelled'
     where oi.order_id = v_order.id and oi.status = 'active';
    v_session := app_private.recalculate_session_total(v_session.id);
  end if;

  update public.orders o
     set cancel_result = case when p_allow then 'allowed' else 'kept' end,
         cancel_decided_at = now(),
         cancel_decided_by = (select auth.uid())
   where o.id = v_order.id;

  perform app_private.audit(v_order.restaurant_id, 'cancel_request_' || case when p_allow then 'allowed' else 'kept' end,
                            'orders', v_order.id::text, null,
                            jsonb_build_object('round_no', v_order.round_no, 'note', v_order.cancel_note));
  return jsonb_build_object('order_id', v_order.id,
                            'cancel_result', case when p_allow then 'allowed' else 'kept' end,
                            'grand_total', v_session.grand_total);
end;
$$;

create or replace function app_private.reopen_paid_session(p_session_id uuid, p_action text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
  v_back    text := 'bill_requested';
begin
  select * into v_session from public.table_sessions ts where ts.id = p_session_id for update;
  if v_session.status <> 'paid' then
    raise exception 'SESSION_NOT_PAID' using errcode = 'P0001';
  end if;
  -- New guests already on that table? Then the reopened bill waits at the counter.
  if exists (select 1 from public.table_sessions ts
              where ts.table_id = v_session.table_id and ts.status in ('open', 'bill_requested')) then
    v_back := 'at_counter';
  end if;

  update public.payments p set reversed_at = now(), reversed_by = (select auth.uid())
   where p.session_id = v_session.id and p.reversed_at is null;
  update public.table_sessions ts
     set status = v_back, paid_at = null, closed_at = null,
         counter_at = case when v_back = 'at_counter' then now() else ts.counter_at end
   where ts.id = v_session.id;
  if v_back = 'bill_requested' then
    update public.tables t set is_open = true where t.id = v_session.table_id;
  end if;

  perform app_private.audit(v_session.restaurant_id, p_action, 'table_sessions', v_session.id::text,
                            jsonb_build_object('status', 'paid', 'paid_at', v_session.paid_at),
                            jsonb_build_object('status', v_back, 'reason', p_reason));
  return jsonb_build_object('session_id', v_session.id, 'status', v_back);
end;
$$;

-- ---------------------------------------------------------------------
-- Staff: move a bill to the counter. The table becomes free at once.
-- ---------------------------------------------------------------------
create or replace function app_private.owner_move_to_counter_impl(p_session_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
begin
  v_session := app_private.lock_session_for_staff(p_session_id, 'any');
  if v_session.status = 'at_counter' then
    return jsonb_build_object('session_id', v_session.id, 'status', 'at_counter');
  end if;
  if v_session.status not in ('open', 'bill_requested') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  perform app_private.expire_stale_orders(v_session.restaurant_id);
  if exists (select 1 from public.orders o where o.session_id = v_session.id and o.status = 'pending') then
    raise exception 'PENDING_ORDERS' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.orders o where o.session_id = v_session.id and o.status = 'accepted') then
    -- nothing to pay: simply free the table
    update public.table_sessions ts set status = 'cancelled', closed_at = now() where ts.id = v_session.id;
    return jsonb_build_object('session_id', v_session.id, 'status', 'cancelled');
  end if;

  v_session := app_private.recalculate_session_total(v_session.id);
  update public.table_sessions ts
     set status = 'at_counter', counter_at = now(),
         bill_requested_at = coalesce(ts.bill_requested_at, now())
   where ts.id = v_session.id;
  perform app_private.audit(v_session.restaurant_id, 'moved_to_counter', 'table_sessions', v_session.id::text,
                            jsonb_build_object('status', v_session.status), null);
  return jsonb_build_object('session_id', v_session.id, 'status', 'at_counter');
end;
$$;

-- ---------------------------------------------------------------------
-- Staff: move a running bill to another FREE table (guests changed seats).
-- ---------------------------------------------------------------------
create or replace function app_private.owner_move_table_impl(p_session_id uuid, p_to_table_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
  v_to      public.tables;
begin
  v_session := app_private.lock_session_for_staff(p_session_id, 'any');
  if v_session.status not in ('open', 'bill_requested') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  select * into v_to from public.tables t
   where t.id = p_to_table_id and t.restaurant_id = v_session.restaurant_id
   for update;
  if not found or not v_to.is_active then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_to.id = v_session.table_id then
    return jsonb_build_object('session_id', v_session.id, 'table_number', v_to.number);
  end if;
  if exists (select 1 from public.table_sessions ts
              where ts.table_id = v_to.id and ts.status in ('open', 'bill_requested')) then
    raise exception 'TABLE_BUSY' using errcode = 'P0001';
  end if;

  update public.table_sessions ts
     set table_id = v_to.id, moved_from_table_id = v_session.table_id, moved_at = now()
   where ts.id = v_session.id;
  update public.tables t set is_open = true where t.id = v_to.id;
  perform app_private.audit(v_session.restaurant_id, 'table_moved', 'table_sessions', v_session.id::text,
                            jsonb_build_object('table_id', v_session.table_id),
                            jsonb_build_object('table_id', v_to.id, 'number', v_to.number));
  return jsonb_build_object('session_id', v_session.id, 'table_number', v_to.number);
end;
$$;

-- Offline-safe wrappers
create or replace function public.owner_move_to_counter(p_session_id uuid, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'move_to_counter',
    app_private.owner_move_to_counter_impl(p_session_id));
end;
$$;

create or replace function public.owner_move_table(p_session_id uuid, p_to_table_id uuid, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'move_table',
    app_private.owner_move_table_impl(p_session_id, p_to_table_id));
end;
$$;

-- ---------------------------------------------------------------------
-- Live board: + bills waiting at the counter
-- ---------------------------------------------------------------------
create or replace function public.owner_live_board()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_board      jsonb;
  v_restaurant uuid;
begin
  v_board := app_private.owner_live_board_base();
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
  return v_board || jsonb_build_object(
    'cancel_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'session_id', o.session_id, 'round_no', o.round_no,
               'table_number', t.number, 'table_label', t.label,
               'requested_at', o.cancel_requested_at, 'note', o.cancel_note,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', oi.id, 'name', oi.name_snapshot, 'qty', oi.qty,
                          'line_total', oi.line_total) order by oi.created_at, oi.id)
                   from public.order_items oi where oi.order_id = o.id and oi.status = 'active'), '[]'::jsonb)
             ) order by o.cancel_requested_at)
        from public.orders o
        join public.table_sessions ts on ts.id = o.session_id
        join public.tables t on t.id = ts.table_id
       where o.restaurant_id = v_restaurant
         and o.cancel_requested_at is not null and o.cancel_result is null
         and ts.status in ('open', 'bill_requested', 'at_counter')), '[]'::jsonb),
    'counter_bills', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', ts.id, 'bill_no', ts.bill_no, 'grand_total', ts.grand_total,
               'table_number', t.number, 'table_label', t.label,
               'counter_at', ts.counter_at) order by ts.counter_at)
        from public.table_sessions ts
        join public.tables t on t.id = ts.table_id
       where ts.restaurant_id = v_restaurant and ts.status = 'at_counter'), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke execute on function app_private.session_for_device(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function app_private.owner_move_to_counter_impl(uuid) from public, anon, authenticated;
revoke execute on function app_private.owner_move_table_impl(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.customer_order_more(text) from public, anon;
revoke execute on function public.owner_move_to_counter(uuid, uuid) from public, anon;
revoke execute on function public.owner_move_table(uuid, uuid, uuid) from public, anon;
grant execute on function public.customer_order_more(text) to authenticated;
grant execute on function public.owner_move_to_counter(uuid, uuid) to authenticated;
grant execute on function public.owner_move_table(uuid, uuid, uuid) to authenticated;
