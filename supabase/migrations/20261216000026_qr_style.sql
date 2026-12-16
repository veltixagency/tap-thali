-- Table QR card design, picked by the owner on the Tables page.
--   saffron   (default) Tap Thali amber
--   malachite green stone
--   ink       dark ink with gold text
-- Owners may change only this column here (column grant + the existing restaurants_update policy,
-- which already limits updates to the restaurant's owner).

alter table public.restaurants
  add column if not exists qr_style text not null default 'saffron';

alter table public.restaurants drop constraint if exists restaurants_qr_style_check;
alter table public.restaurants add constraint restaurants_qr_style_check
  check (qr_style in ('saffron', 'malachite', 'ink'));

grant update (qr_style) on public.restaurants to authenticated;
