-- Kitchen ticket print: admin switch 'kot' + cancelled orders on the live board.
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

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
  ('c0000000-0000-4000-a000-000000000061', null, true, 'authenticated', 'authenticated');
-- admin ...001, owner ...002, staff ...003 (Spice Garden)

-- ---------- plans ----------
select is((select (features ->> 'kot')::boolean from public.plans where id = 'basic'), false, 'Basic: ticket print is off');
select ok((select bool_and(not (features ? 'kot')) from public.plans where id in ('standard', 'premium')),
          'Standard and Premium: on');

-- ---------- admin switch, one restaurant ----------
update public.restaurants set plan_id = 'basic', feature_overrides = '{}'::jsonb
 where id = '10000000-0000-4000-a000-000000000001';
select app_private.recompute_plan('10000000-0000-4000-a000-000000000001');
select is((select (features ->> 'kot')::boolean from public.restaurants where id = '10000000-0000-4000-a000-000000000001'),
          false, 'a Basic restaurant does not have it');
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok($$ select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'kot', true) $$,
  'P0001', 'NOT_ALLOWED', 'an owner cannot give it to themselves');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000001');
select is((public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'kot', true) ->> 'kot')::boolean, true,
          'the admin can give it to one Basic restaurant');
reset role;
select is((select features ? 'kot' from public.restaurants where id = '10000000-0000-4000-a000-000000000001'), false,
          'the restaurant row now says on');
select tests.act_as('00000000-0000-4000-a000-000000000001');
select lives_ok($$ select public.admin_save_plan('basic', 699, 6990, 8,
  '{"parcel":true,"call_waiter":true,"wifi":true,"reviews":true,"coupons":true,"kot":false}'::jsonb) $$,
  'a plan can be saved with the new switch');
reset role;
select is((select features ? 'kot' from public.restaurants where id = '10000000-0000-4000-a000-000000000001'), false,
          'the restaurant''s own switch wins over its plan');

-- ---------- cancelled after accept ----------
select tests.act_as('c0000000-0000-4000-a000-000000000061');
insert into tests.vars select 'o', public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000004","qty":2}]', 'kot-key-000001', 'Karan') ->> 'order_id';
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('o')::uuid, 'accept');
select is(jsonb_array_length(public.owner_live_board() -> 'kitchen_cancelled'), 0, 'nothing cancelled yet');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000061');
select public.customer_request_cancel(tests.v('o')::uuid, 'changed_plan');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_cancel(tests.v('o')::uuid, true);
insert into tests.vars select 'c', (public.owner_live_board() -> 'kitchen_cancelled' -> 0)::text;
select is(tests.v('c')::jsonb ->> 'id', tests.v('o'), 'an allowed cancel is sent to the kitchen device');
select ok((tests.v('c')::jsonb ->> 'token_no') is not null
          and (tests.v('c')::jsonb -> 'items' -> 0 ->> 'qty')::int = 2, 'with its token and what not to make');
reset role;

-- ---------- grants ----------
select ok(not has_function_privilege('anon', 'public.owner_live_board()', 'EXECUTE'), 'anon cannot read the board');
select ok(not has_function_privilege('authenticated', 'app_private.owner_live_board_pre31()', 'EXECUTE'),
          'the old board function cannot be called directly');

select * from finish();
rollback;
