-- =====================================================================
-- 0011 SECURITY HARDENING (step 5 audit)
--
-- 1. No public email/phone self-signup. Anonymous sign-in (customer phones)
--    needs "Allow new users to sign up" ON in Supabase, so we block every
--    other kind of self-signup in the database instead: a new non-anonymous
--    user must arrive with a CONFIRMED email, which only our Edge Functions
--    (admin API, email_confirm = true) do. Keep "Confirm email" ON in the dashboard.
-- 2. Old offline-action receipts are pruned after 30 days (they only guard replays).
-- =====================================================================

create or replace function app_private.block_self_signup()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.is_anonymous, false) = false and new.email_confirmed_at is null then
    raise exception 'SIGNUP_DISABLED' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists block_self_signup on auth.users;
create trigger block_self_signup before insert on auth.users
  for each row execute function app_private.block_self_signup();

create or replace function app_private.prune_processed_actions()
returns integer
language sql
security definer
set search_path = ''
as $$
  with d as (delete from public.processed_actions where created_at < now() - interval '30 days' returning 1)
  select count(*)::integer from d;
$$;

-- cheap, runs with the heartbeat at most once a day per restaurant (no cron needed on the free plan)
create or replace function public.owner_heartbeat()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_restaurant uuid;
begin
  select s.restaurant_id into v_restaurant from public.staff s where s.user_id = (select auth.uid());
  if v_restaurant is null then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  perform app_private.touch_owner_seen(v_restaurant);
  if extract(hour from now() at time zone 'Asia/Kolkata') = 4 then
    perform app_private.prune_processed_actions();
  end if;
  return jsonb_build_object(
    'server_time', now(),
    'pending_count', (select count(*) from public.orders o
                       where o.restaurant_id = v_restaurant and o.status = 'pending'));
end;
$$;

revoke execute on function app_private.block_self_signup() from public, anon, authenticated;
revoke execute on function app_private.prune_processed_actions() from public, anon, authenticated;
revoke execute on function public.owner_heartbeat() from public, anon;
grant execute on function public.owner_heartbeat() to authenticated;
