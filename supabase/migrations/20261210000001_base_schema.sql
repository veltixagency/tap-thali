-- =====================================================================
-- 0001 BASE SCHEMA
-- Tables, constraints, indexes and generic triggers.
-- Security (RLS, grants) is in 0002. Business logic (RPCs) in 0003-0005.
-- Money is numeric(10,2) in rupees. Every business table has restaurant_id.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- Private schema: NOT exposed through the Supabase API. Helpers live here.
create schema if not exists app_private;
revoke all on schema app_private from public;

-- ---------------------------------------------------------------------
-- Generic helpers
-- ---------------------------------------------------------------------
create or replace function app_private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- 24-character URL-safe random token (144 bits of randomness).
create or replace function app_private.new_qr_token()
returns text
language sql
volatile
set search_path = ''
as $$
  select translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/=', '-_');
$$;

-- ---------------------------------------------------------------------
-- Restaurants and people
-- ---------------------------------------------------------------------
create table public.restaurants (
  id               uuid primary key default gen_random_uuid(),
  name             text not null check (char_length(name) between 2 and 80),
  slug             text not null unique check (slug ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$'),
  logo_url         text check (logo_url is null or char_length(logo_url) <= 500),
  brand_color      text not null default '#E8590C' check (brand_color ~ '^#[0-9A-Fa-f]{6}$'),
  upi_id           text check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$'),
  upi_payee_name   text check (upi_payee_name is null or char_length(upi_payee_name) between 2 and 60),
  tax_percent      numeric(5,2) not null default 0 check (tax_percent between 0 and 28),
  strict_mode      boolean not null default false,
  geo_lat          double precision check (geo_lat is null or geo_lat between -90 and 90),
  geo_lng          double precision check (geo_lng is null or geo_lng between -180 and 180),
  geo_radius_m     integer not null default 150 check (geo_radius_m between 20 and 5000),
  is_active        boolean not null default true,
  plan_expires_at  timestamptz,
  last_bill_no     integer not null default 0 check (last_bill_no >= 0),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table public.platform_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table public.staff (
  restaurant_id         uuid not null references public.restaurants (id) on delete cascade,
  user_id               uuid not null references auth.users (id) on delete cascade,
  role                  text not null check (role in ('owner', 'staff')),
  display_name          text check (display_name is null or char_length(display_name) <= 60),
  can_discount          boolean not null default false,
  can_mark_paid         boolean not null default false,
  must_change_password  boolean not null default true,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  primary key (restaurant_id, user_id)
);
-- A login belongs to exactly one restaurant (keeps owner screens simple and safe).
create unique index staff_one_restaurant_per_user on public.staff (user_id);

-- ---------------------------------------------------------------------
-- Tables (physical restaurant tables)
-- ---------------------------------------------------------------------
create table public.tables (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  number         integer not null check (number between 1 and 500),
  label          text check (label is null or char_length(label) <= 40),
  qr_token       text not null unique default app_private.new_qr_token()
                   check (char_length(qr_token) between 20 and 64),
  is_active      boolean not null default true,
  is_open        boolean not null default false, -- strict mode: staff opened this table
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (restaurant_id, number),
  unique (restaurant_id, id)
);

-- ---------------------------------------------------------------------
-- Menu
-- ---------------------------------------------------------------------
create table public.categories (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  name           text not null check (char_length(name) between 1 and 60),
  sort_order     integer not null default 0,
  is_active      boolean not null default true,
  deleted_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (restaurant_id, id)
);

create table public.menu_items (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  category_id    uuid not null,
  name           text not null check (char_length(name) between 1 and 80),
  description    text check (description is null or char_length(description) <= 300),
  price          numeric(10,2) not null check (price >= 0 and price <= 100000),
  cost_price     numeric(10,2) check (cost_price is null or (cost_price >= 0 and cost_price <= 100000)),
  image_url      text check (image_url is null or char_length(image_url) <= 500),
  is_veg         boolean not null default true,
  is_available   boolean not null default true,
  sort_order     integer not null default 0,
  deleted_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (restaurant_id, id),
  -- composite FK: an item can only point to a category of the SAME restaurant
  foreign key (restaurant_id, category_id) references public.categories (restaurant_id, id)
);

create table public.modifier_groups (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  item_id        uuid not null,
  name           text not null check (char_length(name) between 1 and 60),
  min_select     integer not null default 0 check (min_select between 0 and 10),
  max_select     integer not null default 1 check (max_select between 1 and 20),
  sort_order     integer not null default 0,
  deleted_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (min_select <= max_select),
  unique (restaurant_id, id),
  foreign key (restaurant_id, item_id) references public.menu_items (restaurant_id, id)
);

create table public.modifier_options (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  group_id       uuid not null,
  name           text not null check (char_length(name) between 1 and 60),
  price          numeric(10,2) not null default 0 check (price >= 0 and price <= 100000),
  is_available   boolean not null default true,
  sort_order     integer not null default 0,
  deleted_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (restaurant_id, id),
  foreign key (restaurant_id, group_id) references public.modifier_groups (restaurant_id, id)
);

-- ---------------------------------------------------------------------
-- Sessions, orders, bills
-- ---------------------------------------------------------------------
create table public.table_sessions (
  id              uuid primary key default gen_random_uuid(),
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  table_id        uuid not null,
  status          text not null default 'open'
                    check (status in ('open', 'bill_requested', 'paid', 'unpaid_closed', 'cancelled')),
  bill_no         integer not null check (bill_no > 0),
  subtotal        numeric(10,2) not null default 0 check (subtotal >= 0),
  discount_total  numeric(10,2) not null default 0 check (discount_total >= 0),
  tax_total       numeric(10,2) not null default 0 check (tax_total >= 0),
  round_off       numeric(10,2) not null default 0 check (round_off between -1 and 1),
  grand_total     numeric(10,2) not null default 0 check (grand_total >= 0),
  close_note      text check (close_note is null or char_length(close_note) <= 200),
  opened_at       timestamptz not null default now(),
  bill_requested_at timestamptz,
  paid_at         timestamptz,
  closed_at       timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (restaurant_id, id),
  unique (restaurant_id, bill_no),
  foreign key (restaurant_id, table_id) references public.tables (restaurant_id, id)
);
-- The heart of "one table = one bill": only ONE open session per table, enforced by the database.
create unique index one_open_session_per_table
  on public.table_sessions (table_id)
  where status in ('open', 'bill_requested');
create index table_sessions_restaurant_status on public.table_sessions (restaurant_id, status);
create index table_sessions_paid_at on public.table_sessions (restaurant_id, paid_at);

create table public.session_devices (
  session_id      uuid not null references public.table_sessions (id) on delete cascade,
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  device_user_id  uuid not null references auth.users (id) on delete cascade,
  first_seen      timestamptz not null default now(),
  primary key (session_id, device_user_id)
);
create index session_devices_device on public.session_devices (device_user_id);

create table public.blocked_devices (
  restaurant_id   uuid not null references public.restaurants (id) on delete cascade,
  device_user_id  uuid not null references auth.users (id) on delete cascade,
  blocked_by      uuid references auth.users (id) on delete set null,
  reason          text check (reason is null or char_length(reason) <= 200),
  created_at      timestamptz not null default now(),
  primary key (restaurant_id, device_user_id)
);

create table public.orders (
  id               uuid primary key default gen_random_uuid(),
  restaurant_id    uuid not null references public.restaurants (id) on delete cascade,
  session_id       uuid not null,
  round_no         integer not null check (round_no between 1 and 100),
  status           text not null default 'pending'
                     check (status in ('pending', 'accepted', 'rejected', 'cancelled', 'expired')),
  device_user_id   uuid not null references auth.users (id),
  idempotency_key  text not null unique check (char_length(idempotency_key) between 8 and 100),
  customer_name    text check (customer_name is null or char_length(customer_name) <= 40),
  note             text check (note is null or char_length(note) <= 200),
  geo_status       text not null default 'unknown' check (geo_status in ('inside', 'far', 'unknown')),
  geo_distance_m   integer check (geo_distance_m is null or geo_distance_m >= 0),
  placed_at        timestamptz not null default now(),
  expires_at       timestamptz not null default (now() + interval '10 minutes'),
  decided_at       timestamptz,
  decided_by       uuid references auth.users (id) on delete set null,
  reject_reason    text check (reject_reason is null or char_length(reject_reason) between 1 and 200),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (session_id, round_no),
  unique (restaurant_id, id),
  foreign key (restaurant_id, session_id) references public.table_sessions (restaurant_id, id)
);
create index orders_restaurant_status on public.orders (restaurant_id, status);
create index orders_device_placed on public.orders (device_user_id, placed_at);

create table public.order_items (
  id                   uuid primary key default gen_random_uuid(),
  restaurant_id        uuid not null references public.restaurants (id) on delete cascade,
  order_id             uuid not null,
  menu_item_id         uuid not null,
  name_snapshot        text not null,
  unit_price_snapshot  numeric(10,2) not null check (unit_price_snapshot >= 0),
  qty                  integer not null check (qty between 1 and 20),
  modifiers_snapshot   jsonb not null default '[]'::jsonb,
  line_total           numeric(10,2) not null check (line_total >= 0),
  status               text not null default 'active' check (status in ('active', 'not_served', 'cancelled')),
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (restaurant_id, id),
  foreign key (restaurant_id, order_id) references public.orders (restaurant_id, id),
  foreign key (restaurant_id, menu_item_id) references public.menu_items (restaurant_id, id)
);
create index order_items_order on public.order_items (order_id);

create table public.discounts (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  session_id     uuid not null,
  order_item_id  uuid,
  type           text not null check (type in ('flat', 'percent')),
  value          numeric(10,2) not null check (value > 0),
  reason         text not null check (char_length(reason) between 2 and 200),
  created_by     uuid references auth.users (id) on delete set null,
  removed_at     timestamptz,
  created_at     timestamptz not null default now(),
  check (type <> 'percent' or value <= 100),
  foreign key (restaurant_id, session_id) references public.table_sessions (restaurant_id, id),
  foreign key (restaurant_id, order_item_id) references public.order_items (restaurant_id, id)
);
create index discounts_session on public.discounts (session_id);

create table public.payments (
  id             uuid primary key default gen_random_uuid(),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  session_id     uuid not null,
  method         text not null check (method in ('upi', 'cash', 'card')),
  amount         numeric(10,2) not null check (amount > 0),
  marked_by      uuid references auth.users (id) on delete set null,
  marked_at      timestamptz not null default now(),
  reversed_at    timestamptz,
  reversed_by    uuid references auth.users (id) on delete set null,
  foreign key (restaurant_id, session_id) references public.table_sessions (restaurant_id, id)
);
create index payments_session on public.payments (session_id);

create table public.audit_log (
  id             bigint generated always as identity primary key,
  restaurant_id  uuid references public.restaurants (id) on delete set null,
  actor_id       uuid,
  action         text not null,
  entity         text not null,
  entity_id      text,
  before         jsonb,
  after          jsonb,
  created_at     timestamptz not null default now()
);
create index audit_log_restaurant_time on public.audit_log (restaurant_id, created_at desc);

-- ---------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['restaurants','staff','tables','categories','menu_items',
                           'modifier_groups','modifier_options','table_sessions','orders','order_items']
  loop
    execute format('create trigger set_updated_at before update on public.%I
                    for each row execute function app_private.set_updated_at()', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Protect history: orders, order items, payments, sessions, audit rows are never hard-deleted.
-- ---------------------------------------------------------------------
create or replace function app_private.forbid_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'DELETE_NOT_ALLOWED' using errcode = 'P0001',
    hint = 'This table keeps history. Use status or soft delete instead.';
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['table_sessions','orders','order_items','payments','discounts','audit_log']
  loop
    execute format('create trigger forbid_delete before delete on public.%I
                    for each row execute function app_private.forbid_delete()', t);
  end loop;
end $$;

-- audit_log rows can never be edited either.
create trigger forbid_update before update on public.audit_log
  for each row execute function app_private.forbid_delete();
