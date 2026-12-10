-- Step 3: offline safety (actions applied once, no expiry while the owner is offline),
-- heartbeat, live board, realtime channel permissions, guest Wi-Fi.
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
create function tests.act_as_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

select tests.new_customer('c0000000-0000-4000-a000-000000000001');
select tests.new_customer('c0000000-0000-4000-a000-000000000002');
-- owner1 ...002, staff1 ...003, owner2 ...004

select plan(40);

-- ---------- structure ----------
select has_table('public', 'processed_actions', 'processed_actions table exists');
select ok((select relrowsecurity from pg_class where oid = 'public.processed_actions'::regclass),
          'processed_actions has RLS on');
select ok(not has_table_privilege('authenticated', 'public.processed_actions', 'SELECT')
          and not has_table_privilege('authenticated', 'public.processed_actions', 'INSERT'),
          'apps cannot read or write processed_actions directly');
select ok(not has_function_privilege('authenticated', 'app_private.owner_decide_order_impl(uuid,text,text,uuid[])', 'EXECUTE'),
          'the inner (impl) functions cannot be called directly');
select ok(not has_function_privilege('anon', 'public.owner_heartbeat()', 'EXECUTE')
          and not has_function_privilege('anon', 'public.owner_live_board()', 'EXECUTE'),
          'anon cannot call heartbeat or live board');

-- ---------- customer sees owner_online + guest Wi-Fi ----------
select tests.act_as_anon();
select is((public.customer_get_table('demo-spice-garden-table-02') ->> 'owner_online')::boolean, true,
          'owner counts as online before any heartbeat');
select is((public.customer_get_table('demo-spice-garden-table-02') -> 'guest_wifi' ->> 'name'), 'SpiceGarden-Guest',
          'guest Wi-Fi name is shown to customers');
select is((public.customer_get_table('demo-chai-point-table-01') -> 'guest_wifi'), 'null'::jsonb,
          'no Wi-Fi block when the owner did not set one');
reset role;

-- ---------- heartbeat ----------
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok($$ select public.owner_heartbeat() $$, 'P0001', 'NOT_ALLOWED', 'a customer cannot send a heartbeat');
select throws_ok($$ select public.owner_live_board() $$, 'P0001', 'NOT_ALLOWED', 'a customer cannot read the live board');
reset role;
insert into tests.vars select 'audit_before', count(*)::text from public.audit_log where entity = 'restaurants';
select tests.act_as('00000000-0000-4000-a000-000000000003');
select ok((public.owner_heartbeat() ->> 'pending_count') is not null, 'staff heartbeat works');
reset role;
select ok((select owner_seen_at > now() - interval '5 seconds' from public.restaurants
            where id = '10000000-0000-4000-a000-000000000001'), 'heartbeat updates owner_seen_at');
select is((select count(*)::text from public.audit_log where entity = 'restaurants'), tests.v('audit_before'),
          'heartbeat does not flood the audit log');

-- ---------- order + live board ----------
select tests.act_as('c0000000-0000-4000-a000-000000000001');
insert into tests.vars select 'o1', public.customer_place_order('demo-spice-garden-table-02',
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":2}]', 'offline-key-0001', 'Asha', '<script>alert(1)</script>') ->> 'order_id';
reset role;
insert into tests.vars select 's1', (select session_id::text from public.orders where id = tests.v('o1')::uuid);

select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((select count(*)::int from jsonb_array_elements(public.owner_live_board() -> 'pending') p
            where p ->> 'id' = tests.v('o1')), 1, 'new order appears in the owner live board');
select is((select p ->> 'note' from jsonb_array_elements(public.owner_live_board() -> 'pending') p
            where p ->> 'id' = tests.v('o1')), '<script>alert(1)</script>',
          'note is stored as plain text (the app shows it as text, never HTML)');
select is((select t -> 'session' ->> 'pending_count' from jsonb_array_elements(public.owner_live_board() -> 'tables') t
            where (t ->> 'number')::int = 2), '1', 'table 2 shows 1 waiting order');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000004');
select is((select count(*)::int from jsonb_array_elements(public.owner_live_board() -> 'pending') p
            where p ->> 'id' = tests.v('o1')), 0, 'another restaurant''s owner does not see this order');
reset role;

-- ---------- owner offline: order does not expire ----------
update public.restaurants set owner_seen_at = now() - interval '5 minutes'
 where id = '10000000-0000-4000-a000-000000000001';
update public.orders set expires_at = now() - interval '1 second' where id = tests.v('o1')::uuid;

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_get_my_session('demo-spice-garden-table-02') ->> 'owner_online')::boolean, false,
          'customer is told the owner device is offline');
select is((select r ->> 'status' from jsonb_array_elements(
            public.customer_get_my_session('demo-spice-garden-table-02') -> 'session' -> 'rounds') r),
          'pending', 'order stays pending (not expired) while the owner is offline');
reset role;
select ok((select expires_at > now() + interval '9 minutes' from public.orders where id = tests.v('o1')::uuid),
          'its expiry was pushed forward');

-- owner comes back after a long time: heartbeat gives a fresh 10 minutes
update public.orders set expires_at = now() - interval '30 minutes' where id = tests.v('o1')::uuid;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_heartbeat();
reset role;
select ok((select status = 'pending' and expires_at > now() + interval '9 minutes'
             from public.orders where id = tests.v('o1')::uuid),
          'owner back online: waiting order gets a fresh 10 minutes instead of expiring');

-- ---------- same client_action_id applied once ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_decide_order(tests.v('o1')::uuid, 'accept', null, '{}',
            'aaaaaaaa-0000-4000-a000-000000000001') ->> 'status'), 'accepted', 'offline accept arrives: accepted');
select is((public.owner_decide_order(tests.v('o1')::uuid, 'accept', null, '{}',
            'aaaaaaaa-0000-4000-a000-000000000001') ->> 'replayed'), 'true',
          'same action sent again: old result returned, nothing applied twice');
select throws_ok(format($$ select public.owner_decide_order(%L, 'accept') $$, tests.v('o1')),
                 'P0001', 'ORDER_ALREADY_DECIDED', 'a NEW accept (different id) is still refused');
reset role;
select is((select count(*)::int from public.audit_log where action = 'order_accepted' and entity_id = tests.v('o1')),
          1, 'audit log has exactly one accept');
select is((select count(*)::int from public.processed_actions
            where client_action_id = 'aaaaaaaa-0000-4000-a000-000000000001'), 1, 'one processed_actions row');

-- discount twice with the same id = one discount
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_add_discount(tests.v('s1')::uuid, 'flat', 10, 'Late naan', null, 'aaaaaaaa-0000-4000-a000-000000000002');
select public.owner_add_discount(tests.v('s1')::uuid, 'flat', 10, 'Late naan', null, 'aaaaaaaa-0000-4000-a000-000000000002');
reset role;
select is((select count(*)::int from public.discounts where session_id = tests.v('s1')::uuid), 1,
          'discount sent twice is saved once');

-- another user cannot reuse someone else's action id
select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok(format($$ select public.owner_decide_order(%L, 'accept', null, '{}', 'aaaaaaaa-0000-4000-a000-000000000001') $$,
                        tests.v('o1')), 'P0001', 'INPUT_INVALID', 'action id belongs to the person who made it');
reset role;

-- failed action is not recorded, so a retry runs again normally
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_add_discount(%L, 'flat', 99999, 'big', null, 'aaaaaaaa-0000-4000-a000-000000000003') $$,
                        tests.v('s1')), 'P0001', 'DISCOUNT_TOO_LARGE', 'too-big discount refused');
reset role;
select is((select count(*)::int from public.processed_actions
            where client_action_id = 'aaaaaaaa-0000-4000-a000-000000000003'), 0, 'a refused action is not stored as done');

-- ---------- attacks on owner functions ----------
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_decide_order(%L, 'accept') $$, tests.v('o1')),
                 'P0001', 'NOT_ALLOWED', 'a customer phone cannot accept orders');
reset role;
select tests.act_as_anon();
select throws_ok(format($$ select public.owner_decide_order(%L, 'accept') $$, tests.v('o1')),
                 '42501', null, 'a browser with no login cannot even call owner functions');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_regenerate_qr((select id from public.tables
  where restaurant_id = '10000000-0000-4000-a000-000000000001' and number = 3));
reset role;
select tests.act_as_anon();
select throws_ok($$ select public.customer_get_table('demo-spice-garden-table-03') $$, 'P0001', 'QR_INVALID',
                 'old QR stops working after "New QR"');
reset role;

-- ---------- realtime channel permissions ----------
select ok((select count(*) > 0 from realtime.messages where topic = 'session:' || tests.v('s1')),
          'order changes send a ping to the bill''s channel');
select ok((select bool_and(payload::text not like '%Asha%' and payload::text not like '%script%')
             from realtime.messages), 'pings never carry names or notes');
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select ok(app_private.can_listen('session:' || tests.v('s1')), 'the phone that ordered can listen to its bill');
select ok(not app_private.can_listen('restaurant:10000000-0000-4000-a000-000000000001'),
          'a customer cannot listen to the restaurant channel');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select ok(not app_private.can_listen('session:' || tests.v('s1')), 'another phone cannot listen to this bill');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000004');
select ok(not app_private.can_listen('restaurant:10000000-0000-4000-a000-000000000001'),
          'another restaurant''s owner cannot listen');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select ok(app_private.can_listen('restaurant:10000000-0000-4000-a000-000000000001')
          and not app_private.can_listen('garbage-topic'), 'owner listens to own restaurant; junk topics refused');
reset role;

select * from finish();
rollback;
