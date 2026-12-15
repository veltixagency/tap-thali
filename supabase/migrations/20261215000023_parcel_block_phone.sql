-- Parcel customer left without paying → owner can block that phone, same as a table guest.
-- Uses the same blocked_devices list, so the phone can no longer order a parcel OR at a table,
-- shows up in Settings → Blocked phones, and can be unblocked there.

create or replace function public.owner_block_parcel_device(p_parcel_id uuid, p_reason text default null)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_parcel public.parcels;
begin
  select * into v_parcel from public.parcels p where p.id = p_parcel_id;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_parcel.restaurant_id, 'any');

  insert into public.blocked_devices (restaurant_id, device_user_id, blocked_by, reason)
  values (v_parcel.restaurant_id, v_parcel.device_user_id, (select auth.uid()),
          left(nullif(btrim(p_reason), ''), 200))
  on conflict do nothing;

  -- anything this phone still has waiting in this shop is refused
  update public.parcel_rounds r
     set status = 'rejected', reject_reason = 'Blocked', decided_at = now(), decided_by = (select auth.uid())
    from public.parcels p
   where r.parcel_id = p.id and p.restaurant_id = v_parcel.restaurant_id
     and p.device_user_id = v_parcel.device_user_id and r.status = 'pending';
  update public.orders o
     set status = 'rejected', reject_reason = 'Blocked', decided_at = now(), decided_by = (select auth.uid())
   where o.restaurant_id = v_parcel.restaurant_id and o.device_user_id = v_parcel.device_user_id
     and o.status = 'pending';

  perform app_private.audit(v_parcel.restaurant_id, 'device_blocked', 'blocked_devices',
                            v_parcel.device_user_id::text, null,
                            jsonb_build_object('reason', p_reason, 'parcel_token', v_parcel.token_no));
  return jsonb_build_object('blocked', true);
end;
$$;

revoke execute on function public.owner_block_parcel_device(uuid, text) from public, anon;
grant execute on function public.owner_block_parcel_device(uuid, text) to authenticated;
