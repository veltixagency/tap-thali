-- Google review link, parcel pay at pickup, thank-you screen data, parcel rating.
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
select tests.new_customer('c0000000-0000-4000-a000-000000000011');
select tests.new_customer('c0000000-0000-4000-a000-000000000012');
-- owner1 ...002 + staff1 ...003 (Spice Garden), owner2 ...004 (Chai Point)

select plan(35);

-- ---------- structure ----------
select ok((select relrowsecurity from pg_class where oid = 'public.parcel_ratings'::regclass), 'RLS on parcel_ratings');
select ok(not has_table_privilege('authenticated', 'public.parcel_ratings', 'INSERT')
          and not has_table_privilege('authenticated', 'public.parcel_ratings', 'UPDATE')
          and not has_table_privilege('anon', 'public.parcel_ratings', 'SELECT'),
          'nobody writes parcel ratings directly; anon cannot read them');
select ok(not has_function_privilege('anon', 'public.customer_rate_parcel(uuid, integer, text)', 'EXECUTE'),
          'anon cannot rate a parcel');

-- ---------- owner settings ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
select lives_ok($$ update public.restaurants set google_review_url = 'https://g.page/r/spice-garden/review'
                    where id = '10000000-0000-4000-a000-000000000001' $$, 'owner saves a Google review link');
select throws_ok($$ update public.restaurants set google_review_url = 'https://evil.example.com/google.com'
                     where id = '10000000-0000-4000-a000-000000000001' $$, '23514', null,
                 'a non-Google link is refused');
select throws_ok($$ update public.restaurants set google_review_url = 'http://maps.google.com/x'
                     where id = '10000000-0000-4000-a000-000000000001' $$, '23514', null,
                 'a plain http link is refused');
select throws_ok($$ update public.restaurants set parcel_pay_mode = 'later'
                     where id = '10000000-0000-4000-a000-000000000001' $$, '23514', null,
                 'unknown parcel pay mode is refused');
select lives_ok($$ update public.restaurants set parcel_pay_mode = 'pickup'
                    where id = '10000000-0000-4000-a000-000000000001' $$, 'owner switches parcels to pay at pickup');
insert into tests.vars select 'qr', public.owner_parcel_qr(false) ->> 'qr_token';
reset role;
select ok(exists (select 1 from public.audit_log where restaurant_id = '10000000-0000-4000-a000-000000000001'
                   and entity = 'restaurants' and action = 'update' and after ->> 'parcel_pay_mode' = 'pickup'
                   and after ->> 'google_review_url' = 'https://g.page/r/spice-garden/review'),
          'settings change is written to the audit log');

-- table guest sees the review link
select is((public.customer_get_table('demo-spice-garden-table-03') ->> 'google_review_url'),
          'https://g.page/r/spice-garden/review', 'table guest gets the Google review link');

-- ---------- pay at pickup: order → accept → preparing → ready (unpaid) → pay → handed ----------
select tests.act_as('c0000000-0000-4000-a000-000000000011');
select is((public.customer_get_parcel(tests.v('qr')) -> 'restaurant' ->> 'parcel_pay_mode'), 'pickup',
          'parcel guest sees the pay mode');
insert into tests.vars select 'p1', public.customer_parcel_order(tests.v('qr'),
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":2}]', 'pk-0000000001', 'Ravi', null) -> 'parcel' ->> 'id';
reset role;
select is((select pay_mode from public.parcels where id = tests.v('p1')::uuid), 'pickup',
          'the parcel keeps the mode it was ordered in');
insert into tests.vars select 'r1', (select id::text from public.parcel_rounds where parcel_id = tests.v('p1')::uuid);

select tests.act_as('00000000-0000-4000-a000-000000000003');
select is((public.owner_parcel_decide(tests.v('r1')::uuid, true) ->> 'status'), 'open', 'staff accept the parcel');
select is((public.owner_parcel_status(tests.v('p1')::uuid, 'ready') ->> 'status'), 'ready',
          'pickup mode: ready allowed before payment');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000011');
select is((public.customer_get_parcel(tests.v('qr')) -> 'parcel' ->> 'due')::numeric, 84::numeric,
          'guest sees the amount to pay at the counter (2 × 40 + 5% tax)');
select ok((public.customer_get_parcel(tests.v('qr')) -> 'parcel' -> 'upi') is not null,
          'guest can still pay by UPI at pickup');
select throws_ok(format($$ select public.customer_rate_parcel(%L, 5) $$, tests.v('p1')), 'P0001', 'NOT_PAID_YET',
                 'no rating before the parcel is handed over');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok(format($$ select public.owner_parcel_status(%L, 'handed') $$, tests.v('p1')), 'P0001', 'PENDING_ORDERS',
                 'pickup mode: cannot hand over before payment');
reset role;
insert into tests.vars select 'tok1', (select token_no::text from public.parcels where id = tests.v('p1')::uuid);
select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_parcel_paid(tests.v('r1')::uuid, tests.v('tok1')::int, 'cash')
           ->> 'status'), 'ready', 'paying at pickup keeps the parcel ready');
select is((public.owner_parcel_status(tests.v('p1')::uuid, 'handed') ->> 'status'), 'handed', 'then handed over');
reset role;

-- ---------- thank-you screen ----------
select tests.act_as('c0000000-0000-4000-a000-000000000011');
select ok((public.customer_get_parcel(tests.v('qr')) -> 'parcel') = 'null'::jsonb, 'no live parcel after handover');
select is((public.customer_get_parcel(tests.v('qr')) -> 'last_parcel' ->> 'id'), tests.v('p1'),
          'the phone gets its collected parcel for the thank-you screen');
select ok((public.customer_get_parcel(tests.v('qr')) -> 'last_parcel' ->> 'handed_at') is not null,
          'thank-you data has the handover time');
select is((public.customer_get_parcel(tests.v('qr')) -> 'restaurant' ->> 'google_review_url'),
          'https://g.page/r/spice-garden/review', 'parcel guest gets the Google review link');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000012');
select ok((public.customer_get_parcel(tests.v('qr')) -> 'last_parcel') = 'null'::jsonb,
          'another phone does not see someone else''s parcel');
select throws_ok(format($$ select public.customer_rate_parcel(%L, 4) $$, tests.v('p1')), 'P0001', 'NOT_FOUND',
                 'another phone cannot rate the parcel');
reset role;

-- ---------- rating ----------
select tests.act_as('c0000000-0000-4000-a000-000000000011');
select throws_ok(format($$ select public.customer_rate_parcel(%L, 6) $$, tests.v('p1')), 'P0001', 'INPUT_INVALID',
                 'stars must be 1-5');
select throws_ok(format($$ select public.customer_rate_parcel(%L, 5, %L) $$, tests.v('p1'), repeat('x', 301)),
                 'P0001', 'INPUT_TOO_LONG', 'comment is limited to 300 characters');
select is((public.customer_rate_parcel(tests.v('p1')::uuid, 4, '  Hot and fresh  ') ->> 'comment'), 'Hot and fresh',
          'guest rates the parcel (comment trimmed)');
select is((public.customer_rate_parcel(tests.v('p1')::uuid, 5) ->> 'stars')::int, 5, 'guest can change the rating');
select is((public.customer_get_parcel(tests.v('qr')) -> 'last_parcel' -> 'rating' ->> 'stars')::int, 5,
          'thank-you screen shows the saved rating');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select is((public.owner_ratings(current_date - 1, current_date + 1) -> 'recent' -> 0 ->> 'token_no')::int,
          tests.v('tok1')::int, 'owner sees the parcel rating with its token');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000004');
select is((select count(*)::int from public.parcel_ratings), 0, 'another restaurant cannot read the rating');
reset role;

-- ---------- pay first mode is unchanged ----------
update public.restaurants set parcel_pay_mode = 'before' where id = '10000000-0000-4000-a000-000000000001';
select tests.act_as('c0000000-0000-4000-a000-000000000012');
insert into tests.vars select 'p2', public.customer_parcel_order(tests.v('qr'),
  '[{"item_id":"30000000-0000-4000-a000-000000000010","qty":1}]', 'pk-0000000002', null, null) -> 'parcel' ->> 'id';
reset role;
insert into tests.vars select 'r2', (select id::text from public.parcel_rounds where parcel_id = tests.v('p2')::uuid);
select tests.act_as('00000000-0000-4000-a000-000000000003');
select lives_ok(format($$ select public.owner_parcel_decide(%L, true) $$, tests.v('r2')), 'accept (pay first)');
select throws_ok(format($$ select public.owner_parcel_status(%L, 'ready') $$, tests.v('p2')), 'P0001', 'PARCEL_NOT_PAID',
                 'pay first mode: cannot mark ready before payment');
reset role;

select * from finish();
rollback;
