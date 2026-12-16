-- Festival coupons: the database decides every discount; switched off / used up / spam is refused.
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create table tests.vars (k text primary key, v text);
grant all on tests.vars to anon, authenticated, service_role;
create function tests.v(p_k text) returns text language sql as $$ select v from tests.vars where k = p_k $$;
create function tests.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
insert into auth.users (id, email, is_anonymous, aud, role) values
  ('c0000000-0000-4000-a000-000000000001', null, true, 'authenticated', 'authenticated'),
  ('c0000000-0000-4000-a000-000000000002', null, true, 'authenticated', 'authenticated');

-- owner makes DIWALI20: 20% up to ₹100, bill ₹300+, tables and parcels, 1 per phone
select tests.act_as('00000000-0000-4000-a000-000000000002');
insert into tests.vars select 'cp', public.owner_save_coupon('10000000-0000-4000-a000-000000000001', null,
  'Diwali Dhamaka', '🪔', 'diwali20', 'percent', 20, 100, 300, 'both',
  now() - interval '1 hour', now() + interval '1 day', 50, 1, true, true) ->> 'id';
reset role;
select is((public.customer_offers('demo-spice-garden-table-01', 'table') -> 0 ->> 'code'), 'DIWALI20',
          'a running offer shows on the menu');

-- guest orders 2 x Dal Makhani (440), owner accepts
select tests.act_as('c0000000-0000-4000-a000-000000000001');
insert into tests.vars select 'o1', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":2}]', 'cp-key-00000001', 'Guest') ->> 'order_id';
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('o1')::uuid, 'accept');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is(public.customer_apply_coupon('demo-spice-garden-table-01', 'FREE100') ->> 'error', 'COUPON_INVALID',
          'a wrong code is refused');
select is((public.customer_apply_coupon('demo-spice-garden-table-01', 'diwali20') ->> 'discount')::numeric, 88.00,
          '20% of 440 = 88 (the phone only sends the code)');
reset role;
insert into tests.vars select 's1', id from public.table_sessions where coupon_id = tests.v('cp')::uuid;
select is((select grand_total from public.table_sessions where id = tests.v('s1')::uuid), 370.00,
          'GST on 352 and round off: 370');

select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok(format($$ select public.owner_add_discount(%L, 'flat', 10, 'extra please') $$, tests.v('s1')),
                 'P0001', 'COUPON_APPLIED', 'owner discount never stacks on a coupon');
select public.owner_set_coupon_active(tests.v('cp')::uuid, false);
reset role;
select is((select coupon_note from public.table_sessions where id = tests.v('s1')::uuid), 'OFFER_ENDED',
          'switching the offer off takes it off the unpaid bill at once');
select is((select grand_total from public.table_sessions where id = tests.v('s1')::uuid), 462.00,
          'full price again');
select is(public.customer_offers('demo-spice-garden-table-01', 'table'), '[]'::jsonb, 'and the menu banner is gone');

select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_set_coupon_active(tests.v('cp')::uuid, true);
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select public.customer_apply_coupon('demo-spice-garden-table-01', 'DIWALI20');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_mark_paid(tests.v('s1')::uuid, '[{"method":"cash","amount":370}]') ->> 'status'), 'paid',
          'bill paid with the coupon');
select is((public.owner_coupons('10000000-0000-4000-a000-000000000001') -> 0 ->> 'used')::int, 1, 'used once');
reset role;

-- same phone, another table: 1 per phone
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select public.customer_place_order('demo-spice-garden-table-02',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":2}]', 'cp-key-00000002', 'Guest');
select is(public.customer_apply_coupon('demo-spice-garden-table-02', 'DIWALI20') ->> 'error', 'COUPON_ALREADY_USED',
          'one use per phone');
reset role;

-- owner switches "once per phone" off: regular customers can use it again
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_set_coupon_once(tests.v('cp')::uuid, false);
reset role;
select is((select per_device from public.coupons where id = tests.v('cp')::uuid), 0, 'once-per-phone switched off');
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_apply_coupon('demo-spice-garden-table-02', 'DIWALI20') ->> 'ok')::boolean, true,
          'same phone can use it again when the switch is off');
reset role;
-- switch back on: the second use comes off the unpaid bill at once
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_set_coupon_once(tests.v('cp')::uuid, true);
reset role;
select is((select coupon_note from public.table_sessions s
            join public.tables t on t.id = s.table_id
           where t.qr_token = 'demo-spice-garden-table-02' and s.status = 'open'), 'COUPON_ALREADY_USED',
          'switching it back on removes the repeat use from the unpaid bill');
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select count(public.customer_apply_coupon('demo-spice-garden-table-02', 'NOPE' || g)) from generate_series(1, 8) g;
select is(public.customer_apply_coupon('demo-spice-garden-table-02', 'DIWALI20') ->> 'error', 'TOO_MANY_TRIES',
          'guessing codes makes the phone wait');
reset role;

-- a guest cannot touch coupon numbers or see the coupon list
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select throws_ok($$ update public.table_sessions set coupon_discount = 999 $$, '42501', null,
                 'guest cannot write the bill');
select is((select count(*) from public.coupons), 0::bigint, 'guest cannot read coupons');
select throws_ok(format($$ select public.owner_set_coupon_active(%L, false) $$, tests.v('cp')), 'P0001', 'NOT_ALLOWED',
                 'guest cannot switch offers');
select throws_ok(format($$ select public.owner_set_coupon_once(%L, false) $$, tests.v('cp')), 'P0001', 'NOT_ALLOWED',
                 'guest cannot change the per-phone rule');
reset role;

-- Basic plan: coupons are off
update public.restaurants set plan_id = 'basic' where id = '10000000-0000-4000-a000-000000000001';
select app_private.recompute_plan('10000000-0000-4000-a000-000000000001');
select is(public.customer_offers('demo-spice-garden-table-01', 'table'), '[]'::jsonb, 'no coupons on Basic');

select * from finish();
rollback;
