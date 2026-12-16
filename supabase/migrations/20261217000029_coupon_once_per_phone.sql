-- Coupons: owner can switch "one use per phone" on or off.
-- per_device = 0 → no per-phone limit (repeat customers can use it again and again).
-- per_device >= 1 → each phone can use it that many times (default 1).

alter table public.coupons drop constraint if exists coupons_per_device_check;
alter table public.coupons add constraint coupons_per_device_check check (per_device between 0 and 20);

create or replace function app_private.coupon_discount(
  p_coupon_id uuid, p_kind text, p_amount numeric, p_uid uuid,
  p_session_id uuid default null, p_round_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  c        public.coupons;
  v_used   integer;
  v_mine   integer;
  v_disc   numeric(12,2);
begin
  select * into c from public.coupons x where x.id = p_coupon_id;
  if not found or not c.is_active then
    return jsonb_build_object('ok', false, 'reason', 'OFFER_ENDED');
  end if;
  if not app_private.restaurant_feature_on(c.restaurant_id, 'coupons') then
    return jsonb_build_object('ok', false, 'reason', 'OFFER_ENDED');
  end if;
  if now() < c.starts_at then
    return jsonb_build_object('ok', false, 'reason', 'OFFER_NOT_STARTED');
  end if;
  if now() > c.ends_at then
    return jsonb_build_object('ok', false, 'reason', 'OFFER_ENDED');
  end if;
  if c.scope <> 'both' and c.scope <> p_kind then
    return jsonb_build_object('ok', false, 'reason', 'COUPON_NOT_HERE');
  end if;

  -- uses so far, not counting this bill / this parcel order
  select
    (select count(*) from public.table_sessions s
      where s.coupon_id = c.id and s.status in ('open', 'bill_requested', 'at_counter', 'paid')
        and s.id is distinct from p_session_id)
  + (select count(*) from public.parcel_rounds r
      where r.coupon_id = c.id and r.status in ('pending', 'accepted', 'paid')
        and r.id is distinct from p_round_id)
  into v_used;
  if c.max_uses is not null and v_used >= c.max_uses then
    return jsonb_build_object('ok', false, 'reason', 'COUPON_USED_UP');
  end if;
  select
    (select count(*) from public.table_sessions s
      where s.coupon_id = c.id and s.coupon_device = p_uid
        and s.status in ('open', 'bill_requested', 'at_counter', 'paid')
        and s.id is distinct from p_session_id)
  + (select count(*) from public.parcel_rounds r
      where r.coupon_id = c.id and r.coupon_device = p_uid and r.status in ('pending', 'accepted', 'paid')
        and r.id is distinct from p_round_id)
  into v_mine;
  if c.per_device > 0 and v_mine >= c.per_device then   -- 0 = no per-phone limit
    return jsonb_build_object('ok', false, 'reason', 'COUPON_ALREADY_USED');
  end if;

  if coalesce(p_amount, 0) < c.min_bill or coalesce(p_amount, 0) <= 0 then
    return jsonb_build_object('ok', true, 'discount', 0,
                              'short', greatest(0, c.min_bill - coalesce(p_amount, 0)));
  end if;
  if c.kind = 'percent' then
    v_disc := round(p_amount * c.value / 100, 2);
    if c.max_discount is not null then
      v_disc := least(v_disc, c.max_discount);
    end if;
  else
    v_disc := c.value;
  end if;
  v_disc := least(v_disc, p_amount);
  return jsonb_build_object('ok', true, 'discount', v_disc, 'short', 0);
end;
$$;


create or replace function public.owner_save_coupon(
  p_restaurant_id uuid, p_coupon_id uuid, p_name text, p_emoji text, p_code text,
  p_kind text, p_value numeric, p_max_discount numeric, p_min_bill numeric, p_scope text,
  p_starts_at timestamptz, p_ends_at timestamptz, p_max_uses integer, p_per_device integer,
  p_show_code boolean, p_active boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_id   uuid;
begin
  perform app_private.require_staff(p_restaurant_id, 'owner');
  if not app_private.restaurant_feature_on(p_restaurant_id, 'coupons') then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  if v_code !~ '^[A-Z0-9]{4,15}$' or char_length(btrim(coalesce(p_name, ''))) not between 2 and 40
     or p_kind not in ('percent', 'flat') or p_value is null or p_value <= 0
     or (p_kind = 'percent' and p_value > 90) or (p_kind = 'flat' and p_value > 100000)
     or (p_max_discount is not null and p_max_discount <= 0)
     or coalesce(p_min_bill, 0) < 0 or p_scope not in ('both', 'table', 'parcel')
     or p_starts_at is null or p_ends_at is null or p_ends_at <= p_starts_at
     or (p_max_uses is not null and p_max_uses not between 1 and 100000)
     or coalesce(p_per_device, 1) not between 0 and 20 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  begin
    if p_coupon_id is null then
      insert into public.coupons (restaurant_id, name, emoji, code, kind, value, max_discount, min_bill, scope,
                                  starts_at, ends_at, max_uses, per_device, show_code, is_active)
      values (p_restaurant_id, btrim(p_name), coalesce(nullif(btrim(p_emoji), ''), '🎉'), v_code, p_kind, p_value,
              case when p_kind = 'percent' then p_max_discount end, coalesce(p_min_bill, 0), p_scope,
              p_starts_at, p_ends_at, p_max_uses, coalesce(p_per_device, 1), coalesce(p_show_code, true),
              coalesce(p_active, false))
      returning id into v_id;
    else
      update public.coupons c
         set name = btrim(p_name), emoji = coalesce(nullif(btrim(p_emoji), ''), '🎉'), code = v_code,
             kind = p_kind, value = p_value, max_discount = case when p_kind = 'percent' then p_max_discount end,
             min_bill = coalesce(p_min_bill, 0), scope = p_scope, starts_at = p_starts_at, ends_at = p_ends_at,
             max_uses = p_max_uses, per_device = coalesce(p_per_device, 1),
             show_code = coalesce(p_show_code, true), is_active = coalesce(p_active, false), updated_at = now()
       where c.id = p_coupon_id and c.restaurant_id = p_restaurant_id
      returning id into v_id;
      if v_id is null then
        raise exception 'NOT_FOUND' using errcode = 'P0001';
      end if;
      perform app_private.coupon_refresh_open(v_id);
    end if;
  exception when unique_violation then
    raise exception 'COUPON_CODE_TAKEN' using errcode = 'P0001';
  end;
  perform app_private.audit(p_restaurant_id, 'coupon_saved', 'coupons', v_id::text, null,
                            jsonb_build_object('code', v_code, 'kind', p_kind, 'value', p_value, 'active', p_active));
  return jsonb_build_object('id', v_id);
end;
$$;


-- Quick switch on the offer card, next to On/Off.
create or replace function public.owner_set_coupon_once(p_coupon_id uuid, p_on boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid;
begin
  select c.restaurant_id into v_rest from public.coupons c where c.id = p_coupon_id;
  if v_rest is null or p_on is null then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_rest, 'owner');
  update public.coupons c
     set per_device = case when p_on then 1 else 0 end, updated_at = now()
   where c.id = p_coupon_id;
  perform app_private.coupon_refresh_open(p_coupon_id);   -- on → open bills over the limit lose it now
  perform app_private.audit(v_rest, case when p_on then 'coupon_once_on' else 'coupon_once_off' end,
                            'coupons', p_coupon_id::text, null, null);
  return jsonb_build_object('id', p_coupon_id, 'per_device', case when p_on then 1 else 0 end);
end;
$$;

revoke execute on function public.owner_set_coupon_once(uuid, boolean) from public, anon;
grant execute on function public.owner_set_coupon_once(uuid, boolean) to authenticated;
