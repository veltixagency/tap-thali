-- =====================================================================
-- 0015 ORDER INBOX + CANCEL REQUESTS
-- 1. After an order is accepted the guest can only ASK to cancel it; staff
--    allow (its items are cancelled, bill recalculated) or keep it.
-- 2. The live board lists open cancel requests next to the waiting orders.
-- 3. Bills show each round's cancel request and the answer.
-- =====================================================================

alter table public.orders
  add column if not exists cancel_requested_at timestamptz,
  add column if not exists cancel_note text check (cancel_note is null or char_length(cancel_note) <= 120),
  add column if not exists cancel_result text check (cancel_result is null or cancel_result in ('allowed', 'kept')),
  add column if not exists cancel_decided_at timestamptz,
  add column if not exists cancel_decided_by uuid references auth.users (id) on delete set null;

create index if not exists orders_cancel_open on public.orders (restaurant_id)
  where cancel_requested_at is not null and cancel_result is null;

-- ---------------------------------------------------------------------
-- Bill JSON: same as before + cancel request fields per round
-- ---------------------------------------------------------------------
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
               'cancel_requested_at', o.cancel_requested_at,
               'cancel_note', case when p_for_staff or o.device_user_id = p_viewer then o.cancel_note end,
               'cancel_result', o.cancel_result,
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

-- ---------------------------------------------------------------------
-- Guest: ask to cancel an ACCEPTED round of your own (pending rounds use
-- customer_cancel_pending_order, which cancels at once).
-- ---------------------------------------------------------------------
create or replace function public.customer_request_cancel(p_order_id uuid, p_note text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_order   public.orders;
  v_session public.table_sessions;
  v_note    text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if v_note is not null and char_length(v_note) > 120 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select * into v_order from public.orders o
   where o.id = p_order_id and o.device_user_id = v_uid
   for update;
  if not found or v_order.status <> 'accepted' then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
  end if;
  select * into v_session from public.table_sessions ts where ts.id = v_order.session_id;
  if v_session.status not in ('open', 'bill_requested') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  if v_order.cancel_requested_at is not null then
    -- asked already (open or answered): nothing new to do
    return jsonb_build_object('order_id', v_order.id, 'cancel_requested_at', v_order.cancel_requested_at,
                              'cancel_result', v_order.cancel_result);
  end if;
  if not exists (select 1 from public.order_items oi where oi.order_id = v_order.id and oi.status = 'active') then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
  end if;

  update public.orders o
     set cancel_requested_at = now(), cancel_note = v_note
   where o.id = v_order.id;
  return jsonb_build_object('order_id', v_order.id, 'cancel_requested_at', now(), 'cancel_result', null);
end;
$$;

-- ---------------------------------------------------------------------
-- Staff: answer a cancel request. 'allow' cancels the round's items.
-- Needs discount rights (it lowers the bill), same as marking items.
-- ---------------------------------------------------------------------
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
    if v_session.status not in ('open', 'bill_requested') then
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

-- Offline-safe wrapper (same pattern as the other owner_* actions)
create or replace function public.owner_decide_cancel(p_order_id uuid, p_allow boolean, p_client_action_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'decide_cancel',
    app_private.owner_decide_cancel_impl(p_order_id, p_allow));
end;
$$;

-- ---------------------------------------------------------------------
-- Live board: everything it had + open cancel requests (oldest first)
-- ---------------------------------------------------------------------
alter function public.owner_live_board() rename to owner_live_board_base;
alter function public.owner_live_board_base() set schema app_private;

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
         and ts.status in ('open', 'bill_requested')), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- Realtime: a new cancel request (or its answer) pings the board and the bill.
-- ---------------------------------------------------------------------
drop trigger if exists live_change_cancel on public.orders;
create trigger live_change_cancel after update of cancel_requested_at, cancel_result on public.orders
  for each row when (old.cancel_requested_at is distinct from new.cancel_requested_at
                     or old.cancel_result is distinct from new.cancel_result)
  execute function app_private.notify_live_change();

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke execute on function app_private.owner_live_board_base() from public, anon, authenticated;
revoke execute on function app_private.owner_decide_cancel_impl(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.customer_request_cancel(uuid, text) from public, anon;
revoke execute on function public.owner_decide_cancel(uuid, boolean, uuid) from public, anon;
revoke execute on function public.owner_live_board() from public, anon;

grant execute on function public.customer_request_cancel(uuid, text) to authenticated;
grant execute on function public.owner_decide_cancel(uuid, boolean, uuid) to authenticated;
grant execute on function public.owner_live_board() to authenticated;
