-- =====================================================================
-- 0004 CUSTOMER FUNCTIONS (the ONLY way a customer phone touches data)
-- Each phone is a Supabase anonymous user. The phone sends item IDs and
-- quantities; prices, totals and rules are decided here.
-- =====================================================================

-- ---------------------------------------------------------------------
-- customer_get_table: restaurant info + menu for a QR token.
-- Callable without login (anon) so the menu opens instantly.
-- ---------------------------------------------------------------------
create or replace function public.customer_get_table(p_qr_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_table public.tables;
  v_rest  public.restaurants;
  v_uid   uuid := (select auth.uid());
  v_ordering text;
  v_open_session uuid;
begin
  if p_qr_token is null or char_length(p_qr_token) not between 20 and 64 then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;

  select * into v_table from public.tables t where t.qr_token = p_qr_token and t.is_active;
  if not found then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_rest from public.restaurants r where r.id = v_table.restaurant_id;

  v_ordering := case
    when not app_private.restaurant_is_live(v_rest) then 'paused'
    when v_rest.strict_mode and not v_table.is_open then 'table_closed'
    else 'open' end;

  select ts.id into v_open_session from public.table_sessions ts
   where ts.table_id = v_table.id and ts.status in ('open', 'bill_requested');

  return jsonb_build_object(
    'restaurant', jsonb_build_object(
      'name', v_rest.name, 'slug', v_rest.slug, 'logo_url', v_rest.logo_url,
      'brand_color', v_rest.brand_color, 'tax_percent', v_rest.tax_percent),
    'table', jsonb_build_object('number', v_table.number, 'label', v_table.label),
    'ordering_status', v_ordering,
    'has_active_session', v_open_session is not null,
    'my_device_in_session', v_uid is not null and v_open_session is not null and exists (
        select 1 from public.session_devices sd
         where sd.session_id = v_open_session and sd.device_user_id = v_uid),
    'menu', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'name', c.name,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', i.id, 'name', i.name, 'description', i.description,
                          'price', i.price, 'image_url', i.image_url, 'is_veg', i.is_veg,
                          'is_available', i.is_available,
                          'groups', coalesce((
                            select jsonb_agg(jsonb_build_object(
                                     'id', g.id, 'name', g.name,
                                     'min_select', g.min_select, 'max_select', g.max_select,
                                     'options', coalesce((
                                       select jsonb_agg(jsonb_build_object(
                                                'id', op.id, 'name', op.name, 'price', op.price,
                                                'is_available', op.is_available) order by op.sort_order, op.name)
                                         from public.modifier_options op
                                        where op.group_id = g.id and op.deleted_at is null), '[]'::jsonb)
                                   ) order by g.sort_order, g.name)
                              from public.modifier_groups g
                             where g.item_id = i.id and g.deleted_at is null), '[]'::jsonb)
                        ) order by i.sort_order, i.name)
                   from public.menu_items i
                  where i.category_id = c.id and i.deleted_at is null), '[]'::jsonb)
             ) order by c.sort_order, c.name)
        from public.categories c
       where c.restaurant_id = v_rest.id and c.is_active and c.deleted_at is null), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- customer_place_order
-- p_items: [{"item_id": uuid, "qty": 1-20, "options": [{"option_id": uuid, "qty": 1-10}]}]
-- Any price/total sent by the phone is ignored.
-- ---------------------------------------------------------------------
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
  select * into v_session from public.table_sessions ts
   where ts.table_id = v_table.id and ts.status in ('open', 'bill_requested');
  if not found then
    update public.restaurants r set last_bill_no = r.last_bill_no + 1
     where r.id = v_rest.id returning r.last_bill_no into v_bill_no;
    insert into public.table_sessions (restaurant_id, table_id, bill_no)
    values (v_rest.id, v_table.id, v_bill_no)
    returning * into v_session;
  elsif v_session.status = 'bill_requested' then
    update public.table_sessions ts set status = 'open', bill_requested_at = null
     where ts.id = v_session.id returning * into v_session;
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

-- ---------------------------------------------------------------------
-- customer_get_my_session: this phone's view of its table bill.
-- Shows the open session if this phone has ordered in it, otherwise the
-- phone's last finished session on this table for 2 hours (Paid screen).
-- ---------------------------------------------------------------------
create or replace function public.customer_get_my_session(p_qr_token text)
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

  select ts.id into v_session
    from public.table_sessions ts
    join public.session_devices sd on sd.session_id = ts.id and sd.device_user_id = v_uid
   where ts.table_id = v_table.id
     and (ts.status in ('open', 'bill_requested') or ts.closed_at > now() - interval '2 hours')
   order by (ts.status in ('open', 'bill_requested')) desc, ts.opened_at desc
   limit 1;

  if v_session is null then
    return jsonb_build_object(
      'session', null,
      'table_has_active_session', exists (select 1 from public.table_sessions ts
                                           where ts.table_id = v_table.id
                                             and ts.status in ('open', 'bill_requested')));
  end if;

  return jsonb_build_object('session', app_private.session_bill_json(v_session, v_uid, false),
                            'table_has_active_session', true);
end;
$$;

-- ---------------------------------------------------------------------
-- customer_request_bill
-- ---------------------------------------------------------------------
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

  select ts.* into v_session
    from public.table_sessions ts
    join public.tables t on t.id = ts.table_id
    join public.session_devices sd on sd.session_id = ts.id and sd.device_user_id = v_uid
   where t.qr_token = p_qr_token and ts.status in ('open', 'bill_requested')
   for update of ts;
  if not found then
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
-- customer_cancel_pending_order: only your own, only while pending.
-- ---------------------------------------------------------------------
create or replace function public.customer_cancel_pending_order(p_order_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_order public.orders;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  select * into v_order from public.orders o
   where o.id = p_order_id and o.device_user_id = v_uid
     and o.status = 'pending' and o.expires_at > now()
   for update;
  if not found then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
  end if;

  update public.orders o set status = 'cancelled' where o.id = v_order.id;
  perform app_private.cancel_session_if_empty(v_order.session_id);
  return jsonb_build_object('order_id', v_order.id, 'status', 'cancelled');
end;
$$;

-- Execute permissions for these functions are granted in 0006_function_grants.sql
