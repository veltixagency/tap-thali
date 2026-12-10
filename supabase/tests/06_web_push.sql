-- Step 3: web push subscriptions are private to the restaurant's staff.
begin;
create extension if not exists pgtap with schema extensions;
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create function tests.new_customer(p_id uuid) returns uuid language sql as $$
  insert into auth.users (id, email, is_anonymous, aud, role) values (p_id, null, true, 'authenticated', 'authenticated') returning id $$;
create function tests.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
select tests.new_customer('c0000000-0000-4000-a000-000000000001');

select plan(7);

select ok(not has_table_privilege('authenticated', 'public.push_subscriptions', 'SELECT'),
          'apps cannot read push subscriptions');
select ok(not has_function_privilege('anon', 'public.owner_save_push_subscription(text,text,text)', 'EXECUTE'),
          'anon cannot save a subscription');

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok($$ select public.owner_save_push_subscription('https://push.example/abc', repeat('k', 40), repeat('a', 16)) $$,
                 'P0001', 'NOT_ALLOWED', 'a customer cannot subscribe to restaurant notifications');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok($$ select public.owner_save_push_subscription('http://insecure.example/abc', repeat('k', 40), repeat('a', 16)) $$,
                 'P0001', 'INPUT_INVALID', 'only https push endpoints are accepted');
select is((public.owner_save_push_subscription('https://push.example/abc', repeat('k', 40), repeat('a', 16)) ->> 'saved'),
          'true', 'owner saves the device subscription');
select public.owner_save_push_subscription('https://push.example/abc', repeat('z', 40), repeat('b', 16));
reset role;
select is((select count(*)::int from public.push_subscriptions), 1, 'same device saved twice = one row (updated)');
select is((select restaurant_id::text from public.push_subscriptions), '10000000-0000-4000-a000-000000000001',
          'restaurant is taken from the login, not from the request');

select * from finish();
rollback;
