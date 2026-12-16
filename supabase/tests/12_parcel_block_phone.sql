-- Parcel customer left without paying → owner blocks that phone (same list as table guests).
begin;
create extension if not exists pgtap with schema extensions;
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
grant execute on all functions in schema tests to anon, authenticated, service_role;
select tests.new_customer('c0000000-0000-4000-a000-000000000031');
-- owner1 ...002 + staff1 ...003 (Spice Garden), owner2 ...004 (Chai Point)

select plan(10);

select ok(not has_function_privilege('anon', 'public.owner_block_parcel_device(uuid, text)', 'EXECUTE'),
          'anon cannot block a phone');

select tests.act_as('00000000-0000-4000-a000-000000000002');
insert into tests.vars select 'qr', public.owner_parcel_qr(false) ->> 'qr_token';
reset role;

-- guest orders a parcel
select tests.act_as('c0000000-0000-4000-a000-000000000031');
insert into tests.vars select 'parcel', public.customer_parcel_order(tests.v('qr'),
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'pbp-000000001') -> 'parcel' ->> 'id';
reset role;
select ok(tests.v('parcel') is not null, 'parcel guest placed an order');

-- another shop cannot block this phone
select tests.act_as('00000000-0000-4000-a000-000000000004');
select throws_ok(format($$ select public.owner_block_parcel_device(%L, 'x') $$, tests.v('parcel')),
  'P0001', null, 'owner of another shop cannot block this parcel phone');
reset role;

-- staff: customer left → close parcel + block phone
select tests.act_as('00000000-0000-4000-a000-000000000003');
select lives_ok(format($$ select public.owner_parcel_status(%L, 'closed') $$, tests.v('parcel')),
  'staff close the unpaid parcel');
select is((public.owner_block_parcel_device(tests.v('parcel')::uuid, 'Customer left / not paid') ->> 'blocked')::boolean,
  true, 'staff block the parcel phone');
select lives_ok(format($$ select public.owner_block_parcel_device(%L, 'again') $$, tests.v('parcel')),
  'blocking twice is harmless');
reset role;

select is((select count(*)::int from public.blocked_devices
            where restaurant_id = '10000000-0000-4000-a000-000000000001'
              and device_user_id = 'c0000000-0000-4000-a000-000000000031'), 1,
          'phone is on the same Blocked phones list as table guests');
select ok(exists (select 1 from public.audit_log where restaurant_id = '10000000-0000-4000-a000-000000000001'
                   and action = 'device_blocked'), 'blocking is written to the audit log');

-- blocked phone cannot order again: parcel or table
select tests.act_as('c0000000-0000-4000-a000-000000000031');
select throws_ok(format($$ select public.customer_parcel_order(%L,
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'pbp-000000002') $$, tests.v('qr')),
  'P0001', 'DEVICE_BLOCKED', 'blocked phone cannot order another parcel');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'pbp-000000003', 'Guest') $$,
  'P0001', null, 'blocked phone cannot order at a table either');
reset role;

select * from finish();
rollback;
