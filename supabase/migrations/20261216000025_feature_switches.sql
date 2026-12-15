-- Feature switches per restaurant, controlled ONLY by the platform admin (Veltix).
--
-- restaurants.features is a small JSON object, e.g. {"parcel": false, "wifi": false}.
-- A missing key means ON, so every existing restaurant keeps working exactly as before.
-- Keys:
--   parcel       Parcel QR, parcel board and parcel ordering
--   call_waiter  Guest "Call waiter / water / clean / cutlery" buttons
--   wifi         Guest Wi-Fi card on the menu
--   reviews      Stars + Google review after paying
--
-- Off = hidden for the owner AND refused by the database for guests (the phone is never trusted).
-- A change reaches the owner's open screens within a second (same "status:<id>" channel as
-- suspend / plan changes).

alter table public.restaurants
  add column if not exists features jsonb not null default '{}'::jsonb;
alter table public.restaurants drop constraint if exists restaurants_features_shape;
alter table public.restaurants add constraint restaurants_features_shape
  check (jsonb_typeof(features) = 'object' and pg_column_size(features) < 2000);
-- owners can read it (select * on their restaurant) but never change it: no column grant.

create or replace function app_private.feature_on(p_features jsonb, p_key text)
returns boolean language sql immutable set search_path = ''
as $$
  select coalesce((p_features ->> p_key)::boolean, true);
$$;

create or replace function app_private.restaurant_feature_on(p_restaurant_id uuid, p_key text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select coalesce((select app_private.feature_on(r.features, p_key)
                     from public.restaurants r where r.id = p_restaurant_id), true);
$$;

-- All four, always present, for the phone.
create or replace function app_private.features_json(p_features jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'parcel', app_private.feature_on(p_features, 'parcel'),
    'call_waiter', app_private.feature_on(p_features, 'call_waiter'),
    'wifi', app_private.feature_on(p_features, 'wifi'),
    'reviews', app_private.feature_on(p_features, 'reviews'));
$$;

-- ---------------------------------------------------------------------
-- Admin: switch one feature for one restaurant
-- ---------------------------------------------------------------------
create or replace function public.admin_set_feature(p_restaurant_id uuid, p_key text, p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_before jsonb;
  v_after  jsonb;
begin
  if not app_private.is_platform_admin() then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if p_key is null or p_key not in ('parcel', 'call_waiter', 'wifi', 'reviews') or p_on is null then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  select r.features into v_before from public.restaurants r where r.id = p_restaurant_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  update public.restaurants r
     set features = case when p_on then r.features - p_key   -- ON = default, keep the JSON small
                         else r.features || jsonb_build_object(p_key, false) end,
         updated_at = now()
   where r.id = p_restaurant_id
  returning r.features into v_after;
  perform app_private.audit(p_restaurant_id, case when p_on then 'feature_on' else 'feature_off' end,
                            'restaurants', p_restaurant_id::text,
                            jsonb_build_object('features', v_before), jsonb_build_object('features', v_after));
  return app_private.features_json(v_after);
end;
$$;
revoke execute on function public.admin_set_feature(uuid, text, boolean) from public, anon;
grant execute on function public.admin_set_feature(uuid, text, boolean) to authenticated;

-- Owner screens hear it at once (same topic + event as suspend / plan date).
create or replace function app_private.notify_restaurant_features()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  begin
    perform realtime.send(jsonb_build_object('features', app_private.features_json(new.features)),
                          'status', 'status:' || new.id, true);
  exception when others then
    null; -- a realtime problem must never block the admin's change
  end;
  return null;
end;
$$;
drop trigger if exists features_change on public.restaurants;
create trigger features_change after update of features on public.restaurants
  for each row when (old.features is distinct from new.features)
  execute function app_private.notify_restaurant_features();

-- ---------------------------------------------------------------------
-- Guests: add "features" to what the phone reads, hide what is off,
-- and refuse switched-off actions. The old functions stay as *_base.
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('public.customer_get_table_base(text)') is null then
    alter function public.customer_get_table(text) rename to customer_get_table_base;
  end if;
  if to_regprocedure('public.customer_get_parcel_base(text)') is null then
    alter function public.customer_get_parcel(text) rename to customer_get_parcel_base;
  end if;
  if to_regprocedure('public.customer_parcel_order_base(text, jsonb, text, text, text)') is null then
    alter function public.customer_parcel_order(text, jsonb, text, text, text) rename to customer_parcel_order_base;
  end if;
  if to_regprocedure('public.customer_call_staff_base(text, text, text)') is null then
    alter function public.customer_call_staff(text, text, text) rename to customer_call_staff_base;
  end if;
  if to_regprocedure('public.customer_rate_base(uuid, integer, text)') is null then
    alter function public.customer_rate(uuid, integer, text) rename to customer_rate_base;
  end if;
  if to_regprocedure('public.customer_rate_parcel_base(uuid, integer, text)') is null then
    alter function public.customer_rate_parcel(uuid, integer, text) rename to customer_rate_parcel_base;
  end if;
end $$;

-- the *_base functions are only reachable through the wrappers below
revoke execute on function public.customer_get_table_base(text) from public, anon, authenticated;
revoke execute on function public.customer_get_parcel_base(text) from public, anon, authenticated;
revoke execute on function public.customer_parcel_order_base(text, jsonb, text, text, text) from public, anon, authenticated;
revoke execute on function public.customer_call_staff_base(text, text, text) from public, anon, authenticated;
revoke execute on function public.customer_rate_base(uuid, integer, text) from public, anon, authenticated;
revoke execute on function public.customer_rate_parcel_base(uuid, integer, text) from public, anon, authenticated;

-- removes Wi-Fi / review link from a guest JSON when those are off, and adds restaurant.features
create or replace function app_private.apply_features(p_json jsonb, p_features jsonb)
returns jsonb language plpgsql immutable set search_path = ''
as $$
declare
  v jsonb := p_json;
begin
  if v is null then
    return v;
  end if;
  if not app_private.feature_on(p_features, 'wifi') then
    v := v - 'guest_wifi';
  end if;
  if not app_private.feature_on(p_features, 'reviews') then
    if v ? 'google_review_url' then
      v := jsonb_set(v, '{google_review_url}', 'null'::jsonb);
    end if;
    if v -> 'restaurant' ? 'google_review_url' then
      v := jsonb_set(v, '{restaurant,google_review_url}', 'null'::jsonb);
    end if;
  end if;
  if jsonb_typeof(v -> 'restaurant') = 'object' then
    v := jsonb_set(v, '{restaurant,features}', app_private.features_json(p_features));
  end if;
  return v;
end;
$$;

create or replace function public.customer_get_table(p_qr_token text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_json jsonb := public.customer_get_table_base(p_qr_token);
begin
  return app_private.apply_features(v_json, (
    select r.features from public.tables tb join public.restaurants r on r.id = tb.restaurant_id
     where tb.qr_token = p_qr_token));
end;
$$;
grant execute on function public.customer_get_table(text) to anon, authenticated;

create or replace function public.customer_get_parcel(p_qr_token text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_json     jsonb := public.customer_get_parcel_base(p_qr_token);
  v_features jsonb;
begin
  select r.features into v_features from public.restaurants r where r.parcel_qr_token = p_qr_token;
  v_json := app_private.apply_features(v_json, v_features);
  -- parcel switched off: the Parcel QR shows "paused" (no menu ordering)
  if not app_private.feature_on(v_features, 'parcel') then
    v_json := jsonb_set(v_json, '{ordering_status}', '"paused"'::jsonb);
  end if;
  return v_json;
end;
$$;
revoke execute on function public.customer_get_parcel(text) from public, anon;
grant execute on function public.customer_get_parcel(text) to authenticated;

create or replace function public.customer_parcel_order(
  p_qr_token text, p_items jsonb, p_idempotency_key text,
  p_customer_name text default null, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.restaurants r
              where r.parcel_qr_token = p_qr_token
                and not app_private.feature_on(r.features, 'parcel')) then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  return public.customer_parcel_order_base(p_qr_token, p_items, p_idempotency_key, p_customer_name, p_note);
end;
$$;
revoke execute on function public.customer_parcel_order(text, jsonb, text, text, text) from public, anon;
grant execute on function public.customer_parcel_order(text, jsonb, text, text, text) to authenticated;

create or replace function public.customer_call_staff(p_qr_token text, p_kind text, p_note text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.tables tb join public.restaurants r on r.id = tb.restaurant_id
              where tb.qr_token = p_qr_token and not app_private.feature_on(r.features, 'call_waiter')) then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  return public.customer_call_staff_base(p_qr_token, p_kind, p_note);
end;
$$;
revoke execute on function public.customer_call_staff(text, text, text) from public, anon;
grant execute on function public.customer_call_staff(text, text, text) to authenticated;

create or replace function public.customer_rate(p_session_id uuid, p_stars integer, p_comment text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.table_sessions s join public.restaurants r on r.id = s.restaurant_id
              where s.id = p_session_id and not app_private.feature_on(r.features, 'reviews')) then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  return public.customer_rate_base(p_session_id, p_stars, p_comment);
end;
$$;
revoke execute on function public.customer_rate(uuid, integer, text) from public, anon;
grant execute on function public.customer_rate(uuid, integer, text) to authenticated;

create or replace function public.customer_rate_parcel(p_parcel_id uuid, p_stars integer, p_comment text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.parcels p join public.restaurants r on r.id = p.restaurant_id
              where p.id = p_parcel_id and not app_private.feature_on(r.features, 'reviews')) then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  return public.customer_rate_parcel_base(p_parcel_id, p_stars, p_comment);
end;
$$;
revoke execute on function public.customer_rate_parcel(uuid, integer, text) from public, anon;
grant execute on function public.customer_rate_parcel(uuid, integer, text) to authenticated;
