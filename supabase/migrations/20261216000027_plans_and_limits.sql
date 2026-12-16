-- =====================================================================
-- 0027 PLANS AND LIMITS
-- Three plans (Basic / Standard / Premium) set by the platform admin:
--   price per month / year, tables included, and which of the 4 switchable
--   features are on. One extra-table price (month / year) and a setup fee.
--
-- Per restaurant the admin picks: plan, billing (monthly / yearly), extra tables.
--   table_limit       = plan tables + extra tables      (stored, kept in step here)
--   features          = what the plan gives, with the admin's per-restaurant
--                       overrides on top (stored as before: only OFF keys)
--   feature_overrides = the admin's per-restaurant differences from the plan
--
-- Everything else in the app keeps reading restaurants.features and nothing
-- changes for guests. The owner can set fewer tables than the limit, never more.
-- When the admin raises the limit, the new tables are created and switched on
-- at once; when it goes down, tables over the limit are switched off (kept,
-- with their history) unless a bill is open on them.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Plan templates
-- ---------------------------------------------------------------------
create table if not exists public.plans (
  id              text primary key check (id in ('basic', 'standard', 'premium')),
  name            text not null check (char_length(name) between 1 and 30),
  sort_order      integer not null,
  price_month     integer not null check (price_month between 0 and 1000000),
  price_year      integer not null check (price_year between 0 and 10000000),
  tables_included integer not null check (tables_included between 1 and 200),
  features        jsonb not null default '{}'::jsonb
                  check (jsonb_typeof(features) = 'object' and pg_column_size(features) < 2000),
  updated_at      timestamptz not null default now()
);

insert into public.plans (id, name, sort_order, price_month, price_year, tables_included, features)
values
  ('basic', 'Basic', 1, 699, 6990, 8,
   '{"parcel": false, "call_waiter": false, "wifi": false, "reviews": false}'::jsonb),
  ('standard', 'Standard', 2, 1199, 11990, 15, '{}'::jsonb),
  ('premium', 'Premium', 3, 1899, 18990, 30, '{}'::jsonb)
on conflict (id) do nothing;

-- One row: prices that are the same for every plan.
create table if not exists public.plan_pricing (
  id                boolean primary key default true check (id),
  extra_table_month integer not null default 69 check (extra_table_month between 0 and 100000),
  extra_table_year  integer not null default 690 check (extra_table_year between 0 and 1000000),
  setup_fee         integer not null default 1999 check (setup_fee between 0 and 1000000),
  updated_at        timestamptz not null default now()
);
insert into public.plan_pricing (id) values (true) on conflict (id) do nothing;

alter table public.plans enable row level security;
alter table public.plan_pricing enable row level security;
revoke all on public.plans, public.plan_pricing from public, anon, authenticated;
grant select on public.plans, public.plan_pricing to authenticated;
drop policy if exists plans_select on public.plans;
create policy plans_select on public.plans for select to authenticated using (true);
drop policy if exists plan_pricing_select on public.plan_pricing;
create policy plan_pricing_select on public.plan_pricing for select to authenticated using (true);

-- ---------------------------------------------------------------------
-- Per restaurant (owners can read these with select *, never change them:
-- there is no column grant for them).
-- ---------------------------------------------------------------------
alter table public.restaurants
  add column if not exists plan_id text not null default 'basic' references public.plans (id),
  add column if not exists billing_cycle text not null default 'monthly'
    check (billing_cycle in ('monthly', 'yearly')),
  add column if not exists extra_tables integer not null default 0
    check (extra_tables between 0 and 200),
  add column if not exists table_limit integer not null default 8
    check (table_limit between 1 and 400),
  add column if not exists feature_overrides jsonb not null default '{}'::jsonb
    check (jsonb_typeof(feature_overrides) = 'object' and pg_column_size(feature_overrides) < 2000);

-- ---------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------

-- Plan features + overrides -> the stored shape (only OFF keys).
create or replace function app_private.effective_features(p_plan jsonb, p_over jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(k, false), '{}'::jsonb)
    from unnest(array['parcel', 'call_waiter', 'wifi', 'reviews']) as k
   where coalesce((p_over ->> k)::boolean, (p_plan ->> k)::boolean, true) = false;
$$;

-- Keeps features + table_limit in step with the plan. Changes nothing else.
create or replace function app_private.recompute_plan(p_restaurant_id uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $$
begin
  update public.restaurants r
     set features    = app_private.effective_features(p.features, r.feature_overrides),
         table_limit = least(400, p.tables_included + r.extra_tables)
    from public.plans p
   where p.id = r.plan_id and r.id = p_restaurant_id
     and (r.features is distinct from app_private.effective_features(p.features, r.feature_overrides)
          or r.table_limit is distinct from least(400, p.tables_included + r.extra_tables));
end;
$$;

-- Makes exactly table_limit tables active (creates new ones with their QR).
-- p_strict: refuse when a table that would switch off has an open bill
-- (admin changing one restaurant). Not strict: skip those tables (plan-wide change).
create or replace function app_private.apply_table_limit(p_restaurant_id uuid, p_strict boolean)
returns void language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_limit integer;
begin
  select r.table_limit into v_limit from public.restaurants r where r.id = p_restaurant_id;
  if v_limit is null then
    return;
  end if;
  if p_strict and exists (
       select 1 from public.tables t
         join public.table_sessions ts on ts.table_id = t.id and ts.status in ('open', 'bill_requested')
        where t.restaurant_id = p_restaurant_id and t.number > v_limit and t.is_active) then
    raise exception 'TABLE_HAS_OPEN_SESSION' using errcode = 'P0001';
  end if;

  insert into public.tables (restaurant_id, number)
  select p_restaurant_id, n from generate_series(1, v_limit) n
  on conflict (restaurant_id, number) do update set is_active = true
   where public.tables.is_active is distinct from true;

  update public.tables t set is_active = false, is_open = false
   where t.restaurant_id = p_restaurant_id and t.number > v_limit and t.is_active
     and not exists (select 1 from public.table_sessions ts
                      where ts.table_id = t.id and ts.status in ('open', 'bill_requested'));
end;
$$;

-- A brand-new restaurant takes its plan's features (Basic by default).
create or replace function app_private.restaurant_plan_on_insert()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform app_private.recompute_plan(new.id);
  return null;
end;
$$;
drop trigger if exists restaurant_plan_on_insert on public.restaurants;
create trigger restaurant_plan_on_insert after insert on public.restaurants
  for each row execute function app_private.restaurant_plan_on_insert();

-- If the admin creates a restaurant with more tables than its plan has,
-- the difference becomes paid extra tables (so the limit always covers them).
create or replace function app_private.tables_cover_limit()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_limit    integer;
  v_included integer;
begin
  if new.is_active is false then
    return new;
  end if;
  select r.table_limit, p.tables_included into v_limit, v_included
    from public.restaurants r join public.plans p on p.id = r.plan_id
   where r.id = new.restaurant_id;
  if v_limit is not null and new.number > v_limit then
    update public.restaurants r
       set extra_tables = least(200, greatest(r.extra_tables, new.number - v_included))
     where r.id = new.restaurant_id;
    perform app_private.recompute_plan(new.restaurant_id);
  end if;
  return new;
end;
$$;
drop trigger if exists tables_cover_limit on public.tables;
create trigger tables_cover_limit before insert on public.tables
  for each row execute function app_private.tables_cover_limit();

-- Owner screens refresh at once when the plan or table limit changes
-- (same topic + event as suspend / plan date / features).
create or replace function app_private.notify_restaurant_plan()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  begin
    perform realtime.send(jsonb_build_object('plan_id', new.plan_id, 'table_limit', new.table_limit),
                          'status', 'status:' || new.id, true);
  exception when others then
    null; -- a realtime problem must never block the admin's change
  end;
  return null;
end;
$$;
drop trigger if exists plan_change on public.restaurants;
create trigger plan_change after update of plan_id, table_limit, billing_cycle on public.restaurants
  for each row
  when (old.plan_id is distinct from new.plan_id
        or old.table_limit is distinct from new.table_limit
        or old.billing_cycle is distinct from new.billing_cycle)
  execute function app_private.notify_restaurant_plan();

-- ---------------------------------------------------------------------
-- Existing restaurants: Standard, nothing switched off that was on, and
-- enough extra tables that no table they use today gets switched off.
-- ---------------------------------------------------------------------
update public.restaurants r
   set plan_id = 'standard',
       feature_overrides = r.features,
       extra_tables = least(200, greatest(0, coalesce(
         (select max(t.number) from public.tables t where t.restaurant_id = r.id and t.is_active), 0) - 15));
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.restaurants loop
    perform app_private.recompute_plan(v_id);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Owner: table count, now capped by the limit
-- ---------------------------------------------------------------------
create or replace function public.owner_set_table_count(p_restaurant_id uuid, p_count integer)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_limit integer;
begin
  perform app_private.require_staff(p_restaurant_id, 'owner');
  if p_count is null or p_count not between 1 and 200 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select r.table_limit into v_limit from public.restaurants r where r.id = p_restaurant_id;
  if p_count > coalesce(v_limit, 200) then
    raise exception 'TABLE_LIMIT' using errcode = 'P0001';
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
-- Admin: one restaurant's plan
-- ---------------------------------------------------------------------
create or replace function public.admin_set_plan(
  p_restaurant_id uuid, p_plan_id text, p_billing_cycle text, p_extra_tables integer)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_before public.restaurants;
  v_after  public.restaurants;
begin
  if not app_private.is_platform_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_plan_id is null or not exists (select 1 from public.plans p where p.id = p_plan_id)
     or p_billing_cycle is null or p_billing_cycle not in ('monthly', 'yearly')
     or p_extra_tables is null or p_extra_tables not between 0 and 200 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select * into v_before from public.restaurants r where r.id = p_restaurant_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;

  update public.restaurants r
     set plan_id = p_plan_id, billing_cycle = p_billing_cycle, extra_tables = p_extra_tables,
         updated_at = now()
   where r.id = p_restaurant_id;
  perform app_private.recompute_plan(p_restaurant_id);
  perform app_private.apply_table_limit(p_restaurant_id, true);

  select * into v_after from public.restaurants r where r.id = p_restaurant_id;
  perform app_private.audit(p_restaurant_id, 'plan_set', 'restaurants', p_restaurant_id::text,
    jsonb_build_object('plan_id', v_before.plan_id, 'billing_cycle', v_before.billing_cycle,
                       'extra_tables', v_before.extra_tables, 'table_limit', v_before.table_limit),
    jsonb_build_object('plan_id', v_after.plan_id, 'billing_cycle', v_after.billing_cycle,
                       'extra_tables', v_after.extra_tables, 'table_limit', v_after.table_limit));
  return to_jsonb(v_after);
end;
$$;

-- Admin: payment received -> extend by one month or one year (from today if already over).
create or replace function public.admin_renew_plan(p_restaurant_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_before public.restaurants;
  v_until  timestamptz;
begin
  if not app_private.is_platform_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  select * into v_before from public.restaurants r where r.id = p_restaurant_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  v_until := greatest(now(), coalesce(v_before.plan_expires_at, now()))
             + case when v_before.billing_cycle = 'yearly' then interval '1 year' else interval '1 month' end;
  -- end of that day, India time
  v_until := ((v_until at time zone 'Asia/Kolkata')::date + time '23:59:59') at time zone 'Asia/Kolkata';
  update public.restaurants r
     set plan_expires_at = v_until, is_active = true, updated_at = now()
   where r.id = p_restaurant_id;
  perform app_private.audit(p_restaurant_id, 'plan_renewed', 'restaurants', p_restaurant_id::text,
    jsonb_build_object('plan_expires_at', v_before.plan_expires_at, 'is_active', v_before.is_active),
    jsonb_build_object('plan_expires_at', v_until, 'is_active', true,
                       'billing_cycle', v_before.billing_cycle));
  return jsonb_build_object('plan_expires_at', v_until);
end;
$$;

-- Admin: per-restaurant feature switch, now stored as a difference from the plan.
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
  if p_key is null or p_key not in ('parcel', 'call_waiter', 'wifi', 'reviews') or p_on is null then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select r.features, coalesce((p.features ->> p_key)::boolean, true)
    into v_before, v_plan_on
    from public.restaurants r join public.plans p on p.id = r.plan_id
   where r.id = p_restaurant_id for update of r;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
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

-- Admin: edit a plan template. Every restaurant on it follows at once.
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
                 where e.key not in ('parcel', 'call_waiter', 'wifi', 'reviews')
                    or jsonb_typeof(e.value) <> 'boolean') then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  -- keep only OFF keys (missing = on)
  select coalesce(jsonb_object_agg(e.key, false), '{}'::jsonb) into v_feat
    from jsonb_each(p_features) e where e.value = 'false'::jsonb;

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

-- Admin: prices that are the same for every plan.
create or replace function public.admin_save_plan_pricing(
  p_extra_table_month integer, p_extra_table_year integer, p_setup_fee integer)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
begin
  if not app_private.is_platform_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_extra_table_month is null or p_extra_table_month not between 0 and 100000
     or p_extra_table_year is null or p_extra_table_year not between 0 and 1000000
     or p_setup_fee is null or p_setup_fee not between 0 and 1000000 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  update public.plan_pricing
     set extra_table_month = p_extra_table_month, extra_table_year = p_extra_table_year,
         setup_fee = p_setup_fee, updated_at = now()
   where id;
  return (select to_jsonb(x) from public.plan_pricing x where x.id);
end;
$$;

revoke execute on function app_private.effective_features(jsonb, jsonb) from public, anon, authenticated;
revoke execute on function app_private.recompute_plan(uuid) from public, anon, authenticated;
revoke execute on function app_private.apply_table_limit(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.admin_set_plan(uuid, text, text, integer) from public, anon;
revoke execute on function public.admin_renew_plan(uuid) from public, anon;
revoke execute on function public.admin_save_plan(text, integer, integer, integer, jsonb) from public, anon;
revoke execute on function public.admin_save_plan_pricing(integer, integer, integer) from public, anon;
grant execute on function public.admin_set_plan(uuid, text, text, integer) to authenticated;
grant execute on function public.admin_renew_plan(uuid) to authenticated;
grant execute on function public.admin_save_plan(text, integer, integer, integer, jsonb) to authenticated;
grant execute on function public.admin_save_plan_pricing(integer, integer, integer) to authenticated;
