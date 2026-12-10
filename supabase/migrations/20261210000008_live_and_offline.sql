-- =====================================================================
-- 0008 LIVE UPDATES + OFFLINE SAFETY (step 3)
--
--  1. processed_actions: an owner action sent twice (offline outbox replay,
--     lost response, double tap) is applied ONCE. Every owner_* function that
--     changes orders or bills gets an optional p_client_action_id.
--  2. restaurants.owner_seen_at + owner_heartbeat(): we know when the owner's
--     device is offline. While it is, pending orders do NOT expire.
--  3. Customers see owner_online and the guest Wi-Fi in customer_get_table.
--  4. Realtime: triggers send a tiny "something changed" ping on private
--     channels. The ping carries no customer data; apps refetch through RPCs.
--  5. owner_live_board(): one call that gives the owner's live screen.
--
-- Pattern used for (1) and (3): the existing function is moved to
-- app_private as <name>_impl (unchanged, still does every check) and a thin
-- public wrapper with the same name adds the new behaviour.
-- =====================================================================

-- ---------------------------------------------------------------------
-- New columns
-- ---------------------------------------------------------------------
alter table public.restaurants
  add column owner_seen_at        timestamptz,
  add column guest_wifi_name      text check (guest_wifi_name is null or char_length(guest_wifi_name) between 1 and 40),
  add column guest_wifi_password  text check (guest_wifi_password is null or char_length(guest_wifi_password) between 1 and 63);

grant update (guest_wifi_name, guest_wifi_password) on public.restaurants to authenticated;

-- The heartbeat changes owner_seen_at every 20 s: that is not a settings change.
create or replace function app_private.audit_restaurant_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (to_jsonb(old) - 'last_bill_no' - 'updated_at' - 'owner_seen_at')
     is distinct from (to_jsonb(new) - 'last_bill_no' - 'updated_at' - 'owner_seen_at') then
    perform app_private.audit(new.id, 'update', 'restaurants', new.id::text, to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- 1. processed_actions (no grants: only functions below touch it)
-- ---------------------------------------------------------------------
create table public.processed_actions (
  client_action_id  uuid primary key,
  restaurant_id     uuid not null references public.restaurants (id) on delete cascade,
  actor_id          uuid not null,
  action            text not null check (char_length(action) between 1 and 60),
  result            jsonb not null,
  created_at        timestamptz not null default now()
);
alter table public.processed_actions enable row level security;
create index processed_actions_restaurant_time on public.processed_actions (restaurant_id, created_at);

-- Returns the stored result if this action id was already applied, else null.
-- Takes a transaction lock on the id so two copies arriving together are serialised.
create or replace function app_private.action_replay(p_client_action_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.processed_actions;
begin
  if p_client_action_id is null then
    return null;
  end if;
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_client_action_id::text, 42));
  select * into v_row from public.processed_actions pa where pa.client_action_id = p_client_action_id;
  if not found then
    return null;
  end if;
  if v_row.actor_id <> (select auth.uid()) then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  return v_row.result || jsonb_build_object('replayed', true);
end;
$$;

create or replace function app_private.action_record(p_client_action_id uuid, p_action text, p_result jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
begin
  if p_client_action_id is not null then
    select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
    if v_restaurant is not null then
      insert into public.processed_actions (client_action_id, restaurant_id, actor_id, action, result)
      values (p_client_action_id, v_restaurant, (select auth.uid()), p_action, p_result);
    end if;
  end if;
  return p_result;
end;
$$;

-- Move the old functions to app_private (bodies unchanged).
alter function public.owner_decide_order(uuid, text, text, uuid[]) rename to owner_decide_order_impl;
alter function public.owner_decide_order_impl(uuid, text, text, uuid[]) set schema app_private;
alter function public.owner_mark_item(uuid, text) rename to owner_mark_item_impl;
alter function public.owner_mark_item_impl(uuid, text) set schema app_private;
alter function public.owner_add_discount(uuid, text, numeric, text, uuid) rename to owner_add_discount_impl;
alter function public.owner_add_discount_impl(uuid, text, numeric, text, uuid) set schema app_private;
alter function public.owner_remove_discount(uuid) rename to owner_remove_discount_impl;
alter function public.owner_remove_discount_impl(uuid) set schema app_private;
alter function public.owner_mark_paid(uuid, jsonb) rename to owner_mark_paid_impl;
alter function public.owner_mark_paid_impl(uuid, jsonb) set schema app_private;
alter function public.owner_undo_payment(uuid) rename to owner_undo_payment_impl;
alter function public.owner_undo_payment_impl(uuid) set schema app_private;
alter function public.owner_reopen_bill(uuid, text) rename to owner_reopen_bill_impl;
alter function public.owner_reopen_bill_impl(uuid, text) set schema app_private;
alter function public.owner_close_unpaid(uuid, text) rename to owner_close_unpaid_impl;
alter function public.owner_close_unpaid_impl(uuid, text) set schema app_private;
alter function public.owner_set_table_open(uuid, boolean) rename to owner_set_table_open_impl;
alter function public.owner_set_table_open_impl(uuid, boolean) set schema app_private;
alter function public.owner_block_device(uuid, text) rename to owner_block_device_impl;
alter function public.owner_block_device_impl(uuid, text) set schema app_private;
alter function public.customer_get_table(text) rename to customer_get_table_impl;
alter function public.customer_get_table_impl(text) set schema app_private;
alter function public.customer_get_my_session(text) rename to customer_get_my_session_impl;
alter function public.customer_get_my_session_impl(text) set schema app_private;

-- ---------------------------------------------------------------------
-- 2. Owner online / offline
-- ---------------------------------------------------------------------
-- Owner device is "offline" when the last heartbeat is older than 60 s.
-- (null = never sent one yet = treated as online, so normal expiry applies.)
create or replace function app_private.owner_is_offline(p_restaurant public.restaurants)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_restaurant.owner_seen_at is not null and p_restaurant.owner_seen_at < now() - interval '60 seconds';
$$;

-- Pending rounds older than 10 minutes become 'expired' — but NOT while the
-- owner's device is offline: then they keep waiting (expiry pushed forward).
create or replace function app_private.expire_stale_orders(p_restaurant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rest    public.restaurants;
  v_session uuid;
begin
  select * into v_rest from public.restaurants r where r.id = p_restaurant_id;
  if app_private.owner_is_offline(v_rest) then
    update public.orders o
       set expires_at = now() + interval '10 minutes'
     where o.restaurant_id = p_restaurant_id and o.status = 'pending'
       and o.expires_at < now() + interval '9 minutes';
    return;
  end if;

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

-- Marks the owner device as seen. Coming back after being offline gives every
-- waiting order a fresh 10 minutes, so nothing expires the moment the net returns.
create or replace function app_private.touch_owner_seen(p_restaurant_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rest public.restaurants;
begin
  select * into v_rest from public.restaurants r where r.id = p_restaurant_id for update;
  if app_private.owner_is_offline(v_rest) then
    update public.orders o
       set expires_at = greatest(o.expires_at, now() + interval '10 minutes')
     where o.restaurant_id = p_restaurant_id and o.status = 'pending';
  end if;
  if v_rest.owner_seen_at is null or v_rest.owner_seen_at < now() - interval '5 seconds' then
    update public.restaurants r set owner_seen_at = now() where r.id = p_restaurant_id;
  end if;
end;
$$;

create or replace function public.owner_heartbeat()
returns jsonb
language plpgsql
volatile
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
  return jsonb_build_object(
    'server_time', now(),
    'pending_count', (select count(*) from public.orders o
                       where o.restaurant_id = v_restaurant and o.status = 'pending'));
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Customer wrappers (owner_online + guest Wi-Fi)
-- ---------------------------------------------------------------------
create or replace function public.customer_get_table(p_qr_token text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_rest   public.restaurants;
begin
  v_result := app_private.customer_get_table_impl(p_qr_token);
  select r.* into v_rest from public.restaurants r join public.tables t on t.restaurant_id = r.id
   where t.qr_token = p_qr_token;
  return v_result || jsonb_build_object(
    'owner_online', not app_private.owner_is_offline(v_rest),
    'guest_wifi', case when v_rest.guest_wifi_name is not null then
                    jsonb_build_object('name', v_rest.guest_wifi_name, 'password', v_rest.guest_wifi_password)
                  end);
end;
$$;

create or replace function public.customer_get_my_session(p_qr_token text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_result jsonb;
  v_rest   public.restaurants;
begin
  v_result := app_private.customer_get_my_session_impl(p_qr_token);
  select r.* into v_rest from public.restaurants r join public.tables t on t.restaurant_id = r.id
   where t.qr_token = p_qr_token;
  return v_result || jsonb_build_object('owner_online', not app_private.owner_is_offline(v_rest),
                                        'server_time', now());
end;
$$;

-- ---------------------------------------------------------------------
-- 1b. Owner wrappers with p_client_action_id (applied once)
-- ---------------------------------------------------------------------
create or replace function public.owner_decide_order(
  p_order_id uuid, p_decision text, p_reason text default null, p_remove_item_ids uuid[] default '{}',
  p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'decide_order',
    app_private.owner_decide_order_impl(p_order_id, p_decision, p_reason, coalesce(p_remove_item_ids, '{}')));
end;
$$;

create or replace function public.owner_mark_item(p_order_item_id uuid, p_status text, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'mark_item',
    app_private.owner_mark_item_impl(p_order_item_id, p_status));
end;
$$;

create or replace function public.owner_add_discount(
  p_session_id uuid, p_type text, p_value numeric, p_reason text, p_order_item_id uuid default null,
  p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'add_discount',
    app_private.owner_add_discount_impl(p_session_id, p_type, p_value, p_reason, p_order_item_id));
end;
$$;

create or replace function public.owner_remove_discount(p_discount_id uuid, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'remove_discount',
    app_private.owner_remove_discount_impl(p_discount_id));
end;
$$;

create or replace function public.owner_mark_paid(p_session_id uuid, p_payments jsonb, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'mark_paid',
    app_private.owner_mark_paid_impl(p_session_id, p_payments));
end;
$$;

create or replace function public.owner_undo_payment(p_session_id uuid, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'undo_payment',
    app_private.owner_undo_payment_impl(p_session_id));
end;
$$;

create or replace function public.owner_reopen_bill(p_session_id uuid, p_reason text, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'reopen_bill',
    app_private.owner_reopen_bill_impl(p_session_id, p_reason));
end;
$$;

create or replace function public.owner_close_unpaid(p_session_id uuid, p_note text, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'close_unpaid',
    app_private.owner_close_unpaid_impl(p_session_id, p_note));
end;
$$;

create or replace function public.owner_set_table_open(p_table_id uuid, p_open boolean, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'set_table_open',
    app_private.owner_set_table_open_impl(p_table_id, p_open));
end;
$$;

create or replace function public.owner_block_device(p_order_id uuid, p_reason text default null, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'block_device',
    app_private.owner_block_device_impl(p_order_id, p_reason));
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Owner live board: tables + waiting orders in one call (also a heartbeat)
-- ---------------------------------------------------------------------
create or replace function public.owner_live_board()
returns jsonb
language plpgsql
volatile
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

  return jsonb_build_object(
    'server_time', now(),
    'strict_mode', (select r.strict_mode from public.restaurants r where r.id = v_restaurant),
    'tables', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'number', t.number, 'label', t.label, 'is_open', t.is_open,
               'session', (
                 select jsonb_build_object(
                          'id', ts.id, 'status', ts.status, 'bill_no', ts.bill_no,
                          'grand_total', ts.grand_total, 'opened_at', ts.opened_at,
                          'pending_count', (select count(*) from public.orders o
                                             where o.session_id = ts.id and o.status = 'pending'),
                          'accepted_count', (select count(*) from public.orders o
                                              where o.session_id = ts.id and o.status = 'accepted'))
                   from public.table_sessions ts
                  where ts.table_id = t.id and ts.status in ('open', 'bill_requested'))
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
       where o.restaurant_id = v_restaurant and o.status = 'pending'), '[]'::jsonb)
  );
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Realtime pings on private channels
--    restaurant:<id>  -> staff of that restaurant
--    session:<id>     -> phones that ordered in that bill
-- ---------------------------------------------------------------------
create or replace function app_private.can_listen(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or p_topic is null then
    return false;
  end if;
  if p_topic ~ '^restaurant:[0-9a-f-]{36}$' then
    return app_private.is_staff_of(substr(p_topic, 12)::uuid);
  elsif p_topic ~ '^session:[0-9a-f-]{36}$' then
    return exists (select 1 from public.session_devices sd
                    where sd.session_id = substr(p_topic, 9)::uuid
                      and sd.device_user_id = (select auth.uid()))
        or exists (select 1 from public.table_sessions ts
                    where ts.id = substr(p_topic, 9)::uuid and app_private.is_staff_of(ts.restaurant_id));
  end if;
  return false;
end;
$$;

create policy live_listen on realtime.messages for select to authenticated
  using ((select app_private.can_listen((select realtime.topic()))));

create or replace function app_private.notify_live_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session uuid;
begin
  if tg_table_name = 'orders' then
    v_session := (to_jsonb(new) ->> 'session_id')::uuid;
  elsif tg_table_name = 'table_sessions' then
    v_session := new.id;
  end if;
  -- A realtime problem must never block an order or a payment.
  begin
    perform realtime.send(jsonb_build_object('t', tg_table_name, 'id', new.id),
                          'changed', 'restaurant:' || new.restaurant_id, true);
    if v_session is not null then
      perform realtime.send(jsonb_build_object('t', tg_table_name),
                            'changed', 'session:' || v_session, true);
    end if;
  exception when others then
    null;
  end;
  return null;
end;
$$;

create trigger live_change after insert on public.orders
  for each row execute function app_private.notify_live_change();
create trigger live_change_status after update on public.orders
  for each row when (old.status is distinct from new.status)
  execute function app_private.notify_live_change();
create trigger live_change after update on public.table_sessions
  for each row when (old.status is distinct from new.status or old.grand_total is distinct from new.grand_total)
  execute function app_private.notify_live_change();
create trigger live_change after update of is_open on public.tables
  for each row when (old.is_open is distinct from new.is_open)
  execute function app_private.notify_live_change();

-- ---------------------------------------------------------------------
-- Permissions (same rule as 0006: lock, then open exactly what is needed)
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema app_private from public, anon, authenticated;

grant execute on function app_private.is_platform_admin() to authenticated;
grant execute on function app_private.is_staff_of(uuid) to authenticated;
grant execute on function app_private.is_owner_of(uuid) to authenticated;
grant execute on function app_private.can_listen(text) to authenticated;
grant execute on function app_private.storage_folder_restaurant(text) to authenticated;

grant execute on function public.customer_get_table(text) to anon, authenticated;
grant execute on function public.customer_place_order(text, jsonb, text, text, text, double precision, double precision) to authenticated;
grant execute on function public.customer_get_my_session(text) to authenticated;
grant execute on function public.customer_request_bill(text) to authenticated;
grant execute on function public.customer_cancel_pending_order(uuid) to authenticated;

grant execute on function public.owner_decide_order(uuid, text, text, uuid[], uuid) to authenticated;
grant execute on function public.owner_mark_item(uuid, text, uuid) to authenticated;
grant execute on function public.owner_add_discount(uuid, text, numeric, text, uuid, uuid) to authenticated;
grant execute on function public.owner_remove_discount(uuid, uuid) to authenticated;
grant execute on function public.owner_mark_paid(uuid, jsonb, uuid) to authenticated;
grant execute on function public.owner_undo_payment(uuid, uuid) to authenticated;
grant execute on function public.owner_reopen_bill(uuid, text, uuid) to authenticated;
grant execute on function public.owner_close_unpaid(uuid, text, uuid) to authenticated;
grant execute on function public.owner_set_table_open(uuid, boolean, uuid) to authenticated;
grant execute on function public.owner_regenerate_qr(uuid) to authenticated;
grant execute on function public.owner_set_table_count(uuid, integer) to authenticated;
grant execute on function public.owner_block_device(uuid, text, uuid) to authenticated;
grant execute on function public.owner_unblock_device(uuid, uuid) to authenticated;
grant execute on function public.owner_get_session(uuid) to authenticated;
grant execute on function public.owner_update_staff(uuid, text, boolean, boolean) to authenticated;
grant execute on function public.owner_remove_staff(uuid) to authenticated;
grant execute on function public.owner_heartbeat() to authenticated;
grant execute on function public.owner_live_board() to authenticated;
grant execute on function public.staff_mark_password_changed() to authenticated;
grant execute on function public.admin_set_restaurant_status(uuid, boolean, timestamptz) to authenticated;

grant execute on function public.admin_create_restaurant(text, text, uuid, integer) to service_role;
grant execute on function public.owner_add_staff_member(uuid, uuid, text, boolean, boolean) to service_role;
grant execute on function public.owner_restaurant_of(uuid) to service_role;
