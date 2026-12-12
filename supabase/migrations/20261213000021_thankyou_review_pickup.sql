-- =====================================================================
-- 0021 THANK-YOU, GOOGLE REVIEW, PARCEL PAY AT PICKUP, PARCEL RATING
--
-- 1. restaurants.google_review_url: the shop's Google Maps review link. Guests
--    see an optional "Review us on Google" button after paying (table) or after
--    collecting a parcel. Only Google links are accepted.
-- 2. restaurants.parcel_pay_mode: 'before' (pay first, then cooking: as 0019)
--    or 'pickup' (accept → cooking → ready → pay at the counter → handed).
--    Each parcel keeps the mode it was ordered in (parcels.pay_mode).
-- 3. After a parcel is handed over, the guest's phone shows a thank-you screen
--    for 3 hours (customer_get_parcel → last_parcel) with the receipt, an
--    optional 1-5 star rating (parcel_ratings) and the Google review button.
-- Same rules: RLS on, no direct writes, SECURITY DEFINER functions only.
-- =====================================================================

alter table public.restaurants
  add column if not exists google_review_url text
    check (google_review_url is null or (
      char_length(google_review_url) between 12 and 500
      and google_review_url ~ '^https://([a-z0-9-]+\.)*(google\.[a-z]{2,3}(\.[a-z]{2})?|goo\.gl|g\.page|g\.co)(/[^\s]*)?$')),
  add column if not exists parcel_pay_mode text not null default 'before'
    check (parcel_pay_mode in ('before', 'pickup'));
grant update (google_review_url, parcel_pay_mode) on public.restaurants to authenticated;

alter table public.parcels
  add column if not exists pay_mode text not null default 'before' check (pay_mode in ('before', 'pickup'));

create table if not exists public.parcel_ratings (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  parcel_id      uuid not null unique references public.parcels (id) on delete cascade,
  device_user_id uuid not null,
  stars          smallint not null check (stars between 1 and 5),
  comment        text check (char_length(comment) <= 300),
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
create index if not exists parcel_ratings_restaurant_time on public.parcel_ratings (restaurant_id, created_at);
alter table public.parcel_ratings enable row level security;
revoke all on public.parcel_ratings from anon, authenticated;
-- staff can READ their restaurant's rows; nobody writes directly
grant select on public.parcel_ratings to authenticated;
create policy parcel_ratings_select on public.parcel_ratings for select to authenticated
  using ((select app_private.is_staff_of(restaurant_id)) or (select app_private.is_platform_admin()));

-- This phone's parcel collected at this restaurant in the last 3 hours (newest).
-- A parcel closed by staff after a part payment also counts (status 'handed').
create or replace function app_private.my_done_parcel(p_restaurant_id uuid, p_uid uuid)
returns uuid language sql stable security definer set search_path = ''
as $$
  select p.id from public.parcels p
   where p.restaurant_id = p_restaurant_id and p.device_user_id = p_uid
     and p.status = 'handed' and p.paid_total > 0
     and coalesce(p.handed_at, p.closed_at) > now() - interval '3 hours'
   order by coalesce(p.handed_at, p.closed_at) desc limit 1;
$$;

-- ---------------------------------------------------------------------
-- Parcel JSON / guest read / order / payment / status (same as 0019 + pay at pickup)
-- ---------------------------------------------------------------------
create or replace function app_private.parcel_json(p_parcel_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'id', p.id, 'token_no', p.token_no, 'status', p.status, 'customer_name', p.customer_name,
    'paid_total', p.paid_total, 'created_at', p.created_at, 'ready_at', p.ready_at,
    'handed_at', coalesce(p.handed_at, p.closed_at), 'pay_mode', p.pay_mode,
    'rating', (select jsonb_build_object('stars', pr.stars, 'comment', pr.comment)
                 from public.parcel_ratings pr where pr.parcel_id = p.id),
    'due', coalesce((select sum(r.total) from public.parcel_rounds r
                      where r.parcel_id = p.id and r.status = 'accepted'), 0),
    'rounds', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'round_no', r.round_no, 'status', r.status, 'note', r.note,
               'subtotal', r.subtotal, 'tax_total', r.tax_total, 'total', r.total,
               'reject_reason', r.reject_reason, 'placed_at', r.placed_at, 'paid_at', r.paid_at,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object(
                          'id', i.id, 'name', i.name_snapshot, 'qty', i.qty,
                          'unit_price', i.unit_price_snapshot, 'modifiers', i.modifiers_snapshot,
                          'line_total', i.line_total) order by i.created_at, i.id)
                   from public.parcel_items i where i.round_id = r.id), '[]'::jsonb)
             ) order by r.round_no)
        from public.parcel_rounds r where r.parcel_id = p.id), '[]'::jsonb),
    'upi', case when rs.upi_id is not null
                 and exists (select 1 from public.parcel_rounds r where r.parcel_id = p.id and r.status = 'accepted')
           then jsonb_build_object('upi_id', rs.upi_id, 'payee_name', coalesce(rs.upi_payee_name, rs.name),
                  'amount', (select sum(r.total) from public.parcel_rounds r
                              where r.parcel_id = p.id and r.status = 'accepted'),
                  'note', 'Parcel token ' || p.token_no) end)
  from public.parcels p join public.restaurants rs on rs.id = p.restaurant_id
  where p.id = p_parcel_id;
$$;

create or replace function public.customer_get_parcel(p_qr_token text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_rest   public.restaurants;
  v_parcel uuid;
begin
  if p_qr_token is null or char_length(p_qr_token) not between 20 and 64 then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_rest from public.restaurants r where r.parcel_qr_token = p_qr_token;
  if not found then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  perform app_private.expire_parcel_rounds(v_rest.id);
  if v_uid is not null then
    v_parcel := app_private.my_live_parcel(v_rest.id, v_uid);
  end if;
  return jsonb_build_object(
    'restaurant', jsonb_build_object('name', v_rest.name, 'slug', v_rest.slug, 'logo_url', v_rest.logo_url,
                                     'brand_color', v_rest.brand_color, 'tax_percent', v_rest.tax_percent,
                                     'google_review_url', v_rest.google_review_url,
                                     'parcel_pay_mode', v_rest.parcel_pay_mode),
    'ordering_status', case when not app_private.restaurant_is_live(v_rest) then 'paused'
                            when not v_rest.accepting_orders then 'shop_closed'
                            else 'open' end,
    'menu', app_private.menu_json(v_rest.id),
    'parcel', case when v_parcel is not null then app_private.parcel_json(v_parcel) end,
    -- nothing going: the parcel this phone collected in the last 3 hours (thank-you screen)
    'last_parcel', case when v_parcel is null and v_uid is not null
                        then app_private.parcel_json(app_private.my_done_parcel(v_rest.id, v_uid)) end,
    'server_time', now());
end;
$$;

create or replace function public.customer_parcel_order(
  p_qr_token text, p_items jsonb, p_idempotency_key text,
  p_customer_name text default null, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid       uuid := (select auth.uid());
  v_rest      public.restaurants;
  v_parcel    public.parcels;
  v_existing  public.parcel_rounds;
  v_round_id  uuid;
  v_round     integer;
  v_token     integer;
  v_today     date := app_private.ist_today();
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
  v_sub       numeric(12,2);
  v_tax       numeric(12,2);
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 100 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  -- the same tap sent twice returns the same order
  select * into v_existing from public.parcel_rounds r where r.idempotency_key = p_idempotency_key;
  if found then
    if not exists (select 1 from public.parcels p where p.id = v_existing.parcel_id and p.device_user_id = v_uid) then
      raise exception 'INPUT_INVALID' using errcode = 'P0001';
    end if;
    return jsonb_build_object('duplicate', true, 'parcel', app_private.parcel_json(v_existing.parcel_id));
  end if;
  if char_length(v_name) > 40 or char_length(v_note) > 200 then
    raise exception 'INPUT_TOO_LONG' using errcode = 'P0001';
  end if;

  select * into v_rest from public.restaurants r where r.parcel_qr_token = p_qr_token for update;
  if not found or p_qr_token is null then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  if not app_private.restaurant_is_live(v_rest) then
    raise exception 'RESTAURANT_PAUSED' using errcode = 'P0001';
  end if;
  if not v_rest.accepting_orders then
    raise exception 'SHOP_CLOSED' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.blocked_devices b
              where b.restaurant_id = v_rest.id and b.device_user_id = v_uid) then
    raise exception 'DEVICE_BLOCKED' using errcode = 'P0001';
  end if;
  perform app_private.expire_parcel_rounds(v_rest.id);

  -- spam limits
  if (select count(*) from public.parcel_rounds r join public.parcels p on p.id = r.parcel_id
       where p.device_user_id = v_uid and r.placed_at > now() - interval '10 minutes') >= 5 then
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


  -- my parcel that is still open → add-on; otherwise a new parcel with a new token
  select * into v_parcel from public.parcels p
   where p.id = app_private.my_live_parcel(v_rest.id, v_uid) for update;
  if v_parcel.id is not null and v_parcel.status <> 'open' then
    raise exception 'PARCEL_READY' using errcode = 'P0001'; -- ready: collect it, then order again
  end if;
  if v_parcel.id is not null and exists (
       select 1 from public.parcel_rounds r
        where r.parcel_id = v_parcel.id
          and (r.status = 'pending' or (r.status = 'accepted' and v_parcel.pay_mode <> 'pickup'))) then
    -- pay first: finish (pay) the last one first. pay at pickup: only wait for the answer
    raise exception 'PENDING_ORDER_EXISTS' using errcode = 'P0001'; -- finish (pay) the last one first
  end if;

  if v_parcel.id is null then
    update public.restaurants r
       set parcel_token_last = case when r.parcel_token_day = v_today then r.parcel_token_last + 1 else 1 end,
           parcel_token_day = v_today
     where r.id = v_rest.id
    returning r.parcel_token_last into v_token;
    insert into public.parcels (restaurant_id, token_day, token_no, device_user_id, customer_name, pay_mode)
    values (v_rest.id, v_today, v_token, v_uid, v_name, v_rest.parcel_pay_mode)
    returning * into v_parcel;
  end if;

  select coalesce(max(r.round_no), 0) + 1 into v_round from public.parcel_rounds r where r.parcel_id = v_parcel.id;
  if v_round > 50 then
    raise exception 'TOO_MANY_ORDERS' using errcode = 'P0001';
  end if;

  select coalesce(sum((l ->> 'line_total')::numeric), 0) into v_sub from jsonb_array_elements(v_lines) l;
  v_tax := round(v_sub * v_rest.tax_percent / 100, 2);

  insert into public.parcel_rounds (parcel_id, restaurant_id, round_no, idempotency_key, note,
                                    subtotal, tax_total, total)
  values (v_parcel.id, v_rest.id, v_round, p_idempotency_key, v_note, v_sub, v_tax, round(v_sub + v_tax, 0))
  returning id into v_round_id;

  insert into public.parcel_items (round_id, restaurant_id, menu_item_id, name_snapshot,
                                   unit_price_snapshot, qty, modifiers_snapshot, line_total)
  select v_round_id, v_rest.id, (l ->> 'item_id')::uuid, l ->> 'name', (l ->> 'unit_price')::numeric,
         (l ->> 'qty')::integer, l -> 'mods', (l ->> 'line_total')::numeric
    from jsonb_array_elements(v_lines) l;

  return jsonb_build_object('duplicate', false, 'parcel', app_private.parcel_json(v_parcel.id));
end;
$$;

create or replace function public.owner_parcel_paid(p_round_id uuid, p_token_no integer, p_method text default 'upi')
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_round  public.parcel_rounds;
  v_parcel public.parcels;
begin
  v_round := app_private.lock_parcel_round(p_round_id, 'payment');
  select * into v_parcel from public.parcels p where p.id = v_round.parcel_id for update;
  if p_token_no is null or p_token_no <> v_parcel.token_no then
    raise exception 'TOKEN_MISMATCH' using errcode = 'P0001';
  end if;
  if p_method is null or p_method not in ('upi', 'cash', 'card') then
    raise exception 'PAYMENT_INVALID' using errcode = 'P0001';
  end if;
  if v_round.status = 'paid' then
    return app_private.parcel_json(v_parcel.id);
  end if;
  if v_round.status <> 'accepted' then
    raise exception 'ORDER_NOT_ACCEPTED' using errcode = 'P0001';
  end if;
  update public.parcel_rounds r set status = 'paid', paid_at = now(), pay_method = p_method
   where r.id = v_round.id;
  update public.parcels p set paid_total = p.paid_total + v_round.total,
                              -- pay first: an add-on makes it "preparing" again. pay at pickup: payment
                              -- happens at the counter, the parcel stays as it is
                              status = case when p.pay_mode = 'pickup' then p.status else 'open' end,
                              ready_at = case when p.pay_mode = 'pickup' then p.ready_at else null end
   where p.id = v_parcel.id;
  perform app_private.audit(v_round.restaurant_id, 'parcel_paid', 'parcel_rounds', v_round.id::text, null,
                            jsonb_build_object('token', v_parcel.token_no, 'amount', v_round.total, 'method', p_method));
  return app_private.parcel_json(v_parcel.id);
end;
$$;

create or replace function public.owner_parcel_status(p_parcel_id uuid, p_status text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_parcel public.parcels;
begin
  select * into v_parcel from public.parcels p where p.id = p_parcel_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_parcel.restaurant_id, 'any');
  if p_status = 'ready' then
    if v_parcel.status <> 'open' or not exists (select 1 from public.parcel_rounds r
                                                 where r.parcel_id = v_parcel.id
                                                   and (r.status = 'paid'
                                                        or (v_parcel.pay_mode = 'pickup' and r.status = 'accepted'))) then
      raise exception 'PARCEL_NOT_PAID' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.parcel_rounds r
                where r.parcel_id = v_parcel.id
                  and (r.status = 'pending' or (r.status = 'accepted' and v_parcel.pay_mode <> 'pickup'))) then
      raise exception 'PARCEL_NOT_PAID' using errcode = 'P0001'; -- an add-on still waits (answer / payment)
    end if;
    update public.parcels p set status = 'ready', ready_at = now() where p.id = v_parcel.id;
  elsif p_status = 'handed' then
    if v_parcel.status not in ('open', 'ready') then
      raise exception 'SESSION_CLOSED' using errcode = 'P0001';
    end if;
    if exists (select 1 from public.parcel_rounds r
                where r.parcel_id = v_parcel.id and r.status in ('pending', 'accepted')) then
      raise exception 'PENDING_ORDERS' using errcode = 'P0001';
    end if;
    update public.parcels p set status = 'handed', handed_at = now() where p.id = v_parcel.id;
  elsif p_status = 'closed' then
    -- give up on an unpaid parcel (customer left): open rounds are rejected
    update public.parcel_rounds r set status = 'rejected', reject_reason = 'Closed by staff', decided_at = now()
     where r.parcel_id = v_parcel.id and r.status in ('pending', 'accepted');
    update public.parcels p set status = case when p.paid_total > 0 then 'handed' else 'closed' end,
                                closed_at = now() where p.id = v_parcel.id;
  else
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  return app_private.parcel_json(v_parcel.id);
end;
$$;

-- ---------------------------------------------------------------------
-- Table guest: + Google review link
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
  v_table  public.tables;
begin
  v_result := app_private.customer_get_table_impl(p_qr_token);
  select r.* into v_rest from public.restaurants r join public.tables t on t.restaurant_id = r.id
   where t.qr_token = p_qr_token;
  select t.* into v_table from public.tables t where t.qr_token = p_qr_token;
  -- owner switches: whole shop closed, or this one table switched off
  if v_result ->> 'ordering_status' = 'open' then
    if not v_rest.accepting_orders then
      v_result := v_result || jsonb_build_object('ordering_status', 'shop_closed');
    elsif v_table.ordering_off then
      v_result := v_result || jsonb_build_object('ordering_status', 'table_closed');
    end if;
  end if;
  return v_result || jsonb_build_object(
    'owner_online', not app_private.owner_is_offline(v_rest),
    'google_review_url', v_rest.google_review_url,
    'guest_wifi', case when v_rest.guest_wifi_name is not null then
                    jsonb_build_object('name', v_rest.guest_wifi_name, 'password', v_rest.guest_wifi_password)
                  end);
end;
$$;

-- ---------------------------------------------------------------------
-- Owner ratings: table bills + parcels together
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
      select ra.stars, ra.comment, ra.created_at, t.number as table_number, null::integer as token_no
        from public.ratings ra
        join public.table_sessions ts on ts.id = ra.session_id
        join public.tables t on t.id = ts.table_id
       where ra.restaurant_id = v_restaurant
         and (ra.created_at at time zone 'Asia/Kolkata')::date between p_from and p_to
      union all
      select pr.stars, pr.comment, pr.created_at, null::integer, p.token_no
        from public.parcel_ratings pr
        join public.parcels p on p.id = pr.parcel_id
       where pr.restaurant_id = v_restaurant
         and (pr.created_at at time zone 'Asia/Kolkata')::date between p_from and p_to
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
                                    'table_number', table_number, 'token_no', token_no,
                                    'created_at', created_at) as x
            from r order by created_at desc limit 8) q), '[]'::jsonb))
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Guest: rate my collected parcel (1-5 stars + short comment, changeable 24 h)
-- ---------------------------------------------------------------------
create or replace function public.customer_rate_parcel(p_parcel_id uuid, p_stars integer, p_comment text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_parcel  public.parcels;
  v_comment text := nullif(btrim(p_comment), '');
  v_row     public.parcel_ratings;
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
  -- only the phone that ordered this parcel
  select * into v_parcel from public.parcels p where p.id = p_parcel_id and p.device_user_id = v_uid;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v_parcel.status <> 'handed' then
    raise exception 'NOT_PAID_YET' using errcode = 'P0001';
  end if;
  if coalesce(v_parcel.handed_at, v_parcel.closed_at) < now() - interval '24 hours' then
    raise exception 'RATING_CLOSED' using errcode = 'P0001';
  end if;

  insert into public.parcel_ratings (restaurant_id, parcel_id, device_user_id, stars, comment)
  values (v_parcel.restaurant_id, v_parcel.id, v_uid, p_stars, v_comment)
  on conflict (parcel_id)
  do update set stars = excluded.stars, comment = excluded.comment, updated_at = now()
  returning * into v_row;

  return jsonb_build_object('stars', v_row.stars, 'comment', v_row.comment);
end;
$$;

-- ---------------------------------------------------------------------
-- Permissions
-- ---------------------------------------------------------------------
revoke execute on function app_private.my_done_parcel(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.customer_rate_parcel(uuid, integer, text) from public, anon;
grant execute on function public.customer_rate_parcel(uuid, integer, text) to authenticated;
-- Guests always sign in (anonymous login) before reading the parcel page, so the
-- public "anon" role does not need it. Only customer_get_table stays open to anon.
revoke execute on function public.customer_get_parcel(text) from public, anon;
grant execute on function public.customer_get_parcel(text) to authenticated;
