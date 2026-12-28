-- Full dinner from the owner's side: decide rounds, bill maths, discounts,
-- payment (atomic), undo/reopen, unpaid close, QR and table management, permissions.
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
create function tests.session_of(p_token text) returns uuid language sql as $$
  select ts.id from public.table_sessions ts join public.tables t on t.id = ts.table_id
   where t.qr_token = p_token order by ts.opened_at desc, ts.bill_no desc limit 1 $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

select tests.new_customer('c0000000-0000-4000-a000-000000000001');
select tests.new_customer('c0000000-0000-4000-a000-000000000002');
select tests.new_customer('c0000000-0000-4000-a000-000000000003');
select tests.new_customer('c0000000-0000-4000-a000-000000000004');
-- people: owner1 ...002, staff1 ...003 (no discount/payment rights), owner2 ...004, admin ...001

select plan(65);

-- =====================================================================
-- Round 1 (phone 1): Dal Makhani + 2 extra garlic naan (340) + Paneer Tikka (240) = 580
-- =====================================================================
select tests.act_as('c0000000-0000-4000-a000-000000000001');
insert into tests.vars select 'r1', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1,"options":[{"option_id":"50000000-0000-4000-a000-000000000001","qty":2}]},
    {"item_id":"30000000-0000-4000-a000-000000000001","qty":1}]', 'flow-key-r1-0001', 'Guest') ->> 'order_id';
select throws_ok($$ select public.customer_request_bill('demo-spice-garden-table-01') $$, 'P0001', 'PENDING_ORDER_EXISTS',
                 'cannot ask for the bill while a round is still pending');
select throws_ok(format($$ select public.owner_decide_order(%L, 'accept') $$, tests.v('r1')), 'P0001', 'NOT_ALLOWED',
                 'a customer cannot accept their own order');
reset role;
insert into tests.vars values ('s1', tests.session_of('demo-spice-garden-table-01')::text);

select tests.act_as('00000000-0000-4000-a000-000000000004');
select throws_ok(format($$ select public.owner_decide_order(%L, 'accept') $$, tests.v('r1')), 'P0001', 'NOT_ALLOWED',
                 'owner of another restaurant cannot accept this order');
select throws_ok(format($$ select public.owner_get_session(%L) $$, tests.v('s1')), 'P0001', 'NOT_ALLOWED',
                 'owner of another restaurant cannot open this bill');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000003');
select is((public.owner_decide_order(tests.v('r1')::uuid, 'accept') ->> 'status'), 'accepted', 'staff can accept a round');
select throws_ok(format($$ select public.owner_decide_order(%L, 'reject', 'late') $$, tests.v('r1')), 'P0001',
                 'ORDER_ALREADY_DECIDED', 'a decided round cannot be decided again');
reset role;
select is((select subtotal from public.table_sessions where id = tests.v('s1')::uuid), 580.00::numeric, 'subtotal 580');
select is((select tax_total from public.table_sessions where id = tests.v('s1')::uuid), 29.00::numeric, '5% tax = 29');
select is((select grand_total from public.table_sessions where id = tests.v('s1')::uuid), 609.00::numeric, 'total 609');

-- =====================================================================
-- Round 2 (same phone): Butter Naan x2 (80) + Garlic Naan (60); garlic naan ran out
-- =====================================================================
select tests.act_as('c0000000-0000-4000-a000-000000000001');
insert into tests.vars select 'r2', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":2},{"item_id":"30000000-0000-4000-a000-000000000009","qty":1}]',
  'flow-key-r2-0001', 'Guest') ->> 'order_id';
reset role;
select is((select session_id::text from public.orders where id = tests.v('r2')::uuid), tests.v('s1'),
          'the next order from the same phone joins its bill');
select is((select round_no from public.orders where id = tests.v('r2')::uuid), 2, 'it is round 2');

select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_decide_order(tests.v('r2')::uuid, 'accept', null,
            array(select id from public.order_items where order_id = tests.v('r2')::uuid
                    and menu_item_id = '30000000-0000-4000-a000-000000000009')) ->> 'status'),
          'accepted', 'owner accepts round 2 without the garlic naan');
reset role;
select is((select status from public.order_items where order_id = tests.v('r2')::uuid
            and menu_item_id = '30000000-0000-4000-a000-000000000009'), 'cancelled', 'removed item is marked cancelled');
select is((select subtotal from public.table_sessions where id = tests.v('s1')::uuid), 660.00::numeric,
          'subtotal 660 (removed item not billed)');

-- =====================================================================
-- Round 3 (phone 1): rejected
-- =====================================================================
select tests.act_as('c0000000-0000-4000-a000-000000000001');
insert into tests.vars select 'r3', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000007","qty":1}]', 'flow-key-r3-0001', 'Guest') ->> 'order_id';
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_decide_order(%L, 'reject', '  ') $$, tests.v('r3')), 'P0001', 'REASON_REQUIRED',
                 'reject needs a reason');
select is((public.owner_decide_order(tests.v('r3')::uuid, 'reject', 'Biryani finished') ->> 'status'), 'rejected',
          'owner rejects with a reason');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((select r ->> 'reject_reason' from jsonb_array_elements(
             public.customer_get_my_session('demo-spice-garden-table-01') -> 'session' -> 'rounds') r
            where (r ->> 'round_no')::int = 3), 'Biryani finished', 'customer sees why the round was rejected');
reset role;
select is((select subtotal from public.table_sessions where id = tests.v('s1')::uuid), 660.00::numeric,
          'rejected round is not billed');

-- =====================================================================
-- Not served + discounts
-- =====================================================================
select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok(format($$ select public.owner_mark_item(%L, 'not_served') $$,
                   (select id from public.order_items where order_id = tests.v('r2')::uuid
                      and menu_item_id = '30000000-0000-4000-a000-000000000008')),
                 'P0001', 'NOT_ALLOWED', 'staff without discount right cannot mark items not served');
select throws_ok(format($$ select public.owner_add_discount(%L, 'percent', 10, 'friend') $$, tests.v('s1')),
                 'P0001', 'NOT_ALLOWED', 'staff without discount right cannot give a discount');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_mark_item((select id from public.order_items where order_id = tests.v('r2')::uuid
                                     and menu_item_id = '30000000-0000-4000-a000-000000000008'), 'not_served')
           ->> 'status'), 'not_served', 'owner marks butter naan as not served');
reset role;
select is((select subtotal from public.table_sessions where id = tests.v('s1')::uuid), 580.00::numeric,
          'not-served item leaves the bill (660 - 80 = 580)');

select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_add_discount(%L, 'flat', 1000, 'too much') $$, tests.v('s1')),
                 'P0001', 'DISCOUNT_TOO_LARGE', 'discount bigger than the bill is refused');
select throws_ok(format($$ select public.owner_add_discount(%L, 'percent', 10, ' ') $$, tests.v('s1')),
                 'P0001', 'REASON_REQUIRED', 'discount needs a reason');
select throws_ok(format($$ select public.owner_add_discount(%L, 'percent', 150, 'silly') $$, tests.v('s1')),
                 'P0001', 'INPUT_INVALID', 'more than 100% is refused');
select is((public.owner_add_discount(tests.v('s1')::uuid, 'percent', 10, 'Late order') ->> 'discount_total')::numeric,
          58.00::numeric, '10% of 580 = 58');
reset role;
select results_eq(
  format($$ select subtotal, discount_total, tax_total, round_off, grand_total
             from public.table_sessions where id = %L $$, tests.v('s1')),
  $$ values (580.00::numeric(10,2), 58.00::numeric(10,2), 26.10::numeric(10,2), -0.10::numeric(10,2), 548.00::numeric(10,2)) $$,
  'bill maths: (580 - 58) = 522, tax 26.10, 548.10 rounded to 548');

-- =====================================================================
-- Customer asks for the bill
-- =====================================================================
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_request_bill('demo-spice-garden-table-01') -> 'session' ->> 'status'), 'bill_requested',
          'customer asks for the bill');
select is((public.customer_get_my_session('demo-spice-garden-table-01') -> 'session' -> 'upi' ->> 'note'),
          'Table 1 - Bill #1', 'UPI note carries table and bill number');
select is((public.customer_get_my_session('demo-spice-garden-table-01') -> 'session' -> 'upi' ->> 'amount')::numeric,
          548.00::numeric, 'UPI amount is the exact bill total');
select ok((public.customer_get_my_session('demo-spice-garden-table-01') -> 'session' -> 'discounts' -> 0 ->> 'reason') is null,
          'customer does not see the internal discount reason');
reset role;

-- =====================================================================
-- Payment
-- =====================================================================
select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"cash","amount":548}]') $$, tests.v('s1')),
                 'P0001', 'NOT_ALLOWED', 'staff without payment right cannot mark paid');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"cash","amount":548}]') $$, tests.v('s1')),
                 'P0001', 'NOT_ALLOWED', 'a customer cannot mark their own bill paid');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"cash","amount":500}]') $$, tests.v('s1')),
                 'P0001', 'PAYMENT_TOTAL_MISMATCH', 'payment must equal the bill');
select throws_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"bitcoin","amount":548}]') $$, tests.v('s1')),
                 'P0001', 'PAYMENT_INVALID', 'unknown payment method is refused');
select is((public.owner_mark_paid(tests.v('s1')::uuid,
            '[{"method":"upi","amount":300},{"method":"cash","amount":248}]') ->> 'status'),
          'paid', 'split payment UPI 300 + cash 248 = 548 is accepted');
reset role;
select is((select status from public.table_sessions where id = tests.v('s1')::uuid), 'paid', 'bill is paid');
select is((select count(*)::int from public.payments where session_id = tests.v('s1')::uuid and reversed_at is null), 2,
          'two payment rows saved');

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_get_my_session('demo-spice-garden-table-01') -> 'session' ->> 'status'), 'paid',
          'customer phone shows Paid');
select throws_ok($$ select public.customer_request_bill('demo-spice-garden-table-01') $$, 'P0001', 'NO_ACTIVE_SESSION',
                 'a paid bill cannot be acted on from the phone');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_add_discount(%L, 'flat', 10, 'after pay') $$, tests.v('s1')),
                 'P0001', 'SESSION_CLOSED', 'a paid bill cannot get new discounts');

-- undo inside 5 minutes, then pay again, then undo after 5 minutes fails
select is((public.owner_undo_payment(tests.v('s1')::uuid) ->> 'status'), 'bill_requested', 'undo within 5 minutes works');
select is((public.owner_mark_paid(tests.v('s1')::uuid, '[{"method":"cash","amount":548}]') ->> 'status'), 'paid',
          'paid again after undo');
reset role;
update public.table_sessions set paid_at = now() - interval '6 minutes' where id = tests.v('s1')::uuid;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_undo_payment(%L) $$, tests.v('s1')), 'P0001', 'UNDO_WINDOW_OVER',
                 'undo is refused after 5 minutes');
select throws_ok(format($$ select public.owner_reopen_bill(%L, '') $$, tests.v('s1')), 'P0001', 'REASON_REQUIRED',
                 'reopen needs a reason');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok(format($$ select public.owner_reopen_bill(%L, 'oops') $$, tests.v('s1')), 'P0001', 'NOT_ALLOWED',
                 'only the owner can reopen a bill');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_reopen_bill(tests.v('s1')::uuid, 'Wrong payment method') ->> 'status'), 'bill_requested',
          'owner reopens the bill');
reset role;

-- =====================================================================
-- Atomic: payment refused while a round is pending; nothing half-saved
-- =====================================================================
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select public.customer_order_more('demo-spice-garden-table-01'); -- the bill was asked: unlock it first
insert into tests.vars select 'r4', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'flow-key-r4-0001', 'Guest') ->> 'order_id';
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"cash","amount":548}]') $$, tests.v('s1')),
                 'P0001', 'PENDING_ORDERS', 'cannot take payment while a round is pending');
reset role;
select is((select count(*)::int from public.payments where session_id = tests.v('s1')::uuid and reversed_at is null), 0,
          'refused payment saved nothing');

-- block the phone that sent round 4, then close the table as unpaid
select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_block_device(tests.v('r4')::uuid, 'prank') ->> 'blocked'), 'true', 'owner blocks a phone');
reset role;
select is((select reject_reason from public.orders where id = tests.v('r4')::uuid), 'Blocked',
          'blocked phone''s pending round is rejected');
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_close_unpaid(%L, '') $$, tests.v('s1')), 'P0001', 'REASON_REQUIRED',
                 'unpaid close needs a note');
select is((public.owner_close_unpaid(tests.v('s1')::uuid, 'Customer left') ->> 'status'), 'unpaid_closed',
          'owner closes the table as unpaid');
reset role;

-- next customer gets a brand new bill
select tests.act_as('c0000000-0000-4000-a000-000000000003');
insert into tests.vars select 's2', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'flow-key-new-0001', 'Guest') ->> 'session_id';
reset role;
select isnt(tests.v('s2'), tests.v('s1'), 'next customer at the same table starts a new bill');
select is((select bill_no from public.table_sessions where id = tests.v('s2')::uuid), 2, 'bill number goes up to 2');

-- =====================================================================
-- Tables and QR
-- =====================================================================
select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok($$ select public.owner_regenerate_qr((select id from public.tables where qr_token = 'demo-spice-garden-table-03')) $$,
                 'P0001', 'NOT_ALLOWED', 'staff cannot regenerate QR codes');
reset role;
insert into tests.vars select 't3', id::text from public.tables where qr_token = 'demo-spice-garden-table-03';
select tests.act_as('00000000-0000-4000-a000-000000000002');
select ok(char_length(public.owner_regenerate_qr(tests.v('t3')::uuid) ->> 'qr_token') >= 20, 'owner regenerates a QR');
select throws_ok($$ select public.customer_get_table('demo-spice-garden-table-03') $$, 'P0001', 'QR_INVALID',
                 'the old QR stops working immediately');
select throws_ok($$ select public.owner_set_table_open((select id from public.tables where qr_token = 'demo-spice-garden-table-01'), false) $$,
                 'P0001', 'TABLE_HAS_OPEN_SESSION', 'cannot close a table that has an open bill');
select is((public.owner_set_table_count('10000000-0000-4000-a000-000000000001', 8) ->> 'active_tables')::int, 8,
          'owner sets 8 tables');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000004');
select public.customer_place_order('demo-spice-garden-table-06',
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'flow-key-t6-0001', 'Guest');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok($$ select public.owner_set_table_count('10000000-0000-4000-a000-000000000001', 4) $$, 'P0001',
                 'TABLE_HAS_OPEN_SESSION', 'cannot remove a table that has an open bill');
reset role;

-- =====================================================================
-- Audit, account, admin
-- =====================================================================
select ok((select count(*) from public.audit_log where restaurant_id = '10000000-0000-4000-a000-000000000001'
            and action in ('payment_done', 'discount_added', 'order_accepted', 'order_rejected',
                           'bill_reopened', 'payment_undone', 'closed_unpaid', 'device_blocked', 'qr_regenerated')) >= 10,
          'every money and security action is in the audit log');

select tests.act_as('00000000-0000-4000-a000-000000000003');
select public.staff_mark_password_changed();
reset role;
select is((select must_change_password from public.staff where user_id = '00000000-0000-4000-a000-000000000003'), false,
          'staff can finish the forced password change for themselves only');

select tests.act_as('00000000-0000-4000-a000-000000000001');
select is((public.admin_set_restaurant_status('10000000-0000-4000-a000-000000000002', false) ->> 'is_active'), 'false',
          'platform admin can suspend a restaurant');
reset role;

-- (the admin-create-owner Edge Function creates the login with email_confirm = true)
insert into auth.users (id, email, aud, role, email_confirmed_at) values ('00000000-0000-4000-a000-000000000099', 'new@owner.test', 'authenticated', 'authenticated', now());
select set_config('role', 'service_role', true);
insert into tests.vars select 'newr', public.admin_create_restaurant('Dosa House', 'dosa-house', '00000000-0000-4000-a000-000000000099', 6) ->> 'restaurant_id';
reset role;
select is((select count(*)::int from public.tables where restaurant_id = tests.v('newr')::uuid), 6,
          'admin flow creates a restaurant with 6 tables and an owner');

select * from finish();
rollback;
