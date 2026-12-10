-- =====================================================================
-- 0012 CALL STAFF + RATINGS
--
-- 1. A guest can call staff to the table (waiter, water, clean table, cutlery)
--    with an optional short note. Staff see the call live on the board,
--    press "Send staff" (accepted) and then "Done". The guest sees each step.
--    Limits: one open call per phone per table, at most 6 calls per phone in
--    30 minutes, blocked phones cannot call.
-- 2. After a bill is PAID, each phone that ordered on it may leave ONE
--    optional 1-5 star rating with a short comment (changeable for 24 hours).
--    Owners see the average, the spread and recent comments.
-- Same rules as before: RLS on, no direct writes, everything through
-- SECURITY DEFINER functions with their own checks.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table public.service_requests (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  table_id       uuid not null references public.tables (id) on delete cascade,
  device_user_id uuid not null,
  kind           text not null check (kind in ('waiter', 'water', 'clean', 'cutlery')),
  note           text check (char_length(note) <= 120),
  status         text not null default 'open' check (status in ('open', 'accepted', 'done', 'cancelled')),
  created_at     timestamptz not null default now(),
  accepted_at    timestamptz,
  accepted_by    uuid references auth.users (id) on delete set null,
  done_at        timestamptz
);
create index service_requests_live on public.service_requests (restaurant_id, status, created_at);
create index service_requests_device on public.service_requests (device_user_id, created_at);
-- one open call per phone per table (a second tap returns the same call)
create unique index service_requests_one_open
  on public.service_requests (table_id, device_user_id) where status in ('open', 'accepted');

create table public.ratings (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  session_id     uuid not null references public.table_sessions (id) on delete cascade,
  device_user_id uuid not null,
  stars          smallint not null check (stars between 1 and 5),
  comment        text check (char_length(comment) <= 300),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (session_id, device_user_id)
);
create index ratings_restaurant_time on public.ratings (restaurant_id, created_at);

alter table public.service_requests enable row level security;
alter table public.ratings enable row level security;

-- staff can READ their restaurant's rows; nobody writes directly
grant select on public.service_requests, public.ratings to authenticated;
create policy service_requests_select on public.service_requests for select to authenticated
  using ((select app_private.is_staff_of(restaurant_id)) or (select app_private.is_platform_admin()));
create policy ratings_select on public.ratings for select to authenticated
  using ((select app_private.is_staff_of(restaurant_id)) or (select app_private.is_platform_admin()));

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------
create or replace function app_private.request_json(p_request public.service_requests)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('id', p_request.id, 'kind', p_request.kind, 'note', p_request.note,
                            'status', p_request.status, 'created_at', p_request.created_at,
                            'accepted_at', p_request.accepted_at, 'done_at', p_request.done_at);
$$;

-- Calls nobody handled for 3 hours are closed quietly, so the board never fills with old ones.
create or replace function app_private.expire_old_requests(p_restaurant_id uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.service_requests sr
     set status = 'cancelled'
   where sr.restaurant_id = p_restaurant_id
     and sr.status in ('open', 'accepted')
     and sr.created_at < now() - interval '3 hours';
$$;

-- ---------------------------------------------------------------------
-- customer_call_staff
-- ---------------------------------------------------------------------
create or replace function public.customer_call_staff(p_qr_token text, p_kind text, p_note text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_table public.tables;
  v_rest  public.restaurants;
  v_req   public.service_requests;
  v_note  text := nullif(btrim(p_note), '');
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if p_kind is null or p_kind not in ('waiter', 'water', 'clean', 'cutlery') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 120 then
    raise exception 'INPUT_TOO_LONG' using errcode = 'P0001';
  end if;
  if p_qr_token is null or char_length(p_qr_token) not between 20 and 64 then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_table from public.tables t where t.qr_token = p_qr_token and t.is_active;
  if not found then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_rest from public.restaurants r where r.id = v_table.restaurant_id;
  if not app_private.restaurant_is_live(v_rest) then
    raise exception 'RESTAURANT_PAUSED' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.blocked_devices b
              where b.restaurant_id = v_rest.id and b.device_user_id = v_uid) then
    raise exception 'DEVICE_BLOCKED' using errcode = 'P0001';
  end if;

  perform app_private.expire_old_requests(v_rest.id);

  -- already calling from this table: same call back (a double tap is harmless)
  select * into v_req from public.service_requests sr
   where sr.table_id = v_table.id and sr.device_user_id = v_uid and sr.status in ('open', 'accepted');
  if found then
    return jsonb_build_object('request', app_private.request_json(v_req), 'duplicate', true);
  end if;

  if (select count(*) from public.service_requests sr
       where sr.device_user_id = v_uid and sr.created_at > now() - interval '30 minutes') >= 6 then
    raise exception 'TOO_MANY_CALLS' using errcode = 'P0001';
  end if;

  insert into public.service_requests (restaurant_id, table_id, device_user_id, kind, note)
  values (v_rest.id, v_table.id, v_uid, p_kind, v_note)
  returning * into v_req;

  return jsonb_build_object('request', app_private.request_json(v_req), 'duplicate', false);
end;
$$;

-- ---------------------------------------------------------------------
-- customer_cancel_call: only your own, only while nobody is on the way
-- ---------------------------------------------------------------------
create or replace function public.customer_cancel_call(p_request_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_req public.service_requests;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  update public.service_requests sr
     set status = 'cancelled'
   where sr.id = p_request_id and sr.device_user_id = v_uid and sr.status = 'open'
  returning * into v_req;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  return jsonb_build_object('request', app_private.request_json(v_req));
end;
$$;

-- ---------------------------------------------------------------------
-- customer_rate: one optional rating per phone per PAID bill (changeable for 24 h)
-- ---------------------------------------------------------------------
create or replace function public.customer_rate(p_session_id uuid, p_stars integer, p_comment text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_session public.table_sessions;
  v_comment text := nullif(btrim(p_comment), '');
  v_row     public.ratings;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if p_stars is null or p_stars not between 1 and 5 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  if char_length(v_comment) > 300 then
    raise exception 'INPUT_TOO_LONG' using errcode = 'P0001';
  end if;

  -- only a phone that ordered on this bill
  select ts.* into v_session
    from public.table_sessions ts
    join public.session_devices sd on sd.session_id = ts.id and sd.device_user_id = v_uid
   where ts.id = p_session_id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_session.status <> 'paid' then
    raise exception 'NOT_PAID_YET' using errcode = 'P0001';
  end if;
  if coalesce(v_session.paid_at, v_session.closed_at) < now() - interval '24 hours' then
    raise exception 'RATING_CLOSED' using errcode = 'P0001';
  end if;

  insert into public.ratings (restaurant_id, session_id, device_user_id, stars, comment)
  values (v_session.restaurant_id, v_session.id, v_uid, p_stars, v_comment)
  on conflict (session_id, device_user_id)
  do update set stars = excluded.stars, comment = excluded.comment, updated_at = now()
  returning * into v_row;

  return jsonb_build_object('stars', v_row.stars, 'comment', v_row.comment);
end;
$$;

-- ---------------------------------------------------------------------
-- customer_get_my_session: + my open call at this table, + my rating of this bill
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
  v_result  jsonb;
  v_rest    public.restaurants;
  v_table   public.tables;
  v_req     public.service_requests;
  v_session uuid;
  v_rating  public.ratings;
begin
  v_result := app_private.customer_get_my_session_impl(p_qr_token);
  select t.* into v_table from public.tables t where t.qr_token = p_qr_token;
  select r.* into v_rest from public.restaurants r where r.id = v_table.restaurant_id;

  -- the latest call of this phone at this table (open, on the way, or done in the last 2 minutes)
  select * into v_req from public.service_requests sr
   where sr.table_id = v_table.id and sr.device_user_id = v_uid
     and (sr.status in ('open', 'accepted')
          or (sr.status = 'done' and sr.done_at > now() - interval '2 minutes'))
   order by sr.created_at desc
   limit 1;

  v_session := nullif(v_result -> 'session' ->> 'id', '')::uuid;
  if v_session is not null then
    select * into v_rating from public.ratings ra
     where ra.session_id = v_session and ra.device_user_id = v_uid;
  end if;

  return v_result || jsonb_build_object(
    'owner_online', not app_private.owner_is_offline(v_rest),
    'server_time', now(),
    'call', case when v_req.id is not null then app_private.request_json(v_req) end,
    'my_rating', case when v_rating.id is not null
                   then jsonb_build_object('stars', v_rating.stars, 'comment', v_rating.comment) end);
end;
$$;

-- ---------------------------------------------------------------------
-- owner_service_request: 'accept' (staff on the way) or 'done'. Any staff member.
-- ---------------------------------------------------------------------
create or replace function app_private.owner_service_request_impl(p_request_id uuid, p_action text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_req public.service_requests;
begin
  if p_action not in ('accept', 'done') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select * into v_req from public.service_requests sr where sr.id = p_request_id for update;
  if not found or not app_private.is_staff_of(v_req.restaurant_id) then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;

  if v_req.status in ('done', 'cancelled') then
    -- someone else finished it, or the guest cancelled: nothing to do
    return jsonb_build_object('request', app_private.request_json(v_req), 'status', v_req.status);
  end if;

  if p_action = 'accept' and v_req.status = 'open' then
    update public.service_requests sr
       set status = 'accepted', accepted_at = now(), accepted_by = (select auth.uid())
     where sr.id = v_req.id returning * into v_req;
  elsif p_action = 'done' then
    update public.service_requests sr
       set status = 'done', done_at = now(),
           accepted_at = coalesce(sr.accepted_at, now()),
           accepted_by = coalesce(sr.accepted_by, (select auth.uid()))
     where sr.id = v_req.id returning * into v_req;
  end if;
  return jsonb_build_object('request', app_private.request_json(v_req), 'status', v_req.status);
end;
$$;

create or replace function public.owner_service_request(p_request_id uuid, p_action text, p_client_action_id uuid default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_prev jsonb;
begin
  v_prev := app_private.action_replay(p_client_action_id);
  if v_prev is not null then return v_prev; end if;
  return app_private.action_record(p_client_action_id, 'service_request',
    app_private.owner_service_request_impl(p_request_id, p_action));
end;
$$;

-- ---------------------------------------------------------------------
-- owner_ratings: average, spread and the latest comments for a date range (owners only)
-- ---------------------------------------------------------------------
create or replace function public.owner_ratings(p_from date, p_to date)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
begin
  select s.restaurant_id into v_restaurant from public.staff s
   where s.user_id = (select auth.uid()) and s.role = 'owner';
  if v_restaurant is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_from is null or p_to is null or p_from > p_to or p_to - p_from > 366 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;

  return (
    with r as (
      select ra.*, t.number as table_number
        from public.ratings ra
        join public.table_sessions ts on ts.id = ra.session_id
        join public.tables t on t.id = ts.table_id
       where ra.restaurant_id = v_restaurant
         and (ra.created_at at time zone 'Asia/Kolkata')::date between p_from and p_to
    )
    select jsonb_build_object(
      'count', (select count(*) from r),
      'average', coalesce((select round(avg(stars)::numeric, 2) from r), 0),
      'spread', jsonb_build_array(
        (select count(*) from r where stars = 1), (select count(*) from r where stars = 2),
        (select count(*) from r where stars = 3), (select count(*) from r where stars = 4),
        (select count(*) from r where stars = 5)),
      'recent', coalesce((
        select jsonb_agg(x order by x ->> 'created_at' desc) from (
          select jsonb_build_object('stars', stars, 'comment', comment,
                                    'table_number', table_number, 'created_at', created_at) as x
            from r order by created_at desc limit 8) q), '[]'::jsonb))
  );
end;
$$;

-- ---------------------------------------------------------------------
-- owner_live_board: + calls (open and on the way)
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
  perform app_private.expire_old_requests(v_restaurant);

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

-- ---------------------------------------------------------------------
-- Realtime: a new call (or a change to one) pings the restaurant board.
-- The guest's phone has no account to listen with, so it polls a little faster
-- while a call is open (see the app).
-- ---------------------------------------------------------------------
create or replace function app_private.notify_call_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform realtime.send(jsonb_build_object('t', 'service_requests', 'id', new.id, 'kind', new.kind,
                                             'status', new.status),
                          'changed', 'restaurant:' || new.restaurant_id, true);
  exception when others then
    null; -- a realtime problem must never block a call
  end;
  return null;
end;
$$;

create trigger live_change after insert on public.service_requests
  for each row execute function app_private.notify_call_change();
create trigger live_change_status after update on public.service_requests
  for each row when (old.status is distinct from new.status)
  execute function app_private.notify_call_change();

-- ---------------------------------------------------------------------
-- Permissions: lock everything new, then open exactly what is needed
-- ---------------------------------------------------------------------
revoke execute on function app_private.request_json(public.service_requests) from public, anon, authenticated;
revoke execute on function app_private.expire_old_requests(uuid) from public, anon, authenticated;
revoke execute on function app_private.owner_service_request_impl(uuid, text) from public, anon, authenticated;
revoke execute on function app_private.notify_call_change() from public, anon, authenticated;
revoke execute on function public.customer_call_staff(text, text, text) from public, anon;
revoke execute on function public.customer_cancel_call(uuid) from public, anon;
revoke execute on function public.customer_rate(uuid, integer, text) from public, anon;
revoke execute on function public.customer_get_my_session(text) from public, anon;
revoke execute on function public.owner_service_request(uuid, text, uuid) from public, anon;
revoke execute on function public.owner_ratings(date, date) from public, anon;
revoke execute on function public.owner_live_board() from public, anon;

grant execute on function public.customer_call_staff(text, text, text) to authenticated;
grant execute on function public.customer_cancel_call(uuid) to authenticated;
grant execute on function public.customer_rate(uuid, integer, text) to authenticated;
grant execute on function public.customer_get_my_session(text) to authenticated;
grant execute on function public.owner_service_request(uuid, text, uuid) to authenticated;
grant execute on function public.owner_ratings(date, date) to authenticated;
grant execute on function public.owner_live_board() to authenticated;
