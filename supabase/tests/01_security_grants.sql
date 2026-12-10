-- Security baseline: RLS, grants, isolation between restaurants, history protection.
begin;
create extension if not exists pgtap with schema extensions;

-- ---------- test helpers (rolled back at the end) ----------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create table tests.vars (k text primary key, v text);
grant all on tests.vars to anon, authenticated, service_role;
create function tests.v(p_k text) returns text language sql as $$ select v from tests.vars where k = p_k $$;
create function tests.new_customer(p_id uuid) returns uuid language sql as $$
  insert into auth.users (id, email, is_anonymous, aud, role) values (p_id, null, true, 'authenticated', 'authenticated') returning id $$;
create function tests.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function tests.act_as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
-- people from seed.sql
--   admin  00000000-0000-4000-a000-000000000001   owner1 ...002   staff1 ...003   owner2 ...004
--   restaurant 1 = 10000000-...001 (Spice Garden), restaurant 2 = 10000000-...002 (Chai Point)
select tests.new_customer('c0000000-0000-4000-a000-000000000001');

select plan(29);

-- ---------- structure ----------
select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
  0, 'RLS is enabled on every table in public');

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
      and (has_table_privilege('anon', c.oid, 'SELECT') or has_table_privilege('anon', c.oid, 'INSERT')
        or has_table_privilege('anon', c.oid, 'UPDATE') or has_table_privilege('anon', c.oid, 'DELETE'))),
  0, 'anon has no privilege on any table');

select is(
  (select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and has_table_privilege('authenticated', c.oid, 'DELETE')),
  0, 'authenticated cannot DELETE from any table');

select is(
  (select count(*)::int from unnest(array['table_sessions','orders','order_items','payments','discounts',
                                          'session_devices','blocked_devices','audit_log','staff','platform_admins']) t
    where has_table_privilege('authenticated', 'public.' || t, 'INSERT')
       or has_table_privilege('authenticated', 'public.' || t, 'UPDATE')),
  0, 'authenticated cannot write orders, bills, payments, staff or audit tables directly');

select is(
  (select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')),
  array['customer_get_table'], 'anon can execute ONLY customer_get_table');

select ok(not has_function_privilege('authenticated', 'public.admin_create_restaurant(text,text,uuid,integer)', 'EXECUTE'),
  'only service_role can call admin_create_restaurant');

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'app_private') and p.prosecdef
      and not coalesce(p.proconfig, '{}') @> array['search_path=""']),
  0, 'every SECURITY DEFINER function pins search_path to empty');

select is(
  (select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app_private' and has_function_privilege('anon', p.oid, 'EXECUTE')),
  0, 'anon cannot execute any private helper');

-- ---------- anon ----------
select tests.act_as_anon();
select throws_ok($$ select * from public.restaurants $$, '42501', null, 'anon cannot read restaurants');
select throws_ok($$ select * from public.orders $$, '42501', null, 'anon cannot read orders');
reset role;

-- ---------- a customer phone (anonymous user, not staff) ----------
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((select count(*)::int from public.restaurants), 0, 'customer sees no restaurant rows directly');
select is((select count(*)::int from public.menu_items), 0, 'customer sees no menu rows directly (menu comes via RPC)');
select is((select count(*)::int from public.staff), 0, 'customer sees no staff rows');
select throws_ok($$ insert into public.orders (restaurant_id, session_id, round_no, device_user_id, idempotency_key)
                    values ('10000000-0000-4000-a000-000000000001', gen_random_uuid(), 1, auth.uid(), 'abcdefgh1') $$,
                 '42501', null, 'customer cannot insert an order directly');
reset role;

-- ---------- owner 1 (Spice Garden) ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((select count(*)::int from public.restaurants), 1, 'owner sees exactly one restaurant');
select is((select count(*)::int from public.menu_items where restaurant_id = '10000000-0000-4000-a000-000000000002'),
          0, 'owner 1 cannot see restaurant 2 menu');
update public.restaurants set name = 'Hacked' where id = '10000000-0000-4000-a000-000000000002';
select throws_ok($$ insert into public.categories (restaurant_id, name)
                    values ('10000000-0000-4000-a000-000000000002', 'Injected') $$,
                 '42501', null, 'owner 1 cannot add a category to restaurant 2');
select throws_ok($$ update public.restaurants set is_active = false where id = '10000000-0000-4000-a000-000000000001' $$,
                 '42501', null, 'owner cannot change is_active (admin only)');
select throws_ok($$ update public.tables set qr_token = 'aaaaaaaaaaaaaaaaaaaaaaaa'
                    where restaurant_id = '10000000-0000-4000-a000-000000000001' $$,
                 '42501', null, 'owner cannot set a QR token by hand');
select throws_ok($$ insert into public.menu_items (restaurant_id, category_id, name, price)
                    values ('10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000011', 'Cross link', 10) $$,
                 '23503', null, 'an item cannot point to another restaurant''s category');
select throws_ok($$ delete from public.menu_items where id = '30000000-0000-4000-a000-000000000001' $$,
                 '42501', null, 'owner cannot hard-delete menu items');
update public.menu_items set price = 250 where id = '30000000-0000-4000-a000-000000000001';
reset role;
select is((select name from public.restaurants where id = '10000000-0000-4000-a000-000000000002'),
          'Chai Point Corner', 'owner 1 could not rename restaurant 2 (RLS silently matched zero rows)');
select ok((select count(*) from public.audit_log where entity = 'menu_items' and action = 'update'
            and entity_id = '30000000-0000-4000-a000-000000000001'
            and actor_id = '00000000-0000-4000-a000-000000000002') = 1,
          'owner price change is written to the audit log with the owner as actor');

-- ---------- staff (not owner) ----------
select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok($$ insert into public.categories (restaurant_id, name)
                    values ('10000000-0000-4000-a000-000000000001', 'Staff cat') $$,
                 '42501', null, 'staff cannot edit the menu');
select is((select count(*)::int from public.audit_log), 0, 'staff cannot read the audit log');
reset role;

-- ---------- owner 2 and admin ----------
select tests.act_as('00000000-0000-4000-a000-000000000004');
select throws_ok($$ select public.admin_set_restaurant_status('10000000-0000-4000-a000-000000000001', false) $$,
                 'P0001', 'NOT_ALLOWED', 'an owner cannot use admin functions');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000001');
select is((select count(*)::int from public.restaurants), 2, 'platform admin sees all restaurants');
reset role;

-- ---------- history protection (even for the database owner) ----------
select throws_ok($$ delete from public.audit_log $$, 'P0001', 'DELETE_NOT_ALLOWED', 'audit log rows cannot be deleted');
select throws_ok($$ insert into public.table_sessions (restaurant_id, table_id, bill_no)
                    select restaurant_id, id, 900 + number from public.tables
                     where restaurant_id = '10000000-0000-4000-a000-000000000001' and number = 1
                    union all
                    select restaurant_id, id, 950 + number from public.tables
                     where restaurant_id = '10000000-0000-4000-a000-000000000001' and number = 1 $$,
                 '23505', null, 'database refuses two open sessions on one table');

select * from finish();
rollback;
