-- =====================================================================
-- 0005 OWNER, STAFF AND ADMIN FUNCTIONS
-- Every function: checks the caller's role for THIS restaurant, locks the
-- rows it changes, recalculates the bill when money changes, writes audit_log.
-- =====================================================================

-- Small helper: load a session the caller is allowed to act on, locked.
create or replace function app_private.lock_session_for_staff(p_session_id uuid, p_need text)
returns public.table_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
begin
  select * into v_session from public.table_sessions ts where ts.id = p_session_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_session.restaurant_id, p_need);
  return v_session;
end;
$$;

-- ---------------------------------------------------------------------
-- Accept / reject a round. Accept can drop items that ran out.
-- ---------------------------------------------------------------------
create or replace function public.owner_decide_order(
  p_order_id uuid, p_decision text, p_reason text default null, p_remove_item_ids uuid[] default '{}')
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order   public.orders;
  v_session public.table_sessions;
  v_reason  text := nullif(btrim(p_reason), '');
begin
  select * into v_order from public.orders o where o.id = p_order_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_order.restaurant_id, 'any');

  if p_decision not in ('accept', 'reject') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  if v_order.status <> 'pending' then
    raise exception 'ORDER_ALREADY_DECIDED' using errcode = 'P0001';
  end if;
  if v_order.expires_at <= now() then
    perform app_private.expire_stale_orders(v_order.restaurant_id);
    return jsonb_build_object('order_id', v_order.id, 'status', 'expired');
  end if;

  select * into v_session from public.table_sessions ts where ts.id = v_order.session_id for update;
  if v_session.status not in ('open', 'bill_requested') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;

  if p_decision = 'accept' then
    if coalesce(array_length(p_remove_item_ids, 1), 0) > 0 then
      update public.order_items oi set status = 'cancelled'
       where oi.order_id = v_order.id and oi.id = any (p_remove_item_ids);
    end if;
    if not exists (select 1 from public.order_items oi where oi.order_id = v_order.id and oi.status = 'active') then
      p_decision := 'reject';
      v_reason := coalesce(v_reason, 'Items not available');
    end if;
  end if;

  if p_decision = 'accept' then
    update public.orders o set status = 'accepted', decided_at = now(), decided_by = (select auth.uid())
     where o.id = v_order.id;
    perform app_private.recalculate_session_total(v_session.id);
  else
    if v_reason is null or char_length(v_reason) not between 2 and 200 then
      raise exception 'REASON_REQUIRED' using errcode = 'P0001';
    end if;
    update public.orders o
       set status = 'rejected', decided_at = now(), decided_by = (select auth.uid()), reject_reason = v_reason
     where o.id = v_order.id;
    perform app_private.cancel_session_if_empty(v_session.id);
  end if;

  perform app_private.audit(v_order.restaurant_id, 'order_' || p_decision || 'ed', 'orders', v_order.id::text,
                            jsonb_build_object('status', 'pending'),
                            jsonb_build_object('reason', v_reason, 'removed_items', p_remove_item_ids));
  return jsonb_build_object('order_id', v_order.id,
                            'status', case when p_decision = 'accept' then 'accepted' else 'rejected' end);
end;
$$;

-- ---------------------------------------------------------------------
-- Mark an item not served / cancelled (or back to active).
-- ---------------------------------------------------------------------
create or replace function public.owner_mark_item(p_order_item_id uuid, p_status text)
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

  if v_order.status <> 'accepted' or v_session.status not in ('open', 'bill_requested') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;

  update public.order_items oi set status = p_status where oi.id = v_item.id;
  v_session := app_private.recalculate_session_total(v_session.id);
  perform app_private.audit(v_item.restaurant_id, 'item_marked', 'order_items', v_item.id::text,
                            jsonb_build_object('status', v_item.status), jsonb_build_object('status', p_status));
  return jsonb_build_object('order_item_id', v_item.id, 'status', p_status, 'grand_total', v_session.grand_total);
end;
$$;

-- ---------------------------------------------------------------------
-- Discounts (reason required, never bigger than the bill)
-- ---------------------------------------------------------------------
create or replace function public.owner_add_discount(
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
  if v_session.status not in ('open', 'bill_requested') then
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

create or replace function public.owner_remove_discount(p_discount_id uuid)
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
  if v_session.status not in ('open', 'bill_requested') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  update public.discounts d set removed_at = now() where d.id = v_discount.id;
  v_session := app_private.recalculate_session_total(v_session.id);
  perform app_private.audit(v_session.restaurant_id, 'discount_removed', 'discounts', v_discount.id::text,
                            to_jsonb(v_discount), null);
  return jsonb_build_object('grand_total', v_session.grand_total);
end;
$$;

-- ---------------------------------------------------------------------
-- Payment done: ONE transaction saves payments, closes the bill, frees the table.
-- p_payments: [{"method": "upi"|"cash"|"card", "amount": number}] summing to the total.
-- ---------------------------------------------------------------------
create or replace function public.owner_mark_paid(p_session_id uuid, p_payments jsonb)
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
  if v_session.status not in ('open', 'bill_requested') then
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
  update public.tables t set is_open = false where t.id = v_session.table_id;

  perform app_private.audit(v_session.restaurant_id, 'payment_done', 'table_sessions', v_session.id::text,
                            jsonb_build_object('status', v_session.status),
                            jsonb_build_object('status', 'paid', 'payments', p_payments,
                                               'grand_total', v_session.grand_total));
  return jsonb_build_object('session_id', v_session.id, 'status', 'paid', 'grand_total', v_session.grand_total);
end;
$$;

-- Shared by undo (5 minutes, payment permission) and reopen (owner, any time).
create or replace function app_private.reopen_paid_session(p_session_id uuid, p_action text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
begin
  select * into v_session from public.table_sessions ts where ts.id = p_session_id for update;
  if v_session.status <> 'paid' then
    raise exception 'SESSION_NOT_PAID' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.table_sessions ts
              where ts.table_id = v_session.table_id and ts.status in ('open', 'bill_requested')) then
    raise exception 'TABLE_HAS_NEW_SESSION' using errcode = 'P0001';
  end if;

  update public.payments p set reversed_at = now(), reversed_by = (select auth.uid())
   where p.session_id = v_session.id and p.reversed_at is null;
  update public.table_sessions ts
     set status = 'bill_requested', paid_at = null, closed_at = null
   where ts.id = v_session.id;
  update public.tables t set is_open = true where t.id = v_session.table_id;

  perform app_private.audit(v_session.restaurant_id, p_action, 'table_sessions', v_session.id::text,
                            jsonb_build_object('status', 'paid', 'paid_at', v_session.paid_at),
                            jsonb_build_object('status', 'bill_requested', 'reason', p_reason));
  return jsonb_build_object('session_id', v_session.id, 'status', 'bill_requested');
end;
$$;

create or replace function public.owner_undo_payment(p_session_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_session public.table_sessions;
begin
  v_session := app_private.lock_session_for_staff(p_session_id, 'payment');
  if v_session.status <> 'paid' then
    raise exception 'SESSION_NOT_PAID' using errcode = 'P0001';
  end if;
  if v_session.paid_at <= now() - interval '5 minutes' then
    raise exception 'UNDO_WINDOW_OVER' using errcode = 'P0001';
  end if;
  return app_private.reopen_paid_session(p_session_id, 'payment_undone', null);
end;
$$;

create or replace function public.owner_reopen_bill(p_session_id uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_reason text := nullif(btrim(p_reason), '');
begin
  perform app_private.lock_session_for_staff(p_session_id, 'owner');
  if v_reason is null or char_length(v_reason) not between 2 and 200 then
    raise exception 'REASON_REQUIRED' using errcode = 'P0001';
  end if;
  return app_private.reopen_paid_session(p_session_id, 'bill_reopened', v_reason);
end;
$$;

-- ---------------------------------------------------------------------
-- Customer left without paying.
-- ---------------------------------------------------------------------
create or replace function public.owner_close_unpaid(p_session_id uuid, p_note text)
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
  if v_session.status not in ('open', 'bill_requested') then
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
  update public.tables t set is_open = false where t.id = v_session.table_id;

  perform app_private.audit(v_session.restaurant_id, 'closed_unpaid', 'table_sessions', v_session.id::text,
                            jsonb_build_object('status', v_session.status),
                            jsonb_build_object('note', v_note, 'grand_total', v_session.grand_total));
  return jsonb_build_object('session_id', v_session.id, 'status', 'unpaid_closed');
end;
$$;

-- ---------------------------------------------------------------------
-- Tables: open/close (strict mode), regenerate QR, set table count
-- ---------------------------------------------------------------------
create or replace function public.owner_set_table_open(p_table_id uuid, p_open boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_table public.tables;
begin
  select * into v_table from public.tables t where t.id = p_table_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_table.restaurant_id, 'any');
  if not v_table.is_active then
    raise exception 'TABLE_INACTIVE' using errcode = 'P0001';
  end if;
  if not p_open and exists (select 1 from public.table_sessions ts
                             where ts.table_id = v_table.id and ts.status in ('open', 'bill_requested')) then
    raise exception 'TABLE_HAS_OPEN_SESSION' using errcode = 'P0001';
  end if;
  update public.tables t set is_open = p_open where t.id = v_table.id;
  perform app_private.audit(v_table.restaurant_id, case when p_open then 'table_opened' else 'table_closed' end,
                            'tables', v_table.id::text, null, null);
  return jsonb_build_object('table_id', v_table.id, 'is_open', p_open);
end;
$$;

create or replace function public.owner_regenerate_qr(p_table_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_table public.tables;
  v_token text;
begin
  select * into v_table from public.tables t where t.id = p_table_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_table.restaurant_id, 'owner');
  update public.tables t set qr_token = app_private.new_qr_token() where t.id = v_table.id
  returning t.qr_token into v_token;
  -- the token itself is not written to the audit log
  perform app_private.audit(v_table.restaurant_id, 'qr_regenerated', 'tables', v_table.id::text, null, null);
  return jsonb_build_object('table_id', v_table.id, 'qr_token', v_token);
end;
$$;

create or replace function public.owner_set_table_count(p_restaurant_id uuid, p_count integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app_private.require_staff(p_restaurant_id, 'owner');
  if p_count is null or p_count not between 1 and 200 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.tables t
               join public.table_sessions ts on ts.table_id = t.id and ts.status in ('open', 'bill_requested')
              where t.restaurant_id = p_restaurant_id and t.number > p_count) then
    raise exception 'TABLE_HAS_OPEN_SESSION' using errcode = 'P0001';
  end if;

  insert into public.tables (restaurant_id, number)
  select p_restaurant_id, n from generate_series(1, p_count) n
  on conflict (restaurant_id, number) do update set is_active = true;

  update public.tables t set is_active = false, is_open = false
   where t.restaurant_id = p_restaurant_id and t.number > p_count and t.is_active;

  perform app_private.audit(p_restaurant_id, 'table_count_set', 'tables', null, null,
                            jsonb_build_object('count', p_count));
  return jsonb_build_object('active_tables', p_count);
end;
$$;

-- ---------------------------------------------------------------------
-- Block / unblock a phone for this restaurant
-- ---------------------------------------------------------------------
create or replace function public.owner_block_device(p_order_id uuid, p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_order public.orders;
begin
  select * into v_order from public.orders o where o.id = p_order_id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_order.restaurant_id, 'any');

  insert into public.blocked_devices (restaurant_id, device_user_id, blocked_by, reason)
  values (v_order.restaurant_id, v_order.device_user_id, (select auth.uid()), left(nullif(btrim(p_reason), ''), 200))
  on conflict do nothing;

  update public.orders o
     set status = 'rejected', reject_reason = 'Blocked', decided_at = now(), decided_by = (select auth.uid())
   where o.restaurant_id = v_order.restaurant_id and o.device_user_id = v_order.device_user_id
     and o.status = 'pending';
  perform app_private.cancel_session_if_empty(v_order.session_id);

  perform app_private.audit(v_order.restaurant_id, 'device_blocked', 'blocked_devices',
                            v_order.device_user_id::text, null, jsonb_build_object('reason', p_reason));
  return jsonb_build_object('blocked', true);
end;
$$;

create or replace function public.owner_unblock_device(p_restaurant_id uuid, p_device_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  perform app_private.require_staff(p_restaurant_id, 'owner');
  delete from public.blocked_devices b
   where b.restaurant_id = p_restaurant_id and b.device_user_id = p_device_user_id;
  perform app_private.audit(p_restaurant_id, 'device_unblocked', 'blocked_devices', p_device_user_id::text, null, null);
  return jsonb_build_object('blocked', false);
end;
$$;

-- ---------------------------------------------------------------------
-- Owner view of one bill (includes discount reasons and notes).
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
  return app_private.session_bill_json(v_session.id, null, true);
end;
$$;

-- ---------------------------------------------------------------------
-- Account: owner finished the forced password change.
-- ---------------------------------------------------------------------
create or replace function public.staff_mark_password_changed()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.staff s set must_change_password = false where s.user_id = (select auth.uid());
$$;

-- ---------------------------------------------------------------------
-- Platform admin
-- ---------------------------------------------------------------------
create or replace function public.admin_set_restaurant_status(
  p_restaurant_id uuid, p_is_active boolean, p_plan_expires_at timestamptz default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_before public.restaurants;
begin
  if not app_private.is_platform_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  select * into v_before from public.restaurants r where r.id = p_restaurant_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  update public.restaurants r
     set is_active = p_is_active, plan_expires_at = p_plan_expires_at
   where r.id = p_restaurant_id;
  return jsonb_build_object('restaurant_id', p_restaurant_id, 'is_active', p_is_active,
                            'plan_expires_at', p_plan_expires_at);
end;
$$;

-- Called ONLY by the admin-create-owner Edge Function (service_role) after it
-- has created the owner's login. Creates restaurant + owner link atomically.
create or replace function public.admin_create_restaurant(
  p_name text, p_slug text, p_owner_user_id uuid, p_table_count integer default 6)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_table_count is null or p_table_count not between 1 and 200 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  insert into public.restaurants (name, slug) values (btrim(p_name), lower(btrim(p_slug)))
  returning id into v_id;
  insert into public.staff (restaurant_id, user_id, role, can_discount, can_mark_paid, must_change_password)
  values (v_id, p_owner_user_id, 'owner', true, true, true);
  insert into public.tables (restaurant_id, number) select v_id, n from generate_series(1, p_table_count) n;
  perform app_private.audit(v_id, 'restaurant_created', 'restaurants', v_id::text, null,
                            jsonb_build_object('name', p_name, 'slug', p_slug));
  return jsonb_build_object('restaurant_id', v_id);
end;
$$;

-- Execute permissions for these functions are granted in 0006_function_grants.sql
