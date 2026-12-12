-- Separate one-tap switches: table orders (accepting_orders) and parcel orders (parcel_accepting_orders).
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
select tests.new_customer('c0000000-0000-4000-a000-000000000021');
-- owner1 ...002 + staff1 ...003 (Spice Garden), owner2 ...004 (Chai Point)

select plan(14);

select ok(not has_function_privilege('anon', 'public.owner_set_parcel_accepting(boolean)', 'EXECUTE'),
          'anon cannot use the parcel switch');

select tests.act_as('00000000-0000-4000-a000-000000000002');
insert into tests.vars select 'qr', public.owner_parcel_qr(false) ->> 'qr_token';
select is((public.owner_live_parcels() ->> 'accepting')::boolean, true, 'parcel ordering is on by default');
reset role;

-- ---------- parcel OFF, tables still ON ----------
select tests.act_as('00000000-0000-4000-a000-000000000003');
select is((public.owner_set_parcel_accepting(false) ->> 'parcel_accepting_orders')::boolean, false,
          'staff close parcel orders with one call');
select is((public.owner_live_parcels() ->> 'accepting')::boolean, false, 'board shows parcel ordering off');
reset role;
select ok(exists (select 1 from public.audit_log where restaurant_id = '10000000-0000-4000-a000-000000000001'
                   and action = 'parcel_closed'), 'closing parcels is written to the audit log');

select tests.act_as('c0000000-0000-4000-a000-000000000021');
select is((public.customer_get_parcel(tests.v('qr')) ->> 'ordering_status'), 'shop_closed',
          'parcel guest sees ordering closed');
select throws_ok(format($$ select public.customer_parcel_order(%L,
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'psw-000000001') $$, tests.v('qr')),
  'P0001', 'SHOP_CLOSED', 'a parcel order is refused while parcels are off');
select is((public.customer_get_table('demo-spice-garden-table-02') ->> 'ordering_status'), 'open',
          'tables keep taking orders when only parcels are off');
reset role;

-- ---------- tables OFF, parcel ON ----------
select tests.act_as('00000000-0000-4000-a000-000000000003');
select lives_ok($$ select public.owner_set_parcel_accepting(true) $$, 'one tap opens parcels again');
select lives_ok($$ select public.owner_set_accepting(false) $$, 'staff close table orders');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000021');
select is((public.customer_get_table('demo-spice-garden-table-02') ->> 'ordering_status'), 'shop_closed',
          'table guest sees ordering closed');
select is((public.customer_get_parcel(tests.v('qr')) ->> 'ordering_status'), 'open',
          'parcels keep taking orders when only tables are off');
select ok((public.customer_parcel_order(tests.v('qr'),
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'psw-000000002') -> 'parcel' ->> 'token_no') is not null,
  'a parcel order works while tables are closed');
reset role;

-- ---------- another restaurant cannot touch it ----------
select tests.act_as('00000000-0000-4000-a000-000000000004');
select public.owner_set_parcel_accepting(false);
reset role;
select is((select parcel_accepting_orders from public.restaurants where id = '10000000-0000-4000-a000-000000000001'),
          true, 'owner of another shop only changes their own switch');

select * from finish();
rollback;
