-- Call staff + ratings: who can call, limits, staff-only handling, ratings only after paying.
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
select tests.new_customer('c0000000-0000-4000-a000-000000000009');
-- owner1 ...002 + staff1 ...003 (Spice Garden), owner2 ...004 (Chai Point)

select plan(33);

-- ---------- structure ----------
select ok((select relrowsecurity from pg_class where oid = 'public.service_requests'::regclass), 'RLS on service_requests');
select ok((select relrowsecurity from pg_class where oid = 'public.ratings'::regclass), 'RLS on ratings');
select ok(not has_table_privilege('authenticated', 'public.service_requests', 'INSERT')
          and not has_table_privilege('authenticated', 'public.service_requests', 'UPDATE')
          and not has_table_privilege('authenticated', 'public.ratings', 'INSERT')
          and not has_table_privilege('authenticated', 'public.ratings', 'UPDATE'),
          'nobody writes calls or ratings directly');

-- ---------- calling ----------
select tests.act_as_anon();
select throws_ok($$ select public.customer_call_staff('demo-spice-garden-table-02', 'waiter') $$,
                 '42501', null, 'anon (no phone login) cannot call');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok($$ select public.customer_call_staff('demo-spice-garden-table-02', 'dance') $$,
                 'P0001', 'INPUT_INVALID', 'unknown call type is refused');
select throws_ok($$ select public.customer_call_staff('not-a-real-token-xxxxxxxxxxxx', 'waiter') $$,
                 'P0001', 'QR_INVALID', 'a wrong QR cannot call');
select throws_ok($$ select public.customer_call_staff('demo-spice-garden-table-02', 'waiter', repeat('x', 121)) $$,
                 'P0001', 'INPUT_TOO_LONG', 'note is limited to 120 characters');
insert into tests.vars select 'r1', public.customer_call_staff('demo-spice-garden-table-02', 'water', '  2 glasses  ') -> 'request' ->> 'id';
select is((public.customer_get_my_session('demo-spice-garden-table-02') -> 'call' ->> 'note'), '2 glasses', 'note is trimmed');
select is((public.customer_call_staff('demo-spice-garden-table-02', 'waiter') -> 'request' ->> 'id'), tests.v('r1'),
          'a second tap while a call is open returns the same call');
select is((public.customer_get_my_session('demo-spice-garden-table-02') -> 'call' ->> 'status'), 'open',
          'the phone sees its own open call');
select is((select count(*)::int from public.service_requests), 0, 'a phone cannot read calls from the table');
reset role;

-- another phone at the same table sees nothing of the first phone's call
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select ok((public.customer_get_my_session('demo-spice-garden-table-02') -> 'call') = 'null'::jsonb,
          'another phone does not see someone else''s call');
select throws_ok(format($$ select public.customer_cancel_call(%L) $$, tests.v('r1')), 'P0001', 'NOT_FOUND',
                 'another phone cannot cancel the call');
reset role;

-- ---------- staff handle it ----------
select tests.act_as('00000000-0000-4000-a000-000000000004');
select is(jsonb_array_length(public.owner_live_board() -> 'calls'), 0, 'another restaurant does not see the call');
select throws_ok(format($$ select public.owner_service_request(%L, 'accept') $$, tests.v('r1')), 'P0001', 'NOT_ALLOWED',
                 'another restaurant cannot handle the call');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000003');
select is((public.owner_live_board() -> 'calls' -> 0 ->> 'table_number')::int, 2, 'staff see the call with its table');
select is((public.owner_service_request(tests.v('r1')::uuid, 'accept', 'cccccccc-0000-4000-a000-000000000001') ->> 'status'),
          'accepted', 'any staff member can send someone (accept)');
select is((public.owner_service_request(tests.v('r1')::uuid, 'accept', 'cccccccc-0000-4000-a000-000000000001') ->> 'replayed'),
          'true', 'same offline press sent twice: applied once');
select throws_ok(format($$ select public.owner_service_request(%L, 'shout') $$, tests.v('r1')), 'P0001', 'INPUT_INVALID',
                 'unknown action is refused');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is((public.customer_get_my_session('demo-spice-garden-table-02') -> 'call' ->> 'status'), 'accepted',
          'the guest sees staff is on the way');
select throws_ok(format($$ select public.customer_cancel_call(%L) $$, tests.v('r1')), 'P0001', 'NOT_FOUND',
                 'a call cannot be cancelled once staff is on the way');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000003');
select is((public.owner_service_request(tests.v('r1')::uuid, 'done') ->> 'status'), 'done', 'staff mark it done');
select is(jsonb_array_length(public.owner_live_board() -> 'calls'), 0, 'done calls leave the board');
reset role;

-- ---------- limits ----------
select tests.act_as('c0000000-0000-4000-a000-000000000009');
do $$
begin
  for i in 1..6 loop
    perform public.customer_call_staff('demo-spice-garden-table-03', 'cutlery');
    perform public.customer_cancel_call((public.customer_get_my_session('demo-spice-garden-table-03') -> 'call' ->> 'id')::uuid);
  end loop;
end $$;
select throws_ok($$ select public.customer_call_staff('demo-spice-garden-table-03', 'waiter') $$,
                 'P0001', 'TOO_MANY_CALLS', 'at most 6 calls per phone in 30 minutes');
reset role;
insert into public.blocked_devices (restaurant_id, device_user_id, blocked_by, reason)
values ('10000000-0000-4000-a000-000000000001', 'c0000000-0000-4000-a000-000000000002',
        '00000000-0000-4000-a000-000000000002', 'test');
select tests.act_as('c0000000-0000-4000-a000-000000000002');
select throws_ok($$ select public.customer_call_staff('demo-spice-garden-table-05', 'waiter') $$,
                 'P0001', 'DEVICE_BLOCKED', 'a blocked phone cannot call');
reset role;

-- ---------- ratings ----------
select tests.act_as('c0000000-0000-4000-a000-000000000001');
insert into tests.vars select 'o1', public.customer_place_order('demo-spice-garden-table-02',
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'rate-key-00001', 'Guest') ->> 'order_id';
reset role;
insert into tests.vars select 's1', session_id::text from public.orders where id = tests.v('o1')::uuid;

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok(format($$ select public.customer_rate(%L, 5) $$, tests.v('s1')), 'P0001', 'NOT_PAID_YET',
                 'no rating before the bill is paid');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('o1')::uuid, 'accept');
select public.owner_mark_paid(tests.v('s1')::uuid, '[{"method":"cash","amount":42}]');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000009');
select throws_ok(format($$ select public.customer_rate(%L, 5) $$, tests.v('s1')), 'P0001', 'NOT_FOUND',
                 'a phone that did not order on this bill cannot rate it');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok(format($$ select public.customer_rate(%L, 6) $$, tests.v('s1')), 'P0001', 'INPUT_INVALID',
                 'stars must be 1 to 5');
select is((public.customer_rate(tests.v('s1')::uuid, 4, 'Tasty naan') ->> 'stars')::int, 4, 'guest rates the paid bill');
select is((public.customer_rate(tests.v('s1')::uuid, 5, 'Even better') ->> 'stars')::int, 5,
          'rating again changes it (still one row)');
reset role;
select is((select count(*)::int from public.ratings where session_id = tests.v('s1')::uuid), 1, 'one rating per phone per bill');

select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_ratings(current_date - 1, current_date + 1) ->> 'average')::numeric, 5.00::numeric,
          'owner sees the average rating');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok($$ select public.owner_ratings(current_date, current_date) $$, 'P0001', 'NOT_ALLOWED',
                 'staff cannot open the ratings report (owner only)');
reset role;

select * from finish();
rollback;
