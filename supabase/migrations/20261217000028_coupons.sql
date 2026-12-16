-- =====================================================================
-- 0028 FESTIVAL COUPONS
-- The owner makes coupons (name, code, % or ₹ off, cap, min bill, table / parcel,
-- start / end, total uses, uses per phone) and switches them on or off.
--
-- Safety rules:
--   * The guest phone only sends a CODE. Every amount is worked out here.
--   * A coupon is checked again every time the bill is worked out
--     (recalculate_session_total) and right before a parcel is accepted or paid.
--     Switched off, ended, used up or the feature removed → the discount goes away.
--   * One discount per bill: a coupon and an owner discount never stack.
--   * Wrong codes are counted per phone; too many → that phone waits 10 minutes.
--   * Coupons are a feature switch ('coupons'): Basic off, Standard / Premium on.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------
create table if not exists public.coupons (
  id            uuid primary key default gen_random_uuid(),
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  name          text not null check (char_length(name) between 2 and 40),
  emoji         text not null default '🎉' check (char_length(emoji) between 1 and 8),
  code          text not null check (code ~ '^[A-Z0-9]{4,15}$'),
  kind          text not null check (kind in ('percent', 'flat')),
  value         numeric(10,2) not null check (value > 0),
  max_discount  numeric(10,2) check (max_discount is null or max_discount > 0),
  min_bill      numeric(10,2) not null default 0 check (min_bill >= 0),
  scope         text not null default 'both' check (scope in ('both', 'table', 'parcel')),
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  max_uses      integer check (max_uses is null or max_uses between 1 and 100000),
  per_device    integer not null default 1 check (per_device between 1 and 20),
  show_code     boolean not null default true,
  is_active     boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (ends_at > starts_at),
  check (kind <> 'percent' or value <= 90),
  check (kind <> 'flat' or value <= 100000),
  unique (restaurant_id, code)
);
create index if not exists coupons_restaurant on public.coupons (restaurant_id, is_active);

-- wrong-code tries (per phone), for the "too many tries" pause
create table if not exists public.coupon_attempts (
  id             bigint generated always as identity primary key,
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  device_user_id uuid not null,
  created_at     timestamptz not null default now()
);
create index if not exists coupon_attempts_device on public.coupon_attempts (device_user_id, created_at);

alter table public.coupons enable row level security;
alter table public.coupon_attempts enable row level security;
revoke all on public.coupons, public.coupon_attempts from public, anon, authenticated;
grant select on public.coupons to authenticated;
drop policy if exists coupons_select on public.coupons;
create policy coupons_select on public.coupons for select to authenticated
  using ((select app_private.is_staff_of(restaurant_id)));

alter table public.table_sessions
  add column if not exists coupon_id       uuid references public.coupons (id) on delete set null,
  add column if not exists coupon_device   uuid,
  add column if not exists coupon_discount numeric(10,2) not null default 0,
  add column if not exists coupon_note     text;

alter table public.parcel_rounds
  add column if not exists coupon_id       uuid references public.coupons (id) on delete set null,
  add column if not exists coupon_device   uuid,
  add column if not exists coupon_discount numeric(10,2) not null default 0,
  add column if not exists coupon_note     text;

-- ---------------------------------------------------------------------
-- Feature switch 'coupons' (Basic off; Standard / Premium on)
-- ---------------------------------------------------------------------
create or replace function app_private.features_json(p_features jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'parcel', app_private.feature_on(p_features, 'parcel'),
    'call_waiter', app_private.feature_on(p_features, 'call_waiter'),
    'wifi', app_private.feature_on(p_features, 'wifi'),
    'reviews', app_private.feature_on(p_features, 'reviews'),
    'coupons', app_private.feature_on(p_features, 'coupons'));
$$;
create or replace function app_private.effective_features(p_plan jsonb, p_over jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select coalesce(jsonb_object_agg(k, false), '{}'::jsonb)
    from unnest(array['parcel', 'call_waiter', 'wifi', 'reviews', 'coupons']) as k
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
  if p_key is null or p_key not in ('parcel', 'call_waiter', 'wifi', 'reviews', 'coupons') or p_on is null then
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
                 where e.key not in ('parcel', 'call_waiter', 'wifi', 'reviews', 'coupons')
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

update public.plans set features = features || '{"coupons": false}'::jsonb where id = 'basic';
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
-- The one place that decides a coupon's discount
-- ---------------------------------------------------------------------
-- Returns {ok, reason, discount, short}. ok=false → the coupon may not be used.
-- ok=true with discount 0 and short>0 → attached, waiting for the bill to reach min_bill.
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
  if v_mine >= c.per_device then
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

-- ---------------------------------------------------------------------
-- Table bill: totals now include a coupon (checked again every time)
-- ---------------------------------------------------------------------
create or replace function app_private.recalculate_session_total(p_session_id uuid)
returns public.table_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_session   public.table_sessions;
  v_tax_pct   numeric;
  v_subtotal  numeric(12,2);
  v_discount  numeric(12,2);
  v_coupon    numeric(12,2) := 0;
  v_coupon_id uuid;
  v_note      text;
  v_check     jsonb;
  v_tax       numeric(12,2);
  v_raw       numeric(12,2);
  v_grand     numeric(12,2);
begin
  select ts.* into v_session from public.table_sessions ts where ts.id = p_session_id;
  select r.tax_percent into v_tax_pct from public.restaurants r where r.id = v_session.restaurant_id;

  select coalesce(sum(oi.line_total), 0) into v_subtotal
    from public.order_items oi
    join public.orders o on o.id = oi.order_id
   where o.session_id = p_session_id and o.status = 'accepted' and oi.status = 'active';

  select coalesce(sum(
           case when d.type = 'flat' then least(d.value, base.amount)
                else round(base.amount * d.value / 100, 2) end), 0)
    into v_discount
    from public.discounts d
    cross join lateral (
      select case
               when d.order_item_id is null then v_subtotal
               else coalesce((select oi.line_total from public.order_items oi
                               join public.orders o on o.id = oi.order_id
                              where oi.id = d.order_item_id and oi.status = 'active'
                                and o.status = 'accepted'), 0)
             end as amount
    ) base
   where d.session_id = p_session_id and d.removed_at is null;
  v_discount := least(v_discount, v_subtotal);

  v_coupon_id := v_session.coupon_id;
  v_note := v_session.coupon_note;
  if v_coupon_id is not null then
    if v_session.status in ('open', 'bill_requested', 'at_counter') then
      v_check := app_private.coupon_discount(v_coupon_id, 'table', v_subtotal - v_discount,
                                             v_session.coupon_device, v_session.id, null);
      if (v_check ->> 'ok')::boolean then
        v_coupon := (v_check ->> 'discount')::numeric;
        v_note := null;
      else
        v_coupon_id := null;               -- switched off / ended / used up → gone
        v_coupon := 0;
        v_note := v_check ->> 'reason';
      end if;
    else
      v_coupon := v_session.coupon_discount; -- a closed bill keeps what it was paid with
    end if;
  end if;

  v_discount := least(v_discount + v_coupon, v_subtotal);
  v_tax      := round((v_subtotal - v_discount) * v_tax_pct / 100, 2);
  v_raw      := v_subtotal - v_discount + v_tax;
  v_grand    := round(v_raw, 0);

  update public.table_sessions ts
     set subtotal = v_subtotal, discount_total = v_discount, tax_total = v_tax,
         round_off = v_grand - v_raw, grand_total = v_grand,
         coupon_id = v_coupon_id, coupon_discount = v_coupon, coupon_note = v_note,
         coupon_device = case when v_coupon_id is null then null else ts.coupon_device end
   where ts.id = p_session_id
  returning * into v_session;

  return v_session;
end;
$$;

-- One discount per bill: no owner discount on top of a coupon.
create or replace function app_private.discount_not_with_coupon()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.table_sessions s where s.id = new.session_id and s.coupon_id is not null) then
    raise exception 'COUPON_APPLIED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists discount_not_with_coupon on public.discounts;
create trigger discount_not_with_coupon before insert on public.discounts
  for each row execute function app_private.discount_not_with_coupon();

-- ---------------------------------------------------------------------
-- Parcel order: coupon on one order round (checked again before accept / paid)
-- ---------------------------------------------------------------------
create or replace function app_private.parcel_round_recalc(p_round_id uuid)
returns public.parcel_rounds language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_round  public.parcel_rounds;
  v_pct    numeric;
  v_disc   numeric(12,2) := 0;
  v_id     uuid;
  v_note   text;
  v_check  jsonb;
  v_tax    numeric(12,2);
begin
  select * into v_round from public.parcel_rounds r where r.id = p_round_id for update;
  if not found or v_round.status not in ('pending', 'accepted') then
    return v_round;                         -- paid / closed rounds never change
  end if;
  select r.tax_percent into v_pct from public.restaurants r where r.id = v_round.restaurant_id;
  v_id := v_round.coupon_id;
  v_note := v_round.coupon_note;
  if v_id is not null then
    v_check := app_private.coupon_discount(v_id, 'parcel', v_round.subtotal, v_round.coupon_device,
                                           null, v_round.id);
    if (v_check ->> 'ok')::boolean then
      v_disc := (v_check ->> 'discount')::numeric;
      v_note := null;
    else
      v_id := null;
      v_note := v_check ->> 'reason';
    end if;
  end if;
  v_tax := round((v_round.subtotal - v_disc) * v_pct / 100, 2);
  update public.parcel_rounds r
     set coupon_id = v_id, coupon_discount = v_disc, coupon_note = v_note,
         coupon_device = case when v_id is null then null else r.coupon_device end,
         tax_total = v_tax, total = round(v_round.subtotal - v_disc + v_tax, 0)
   where r.id = v_round.id
  returning * into v_round;
  return v_round;
end;
$$;

do $$
begin
  if to_regprocedure('public.owner_parcel_decide_base(uuid, boolean, text)') is null then
    alter function public.owner_parcel_decide(uuid, boolean, text) rename to owner_parcel_decide_base;
  end if;
  if to_regprocedure('public.owner_parcel_paid_base(uuid, integer, text)') is null then
    alter function public.owner_parcel_paid(uuid, integer, text) rename to owner_parcel_paid_base;
  end if;
end $$;
revoke execute on function public.owner_parcel_decide_base(uuid, boolean, text) from public, anon, authenticated;
revoke execute on function public.owner_parcel_paid_base(uuid, integer, text) from public, anon, authenticated;

-- the base functions check the staff member; the coupon is re-checked first
create or replace function public.owner_parcel_decide(p_round_id uuid, p_accept boolean, p_reason text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid;
begin
  select r.restaurant_id into v_rest from public.parcel_rounds r where r.id = p_round_id;
  if v_rest is not null and app_private.is_staff_of(v_rest) then
    perform app_private.parcel_round_recalc(p_round_id);
  end if;
  return public.owner_parcel_decide_base(p_round_id, p_accept, p_reason);
end;
$$;

create or replace function public.owner_parcel_paid(p_round_id uuid, p_token_no integer, p_method text default 'upi')
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_rest uuid;
begin
  select r.restaurant_id into v_rest from public.parcel_rounds r where r.id = p_round_id;
  if v_rest is not null and app_private.is_staff_of(v_rest) then
    perform app_private.parcel_round_recalc(p_round_id);
  end if;
  return public.owner_parcel_paid_base(p_round_id, p_token_no, p_method);
end;
$$;

-- ---------------------------------------------------------------------
-- Coupon details on bills (guest + staff)
-- ---------------------------------------------------------------------
create or replace function app_private.coupon_info(p_coupon_id uuid, p_discount numeric, p_note text, p_short numeric)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case
    when p_coupon_id is not null then
      (select jsonb_build_object('code', c.code, 'name', c.name, 'emoji', c.emoji, 'kind', c.kind,
                                 'value', c.value, 'max_discount', c.max_discount, 'min_bill', c.min_bill,
                                 'discount', coalesce(p_discount, 0), 'short', coalesce(p_short, 0),
                                 'removed', null)
         from public.coupons c where c.id = p_coupon_id)
    when p_note is not null then jsonb_build_object('removed', p_note)
  end;
$$;

create or replace function app_private.session_bill_json(p_session_id uuid, p_viewer uuid, p_for_staff boolean)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select app_private.session_bill_json_base(p_session_id, p_viewer, p_for_staff)
         || jsonb_build_object('invoice', app_private.invoice_json(
              s.invoice_no, s.invoice_at,
              coalesce(s.inv_gst, r.gst_registered),
              case when s.invoice_no is null then case when r.gst_registered then r.gstin end else s.inv_gstin end,
              coalesce(s.inv_tax_percent, r.tax_percent),
              case when s.invoice_no is null then r.address else s.inv_address end,
              case when s.invoice_no is null then r.phone else s.inv_phone end,
              s.tax_total,
              (select jsonb_agg(jsonb_build_object('method', x.method, 'amount', x.amount) order by x.method)
                 from (select p.method, sum(p.amount) as amount from public.payments p
                        where p.session_id = s.id and p.reversed_at is null group by p.method) x)))
         || jsonb_build_object('coupon', app_private.coupon_info(
              s.coupon_id, s.coupon_discount, s.coupon_note,
              case when s.coupon_id is not null and s.coupon_discount = 0
                   then greatest(0, (select c.min_bill from public.coupons c where c.id = s.coupon_id)
                                    - (s.subtotal - (s.discount_total - s.coupon_discount)))
              end))
    from public.table_sessions s join public.restaurants r on r.id = s.restaurant_id
   where s.id = p_session_id;
$$;

create or replace function app_private.parcel_json(p_parcel_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select app_private.parcel_json_base(p_parcel_id)
         || jsonb_build_object('invoice', app_private.invoice_json(
              p.invoice_no, p.invoice_at,
              coalesce(p.inv_gst, r.gst_registered),
              case when p.invoice_no is null then case when r.gst_registered then r.gstin end else p.inv_gstin end,
              coalesce(p.inv_tax_percent, r.tax_percent),
              case when p.invoice_no is null then r.address else p.inv_address end,
              case when p.invoice_no is null then r.phone else p.inv_phone end,
              (select coalesce(sum(x.tax_total), 0) from public.parcel_rounds x
                where x.parcel_id = p.id and x.status = 'paid'),
              (select jsonb_agg(jsonb_build_object('method', y.method, 'amount', y.amount) order by y.method)
                 from (select coalesce(x.pay_method, 'upi') as method, sum(x.total) as amount
                         from public.parcel_rounds x
                        where x.parcel_id = p.id and x.status = 'paid' group by 1) y)))
         || jsonb_build_object('coupon', (
              select app_private.coupon_info(x.coupon_id, x.coupon_discount, x.coupon_note,
                       case when x.coupon_id is not null and x.coupon_discount = 0
                            then greatest(0, (select c.min_bill from public.coupons c where c.id = x.coupon_id) - x.subtotal)
                       end) || jsonb_build_object('round_id', x.id)
                from public.parcel_rounds x
               where x.parcel_id = p.id and (x.coupon_id is not null or x.coupon_note is not null)
                 and x.status in ('pending', 'accepted', 'paid')
               order by x.round_no desc limit 1))
         || jsonb_build_object('coupon_paid', (
              select coalesce(sum(x.coupon_discount), 0) from public.parcel_rounds x
               where x.parcel_id = p.id and x.status = 'paid'))
    from public.parcels p join public.restaurants r on r.id = p.restaurant_id
   where p.id = p_parcel_id;
$$;

-- ---------------------------------------------------------------------
-- Guest: offers on the menu (polled; nothing secret in here)
-- ---------------------------------------------------------------------
create or replace function public.customer_offers(p_qr_token text, p_kind text)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  v_rest uuid;
begin
  if p_qr_token is null or char_length(p_qr_token) not between 20 and 64 or p_kind not in ('table', 'parcel') then
    return '[]'::jsonb;
  end if;
  if p_kind = 'table' then
    select t.restaurant_id into v_rest from public.tables t where t.qr_token = p_qr_token and t.is_active;
  else
    select r.id into v_rest from public.restaurants r where r.parcel_qr_token = p_qr_token;
  end if;
  if v_rest is null or not app_private.restaurant_feature_on(v_rest, 'coupons') then
    return '[]'::jsonb;
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'name', c.name, 'emoji', c.emoji, 'kind', c.kind, 'value', c.value,
             'max_discount', c.max_discount, 'min_bill', c.min_bill, 'ends_at', c.ends_at,
             'code', case when c.show_code then c.code end) order by c.ends_at)
      from (select * from public.coupons x
             where x.restaurant_id = v_rest and x.is_active
               and now() between x.starts_at and x.ends_at
               and x.scope in ('both', p_kind)
             order by x.ends_at limit 3) c), '[]'::jsonb);
end;
$$;

-- too many wrong codes from this phone in 10 minutes?
create or replace function app_private.coupon_tries_left(p_rest uuid, p_uid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select count(*) from public.coupon_attempts a
           where a.device_user_id = p_uid and a.restaurant_id = p_rest
             and a.created_at > now() - interval '10 minutes') < 8;
$$;

-- Guest, table bill: apply a code. Returns {ok} or {ok:false, error} (so wrong tries are saved).
create or replace function public.customer_apply_coupon(p_qr_token text, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_table   public.tables;
  v_session public.table_sessions;
  v_coupon  public.coupons;
  v_code    text := upper(btrim(coalesce(p_code, '')));
  v_check   jsonb;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  select * into v_table from public.tables t where t.qr_token = p_qr_token;
  if not found or p_qr_token is null then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  if not app_private.restaurant_feature_on(v_table.restaurant_id, 'coupons') then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.blocked_devices b
              where b.restaurant_id = v_table.restaurant_id and b.device_user_id = v_uid) then
    raise exception 'DEVICE_BLOCKED' using errcode = 'P0001';
  end if;
  if not app_private.coupon_tries_left(v_table.restaurant_id, v_uid) then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY_TRIES');
  end if;

  v_session := app_private.session_for_device(v_table.id, v_uid, true);
  if v_session.id is null then
    raise exception 'NO_ACTIVE_SESSION' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.discounts d where d.session_id = v_session.id and d.removed_at is null) then
    return jsonb_build_object('ok', false, 'error', 'COUPON_NOT_WITH_DISCOUNT');
  end if;

  select * into v_coupon from public.coupons c
   where c.restaurant_id = v_table.restaurant_id and c.code = v_code
   for update;                                  -- one apply at a time per coupon (use limits)
  if not found or v_code !~ '^[A-Z0-9]{4,15}$' then
    insert into public.coupon_attempts (restaurant_id, device_user_id) values (v_table.restaurant_id, v_uid);
    return jsonb_build_object('ok', false, 'error', 'COUPON_INVALID');
  end if;

  v_session := app_private.recalculate_session_total(v_session.id);
  v_check := app_private.coupon_discount(v_coupon.id, 'table',
                                         v_session.subtotal - (v_session.discount_total - v_session.coupon_discount),
                                         v_uid, v_session.id, null);
  if not (v_check ->> 'ok')::boolean then
    insert into public.coupon_attempts (restaurant_id, device_user_id) values (v_table.restaurant_id, v_uid);
    return jsonb_build_object('ok', false, 'error', v_check ->> 'reason');
  end if;

  update public.table_sessions s
     set coupon_id = v_coupon.id, coupon_device = v_uid, coupon_note = null
   where s.id = v_session.id;
  v_session := app_private.recalculate_session_total(v_session.id);
  perform app_private.audit(v_session.restaurant_id, 'coupon_applied', 'table_sessions', v_session.id::text,
                            null, jsonb_build_object('code', v_coupon.code, 'discount', v_session.coupon_discount));
  return jsonb_build_object('ok', true, 'discount', v_session.coupon_discount,
                            'grand_total', v_session.grand_total);
end;
$$;

create or replace function public.customer_remove_coupon(p_qr_token text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_table   public.tables;
  v_session public.table_sessions;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  select * into v_table from public.tables t where t.qr_token = p_qr_token;
  if not found or p_qr_token is null then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  v_session := app_private.session_for_device(v_table.id, v_uid, true);
  if v_session.id is null then
    raise exception 'NO_ACTIVE_SESSION' using errcode = 'P0001';
  end if;
  update public.table_sessions s
     set coupon_id = null, coupon_device = null, coupon_note = null, coupon_discount = 0
   where s.id = v_session.id;
  v_session := app_private.recalculate_session_total(v_session.id);
  return jsonb_build_object('ok', true, 'grand_total', v_session.grand_total);
end;
$$;

-- Guest, parcel: apply a code to my parcel order that is not paid yet.
create or replace function public.customer_apply_parcel_coupon(p_qr_token text, p_code text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_rest   public.restaurants;
  v_parcel uuid;
  v_round  public.parcel_rounds;
  v_coupon public.coupons;
  v_code   text := upper(btrim(coalesce(p_code, '')));
  v_check  jsonb;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  select * into v_rest from public.restaurants r where r.parcel_qr_token = p_qr_token;
  if not found or p_qr_token is null then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  if not app_private.restaurant_feature_on(v_rest.id, 'coupons') then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.blocked_devices b where b.restaurant_id = v_rest.id and b.device_user_id = v_uid) then
    raise exception 'DEVICE_BLOCKED' using errcode = 'P0001';
  end if;
  if not app_private.coupon_tries_left(v_rest.id, v_uid) then
    return jsonb_build_object('ok', false, 'error', 'TOO_MANY_TRIES');
  end if;

  v_parcel := app_private.my_live_parcel(v_rest.id, v_uid);
  select * into v_round from public.parcel_rounds r
   where r.parcel_id = v_parcel and r.status in ('pending', 'accepted')
   order by r.round_no desc limit 1 for update;
  if not found then
    raise exception 'NO_ACTIVE_SESSION' using errcode = 'P0001';
  end if;

  select * into v_coupon from public.coupons c
   where c.restaurant_id = v_rest.id and c.code = v_code for update;
  if not found or v_code !~ '^[A-Z0-9]{4,15}$' then
    insert into public.coupon_attempts (restaurant_id, device_user_id) values (v_rest.id, v_uid);
    return jsonb_build_object('ok', false, 'error', 'COUPON_INVALID');
  end if;
  v_check := app_private.coupon_discount(v_coupon.id, 'parcel', v_round.subtotal, v_uid, null, v_round.id);
  if not (v_check ->> 'ok')::boolean then
    insert into public.coupon_attempts (restaurant_id, device_user_id) values (v_rest.id, v_uid);
    return jsonb_build_object('ok', false, 'error', v_check ->> 'reason');
  end if;

  update public.parcel_rounds r set coupon_id = v_coupon.id, coupon_device = v_uid, coupon_note = null
   where r.id = v_round.id;
  v_round := app_private.parcel_round_recalc(v_round.id);
  perform app_private.audit(v_rest.id, 'coupon_applied', 'parcel_rounds', v_round.id::text,
                            null, jsonb_build_object('code', v_coupon.code, 'discount', v_round.coupon_discount));
  return jsonb_build_object('ok', true, 'discount', v_round.coupon_discount, 'total', v_round.total);
end;
$$;

create or replace function public.customer_remove_parcel_coupon(p_qr_token text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_rest   uuid;
  v_round  uuid;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = 'P0001';
  end if;
  select r.id into v_rest from public.restaurants r where r.parcel_qr_token = p_qr_token;
  if v_rest is null then
    raise exception 'QR_INVALID' using errcode = 'P0001';
  end if;
  select r.id into v_round from public.parcel_rounds r
   where r.parcel_id = app_private.my_live_parcel(v_rest, v_uid) and r.status in ('pending', 'accepted')
   order by r.round_no desc limit 1;
  if v_round is null then
    raise exception 'NO_ACTIVE_SESSION' using errcode = 'P0001';
  end if;
  update public.parcel_rounds r set coupon_id = null, coupon_device = null, coupon_note = null where r.id = v_round;
  perform app_private.parcel_round_recalc(v_round);
  return jsonb_build_object('ok', true);
end;
$$;

-- ---------------------------------------------------------------------
-- Owner
-- ---------------------------------------------------------------------
-- re-work every unpaid bill / parcel order that uses this coupon (after an edit or switch-off)
create or replace function app_private.coupon_refresh_open(p_coupon_id uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  for v_id in select s.id from public.table_sessions s
               where s.coupon_id = p_coupon_id and s.status in ('open', 'bill_requested', 'at_counter') loop
    perform app_private.recalculate_session_total(v_id);
  end loop;
  for v_id in select r.id from public.parcel_rounds r
               where r.coupon_id = p_coupon_id and r.status in ('pending', 'accepted') loop
    perform app_private.parcel_round_recalc(v_id);
  end loop;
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
     or coalesce(p_per_device, 1) not between 1 and 20 then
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

create or replace function public.owner_set_coupon_active(p_coupon_id uuid, p_on boolean)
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
  if p_on and not app_private.restaurant_feature_on(v_rest, 'coupons') then
    raise exception 'FEATURE_OFF' using errcode = 'P0001';
  end if;
  update public.coupons c set is_active = p_on, updated_at = now() where c.id = p_coupon_id;
  perform app_private.coupon_refresh_open(p_coupon_id);   -- off → removed from unpaid bills now
  perform app_private.audit(v_rest, case when p_on then 'coupon_on' else 'coupon_off' end,
                            'coupons', p_coupon_id::text, null, null);
  return jsonb_build_object('id', p_coupon_id, 'is_active', p_on);
end;
$$;

-- list + how often each was used (paid bills only) and how much discount it gave
create or replace function public.owner_coupons(p_restaurant_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
begin
  perform app_private.require_staff(p_restaurant_id, 'any');
  return coalesce((
    select jsonb_agg(to_jsonb(c) || jsonb_build_object(
             'used', (select count(*) from public.table_sessions s where s.coupon_id = c.id and s.status = 'paid')
                   + (select count(*) from public.parcel_rounds r where r.coupon_id = c.id and r.status = 'paid'),
             'given', (select coalesce(sum(s.coupon_discount), 0) from public.table_sessions s
                        where s.coupon_id = c.id and s.status = 'paid')
                    + (select coalesce(sum(r.coupon_discount), 0) from public.parcel_rounds r
                        where r.coupon_id = c.id and r.status = 'paid'))
           order by c.is_active desc, c.ends_at desc)
      from public.coupons c where c.restaurant_id = p_restaurant_id), '[]'::jsonb);
end;
$$;

-- staff: take a guest's coupon off a bill (e.g. to give an owner discount instead)
create or replace function public.owner_remove_coupon(p_session_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_session public.table_sessions;
begin
  v_session := app_private.lock_session_for_staff(p_session_id, 'discount');
  if v_session.status not in ('open', 'bill_requested', 'at_counter') then
    raise exception 'SESSION_CLOSED' using errcode = 'P0001';
  end if;
  update public.table_sessions s
     set coupon_id = null, coupon_device = null, coupon_note = null, coupon_discount = 0
   where s.id = v_session.id;
  v_session := app_private.recalculate_session_total(v_session.id);
  perform app_private.audit(v_session.restaurant_id, 'coupon_removed', 'table_sessions', v_session.id::text, null, null);
  return jsonb_build_object('grand_total', v_session.grand_total);
end;
$$;

-- ---------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------
revoke execute on function app_private.coupon_discount(uuid, text, numeric, uuid, uuid, uuid) from public, anon, authenticated;
revoke execute on function app_private.parcel_round_recalc(uuid) from public, anon, authenticated;
revoke execute on function app_private.coupon_info(uuid, numeric, text, numeric) from public, anon, authenticated;
revoke execute on function app_private.coupon_tries_left(uuid, uuid) from public, anon, authenticated;
revoke execute on function app_private.coupon_refresh_open(uuid) from public, anon, authenticated;
revoke execute on function public.owner_parcel_decide(uuid, boolean, text) from public, anon;
revoke execute on function public.owner_parcel_paid(uuid, integer, text) from public, anon;
revoke execute on function public.customer_offers(text, text) from public, anon;
revoke execute on function public.customer_apply_coupon(text, text) from public, anon;
revoke execute on function public.customer_remove_coupon(text) from public, anon;
revoke execute on function public.customer_apply_parcel_coupon(text, text) from public, anon;
revoke execute on function public.customer_remove_parcel_coupon(text) from public, anon;
revoke execute on function public.owner_save_coupon(uuid, uuid, text, text, text, text, numeric, numeric, numeric, text, timestamptz, timestamptz, integer, integer, boolean, boolean) from public, anon;
revoke execute on function public.owner_set_coupon_active(uuid, boolean) from public, anon;
revoke execute on function public.owner_coupons(uuid) from public, anon;
revoke execute on function public.owner_remove_coupon(uuid) from public, anon;
grant execute on function public.owner_parcel_decide(uuid, boolean, text) to authenticated;
grant execute on function public.owner_parcel_paid(uuid, integer, text) to authenticated;
grant execute on function public.customer_offers(text, text) to authenticated;
grant execute on function public.customer_apply_coupon(text, text) to authenticated;
grant execute on function public.customer_remove_coupon(text) to authenticated;
grant execute on function public.customer_apply_parcel_coupon(text, text) to authenticated;
grant execute on function public.customer_remove_parcel_coupon(text) to authenticated;
grant execute on function public.owner_save_coupon(uuid, uuid, text, text, text, text, numeric, numeric, numeric, text, timestamptz, timestamptz, integer, integer, boolean, boolean) to authenticated;
grant execute on function public.owner_set_coupon_active(uuid, boolean) to authenticated;
grant execute on function public.owner_coupons(uuid) to authenticated;
grant execute on function public.owner_remove_coupon(uuid) to authenticated;
