-- =====================================================================
-- 0030 CANCEL WITH A REASON + TABLE ORDER TOKENS
-- 1. A guest must pick a reason to cancel (table or parcel, before or after
--    accept). The owner's Live board shows guest cancels for 10 minutes and
--    every open cancel request, with the reason.
-- 2. Parcel orders that were already accepted (not paid) can ask to cancel;
--    staff allow or keep, like table orders.
-- 3. Table orders need the guest's name.
-- 4. When staff accept a table order it gets a daily token G-1, G-2 …
--    (reset every day, IST; separate from parcel tokens P-1, P-2 …).
--    The waiter matches the token with the guest before serving.
-- 5. Cancel counts by reason for Analytics.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------
alter table public.orders
  add column if not exists cancel_reason text
    check (cancel_reason is null or cancel_reason in ('wrong_item', 'too_slow', 'changed_plan', 'ordered_twice', 'other')),
  add column if not exists cancelled_at timestamptz,          -- guest cancelled before accept
  add column if not exists token_day date,
  add column if not exists token_no integer check (token_no is null or token_no > 0);
create unique index if not exists orders_table_token
  on public.orders (restaurant_id, token_day, token_no) where token_no is not null;

alter table public.restaurants
  add column if not exists table_token_day date,
  add column if not exists table_token_last integer not null default 0;

alter table public.parcel_rounds
  add column if not exists cancel_reason text
    check (cancel_reason is null or cancel_reason in ('wrong_item', 'too_slow', 'changed_plan', 'ordered_twice', 'other')),
  add column if not exists cancel_note text check (cancel_note is null or char_length(cancel_note) <= 120),
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_requested_at timestamptz,
  add column if not exists cancel_result text check (cancel_result is null or cancel_result in ('allowed', 'kept')),
  add column if not exists cancel_decided_at timestamptz,
  add column if not exists cancel_decided_by uuid references auth.users (id) on delete set null;

-- the board's realtime ping also fires for parcel cancel fields (parcel_round_change covers every update)

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
-- reason must be one of five; "other" needs a short note
create or replace function app_private.check_cancel_reason(p_reason text, p_note text)
returns text language plpgsql immutable set search_path = ''
as $$
declare
  v_note text := nullif(btrim(coalesce(p_note, '')), '');
begin
  if p_reason is null or p_reason not in ('wrong_item', 'too_slow', 'changed_plan', 'ordered_twice', 'other') then
    raise exception 'CANCEL_REASON_REQUIRED' using errcode = 'P0001';
  end if;
  if v_note is not null and char_length(v_note) > 120 then
    raise exception 'INPUT_TOO_LONG' using errcode = 'P0001';
  end if;
  if p_reason = 'other' and (v_note is null or char_length(v_note) < 3) then
    raise exception 'CANCEL_REASON_REQUIRED' using errcode = 'P0001';
  end if;
  return v_note;
end;
$$;

-- Table orders: a name is required (every way an order is saved goes through here)
create or replace function app_private.order_needs_name()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.customer_name := nullif(btrim(coalesce(new.customer_name, '')), '');
  if new.customer_name is null then
    raise exception 'NAME_REQUIRED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists order_needs_name on public.orders;
create trigger order_needs_name before insert on public.orders
  for each row execute function app_private.order_needs_name();

-- Table token on accept: G-1, G-2 … per restaurant per IST day (shown as G-n)
create or replace function app_private.order_token_on_accept()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_today date := app_private.ist_today();
  v_no    integer;
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' and new.token_no is null then
    update public.restaurants r
       set table_token_last = case when r.table_token_day = v_today then r.table_token_last + 1 else 1 end,
           table_token_day = v_today
     where r.id = new.restaurant_id
    returning r.table_token_last into v_no;
    new.token_day := v_today;
    new.token_no := v_no;
  end if;
  return new;
end;
$$;
drop trigger if exists order_token_on_accept on public.orders;
create trigger order_token_on_accept before update of status on public.orders
  for each row execute function app_private.order_token_on_accept();

-- ---------------------------------------------------------------------
-- Guest: cancel a table order before it is accepted (reason required)
-- ---------------------------------------------------------------------
drop function if exists public.customer_cancel_pending_order(uuid);
create or replace function public.customer_cancel_pending_order(p_order_id uuid, p_reason text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_order public.orders;
  v_note  text;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  v_note := app_private.check_cancel_reason(p_reason, p_note);
  select * into v_order from public.orders o
   where o.id = p_order_id and o.device_user_id = v_uid
     and o.status = 'pending' and o.expires_at > now()
   for update;
  if not found then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
  end if;

  update public.orders o
     set status = 'cancelled', cancel_reason = p_reason, cancel_note = v_note, cancelled_at = now()
   where o.id = v_order.id;
  perform app_private.cancel_session_if_empty(v_order.session_id);
  return jsonb_build_object('order_id', v_order.id, 'status', 'cancelled');
end;
$$;

-- ---------------------------------------------------------------------
-- Guest: ask to cancel an accepted table order (reason required)
-- ---------------------------------------------------------------------
drop function if exists public.customer_request_cancel(uuid, text);
create or replace function public.customer_request_cancel(p_order_id uuid, p_reason text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_order   public.orders;
  v_session public.table_sessions;
  v_note    text;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  v_note := app_private.check_cancel_reason(p_reason, p_note);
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
    return jsonb_build_object('order_id', v_order.id, 'cancel_requested_at', v_order.cancel_requested_at,
                              'cancel_result', v_order.cancel_result);
  end if;
  if not exists (select 1 from public.order_items oi where oi.order_id = v_order.id and oi.status = 'active') then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
  end if;

  update public.orders o
     set cancel_requested_at = now(), cancel_reason = p_reason, cancel_note = v_note
   where o.id = v_order.id;
  return jsonb_build_object('order_id', v_order.id, 'cancel_requested_at', now(), 'cancel_result', null);
end;
$$;

-- ---------------------------------------------------------------------
-- Guest: cancel a parcel round before it is accepted (reason required)
-- ---------------------------------------------------------------------
drop function if exists public.customer_cancel_parcel_round(uuid);
create or replace function public.customer_cancel_parcel_round(p_round_id uuid, p_reason text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_round public.parcel_rounds;
  v_note  text;
begin
  v_note := app_private.check_cancel_reason(p_reason, p_note);
  select r.* into v_round from public.parcel_rounds r join public.parcels p on p.id = r.parcel_id
   where r.id = p_round_id and p.device_user_id = (select auth.uid()) for update of r;
  if not found or v_round.status <> 'pending' then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
  end if;
  update public.parcel_rounds r
     set status = 'cancelled', decided_at = now(), cancelled_at = now(),
         cancel_reason = p_reason, cancel_note = v_note
   where r.id = v_round.id;
  perform app_private.expire_parcel_rounds(v_round.restaurant_id);
  return app_private.parcel_json(v_round.parcel_id);
end;
$$;

-- ---------------------------------------------------------------------
-- Guest: ask to cancel an accepted, unpaid parcel round
-- ---------------------------------------------------------------------
create or replace function public.customer_request_parcel_cancel(p_round_id uuid, p_reason text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_round  public.parcel_rounds;
  v_parcel public.parcels;
  v_note   text;
begin
  v_note := app_private.check_cancel_reason(p_reason, p_note);
  select r.* into v_round from public.parcel_rounds r join public.parcels p on p.id = r.parcel_id
   where r.id = p_round_id and p.device_user_id = (select auth.uid()) for update of r;
  if not found then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
  end if;
  select * into v_parcel from public.parcels p where p.id = v_round.parcel_id;
  if v_round.status <> 'accepted' or v_parcel.status <> 'open' then
    raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';  -- paid or ready: talk to staff
  end if;
  if v_round.cancel_requested_at is null then
    update public.parcel_rounds r
       set cancel_requested_at = now(), cancel_reason = p_reason, cancel_note = v_note
     where r.id = v_round.id;
  end if;
  return app_private.parcel_json(v_round.parcel_id);
end;
$$;

-- ---------------------------------------------------------------------
-- Staff: allow or keep a parcel cancel request
-- ---------------------------------------------------------------------
create or replace function public.owner_decide_parcel_cancel(p_round_id uuid, p_allow boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_round public.parcel_rounds;
begin
  if p_allow is null then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  v_round := app_private.lock_parcel_round(p_round_id, 'discount');
  if v_round.cancel_requested_at is null then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  if v_round.cancel_result is null then
    if p_allow then
      if v_round.status <> 'accepted' then
        raise exception 'ORDER_NOT_CANCELLABLE' using errcode = 'P0001';
      end if;
      update public.parcel_rounds r
         set status = 'cancelled', cancel_result = 'allowed', cancel_decided_at = now(),
             cancel_decided_by = (select auth.uid())
       where r.id = v_round.id;
      perform app_private.expire_parcel_rounds(v_round.restaurant_id);
    else
      update public.parcel_rounds r
         set cancel_result = 'kept', cancel_decided_at = now(), cancel_decided_by = (select auth.uid())
       where r.id = v_round.id;
    end if;
    perform app_private.audit(v_round.restaurant_id,
                              'parcel_cancel_' || case when p_allow then 'allowed' else 'kept' end,
                              'parcel_rounds', v_round.id::text, null,
                              jsonb_build_object('reason', v_round.cancel_reason, 'note', v_round.cancel_note));
  end if;
  return app_private.parcel_json(v_round.parcel_id);
end;
$$;

-- ---------------------------------------------------------------------
-- Bill JSON (table): each round also carries its token and cancel reason
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('app_private.session_bill_json_pre30(uuid, uuid, boolean)') is null then
    alter function app_private.session_bill_json(uuid, uuid, boolean) rename to session_bill_json_pre30;
  end if;
end $$;
create or replace function app_private.session_bill_json(p_session_id uuid, p_viewer uuid, p_for_staff boolean)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_bill jsonb := app_private.session_bill_json_pre30(p_session_id, p_viewer, p_for_staff);
begin
  if v_bill is null or jsonb_typeof(v_bill -> 'rounds') <> 'array' then
    return v_bill;
  end if;
  return jsonb_set(v_bill, '{rounds}', coalesce((
    select jsonb_agg(r || jsonb_build_object(
             'token_no', o.token_no,
             'cancel_reason', case when p_for_staff or o.device_user_id = p_viewer then o.cancel_reason end)
           order by ord)
      from jsonb_array_elements(v_bill -> 'rounds') with ordinality as x(r, ord)
      left join public.orders o on o.id = (r ->> 'id')::uuid), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- Parcel JSON: each round also carries its cancel request fields
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('app_private.parcel_json_pre30(uuid)') is null then
    alter function app_private.parcel_json(uuid) rename to parcel_json_pre30;
  end if;
end $$;
create or replace function app_private.parcel_json(p_parcel_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_p jsonb := app_private.parcel_json_pre30(p_parcel_id);
begin
  if v_p is null or jsonb_typeof(v_p -> 'rounds') <> 'array' then
    return v_p;
  end if;
  return jsonb_set(v_p, '{rounds}', coalesce((
    select jsonb_agg(r || jsonb_build_object(
             'cancel_reason', pr.cancel_reason,
             'cancel_note', pr.cancel_note,
             'cancel_requested_at', pr.cancel_requested_at,
             'cancel_result', pr.cancel_result,
             'cancelled_at', pr.cancelled_at)
           order by ord)
      from jsonb_array_elements(v_p -> 'rounds') with ordinality as x(r, ord)
      left join public.parcel_rounds pr on pr.id = (r ->> 'id')::uuid), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- Live board: tokens on the kitchen list, reasons on requests,
-- guest cancels of the last 10 minutes, parcel cancel requests
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('app_private.owner_live_board_pre30()') is null then
    alter function public.owner_live_board() rename to owner_live_board_pre30;
    alter function public.owner_live_board_pre30() set schema app_private;
  end if;
end $$;
revoke execute on function app_private.owner_live_board_pre30() from public, anon, authenticated;

create or replace function public.owner_live_board()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_board      jsonb := app_private.owner_live_board_pre30();
  v_restaurant uuid;
begin
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
  if v_restaurant is null then
    return v_board;
  end if;
  return v_board || jsonb_build_object(
    'kitchen', coalesce((
      select jsonb_agg(k || jsonb_build_object('token_no', o.token_no) order by ord)
        from jsonb_array_elements(coalesce(v_board -> 'kitchen', '[]'::jsonb)) with ordinality as x(k, ord)
        left join public.orders o on o.id = (k ->> 'id')::uuid), '[]'::jsonb),
    'cancel_requests', coalesce((
      select jsonb_agg(c || jsonb_build_object('reason', o.cancel_reason, 'token_no', o.token_no) order by ord)
        from jsonb_array_elements(coalesce(v_board -> 'cancel_requests', '[]'::jsonb)) with ordinality as x(c, ord)
        left join public.orders o on o.id = (c ->> 'id')::uuid), '[]'::jsonb),
    'guest_cancelled', coalesce((
      select jsonb_agg(g order by g ->> 'at' desc) from (
        select jsonb_build_object(
                 'id', o.id, 'kind', 'table', 'table_number', t.number, 'table_label', t.label,
                 'round_no', o.round_no, 'token_no', null, 'customer_name', o.customer_name,
                 'reason', o.cancel_reason, 'note', o.cancel_note, 'at', o.cancelled_at,
                 'total', (select coalesce(sum(oi.line_total), 0) from public.order_items oi where oi.order_id = o.id),
                 'items', coalesce((select jsonb_agg(jsonb_build_object('name', oi.name_snapshot, 'qty', oi.qty)
                                                     order by oi.created_at, oi.id)
                                      from public.order_items oi where oi.order_id = o.id), '[]'::jsonb)) as g
          from public.orders o
          join public.table_sessions ts on ts.id = o.session_id
          join public.tables t on t.id = ts.table_id
         where o.restaurant_id = v_restaurant and o.status = 'cancelled'
           and o.cancelled_at > now() - interval '10 minutes'
        union all
        select jsonb_build_object(
                 'id', r.id, 'kind', 'parcel', 'table_number', null, 'table_label', null,
                 'round_no', r.round_no, 'token_no', p.token_no, 'customer_name', p.customer_name,
                 'reason', r.cancel_reason, 'note', r.cancel_note,
                 'at', coalesce(r.cancelled_at, r.cancel_decided_at),
                 'total', r.total,
                 'items', coalesce((select jsonb_agg(jsonb_build_object('name', pi.name_snapshot, 'qty', pi.qty)
                                                     order by pi.id)
                                      from public.parcel_items pi where pi.round_id = r.id), '[]'::jsonb))
          from public.parcel_rounds r
          join public.parcels p on p.id = r.parcel_id
         where r.restaurant_id = v_restaurant and r.status = 'cancelled' and r.cancel_reason is not null
           and coalesce(r.cancelled_at, r.cancel_decided_at) > now() - interval '10 minutes'
      ) z), '[]'::jsonb),
    'parcel_cancel_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'parcel_id', p.id, 'token_no', p.token_no, 'round_no', r.round_no,
               'customer_name', p.customer_name, 'reason', r.cancel_reason, 'note', r.cancel_note,
               'requested_at', r.cancel_requested_at, 'total', r.total,
               'items', coalesce((select jsonb_agg(jsonb_build_object('name', pi.name_snapshot, 'qty', pi.qty)
                                                   order by pi.id)
                                    from public.parcel_items pi where pi.round_id = r.id), '[]'::jsonb))
             order by r.cancel_requested_at)
        from public.parcel_rounds r
        join public.parcels p on p.id = r.parcel_id
       where r.restaurant_id = v_restaurant and r.cancel_requested_at is not null
         and r.cancel_result is null and r.status = 'accepted'), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- Analytics: guest cancels by reason in a time range
-- ---------------------------------------------------------------------
create or replace function public.owner_cancel_stats(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_restaurant uuid;
  v_from timestamptz;
  v_to   timestamptz;
begin
  select s.restaurant_id into v_restaurant from public.staff s
   where s.user_id = (select auth.uid()) and s.role = 'owner';
  if v_restaurant is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 400 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  v_from := p_from::timestamp at time zone 'Asia/Kolkata';        -- IST days, both ends included
  v_to   := (p_to + 1)::timestamp at time zone 'Asia/Kolkata';
  return (
    with c as (
      select o.cancel_reason as reason
        from public.orders o
       where o.restaurant_id = v_restaurant and o.cancel_reason is not null
         and ((o.status = 'cancelled' and o.cancelled_at >= v_from and o.cancelled_at < v_to)
           or (o.cancel_result = 'allowed' and o.cancel_decided_at >= v_from and o.cancel_decided_at < v_to))
      union all
      select r.cancel_reason
        from public.parcel_rounds r
       where r.restaurant_id = v_restaurant and r.cancel_reason is not null and r.status = 'cancelled'
         and coalesce(r.cancelled_at, r.cancel_decided_at) >= v_from
         and coalesce(r.cancelled_at, r.cancel_decided_at) < v_to
    )
    select jsonb_build_object(
      'total', (select count(*) from c),
      'by_reason', jsonb_build_object(
        'wrong_item', (select count(*) from c where reason = 'wrong_item'),
        'too_slow', (select count(*) from c where reason = 'too_slow'),
        'changed_plan', (select count(*) from c where reason = 'changed_plan'),
        'ordered_twice', (select count(*) from c where reason = 'ordered_twice'),
        'other', (select count(*) from c where reason = 'other'))));
end;
$$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke execute on function app_private.check_cancel_reason(text, text) from public, anon, authenticated;
revoke execute on function app_private.order_needs_name() from public, anon, authenticated;
revoke execute on function app_private.order_token_on_accept() from public, anon, authenticated;
revoke execute on function app_private.session_bill_json(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function app_private.session_bill_json_pre30(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function app_private.parcel_json(uuid) from public, anon, authenticated;
revoke execute on function app_private.parcel_json_pre30(uuid) from public, anon, authenticated;

revoke execute on function public.customer_cancel_pending_order(uuid, text, text) from public, anon;
revoke execute on function public.customer_request_cancel(uuid, text, text) from public, anon;
revoke execute on function public.customer_cancel_parcel_round(uuid, text, text) from public, anon;
revoke execute on function public.customer_request_parcel_cancel(uuid, text, text) from public, anon;
revoke execute on function public.owner_decide_parcel_cancel(uuid, boolean) from public, anon;
revoke execute on function public.owner_live_board() from public, anon;
revoke execute on function public.owner_cancel_stats(date, date) from public, anon;

grant execute on function public.customer_cancel_pending_order(uuid, text, text) to authenticated;
grant execute on function public.customer_request_cancel(uuid, text, text) to authenticated;
grant execute on function public.customer_cancel_parcel_round(uuid, text, text) to authenticated;
grant execute on function public.customer_request_parcel_cancel(uuid, text, text) to authenticated;
grant execute on function public.owner_decide_parcel_cancel(uuid, boolean) to authenticated;
grant execute on function public.owner_live_board() to authenticated;
grant execute on function public.owner_cancel_stats(date, date) to authenticated;
