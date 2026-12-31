-- =====================================================================
-- 0034 REPEAT GUESTS
-- Bring guests back: join form, next-visit offer, stamp card, birthday / "we miss
-- you" / "1 stamp left" / festival messages, and a proof report for the admin.
--
-- Two new feature switches (admin only, like the others):
--   ordering  Tap Thali ordering itself. Missing = ON (nothing changes for anyone).
--             OFF = the restaurant keeps its own billing app; all ordering extras
--             (parcel, coupons, kitchen ticket ...) are off with it.
--   repeat    Repeat guests. Missing = OFF, so no existing restaurant gets it by itself.
-- New plan "repeat" (Repeat only): ordering off, repeat on.
--
-- How a visit is counted
--   * Repeat only: guest scans the table's offer QR (/r/<token>) → code for 15 minutes
--     → staff types the bill amount and presses Confirm.
--   * With ordering: the bill is marked paid → the visit counts by itself.
--   * At most one visit per guest per day (unique index), whatever the phone sends.
--
-- Privacy and safety rules
--   * Nobody can read these tables directly (no grants, RLS on). Only the functions below.
--   * Submitting the form never shows anything about an existing guest: a phone sees a
--     card only after staff confirmed that phone (or it paid the bill the guest was made from).
--   * Phone numbers: only the OWNER of that restaurant gets them. Staff see names only.
--     The platform admin sees totals and the last 3 digits.
--   * Offers go only to guests who said yes, at most 2 in 30 days.
--   * "Delete my details" really removes name, number and birthday.
--   * The audit log gets ids only, never a phone number.
--   * Nothing works until the owner accepted the policy.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Feature switches
-- ---------------------------------------------------------------------
create or replace function app_private.feature_on(p_features jsonb, p_key text)
returns boolean language sql immutable set search_path = ''
as $$
  -- missing key = on, except "repeat", which a restaurant must be given
  select coalesce((p_features ->> p_key)::boolean, p_key <> 'repeat');
$$;

create or replace function app_private.features_json(p_features jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'ordering', app_private.feature_on(p_features, 'ordering'),
    'repeat', app_private.feature_on(p_features, 'repeat'),
    'parcel', app_private.feature_on(p_features, 'parcel'),
    'call_waiter', app_private.feature_on(p_features, 'call_waiter'),
    'wifi', app_private.feature_on(p_features, 'wifi'),
    'reviews', app_private.feature_on(p_features, 'reviews'),
    'coupons', app_private.feature_on(p_features, 'coupons'),
    'kot', app_private.feature_on(p_features, 'kot'));
$$;

-- Plan + overrides -> stored shape: only OFF keys, plus "repeat": true when it is on.
-- Without ordering its extras cannot be on (the admin's choices for them are kept in
-- feature_overrides and come back when ordering is switched on again).
create or replace function app_private.effective_features(p_plan jsonb, p_over jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  with v as (
    select coalesce((p_over ->> 'ordering')::boolean, (p_plan ->> 'ordering')::boolean, true) as ordering,
           coalesce((p_over ->> 'repeat')::boolean, (p_plan ->> 'repeat')::boolean, false) as repeat_on
  )
  select coalesce((select jsonb_object_agg(k, false)
                     from unnest(array['parcel', 'call_waiter', 'wifi', 'reviews', 'coupons', 'kot']) as k
                    where not v.ordering
                       or coalesce((p_over ->> k)::boolean, (p_plan ->> k)::boolean, true) = false), '{}'::jsonb)
         || case when v.ordering then '{}'::jsonb else '{"ordering": false}'::jsonb end
         || case when v.repeat_on then '{"repeat": true}'::jsonb else '{}'::jsonb end
    from v;
$$;

create or replace function public.admin_set_feature(p_restaurant_id uuid, p_key text, p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_before   jsonb;
  v_after    jsonb;
  v_plan_on  boolean;
begin
  if not app_private.is_platform_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_key is null or p_on is null
     or p_key not in ('ordering', 'repeat', 'parcel', 'call_waiter', 'wifi', 'reviews', 'coupons', 'kot') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select r.features, app_private.feature_on(p.features, p_key)
    into v_before, v_plan_on
    from public.restaurants r join public.plans p on p.id = r.plan_id
   where r.id = p_restaurant_id for update of r;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  -- a restaurant always keeps at least one of the two
  if not p_on and ((p_key = 'ordering' and not app_private.feature_on(v_before, 'repeat'))
                or (p_key = 'repeat' and not app_private.feature_on(v_before, 'ordering'))) then
    raise exception 'LAST_FEATURE' using errcode = 'P0001';
  end if;
  update public.restaurants r
     set feature_overrides = case when p_on = v_plan_on then r.feature_overrides - p_key
                                  else r.feature_overrides || jsonb_build_object(p_key, p_on) end,
         updated_at = now()
   where r.id = p_restaurant_id;
  perform app_private.recompute_plan(p_restaurant_id);
  select r.features into v_after from public.restaurants r where r.id = p_restaurant_id;
  perform app_private.audit(p_restaurant_id, case when p_on then 'feature_on' else 'feature_off' end,
                            'restaurants', p_restaurant_id::text,
                            jsonb_build_object('features', v_before), jsonb_build_object('features', v_after));
  return app_private.features_json(v_after);
end;
$$;

alter table public.plans drop constraint if exists plans_id_check;
alter table public.plans add constraint plans_id_check
  check (id in ('basic', 'standard', 'premium', 'repeat'));
insert into public.plans (id, name, sort_order, price_month, price_year, tables_included, features)
values ('repeat', 'Repeat only', 4, 999, 9990, 30, '{"ordering": false, "repeat": true}'::jsonb)
on conflict (id) do nothing;

create or replace function public.admin_save_plan(
  p_plan_id text, p_price_month integer, p_price_year integer, p_tables_included integer,
  p_features jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_feat jsonb;
  v_id   uuid;
begin
  if not app_private.is_platform_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_plan_id is null or not exists (select 1 from public.plans p where p.id = p_plan_id)
     or p_price_month is null or p_price_month not between 0 and 1000000
     or p_price_year is null or p_price_year not between 0 and 10000000
     or p_tables_included is null or p_tables_included not between 1 and 200
     or p_features is null or jsonb_typeof(p_features) <> 'object'
     or exists (select 1 from jsonb_each(p_features) e
                 where e.key not in ('ordering', 'repeat', 'parcel', 'call_waiter', 'wifi', 'reviews', 'coupons', 'kot')
                    or jsonb_typeof(e.value) <> 'boolean') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  if p_plan_id = 'repeat' then
    v_feat := '{"ordering": false, "repeat": true}'::jsonb;   -- this is what the plan is
  else
    -- keep only OFF keys (missing = on); ordering is always part of these plans
    select coalesce(jsonb_object_agg(e.key, false), '{}'::jsonb) into v_feat
      from jsonb_each(p_features) e
     where e.value = 'false'::jsonb and e.key not in ('ordering', 'repeat');
    if (p_features ->> 'repeat')::boolean then
      v_feat := v_feat || '{"repeat": true}'::jsonb;
    end if;
  end if;

  update public.plans p
     set price_month = p_price_month, price_year = p_price_year,
         tables_included = p_tables_included, features = v_feat, updated_at = now()
   where p.id = p_plan_id;

  for v_id in select r.id from public.restaurants r where r.plan_id = p_plan_id loop
    perform app_private.recompute_plan(v_id);
    perform app_private.apply_table_limit(v_id, false);
  end loop;

  return (select to_jsonb(p) from public.plans p where p.id = p_plan_id);
end;
$$;

-- Same as 0027, but on "Repeat only" the limit is only a limit: the restaurant keeps the
-- number of tables it has, and the owner sets it on the Table cards page.
create or replace function app_private.apply_table_limit(p_restaurant_id uuid, p_strict boolean)
returns void language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_limit integer;
  v_plan  text;
begin
  select r.table_limit, r.plan_id into v_limit, v_plan from public.restaurants r where r.id = p_restaurant_id;
  if v_limit is null then
    return;
  end if;
  if p_strict and exists (
       select 1 from public.tables t
         join public.table_sessions ts on ts.table_id = t.id and ts.status in ('open', 'bill_requested')
        where t.restaurant_id = p_restaurant_id and t.number > v_limit and t.is_active) then
    raise exception 'TABLE_HAS_OPEN_SESSION' using errcode = 'P0001';
  end if;

  if v_plan is distinct from 'repeat' then
    insert into public.tables (restaurant_id, number)
    select p_restaurant_id, n from generate_series(1, v_limit) n
    on conflict (restaurant_id, number) do update set is_active = true
     where public.tables.is_active is distinct from true;
  end if;

  update public.tables t set is_active = false, is_open = false
   where t.restaurant_id = p_restaurant_id and t.number > v_limit and t.is_active
     and not exists (select 1 from public.table_sessions ts
                      where ts.table_id = t.id and ts.status in ('open', 'bill_requested'));
end;
$$;

-- Ordering may not disappear while guests still have running bills or parcels.
create or replace function app_private.guard_ordering_off()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if app_private.feature_on(old.features, 'ordering') and not app_private.feature_on(new.features, 'ordering')
     and (exists (select 1 from public.table_sessions ts
                   where ts.restaurant_id = new.id and ts.status in ('open', 'bill_requested', 'at_counter'))
          or exists (select 1 from public.parcels p
                      where p.restaurant_id = new.id and p.status in ('open', 'ready')
                        and p.created_at > now() - interval '18 hours')) then
    raise exception 'OPEN_BILLS' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_ordering_off on public.restaurants;
create trigger guard_ordering_off before update of features on public.restaurants
  for each row when (old.features is distinct from new.features)
  execute function app_private.guard_ordering_off();

-- The database refuses orders when ordering is off, whatever the phone shows.
create or replace function app_private.order_needs_ordering()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if not app_private.restaurant_feature_on(new.restaurant_id, 'ordering') then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists order_needs_ordering on public.orders;
create trigger order_needs_ordering before insert on public.orders
  for each row execute function app_private.order_needs_ordering();
drop trigger if exists order_needs_ordering on public.parcel_rounds;
create trigger order_needs_ordering before insert on public.parcel_rounds
  for each row execute function app_private.order_needs_ordering();

-- ---------------------------------------------------------------------
-- 2. Tables
-- ---------------------------------------------------------------------
-- 12 URL-safe characters (72 random bits). Short on purpose: a short link = a QR with big dots.
create or replace function app_private.new_repeat_token()
returns text language sql volatile set search_path = ''
as $$
  select translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/', '-_');
$$;

alter table public.tables
  add column if not exists repeat_token text not null default app_private.new_repeat_token(),
  add column if not exists repeat_off boolean not null default false;
create unique index if not exists tables_repeat_token on public.tables (repeat_token);

create table if not exists public.repeat_settings (
  restaurant_id      uuid primary key references public.restaurants (id) on delete cascade,
  offer_on           boolean not null default true,
  offer_pct          integer not null default 10 check (offer_pct between 1 and 90),
  offer_min_bill     integer not null default 300 check (offer_min_bill between 0 and 100000),
  offer_max          integer not null default 100 check (offer_max between 1 and 100000),
  offer_days         integer not null default 30 check (offer_days between 1 and 180),
  one_claim          boolean not null default true,
  stamps_on          boolean not null default true,
  visits_needed      integer not null default 5 check (visits_needed between 3 and 12),
  gift_stamp         boolean not null default true,
  double_on          boolean not null default false,
  double_days        integer[] not null default '{1,2,3,4}'
                       check (double_days <@ array[1,2,3,4,5,6,7] and cardinality(double_days) <= 7),
  double_from        time not null default '15:00',
  double_to          time not null default '18:00',
  card_style         text not null default 'offer' check (card_style in ('offer', 'stamp', 'thali')),
  card_tone          text not null default 'wine' check (card_tone in ('tomato', 'wine', 'emerald')),
  policy_version     text check (policy_version is null or char_length(policy_version) <= 20),
  policy_accepted_at timestamptz,
  policy_accepted_by uuid,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (double_to > double_from)
);

create table if not exists public.repeat_rewards (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name          text not null check (char_length(name) between 2 and 40),
  price         integer not null default 0 check (price between 0 and 100000),
  is_active     boolean not null default true,
  deleted_at    timestamptz,
  created_at    timestamptz not null default clock_timestamp()
);
create index if not exists repeat_rewards_restaurant on public.repeat_rewards (restaurant_id);

create table if not exists public.repeat_festivals (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name          text not null check (char_length(name) between 2 and 40),
  on_date       date not null,
  is_active     boolean not null default true,
  deleted_at    timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists repeat_festivals_restaurant on public.repeat_festivals (restaurant_id, on_date);

create table if not exists public.repeat_guests (
  id              uuid primary key default gen_random_uuid(),
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  phone           text check (phone is null or phone ~ '^[6-9][0-9]{9}$'),
  name            text not null check (char_length(name) between 2 and 40),
  birth_day       integer check (birth_day is null or birth_day between 1 and 31),
  birth_month     integer check (birth_month is null or birth_month between 1 and 12),
  wants_offers    boolean not null default false,
  consent_version text not null check (char_length(consent_version) <= 20),
  consent_at      timestamptz not null default now(),
  offers_changed_at timestamptz,
  stamps          integer not null default 0 check (stamps >= 0),
  visits          integer not null default 0 check (visits >= 0),
  spent           numeric(12,2) not null default 0,
  -- a promised discount keeps the numbers it was promised with
  offer_from      date,
  offer_until     date,
  offer_pct       integer,
  offer_min_bill  integer,
  offer_max       integer,
  gift_until      date,
  last_visit_at   timestamptz,
  forgotten_at    timestamptz,
  created_at      timestamptz not null default now(),
  unique (restaurant_id, phone),
  check ((birth_day is null) = (birth_month is null))
);
create index if not exists repeat_guests_last_visit on public.repeat_guests (restaurant_id, last_visit_at desc);

-- Which phones (anonymous logins) belong to a guest. verified = staff confirmed it.
create table if not exists public.repeat_devices (
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  device_user_id uuid not null,
  guest_id       uuid not null references public.repeat_guests (id) on delete cascade,
  verified       boolean not null default false,
  created_at     timestamptz not null default now(),
  primary key (restaurant_id, device_user_id)
);
create index if not exists repeat_devices_guest on public.repeat_devices (guest_id);

-- Phones that already used "one welcome offer per phone" (kept when the guest is deleted; no personal data).
create table if not exists public.repeat_claims (
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  device_user_id uuid not null,
  created_at     timestamptz not null default now(),
  primary key (restaurant_id, device_user_id)
);

create table if not exists public.repeat_messages (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  guest_id      uuid references public.repeat_guests (id) on delete set null,
  kind          text not null check (kind in ('birthday', 'festival', 'almost', 'missed')),
  festival_id   uuid references public.repeat_festivals (id) on delete set null,
  sent_by       uuid,
  sent_at       timestamptz not null default now()
);
create index if not exists repeat_messages_guest on public.repeat_messages (guest_id, sent_at desc);
create index if not exists repeat_messages_restaurant on public.repeat_messages (restaurant_id, sent_at desc);

create table if not exists public.repeat_visits (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  guest_id       uuid references public.repeat_guests (id) on delete set null,
  device_user_id uuid,
  table_id       uuid references public.tables (id) on delete set null,
  session_id     uuid references public.table_sessions (id) on delete set null,
  source         text not null check (source in ('scan', 'bill')),
  code           text check (code is null or char_length(code) <= 10),
  status         text not null default 'waiting'
                   check (status in ('waiting', 'confirmed', 'rejected', 'expired', 'undone')),
  kind           text check (kind is null or kind in ('new', 'stamp', 'offer', 'free', 'gift')),
  reward_id      uuid references public.repeat_rewards (id) on delete set null,
  reward_name    text,
  bill_amount    numeric(10,2) check (bill_amount is null or bill_amount > 0),
  discount       numeric(10,2) not null default 0 check (discount >= 0),
  stamps_added   integer not null default 0,
  visit_no       integer,
  visit_day      date not null,
  message_id     uuid references public.repeat_messages (id) on delete set null,
  guest_before   jsonb,             -- counters only, to undo a payment exactly
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '15 minutes',
  confirmed_at   timestamptz,
  confirmed_by   uuid
);
create unique index if not exists repeat_one_visit_a_day
  on public.repeat_visits (guest_id, visit_day) where status = 'confirmed';
create unique index if not exists repeat_one_visit_a_bill
  on public.repeat_visits (session_id) where status = 'confirmed' and session_id is not null;
create unique index if not exists repeat_one_waiting_per_phone
  on public.repeat_visits (restaurant_id, device_user_id) where status = 'waiting';
create unique index if not exists repeat_waiting_code
  on public.repeat_visits (restaurant_id, code) where status = 'waiting';
create index if not exists repeat_visits_report on public.repeat_visits (restaurant_id, created_at desc);

create table if not exists public.repeat_attempts (
  id             bigint generated always as identity primary key,
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  device_user_id uuid not null,
  created_at     timestamptz not null default now()
);
create index if not exists repeat_attempts_device on public.repeat_attempts (device_user_id, created_at);

do $$
declare t text;
begin
  foreach t in array array['repeat_settings', 'repeat_rewards', 'repeat_festivals', 'repeat_guests', 'repeat_devices',
                           'repeat_claims', 'repeat_messages', 'repeat_visits', 'repeat_attempts']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
  end loop;
  -- the proof cannot be deleted
  foreach t in array array['repeat_visits', 'repeat_messages']
  loop
    execute format('drop trigger if exists forbid_delete on public.%I', t);
    execute format('create trigger forbid_delete before delete on public.%I
                    for each row execute function app_private.forbid_delete()', t);
  end loop;
end $$;

-- A reward used on a Tap Thali bill
alter table public.table_sessions
  add column if not exists repeat_guest_id    uuid references public.repeat_guests (id) on delete set null,
  add column if not exists repeat_kind        text check (repeat_kind is null or repeat_kind in ('offer', 'free', 'gift')),
  add column if not exists repeat_reward_id   uuid references public.repeat_rewards (id) on delete set null,
  add column if not exists repeat_discount_id uuid references public.discounts (id) on delete set null,
  add column if not exists repeat_short       boolean not null default false,
  add column if not exists repeat_given_at    timestamptz;

-- ---------------------------------------------------------------------
-- 3. Helpers (private)
-- ---------------------------------------------------------------------
-- Same day as the table tokens: a new day starts at 5 am India time.
create or replace function app_private.repeat_day(p_at timestamptz default now())
returns date language sql stable set search_path = ''
as $$ select ((p_at at time zone 'Asia/Kolkata') - interval '5 hours')::date $$;

create or replace function app_private.repeat_ping(p_restaurant_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform realtime.send('{}'::jsonb, 'changed', 'repeat:' || p_restaurant_id, true);
exception when others then
  null; -- a realtime problem must never block a visit
end;
$$;

create or replace function app_private.repeat_settings_of(p_restaurant_id uuid)
returns public.repeat_settings language plpgsql volatile security definer set search_path = ''
as $$
declare
  s public.repeat_settings;
begin
  select * into s from public.repeat_settings x where x.restaurant_id = p_restaurant_id;
  if not found then
    insert into public.repeat_settings (restaurant_id) values (p_restaurant_id)
    on conflict (restaurant_id) do nothing;
    select * into s from public.repeat_settings x where x.restaurant_id = p_restaurant_id;
  end if;
  return s;
end;
$$;

-- Repeat guests may be used here: switched on by the admin and accepted by the owner.
create or replace function app_private.repeat_ready(p_restaurant_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select app_private.restaurant_feature_on(p_restaurant_id, 'repeat')
     and exists (select 1 from public.repeat_settings s
                  where s.restaurant_id = p_restaurant_id and s.policy_accepted_at is not null);
$$;

-- Staff of a restaurant with the feature. Returns the restaurant id.
create or replace function app_private.repeat_staff(p_need text default 'any', p_policy boolean default true)
returns uuid language plpgsql stable security definer set search_path = ''
as $$
declare
  v_restaurant uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
  if v_restaurant is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_restaurant, p_need);
  if not app_private.restaurant_feature_on(v_restaurant, 'repeat') then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  if p_policy and not app_private.repeat_ready(v_restaurant) then
    raise exception 'REPEAT_POLICY' using errcode = 'P0001';
  end if;
  return v_restaurant;
end;
$$;

create or replace function app_private.repeat_has_rewards(p_restaurant_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.repeat_rewards r
                  where r.restaurant_id = p_restaurant_id and r.is_active and r.deleted_at is null);
$$;

create or replace function app_private.repeat_rewards_json(p_restaurant_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name, 'price', r.price)
                            order by r.created_at, r.id), '[]'::jsonb)
    from public.repeat_rewards r
   where r.restaurant_id = p_restaurant_id and r.is_active and r.deleted_at is null;
$$;

-- THE decision: what does this guest get on a visit today?
create or replace function app_private.repeat_kind_for(p_guest public.repeat_guests, p_set public.repeat_settings)
returns text language sql stable security definer set search_path = ''
as $$
  select case
    when p_set.stamps_on and p_guest.stamps >= p_set.visits_needed
         and app_private.repeat_has_rewards(p_guest.restaurant_id) then 'free'
    when p_guest.gift_until >= app_private.repeat_day()
         and app_private.repeat_has_rewards(p_guest.restaurant_id) then 'gift'
    when p_guest.offer_until >= app_private.repeat_day()
         and coalesce(p_guest.offer_from, app_private.repeat_day()) <= app_private.repeat_day() then 'offer'
    when p_guest.visits = 0 then 'new'
    else 'stamp' end;
$$;

create or replace function app_private.repeat_discount(p_guest public.repeat_guests, p_bill numeric)
returns numeric language sql immutable set search_path = ''
as $$
  select case when p_bill < coalesce(p_guest.offer_min_bill, 0) or p_guest.offer_pct is null then 0
              else least(round(p_bill * p_guest.offer_pct / 100, 0), coalesce(p_guest.offer_max, p_bill), p_bill) end;
$$;

create or replace function app_private.repeat_visited_today(p_guest_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.repeat_visits v
                  where v.guest_id = p_guest_id and v.status = 'confirmed'
                    and v.visit_day = app_private.repeat_day());
$$;

create or replace function app_private.repeat_expire(p_restaurant_id uuid)
returns void language sql security definer set search_path = ''
as $$
  update public.repeat_visits v set status = 'expired'
   where v.restaurant_id = p_restaurant_id and v.status = 'waiting' and v.expires_at <= now();
$$;

-- Counts one visit. The only place that changes a guest's counters.
-- p_kind null = decide here. A Tap Thali bill passes what was really used on the bill.
create or replace function app_private.repeat_count(
  p_visit_id uuid, p_bill numeric, p_kind text, p_discount numeric, p_reward_id uuid)
returns public.repeat_visits language plpgsql volatile security definer set search_path = ''
as $$
declare
  v        public.repeat_visits;
  g        public.repeat_guests;
  s        public.repeat_settings;
  v_kind   text := p_kind;
  v_disc   numeric(10,2) := coalesce(p_discount, 0);
  v_reward public.repeat_rewards;
  v_add    integer := 0;
  v_now    timestamp := now() at time zone 'Asia/Kolkata';
  v_day    date := app_private.repeat_day();
  v_msg    uuid;
  v_grant  boolean;
  v_used   boolean;
begin
  select * into v from public.repeat_visits x where x.id = p_visit_id for update;
  select * into g from public.repeat_guests x where x.id = v.guest_id for update;
  if not found or g.forgotten_at is not null then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  s := app_private.repeat_settings_of(v.restaurant_id);
  if app_private.repeat_visited_today(g.id) then
    raise exception 'REPEAT_TODAY_DONE' using errcode = 'P0001';
  end if;

  if v_kind is null then
    v_kind := app_private.repeat_kind_for(g, s);
    if v_kind = 'offer' then
      v_disc := app_private.repeat_discount(g, p_bill);
    end if;
  end if;
  if v_kind in ('free', 'gift') then
    select * into v_reward from public.repeat_rewards r
     where r.restaurant_id = v.restaurant_id and r.deleted_at is null and r.is_active
     order by (r.id = coalesce(p_reward_id, v.reward_id)) desc nulls last, r.created_at, r.id limit 1;
  end if;
  v_used := v_kind = 'offer' and v_disc > 0;   -- a bill under the minimum keeps the offer for next time

  -- stamps: the free visit empties the card, every other visit adds one (two in the quiet hours)
  if s.stamps_on and v_kind <> 'free' then
    v_add := case when s.double_on and extract(isodow from v_now)::integer = any (s.double_days)
                       and v_now::time >= s.double_from and v_now::time < s.double_to then 2 else 1 end;
  end if;

  -- did a message bring this guest back? (last 14 days, after the last visit)
  select m.id into v_msg from public.repeat_messages m
   where m.guest_id = g.id and m.sent_at > now() - interval '14 days'
     and m.sent_at > coalesce(g.last_visit_at, '-infinity'::timestamptz)
   order by m.sent_at desc limit 1;

  -- next-visit offer: once per phone / number, or after every visit when the owner switched that off
  v_grant := s.offer_on and (not s.one_claim or (g.visits = 0
               and not exists (select 1 from public.repeat_claims c
                                where c.restaurant_id = v.restaurant_id and c.device_user_id = v.device_user_id)));

  update public.repeat_visits x
     set status = 'confirmed', kind = v_kind, bill_amount = p_bill, discount = v_disc,
         reward_id = v_reward.id, reward_name = v_reward.name,
         stamps_added = v_add, visit_no = g.visits + 1, visit_day = v_day, message_id = v_msg,
         confirmed_at = now(), confirmed_by = (select auth.uid()),
         guest_before = jsonb_build_object('stamps', g.stamps, 'visits', g.visits, 'spent', g.spent,
           'offer_from', g.offer_from, 'offer_until', g.offer_until, 'offer_pct', g.offer_pct,
           'offer_min_bill', g.offer_min_bill, 'offer_max', g.offer_max,
           'gift_until', g.gift_until, 'last_visit_at', g.last_visit_at)
   where x.id = v.id
  returning * into v;

  update public.repeat_guests x
     set visits = g.visits + 1,
         spent = g.spent + p_bill - (case when v.source = 'scan' then v_disc else 0 end),
         stamps = case when v_kind = 'free' then 0
                       when s.stamps_on then least(s.visits_needed, g.stamps + v_add) else g.stamps end,
         gift_until = case when v_kind = 'gift' then null else g.gift_until end,
         offer_from     = case when v_grant then v_day + 1 when v_used then null else g.offer_from end,
         offer_until    = case when v_grant then v_day + s.offer_days when v_used then null else g.offer_until end,
         offer_pct      = case when v_grant then s.offer_pct when v_used then null else g.offer_pct end,
         offer_min_bill = case when v_grant then s.offer_min_bill when v_used then null else g.offer_min_bill end,
         offer_max      = case when v_grant then s.offer_max when v_used then null else g.offer_max end,
         last_visit_at = now()
   where x.id = g.id;

  if v.device_user_id is not null then
    insert into public.repeat_devices (restaurant_id, device_user_id, guest_id, verified)
    values (v.restaurant_id, v.device_user_id, g.id, true)
    on conflict (restaurant_id, device_user_id) do update set guest_id = excluded.guest_id, verified = true;
    if v_grant then
      insert into public.repeat_claims (restaurant_id, device_user_id)
      values (v.restaurant_id, v.device_user_id) on conflict do nothing;
    end if;
  end if;
  perform app_private.repeat_ping(v.restaurant_id);
  return v;
end;
$$;

-- Takes a counted visit back (wrong bill, payment undone).
create or replace function app_private.repeat_uncount(p_visit_id uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $$
declare
  v public.repeat_visits;
  g public.repeat_guests;
  b jsonb;
begin
  select * into v from public.repeat_visits x where x.id = p_visit_id and x.status = 'confirmed' for update;
  if not found then
    return;
  end if;
  select * into g from public.repeat_guests x where x.id = v.guest_id for update;
  update public.repeat_visits x set status = 'undone' where x.id = v.id;
  b := v.guest_before;
  if g.id is not null and g.forgotten_at is null then
    if g.visits = v.visit_no then          -- still the newest visit: put everything back exactly
      update public.repeat_guests x
         set stamps = (b ->> 'stamps')::integer, visits = (b ->> 'visits')::integer, spent = (b ->> 'spent')::numeric,
             offer_from = (b ->> 'offer_from')::date, offer_until = (b ->> 'offer_until')::date,
             offer_pct = (b ->> 'offer_pct')::integer, offer_min_bill = (b ->> 'offer_min_bill')::integer,
             offer_max = (b ->> 'offer_max')::integer, gift_until = (b ->> 'gift_until')::date,
             last_visit_at = (b ->> 'last_visit_at')::timestamptz
       where x.id = g.id;
    else
      update public.repeat_guests x
         set stamps = greatest(0, g.stamps - v.stamps_added), visits = greatest(0, g.visits - 1),
             spent = greatest(0, g.spent - v.bill_amount + (case when v.source = 'scan' then v.discount else 0 end))
       where x.id = g.id;
    end if;
    if v.visit_no = 1 and v.device_user_id is not null then
      delete from public.repeat_claims c
       where c.restaurant_id = v.restaurant_id and c.device_user_id = v.device_user_id;
    end if;
  end if;
  perform app_private.repeat_ping(v.restaurant_id);
end;
$$;

-- Removes everything personal. Visits stay as plain numbers (no name, number, birthday or phone id).
create or replace function app_private.repeat_forget(p_guest_id uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $$
begin
  update public.repeat_visits v
     set status = case when v.status = 'waiting' then 'expired' else v.status end, device_user_id = null
   where v.guest_id = p_guest_id;
  delete from public.repeat_devices d where d.guest_id = p_guest_id;
  update public.repeat_guests g
     set phone = null, name = 'Removed guest', birth_day = null, birth_month = null, wants_offers = false,
         offer_from = null, offer_until = null, gift_until = null, stamps = 0, forgotten_at = now()
   where g.id = p_guest_id;
end;
$$;

create or replace function app_private.repeat_check_person(
  p_name text, p_phone text, p_day integer, p_month integer, p_adult boolean)
returns void language plpgsql immutable set search_path = ''
as $$
begin
  if p_adult is distinct from true then
    raise exception 'ADULT_ONLY' using errcode = 'P0001';
  end if;
  if p_name is null or char_length(btrim(p_name)) not between 2 and 40 or p_name ~ '[<>/\\@#{}]|[[:cntrl:]]' then
    raise exception 'NAME_REQUIRED' using errcode = 'P0001';
  end if;
  if p_phone is null or p_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'PHONE_INVALID' using errcode = 'P0001';
  end if;
  if (p_day is null) <> (p_month is null)
     or (p_day is not null and (p_month not between 1 and 12 or p_day < 1
         or p_day > (array[31,29,31,30,31,30,31,31,30,31,30,31])[p_month])) then
    raise exception 'BIRTHDAY_INVALID' using errcode = 'P0001';
  end if;
end;
$$;

-- Guest limits: blocked phones, and at most 6 forms a day from one phone.
create or replace function app_private.repeat_check_phone(p_restaurant_id uuid, p_uid uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.blocked_devices b
              where b.restaurant_id = p_restaurant_id and b.device_user_id = p_uid) then
    raise exception 'DEVICE_BLOCKED' using errcode = 'P0001';
  end if;
  if (select count(*) from public.repeat_attempts a
       where a.device_user_id = p_uid and a.created_at > now() - interval '1 day') >= 6 then
    raise exception 'REPEAT_TOO_MANY' using errcode = 'P0001';
  end if;
  insert into public.repeat_attempts (restaurant_id, device_user_id) values (p_restaurant_id, p_uid);
end;
$$;

-- Finds the guest with this number or makes a new one. An existing guest is never changed here.
create or replace function app_private.repeat_guest_for(
  p_restaurant_id uuid, p_name text, p_phone text, p_day integer, p_month integer, p_offers boolean, p_version text)
returns uuid language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.repeat_guests (restaurant_id, name, phone, birth_day, birth_month, wants_offers, consent_version)
  values (p_restaurant_id, regexp_replace(btrim(p_name), '\s+', ' ', 'g'), p_phone, p_day, p_month,
          coalesce(p_offers, false), left(coalesce(nullif(btrim(p_version), ''), '1'), 20))
  on conflict (restaurant_id, phone) do nothing
  returning id into v_id;
  if v_id is null then
    select g.id into v_id from public.repeat_guests g
     where g.restaurant_id = p_restaurant_id and g.phone = p_phone;
  end if;
  return v_id;
end;
$$;

create or replace function app_private.repeat_new_code(p_restaurant_id uuid, p_table_number integer)
returns text language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_code text;
  i      integer := 0;
begin
  loop
    i := i + 1;
    v_code := 'T' || coalesce(p_table_number, 0) || '-'
              || lpad(floor(random() * (case when i > 40 then 1000 else 90 end) + 10)::integer::text, 2, '0');
    exit when not exists (select 1 from public.repeat_visits v
                           where v.restaurant_id = p_restaurant_id and v.status = 'waiting' and v.code = v_code);
    if i > 200 then
      raise exception 'SERVER_ERROR' using errcode = 'P0001';
    end if;
  end loop;
  return v_code;
end;
$$;

-- What a guest may see about their own card (only for a verified phone).
create or replace function app_private.repeat_card_json(p_guest public.repeat_guests, p_set public.repeat_settings)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'name', split_part(p_guest.name, ' ', 1),
    'visits', p_guest.visits,
    'stamps', least(p_guest.stamps, p_set.visits_needed),
    'kind', app_private.repeat_kind_for(p_guest, p_set),
    'wants_offers', p_guest.wants_offers,
    'visited_today', app_private.repeat_visited_today(p_guest.id),
    'offer', case when p_guest.offer_until >= app_private.repeat_day() then
               jsonb_build_object('pct', p_guest.offer_pct, 'min_bill', p_guest.offer_min_bill,
                                  'max', p_guest.offer_max, 'from', p_guest.offer_from, 'until', p_guest.offer_until) end);
$$;

create or replace function app_private.repeat_rules_json(p_set public.repeat_settings)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'offer_on', p_set.offer_on, 'offer_pct', p_set.offer_pct, 'offer_min_bill', p_set.offer_min_bill,
    'offer_max', p_set.offer_max, 'offer_days', p_set.offer_days,
    'stamps_on', p_set.stamps_on and app_private.repeat_has_rewards(p_set.restaurant_id),
    'visits_needed', p_set.visits_needed, 'gift_stamp', p_set.gift_stamp,
    'rewards', app_private.repeat_rewards_json(p_set.restaurant_id));
$$;

-- ---------------------------------------------------------------------
-- 4. Guest: offer QR on the table (/r/<token>)
-- ---------------------------------------------------------------------
create or replace function app_private.repeat_view(p_table public.tables, p_uid uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  r        public.restaurants;
  s        public.repeat_settings;
  g        public.repeat_guests;
  d        public.repeat_devices;
  v        public.repeat_visits;
  v_state  text;
begin
  select * into r from public.restaurants x where x.id = p_table.restaurant_id;
  -- this restaurant takes orders by QR: the same printed card opens the menu
  if app_private.feature_on(r.features, 'ordering') then
    return jsonb_build_object('state', 'menu', 'menu_token', p_table.qr_token);
  end if;
  v_state := case when not app_private.restaurant_is_live(r) or not app_private.repeat_ready(r.id)
                       or p_table.repeat_off or not p_table.is_active then 'off' else 'ok' end;
  if v_state = 'off' then
    return jsonb_build_object('state', 'off',
      'restaurant', jsonb_build_object('name', r.name, 'logo_url', r.logo_url));
  end if;
  s := app_private.repeat_settings_of(r.id);
  select * into d from public.repeat_devices x where x.restaurant_id = r.id and x.device_user_id = p_uid;
  if d.verified then
    select * into g from public.repeat_guests x where x.id = d.guest_id and x.forgotten_at is null;
  end if;
  select * into v from public.repeat_visits x
   where x.restaurant_id = r.id and x.device_user_id = p_uid and x.status = 'waiting' and x.expires_at > now();
  return jsonb_build_object(
    'state', 'ok',
    'restaurant', jsonb_build_object('name', r.name, 'logo_url', r.logo_url),
    'table_number', p_table.number,
    'rules', app_private.repeat_rules_json(s),
    'card', case when g.id is not null then app_private.repeat_card_json(g, s) end,
    'visit', case when v.id is not null then
               jsonb_build_object('id', v.id, 'code', v.code, 'expires_at', v.expires_at, 'reward_id', v.reward_id) end);
end;
$$;

create or replace function app_private.repeat_table(p_token text)
returns public.tables language plpgsql stable security definer set search_path = ''
as $$
declare
  v_table public.tables;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_table from public.tables t where t.repeat_token = p_token;
  if not found then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  return v_table;
end;
$$;

create or replace function app_private.repeat_need_open(p_table public.tables)
returns void language plpgsql stable security definer set search_path = ''
as $$
declare
  r public.restaurants;
begin
  select * into r from public.restaurants x where x.id = p_table.restaurant_id;
  if app_private.feature_on(r.features, 'ordering') or not app_private.repeat_ready(r.id) then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  if not app_private.restaurant_is_live(r) then
    raise exception 'RESTAURANT_PAUSED' using errcode = 'P0001';
  end if;
  if p_table.repeat_off or not p_table.is_active then
    raise exception 'TABLE_INACTIVE' using errcode = 'P0001';
  end if;
end;
$$;

create or replace function app_private.repeat_new_waiting(
  p_table public.tables, p_uid uuid, p_guest_id uuid, p_source text, p_session_id uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform app_private.repeat_expire(p_table.restaurant_id);
  update public.repeat_visits v set status = 'expired'
   where v.restaurant_id = p_table.restaurant_id and v.device_user_id = p_uid and v.status = 'waiting';
  insert into public.repeat_visits (restaurant_id, guest_id, device_user_id, table_id, session_id, source, code, visit_day)
  values (p_table.restaurant_id, p_guest_id, p_uid, p_table.id, p_session_id, p_source,
          app_private.repeat_new_code(p_table.restaurant_id, p_table.number), app_private.repeat_day());
  perform app_private.repeat_ping(p_table.restaurant_id);
end;
$$;

create or replace function public.customer_repeat_open(p_token text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
begin
  return app_private.repeat_view(app_private.repeat_table(p_token), (select auth.uid()));
end;
$$;

-- The form. The answer is the same for a new and for a known number.
create or replace function public.customer_repeat_join(
  p_token text, p_name text, p_phone text, p_birth_day integer, p_birth_month integer,
  p_wants_offers boolean, p_adult boolean, p_notice_version text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_table public.tables := app_private.repeat_table(p_token);
  v_guest uuid;
begin
  perform app_private.repeat_need_open(v_table);
  perform app_private.repeat_check_person(p_name, p_phone, p_birth_day, p_birth_month, p_adult);
  perform app_private.repeat_check_phone(v_table.restaurant_id, v_uid);
  v_guest := app_private.repeat_guest_for(v_table.restaurant_id, p_name, p_phone, p_birth_day, p_birth_month,
                                          p_wants_offers, p_notice_version);
  insert into public.repeat_devices (restaurant_id, device_user_id, guest_id, verified)
  values (v_table.restaurant_id, v_uid, v_guest, false)
  on conflict (restaurant_id, device_user_id) do update
     set guest_id = excluded.guest_id,
         verified = public.repeat_devices.verified and public.repeat_devices.guest_id = excluded.guest_id;
  perform app_private.repeat_new_waiting(v_table, v_uid, v_guest, 'scan', null);
  return app_private.repeat_view(v_table, v_uid);
end;
$$;

-- A phone staff confirmed before: one scan is enough.
create or replace function public.customer_repeat_checkin(p_token text, p_reward_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_table public.tables := app_private.repeat_table(p_token);
  v_guest uuid;
  v_visit uuid;
begin
  perform app_private.repeat_need_open(v_table);
  if exists (select 1 from public.blocked_devices b
              where b.restaurant_id = v_table.restaurant_id and b.device_user_id = v_uid) then
    raise exception 'DEVICE_BLOCKED' using errcode = 'P0001';
  end if;
  select d.guest_id into v_guest from public.repeat_devices d
    join public.repeat_guests g on g.id = d.guest_id and g.forgotten_at is null
   where d.restaurant_id = v_table.restaurant_id and d.device_user_id = v_uid and d.verified;
  if v_guest is null then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if app_private.repeat_visited_today(v_guest) then
    return app_private.repeat_view(v_table, v_uid);
  end if;
  select v.id into v_visit from public.repeat_visits v
   where v.restaurant_id = v_table.restaurant_id and v.device_user_id = v_uid and v.guest_id = v_guest
     and v.status = 'waiting' and v.expires_at > now() and v.table_id = v_table.id;
  if v_visit is null then
    perform app_private.repeat_new_waiting(v_table, v_uid, v_guest, 'scan', null);
  end if;
  if p_reward_id is not null then
    if not exists (select 1 from public.repeat_rewards r
                    where r.id = p_reward_id and r.restaurant_id = v_table.restaurant_id
                      and r.is_active and r.deleted_at is null) then
      raise exception 'NOT_FOUND' using errcode = 'P0001';
    end if;
    update public.repeat_visits v set reward_id = p_reward_id
     where v.restaurant_id = v_table.restaurant_id and v.device_user_id = v_uid and v.status = 'waiting';
    perform app_private.repeat_ping(v_table.restaurant_id);
  end if;
  return app_private.repeat_view(v_table, v_uid);
end;
$$;

-- Guest's own choices: 'offers_on' | 'offers_off' | 'leave' (use another number) | 'forget' (delete my details)
create or replace function public.customer_repeat_my_data(p_restaurant_token text, p_action text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_rest  uuid;
  d       public.repeat_devices;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if p_action is null or p_action not in ('offers_on', 'offers_off', 'leave', 'forget') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select t.restaurant_id into v_rest from public.tables t
   where t.repeat_token = p_restaurant_token or t.qr_token = p_restaurant_token limit 1;
  select * into d from public.repeat_devices x where x.restaurant_id = v_rest and x.device_user_id = v_uid;
  if not found then
    return jsonb_build_object('ok', true);
  end if;
  if p_action = 'leave' or not d.verified then
    -- a phone that is not confirmed may only unlink itself
    update public.repeat_visits v set status = 'expired'
     where v.restaurant_id = v_rest and v.device_user_id = v_uid and v.status = 'waiting';
    delete from public.repeat_devices x where x.restaurant_id = v_rest and x.device_user_id = v_uid;
  elsif p_action = 'forget' then
    perform app_private.repeat_forget(d.guest_id);
    perform app_private.audit(v_rest, 'repeat_guest_removed', 'repeat_guests', d.guest_id::text, null,
                              jsonb_build_object('by', 'guest'));
  else
    update public.repeat_guests g set wants_offers = (p_action = 'offers_on'), offers_changed_at = now()
     where g.id = d.guest_id;
  end if;
  perform app_private.repeat_ping(v_rest);
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 5. Guest: on a Tap Thali bill (/t/<token>)
-- ---------------------------------------------------------------------
-- Repeat discount on a running bill follows the bill; everything else is worked out as before.
do $$
begin
  if to_regprocedure('app_private.recalculate_session_total_pre34(uuid)') is null then
    alter function app_private.recalculate_session_total(uuid) rename to recalculate_session_total_pre34;
  end if;
end $$;
create or replace function app_private.recalculate_session_total(p_session_id uuid)
returns public.table_sessions language plpgsql security definer set search_path = ''
as $$
declare
  ts      public.table_sessions;
  g       public.repeat_guests;
  v_sub   numeric(12,2);
  v_value numeric(12,2);
begin
  select * into ts from public.table_sessions x where x.id = p_session_id;
  if ts.repeat_kind = 'offer' and ts.repeat_discount_id is not null
     and ts.status in ('open', 'bill_requested', 'at_counter') then
    select * into g from public.repeat_guests x where x.id = ts.repeat_guest_id;
    select coalesce(sum(oi.line_total), 0) into v_sub
      from public.order_items oi join public.orders o on o.id = oi.order_id
     where o.session_id = p_session_id and o.status = 'accepted' and oi.status = 'active';
    v_value := app_private.repeat_discount(g, v_sub);
    if v_value > 0 and (ts.coupon_id is null or not ts.repeat_short) then
      -- back over the minimum bill: on again. A discount the owner removed stays removed.
      update public.discounts d
         set value = v_value, removed_at = case when ts.repeat_short then null else d.removed_at end
       where d.id = ts.repeat_discount_id
         and (d.value is distinct from v_value or (ts.repeat_short and d.removed_at is not null));
      if ts.repeat_short then
        update public.table_sessions x set repeat_short = false where x.id = ts.id;
      end if;
    elsif v_value <= 0 and not ts.repeat_short then
      update public.discounts d set removed_at = now()
       where d.id = ts.repeat_discount_id and d.removed_at is null;
      if found then
        update public.table_sessions x set repeat_short = true where x.id = ts.id;
      end if;
    end if;
  end if;
  return app_private.recalculate_session_total_pre34(p_session_id);
end;
$$;

create or replace function app_private.repeat_bill_view(p_table public.tables, p_uid uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  s     public.repeat_settings;
  g     public.repeat_guests;
  ts    public.table_sessions;
  paid  public.table_sessions;
  d     public.repeat_devices;
  v     public.repeat_visits;
begin
  if not app_private.repeat_ready(p_table.restaurant_id)
     or not app_private.restaurant_feature_on(p_table.restaurant_id, 'ordering') then
    return jsonb_build_object('on', false);
  end if;
  s := app_private.repeat_settings_of(p_table.restaurant_id);
  select * into d from public.repeat_devices x
   where x.restaurant_id = p_table.restaurant_id and x.device_user_id = p_uid;
  if d.verified then
    select * into g from public.repeat_guests x where x.id = d.guest_id and x.forgotten_at is null;
  end if;
  select x.* into ts from public.table_sessions x
   where x.restaurant_id = p_table.restaurant_id and x.device_user_id = p_uid
     and x.status in ('open', 'bill_requested') and (x.table_id = p_table.id or x.moved_from_table_id = p_table.id)
   order by x.opened_at desc limit 1;
  -- a bill this phone just paid: that is where a new guest can join
  select x.* into paid from public.table_sessions x
   where x.restaurant_id = p_table.restaurant_id and x.device_user_id = p_uid
     and x.status = 'paid' and x.paid_at > now() - interval '3 hours'
   order by x.paid_at desc limit 1;
  select * into v from public.repeat_visits x
   where x.restaurant_id = p_table.restaurant_id and x.device_user_id = p_uid
     and x.status = 'waiting' and x.expires_at > now();
  return jsonb_build_object(
    'on', true,
    'rules', app_private.repeat_rules_json(s),
    'card', case when g.id is not null then app_private.repeat_card_json(g, s) end,
    'join_session_id', case when g.id is null and v.id is null then paid.id end,
    'visit', case when v.id is not null then
               jsonb_build_object('id', v.id, 'code', v.code, 'expires_at', v.expires_at) end,
    'used', case when ts.repeat_kind is not null then jsonb_build_object(
               'kind', ts.repeat_kind, 'short', ts.repeat_short,
               'reward', (select w.name from public.repeat_rewards w where w.id = ts.repeat_reward_id)) end);
end;
$$;

create or replace function app_private.repeat_order_table(p_qr_token text)
returns public.tables language plpgsql stable security definer set search_path = ''
as $$
declare
  v_table public.tables;
begin
  if (select auth.uid()) is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  if p_qr_token is null or char_length(p_qr_token) not between 20 and 64 then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select * into v_table from public.tables t where t.qr_token = p_qr_token;
  if not found then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  return v_table;
end;
$$;

create or replace function public.customer_repeat_bill(p_qr_token text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
begin
  return app_private.repeat_bill_view(app_private.repeat_order_table(p_qr_token), (select auth.uid()));
end;
$$;

-- Use (or take off) today's reward on the running bill.
create or replace function public.customer_repeat_use(p_qr_token text, p_on boolean, p_reward_id uuid default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_table public.tables := app_private.repeat_order_table(p_qr_token);
  ts      public.table_sessions;
  g       public.repeat_guests;
  s       public.repeat_settings;
  v_kind  text;
  v_value numeric(12,2);
  v_id    uuid;
begin
  if not app_private.repeat_ready(v_table.restaurant_id) then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  ts := app_private.session_for_device(v_table.id, v_uid, true);
  if ts.id is null then
    raise exception 'NO_ACTIVE_SESSION' using errcode = 'P0001';
  end if;

  if not coalesce(p_on, true) then
    if ts.repeat_given_at is not null then
      raise exception 'NOT_ALLOWED' using errcode = 'P0001';   -- the free item is already on the table
    end if;
    update public.discounts d set removed_at = now()
     where d.id = ts.repeat_discount_id and d.removed_at is null;
    update public.table_sessions x
       set repeat_guest_id = null, repeat_kind = null, repeat_reward_id = null, repeat_discount_id = null,
           repeat_short = false
     where x.id = ts.id;
    perform app_private.recalculate_session_total(ts.id);
    perform app_private.repeat_ping(v_table.restaurant_id);
    return app_private.repeat_bill_view(v_table, v_uid);
  end if;

  if ts.repeat_kind is not null then
    return app_private.repeat_bill_view(v_table, v_uid);       -- a second tap changes nothing
  end if;
  select x.* into g from public.repeat_guests x join public.repeat_devices d on d.guest_id = x.id
   where d.restaurant_id = v_table.restaurant_id and d.device_user_id = v_uid and d.verified
     and x.forgotten_at is null for update of x;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if app_private.repeat_visited_today(g.id)
     or exists (select 1 from public.table_sessions x      -- the same reward on two running bills
                 where x.repeat_guest_id = g.id and x.id <> ts.id and x.repeat_kind is not null
                   and x.status in ('open', 'bill_requested', 'at_counter')) then
    raise exception 'REPEAT_TODAY_DONE' using errcode = 'P0001';
  end if;
  s := app_private.repeat_settings_of(v_table.restaurant_id);
  v_kind := app_private.repeat_kind_for(g, s);
  if v_kind = 'offer' then
    if ts.coupon_id is not null
       or exists (select 1 from public.discounts d where d.session_id = ts.id and d.removed_at is null) then
      raise exception 'COUPON_NOT_WITH_DISCOUNT' using errcode = 'P0001';
    end if;
    ts := app_private.recalculate_session_total(ts.id);
    v_value := app_private.repeat_discount(g, ts.subtotal);
    if v_value <= 0 then
      raise exception 'REPEAT_MIN_BILL' using errcode = 'P0001';
    end if;
    insert into public.discounts (restaurant_id, session_id, type, value, reason)
    values (ts.restaurant_id, ts.id, 'flat', v_value, 'Repeat guest ' || g.offer_pct || '% off')
    returning id into v_id;
    update public.table_sessions x
       set repeat_guest_id = g.id, repeat_kind = 'offer', repeat_discount_id = v_id, repeat_short = false
     where x.id = ts.id;
    perform app_private.recalculate_session_total(ts.id);
  elsif v_kind in ('free', 'gift') then
    if not exists (select 1 from public.repeat_rewards r
                    where r.id = p_reward_id and r.restaurant_id = v_table.restaurant_id
                      and r.is_active and r.deleted_at is null) then
      raise exception 'NOT_FOUND' using errcode = 'P0001';
    end if;
    update public.table_sessions x
       set repeat_guest_id = g.id, repeat_kind = v_kind, repeat_reward_id = p_reward_id, repeat_given_at = null
     where x.id = ts.id;
  else
    raise exception 'REPEAT_NOT_READY' using errcode = 'P0001';
  end if;
  perform app_private.repeat_ping(v_table.restaurant_id);
  return app_private.repeat_bill_view(v_table, v_uid);
end;
$$;

-- Join from a bill this phone just paid. A new number counts at once (staff took the money);
-- a known number on a new phone must first be confirmed by staff.
create or replace function public.customer_repeat_join_bill(
  p_qr_token text, p_name text, p_phone text, p_birth_day integer, p_birth_month integer,
  p_wants_offers boolean, p_adult boolean, p_notice_version text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_table public.tables := app_private.repeat_order_table(p_qr_token);
  ts      public.table_sessions;
  v_known boolean;
  v_guest uuid;
  v_visit uuid;
begin
  if not app_private.repeat_ready(v_table.restaurant_id) then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  perform app_private.repeat_check_person(p_name, p_phone, p_birth_day, p_birth_month, p_adult);
  select x.* into ts from public.table_sessions x
   where x.restaurant_id = v_table.restaurant_id and x.device_user_id = v_uid
     and x.status = 'paid' and x.paid_at > now() - interval '3 hours'
   order by x.paid_at desc limit 1;
  if not found or ts.grand_total <= 0 then
    raise exception 'NOT_PAID_YET' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.repeat_visits v where v.session_id = ts.id and v.status = 'confirmed')
     or exists (select 1 from public.repeat_devices d
                 where d.restaurant_id = v_table.restaurant_id and d.device_user_id = v_uid and d.verified) then
    return app_private.repeat_bill_view(v_table, v_uid);
  end if;
  -- two numbers per paid bill are enough for a typo; more would be guessing who comes here
  if (select count(*) from public.repeat_visits v where v.session_id = ts.id) >= 2 then
    raise exception 'REPEAT_TOO_MANY' using errcode = 'P0001';
  end if;
  perform app_private.repeat_check_phone(v_table.restaurant_id, v_uid);
  v_known := exists (select 1 from public.repeat_guests g
                      where g.restaurant_id = v_table.restaurant_id and g.phone = p_phone and g.visits > 0);
  v_guest := app_private.repeat_guest_for(v_table.restaurant_id, p_name, p_phone, p_birth_day, p_birth_month,
                                          p_wants_offers, p_notice_version);
  insert into public.repeat_devices (restaurant_id, device_user_id, guest_id, verified)
  values (v_table.restaurant_id, v_uid, v_guest, false)
  on conflict (restaurant_id, device_user_id) do update set guest_id = excluded.guest_id, verified = false;
  if v_known then
    perform app_private.repeat_new_waiting(v_table, v_uid, v_guest, 'bill', ts.id);
  else
    insert into public.repeat_visits (restaurant_id, guest_id, device_user_id, table_id, session_id, source, visit_day)
    values (v_table.restaurant_id, v_guest, v_uid, ts.table_id, ts.id, 'bill', app_private.repeat_day())
    returning id into v_visit;
    perform app_private.repeat_count(v_visit, ts.grand_total, 'new', 0, null);
  end if;
  return app_private.repeat_bill_view(v_table, v_uid);
end;
$$;

-- Bill paid → the visit counts by itself. Payment undone / bill reopened → it is taken back.
-- Anything going wrong here must never stop a payment.
create or replace function app_private.repeat_on_bill()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_guest uuid;
  v_visit uuid;
  v_kind  text;
  v_disc  numeric(10,2) := 0;
begin
  begin
    if new.status = 'paid' then
      if not app_private.repeat_ready(new.restaurant_id) or new.device_user_id is null or new.grand_total <= 0 then
        return null;
      end if;
      select d.guest_id into v_guest from public.repeat_devices d
        join public.repeat_guests g on g.id = d.guest_id and g.forgotten_at is null
       where d.restaurant_id = new.restaurant_id and d.device_user_id = new.device_user_id and d.verified;
      if v_guest is null or app_private.repeat_visited_today(v_guest) then
        return null;
      end if;
      v_kind := case when new.repeat_guest_id = v_guest then new.repeat_kind end;
      if v_kind = 'offer' then
        select d.value into v_disc from public.discounts d
         where d.id = new.repeat_discount_id and d.removed_at is null;
        if coalesce(v_disc, 0) <= 0 then
          v_kind := null;
          v_disc := 0;
        end if;
      end if;
      update public.repeat_visits v set status = 'expired'
       where v.restaurant_id = new.restaurant_id and v.device_user_id = new.device_user_id and v.status = 'waiting';
      insert into public.repeat_visits (restaurant_id, guest_id, device_user_id, table_id, session_id, source, visit_day)
      values (new.restaurant_id, v_guest, new.device_user_id, new.table_id, new.id, 'bill', app_private.repeat_day())
      returning id into v_visit;
      perform app_private.repeat_count(v_visit, new.grand_total, coalesce(v_kind, 'stamp'), v_disc, new.repeat_reward_id);
    else
      select v.id into v_visit from public.repeat_visits v where v.session_id = new.id and v.status = 'confirmed';
      if v_visit is not null then
        perform app_private.repeat_uncount(v_visit);
      end if;
    end if;
  exception when others then
    raise warning 'repeat guests: visit not counted for bill % (%)', new.id, sqlerrm;
  end;
  return null;
end;
$$;
drop trigger if exists repeat_on_bill on public.table_sessions;
create trigger repeat_on_bill after update of status on public.table_sessions
  for each row when (old.status is distinct from new.status and (new.status = 'paid' or old.status = 'paid'))
  execute function app_private.repeat_on_bill();

-- The menu page of a restaurant without ordering sends the guest to the offer page.
do $$
begin
  if to_regprocedure('app_private.customer_get_table_pre34(text)') is null then
    alter function public.customer_get_table(text) rename to customer_get_table_pre34;
    alter function public.customer_get_table_pre34(text) set schema app_private;
  end if;
end $$;
revoke execute on function app_private.customer_get_table_pre34(text) from public, anon, authenticated;
create or replace function public.customer_get_table(p_qr_token text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_json  jsonb := app_private.customer_get_table_pre34(p_qr_token);
  v_token text;
begin
  if coalesce((v_json #>> '{restaurant,features,ordering}')::boolean, true) then
    return v_json;
  end if;
  select t.repeat_token into v_token from public.tables t where t.qr_token = p_qr_token;
  return v_json || jsonb_build_object('ordering_status', 'paused', 'menu', '[]'::jsonb, 'repeat_token', v_token);
end;
$$;

-- ---------------------------------------------------------------------
-- 6. Staff: today
-- ---------------------------------------------------------------------
create or replace function public.owner_repeat_today()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('any');
  s      public.repeat_settings;
begin
  perform app_private.repeat_expire(v_rest);
  s := app_private.repeat_settings_of(v_rest);
  return jsonb_build_object(
    'server_time', now(),
    'confirmed_today', (select count(*) from public.repeat_visits v
                         where v.restaurant_id = v_rest and v.status = 'confirmed' and v.visit_day = app_private.repeat_day()),
    'waiting', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', v.id, 'code', v.code, 'table_number', t.number, 'name', g.name,
               'visit_no', g.visits + 1, 'created_at', v.created_at, 'expires_at', v.expires_at,
               'new_phone', g.visits > 0 and not coalesce(d.verified and d.guest_id = g.id, false),
               'visited_today', app_private.repeat_visited_today(g.id),
               'kind', case when v.session_id is not null then 'stamp' else app_private.repeat_kind_for(g, s) end,
               'bill_amount', ts.grand_total,
               'offer_pct', g.offer_pct, 'offer_min_bill', g.offer_min_bill, 'offer_max', g.offer_max,
               'reward', coalesce((select w.name from public.repeat_rewards w where w.id = v.reward_id),
                                  app_private.repeat_rewards_json(v_rest) #>> '{0,name}'))
             order by v.created_at)
        from public.repeat_visits v
        join public.repeat_guests g on g.id = v.guest_id
        left join public.tables t on t.id = v.table_id
        left join public.repeat_devices d on d.restaurant_id = v.restaurant_id and d.device_user_id = v.device_user_id
        left join public.table_sessions ts on ts.id = v.session_id
       where v.restaurant_id = v_rest and v.status = 'waiting'), '[]'::jsonb),
    'recent', coalesce((
      select jsonb_agg(x.j) from (
        select jsonb_build_object('id', v.id, 'name', g.name, 'table_number', t.number, 'bill_amount', v.bill_amount,
                                  'discount', v.discount, 'kind', v.kind, 'reward', v.reward_name,
                                  'confirmed_at', v.confirmed_at) as j
          from public.repeat_visits v join public.repeat_guests g on g.id = v.guest_id
          left join public.tables t on t.id = v.table_id
         where v.restaurant_id = v_rest and v.status = 'confirmed' and v.source = 'scan'
           and v.confirmed_at > now() - interval '5 minutes'
         order by v.confirmed_at desc limit 5) x), '[]'::jsonb),
    'to_give', coalesce((
      select jsonb_agg(jsonb_build_object('session_id', ts.id, 'table_number', t.number, 'name', g.name,
                                          'reward', w.name, 'kind', ts.repeat_kind) order by ts.opened_at)
        from public.table_sessions ts
        join public.tables t on t.id = ts.table_id
        join public.repeat_guests g on g.id = ts.repeat_guest_id
        join public.repeat_rewards w on w.id = ts.repeat_reward_id
       where ts.restaurant_id = v_rest and ts.repeat_kind in ('free', 'gift') and ts.repeat_given_at is null
         and (ts.status in ('open', 'bill_requested', 'at_counter')
              or (ts.status = 'paid' and ts.paid_at > now() - interval '30 minutes'))), '[]'::jsonb));
end;
$$;

create or replace function public.owner_repeat_confirm(p_visit_id uuid, p_bill_amount numeric default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('any');
  v      public.repeat_visits;
  v_bill numeric(10,2) := round(p_bill_amount, 2);
begin
  select * into v from public.repeat_visits x where x.id = p_visit_id and x.restaurant_id = v_rest for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v.status <> 'waiting' or v.expires_at <= now() then
    raise exception 'REPEAT_EXPIRED' using errcode = 'P0001';
  end if;
  if v.session_id is not null then
    -- joined from a paid Tap Thali bill: the amount comes from that bill
    select ts.grand_total into v_bill from public.table_sessions ts where ts.id = v.session_id and ts.status = 'paid';
  end if;
  if v_bill is null or v_bill <= 0 or v_bill > 100000 then
    raise exception 'BILL_NEEDED' using errcode = 'P0001';
  end if;
  v := app_private.repeat_count(v.id, v_bill, case when v.session_id is not null then 'stamp' end, 0, v.reward_id);
  perform app_private.audit(v_rest, 'repeat_visit_confirmed', 'repeat_visits', v.id::text, null,
    jsonb_build_object('bill', v.bill_amount, 'discount', v.discount, 'kind', v.kind));
  return jsonb_build_object('id', v.id, 'kind', v.kind, 'bill_amount', v.bill_amount, 'discount', v.discount,
                            'to_pay', v.bill_amount - v.discount, 'reward', v.reward_name);
end;
$$;

create or replace function public.owner_repeat_reject(p_visit_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('any');
begin
  update public.repeat_visits v set status = 'rejected', confirmed_by = (select auth.uid())
   where v.id = p_visit_id and v.restaurant_id = v_rest and v.status = 'waiting';
  if not found then
    raise exception 'REPEAT_EXPIRED' using errcode = 'P0001';
  end if;
  perform app_private.audit(v_rest, 'repeat_visit_rejected', 'repeat_visits', p_visit_id::text, null, null);
  perform app_private.repeat_ping(v_rest);
  return jsonb_build_object('ok', true);
end;
$$;

-- Typed the wrong amount? 5 minutes to take it back (it stays in the record as undone).
create or replace function public.owner_repeat_undo(p_visit_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('any');
  v      public.repeat_visits;
begin
  select * into v from public.repeat_visits x where x.id = p_visit_id and x.restaurant_id = v_rest for update;
  if not found or v.status <> 'confirmed' or v.source <> 'scan' then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if v.confirmed_at < now() - interval '5 minutes' then
    raise exception 'UNDO_WINDOW_OVER' using errcode = 'P0001';
  end if;
  perform app_private.repeat_uncount(v.id);
  -- the guest is still at the table: the same code waits again
  insert into public.repeat_visits (restaurant_id, guest_id, device_user_id, table_id, source, code, reward_id, visit_day)
  select v.restaurant_id, v.guest_id, v.device_user_id, v.table_id, 'scan',
         app_private.repeat_new_code(v.restaurant_id, (select t.number from public.tables t where t.id = v.table_id)),
         v.reward_id, app_private.repeat_day()
   where v.guest_id is not null and v.device_user_id is not null
  on conflict do nothing;
  perform app_private.audit(v_rest, 'repeat_visit_undone', 'repeat_visits', v.id::text,
    jsonb_build_object('bill', v.bill_amount, 'discount', v.discount), null);
  perform app_private.repeat_ping(v_rest);
  return jsonb_build_object('ok', true);
end;
$$;

create or replace function public.owner_repeat_given(p_session_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('any');
begin
  update public.table_sessions ts set repeat_given_at = now()
   where ts.id = p_session_id and ts.restaurant_id = v_rest
     and ts.repeat_kind in ('free', 'gift') and ts.repeat_given_at is null;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.repeat_ping(v_rest);
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Owner: messages to send (WhatsApp opens on the owner's phone, one tap each)
-- ---------------------------------------------------------------------
create or replace function app_private.repeat_due(p_restaurant_id uuid)
returns table (guest_id uuid, kind text, festival_id uuid, festival_name text, on_date date)
language sql stable security definer set search_path = ''
as $$
  with s as (select * from public.repeat_settings x where x.restaurant_id = p_restaurant_id),
  day as (select app_private.repeat_day() as d),
  g as (
    select x.* from public.repeat_guests x
     where x.restaurant_id = p_restaurant_id and x.wants_offers and x.forgotten_at is null
       and x.phone is not null and x.visits > 0
       and (select count(*) from public.repeat_messages m
             where m.guest_id = x.id and m.sent_at > now() - interval '30 days') < 2
       and not exists (select 1 from public.repeat_messages m
                        where m.guest_id = x.id and m.sent_at > now() - interval '3 days')
       and not app_private.repeat_visited_today(x.id)
  ),
  due as (
    select g.id, 'birthday'::text as kind, null::uuid as fid, null::text as fname,
           (day.d + i)::date as on_date, 1 as rank
      from g cross join day cross join generate_series(0, 3) i
     where app_private.repeat_has_rewards(p_restaurant_id)
       and ((extract(month from day.d + i) = g.birth_month and extract(day from day.d + i) = g.birth_day)
            or (g.birth_month = 2 and g.birth_day = 29 and extract(month from day.d + i) = 2
                and extract(day from day.d + i) = 28 and extract(month from day.d + i + 1) = 3))
       and not exists (select 1 from public.repeat_messages m
                        where m.guest_id = g.id and m.kind = 'birthday' and m.sent_at > now() - interval '300 days')
    union all
    select g.id, 'festival', f.id, f.name, f.on_date, 2
      from g cross join day join public.repeat_festivals f
        on f.restaurant_id = p_restaurant_id and f.is_active and f.deleted_at is null
           and f.on_date between day.d and day.d + 2
      cross join s
     where s.offer_on
       and not exists (select 1 from public.repeat_messages m where m.guest_id = g.id and m.festival_id = f.id)
    union all
    select g.id, 'almost', null, null, null, 3
      from g cross join s
     where s.stamps_on and app_private.repeat_has_rewards(p_restaurant_id) and g.stamps = s.visits_needed - 1
       and g.last_visit_at < now() - interval '3 days'
       and not exists (select 1 from public.repeat_messages m
                        where m.guest_id = g.id and m.kind = 'almost' and m.sent_at > g.last_visit_at)
    union all
    select g.id, 'missed', null, null, null, 4
      from g cross join s
     where s.offer_on and g.last_visit_at < now() - interval '30 days'
       and not exists (select 1 from public.repeat_messages m
                        where m.guest_id = g.id and m.kind = 'missed' and m.sent_at > now() - interval '60 days')
  )
  select distinct on (due.id) due.id, due.kind, due.fid, due.fname, due.on_date from due order by due.id, due.rank;
$$;

create or replace function app_private.repeat_sent_today(p_restaurant_id uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select count(*)::integer from public.repeat_messages m
   where m.restaurant_id = p_restaurant_id and app_private.repeat_day(m.sent_at) = app_private.repeat_day();
$$;

create or replace function public.owner_repeat_messages()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('owner');
  v_name text;
  s      public.repeat_settings;
begin
  select r.name into v_name from public.restaurants r where r.id = v_rest;
  select * into s from public.repeat_settings x where x.restaurant_id = v_rest;
  return jsonb_build_object(
    'sent_today', app_private.repeat_sent_today(v_rest), 'daily_limit', 40,
    'due', coalesce((
      select jsonb_agg(jsonb_build_object(
               'guest_id', g.id, 'kind', d.kind, 'festival_id', d.festival_id, 'festival_name', d.festival_name,
               'on_date', d.on_date, 'name', g.name, 'phone', g.phone,
               'days_away', (app_private.repeat_day() - app_private.repeat_day(g.last_visit_at)),
               'text', 'Hi ' || split_part(g.name, ' ', 1) || ', ' || case d.kind
                 when 'birthday' then 'happy birthday from ' || v_name || '! Pick a free item from us when you visit before '
                                      || to_char(d.on_date + 3, 'FMDD FMMonth') || '. Just scan the QR on your table.'
                 when 'festival' then 'happy ' || d.festival_name || ' from ' || v_name || '! Get ' || s.offer_pct
                                      || '% off till ' || to_char(d.on_date, 'FMDD FMMonth')
                                      || ' (bills above ₹' || s.offer_min_bill || ', up to ₹' || s.offer_max || ').'
                 when 'almost' then 'just 1 stamp left on your ' || v_name || ' card! After your next visit you get a free item.'
                 else 'we miss you at ' || v_name || '! Come in the next 7 days and get ' || s.offer_pct
                      || '% off (bills above ₹' || s.offer_min_bill || ', up to ₹' || s.offer_max || ').' end
                 || ' Reply STOP to stop offers.')
             order by array_position(array['birthday', 'festival', 'almost', 'missed'], d.kind), g.name)
        from (select * from app_private.repeat_due(v_rest) limit 60) d
        join public.repeat_guests g on g.id = d.guest_id), '[]'::jsonb));
end;
$$;

-- Pressed Send: write it down, and give what the message promises.
create or replace function public.owner_repeat_message_sent(p_guest_id uuid, p_kind text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('owner');
  s      public.repeat_settings;
  d      record;
  v_day  date := app_private.repeat_day();
begin
  perform 1 from public.repeat_guests g where g.id = p_guest_id and g.restaurant_id = v_rest for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  select * into d from app_private.repeat_due(v_rest) x where x.guest_id = p_guest_id and x.kind = p_kind;
  if not found then
    return jsonb_build_object('ok', true, 'already', true);   -- second tap
  end if;
  if app_private.repeat_sent_today(v_rest) >= 40 then
    raise exception 'REPEAT_DAILY_LIMIT' using errcode = 'P0001';
  end if;
  s := app_private.repeat_settings_of(v_rest);
  insert into public.repeat_messages (restaurant_id, guest_id, kind, festival_id, sent_by)
  values (v_rest, p_guest_id, p_kind, d.festival_id, (select auth.uid()));
  if p_kind = 'birthday' then
    update public.repeat_guests g set gift_until = d.on_date + 3 where g.id = p_guest_id;
  elsif p_kind in ('festival', 'missed') then
    update public.repeat_guests g
       set offer_from = v_day, offer_pct = s.offer_pct, offer_min_bill = s.offer_min_bill, offer_max = s.offer_max,
           offer_until = greatest(case when p_kind = 'festival' then d.on_date else v_day + 7 end,
                                  case when g.offer_pct = s.offer_pct then g.offer_until end)
     where g.id = p_guest_id;
  end if;
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Owner: settings, rewards, festivals, tables, guests
-- ---------------------------------------------------------------------
create or replace function public.owner_repeat_setup()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('any', false);
  s      public.repeat_settings := app_private.repeat_settings_of(v_rest);
begin
  return jsonb_build_object(
    'settings', to_jsonb(s) - 'policy_accepted_by' - 'restaurant_id',
    'fee', (select jsonb_build_object('plan', p.id, 'name', p.name,
                     'amount', case when r.billing_cycle = 'yearly' then p.price_year else p.price_month end,
                     'cycle', r.billing_cycle)
              from public.restaurants r join public.plans p on p.id = r.plan_id where r.id = v_rest),
    'rewards', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'name', w.name, 'price', w.price,
                                                             'is_active', w.is_active) order by w.created_at, w.id)
                           from public.repeat_rewards w where w.restaurant_id = v_rest and w.deleted_at is null), '[]'::jsonb),
    'festivals', coalesce((select jsonb_agg(jsonb_build_object('id', f.id, 'name', f.name, 'on_date', f.on_date,
                                                               'is_active', f.is_active) order by f.on_date)
                             from public.repeat_festivals f
                            where f.restaurant_id = v_rest and f.deleted_at is null
                              and f.on_date >= app_private.repeat_day()), '[]'::jsonb));
end;
$$;

create or replace function public.owner_repeat_accept_policy(p_version text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('owner', false);
begin
  if p_version is null or char_length(p_version) not between 1 and 20 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  perform app_private.repeat_settings_of(v_rest);
  update public.repeat_settings s
     set policy_version = p_version, policy_accepted_at = now(), policy_accepted_by = (select auth.uid())
   where s.restaurant_id = v_rest and (s.policy_accepted_at is null or s.policy_version is distinct from p_version);
  if found then
    perform app_private.audit(v_rest, 'repeat_policy_accepted', 'repeat_settings', v_rest::text, null,
                              jsonb_build_object('version', p_version));
  end if;
  return public.owner_repeat_setup();
end;
$$;

create or replace function public.owner_repeat_save(p jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest   uuid := app_private.repeat_staff('owner');
  v_before public.repeat_settings := app_private.repeat_settings_of(v_rest);
begin
  if p is null or jsonb_typeof(p) <> 'object' or pg_column_size(p) > 4000 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  begin
    update public.repeat_settings s
       set offer_on       = coalesce((p ->> 'offer_on')::boolean, s.offer_on),
           offer_pct      = coalesce((p ->> 'offer_pct')::integer, s.offer_pct),
           offer_min_bill = coalesce((p ->> 'offer_min_bill')::integer, s.offer_min_bill),
           offer_max      = coalesce((p ->> 'offer_max')::integer, s.offer_max),
           offer_days     = coalesce((p ->> 'offer_days')::integer, s.offer_days),
           one_claim      = coalesce((p ->> 'one_claim')::boolean, s.one_claim),
           stamps_on      = coalesce((p ->> 'stamps_on')::boolean, s.stamps_on),
           visits_needed  = coalesce((p ->> 'visits_needed')::integer, s.visits_needed),
           gift_stamp     = coalesce((p ->> 'gift_stamp')::boolean, s.gift_stamp),
           double_on      = coalesce((p ->> 'double_on')::boolean, s.double_on),
           double_days    = coalesce((select array_agg(distinct x::integer) from jsonb_array_elements_text(p -> 'double_days') x),
                                     s.double_days),
           double_from    = coalesce((p ->> 'double_from')::time, s.double_from),
           double_to      = coalesce((p ->> 'double_to')::time, s.double_to),
           card_style     = coalesce(p ->> 'card_style', s.card_style),
           card_tone      = coalesce(p ->> 'card_tone', s.card_tone),
           updated_at     = now()
     where s.restaurant_id = v_rest;
  exception when check_violation or invalid_text_representation or numeric_value_out_of_range
              or invalid_datetime_format or datetime_field_overflow or invalid_parameter_value
              or not_null_violation then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end;
  perform app_private.audit(v_rest, 'repeat_settings_saved', 'repeat_settings', v_rest::text, to_jsonb(v_before),
                            (select to_jsonb(s) from public.repeat_settings s where s.restaurant_id = v_rest));
  return public.owner_repeat_setup();
end;
$$;

create or replace function public.owner_repeat_reward(
  p_id uuid, p_name text, p_price integer, p_active boolean, p_delete boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('owner');
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if p_id is null then
    if char_length(v_name) not between 2 and 40 or p_price is null or p_price not between 0 and 100000 then
      raise exception 'INPUT_INVALID' using errcode = 'P0001';
    end if;
    if (select count(*) from public.repeat_rewards w where w.restaurant_id = v_rest and w.deleted_at is null) >= 12 then
      raise exception 'INPUT_INVALID' using errcode = 'P0001';
    end if;
    insert into public.repeat_rewards (restaurant_id, name, price) values (v_rest, v_name, p_price);
  else
    update public.repeat_rewards w
       set is_active = coalesce(p_active, w.is_active),
           deleted_at = case when p_delete then now() end
     where w.id = p_id and w.restaurant_id = v_rest and w.deleted_at is null;
    if not found then
      raise exception 'NOT_FOUND' using errcode = 'P0001';
    end if;
  end if;
  perform app_private.audit(v_rest, 'repeat_reward_saved', 'repeat_rewards', p_id::text, null,
                            jsonb_build_object('name', v_name, 'price', p_price, 'active', p_active, 'deleted', p_delete));
  return public.owner_repeat_setup();
end;
$$;

create or replace function public.owner_repeat_festival(
  p_id uuid, p_name text, p_on_date date, p_active boolean, p_delete boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('owner');
  v_name text := regexp_replace(btrim(coalesce(p_name, '')), '\s+', ' ', 'g');
begin
  if p_id is null then
    if char_length(v_name) not between 2 and 40 or p_on_date is null
       or p_on_date not between app_private.repeat_day() and app_private.repeat_day() + 400
       or (select count(*) from public.repeat_festivals f where f.restaurant_id = v_rest and f.deleted_at is null
              and f.on_date >= app_private.repeat_day()) >= 30 then
      raise exception 'INPUT_INVALID' using errcode = 'P0001';
    end if;
    insert into public.repeat_festivals (restaurant_id, name, on_date) values (v_rest, v_name, p_on_date);
  else
    update public.repeat_festivals f
       set is_active = coalesce(p_active, f.is_active), deleted_at = case when p_delete then now() end
     where f.id = p_id and f.restaurant_id = v_rest and f.deleted_at is null;
    if not found then
      raise exception 'NOT_FOUND' using errcode = 'P0001';
    end if;
  end if;
  return public.owner_repeat_setup();
end;
$$;

-- One table's offer QR: switch it on / off, or make a new link (an old printed card stops working).
create or replace function public.owner_repeat_table(p_table_id uuid, p_off boolean default null, p_new_link boolean default false)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('owner');
  t      public.tables;
begin
  update public.tables x
     set repeat_off = coalesce(p_off, x.repeat_off),
         repeat_token = case when p_new_link then app_private.new_repeat_token() else x.repeat_token end
   where x.id = p_table_id and x.restaurant_id = v_rest
  returning * into t;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.audit(v_rest, 'repeat_table_changed', 'tables', t.id::text, null,
                            jsonb_build_object('repeat_off', t.repeat_off, 'new_link', p_new_link));
  return jsonb_build_object('id', t.id, 'repeat_off', t.repeat_off, 'repeat_token', t.repeat_token);
end;
$$;

-- The guest list. Only the owner; numbers are hidden except the last 3 digits.
create or replace function public.owner_repeat_guests(p_search text default null, p_offset integer default 0)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_rest  uuid := app_private.repeat_staff('owner');
  v_q     text := nullif(btrim(left(coalesce(p_search, ''), 40)), '');
  v_like  text;
  v_digit text;
begin
  v_like := '%' || replace(replace(replace(lower(v_q), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  v_digit := nullif(regexp_replace(coalesce(v_q, ''), '[^0-9]', '', 'g'), '');
  return (
    with f as (
      select g.* from public.repeat_guests g
       where g.restaurant_id = v_rest and g.visits > 0 and g.forgotten_at is null
         and (v_q is null or lower(g.name) like v_like or (v_digit is not null and g.phone like '%' || v_digit || '%'))
    )
    select jsonb_build_object(
      'total', (select count(*) from f),
      'visits_needed', (select s.visits_needed from public.repeat_settings s where s.restaurant_id = v_rest),
      'guests', coalesce((
        select jsonb_agg(jsonb_build_object('id', x.id, 'name', x.name, 'phone_end', right(x.phone, 3),
                 'birth_day', x.birth_day, 'birth_month', x.birth_month, 'visits', x.visits, 'stamps', x.stamps,
                 'last_visit_at', x.last_visit_at, 'spent', x.spent, 'wants_offers', x.wants_offers)
                 order by x.last_visit_at desc nulls last)
          from (select * from f order by f.last_visit_at desc nulls last
                 offset greatest(0, coalesce(p_offset, 0)) limit 50) x), '[]'::jsonb)));
end;
$$;

-- Owner acts for a guest: 'stop' (guest replied STOP) or 'forget' (guest asked to be deleted).
create or replace function public.owner_repeat_guest(p_guest_id uuid, p_action text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('owner');
begin
  if p_action is null or p_action not in ('stop', 'forget') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  perform 1 from public.repeat_guests g
    where g.id = p_guest_id and g.restaurant_id = v_rest and g.forgotten_at is null for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  if p_action = 'forget' then
    perform app_private.repeat_forget(p_guest_id);
  else
    update public.repeat_guests g set wants_offers = false, offers_changed_at = now() where g.id = p_guest_id;
  end if;
  perform app_private.audit(v_rest, case p_action when 'forget' then 'repeat_guest_removed' else 'repeat_offers_stopped' end,
                            'repeat_guests', p_guest_id::text, null, jsonb_build_object('by', 'owner'));
  return jsonb_build_object('ok', true);
end;
$$;

-- Full list for the owner's own records. Every download is written in the audit log.
create or replace function public.owner_repeat_export()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid := app_private.repeat_staff('owner');
  v_rows jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_object('name', g.name, 'phone', g.phone, 'birth_day', g.birth_day,
           'birth_month', g.birth_month, 'visits', g.visits, 'spent', g.spent, 'last_visit_at', g.last_visit_at,
           'wants_offers', g.wants_offers) order by g.last_visit_at desc nulls last), '[]'::jsonb)
    into v_rows from public.repeat_guests g
   where g.restaurant_id = v_rest and g.visits > 0 and g.forgotten_at is null;
  perform app_private.audit(v_rest, 'repeat_guests_downloaded', 'repeat_guests', null, null,
                            jsonb_build_object('count', jsonb_array_length(v_rows)));
  return v_rows;
end;
$$;

-- ---------------------------------------------------------------------
-- 9. The report (owner and admin see the same numbers)
-- ---------------------------------------------------------------------
create or replace function app_private.repeat_report(p_restaurant_id uuid, p_month date)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with m as (
    select date_trunc('month', coalesce(p_month, app_private.repeat_day()))::date as first_day
  ),
  v as (
    -- paid = after the discount (a Tap Thali bill total already is)
    select x.*, x.bill_amount - case when x.source = 'scan' then x.discount else 0 end as paid
      from public.repeat_visits x, m
     where x.restaurant_id = p_restaurant_id
       and app_private.repeat_day(x.created_at) >= m.first_day
       and app_private.repeat_day(x.created_at) < (m.first_day + interval '1 month')::date
  ),
  ok as (select * from v where status = 'confirmed'),
  back as (select * from ok where visit_no > 1),
  sent as (
    select x.kind, count(*) as n from public.repeat_messages x, m
     where x.restaurant_id = p_restaurant_id
       and app_private.repeat_day(x.sent_at) >= m.first_day
       and app_private.repeat_day(x.sent_at) < (m.first_day + interval '1 month')::date
     group by x.kind
  ),
  came as (
    select x.kind, count(*) as n, sum(b.paid) as sales
      from back b join public.repeat_messages x on x.id = b.message_id group by x.kind
  )
  select jsonb_build_object(
    'month', (select first_day from m),
    'back_guests', (select count(distinct guest_id) from back),
    'back_visits', (select count(*) from back),
    'back_sales', (select coalesce(sum(paid), 0) from back),
    'new_guests', (select count(*) from ok where visit_no = 1),
    'discount', (select coalesce(sum(discount), 0) from ok),
    'free_items', (select count(*) from ok where kind in ('free', 'gift')),
    -- scanned, but never confirmed that day (a second scan of the same guest is not counted twice)
    'not_confirmed', (select count(distinct (coalesce(v.guest_id, v.id), v.visit_day)) from v
                       where (v.status in ('rejected', 'expired') or (v.status = 'waiting' and v.expires_at <= now()))
                         and not exists (select 1 from public.repeat_visits c
                                          where c.guest_id = v.guest_id and c.visit_day = v.visit_day
                                            and c.status = 'confirmed')),
    'messages', (select jsonb_agg(jsonb_build_object('kind', k, 'sent', coalesce(sent.n, 0),
                          'back', coalesce(came.n, 0), 'sales', coalesce(came.sales, 0)) order by o)
                   from unnest(array['missed', 'birthday', 'almost', 'festival']) with ordinality as t(k, o)
                   left join sent on sent.kind = t.k left join came on came.kind = t.k));
$$;

create or replace function public.owner_repeat_report(p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  return app_private.repeat_report(app_private.repeat_staff('owner'), p_month);
end;
$$;

-- Admin: totals and the visit record. First name + last 3 digits, nothing else about the guest.
create or replace function public.admin_repeat_report(p_restaurant_id uuid, p_month date default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_first date := date_trunc('month', coalesce(p_month, app_private.repeat_day()))::date;
begin
  if not app_private.is_platform_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.restaurants r where r.id = p_restaurant_id) then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  return app_private.repeat_report(p_restaurant_id, p_month) || jsonb_build_object(
    'policy_accepted_at', (select s.policy_accepted_at from public.repeat_settings s where s.restaurant_id = p_restaurant_id),
    'policy_version', (select s.policy_version from public.repeat_settings s where s.restaurant_id = p_restaurant_id),
    'visits', coalesce((
      select jsonb_agg(x.j order by x.at desc) from (
        select v.created_at as at, jsonb_build_object(
                 'at', coalesce(v.confirmed_at, v.created_at),
                 'guest', split_part(coalesce(g.name, 'Guest'), ' ', 1), 'phone_end', right(g.phone, 3),
                 'table_number', t.number, 'kind', v.kind, 'visit_no', v.visit_no, 'reward', v.reward_name,
                 'message', msg.kind, 'bill_amount', v.bill_amount, 'discount', v.discount, 'source', v.source,
                 'status', case when v.status = 'waiting' and v.expires_at <= now() then 'expired' else v.status end) as j
          from public.repeat_visits v
          left join public.repeat_guests g on g.id = v.guest_id
          left join public.tables t on t.id = v.table_id
          left join public.repeat_messages msg on msg.id = v.message_id
         where v.restaurant_id = p_restaurant_id
           and app_private.repeat_day(v.created_at) >= v_first
           and app_private.repeat_day(v.created_at) < (v_first + interval '1 month')::date
         order by v.created_at desc limit 200) x), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Cleaning up, realtime, permissions
-- ---------------------------------------------------------------------
-- Runs once a day with the owner's heartbeat (see 0011).
create or replace function app_private.prune_processed_actions()
returns integer language plpgsql security definer set search_path = ''
as $$
declare
  v_count integer;
  v_guest uuid;
begin
  with d as (delete from public.processed_actions where created_at < now() - interval '30 days' returning 1)
  select count(*)::integer into v_count from d;
  -- Repeat guests: keep personal details only as long as they are needed.
  delete from public.repeat_attempts a where a.created_at < now() - interval '2 days';
  update public.repeat_visits v set status = 'expired' where v.status = 'waiting' and v.expires_at < now();
  delete from public.repeat_guests g                      -- filled the form but never came to the counter
   where g.visits = 0 and g.forgotten_at is null and g.created_at < now() - interval '7 days'
     and not exists (select 1 from public.repeat_visits v where v.guest_id = g.id and v.status = 'confirmed');
  for v_guest in select g.id from public.repeat_guests g  -- not seen for 2 years
                  where g.forgotten_at is null and g.last_visit_at < now() - interval '2 years' limit 200
  loop
    perform app_private.repeat_forget(v_guest);
  end loop;
  return v_count;
end;
$$;

create or replace function app_private.can_listen(p_topic text)
returns boolean language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null or p_topic is null then
    return false;
  end if;
  if p_topic ~ '^restaurant:[0-9a-f-]{36}$' then
    return app_private.is_staff_of(substr(p_topic, 12)::uuid);
  elsif p_topic ~ '^status:[0-9a-f-]{36}$' then
    return app_private.is_staff_of(substr(p_topic, 8)::uuid);
  elsif p_topic ~ '^repeat:[0-9a-f-]{36}$' then
    return app_private.is_staff_of(substr(p_topic, 8)::uuid);
  elsif p_topic ~ '^session:[0-9a-f-]{36}$' then
    return exists (select 1 from public.session_devices sd
                    where sd.session_id = substr(p_topic, 9)::uuid
                      and sd.device_user_id = (select auth.uid()))
        or exists (select 1 from public.table_sessions ts
                    where ts.id = substr(p_topic, 9)::uuid and app_private.is_staff_of(ts.restaurant_id));
  elsif p_topic ~ '^menu:[0-9a-f-]{36}$' then
    return true;   -- the ping is empty; the menu itself is public to anyone who scans the QR
  end if;
  return false;
end;
$$;

-- Nobody calls a private helper; the app calls only the list below.
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where (n.nspname = 'app_private' and (p.proname like 'repeat\_%' or p.proname in
              ('new_repeat_token', 'guard_ordering_off', 'order_needs_ordering', 'recalculate_session_total',
               'recalculate_session_total_pre34', 'prune_processed_actions', 'effective_features', 'apply_table_limit')))
        or (n.nspname = 'public' and p.proname ~ '^(customer|owner|admin)_repeat_')
        or (n.nspname = 'public' and p.proname in ('admin_set_feature', 'admin_save_plan', 'customer_get_table'))
  loop
    execute format('revoke execute on function %s from public, anon, authenticated', f.sig);
  end loop;
  for f in
    select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and (p.proname ~ '^(customer|owner|admin)_repeat_'
                                     or p.proname in ('admin_set_feature', 'admin_save_plan', 'customer_get_table'))
  loop
    execute format('grant execute on function %s to authenticated', f.sig);
  end loop;
end $$;
grant execute on function public.customer_get_table(text) to anon;
