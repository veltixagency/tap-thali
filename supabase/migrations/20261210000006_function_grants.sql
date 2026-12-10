-- =====================================================================
-- 0006 FUNCTION PERMISSIONS — the single source of truth for who can call what.
--
-- Postgres lets EVERYONE (role PUBLIC) execute a new function by default,
-- and Supabase additionally grants anon/authenticated. So: lock everything,
-- then open only the list below. Any future migration that adds a function
-- must add its grant here (or in a later grants migration).
-- =====================================================================

revoke execute on all functions in schema public from public, anon, authenticated;
revoke execute on all functions in schema app_private from public, anon, authenticated;

-- RLS policies call these three as the logged-in user.
grant execute on function app_private.is_platform_admin() to authenticated;
grant execute on function app_private.is_staff_of(uuid) to authenticated;
grant execute on function app_private.is_owner_of(uuid) to authenticated;

-- Customers. The menu can be opened before the anonymous login finishes.
grant execute on function public.customer_get_table(text) to anon, authenticated;
grant execute on function public.customer_place_order(text, jsonb, text, text, text, double precision, double precision) to authenticated;
grant execute on function public.customer_get_my_session(text) to authenticated;
grant execute on function public.customer_request_bill(text) to authenticated;
grant execute on function public.customer_cancel_pending_order(uuid) to authenticated;

-- Owners and staff (each function checks role + restaurant itself).
grant execute on function public.owner_decide_order(uuid, text, text, uuid[]) to authenticated;
grant execute on function public.owner_mark_item(uuid, text) to authenticated;
grant execute on function public.owner_add_discount(uuid, text, numeric, text, uuid) to authenticated;
grant execute on function public.owner_remove_discount(uuid) to authenticated;
grant execute on function public.owner_mark_paid(uuid, jsonb) to authenticated;
grant execute on function public.owner_undo_payment(uuid) to authenticated;
grant execute on function public.owner_reopen_bill(uuid, text) to authenticated;
grant execute on function public.owner_close_unpaid(uuid, text) to authenticated;
grant execute on function public.owner_set_table_open(uuid, boolean) to authenticated;
grant execute on function public.owner_regenerate_qr(uuid) to authenticated;
grant execute on function public.owner_set_table_count(uuid, integer) to authenticated;
grant execute on function public.owner_block_device(uuid, text) to authenticated;
grant execute on function public.owner_unblock_device(uuid, uuid) to authenticated;
grant execute on function public.owner_get_session(uuid) to authenticated;
grant execute on function public.staff_mark_password_changed() to authenticated;

-- Platform admin (function checks platform_admins itself).
grant execute on function public.admin_set_restaurant_status(uuid, boolean, timestamptz) to authenticated;

-- Only the admin-create-owner Edge Function (service_role key) may create restaurants.
grant execute on function public.admin_create_restaurant(text, text, uuid, integer) to service_role;
