-- Phase 2: staff management and menu image upload rules.
begin;
create extension if not exists pgtap with schema extensions;

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create function tests.new_user(p_id uuid, p_anon boolean) returns uuid language sql as $$
  -- staff logins are created by the Edge Function with email_confirm = true
  insert into auth.users (id, email, is_anonymous, aud, role, email_confirmed_at)
  values (p_id, case when p_anon then null else p_id::text || '@test.local' end, p_anon, 'authenticated', 'authenticated',
          case when p_anon then null else now() end)
  returning id $$;
create function tests.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

select tests.new_user('c0000000-0000-4000-a000-000000000001', true);
select tests.new_user('00000000-0000-4000-a000-000000000050', false); -- new waiter login

select plan(17);

-- ---------- adding staff is only possible through the Edge Function (service_role) ----------
select ok(not has_function_privilege('authenticated', 'public.owner_add_staff_member(uuid,uuid,text,boolean,boolean)', 'EXECUTE'),
          'app users cannot call owner_add_staff_member directly');
select ok(not has_function_privilege('authenticated', 'public.owner_restaurant_of(uuid)', 'EXECUTE'),
          'app users cannot call owner_restaurant_of');

select set_config('role', 'service_role', true);
select public.owner_add_staff_member('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000050',
                                     'Raju', false, false);
reset role;
select is((select role from public.staff where user_id = '00000000-0000-4000-a000-000000000050'), 'staff',
          'service role adds a waiter as staff');
select is((select must_change_password from public.staff where user_id = '00000000-0000-4000-a000-000000000050'), true,
          'new staff must change the temporary password');

-- ---------- editing staff ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_update_staff('00000000-0000-4000-a000-000000000050', 'Raju bhai', true, false);
select throws_ok($$ select public.owner_update_staff('00000000-0000-4000-a000-000000000002', 'Me', true, true) $$,
                 'P0001', 'NOT_ALLOWED', 'owner row cannot be edited through staff management');
reset role;
select is((select can_discount from public.staff where user_id = '00000000-0000-4000-a000-000000000050'), true,
          'owner gives discount permission');

select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok($$ select public.owner_update_staff('00000000-0000-4000-a000-000000000050', 'X', true, true) $$,
                 'P0001', 'NOT_ALLOWED', 'staff cannot change other staff');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000004');
select throws_ok($$ select public.owner_remove_staff('00000000-0000-4000-a000-000000000050') $$,
                 'P0001', 'NOT_ALLOWED', 'owner of another restaurant cannot remove this waiter');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok($$ select public.owner_remove_staff('00000000-0000-4000-a000-000000000050') $$,
                 'P0001', 'NOT_ALLOWED', 'a customer cannot remove staff');
reset role;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_remove_staff('00000000-0000-4000-a000-000000000050');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000050');
select is((select count(*)::int from public.restaurants), 0, 'removed staff immediately loses access');
reset role;

-- ---------- menu images ----------
select is((select file_size_limit from storage.buckets where id = 'menu-images'), 307200::bigint,
          'image bucket limited to 300 KB');

select tests.act_as('00000000-0000-4000-a000-000000000002');
select lives_ok($$ insert into storage.objects (bucket_id, name)
                   values ('menu-images', '10000000-0000-4000-a000-000000000001/paneer-tikka-1.webp') $$,
                'owner uploads into own restaurant folder');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('menu-images', '10000000-0000-4000-a000-000000000002/evil.webp') $$,
                 '42501', null, 'owner cannot upload into another restaurant''s folder');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('menu-images', '10000000-0000-4000-a000-000000000001/script.html') $$,
                 '42501', null, 'non-image file names are refused');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('menu-images', '10000000-0000-4000-a000-000000000001/../x.webp') $$,
                 '42501', null, 'path tricks are refused');
reset role;
select tests.act_as('00000000-0000-4000-a000-000000000003');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('menu-images', '10000000-0000-4000-a000-000000000001/staff.webp') $$,
                 '42501', null, 'staff cannot upload menu images');
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000001');
select throws_ok($$ insert into storage.objects (bucket_id, name)
                    values ('menu-images', '10000000-0000-4000-a000-000000000001/c.webp') $$,
                 '42501', null, 'a customer cannot upload images');
reset role;

select * from finish();
rollback;
