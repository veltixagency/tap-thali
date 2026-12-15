-- Feature switches: only the platform admin changes them; guests get refused when off.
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
select tests.new_customer('c0000000-0000-4000-a000-000000000051');
-- admin ...001, owner1 ...002 (Spice Garden)

select plan(17);

select ok(not has_function_privilege('anon', 'public.admin_set_feature(uuid, text, boolean)', 'EXECUTE'),
          'anon cannot switch features');
select ok(not has_function_privilege('authenticated', 'public.customer_get_table_base(text)', 'EXECUTE'),
          'guests can only reach the checked wrapper, never the old function');

-- default: everything on
update public.restaurants set guest_wifi_name = 'SpiceGuest', guest_wifi_password = 'chai12345',
       google_review_url = 'https://g.page/r/spice/review'
 where id = '10000000-0000-4000-a000-000000000001';
select tests.act_as('c0000000-0000-4000-a000-000000000051');
insert into tests.vars select 'on', public.customer_get_table('demo-spice-garden-table-02')::text;
reset role;
select is((tests.v('on')::jsonb -> 'restaurant' -> 'features' ->> 'parcel')::boolean, true,
          'a restaurant with no switches has every feature on');
select ok(tests.v('on')::jsonb ? 'guest_wifi', 'Wi-Fi card is sent while Wi-Fi is on');

-- owner cannot switch features
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok($$ select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'parcel', false) $$,
  'P0001', 'NOT_ALLOWED', 'an owner cannot switch features');
select throws_ok($$ update public.restaurants set features = '{"parcel": false}'
                    where id = '10000000-0000-4000-a000-000000000001' $$,
  '42501', null, 'an owner cannot write the features column directly');
insert into tests.vars select 'qr', public.owner_parcel_qr(false) ->> 'qr_token';
reset role;

-- admin switches all four off
select tests.act_as('00000000-0000-4000-a000-000000000001');
select throws_ok($$ select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'gst', false) $$,
  'P0001', 'INPUT_INVALID', 'unknown feature names are refused');
select is((public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'parcel', false) ->> 'parcel')::boolean,
          false, 'admin switches parcel off');
select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'call_waiter', false);
select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'wifi', false);
select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'reviews', false);
reset role;
select ok(exists (select 1 from public.audit_log where action = 'feature_off'
                   and restaurant_id = '10000000-0000-4000-a000-000000000001'), 'every switch is in the audit log');

select tests.act_as('c0000000-0000-4000-a000-000000000051');
insert into tests.vars select 'off', public.customer_get_table('demo-spice-garden-table-02')::text;
select ok(not (tests.v('off')::jsonb ? 'guest_wifi'), 'Wi-Fi password is not sent when Wi-Fi is off');
select ok((tests.v('off')::jsonb -> 'restaurant' ->> 'google_review_url') is null
          and (tests.v('off')::jsonb ->> 'google_review_url') is null, 'review link is not sent when reviews are off');
select is((tests.v('off')::jsonb -> 'restaurant' -> 'features' ->> 'call_waiter')::boolean, false,
          'the phone is told call waiter is off');
select throws_ok($$ select public.customer_call_staff('demo-spice-garden-table-02', 'waiter') $$,
  'P0001', 'FEATURE_OFF', 'call waiter is refused by the database');
select is(public.customer_get_parcel(tests.v('qr')) ->> 'ordering_status', 'paused',
          'Parcel QR shows paused when parcel is off');
select throws_ok(format($$ select public.customer_parcel_order(%L,
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'feat-000000001') $$, tests.v('qr')),
  'P0001', 'FEATURE_OFF', 'a parcel order is refused when parcel is off');
reset role;

-- back on
select tests.act_as('00000000-0000-4000-a000-000000000001');
select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'parcel', true);
reset role;
select is((select features from public.restaurants where id = '10000000-0000-4000-a000-000000000001') ? 'parcel',
          false, 'switching on removes the key (missing = on)');
select tests.act_as('c0000000-0000-4000-a000-000000000051');
select isnt(public.customer_get_parcel(tests.v('qr')) ->> 'ordering_status', 'paused',
            'Parcel QR works again once parcel is on');
reset role;

select * from finish();
rollback;
