-- Customer ordering rules and attack attempts.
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

-- customers (phones)
select tests.new_customer('c0000000-0000-4000-a000-000000000001');
select tests.new_customer('c0000000-0000-4000-a000-000000000002');
select tests.new_customer('c0000000-0000-4000-a000-000000000003');
select tests.new_customer('c0000000-0000-4000-a000-000000000004');

select plan(37);

-- ---------- menu (no login needed) ----------
select tests.act_as_anon();
select is((public.customer_get_table('demo-spice-garden-table-01') -> 'restaurant' ->> 'name'), 'Spice Garden',
          'anyone with the QR sees the restaurant name');
select is((public.customer_get_table('demo-spice-garden-table-01') ->> 'ordering_status'), 'open',
          'ordering is open on a normal table');
select is(jsonb_array_length(public.customer_get_table('demo-spice-garden-table-01') -> 'menu'), 3,
          'menu has 3 categories');
select ok(public.customer_get_table('demo-spice-garden-table-01')::text not like '%cost_price%',
          'menu never exposes cost price');
select throws_ok($$ select public.customer_get_table('this-token-does-not-exist-123') $$, 'P0001', 'QR_INVALID',
                 'unknown QR token is refused');
select throws_ok($$ select public.customer_get_table('short') $$, 'P0001', 'QR_INVALID', 'malformed token is refused');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-01',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'anon-key-0001', 'Guest') $$,
                 '42501', null, 'not-logged-in browser cannot place orders');
reset role;

-- ---------- customer 1 orders: price tampering is ignored ----------
select tests.act_as('c0000000-0000-4000-a000-000000000001');
insert into tests.vars
select 'o1', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1,"price":1,"line_total":1,
     "options":[{"option_id":"50000000-0000-4000-a000-000000000001","qty":2,"price":0}]}]',
  'c1-key-00000001', 'Ravi', 'less spicy') ->> 'order_id';
reset role;
select is((select line_total from public.order_items where order_id = tests.v('o1')::uuid), 340.00::numeric,
          'line total comes from the database (220 + 2 x 60 = 340), not from the phone');
select is((select status from public.orders where id = tests.v('o1')::uuid), 'pending', 'new round waits for the owner');
select is((select round_no from public.orders where id = tests.v('o1')::uuid), 1, 'first round is round 1');

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_place_order('demo-spice-garden-table-01',
            '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1}]', 'c1-key-00000001', 'Guest') ->> 'order_id'),
          tests.v('o1'), 'same idempotency key returns the same order (double tap safe)');
reset role;
select is((select count(*)::int from public.orders where device_user_id = 'c0000000-0000-4000-a000-000000000001'), 1,
          'double tap created only one order');

select tests.act_as('c0000000-0000-4000-a000-000000000002');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-01',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'c1-key-00000001', 'Guest') $$,
                 'P0001', 'INPUT_INVALID', 'another phone cannot reuse someone else''s idempotency key');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-01',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'c1-key-00000002', 'Guest') $$,
                 'P0001', 'PENDING_ORDER_EXISTS', 'one pending round per phone');
select is((public.customer_get_my_session('demo-spice-garden-table-01') -> 'session' -> 'rounds' -> 0 ->> 'is_mine'), 'true',
          'customer sees own round in the table bill');
reset role;

-- ---------- item / option validation ----------
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"30000000-0000-4000-a000-000000000006","qty":1}]', 'c2-key-00000001', 'Guest') $$,
                 'P0001', 'OPTION_INVALID', 'required choice (spice level) cannot be skipped');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"30000000-0000-4000-a000-000000000006","qty":1,"options":[
                         {"option_id":"50000000-0000-4000-a000-000000000003"},{"option_id":"50000000-0000-4000-a000-000000000004"}]}]',
                      'c2-key-00000002', 'Guest') $$,
                 'P0001', 'OPTION_INVALID', 'cannot pick 2 options in a choose-1 group');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"30000000-0000-4000-a000-000000000001","qty":1,"options":[
                         {"option_id":"50000000-0000-4000-a000-000000000001"}]}]', 'c2-key-00000003', 'Guest') $$,
                 'P0001', 'OPTION_INVALID', 'option of another item is refused');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"30000000-0000-4000-a000-000000000011","qty":1}]', 'c2-key-00000004', 'Guest') $$,
                 'P0001', 'ITEM_UNAVAILABLE', 'item from another restaurant is refused');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":0}]', 'c2-key-00000005', 'Guest') $$,
                 'P0001', 'ITEMS_INVALID', 'qty 0 is refused');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":999}]', 'c2-key-00000006', 'Guest') $$,
                 'P0001', 'ITEMS_INVALID', 'qty 999 is refused');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02', '[]', 'c2-key-00000007', 'Guest') $$,
                 'P0001', 'ITEMS_INVALID', 'empty order is refused');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"1; drop table public.orders;--","qty":1}]', 'c2-key-00000008', 'Guest') $$,
                 'P0001', 'ITEMS_INVALID', 'SQL injection text in an id is just an invalid id');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'c2-key-00000009',
                      null, repeat('x', 201)) $$,
                 'P0001', 'INPUT_TOO_LONG', 'very long note is refused');
reset role;

update public.menu_items set is_available = false where id = '30000000-0000-4000-a000-000000000010';
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-02',
                      '[{"item_id":"30000000-0000-4000-a000-000000000010","qty":1}]', 'c2-key-00000010', 'Guest') $$,
                 'P0001', 'ITEM_UNAVAILABLE', 'out-of-stock item cannot be ordered');

-- ---------- privacy between phones ----------
select is((public.customer_get_my_session('demo-spice-garden-table-01') -> 'session'), 'null'::jsonb,
          'phone 2 cannot see the bill of a table it has not ordered at');
select is((select count(*)::int from public.orders), 0, 'phone 2 cannot read the orders table directly');
select throws_ok(format($$ select public.customer_cancel_pending_order(%L, 'changed_plan') $$, tests.v('o1')),
                 'P0001', 'ORDER_NOT_CANCELLABLE', 'phone 2 cannot cancel phone 1''s order');
reset role;

-- ---------- restaurant / table rules ----------
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select is((public.customer_get_table('demo-chai-point-table-01') ->> 'ordering_status'), 'table_closed',
          'strict mode: closed table shows menu only');
select throws_ok($$ select public.customer_place_order('demo-chai-point-table-01',
                      '[{"item_id":"30000000-0000-4000-a000-000000000011","qty":1}]', 'c2-key-00000011', 'Guest') $$,
                 'P0001', 'TABLE_CLOSED', 'strict mode: cannot order until staff opens the table');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000004');
select public.owner_set_table_open((select id from public.tables where qr_token = 'demo-chai-point-table-01'), true);
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select is((public.customer_place_order('demo-chai-point-table-01',
            '[{"item_id":"30000000-0000-4000-a000-000000000011","qty":2}]', 'c2-key-00000012', 'Guest') ->> 'status'),
          'pending', 'strict mode: order works after staff opens the table');
reset role;

update public.restaurants set is_active = false where id = '10000000-0000-4000-a000-000000000001';
select tests.act_as('c0000000-0000-4000-a000-000000000003');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-03',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'c3-key-00000001', 'Guest') $$,
                 'P0001', 'RESTAURANT_PAUSED', 'suspended restaurant cannot take orders');
reset role;
update public.restaurants set is_active = true where id = '10000000-0000-4000-a000-000000000001';

insert into public.blocked_devices (restaurant_id, device_user_id)
values ('10000000-0000-4000-a000-000000000001', 'c0000000-0000-4000-a000-000000000004');
select tests.act_as('c0000000-0000-4000-a000-000000000004');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-04',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'c4-key-00000001', 'Guest') $$,
                 'P0001', 'DEVICE_BLOCKED', 'blocked phone cannot order');
reset role;

-- ---------- spam limit: 5 rounds per phone per 10 minutes ----------
select tests.act_as('c0000000-0000-4000-a000-000000000003');
do $$
declare i int; v jsonb;
begin
  for i in 1..5 loop
    v := public.customer_place_order('demo-spice-garden-table-03',
           '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'c3-spam-0000000' || i, 'Guest');
    perform public.customer_cancel_pending_order((v ->> 'order_id')::uuid, 'changed_plan');
  end loop;
end $$;
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-03',
                      '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'c3-spam-00000006', 'Guest') $$,
                 'P0001', 'TOO_MANY_ORDERS', '6th round within 10 minutes is refused');
reset role;
select is((select status from public.table_sessions ts join public.tables t on t.id = ts.table_id
            where t.qr_token = 'demo-spice-garden-table-03' order by ts.opened_at desc limit 1),
          'cancelled', 'a table whose only rounds were cancelled becomes free again');

-- ---------- expiry: no answer in 10 minutes ----------
update public.orders set expires_at = now() - interval '1 second' where id = tests.v('o1')::uuid;
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_get_my_session('demo-spice-garden-table-01') -> 'session' -> 'rounds' -> 0 ->> 'status'),
          'expired', 'unanswered round expires after 10 minutes');
reset role;
select is((select count(*)::int from public.table_sessions ts join public.tables t on t.id = ts.table_id
            where t.qr_token = 'demo-spice-garden-table-01' and ts.status in ('open', 'bill_requested')),
          0, 'table is free again after the only round expired');

select * from finish();
rollback;
