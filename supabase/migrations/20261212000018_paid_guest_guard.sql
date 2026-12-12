-- =====================================================================
-- 0018 PAID GUEST CANNOT JOIN THE NEXT GUESTS' BILL
-- A phone that paid (or was closed) on a table in the last 3 hours may not
-- add orders to a DIFFERENT running bill on that same table. The app tells the
-- guest to call staff. No owner action needed.
-- Also: waiting orders show "Guest 1 / Guest 2" and "new phone" to the owner.
-- =====================================================================

create or replace function app_private.paid_here_recently(p_table_id uuid, p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.table_sessions ts
      join public.session_devices sd on sd.session_id = ts.id and sd.device_user_id = p_uid
     where (ts.table_id = p_table_id or ts.moved_from_table_id = p_table_id)
       and ts.status in ('paid', 'unpaid_closed', 'at_counter')
       and coalesce(ts.closed_at, ts.counter_at) > now() - interval '3 hours');
$$;
revoke execute on function app_private.paid_here_recently(uuid, uuid) from public, anon, authenticated;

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
  if not v_rest.accepting_orders then
    raise exception 'SHOP_CLOSED' using errcode = 'P0001';
  end if;
  if v_table.ordering_off or (v_rest.strict_mode and not v_table.is_open) then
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
  -- A phone that already PAID a bill on this table may not join someone else's
  -- running bill here (the guest left; new guests are sitting). Asks staff instead.
  if v_session.id is not null
     and not exists (select 1 from public.session_devices sd
                      where sd.session_id = v_session.id and sd.device_user_id = v_uid)
     and app_private.paid_here_recently(v_table.id, v_uid) then
    raise exception 'ALREADY_PAID_HERE' using errcode = 'P0001';
  end if;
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
    'moved_to_table', v_moved,
    'paid_here_recently', app_private.paid_here_recently(v_table.id, v_uid));
end;
$$;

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
       where ts.restaurant_id = v_restaurant and ts.status = 'at_counter'), '[]'::jsonb),
    -- which phone sent each waiting order: Guest 1, Guest 2… on that bill,
    -- and whether it is a NEW phone joining a bill that already has food
    'pending_meta', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id,
               'guest_no', (select count(*) from public.session_devices sd2
                             where sd2.session_id = o.session_id and sd2.first_seen <= sd.first_seen),
               'new_phone', not exists (select 1 from public.orders o2
                                         where o2.session_id = o.session_id
                                           and o2.device_user_id = o.device_user_id
                                           and o2.status = 'accepted')
                            and exists (select 1 from public.orders o3
                                         where o3.session_id = o.session_id
                                           and o3.device_user_id <> o.device_user_id
                                           and o3.status = 'accepted')))
        from public.orders o
        join public.session_devices sd on sd.session_id = o.session_id and sd.device_user_id = o.device_user_id
       where o.restaurant_id = v_restaurant and o.status = 'pending'), '[]'::jsonb),
    'accepting_orders', (select r.accepting_orders from public.restaurants r where r.id = v_restaurant),
    'off_tables', coalesce((
      select jsonb_agg(t.id) from public.tables t
       where t.restaurant_id = v_restaurant and t.is_active and t.ordering_off), '[]'::jsonb));
end;
$$;
