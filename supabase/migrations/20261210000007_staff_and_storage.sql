-- =====================================================================
-- 0007 STAFF MANAGEMENT + MENU IMAGE STORAGE (phase 2)
-- =====================================================================

-- ---------------------------------------------------------------------
-- Staff: the owner-create-staff Edge Function (service_role) creates the
-- login, then calls owner_add_staff_member. Owners edit/remove staff here.
-- ---------------------------------------------------------------------
create or replace function public.owner_add_staff_member(
  p_restaurant_id uuid, p_user_id uuid, p_display_name text,
  p_can_discount boolean default false, p_can_mark_paid boolean default false)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_name text := nullif(btrim(p_display_name), '');
begin
  if v_name is null or char_length(v_name) > 60 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  insert into public.staff (restaurant_id, user_id, role, display_name, can_discount, can_mark_paid, must_change_password)
  values (p_restaurant_id, p_user_id, 'staff', v_name, coalesce(p_can_discount, false), coalesce(p_can_mark_paid, false), true);
  perform app_private.audit(p_restaurant_id, 'staff_added', 'staff', p_user_id::text, null,
                            jsonb_build_object('display_name', v_name, 'can_discount', p_can_discount,
                                               'can_mark_paid', p_can_mark_paid));
  return jsonb_build_object('user_id', p_user_id);
end;
$$;

-- Used by the Edge Function to check the caller before creating a login.
create or replace function public.owner_restaurant_of(p_user_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.restaurant_id from public.staff s where s.user_id = p_user_id and s.role = 'owner';
$$;

create or replace function public.owner_update_staff(
  p_user_id uuid, p_display_name text, p_can_discount boolean, p_can_mark_paid boolean)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row  public.staff;
  v_name text := nullif(btrim(p_display_name), '');
begin
  select * into v_row from public.staff s where s.user_id = p_user_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_row.restaurant_id, 'owner');
  if v_row.role = 'owner' then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  if v_name is null or char_length(v_name) > 60 then
    raise exception 'INPUT_INVALID' using errcode = 'P0001';
  end if;
  update public.staff s
     set display_name = v_name, can_discount = coalesce(p_can_discount, false),
         can_mark_paid = coalesce(p_can_mark_paid, false)
   where s.user_id = p_user_id;
  perform app_private.audit(v_row.restaurant_id, 'staff_updated', 'staff', p_user_id::text,
                            jsonb_build_object('display_name', v_row.display_name, 'can_discount', v_row.can_discount,
                                               'can_mark_paid', v_row.can_mark_paid),
                            jsonb_build_object('display_name', v_name, 'can_discount', p_can_discount,
                                               'can_mark_paid', p_can_mark_paid));
  return jsonb_build_object('user_id', p_user_id);
end;
$$;

-- Removes access immediately (the login can no longer see the restaurant).
create or replace function public.owner_remove_staff(p_user_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_row public.staff;
begin
  select * into v_row from public.staff s where s.user_id = p_user_id for update;
  if not found then
    raise exception 'NOT_FOUND' using errcode = 'P0001';
  end if;
  perform app_private.require_staff(v_row.restaurant_id, 'owner');
  if v_row.role = 'owner' then
    raise exception 'NOT_ALLOWED' using errcode = 'P0001';
  end if;
  delete from public.staff s where s.user_id = p_user_id;
  perform app_private.audit(v_row.restaurant_id, 'staff_removed', 'staff', p_user_id::text, to_jsonb(v_row), null);
  return jsonb_build_object('removed', true);
end;
$$;

revoke execute on function public.owner_add_staff_member(uuid, uuid, text, boolean, boolean) from public, anon, authenticated;
revoke execute on function public.owner_restaurant_of(uuid) from public, anon, authenticated;
revoke execute on function public.owner_update_staff(uuid, text, boolean, boolean) from public, anon, authenticated;
revoke execute on function public.owner_remove_staff(uuid) from public, anon, authenticated;
grant execute on function public.owner_add_staff_member(uuid, uuid, text, boolean, boolean) to service_role;
grant execute on function public.owner_restaurant_of(uuid) to service_role;
grant execute on function public.owner_update_staff(uuid, text, boolean, boolean) to authenticated;
grant execute on function public.owner_remove_staff(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Menu images: public bucket (photos on the menu are public anyway).
-- Only an owner may upload, only into a folder named after their restaurant id,
-- only images, max 300 KB (the app compresses to WebP before upload).
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('menu-images', 'menu-images', true, 307200, array['image/webp', 'image/jpeg', 'image/png'])
on conflict (id) do update
  set public = excluded.public, file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create or replace function app_private.storage_folder_restaurant(p_name text)
returns uuid
language plpgsql
immutable
set search_path = ''
as $$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end;
$$;
revoke execute on function app_private.storage_folder_restaurant(text) from public, anon;
grant execute on function app_private.storage_folder_restaurant(text) to authenticated;

create policy menu_images_owner_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'menu-images'
    and (select app_private.is_owner_of(app_private.storage_folder_restaurant(name)))
    and lower(name) ~ '^[0-9a-f-]{36}/[a-z0-9_-]{1,80}\.(webp|jpg|jpeg|png)$'
  );

create policy menu_images_owner_select on storage.objects for select to authenticated
  using (bucket_id = 'menu-images' and (select app_private.is_owner_of(app_private.storage_folder_restaurant(name))));
