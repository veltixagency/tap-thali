-- =====================================================================
-- 0002 SECURITY: grants, Row Level Security, audit triggers
--
-- Rules (see CLAUDE.md):
--  * anon gets NOTHING on tables.
--  * authenticated (owners, staff, admins AND anonymous customers) gets only the
--    privileges listed below, and RLS limits every row to the caller's restaurant.
--  * Anonymous customers are not staff, so every staff policy is false for them.
--  * Customers act only through customer_* functions (0003).
-- =====================================================================

-- ---------------------------------------------------------------------
-- Start from zero: remove Supabase's default broad grants.
-- ---------------------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke execute on all functions in schema public from public, anon, authenticated;

-- Future objects created by the migration owner are also locked by default.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon, authenticated;
-- PUBLIC's EXECUTE on new functions is a GLOBAL default; it can only be removed globally.
alter default privileges revoke execute on functions from public;

-- ---------------------------------------------------------------------
-- Identity helpers used by policies (private schema, not exposed by the API).
-- SECURITY DEFINER so they can read staff/platform_admins without recursion.
-- ---------------------------------------------------------------------
create or replace function app_private.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.platform_admins pa where pa.user_id = (select auth.uid()));
$$;

create or replace function app_private.is_staff_of(p_restaurant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.staff s
    where s.restaurant_id = p_restaurant_id and s.user_id = (select auth.uid())
  );
$$;

create or replace function app_private.is_owner_of(p_restaurant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.staff s
    where s.restaurant_id = p_restaurant_id and s.user_id = (select auth.uid()) and s.role = 'owner'
  );
$$;

grant usage on schema app_private to authenticated;
grant execute on function app_private.is_platform_admin() to authenticated;
grant execute on function app_private.is_staff_of(uuid) to authenticated;
grant execute on function app_private.is_owner_of(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Turn on RLS everywhere. (Not FORCE: SECURITY DEFINER functions run as the
-- table owner and do their own checks; service_role bypasses by design.)
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['restaurants','platform_admins','staff','tables','categories','menu_items',
                           'modifier_groups','modifier_options','table_sessions','session_devices',
                           'blocked_devices','orders','order_items','discounts','payments','audit_log']
  loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Privileges for authenticated users (RLS still applies on top).
-- No DELETE anywhere: menu uses soft delete, history is permanent.
-- ---------------------------------------------------------------------
grant select on public.restaurants to authenticated;
grant update (name, logo_url, brand_color, upi_id, upi_payee_name, tax_percent, strict_mode,
              geo_lat, geo_lng, geo_radius_m) on public.restaurants to authenticated;

grant select on public.platform_admins to authenticated;
grant select on public.staff to authenticated;

grant select on public.tables to authenticated;
grant update (label, is_active) on public.tables to authenticated;

grant select on public.categories to authenticated;
grant insert (restaurant_id, name, sort_order, is_active) on public.categories to authenticated;
grant update (name, sort_order, is_active, deleted_at) on public.categories to authenticated;

grant select on public.menu_items to authenticated;
grant insert (restaurant_id, category_id, name, description, price, cost_price, image_url, is_veg,
              is_available, sort_order) on public.menu_items to authenticated;
grant update (category_id, name, description, price, cost_price, image_url, is_veg, is_available,
              sort_order, deleted_at) on public.menu_items to authenticated;

grant select on public.modifier_groups to authenticated;
grant insert (restaurant_id, item_id, name, min_select, max_select, sort_order) on public.modifier_groups to authenticated;
grant update (name, min_select, max_select, sort_order, deleted_at) on public.modifier_groups to authenticated;

grant select on public.modifier_options to authenticated;
grant insert (restaurant_id, group_id, name, price, is_available, sort_order) on public.modifier_options to authenticated;
grant update (name, price, is_available, sort_order, deleted_at) on public.modifier_options to authenticated;

-- Live data: staff can READ; every change goes through owner_* functions.
grant select on public.table_sessions, public.session_devices, public.blocked_devices,
                public.orders, public.order_items, public.discounts, public.payments,
                public.audit_log
  to authenticated;

-- ---------------------------------------------------------------------
-- Policies
-- ---------------------------------------------------------------------
-- restaurants
create policy restaurants_select on public.restaurants for select to authenticated
  using ((select app_private.is_staff_of(id)) or (select app_private.is_platform_admin()));
create policy restaurants_update on public.restaurants for update to authenticated
  using ((select app_private.is_owner_of(id)))
  with check ((select app_private.is_owner_of(id)));

-- platform_admins: an admin can see the admin list; nobody else sees anything.
create policy platform_admins_select on public.platform_admins for select to authenticated
  using ((select app_private.is_platform_admin()));

-- staff: you see your own row and your restaurant's team.
create policy staff_select on public.staff for select to authenticated
  using (user_id = (select auth.uid())
         or (select app_private.is_staff_of(restaurant_id))
         or (select app_private.is_platform_admin()));

-- tables
create policy tables_select on public.tables for select to authenticated
  using ((select app_private.is_staff_of(restaurant_id)) or (select app_private.is_platform_admin()));
create policy tables_update on public.tables for update to authenticated
  using ((select app_private.is_owner_of(restaurant_id)))
  with check ((select app_private.is_owner_of(restaurant_id)));

-- menu tables: staff read, owner writes
do $$
declare t text;
begin
  foreach t in array array['categories','menu_items','modifier_groups','modifier_options']
  loop
    execute format($f$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select app_private.is_staff_of(restaurant_id)) or (select app_private.is_platform_admin()));
      create policy %1$s_insert on public.%1$I for insert to authenticated
        with check ((select app_private.is_owner_of(restaurant_id)));
      create policy %1$s_update on public.%1$I for update to authenticated
        using ((select app_private.is_owner_of(restaurant_id)))
        with check ((select app_private.is_owner_of(restaurant_id)));
    $f$, t);
  end loop;
end $$;

-- live data: staff of the restaurant (and platform admins) can read
do $$
declare t text;
begin
  foreach t in array array['table_sessions','session_devices','blocked_devices','orders',
                           'order_items','discounts','payments']
  loop
    execute format($f$
      create policy %1$s_select on public.%1$I for select to authenticated
        using ((select app_private.is_staff_of(restaurant_id)) or (select app_private.is_platform_admin()));
    $f$, t);
  end loop;
end $$;

-- audit log: owners and platform admins only
create policy audit_log_select on public.audit_log for select to authenticated
  using ((select app_private.is_owner_of(restaurant_id)) or (select app_private.is_platform_admin()));

-- ---------------------------------------------------------------------
-- Audit trail for direct edits (menu, tables, settings).
-- Functions in 0003-0005 write their own, more detailed audit rows.
-- ---------------------------------------------------------------------
create or replace function app_private.audit(
  p_restaurant_id uuid, p_action text, p_entity text, p_entity_id text,
  p_before jsonb default null, p_after jsonb default null)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.audit_log (restaurant_id, actor_id, action, entity, entity_id, before, after)
  values (p_restaurant_id, (select auth.uid()), p_action, p_entity, p_entity_id, p_before, p_after);
$$;

create or replace function app_private.audit_row_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform app_private.audit(new.restaurant_id, 'insert', tg_table_name, new.id::text, null, to_jsonb(new));
    return new;
  else
    perform app_private.audit(new.restaurant_id, 'update', tg_table_name, new.id::text, to_jsonb(old), to_jsonb(new));
    return new;
  end if;
end;
$$;

create or replace function app_private.audit_restaurant_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- last_bill_no changes on every new bill; that is not a settings change.
  if (to_jsonb(old) - 'last_bill_no' - 'updated_at') is distinct from (to_jsonb(new) - 'last_bill_no' - 'updated_at') then
    perform app_private.audit(new.id, 'update', 'restaurants', new.id::text, to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['categories','menu_items','modifier_groups','modifier_options']
  loop
    execute format('create trigger audit_change after insert or update on public.%I
                    for each row execute function app_private.audit_row_change()', t);
  end loop;
end $$;

create trigger audit_change after update of label, is_active on public.tables
  for each row execute function app_private.audit_row_change();
create trigger audit_change after update on public.restaurants
  for each row execute function app_private.audit_restaurant_change();
