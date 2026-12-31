-- Repeat guests: feature switches, join, one visit a day, offers, stamps, bills, messages, privacy, proof.
begin;
create extension if not exists pgtap with schema extensions;
select no_plan();
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create table tests.vars (k text primary key, v text);
grant all on tests.vars to anon, authenticated, service_role;
create function tests.v(p_k text) returns text language sql as $$ select v from tests.vars where k = p_k $$;
create function tests.put(p_k text, p_v text) returns void language sql as
  $$ insert into tests.vars values (p_k, p_v) on conflict (k) do update set v = excluded.v $$;
create function tests.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
insert into auth.users (id, email, is_anonymous, aud, role)
select ('d0000000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid, null, true, 'authenticated', 'authenticated'
  from generate_series(1, 20) n;
create function tests.phone(n integer) returns void language sql as
  $$ select tests.act_as(('d0000000-0000-4000-a000-0000000000' || lpad(n::text, 2, '0'))::uuid) $$;
create function tests.admin() returns void language sql as $$ select tests.act_as('00000000-0000-4000-a000-000000000001') $$;
create function tests.sg_owner() returns void language sql as $$ select tests.act_as('00000000-0000-4000-a000-000000000002') $$;
create function tests.sg_staff() returns void language sql as $$ select tests.act_as('00000000-0000-4000-a000-000000000003') $$;
create function tests.cp_owner() returns void language sql as $$ select tests.act_as('00000000-0000-4000-a000-000000000004') $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
select tests.put('n', (select count(*)::text from public.tables where restaurant_id = '10000000-0000-4000-a000-000000000002' and is_active));
select tests.put('today', app_private.repeat_day()::text);
-- fixed links for the tests; Chai Point = "Repeat only", Spice Garden = ordering + repeat
update public.tables set repeat_token = 'cp-table-' || number where restaurant_id = '10000000-0000-4000-a000-000000000002';
update public.tables set repeat_token = 'sg-table-' || number where restaurant_id = '10000000-0000-4000-a000-000000000001';

-- ============ 1. switches ============
select is((select count(*)::int from public.restaurants where features ? 'repeat'), 0, 'no existing restaurant gets repeat guests by itself');
select ok(app_private.feature_on('{}', 'ordering') and not app_private.feature_on('{}', 'repeat'), 'missing key: ordering on, repeat off');
select tests.sg_owner();
select throws_ok($$ select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'repeat', true) $$, 'P0001', 'NOT_ALLOWED', 'an owner cannot switch the feature on');
select throws_ok($$ select public.owner_repeat_setup() $$, 'P0001', 'FEATURE_OFF', 'without the feature the owner functions refuse');
reset role;
select tests.admin();
select throws_ok($$ select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'ordering', false) $$, 'P0001', 'LAST_FEATURE', 'a restaurant always keeps one of the two');
select is((public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'repeat', true) ->> 'repeat')::boolean, true, 'admin gives Spice Garden repeat guests');
select is((public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'parcel', true) ->> 'parcel')::boolean, true, 'its ordering features stay on');
select is(public.admin_set_plan('10000000-0000-4000-a000-000000000002', 'repeat', 'monthly', 0) -> 'features',
  '{"ordering": false, "repeat": true, "parcel": false, "call_waiter": false, "wifi": false, "reviews": false, "coupons": false, "kot": false}'::jsonb,
  'plan "Repeat only": ordering and its extras off, repeat on');
select is((select count(*)::int from public.tables where restaurant_id = '10000000-0000-4000-a000-000000000002' and is_active), tests.v('n')::int, 'its number of tables stays as it was');
select is(public.admin_save_plan('repeat', 999, 9990, 30, '{"ordering": true, "repeat": false}') -> 'features',
  '{"ordering": false, "repeat": true}'::jsonb, 'the Repeat only plan cannot be turned into something else');
select ok(not (public.admin_save_plan('premium', 1899, 18990, 30, '{"ordering": false}') -> 'features' ? 'ordering'), 'other plans always have ordering');
reset role;
select is((select features ->> 'repeat' from public.restaurants where id = '10000000-0000-4000-a000-000000000001'), 'true', 'a plan save keeps the restaurant''s own switch');

-- ordering off: guests are sent to the offer page and orders are refused by the database
select tests.phone(20);
select is(public.customer_get_table('demo-chai-point-table-01') ->> 'repeat_token', 'cp-table-1', 'menu QR without ordering points to the offer page');
select is(jsonb_array_length(public.customer_get_table('demo-chai-point-table-01') -> 'menu'), 0, 'and sends no menu');
select throws_ok($$ select public.customer_place_order('demo-chai-point-table-01', '[{"item_id":"30000000-0000-4000-a000-000000000011","qty":1}]', 'key-ordering-off-1', 'Asha') $$, 'P0001', null, 'ordering is refused');
reset role;
select is((select count(*)::int from public.orders where restaurant_id = '10000000-0000-4000-a000-000000000002'), 0, 'nothing was saved');

-- ============ 2. policy first ============
select tests.phone(1);
select is(public.customer_repeat_open('cp-table-1') ->> 'state', 'off', 'no guest data is taken before the owner accepted the policy');
select throws_ok($$ select public.customer_repeat_join('cp-table-1', 'Riya', '9812345214', 15, 3, true, true, '1') $$, 'P0001', 'FEATURE_OFF', 'the form is refused too');
reset role;
select tests.sg_staff();
select throws_ok($$ select public.owner_repeat_accept_policy('1') $$, 'P0001', 'NOT_ALLOWED', 'staff cannot accept the policy');
reset role;
select tests.cp_owner();
select throws_ok($$ select public.owner_repeat_today() $$, 'P0001', 'REPEAT_POLICY', 'owner must accept first');
select ok((public.owner_repeat_accept_policy('1') #>> '{settings,policy_accepted_at}') is not null, 'owner accepts: date and time saved');
select is((public.owner_repeat_setup() #>> '{fee,amount}')::int, 999, 'the fee in the policy comes from the plan');
select public.owner_repeat_reward(null, 'Cold Coffee', 120, true);
select public.owner_repeat_reward(null, 'Brownie', 90, true);
select public.owner_repeat_save('{"offer_pct": 10, "offer_min_bill": 300, "offer_max": 100, "offer_days": 30, "visits_needed": 3, "double_on": false}');
select throws_ok($$ select public.owner_repeat_save('{"offer_pct": 95}') $$, 'P0001', 'INPUT_INVALID', 'more than 90% is refused');
select throws_ok($$ select public.owner_repeat_save('{"offer_pct": "abc"}') $$, 'P0001', 'INPUT_INVALID', 'text instead of a number is refused');
select throws_ok($$ select public.owner_repeat_save('{"double_from": "18:00", "double_to": "15:00"}') $$, 'P0001', 'INPUT_INVALID', 'end before start is refused');
select throws_ok($$ select public.owner_repeat_save('{"card_style": "x"}') $$, 'P0001', 'INPUT_INVALID', 'unknown card design is refused');
reset role;
select tests.sg_owner();
select public.owner_repeat_accept_policy('1');
select public.owner_repeat_reward(null, 'Gulab Jamun', 60, true);
reset role;

-- ============ 3. join ============
select tests.phone(1);
select is(public.customer_repeat_open('cp-table-1') ->> 'state', 'ok', 'offer page opens');
select is(public.customer_repeat_open('sg-table-2') ->> 'menu_token', 'demo-spice-garden-table-02', 'with ordering on, the printed offer card opens the menu');
select throws_ok($$ select public.customer_repeat_open('nope-nope-nope') $$, 'P0001', 'QR_INVALID', 'unknown link');
select throws_ok($$ select public.customer_repeat_join('cp-table-1', 'Riya', '9812345214', 15, 3, true, false, '1') $$, 'P0001', 'ADULT_ONLY', 'under 18: nothing is taken');
select throws_ok($$ select public.customer_repeat_join('cp-table-1', 'Riya', '1234567890', 15, 3, true, true, '1') $$, 'P0001', 'PHONE_INVALID', 'not an Indian mobile number');
select throws_ok($$ select public.customer_repeat_join('cp-table-1', '<b>x</b>', '9812345214', 15, 3, true, true, '1') $$, 'P0001', 'NAME_REQUIRED', 'html in the name is refused');
select throws_ok($$ select public.customer_repeat_join('cp-table-1', 'Riya', '9812345214', 31, 2, true, true, '1') $$, 'P0001', 'BIRTHDAY_INVALID', '31 February is refused');
select tests.put('j', public.customer_repeat_join('cp-table-1', ' Riya   Sen ', '9812345214', 15, 3, true, true, '1')::text);
select matches(tests.v('j')::jsonb #>> '{visit,code}', '^T1-[0-9]{2,3}$', 'guest gets a counter code');
select ok(tests.v('j')::jsonb -> 'card' = 'null'::jsonb, 'no card before staff confirm');
select throws_ok($$ select * from public.repeat_guests $$, '42501', null, 'a guest phone cannot read the guest table');
select throws_ok($$ select public.owner_repeat_today() $$, 'P0001', 'NOT_ALLOWED', 'a guest phone cannot call staff functions');
reset role;

-- another phone types the same number
select tests.phone(2);
select tests.put('j2', public.customer_repeat_join('cp-table-2', 'Someone', '9812345214', null, null, false, true, '1')::text);
select ok(tests.v('j2') not like '%Riya%' and tests.v('j2')::jsonb -> 'card' = 'null'::jsonb, 'a known number shows nothing about its guest');
select is((select array_agg(k order by k) from jsonb_object_keys(tests.v('j')::jsonb) k),
          (select array_agg(k order by k) from jsonb_object_keys(tests.v('j2')::jsonb) k), 'the answer looks the same for a new and a known number');
reset role;
select is((select name || wants_offers::text from public.repeat_guests where phone = '9812345214'), 'Riya Sentrue', 'and does not change the guest''s details');

-- ============ 4. staff confirm ============
select tests.sg_owner();
select throws_ok(format($$ select public.owner_repeat_confirm(%L, 500) $$, tests.v('j')::jsonb #>> '{visit,id}'), 'P0001', 'NOT_FOUND', 'another restaurant''s owner cannot confirm it');
select ok(public.owner_repeat_today()::text not like '%Riya%', 'nor see it');
reset role;
select tests.cp_owner();
select is(jsonb_array_length(public.owner_repeat_today() -> 'waiting'), 2, 'both scans are waiting');
select ok(public.owner_repeat_today()::text not like '%9812345214%', 'the counter screen has no phone numbers');
select throws_ok(format($$ select public.owner_repeat_confirm(%L, null) $$, tests.v('j')::jsonb #>> '{visit,id}'), 'P0001', 'BILL_NEEDED', 'bill amount is needed');
select throws_ok(format($$ select public.owner_repeat_confirm(%L, -5) $$, tests.v('j')::jsonb #>> '{visit,id}'), 'P0001', 'BILL_NEEDED', 'a negative bill is refused');
select tests.put('c', public.owner_repeat_confirm((tests.v('j')::jsonb #>> '{visit,id}')::uuid, 480)::text);
select is(tests.v('c')::jsonb ->> 'kind', 'new', 'first visit');
select is((tests.v('c')::jsonb ->> 'discount')::numeric, 0::numeric, 'no discount on the first visit');
select throws_ok(format($$ select public.owner_repeat_confirm(%L, 480) $$, tests.v('j')::jsonb #>> '{visit,id}'), 'P0001', 'REPEAT_EXPIRED', 'a code works once');
select throws_ok(format($$ select public.owner_repeat_confirm(%L, 900) $$, tests.v('j2')::jsonb #>> '{visit,id}'), 'P0001', 'REPEAT_TODAY_DONE', 'the same number cannot count twice in a day');
reset role;
select is((select (offer_from - app_private.repeat_day()) || '/' || (offer_until - app_private.repeat_day()) || '/' || offer_pct from public.repeat_guests where phone = '9812345214'),
          '1/30/10', 'offer starts tomorrow, runs 30 days');
select tests.phone(1);
select is(public.customer_repeat_open('cp-table-1') #>> '{card,name}', 'Riya', 'a confirmed phone sees its card (first name only)');
select ok(public.customer_repeat_open('cp-table-1')::text not like '%9812345214%', 'the number itself is never sent to the phone');
select ok((public.customer_repeat_checkin('cp-table-1') -> 'visit') = 'null'::jsonb, 'no second code on the same day');
reset role;
select tests.phone(2);
select ok(public.customer_repeat_open('cp-table-2') -> 'card' = 'null'::jsonb, 'the phone that only typed the number still sees nothing');
select throws_ok($$ select public.customer_repeat_checkin('cp-table-2') $$, 'P0001', 'NOT_FOUND', 'and cannot check in');
select is(public.customer_repeat_my_data('cp-table-2', 'forget') ->> 'ok', 'true', 'its "delete" only unlinks itself');
reset role;
select is((select name from public.repeat_guests where phone = '9812345214'), 'Riya Sen', 'the real guest is untouched');

-- ============ 5. next day: discount; then stamps; then free ============
create function tests.next_day() returns void language sql as $$
  update public.repeat_visits set visit_day = visit_day - 1, created_at = created_at - interval '1 day', confirmed_at = confirmed_at - interval '1 day' where status <> 'waiting';
  update public.repeat_guests set offer_from = offer_from - 1, offer_until = offer_until - 1, last_visit_at = last_visit_at - interval '1 day', gift_until = gift_until - 1;
  update public.repeat_messages set sent_at = sent_at - interval '1 day';
$$;
create function tests.visit(p_phone integer, p_bill numeric) returns jsonb language plpgsql as $$
declare v jsonb;
begin
  perform tests.next_day();
  perform tests.phone(p_phone);
  v := public.customer_repeat_checkin('cp-table-1');
  perform tests.cp_owner();
  v := public.owner_repeat_confirm((v #>> '{visit,id}')::uuid, p_bill);
  perform set_config('role', 'postgres', true);
  return v;
end $$;
select tests.put('v2', tests.visit(1, 250)::text);
select is((tests.v('v2')::jsonb ->> 'discount')::numeric, 0::numeric, 'bill under the minimum: no discount');
select ok((select offer_until is not null from public.repeat_guests where phone = '9812345214'), 'and the offer is kept for next time');
select tests.put('v3', tests.visit(1, 800)::text);
select is(tests.v('v3')::jsonb ->> 'kind' || (tests.v('v3')::jsonb ->> 'discount'), 'offer80.00', '10% of 800');
select ok((select offer_until is null and stamps = 3 from public.repeat_guests where phone = '9812345214'), 'offer used up; third stamp');
select tests.put('v4', tests.visit(1, 300)::text);
select is(tests.v('v4')::jsonb ->> 'kind' || ' ' || (tests.v('v4')::jsonb ->> 'reward'), 'free Cold Coffee', 'card full: free item');
select is((select stamps from public.repeat_guests where phone = '9812345214'), 0, 'a new card starts empty');
select is((tests.visit(1, 5000)) ->> 'kind', 'stamp', 'no second welcome offer');
select throws_ok($$ insert into public.repeat_visits (restaurant_id, guest_id, source, visit_day, status) select restaurant_id, guest_id, 'scan', visit_day, 'confirmed' from public.repeat_visits where status = 'confirmed' limit 1 $$, '23505', null, 'one visit a day is a database rule');
select throws_ok($$ delete from public.repeat_visits $$, 'P0001', 'DELETE_NOT_ALLOWED', 'the proof cannot be deleted');

-- the cap
update public.repeat_guests set offer_from = app_private.repeat_day(), offer_until = app_private.repeat_day() + 5, offer_pct = 10, offer_min_bill = 300, offer_max = 100, stamps = 0 where phone = '9812345214';
select is((tests.visit(1, 5000) ->> 'discount')::numeric, 100::numeric, 'never more than the owner''s maximum');

-- undo inside 5 minutes puts everything back
select tests.put('g0', (select to_jsonb(g)::text from public.repeat_guests g where phone = '9812345214'));
select tests.put('u', tests.visit(1, 999)::text);
select tests.cp_owner();
select public.owner_repeat_undo((tests.v('u')::jsonb ->> 'id')::uuid);
select is(jsonb_array_length(public.owner_repeat_today() -> 'waiting'), 1, 'undo: the guest waits again');
reset role;
select is((select visits from public.repeat_guests where phone = '9812345214'), (tests.v('g0')::jsonb ->> 'visits')::int, 'undo: visit count is back');
select is((select status from public.repeat_visits where id = (tests.v('u')::jsonb ->> 'id')::uuid), 'undone', 'undo stays in the record');

-- expired codes
select tests.phone(3);
select tests.put('e', public.customer_repeat_join('cp-table-3', 'Imran', '7012345882', null, null, true, true, '1')::text);
reset role;
update public.repeat_visits set expires_at = now() - interval '1 second' where id = (tests.v('e')::jsonb #>> '{visit,id}')::uuid;
select tests.cp_owner();
select throws_ok(format($$ select public.owner_repeat_confirm(%L, 400) $$, tests.v('e')::jsonb #>> '{visit,id}'), 'P0001', 'REPEAT_EXPIRED', 'after 15 minutes the code is dead');
select is((public.owner_repeat_report() ->> 'not_confirmed')::int >= 1, true, 'scans that were never confirmed are counted');
reset role;

-- one claim per phone: another number on a phone that had its welcome offer gets none
select tests.phone(4);
select tests.put('o1', public.customer_repeat_join('cp-table-4', 'Asha', '9000000001', null, null, true, true, '1')::text);
reset role;
select tests.cp_owner(); select public.owner_repeat_confirm((tests.v('o1')::jsonb #>> '{visit,id}')::uuid, 400); reset role;
select ok((select offer_until is not null from public.repeat_guests where phone = '9000000001'), 'first number: offer');
select tests.phone(4);
select public.customer_repeat_my_data('cp-table-4', 'leave');
select tests.put('o2', public.customer_repeat_join('cp-table-4', 'Asha B', '9000000002', null, null, true, true, '1')::text);
reset role;
select tests.cp_owner(); select public.owner_repeat_confirm((tests.v('o2')::jsonb #>> '{visit,id}')::uuid, 400);
select public.owner_repeat_save('{"one_claim": false}'); reset role;
select ok((select offer_until is null from public.repeat_guests where phone = '9000000002'), 'second number on the same phone: no welcome offer');
select is(tests.visit(4, 400) ->> 'kind', 'stamp', 'second number comes again');
select ok((select offer_until is not null from public.repeat_guests where phone = '9000000002'),
          'switch "one per phone" off: every visit gives the next offer');

-- spam limit
select tests.phone(5);
select public.customer_repeat_join('cp-table-5', 'Spam', '900000010' || n, null, null, true, true, '1') from generate_series(1, 6) n;
select throws_ok($$ select public.customer_repeat_join('cp-table-5', 'Spam', '9000000109', null, null, true, true, '1') $$, 'P0001', 'REPEAT_TOO_MANY', 'at most 6 forms a day from one phone');
reset role;

-- table switched off, new link
select tests.cp_owner();
select tests.put('t6', (select id::text from public.tables where restaurant_id = '10000000-0000-4000-a000-000000000002' and number = 6));
select public.owner_repeat_table(tests.v('t6')::uuid, true);
reset role;
select tests.phone(6);
select is(public.customer_repeat_open('cp-table-6') ->> 'state', 'off', 'a switched-off QR shows no offer');
select throws_ok($$ select public.customer_repeat_join('cp-table-6', 'Zoya', '9000000201', null, null, true, true, '1') $$, 'P0001', 'TABLE_INACTIVE', 'and takes no form');
reset role;
select tests.cp_owner(); select public.owner_repeat_table(tests.v('t6')::uuid, false, true); reset role;
select tests.phone(6);
select throws_ok($$ select public.customer_repeat_open('cp-table-6') $$, 'P0001', 'QR_INVALID', 'a new link kills the old card');
reset role;

-- ============ 6. messages ============
create function tests.due(p_phone text) returns text language plpgsql as $$
declare r text;
begin
  perform tests.cp_owner();
  select string_agg(x ->> 'kind', ',') into r from jsonb_array_elements(public.owner_repeat_messages() -> 'due') x where x ->> 'phone' = p_phone;
  perform set_config('role', 'postgres', true);
  return coalesce(r, '-');
end $$;
insert into public.repeat_guests (restaurant_id, phone, name, birth_day, birth_month, wants_offers, consent_version, visits, stamps, last_visit_at) values
  ('10000000-0000-4000-a000-000000000002', '9100000001', 'Neha', extract(day from app_private.repeat_day() + 2)::int, extract(month from app_private.repeat_day() + 2)::int, true, '1', 2, 1, now() - interval '10 days'),
  ('10000000-0000-4000-a000-000000000002', '9100000002', 'Karan', null, null, true, '1', 2, 1, now() - interval '34 days'),
  ('10000000-0000-4000-a000-000000000002', '9100000003', 'Kabir', null, null, true, '1', 2, 2, now() - interval '5 days'),
  ('10000000-0000-4000-a000-000000000002', '9100000004', 'Farah', null, null, false, '1', 2, 2, now() - interval '50 days');
select is(tests.due('9100000001'), 'birthday', 'birthday in 2 days');
select is(tests.due('9100000002'), 'missed', 'not seen for 34 days');
select is(tests.due('9100000003'), 'almost', 'one stamp left');
select is(tests.due('9100000004'), '-', 'no consent: never in the list');
select tests.cp_owner();
select matches(public.owner_repeat_messages()::text, 'Reply STOP', 'every message says how to stop');
select public.owner_repeat_message_sent((select (x ->> 'guest_id')::uuid from jsonb_array_elements(public.owner_repeat_messages() -> 'due') x where x ->> 'phone' = '9100000002'), 'missed');
select public.owner_repeat_message_sent((select (x ->> 'guest_id')::uuid from jsonb_array_elements(public.owner_repeat_messages() -> 'due') x where x ->> 'phone' = '9100000001'), 'birthday');
select public.owner_repeat_festival(null, 'Diwali', tests.v('today')::date + 1, true);
reset role;
select is(tests.due('9100000002'), '-', 'a sent message leaves the list, also when a festival is near (3 quiet days)');
select is((select offer_until - app_private.repeat_day() from public.repeat_guests where phone = '9100000002'), 7, 'the promised 7-day discount is really there');
select ok((select gift_until is not null from public.repeat_guests where phone = '9100000001'), 'the birthday free item too');
select is(tests.due('9100000003'), 'festival', 'festival comes before "1 stamp left"');
-- Karan comes back: the message gets the credit
insert into public.repeat_devices select restaurant_id, 'd0000000-0000-4000-a000-000000000007', id, true from public.repeat_guests where phone = '9100000002';
select is(tests.visit(7, 600) ->> 'discount', '60.00', 'he gets the promised 10%');
select tests.cp_owner();
select is((select (x ->> 'back')::int || '/' || (x ->> 'sales')::numeric::int from jsonb_array_elements(public.owner_repeat_report(tests.v('today')::date) -> 'messages') x where x ->> 'kind' = 'missed'), '1/540', 'report: 1 came back after "we miss you"');
reset role;

-- ============ 7. privacy ============
select tests.sg_staff();
select throws_ok($$ select public.owner_repeat_guests() $$, 'P0001', 'NOT_ALLOWED', 'staff cannot open the guest list');
select throws_ok($$ select public.owner_repeat_messages() $$, 'P0001', 'NOT_ALLOWED', 'staff cannot see phone numbers');
select throws_ok($$ select public.owner_repeat_export() $$, 'P0001', 'NOT_ALLOWED', 'staff cannot download guests');
select throws_ok($$ select phone from public.repeat_guests $$, '42501', null, 'no direct reading, not even for staff');
reset role;
select tests.cp_owner();
select throws_ok($$ select phone from public.repeat_guests $$, '42501', null, 'nor for the owner');
select ok(public.owner_repeat_guests()::text not like '%9812345214%', 'the list shows only the last 3 digits');
select is((public.owner_repeat_guests('9812345214') ->> 'total')::int, 1, 'searching by number works');
select is((public.owner_repeat_guests('%') ->> 'total')::int, 0, 'search signs are plain text');
select ok(public.owner_repeat_export()::text like '%9812345214%', 'the owner can download the own list');
reset role;
select ok(exists (select 1 from public.audit_log where action = 'repeat_guests_downloaded'), 'every download is in the audit log');
select ok(not exists (select 1 from public.audit_log where coalesce(before::text, '') || coalesce(after::text, '') ~ '9812345214|7012345882'), 'the audit log has no phone numbers');
select tests.sg_owner();
select is((public.owner_repeat_guests() ->> 'total')::int, 0, 'another restaurant sees none of these guests');
select throws_ok($$ select public.admin_repeat_report('10000000-0000-4000-a000-000000000002') $$, 'P0001', 'NOT_ALLOWED', 'an owner cannot open the admin report');
reset role;
select tests.admin();
select tests.put('ar', public.admin_repeat_report('10000000-0000-4000-a000-000000000002')::text);
select ok(tests.v('ar') !~ '[6-9][0-9]{9}' and tests.v('ar') like '%214%', 'admin sees the last 3 digits, never a number');
select ok(tests.v('ar') !~ 'birth_|Riya Sen', 'nor a birthday or full name');
select throws_ok($$ select public.owner_repeat_export() $$, 'P0001', 'NOT_ALLOWED', 'admin cannot download guests');
reset role;
-- guest deletes the own details
select tests.phone(1);
select public.customer_repeat_my_data('cp-table-1', 'offers_off');
reset role;
select is((select wants_offers from public.repeat_guests where phone = '9812345214'), false, 'guest stops offers');
select tests.put('gid', (select id::text from public.repeat_guests where phone = '9812345214'));
select tests.phone(1);
select public.customer_repeat_my_data('cp-table-1', 'forget');
select ok(public.customer_repeat_open('cp-table-1') -> 'card' = 'null'::jsonb, 'deleted: no card any more');
reset role;
select is((select name || coalesce(phone, '-') || coalesce(birth_day::text, '-') from public.repeat_guests where id = tests.v('gid')::uuid), 'Removed guest--', 'name, number and birthday are really gone');
select is((select count(*)::int from public.repeat_visits where guest_id = tests.v('gid')::uuid and device_user_id is not null), 0, 'and the phone id');
select ok((select count(*) from public.repeat_visits where guest_id = tests.v('gid')::uuid and status = 'confirmed') > 3, 'the visit numbers stay for the report');
-- clean-up
update public.repeat_guests set last_visit_at = now() - interval '3 years' where phone = '9100000004';
update public.repeat_guests set created_at = now() - interval '9 days' where phone like '90000001%';
select app_private.prune_processed_actions();
select is((select count(*)::int from public.repeat_guests where phone in ('9100000004', '9000000101')), 0, 'old and never-confirmed details are removed by themselves');

-- ============ 8. with Tap Thali ordering ============
create function tests.order_paid(p_phone integer, p_key text, p_qty integer, p_use boolean default false) returns uuid language plpgsql as $$
declare v_o uuid; v_s uuid; v_total numeric;
begin
  perform tests.phone(p_phone);
  perform public.customer_place_order('demo-spice-garden-table-01', format('[{"item_id":"30000000-0000-4000-a000-000000000007","qty":%s}]', p_qty)::jsonb, p_key, 'Dev');
  perform set_config('role', 'postgres', true);
  select id, session_id into v_o, v_s from public.orders where idempotency_key = p_key;
  perform tests.sg_owner();
  perform public.owner_decide_order(v_o, 'accept');
  if p_use then
    perform tests.phone(p_phone);
    perform public.customer_repeat_use('demo-spice-garden-table-01', true);
  end if;
  perform set_config('role', 'postgres', true);
  select grand_total into v_total from public.table_sessions where id = v_s;
  perform tests.sg_owner();
  perform public.owner_mark_paid(v_s, format('[{"method":"cash","amount":%s}]', v_total)::jsonb);
  perform set_config('role', 'postgres', true);
  return v_s;
end $$;
select tests.phone(10);
select throws_ok($$ select public.customer_repeat_join_bill('demo-spice-garden-table-01', 'Dev', '9300000001', 1, 1, true, true, '1') $$, 'P0001', 'NOT_PAID_YET', 'joining on a bill needs a paid bill');
reset role;
select tests.put('s1', tests.order_paid(10, 'repeat-key-0001', 2)::text);
select tests.phone(10);
select ok((public.customer_repeat_bill('demo-spice-garden-table-01') ->> 'join_session_id') = tests.v('s1'), 'after paying the phone may join');
select tests.put('jb', public.customer_repeat_join_bill('demo-spice-garden-table-01', 'Dev', '9300000001', 1, 1, true, true, '1')::text);
select is((tests.v('jb')::jsonb #>> '{card,visits}')::int, 1, 'the paid bill is the first visit');
reset role;
select is((select bill_amount from public.repeat_visits where session_id = tests.v('s1')::uuid), (select grand_total from public.table_sessions where id = tests.v('s1')::uuid), 'with the real bill amount');
-- a second phone pays and types the same number: staff must confirm
select tests.put('s2', tests.order_paid(11, 'repeat-key-0002', 1)::text);
select tests.phone(11);
select tests.put('jb2', public.customer_repeat_join_bill('demo-spice-garden-table-01', 'Dev', '9300000001', 1, 1, true, true, '1')::text);
select ok(tests.v('jb2')::jsonb -> 'card' = 'null'::jsonb and tests.v('jb2')::jsonb #>> '{visit,code}' is not null, 'a known number on a new phone needs staff');
select public.customer_repeat_join_bill('demo-spice-garden-table-01', 'Dev', '9300000001', 1, 1, true, true, '1');
select throws_ok($$ select public.customer_repeat_join_bill('demo-spice-garden-table-01', 'Dev', '9300000009', 1, 1, true, true, '1') $$, 'P0001', 'REPEAT_TOO_MANY', 'one paid bill cannot be used to guess numbers');
reset role;
-- next day: 10% on a running bill, with GST, once
select tests.next_day();
select tests.phone(10);
select public.customer_place_order('demo-spice-garden-table-01', '[{"item_id":"30000000-0000-4000-a000-000000000007","qty":4}]', 'repeat-key-0003', 'Dev');
reset role;
select tests.put('s3', (select session_id::text from public.orders where idempotency_key = 'repeat-key-0003'));
select tests.sg_owner(); select public.owner_decide_order((select id from public.orders where idempotency_key = 'repeat-key-0003'), 'accept'); reset role;
select tests.phone(10);
select is(public.customer_repeat_use('demo-spice-garden-table-01', true) #>> '{used,kind}', 'offer', 'guest uses the 10%');
select public.customer_repeat_use('demo-spice-garden-table-01', true);
reset role;
select is((select discount_total || '/' || tax_total || '/' || grand_total from public.table_sessions where id = tests.v('s3')::uuid), '80.00/36.00/756.00', '800 - 80 = 720, 5% GST on 720, once even after two taps');
select tests.sg_owner();
select public.owner_save_coupon('10000000-0000-4000-a000-000000000001', null, 'Test', '🎉', 'TEST20', 'percent', 20, 100, 0, 'both', now() - interval '1 hour', now() + interval '1 day', null, 1, true, true);
reset role;
select tests.phone(10);
select is(public.customer_apply_coupon('demo-spice-garden-table-01', 'TEST20') ->> 'error', 'COUPON_NOT_WITH_DISCOUNT', 'a coupon never stacks on it');
-- bill grows: the discount follows, up to the cap
select public.customer_place_order('demo-spice-garden-table-01', '[{"item_id":"30000000-0000-4000-a000-000000000007","qty":3}]', 'repeat-key-0004', 'Dev');
reset role;
select tests.sg_owner(); select public.owner_decide_order((select id from public.orders where idempotency_key = 'repeat-key-0004'), 'accept'); reset role;
select is((select discount_total from public.table_sessions where id = tests.v('s3')::uuid), 100.00, '1400: 10% would be 140, the cap is 100');
-- items cancelled under the minimum: discount goes; back over it: comes back
update public.order_items set status = 'cancelled' where order_id in (select id from public.orders where session_id = tests.v('s3')::uuid);
select app_private.recalculate_session_total(tests.v('s3')::uuid);
select is((select discount_total from public.table_sessions where id = tests.v('s3')::uuid), 0.00, 'under the minimum bill: no discount');
update public.order_items set status = 'active' where order_id = (select id from public.orders where idempotency_key = 'repeat-key-0003');
select app_private.recalculate_session_total(tests.v('s3')::uuid);
select is((select discount_total from public.table_sessions where id = tests.v('s3')::uuid), 80.00, 'back over it: discount again');
select tests.sg_owner();
select public.owner_mark_paid(tests.v('s3')::uuid, '[{"method":"upi","amount":756}]');
reset role;
select is((select kind || discount || visit_no from public.repeat_visits where session_id = tests.v('s3')::uuid and status = 'confirmed'), 'offer80.002', 'paid: the visit counts by itself, with the discount');
select ok((select offer_until is null and visits = 2 from public.repeat_guests where phone = '9300000001'), 'the offer is used');
select tests.sg_owner(); select public.owner_undo_payment(tests.v('s3')::uuid); reset role;
select ok((select offer_until is not null and visits = 1 from public.repeat_guests where phone = '9300000001'), 'payment undone: visit and offer are back');
select tests.sg_owner(); select public.owner_mark_paid(tests.v('s3')::uuid, '[{"method":"upi","amount":756}]'); reset role;
select ok((select visits = 2 from public.repeat_guests where phone = '9300000001'), 'paid again: counted once');
-- owner removes the discount: it stays removed
select tests.next_day();
update public.repeat_guests set offer_from = app_private.repeat_day(), offer_until = app_private.repeat_day() + 9, offer_pct = 10, offer_min_bill = 300, offer_max = 100 where phone = '9300000001';
select tests.phone(10);
select public.customer_place_order('demo-spice-garden-table-01', '[{"item_id":"30000000-0000-4000-a000-000000000007","qty":4}]', 'repeat-key-0005', 'Dev');
reset role;
select tests.put('s5', (select session_id::text from public.orders where idempotency_key = 'repeat-key-0005'));
select tests.sg_owner(); select public.owner_decide_order((select id from public.orders where idempotency_key = 'repeat-key-0005'), 'accept'); reset role;
select tests.phone(10); select public.customer_repeat_use('demo-spice-garden-table-01', true); reset role;
select tests.sg_owner(); select public.owner_remove_discount((select repeat_discount_id from public.table_sessions where id = tests.v('s5')::uuid)); reset role;
select app_private.recalculate_session_total(tests.v('s5')::uuid);
select is((select discount_total from public.table_sessions where id = tests.v('s5')::uuid), 0.00, 'owner removed it: it does not come back');
-- admin cannot take ordering away while this bill runs
select tests.admin();
select throws_ok($$ select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'ordering', false) $$, 'P0001', 'OPEN_BILLS', 'ordering cannot be switched off with open bills');
select lives_ok($$ select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'repeat', false) $$, 'repeat guests can be switched off any time');
reset role;
select tests.phone(10);
select is(public.customer_repeat_bill('demo-spice-garden-table-01') ->> 'on', 'false', 'off: the guest page shows nothing of it');
reset role;
select tests.sg_owner();
select throws_ok($$ select public.owner_repeat_today() $$, 'P0001', 'FEATURE_OFF', 'off: the owner side is closed');
select lives_ok(format($$ select public.owner_mark_paid(%L, '[{"method":"cash","amount":840}]') $$, tests.v('s5')), 'and billing goes on as always');
reset role;
-- a broken counter must never stop a payment
select tests.admin(); select public.admin_set_feature('10000000-0000-4000-a000-000000000001', 'repeat', true); reset role;
select tests.next_day();
alter table public.repeat_visits add constraint tests_break check (source <> 'bill') not valid;
select lives_ok($$ select tests.order_paid(10, 'repeat-key-0006', 1) $$, 'a problem in repeat guests never blocks a payment');

-- ============ 9. who may call what ============
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname ~ '_repeat_' and has_function_privilege('anon', p.oid, 'execute')), 0, 'nothing here without a login');
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'app_private' and (p.proname like 'repeat\_%' or p.proname like '%pre34') and has_function_privilege('authenticated', p.oid, 'execute')), 0, 'private helpers stay private');
select is((select count(*)::int from pg_class c where c.relname like 'repeat\_%' and c.relkind = 'r' and not c.relrowsecurity), 0, 'row security on every new table');
select is((select count(*)::int from information_schema.role_table_grants where table_name like 'repeat\_%' and grantee in ('anon', 'authenticated')), 0, 'and no direct grants');
select * from finish();
rollback;
