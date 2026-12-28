
-- =====================================================================
-- 0031 KITCHEN TICKET (KOT) PRINT
-- 1. New feature switch 'kot' for the admin: Basic off, Standard / Premium on.
--    Works like the other switches (plan gives it, the admin can change it for
--    one restaurant). Printing itself happens on the owner's device.
-- 2. The live board also sends "kitchen_cancelled": accepted table orders whose
--    cancel request was allowed in the last 10 minutes, so the device with the
--    printer can print a CANCELLED ticket. (Parcels are already in guest_cancelled.)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Feature switch
-- ---------------------------------------------------------------------
create or replace function app_private.features_json(p_features jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'parcel', app_private.feature_on(p_features, 'parcel'),
    'call_waiter', app_private.feature_on(p_features, 'call_waiter'),
    'wifi', app_private.feature_on(p_features, 'wifi'),
    'reviews', app_private.feature_on(p_features, 'reviews'),
    'coupons', app_private.feature_on(p_features, 'coupons'),
    'kot', app_private.feature_on(p_features, 'kot'));
$$;

create or replace function app_private.effective_features(p_plan jsonb, p_over jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(k, false), '{}'::jsonb)
    from unnest(array['parcel', 'call_waiter', 'wifi', 'reviews', 'coupons', 'kot']) as k
   where coalesce((p_over ->> k)::boolean, (p_plan ->> k)::boolean, true) = false;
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
  if p_key is null or p_key not in ('parcel', 'call_waiter', 'wifi', 'reviews', 'coupons', 'kot') or p_on is null then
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
                 where e.key not in ('parcel', 'call_waiter', 'wifi', 'reviews', 'coupons', 'kot')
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

update public.plans set features = features || '{"kot": false}'::jsonb where id = 'basic';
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
-- Live board: + kitchen_cancelled
-- ---------------------------------------------------------------------
do $$
begin
  if to_regprocedure('app_private.owner_live_board_pre31()') is null then
    alter function public.owner_live_board() rename to owner_live_board_pre31;
    alter function public.owner_live_board_pre31() set schema app_private;
  end if;
end $$;
revoke execute on function app_private.owner_live_board_pre31() from public, anon, authenticated;

create or replace function public.owner_live_board()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_board      jsonb := app_private.owner_live_board_pre31();
  v_restaurant uuid;
begin
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
  if v_restaurant is null then
    return v_board;
  end if;
  return v_board || jsonb_build_object(
    'kitchen_cancelled', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', o.id, 'round_no', o.round_no, 'token_no', o.token_no,
               'table_number', t.number, 'table_label', t.label,
               'customer_name', o.customer_name, 'at', o.cancel_decided_at,
               'items', coalesce((
                 select jsonb_agg(jsonb_build_object('name', oi.name_snapshot, 'qty', oi.qty)
                                  order by oi.created_at, oi.id)
                   from public.order_items oi
                  where oi.order_id = o.id and oi.status = 'cancelled'), '[]'::jsonb))
             order by o.cancel_decided_at)
        from public.orders o
        join public.table_sessions ts on ts.id = o.session_id
        join public.tables t on t.id = ts.table_id
       where o.restaurant_id = v_restaurant and o.cancel_result = 'allowed'
         and o.cancel_decided_at > now() - interval '10 minutes'), '[]'::jsonb));
end;
$$;
revoke execute on function public.owner_live_board() from public, anon;
grant execute on function public.owner_live_board() to authenticated;
