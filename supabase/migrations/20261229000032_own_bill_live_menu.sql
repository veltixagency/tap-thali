-- =====================================================================
-- 0032 OWN BILL PER GUEST + LIVE MENU
-- 1. Every phone at a table has its OWN bill (before: one shared bill per table).
--    Several bills can run on one table. Staff can still take money for all of
--    them together (the app marks each bill paid).
-- 2. After paying, the same phone may order again: that starts a NEW bill
--    (and every accepted order already gets its own new token, migration 030).
-- 3. Menu, price, sold out, table and shop switches reach open guest pages
--    within a second or two (private "menu:<restaurant>" channel), with a
--    version number as a backup that the page checks every few seconds.
-- Bills that are running while this is applied keep their phones and are
-- finished as before.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Own bill per phone
-- ---------------------------------------------------------------------
alter table public.table_sessions add column if not exists device_user_id uuid;
comment on column public.table_sessions.device_user_id is
  'The phone that owns this bill. Null on bills made before migration 32 (shared by a table).';

drop index if exists public.one_open_session_per_table;
create unique index one_open_session_per_phone
  on public.table_sessions (table_id, device_user_id)
  where status in ('open', 'bill_requested') and device_user_id is not null;
create index if not exists table_sessions_table_running
  on public.table_sessions (table_id) where status in ('open', 'bill_requested');

-- This phone's running bill: on this table, or moved from it by staff.
create or replace function app_private.session_for_device(p_table_id uuid, p_uid uuid, p_member_only boolean default false)
returns public.table_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
begin
  -- p_member_only is kept for the callers; a phone only ever sees its own bill now
  select ts.* into v_session from public.table_sessions ts
    join public.session_devices sd on sd.session_id = ts.id and sd.device_user_id = p_uid
   where (ts.table_id = p_table_id or ts.moved_from_table_id = p_table_id)
     and ts.status in ('open', 'bill_requested')
   order by (ts.table_id = p_table_id) desc, ts.opened_at desc
   limit 1
   for update of ts;
  return v_session;
end;
$$;

-- Is anybody else still running a bill on this table?
create or replace function app_private.table_has_other_bill(p_table_id uuid, p_session_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.table_sessions ts
                  where ts.table_id = p_table_id and ts.id <> p_session_id
                    and ts.status in ('open', 'bill_requested'));
$$;
revoke execute on function app_private.table_has_other_bill(uuid, uuid) from public, anon, authenticated;

create or replace function public.customer_place_order(p_qr_token text, p_items jsonb, p_idempotency_key text, p_customer_name text DEFAULT NULL::text, p_note text DEFAULT NULL::text, p_lat double precision DEFAULT NULL::double precision, p_lng double precision DEFAULT NULL::double precision)
returns jsonb
language plpgsql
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

  -- 7. this phone's own bill (friends at the same table have theirs), or a new one.
  --    A paid bill is closed for good: ordering again starts the next bill.
  --    (a phone whose bill the staff moved to another table keeps ordering on that bill)
  v_session := app_private.session_for_device(v_table.id, v_uid);
  if v_session.id is null then
    update public.restaurants r set last_bill_no = r.last_bill_no + 1
     where r.id = v_rest.id returning r.last_bill_no into v_bill_no;
    insert into public.table_sessions (restaurant_id, table_id, bill_no, device_user_id)
    values (v_rest.id, v_table.id, v_bill_no, v_uid)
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

create or replace function app_private.customer_get_table_impl(p_qr_token text)
returns jsonb
language plpgsql
stable security definer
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

  -- only this phone's own running bill counts
  select ts.id into v_open_session from public.table_sessions ts
    join public.session_devices sd on sd.session_id = ts.id and sd.device_user_id = v_uid
   where ts.table_id = v_table.id and ts.status in ('open', 'bill_requested')
   limit 1;

  return jsonb_build_object(
    'restaurant', jsonb_build_object(
      'name', v_rest.name, 'slug', v_rest.slug, 'logo_url', v_rest.logo_url,
      'brand_color', v_rest.brand_color, 'tax_percent', v_rest.tax_percent),
    'table', jsonb_build_object('number', v_table.number, 'label', v_table.label),
    'ordering_status', v_ordering,
    'has_active_session', v_open_session is not null,
    'my_device_in_session', v_open_session is not null,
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

create or replace function app_private.owner_mark_paid_impl(p_session_id uuid, p_payments jsonb)
returns jsonb
language plpgsql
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
  -- and the table stays open while friends still have a running bill on it
  if v_session.status <> 'at_counter'
     and not app_private.table_has_other_bill(v_session.table_id, v_session.id) then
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
  -- and the table stays open while friends still have a running bill on it
  if v_session.status <> 'at_counter'
     and not app_private.table_has_other_bill(v_session.table_id, v_session.id) then
    update public.tables t set is_open = false where t.id = v_session.table_id;
  end if;

  perform app_private.audit(v_session.restaurant_id, 'closed_unpaid', 'table_sessions', v_session.id::text,
                            jsonb_build_object('status', v_session.status),
                            jsonb_build_object('note', v_note, 'grand_total', v_session.grand_total));
  return jsonb_build_object('session_id', v_session.id, 'status', 'unpaid_closed');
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
  -- This phone already started its next bill on that table? Then the reopened one waits at the counter.
  -- (Bills from before migration 32 have no phone: any running bill counts.)
  if exists (select 1 from public.table_sessions ts
              where ts.table_id = v_session.table_id and ts.status in ('open', 'bill_requested')
                and (v_session.device_user_id is null or ts.device_user_id = v_session.device_user_id)) then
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

create or replace function app_private.owner_move_table_impl(p_session_id uuid, p_to_table_id uuid)
returns jsonb
language plpgsql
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
  -- A free table, or one where friends from the same old table were just moved to.
  if exists (select 1 from public.table_sessions ts
              where ts.table_id = v_to.id and ts.status in ('open', 'bill_requested')
                and (ts.moved_from_table_id is distinct from v_session.table_id
                     or ts.device_user_id = v_session.device_user_id)) then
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

-- ---------------------------------------------------------------------
-- 2. Owner: every running bill of a table on the live board
-- ---------------------------------------------------------------------
create or replace function app_private.running_bill_json(p_session public.table_sessions)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', p_session.id, 'status', p_session.status, 'bill_no', p_session.bill_no,
    'grand_total', p_session.grand_total, 'opened_at', p_session.opened_at,
    'pending_count', (select count(*) from public.orders o
                       where o.session_id = p_session.id and o.status = 'pending'),
    'accepted_count', (select count(*) from public.orders o
                        where o.session_id = p_session.id and o.status = 'accepted'),
    'customer_name', (select o.customer_name from public.orders o
                       where o.session_id = p_session.id and o.customer_name is not null
                       order by o.round_no desc limit 1),
    'tokens', coalesce((select jsonb_agg(o.token_no order by o.round_no) from public.orders o
                         where o.session_id = p_session.id and o.status = 'accepted'
                           and o.token_no is not null), '[]'::jsonb));
$$;
revoke execute on function app_private.running_bill_json(public.table_sessions) from public, anon, authenticated;

create or replace function app_private.owner_live_board_base()
returns jsonb
language plpgsql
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
  perform app_private.touch_owner_seen(v_restaurant);
  perform app_private.expire_stale_orders(v_restaurant);
  perform app_private.expire_old_requests(v_restaurant);

  return jsonb_build_object(
    'server_time', now(),
    'strict_mode', (select r.strict_mode from public.restaurants r where r.id = v_restaurant),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'number', t.number, 'label', t.label, 'is_open', t.is_open,
               -- 'session' = one bill, for owner phones still on the older app
               'session', (
                 select app_private.running_bill_json(ts)
                   from public.table_sessions ts
                  where ts.table_id = t.id and ts.status in ('open', 'bill_requested')
                  order by exists (select 1 from public.orders o
                                    where o.session_id = ts.id and o.status = 'pending') desc, ts.opened_at
                  limit 1),
               'sessions', coalesce((
                 select jsonb_agg(app_private.running_bill_json(ts) order by ts.opened_at, ts.bill_no)
                   from public.table_sessions ts
                  where ts.table_id = t.id and ts.status in ('open', 'bill_requested')), '[]'::jsonb)
             ) order by t.number)
        from public.tables t where t.restaurant_id = v_restaurant and t.is_active), '[]'::jsonb),
    'pending', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'session_id', o.session_id, 'round_no', o.round_no,
               'table_number', t.number, 'table_label', t.label,
               'customer_name', o.customer_name, 'note', o.note,
               'geo_status', o.geo_status, 'geo_distance_m', o.geo_distance_m,
               'placed_at', o.placed_at, 'expires_at', o.expires_at,
               'device_count', (select count(*) from public.session_devices sd where sd.session_id = o.session_id),
               'device_orders_today', (select count(*) from public.orders o2
                                        where o2.device_user_id = o.device_user_id
                                          and o2.restaurant_id = o.restaurant_id
                                          and o2.placed_at > now() - interval '12 hours'),
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', oi.id, 'name', oi.name_snapshot, 'qty', oi.qty,
                          'unit_price', oi.unit_price_snapshot, 'modifiers', oi.modifiers_snapshot,
                          'line_total', oi.line_total) order by oi.created_at, oi.id)
                   from public.order_items oi where oi.order_id = o.id), '[]'::jsonb)
             ) order by o.placed_at)
        from public.orders o
        join public.table_sessions ts on ts.id = o.session_id
        join public.tables t on t.id = ts.table_id
       where o.restaurant_id = v_restaurant and o.status = 'pending'), '[]'::jsonb),
    'calls', coalesce((
      select jsonb_agg(app_private.request_json(sr)
                       || jsonb_build_object('table_id', t.id, 'table_number', t.number, 'table_label', t.label)
                       order by sr.created_at)
        from public.service_requests sr
        join public.tables t on t.id = sr.table_id
       where sr.restaurant_id = v_restaurant and sr.status in ('open', 'accepted')), '[]'::jsonb)
  );
end;
$$;

create or replace function app_private.owner_live_board_pre30()
returns jsonb
language plpgsql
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
               'counter_at', ts.counter_at,
               'customer_name', app_private.running_bill_json(ts) -> 'customer_name',
               'tokens', app_private.running_bill_json(ts) -> 'tokens') order by ts.counter_at)
        from public.table_sessions ts
        join public.tables t on t.id = ts.table_id
       where ts.restaurant_id = v_restaurant and ts.status = 'at_counter'), '[]'::jsonb),
    -- which guest of the table sent each waiting order (Guest 1, Guest 2…),
    -- and whether it is a NEW phone at a table where others already have food
    'pending_meta', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id,
               'guest_no', (select count(*) from public.table_sessions ts2
                             where ts2.table_id = ts.table_id and ts2.status in ('open', 'bill_requested')
                               and (ts2.opened_at, ts2.bill_no) <= (ts.opened_at, ts.bill_no)),
               'new_phone', not exists (select 1 from public.orders o2
                                         where o2.session_id = o.session_id and o2.status = 'accepted')
                            and exists (select 1 from public.table_sessions ts3
                                          join public.orders o3 on o3.session_id = ts3.id and o3.status = 'accepted'
                                         where ts3.table_id = ts.table_id and ts3.id <> ts.id
                                           and ts3.status in ('open', 'bill_requested'))))
        from public.orders o
        join public.table_sessions ts on ts.id = o.session_id
       where o.restaurant_id = v_restaurant and o.status = 'pending'), '[]'::jsonb),
    -- kitchen board: accepted table rounds not yet served (oldest first)
    'kitchen', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'session_id', o.session_id, 'round_no', o.round_no,
               'table_number', t.number, 'table_label', t.label,
               'customer_name', o.customer_name, 'note', o.note,
               'decided_at', o.decided_at,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', oi.id, 'name', oi.name_snapshot, 'qty', oi.qty,
                          'modifiers', oi.modifiers_snapshot, 'line_total', oi.line_total)
                        order by oi.created_at, oi.id)
                   from public.order_items oi where oi.order_id = o.id and oi.status = 'active'), '[]'::jsonb)
             ) order by o.decided_at)
        from public.orders o
        join public.table_sessions ts on ts.id = o.session_id
        join public.tables t on t.id = ts.table_id
       where o.restaurant_id = v_restaurant and o.status = 'accepted' and o.served_at is null
         and ts.status in ('open', 'bill_requested', 'at_counter')
         and o.decided_at > now() - interval '12 hours'), '[]'::jsonb),
    'accepting_orders', (select r.accepting_orders from public.restaurants r where r.id = v_restaurant),
    'off_tables', coalesce((
      select jsonb_agg(t.id) from public.tables t
       where t.restaurant_id = v_restaurant and t.is_active and t.ordering_off), '[]'::jsonb));
end;
$$;

-- One table opened on the owner's screen: every running bill in full, and who just paid.
create or replace function public.owner_table_bills(p_table_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_table public.tables;
begin
  select * into v_table from public.tables t where t.id = p_table_id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_table.restaurant_id, 'any');
  perform app_private.expire_stale_orders(v_table.restaurant_id);
  return jsonb_build_object(
    'bills', coalesce((
      select jsonb_agg(public.owner_get_session(ts.id) order by ts.opened_at, ts.bill_no)
        from public.table_sessions ts
       where ts.table_id = v_table.id and ts.status in ('open', 'bill_requested')), '[]'::jsonb),
    'paid', coalesce((
      select jsonb_agg(app_private.running_bill_json(x::public.table_sessions)
                       || jsonb_build_object('paid_at', x.paid_at) order by x.paid_at desc)
        from (select ts.* from public.table_sessions ts
               where ts.table_id = v_table.id and ts.status = 'paid'
                 and ts.paid_at > now() - interval '2 hours'
               order by ts.paid_at desc limit 5) x), '[]'::jsonb));
end;
$$;
revoke execute on function public.owner_table_bills(uuid) from public, anon;
grant execute on function public.owner_table_bills(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 3. Live menu: a version per restaurant + a ping to open guest pages
-- ---------------------------------------------------------------------
create table if not exists app_private.menu_versions (
  restaurant_id uuid primary key references public.restaurants (id),
  version       bigint not null default 1
);
revoke all on app_private.menu_versions from public, anon, authenticated;

create or replace function app_private.menu_version(p_restaurant_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select v.version from app_private.menu_versions v
                    where v.restaurant_id = p_restaurant_id), 0);
$$;
revoke execute on function app_private.menu_version(uuid) from public, anon, authenticated;

create or replace function app_private.menu_changed(p_restaurant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into app_private.menu_versions as v (restaurant_id, version) values (p_restaurant_id, 1)
  on conflict (restaurant_id) do update set version = v.version + 1;
  -- A realtime problem must never block the owner's change.
  begin
    perform realtime.send('{}'::jsonb, 'menu', 'menu:' || p_restaurant_id, true);
  exception when others then
    null;
  end;
end;
$$;
revoke execute on function app_private.menu_changed(uuid) from public, anon, authenticated;

-- Menu tables: once per statement, so moving 40 dishes sends one ping, not 40.
create or replace function app_private.notify_menu_rows()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app_private.menu_changed(x.restaurant_id)
     from (select distinct n.restaurant_id from new_rows n) x;
  return null;
end;
$$;

do $do$
declare
  v_tbl text;
begin
  foreach v_tbl in array array['categories', 'menu_items', 'modifier_groups', 'modifier_options'] loop
    execute format('drop trigger if exists menu_live_insert on public.%I', v_tbl);
    execute format('drop trigger if exists menu_live_update on public.%I', v_tbl);
    execute format('create trigger menu_live_insert after insert on public.%I
                      referencing new table as new_rows
                      for each statement execute function app_private.notify_menu_rows()', v_tbl);
    execute format('create trigger menu_live_update after update on public.%I
                      referencing new table as new_rows
                      for each statement execute function app_private.notify_menu_rows()', v_tbl);
  end loop;
end;
$do$;

-- Table switches and the shop settings a guest can see.
create or replace function app_private.notify_menu_switch()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'tables' then
    perform app_private.menu_changed((to_jsonb(new) ->> 'restaurant_id')::uuid);
  else
    perform app_private.menu_changed(new.id);
  end if;
  return null;
end;
$$;
drop trigger if exists menu_live_tables on public.tables;
create trigger menu_live_tables after update of ordering_off, is_open, is_active, label on public.tables
  for each row
  when ((old.ordering_off, old.is_open, old.is_active, old.label)
        is distinct from (new.ordering_off, new.is_open, new.is_active, new.label))
  execute function app_private.notify_menu_switch();

drop trigger if exists menu_live_restaurant on public.restaurants;
create trigger menu_live_restaurant
  after update of name, logo_url, brand_color, tax_percent, strict_mode, is_active, plan_expires_at,
                  accepting_orders, parcel_accepting_orders, parcel_pay_mode, features,
                  guest_wifi_name, guest_wifi_password, google_review_url on public.restaurants
  for each row
  when ((old.name, old.logo_url, old.brand_color, old.tax_percent, old.strict_mode, old.is_active,
         old.plan_expires_at, old.accepting_orders, old.parcel_accepting_orders, old.parcel_pay_mode,
         old.features, old.guest_wifi_name, old.guest_wifi_password, old.google_review_url)
        is distinct from
        (new.name, new.logo_url, new.brand_color, new.tax_percent, new.strict_mode, new.is_active,
         new.plan_expires_at, new.accepting_orders, new.parcel_accepting_orders, new.parcel_pay_mode,
         new.features, new.guest_wifi_name, new.guest_wifi_password, new.google_review_url))
  execute function app_private.notify_menu_switch();

create or replace function app_private.customer_get_my_session_impl(p_qr_token text)
returns jsonb
language plpgsql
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

  -- the running bill of THIS phone on this table (other guests' bills are their own business)
  select * into v_live from public.table_sessions ts
   where ts.id = v_session and ts.table_id = v_table.id and ts.status in ('open', 'bill_requested');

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
    'paid_here_recently', app_private.paid_here_recently(v_table.id, v_uid),
    'menu_version', app_private.menu_version(v_table.restaurant_id));
end;
$$;

create or replace function public.customer_get_table(p_qr_token text)
returns jsonb
language plpgsql
stable security definer
set search_path = ''
as $$
declare
  v_json jsonb := public.customer_get_table_base(p_qr_token);
  v_rest public.restaurants;
begin
  select r.* into v_rest from public.tables tb join public.restaurants r on r.id = tb.restaurant_id
   where tb.qr_token = p_qr_token;
  return app_private.apply_features(v_json, v_rest.features)
         || jsonb_build_object('live_id', v_rest.id, 'menu_version', app_private.menu_version(v_rest.id));
end;
$$;

create or replace function public.customer_get_parcel(p_qr_token text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_json     jsonb := public.customer_get_parcel_base(p_qr_token);
  v_features jsonb;
  v_id       uuid;
begin
  select r.features, r.id into v_features, v_id from public.restaurants r where r.parcel_qr_token = p_qr_token;
  v_json := app_private.apply_features(v_json, v_features);
  -- parcel switched off: the Parcel QR shows "paused" (no menu ordering)
  if not app_private.feature_on(v_features, 'parcel') then
    v_json := jsonb_set(v_json, '{ordering_status}', '"paused"'::jsonb);
  end if;
  return v_json || jsonb_build_object('live_id', v_id, 'menu_version', app_private.menu_version(v_id));
end;
$$;

create or replace function app_private.can_listen(p_topic text)
returns boolean
language plpgsql
stable security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or p_topic is null then
    return false;
  end if;
  if p_topic ~ '^restaurant:[0-9a-f-]{36}$' then
    return app_private.is_staff_of(substr(p_topic, 12)::uuid);
  elsif p_topic ~ '^status:[0-9a-f-]{36}$' then
    return app_private.is_staff_of(substr(p_topic, 8)::uuid);
  elsif p_topic ~ '^session:[0-9a-f-]{36}$' then
    return exists (select 1 from public.session_devices sd
                    where sd.session_id = substr(p_topic, 9)::uuid
                      and sd.device_user_id = (select auth.uid()))
        or exists (select 1 from public.table_sessions ts
                    where ts.id = substr(p_topic, 9)::uuid and app_private.is_staff_of(ts.restaurant_id));
  elsif p_topic ~ '^menu:[0-9a-f-]{36}$' then
    -- the ping is empty; the menu itself is public to anyone who scans the QR
    return true;
  end if;
  return false;
end;
$$;
