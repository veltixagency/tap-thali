-- =====================================================================
-- LOCAL DEMO DATA (runs on `supabase db reset`). Never run on production.
-- Two restaurants so we can prove one owner can never see the other.
--
-- Demo logins (password for all: DemoPass1234)
--   admin@demo.test            platform admin
--   owner@spicegarden.test     owner of Spice Garden
--   staff@spicegarden.test     staff of Spice Garden (no discount / payment rights)
--   owner@chaipoint.test       owner of Chai Point
-- Demo QR links: /t/demo-spice-garden-table-01 … -06, /t/demo-chai-point-table-01 … -06
-- =====================================================================

-- ---------- logins ----------
insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
                        confirmation_token, recovery_token, email_change_token_new, email_change,
                        raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
select '00000000-0000-0000-0000-000000000000', u.id, 'authenticated', 'authenticated', u.email,
       extensions.crypt('DemoPass1234', extensions.gen_salt('bf')), now(),
       '', '', '', '',
       '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
from (values
  ('00000000-0000-4000-a000-000000000001'::uuid, 'admin@demo.test'),
  ('00000000-0000-4000-a000-000000000002'::uuid, 'owner@spicegarden.test'),
  ('00000000-0000-4000-a000-000000000003'::uuid, 'staff@spicegarden.test'),
  ('00000000-0000-4000-a000-000000000004'::uuid, 'owner@chaipoint.test')
) as u(id, email);

insert into auth.identities (id, provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), u.id::text, u.id,
       jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true),
       'email', now(), now(), now()
from auth.users u
where u.email in ('admin@demo.test', 'owner@spicegarden.test', 'staff@spicegarden.test', 'owner@chaipoint.test');

insert into public.platform_admins (user_id) values ('00000000-0000-4000-a000-000000000001');

-- ---------- restaurants ----------
insert into public.restaurants (id, name, slug, upi_id, upi_payee_name, tax_percent, gst_registered, strict_mode, last_bill_no)
values
  ('10000000-0000-4000-a000-000000000001', 'Spice Garden', 'spice-garden', 'spicegarden@upi', 'Spice Garden', 5, true, false, 0),
  ('10000000-0000-4000-a000-000000000002', 'Chai Point Corner', 'chai-point', 'chaipoint@upi', 'Chai Point', 0, false, true, 0);

-- Demo restaurants run on Premium, so every feature is on for tests and local dev.
update public.restaurants set plan_id = 'premium';
select app_private.recompute_plan(id) from public.restaurants;

insert into public.staff (restaurant_id, user_id, role, display_name, can_discount, can_mark_paid, must_change_password)
values
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000002', 'owner', 'Owner', true, true, true),
  ('10000000-0000-4000-a000-000000000001', '00000000-0000-4000-a000-000000000003', 'staff', 'Waiter', false, false, true),
  ('10000000-0000-4000-a000-000000000002', '00000000-0000-4000-a000-000000000004', 'owner', 'Owner', true, true, true);

-- ---------- tables (fixed demo tokens; real tables get random tokens) ----------
insert into public.tables (restaurant_id, number, qr_token)
select r.id, n, 'demo-' || r.slug || '-table-' || lpad(n::text, 2, '0')
from public.restaurants r cross join generate_series(1, 6) n;

-- ---------- Spice Garden menu ----------
insert into public.categories (id, restaurant_id, name, sort_order) values
  ('20000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001', 'Starters', 1),
  ('20000000-0000-4000-a000-000000000002', '10000000-0000-4000-a000-000000000001', 'Mains', 2),
  ('20000000-0000-4000-a000-000000000003', '10000000-0000-4000-a000-000000000001', 'Breads', 3);

insert into public.menu_items (id, restaurant_id, category_id, name, description, price, cost_price, is_veg, sort_order) values
  ('30000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000001', 'Paneer Tikka', 'Smoky grilled cottage cheese', 240, 110, true, 1),
  ('30000000-0000-4000-a000-000000000002', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000001', 'Chicken 65', 'Spicy fried chicken', 260, 120, false, 2),
  ('30000000-0000-4000-a000-000000000003', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000001', 'Veg Spring Roll', null, 180, 70, true, 3),
  ('30000000-0000-4000-a000-000000000004', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000002', 'Dal Makhani', 'Slow-cooked black lentils', 220, 80, true, 1),
  ('30000000-0000-4000-a000-000000000005', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000002', 'Butter Chicken', null, 320, 150, false, 2),
  ('30000000-0000-4000-a000-000000000006', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000002', 'Masala Dosa', 'Choose your spice level', 150, 50, true, 3),
  ('30000000-0000-4000-a000-000000000007', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000002', 'Veg Biryani', null, 200, 85, true, 4),
  ('30000000-0000-4000-a000-000000000008', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000003', 'Butter Naan', null, 40, 12, true, 1),
  ('30000000-0000-4000-a000-000000000009', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000003', 'Garlic Naan', null, 60, 15, true, 2),
  ('30000000-0000-4000-a000-000000000010', '10000000-0000-4000-a000-000000000001', '20000000-0000-4000-a000-000000000003', 'Tandoori Roti', null, 25, 6, true, 3);

insert into public.modifier_groups (id, restaurant_id, item_id, name, min_select, max_select, sort_order) values
  ('40000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000004', 'Extra', 0, 5, 1),
  ('40000000-0000-4000-a000-000000000002', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000006', 'Spice level', 1, 1, 1),
  ('40000000-0000-4000-a000-000000000003', '10000000-0000-4000-a000-000000000001', '30000000-0000-4000-a000-000000000001', 'Extra', 0, 3, 1);

insert into public.modifier_options (id, restaurant_id, group_id, name, price, sort_order) values
  ('50000000-0000-4000-a000-000000000001', '10000000-0000-4000-a000-000000000001', '40000000-0000-4000-a000-000000000001', 'Extra garlic naan', 60, 1),
  ('50000000-0000-4000-a000-000000000002', '10000000-0000-4000-a000-000000000001', '40000000-0000-4000-a000-000000000001', 'Extra butter', 20, 2),
  ('50000000-0000-4000-a000-000000000003', '10000000-0000-4000-a000-000000000001', '40000000-0000-4000-a000-000000000002', 'Mild', 0, 1),
  ('50000000-0000-4000-a000-000000000004', '10000000-0000-4000-a000-000000000001', '40000000-0000-4000-a000-000000000002', 'Medium', 0, 2),
  ('50000000-0000-4000-a000-000000000005', '10000000-0000-4000-a000-000000000001', '40000000-0000-4000-a000-000000000002', 'Hot', 0, 3),
  ('50000000-0000-4000-a000-000000000006', '10000000-0000-4000-a000-000000000001', '40000000-0000-4000-a000-000000000003', 'Extra cheese', 30, 1),
  ('50000000-0000-4000-a000-000000000007', '10000000-0000-4000-a000-000000000001', '40000000-0000-4000-a000-000000000003', 'Mint chutney', 10, 2);

-- ---------- Chai Point menu (second restaurant, for isolation tests) ----------
insert into public.categories (id, restaurant_id, name, sort_order) values
  ('20000000-0000-4000-a000-000000000011', '10000000-0000-4000-a000-000000000002', 'Chai', 1);

insert into public.menu_items (id, restaurant_id, category_id, name, price, cost_price, is_veg, sort_order) values
  ('30000000-0000-4000-a000-000000000011', '10000000-0000-4000-a000-000000000002', '20000000-0000-4000-a000-000000000011', 'Masala Chai', 30, 8, true, 1),
  ('30000000-0000-4000-a000-000000000012', '10000000-0000-4000-a000-000000000002', '20000000-0000-4000-a000-000000000011', 'Bun Maska', 40, 12, true, 2),
  ('30000000-0000-4000-a000-000000000013', '10000000-0000-4000-a000-000000000002', '20000000-0000-4000-a000-000000000011', 'Samosa', 20, 6, true, 3);

-- Step 3: guest Wi-Fi shown to customers with no mobile data (demo values).
update public.restaurants set guest_wifi_name = 'SpiceGarden-Guest', guest_wifi_password = 'naan2026'
 where id = '10000000-0000-4000-a000-000000000001';
