-- =====================================================================
-- 0014 RESTAURANT STATUS LIVE
-- When the platform admin suspends / activates a restaurant or changes its
-- plan date, its owner and staff screens hear it within a second.
-- Topic: "status:<restaurant id>" (private; only that restaurant's staff).
-- =====================================================================

-- Allow staff to listen to their restaurant's status topic (other topics unchanged).
create or replace function app_private.can_listen(p_topic text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or p_topic is null then
    return false;
  end if;
  if p_topic ~ '^restaurant:[0-9a-f-]{36}$' then
    return app_private.is_staff_of(substr(p_topic, 12)::uuid);
  elsif p_topic ~ '^status:[0-9a-f-]{36}$' then
    return app_private.is_staff_of(substr(p_topic, 8)::uuid);
  elsif p_topic ~ '^session:[0-9a-f-]{36}$' then
    return exists (select 1 from public.session_devices sd
                    where sd.session_id = substr(p_topic, 9)::uuid
                      and sd.device_user_id = (select auth.uid()))
        or exists (select 1 from public.table_sessions ts
                    where ts.id = substr(p_topic, 9)::uuid and app_private.is_staff_of(ts.restaurant_id));
  end if;
  return false;
end;
$$;

create or replace function app_private.notify_restaurant_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- A realtime problem must never block the admin's change.
  begin
    perform realtime.send(
      jsonb_build_object('is_active', new.is_active, 'plan_expires_at', new.plan_expires_at),
      'status', 'status:' || new.id, true);
  exception when others then
    null;
  end;
  return null;
end;
$$;

drop trigger if exists status_change on public.restaurants;
create trigger status_change after update of is_active, plan_expires_at on public.restaurants
  for each row
  when (old.is_active is distinct from new.is_active
        or old.plan_expires_at is distinct from new.plan_expires_at)
  execute function app_private.notify_restaurant_status();
