-- =====================================================================
-- 0022 SEPARATE SWITCHES: TABLE ORDERS / PARCEL ORDERS
-- Before: one switch (restaurants.accepting_orders) stopped tables AND parcels.
-- Now:    accepting_orders        → table QR orders only
--         parcel_accepting_orders → Parcel QR orders only
-- Each is one tap for staff. When a switch is off, guests still see the menu
-- (no add / order buttons) and can still pay / collect what is already running.
-- =====================================================================

alter table public.restaurants
  add column if not exists parcel_accepting_orders boolean not null default true;
-- keep today's behaviour: a shop that is closed right now stays closed for parcels too
update public.restaurants set parcel_accepting_orders = false where not accepting_orders;

-- ---------------------------------------------------------------------
-- Staff: one tap opens / closes Parcel QR ordering
-- ---------------------------------------------------------------------
create or replace function public.owner_set_parcel_accepting(p_open boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_restaurant uuid;
begin
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
  if v_restaurant is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_restaurant, 'any');
  if p_open is null then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  update public.restaurants r set parcel_accepting_orders = p_open where r.id = v_restaurant;
  perform app_private.audit(v_restaurant, case when p_open then 'parcel_opened' else 'parcel_closed' end,
                            'restaurants', v_restaurant::text, null, null);
  return jsonb_build_object('parcel_accepting_orders', p_open);
end;
$$;

-- Kitchen board: + is Parcel ordering on?
create or replace function public.owner_live_parcels()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_restaurant uuid;
begin
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
  if v_restaurant is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  perform app_private.expire_parcel_rounds(v_restaurant);
  return jsonb_build_object(
    'has_qr', (select r.parcel_qr_token is not null from public.restaurants r where r.id = v_restaurant),
    'accepting', (select r.parcel_accepting_orders from public.restaurants r where r.id = v_restaurant),
    'parcels', coalesce((
      select jsonb_agg(app_private.parcel_json(p.id) order by p.created_at)
        from public.parcels p
       where p.restaurant_id = v_restaurant and p.status in ('open', 'ready')
         and p.token_day >= app_private.ist_today() - 1), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------
-- Guest parcel page + parcel order: use the PARCEL switch (same as 0021 otherwise)
-- ---------------------------------------------------------------------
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
                            when not v_rest.parcel_accepting_orders then 'shop_closed'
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
  if not v_rest.parcel_accepting_orders then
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

-- ---------------------------------------------------------------------
-- Permissions (create or replace keeps the old grants; new function needs its own)
-- ---------------------------------------------------------------------
revoke execute on function public.owner_set_parcel_accepting(boolean) from public, anon;
grant execute on function public.owner_set_parcel_accepting(boolean) to authenticated;
