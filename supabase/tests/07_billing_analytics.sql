-- Step 4: bill detail, payment idempotency, history, analytics (IST days), cost snapshot.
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
select tests.new_customer('c0000000-0000-4000-a000-000000000001');
select tests.new_customer('c0000000-0000-4000-a000-000000000002');
select tests.new_customer('c0000000-0000-4000-a000-000000000003');
-- owner1 ...002 (Spice Garden, tax 5%), staff1 ...003 (no money rights)

select plan(33);

-- =============== Bill A: table 4 ===============
-- Butter Chicken 320 (cost 150) + Butter Naan x2 = 80 (cost 12 each); flat ₹20 discount
select tests.act_as('c0000000-0000-4000-a000-000000000001');
insert into tests.vars select 'a1', public.customer_place_order('demo-spice-garden-table-04',
  '[{"item_id":"30000000-0000-4000-a000-000000000005","qty":1},{"item_id":"30000000-0000-4000-a000-000000000008","qty":2}]',
  'bill-a-key-0001', 'Guest') ->> 'order_id';
reset role;
insert into tests.vars select 'sa', session_id::text from public.orders where id = tests.v('a1')::uuid;
select is((select cost_snapshot from public.order_items where order_id = tests.v('a1')::uuid
            and menu_item_id = '30000000-0000-4000-a000-000000000005'), 150.00::numeric,
          'cost price is frozen on the order line');
update public.menu_items set cost_price = 999 where id = '30000000-0000-4000-a000-000000000005';
select is((select cost_snapshot from public.order_items where order_id = tests.v('a1')::uuid
            and menu_item_id = '30000000-0000-4000-a000-000000000005'), 150.00::numeric,
          'changing cost price later does not change old orders');

select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('a1')::uuid, 'accept');
select public.owner_add_discount(tests.v('sa')::uuid, 'flat', 20, 'Waited long');
reset role;
select results_eq(format($$ select subtotal, discount_total, tax_total, grand_total from public.table_sessions where id = %L $$, tests.v('sa')),
  $$ values (400.00::numeric(10,2), 20.00::numeric(10,2), 19.00::numeric(10,2), 399.00::numeric(10,2)) $$,
  'bill A: 400 − 20 + 5% tax of 380 (19) = 399');

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_request_bill('demo-spice-garden-table-04') -> 'session' ->> 'status'), 'bill_requested',
          'customer asks for the bill');
select is((public.customer_get_my_session('demo-spice-garden-table-04') -> 'session' -> 'upi' ->> 'amount')::numeric, 399.00::numeric,
          'UPI block has the exact amount');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"cash","amount":399}]') $$, tests.v('sa')),
                 'P0001', 'NOT_ALLOWED', 'staff without payment right cannot mark paid');
select ok((public.owner_history(current_date - 400, current_date - 399)) = '[]'::jsonb, 'staff can open history');
select throws_ok($$ select public.owner_analytics(current_date, current_date) $$, 'P0001', 'NOT_ALLOWED',
                 'staff cannot see analytics (money totals are owner only)');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"upi","amount":300},{"method":"cash","amount":90}]') $$, tests.v('sa')),
                 'P0001', 'PAYMENT_TOTAL_MISMATCH', 'split that does not add up is refused');
select is((public.owner_mark_paid(tests.v('sa')::uuid, '[{"method":"cash","amount":399}]', 'bbbbbbbb-0000-4000-a000-000000000001') ->> 'status'),
          'paid', 'payment done');
select is((public.owner_mark_paid(tests.v('sa')::uuid, '[{"method":"cash","amount":399}]', 'bbbbbbbb-0000-4000-a000-000000000001') ->> 'replayed'),
          'true', 'same offline payment sent twice: applied once');
select throws_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"cash","amount":399}]') $$, tests.v('sa')),
                 'P0001', 'SESSION_CLOSED', 'a second, different payment on a paid bill is refused');
select is((public.owner_get_session(tests.v('sa')::uuid) -> 'payments' -> 0 ->> 'amount')::numeric, 399.00::numeric,
          'bill detail shows the payment');
select ok((public.owner_get_session(tests.v('sa')::uuid) ->> 'undo_until') is not null, 'bill detail shows the undo deadline');
reset role;
select is((select count(*)::int from public.payments where session_id = tests.v('sa')::uuid), 1, 'exactly one payment row');
select is((select is_open from public.tables where restaurant_id = '10000000-0000-4000-a000-000000000001' and number = 4),
          false, 'table is free again');

-- paid bill is final for the customer
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_get_my_session('demo-spice-garden-table-04') -> 'session' ->> 'status'), 'paid',
          'customer sees Paid');
select throws_ok($$ select public.customer_request_bill('demo-spice-garden-table-04') $$, 'P0001', 'NO_ACTIVE_SESSION',
                 'customer cannot act on a paid bill');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select is((public.customer_get_my_session('demo-spice-garden-table-04') ->> 'table_has_active_session')::boolean, false,
          'next customer at that table starts fresh');
reset role;

-- =============== Bill B: table 5 ===============
-- Dal Makhani 220 (cost 80) + Paneer Tikka 240 not served; split UPI 200 + cash 31
select tests.act_as('c0000000-0000-4000-a000-000000000002');
insert into tests.vars select 'b1', public.customer_place_order('demo-spice-garden-table-05',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1},{"item_id":"30000000-0000-4000-a000-000000000001","qty":1}]',
  'bill-b-key-0001', 'Guest') ->> 'order_id';
reset role;
insert into tests.vars select 'sb', session_id::text from public.orders where id = tests.v('b1')::uuid;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('b1')::uuid, 'accept');
select public.owner_mark_item((select id from public.order_items where order_id = tests.v('b1')::uuid
                                 and menu_item_id = '30000000-0000-4000-a000-000000000001'), 'not_served');
select is((public.owner_mark_paid(tests.v('sb')::uuid, '[{"method":"upi","amount":200},{"method":"cash","amount":31}]') ->> 'grand_total')::numeric,
          231.00::numeric, 'bill B: 220 + 11 tax = 231, split UPI + cash');
reset role;

-- =============== table 6: rejected round + closed unpaid ===============
select tests.act_as('c0000000-0000-4000-a000-000000000003');
insert into tests.vars select 'c1', public.customer_place_order('demo-spice-garden-table-06',
  '[{"item_id":"30000000-0000-4000-a000-000000000010","qty":1}]', 'bill-c-key-0001', 'Guest') ->> 'order_id';
reset role;
insert into tests.vars select 'sc', session_id::text from public.orders where id = tests.v('c1')::uuid;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('c1')::uuid, 'accept');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000003');
insert into tests.vars select 'c2', public.customer_place_order('demo-spice-garden-table-06',
  '[{"item_id":"30000000-0000-4000-a000-000000000010","qty":1}]', 'bill-c-key-0002', 'Guest') ->> 'order_id';
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('c2')::uuid, 'reject', 'Duplicate');
select is((public.owner_close_unpaid(tests.v('sc')::uuid, 'Customer left') ->> 'status'), 'unpaid_closed', 'close as unpaid with note');
reset role;

-- =============== put the bills on fixed IST clock times ===============
-- A paid 9 Dec 11:59 PM IST, B paid 10 Dec 12:01 AM IST, C closed 10 Dec noon IST, rejected round 9 Dec
update public.table_sessions set paid_at = '2026-12-09 23:59:00+05:30', closed_at = '2026-12-09 23:59:00+05:30' where id = tests.v('sa')::uuid;
update public.table_sessions set paid_at = '2026-12-10 00:01:00+05:30', closed_at = '2026-12-10 00:01:00+05:30' where id = tests.v('sb')::uuid;
update public.table_sessions set closed_at = '2026-12-10 12:00:00+05:30' where id = tests.v('sc')::uuid;
update public.orders set placed_at = '2026-12-09 20:15:00+05:30' where id in (tests.v('a1')::uuid, tests.v('c2')::uuid);
update public.orders set placed_at = '2026-12-09 23:50:00+05:30' where id = tests.v('b1')::uuid;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_analytics('2026-12-09', '2026-12-09') ->> 'sales')::numeric, 399.00::numeric,
          'bill paid at 11:59 PM IST counts for that day');
select is((public.owner_analytics('2026-12-10', '2026-12-10') ->> 'sales')::numeric, 231.00::numeric,
          'bill paid at 12:01 AM IST counts for the next day');
select is((public.owner_analytics('2026-12-09', '2026-12-09') ->> 'profit')::numeric, 206.00::numeric,
          'profit day 1 = (400 − 20) − (150 + 2×12) = 206');
select is((public.owner_analytics('2026-12-10', '2026-12-10') ->> 'profit')::numeric, 140.00::numeric,
          'profit day 2 = 220 − 80 = 140 (not-served item has no cost)');
select results_eq($$ select (a ->> 'sales')::numeric, (a ->> 'bills')::int, (a ->> 'avg_bill')::numeric,
                            (a ->> 'discounts')::numeric, (a ->> 'tax')::numeric, (a ->> 'unpaid_closes')::int,
                            (a ->> 'unpaid_amount')::numeric, (a ->> 'rejected_orders')::int
                       from public.owner_analytics('2026-12-09', '2026-12-10') a $$,
  $$ values (630.00::numeric, 2, 315.00::numeric, 20.00::numeric, 30.00::numeric, 1, 26.00::numeric, 1) $$,
  'two-day totals match the hand calculation');
select is((public.owner_analytics('2026-12-09', '2026-12-10') -> 'top_items' -> 0 ->> 'name'), 'Butter Naan',
          'top item by quantity');
select is((public.owner_analytics('2026-12-09', '2026-12-10') -> 'by_table' -> 0 ->> 'table_number'), '4',
          'table-wise sales, biggest first');
select is((select (h ->> 'orders')::int from jsonb_array_elements(public.owner_analytics('2026-12-09', '2026-12-10') -> 'hourly') h
            where (h ->> 'hour')::int = 20), 1, 'hourly orders use IST hours (8 PM)');
select is(jsonb_array_length(public.owner_history('2026-12-09', '2026-12-10')), 3, 'history lists paid + unpaid bills');
select is((public.owner_history('2026-12-09', '2026-12-10', 5) -> 0 ->> 'methods'), 'cash+upi', 'table filter + split methods');
select throws_ok($$ select public.owner_history('2026-12-10', '2026-12-01') $$, 'P0001', 'INPUT_INVALID', 'bad date range refused');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok($$ select public.owner_history('2026-12-09', '2026-12-10') $$, 'P0001', 'NOT_ALLOWED',
                 'a customer cannot read history');
reset role;

select * from finish();
rollback;
