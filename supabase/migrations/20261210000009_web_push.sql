-- =====================================================================
-- 0009 WEB PUSH (owner gets "New order" even when the screen is off)
--
-- The owner's browser saves its push subscription through
-- owner_save_push_subscription(). A Supabase Database Webhook on
-- INSERT into public.orders calls the push-new-order Edge Function, which
-- reads these rows with the service_role key and sends the notification.
-- The push message never contains customer names or notes.
-- =====================================================================

create table public.push_subscriptions (
  endpoint       text primary key check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  restaurant_id  uuid not null references public.restaurants (id) on delete cascade,
  user_id        uuid not null references auth.users (id) on delete cascade,
  p256dh         text not null check (char_length(p256dh) between 20 and 200),
  auth           text not null check (char_length(auth) between 8 and 100),
  created_at     timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create index push_subscriptions_restaurant on public.push_subscriptions (restaurant_id);
-- no grants: only the functions below and the Edge Function (service_role) touch it

create or replace function public.owner_save_push_subscription(p_endpoint text, p_p256dh text, p_auth text)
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
  if p_endpoint is null or p_endpoint !~ '^https://' or char_length(p_endpoint) > 1000
     or char_length(coalesce(p_p256dh, '')) not between 20 and 200
     or char_length(coalesce(p_auth, '')) not between 8 and 100 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  insert into public.push_subscriptions (endpoint, restaurant_id, user_id, p256dh, auth)
  values (p_endpoint, v_restaurant, (select auth.uid()), p_p256dh, p_auth)
  on conflict (endpoint) do update
     set restaurant_id = excluded.restaurant_id, user_id = excluded.user_id,
         p256dh = excluded.p256dh, auth = excluded.auth;
  return jsonb_build_object('saved', true);
end;
$$;

create or replace function public.owner_remove_push_subscription(p_endpoint text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  delete from public.push_subscriptions ps
   where ps.endpoint = p_endpoint and ps.user_id = (select auth.uid());
  return jsonb_build_object('removed', true);
end;
$$;

revoke execute on function public.owner_save_push_subscription(text, text, text) from public, anon, authenticated;
revoke execute on function public.owner_remove_push_subscription(text) from public, anon, authenticated;
grant execute on function public.owner_save_push_subscription(text, text, text) to authenticated;
grant execute on function public.owner_remove_push_subscription(text) to authenticated;
