-- Step 5 security audit: the same things Supabase's Security Advisor checks, as tests,
-- plus the self-signup block.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

-- Advisor: rls_disabled_in_public
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity), 0,
          'advisor: RLS enabled on every public table');
-- Advisor: function_search_path_mutable
select is((select count(*)::int from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname in ('public', 'app_private') and p.prokind = 'f'
              and not coalesce(p.proconfig, '{}') @> array['search_path=""']), 0,
          'advisor: every function pins search_path');
-- Advisor: security_definer_view / views exposing auth.users
select is((select count(*)::int from pg_views where schemaname = 'public'), 0, 'advisor: no views in the API schema');
-- Advisor: extension_in_public
select is((select count(*)::int from pg_extension e join pg_namespace n on n.oid = e.extnamespace
            where n.nspname = 'public'), 0, 'advisor: no extensions in public');
-- Advisor: auth_users_exposed
select ok(not has_table_privilege('anon', 'auth.users', 'SELECT') and not has_table_privilege('authenticated', 'auth.users', 'SELECT'),
          'advisor: auth.users not readable by the app roles');
-- materialized views / foreign tables exposed
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind in ('m', 'f')), 0, 'advisor: no materialized/foreign tables exposed');
-- every RLS table that the app reads has at least one policy (or no grant at all)
select is((select count(*)::int from pg_class c join pg_namespace n on n.oid = c.relnamespace
            where n.nspname = 'public' and c.relkind = 'r'
              and has_table_privilege('authenticated', c.oid, 'SELECT')
              and not exists (select 1 from pg_policy pol where pol.polrelid = c.oid)), 0,
          'every readable table has an RLS policy');
-- anon: only customer_get_table
select is((select array_agg(p.proname::text) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'EXECUTE')),
          array['customer_get_table'], 'anon can call only customer_get_table');
-- no app role can call a private helper except the 5 used by policies
select is((select array_agg(p.proname::text order by p.proname) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'app_private' and has_function_privilege('authenticated', p.oid, 'EXECUTE')),
          array['can_listen', 'is_owner_of', 'is_platform_admin', 'is_staff_of', 'storage_folder_restaurant'],
          'logged-in users can call only the 5 policy helpers in app_private');

-- self-signup block
select throws_ok($$ insert into auth.users (id, email, is_anonymous, email_confirmed_at)
                    values ('d0000000-0000-4000-a000-000000000001', 'hacker@evil.test', false, null) $$,
                 'P0001', 'SIGNUP_DISABLED', 'public email signup is refused by the database');
select lives_ok($$ insert into auth.users (id, is_anonymous) values ('d0000000-0000-4000-a000-000000000002', true) $$,
                'anonymous customer sign-in still works');
select lives_ok($$ insert into auth.users (id, email, is_anonymous, email_confirmed_at)
                   values ('d0000000-0000-4000-a000-000000000003', 'new-owner@demo.test', false, now()) $$,
                'admin-created (confirmed) logins still work');

select * from finish();
rollback;
