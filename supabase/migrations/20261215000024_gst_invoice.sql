-- GST on bills (table + parcel), proper invoice numbers, shop address/phone on the receipt.
--
-- * restaurants: gst_registered, gstin, address, phone (owner edits them in Settings).
--   Not registered  ->  GST must be 0 (bill says "BILL", no tax lines).
--   Registered      ->  bill is a "TAX INVOICE" with GSTIN and CGST + SGST (half each).
-- * One invoice number series per shop per financial year (Apr–Mar, India time), shared by
--   table bills and parcels: e.g. PIN/25-26/000148. Given once, when the bill is first paid;
--   it never changes (an "undo paid" and pay again keeps the same number).
-- * The GST rate, GSTIN, address and phone are copied onto the bill when it gets its number,
--   so changing Settings later never changes an old receipt.
-- * Bill / parcel JSON gain an "invoice" object; nothing else in them changes.

-- ---------------------------------------------------------------------
-- 1. Shop GST details
-- ---------------------------------------------------------------------
alter table public.restaurants
  add column if not exists gst_registered boolean not null default false,
  add column if not exists gstin   text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
  add column if not exists address text check (address is null or char_length(address) between 5 and 200),
  add column if not exists phone   text check (phone is null or phone ~ '^\+?[0-9][0-9 -]{6,18}[0-9]$');

-- shops that already charge tax were treating it as GST
update public.restaurants set gst_registered = true where tax_percent > 0 and not gst_registered;

alter table public.restaurants drop constraint if exists restaurants_gst_rule;
alter table public.restaurants add constraint restaurants_gst_rule
  check (gst_registered or tax_percent = 0);

grant update (gst_registered, gstin, address, phone) on public.restaurants to authenticated;

-- ---------------------------------------------------------------------
-- 2. Invoice number series
-- ---------------------------------------------------------------------
create table if not exists public.invoice_counters (
  restaurant_id uuid not null references public.restaurants (id) on delete cascade,
  fy            text not null check (fy ~ '^[0-9]{2}-[0-9]{2}$'),
  last_no       integer not null default 0 check (last_no >= 0),
  primary key (restaurant_id, fy)
);
alter table public.invoice_counters enable row level security;
revoke all on public.invoice_counters from anon, authenticated;

-- snapshot of what was printed on the bill
alter table public.table_sessions
  add column if not exists invoice_no      text check (invoice_no is null or char_length(invoice_no) <= 30),
  add column if not exists invoice_at      timestamptz,
  add column if not exists inv_gst         boolean,
  add column if not exists inv_gstin       text,
  add column if not exists inv_tax_percent numeric(5,2),
  add column if not exists inv_address     text,
  add column if not exists inv_phone       text;
alter table public.parcels
  add column if not exists invoice_no      text check (invoice_no is null or char_length(invoice_no) <= 30),
  add column if not exists invoice_at      timestamptz,
  add column if not exists inv_gst         boolean,
  add column if not exists inv_gstin       text,
  add column if not exists inv_tax_percent numeric(5,2),
  add column if not exists inv_address     text,
  add column if not exists inv_phone       text;
create unique index if not exists table_sessions_invoice_no on public.table_sessions (restaurant_id, invoice_no)
  where invoice_no is not null;
create unique index if not exists parcels_invoice_no on public.parcels (restaurant_id, invoice_no)
  where invoice_no is not null;

-- Indian financial year label (Apr–Mar, India time): 15 Dec 2026 -> '26-27', 10 Feb 2027 -> '26-27'.
create or replace function app_private.fy_label(p_at timestamptz)
returns text language sql immutable set search_path = ''
as $$
  select to_char(y, 'FM00') || '-' || to_char((y + 1) % 100, 'FM00')
    from (select (extract(year from (p_at at time zone 'Asia/Kolkata'))::int
                  - case when extract(month from (p_at at time zone 'Asia/Kolkata')) < 4 then 1 else 0 end) % 100 as y) s;
$$;

-- Next number for this shop. Short prefix from the shop's link name: 'pinkys-kitchen' -> 'PIN'.
create or replace function app_private.next_invoice_no(p_restaurant_id uuid, p_at timestamptz)
returns text language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_fy     text := app_private.fy_label(p_at);
  v_no     integer;
  v_prefix text;
begin
  insert into public.invoice_counters as c (restaurant_id, fy, last_no)
  values (p_restaurant_id, v_fy, 1)
  on conflict (restaurant_id, fy) do update set last_no = c.last_no + 1
  returning c.last_no into v_no;
  select upper(left(regexp_replace(r.slug, '[^a-z0-9]', '', 'g'), 3)) into v_prefix
    from public.restaurants r where r.id = p_restaurant_id;
  return coalesce(nullif(v_prefix, ''), 'INV') || '/' || v_fy || '/' || to_char(v_no, 'FM000000');
end;
$$;
revoke execute on function app_private.next_invoice_no(uuid, timestamptz) from public, anon, authenticated;

-- Table bill: number it the first time it becomes paid.
create or replace function app_private.session_invoice_trg()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_rest public.restaurants;
begin
  if new.status = 'paid' and new.invoice_no is null then
    select * into v_rest from public.restaurants r where r.id = new.restaurant_id;
    new.invoice_at      := coalesce(new.paid_at, now());
    new.invoice_no      := app_private.next_invoice_no(new.restaurant_id, new.invoice_at);
    new.inv_gst         := v_rest.gst_registered;
    new.inv_gstin       := case when v_rest.gst_registered then v_rest.gstin end;
    new.inv_tax_percent := v_rest.tax_percent;
    new.inv_address     := v_rest.address;
    new.inv_phone       := v_rest.phone;
  end if;
  return new;
end;
$$;
drop trigger if exists session_invoice on public.table_sessions;
create trigger session_invoice before update of status on public.table_sessions
  for each row execute function app_private.session_invoice_trg();

-- Parcel: number it when the first payment comes in (add-ons keep the same number).
create or replace function app_private.parcel_invoice_trg()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_rest public.restaurants;
begin
  if new.paid_total > 0 and new.invoice_no is null then
    select * into v_rest from public.restaurants r where r.id = new.restaurant_id;
    new.invoice_at      := now();
    new.invoice_no      := app_private.next_invoice_no(new.restaurant_id, new.invoice_at);
    new.inv_gst         := v_rest.gst_registered;
    new.inv_gstin       := case when v_rest.gst_registered then v_rest.gstin end;
    new.inv_tax_percent := v_rest.tax_percent;
    new.inv_address     := v_rest.address;
    new.inv_phone       := v_rest.phone;
  end if;
  return new;
end;
$$;
drop trigger if exists parcel_invoice on public.parcels;
create trigger parcel_invoice before update of paid_total on public.parcels
  for each row execute function app_private.parcel_invoice_trg();

-- ---------------------------------------------------------------------
-- 3. "invoice" object on bill + parcel JSON
-- ---------------------------------------------------------------------
-- CGST and SGST are always half each (restaurants supply within their own state).
create or replace function app_private.invoice_json(
  p_no text, p_at timestamptz, p_gst boolean, p_gstin text, p_rate numeric,
  p_address text, p_phone text, p_tax numeric, p_payments jsonb)
returns jsonb language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'no', p_no,
    'at', p_at,
    'gst', coalesce(p_gst, false),
    'gstin', p_gstin,
    'rate', coalesce(p_rate, 0),
    'state_code', left(p_gstin, 2),
    'cgst', round(coalesce(p_tax, 0) / 2, 2),
    'sgst', coalesce(p_tax, 0) - round(coalesce(p_tax, 0) / 2, 2),
    'sac', '996331',
    'address', p_address,
    'phone', p_phone,
    'payments', coalesce(p_payments, '[]'::jsonb));
$$;

-- keep the old builders, add the invoice object on top
do $$
begin
  if to_regprocedure('app_private.session_bill_json_base(uuid, uuid, boolean)') is null then
    alter function app_private.session_bill_json(uuid, uuid, boolean) rename to session_bill_json_base;
  end if;
  if to_regprocedure('app_private.parcel_json_base(uuid)') is null then
    alter function app_private.parcel_json(uuid) rename to parcel_json_base;
  end if;
end $$;

create or replace function app_private.session_bill_json(p_session_id uuid, p_viewer uuid, p_for_staff boolean)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select app_private.session_bill_json_base(p_session_id, p_viewer, p_for_staff)
         || jsonb_build_object('invoice', app_private.invoice_json(
              s.invoice_no, s.invoice_at,
              coalesce(s.inv_gst, r.gst_registered),
              case when s.invoice_no is null then case when r.gst_registered then r.gstin end else s.inv_gstin end,
              coalesce(s.inv_tax_percent, r.tax_percent),
              case when s.invoice_no is null then r.address else s.inv_address end,
              case when s.invoice_no is null then r.phone else s.inv_phone end,
              s.tax_total,
              (select jsonb_agg(jsonb_build_object('method', x.method, 'amount', x.amount) order by x.method)
                 from (select p.method, sum(p.amount) as amount from public.payments p
                        where p.session_id = s.id and p.reversed_at is null group by p.method) x)))
    from public.table_sessions s join public.restaurants r on r.id = s.restaurant_id
   where s.id = p_session_id;
$$;

create or replace function app_private.parcel_json(p_parcel_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select app_private.parcel_json_base(p_parcel_id)
         || jsonb_build_object('invoice', app_private.invoice_json(
              p.invoice_no, p.invoice_at,
              coalesce(p.inv_gst, r.gst_registered),
              case when p.invoice_no is null then case when r.gst_registered then r.gstin end else p.inv_gstin end,
              coalesce(p.inv_tax_percent, r.tax_percent),
              case when p.invoice_no is null then r.address else p.inv_address end,
              case when p.invoice_no is null then r.phone else p.inv_phone end,
              (select coalesce(sum(x.tax_total), 0) from public.parcel_rounds x
                where x.parcel_id = p.id and x.status = 'paid'),
              (select jsonb_agg(jsonb_build_object('method', y.method, 'amount', y.amount) order by y.method)
                 from (select coalesce(x.pay_method, 'upi') as method, sum(x.total) as amount
                         from public.parcel_rounds x
                        where x.parcel_id = p.id and x.status = 'paid' group by 1) y)))
    from public.parcels p join public.restaurants r on r.id = p.restaurant_id
   where p.id = p_parcel_id;
$$;

revoke execute on function app_private.session_bill_json(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function app_private.session_bill_json_base(uuid, uuid, boolean) from public, anon, authenticated;
revoke execute on function app_private.parcel_json(uuid) from public, anon, authenticated;
revoke execute on function app_private.parcel_json_base(uuid) from public, anon, authenticated;
revoke execute on function app_private.invoice_json(text, timestamptz, boolean, text, numeric, text, text, numeric, jsonb) from public, anon, authenticated;
