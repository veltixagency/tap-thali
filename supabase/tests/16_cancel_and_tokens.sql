-- Cancel with a reason (table + parcel) and daily table tokens G-1, G-2 … given on accept.
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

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
  ('c0000000-0000-4000-a000-000000000031', null, true, 'authenticated', 'authenticated'),
  ('c0000000-0000-4000-a000-000000000032', null, true, 'authenticated', 'authenticated'),
  ('c0000000-0000-4000-a000-000000000033', null, true, 'authenticated', 'authenticated');
-- owner ...002, staff ...003 (Spice Garden)

-- ---------- name is required on table orders ----------
select tests.act_as('c0000000-0000-4000-a000-000000000031');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1}]', 'tk-key-000001') $$,
  'P0001', 'NAME_REQUIRED', 'a table order needs a name');
select throws_ok($$ select public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1}]', 'tk-key-000002', '   ') $$,
  'P0001', 'NAME_REQUIRED', 'spaces are not a name');
insert into tests.vars select 'a1', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1}]', 'tk-key-000003', 'Riya') ->> 'order_id';
reset role;
select is((select token_no from public.orders where id = tests.v('a1')::uuid), null::integer,
          'no token while the order waits');

-- ---------- token on accept: T-1, then T-2 on another table ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('a1')::uuid, 'accept');
reset role;
select is((select token_no from public.orders where id = tests.v('a1')::uuid), 1, 'first accepted table order of the day is T-1');

select tests.act_as('c0000000-0000-4000-a000-000000000032');
insert into tests.vars select 'b1', public.customer_place_order('demo-spice-garden-table-02',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":2}]', 'tk-key-000004', 'Aman') ->> 'order_id';
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000003');
select public.owner_decide_order(tests.v('b1')::uuid, 'accept');
select is((select (k ->> 'token_no')::int from jsonb_array_elements(public.owner_live_board() -> 'kitchen') k
            where k ->> 'id' = tests.v('b1')), 2, 'next one is T-2 and the kitchen list shows it');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000032');
select is((public.customer_get_my_session('demo-spice-garden-table-02') -> 'session' -> 'rounds' -> 0 ->> 'token_no')::int, 2,
          'the guest sees their token on the phone');
reset role;

-- a new day starts again at T-1 (move today's tokens to yesterday)
update public.restaurants set table_token_day = table_token_day - 1 where id = '10000000-0000-4000-a000-000000000001';
update public.orders set token_day = token_day - 1 where token_no is not null;
select tests.act_as('c0000000-0000-4000-a000-000000000031');
insert into tests.vars select 'a2', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1}]', 'tk-key-000005', 'Riya') ->> 'order_id';
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('a2')::uuid, 'accept');
reset role;
select is((select token_no from public.orders where id = tests.v('a2')::uuid), 1, 'tokens start from T-1 every day');

-- the day changes at 5 in the morning: a counter that already has a later date goes on, never back to G-1
update public.restaurants set table_token_last = 7, table_token_day = (now() at time zone 'Asia/Kolkata')::date + 1
 where id = '10000000-0000-4000-a000-000000000001';
select tests.act_as('c0000000-0000-4000-a000-000000000033');
insert into tests.vars select 'night', public.customer_place_order('demo-spice-garden-table-03',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1}]', 'tk-key-0000c1', 'Zoya') ->> 'order_id';
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('night')::uuid, 'accept');
reset role;
select is((select token_no from public.orders where id = tests.v('night')::uuid), 8, 'the token count does not go back in the night');

-- ---------- cancel before accept: reason required ----------
select tests.act_as('c0000000-0000-4000-a000-000000000033');
insert into tests.vars select 'c1', public.customer_place_order('demo-spice-garden-table-03',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":1}]', 'tk-key-000006', 'Neha') ->> 'order_id';
select throws_ok(format($$ select public.customer_cancel_pending_order(%L, null) $$, tests.v('c1')),
                 'P0001', 'CANCEL_REASON_REQUIRED', 'cancel needs a reason');
select throws_ok(format($$ select public.customer_cancel_pending_order(%L, 'other', '') $$, tests.v('c1')),
                 'P0001', 'CANCEL_REASON_REQUIRED', '"Something else" needs a few words');
select throws_ok(format($$ select public.customer_cancel_pending_order(%L, 'free food') $$, tests.v('c1')),
                 'P0001', 'CANCEL_REASON_REQUIRED', 'only the five reasons are allowed');
select is(public.customer_cancel_pending_order(tests.v('c1')::uuid, 'too_slow') ->> 'status', 'cancelled',
          'cancel with a reason works');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000003');
select is((select g ->> 'reason' from jsonb_array_elements(public.owner_live_board() -> 'guest_cancelled') g
            where g ->> 'id' = tests.v('c1')), 'too_slow', 'staff see the guest cancel and its reason on the board');
reset role;

-- ---------- ask to cancel after accept: reason required ----------
select tests.act_as('c0000000-0000-4000-a000-000000000031');
select throws_ok(format($$ select public.customer_request_cancel(%L, null) $$, tests.v('a1')),
                 'P0001', 'CANCEL_REASON_REQUIRED', 'asking to cancel needs a reason too');
select public.customer_request_cancel(tests.v('a1')::uuid, 'other', 'friend already ordered');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000003');
select is((select c ->> 'note' from jsonb_array_elements(public.owner_live_board() -> 'cancel_requests') c
            where c ->> 'id' = tests.v('a1')), 'friend already ordered', 'the request shows the guest''s words');
reset role;

-- ---------- parcel: ask to cancel after accept, staff allow ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
insert into tests.vars select 'qr', public.owner_parcel_qr(false) ->> 'qr_token';
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000032');
insert into tests.vars select 'p1', public.customer_parcel_order(tests.v('qr'),
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":2}]', 'tk-par-000001', 'Aman') -> 'parcel' -> 'rounds' -> 0 ->> 'id';
select throws_ok(format($$ select public.customer_request_parcel_cancel(%L, 'too_slow') $$, tests.v('p1')),
                 'P0001', 'ORDER_NOT_CANCELLABLE', 'a waiting parcel order is cancelled directly, not asked');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_parcel_decide(tests.v('p1')::uuid, true, null);
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000032');
select is((public.customer_request_parcel_cancel(tests.v('p1')::uuid, 'wrong_item') -> 'rounds' -> 0 ->> 'cancel_reason'),
          'wrong_item', 'an accepted parcel order can ask to cancel');
select throws_ok(format($$ select public.owner_decide_parcel_cancel(%L, true) $$, tests.v('p1')),
                 'P0001', 'NOT_ALLOWED', 'a guest cannot allow their own cancel');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000003');
select is(jsonb_array_length(public.owner_live_board() -> 'parcel_cancel_requests'), 1, 'staff see the parcel request');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_decide_parcel_cancel(tests.v('p1')::uuid, true) -> 'rounds' -> 0 ->> 'status'), 'cancelled',
          'the owner allows it and the round is cancelled');
select is(jsonb_array_length(public.owner_live_board() -> 'parcel_cancel_requests'), 0, 'request leaves the board');
select ok(exists (select 1 from jsonb_array_elements(public.owner_live_board() -> 'guest_cancelled') g
                   where g ->> 'id' = tests.v('p1') and g ->> 'kind' = 'parcel'),
          'the cancelled parcel shows for 10 minutes so the kitchen stops');
reset role;
select is((select p.status from public.parcels p join public.parcel_rounds r on r.parcel_id = p.id
            where r.id = tests.v('p1')::uuid), 'closed', 'a parcel with nothing left closes itself');

-- ---------- analytics ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_cancel_stats((now() at time zone 'Asia/Kolkata')::date, (now() at time zone 'Asia/Kolkata')::date) ->> 'total')::int, 2,
          'Analytics counts today''s guest cancels (table + parcel)');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000031');
select throws_ok($$ select public.owner_cancel_stats(current_date, current_date) $$,
                 'P0001', 'NOT_ALLOWED', 'guests cannot read cancel stats');
reset role;

select * from finish();
rollback;
