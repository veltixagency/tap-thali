-- GST on bills + one invoice number series for table bills and parcels.
begin;
create extension if not exists pgtap with schema extensions;
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create table tests.vars (k text primary key, v text);
grant all on tests.vars to anon, authenticated, service_role;
create function tests.v(p_k text) returns text language sql as $$ select v from tests.vars where k = p_k $$;
create function tests.new_customer(p_id uuid) returns uuid language sql as $$
  insert into auth.users (id, email, is_anonymous, aud, role) values (p_id, null, true, 'authenticated', 'authenticated') returning id $$;
create function tests.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
select tests.new_customer('c0000000-0000-4000-a000-000000000041');
select tests.new_customer('c0000000-0000-4000-a000-000000000042');
-- owner1 ...002 (Spice Garden, tax 5%), owner2 ...004 (Chai Point)

select plan(19);

-- ---------- basics ----------
select ok(not has_function_privilege('authenticated', 'app_private.next_invoice_no(uuid, timestamptz)', 'EXECUTE'),
          'nobody can take invoice numbers by hand');
select is(app_private.fy_label('2026-12-15 12:00+05:30'), '26-27', 'Dec 2026 is FY 26-27');
select is(app_private.fy_label('2027-03-31 20:00+00'), '27-28', '1 Apr India time starts the next FY');
select is((select gst_registered from public.restaurants where id = '10000000-0000-4000-a000-000000000001'),
          true, 'a shop that already charged tax is treated as GST registered');

-- ---------- owner settings ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
select throws_ok($$ update public.restaurants set gst_registered = false
                    where id = '10000000-0000-4000-a000-000000000001' $$,
  '23514', null, 'not registered + GST above 0 is refused');
select throws_ok($$ update public.restaurants set gstin = '21ABCDE1234' where id = '10000000-0000-4000-a000-000000000001' $$,
  '23514', null, 'a wrong GSTIN is refused');
select lives_ok($$ update public.restaurants
                      set gstin = '21ABCDE1234F1Z5', address = 'Shop 4, Saheed Nagar, Bhubaneswar', phone = '+91 93378 05959'
                    where id = '10000000-0000-4000-a000-000000000001' $$,
  'owner saves GSTIN, address and phone');
reset role;

-- ---------- table bill ----------
select tests.act_as('c0000000-0000-4000-a000-000000000041');
insert into tests.vars select 'o1', public.customer_place_order('demo-spice-garden-table-04',
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":2}]', 'gst-inv-0001', 'Guest') ->> 'order_id';
reset role;
insert into tests.vars select 's1', session_id::text from public.orders where id = tests.v('o1')::uuid;

select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_decide_order(tests.v('o1')::uuid, 'accept');
reset role;
insert into tests.vars select 'open', app_private.session_bill_json(tests.v('s1')::uuid, null, true)::text;
select ok((tests.v('open')::jsonb -> 'invoice' ->> 'no') is null, 'an unpaid bill has no invoice number yet');
select is((tests.v('open')::jsonb -> 'invoice' ->> 'gstin'), '21ABCDE1234F1Z5', 'bill shows the GSTIN');

select tests.act_as('00000000-0000-4000-a000-000000000002');
insert into tests.vars select 'paid', public.owner_mark_paid(tests.v('s1')::uuid,
  jsonb_build_array(jsonb_build_object('method', 'upi',
    'amount', (select grand_total from public.table_sessions where id = tests.v('s1')::uuid))))::text;
reset role;
insert into tests.vars select 'bill', app_private.session_bill_json(tests.v('s1')::uuid, null, true)::text;
select matches(tests.v('bill')::jsonb -> 'invoice' ->> 'no', '^SPI/[0-9]{2}-[0-9]{2}/000001$',
               'a paid table bill gets invoice number 000001');
select is(((tests.v('bill')::jsonb -> 'invoice' ->> 'cgst')::numeric + (tests.v('bill')::jsonb -> 'invoice' ->> 'sgst')::numeric),
          (tests.v('bill')::jsonb ->> 'tax_total')::numeric, 'CGST + SGST = GST on the bill');
select is((tests.v('bill')::jsonb -> 'invoice' ->> 'rate')::numeric, 5.00::numeric, 'bill shows the GST rate');
select is((tests.v('bill')::jsonb -> 'invoice' -> 'payments' -> 0 ->> 'method'), 'upi', 'bill lists how it was paid');
select is((tests.v('bill')::jsonb -> 'invoice' ->> 'address'), 'Shop 4, Saheed Nagar, Bhubaneswar', 'bill shows the address');

-- settings change later: old bill keeps what was printed
update public.restaurants set tax_percent = 12, gstin = '21ZZZZZ9999Z1Z5'
 where id = '10000000-0000-4000-a000-000000000001';
select is((app_private.session_bill_json(tests.v('s1')::uuid, null, true) -> 'invoice' ->> 'gstin'), '21ABCDE1234F1Z5',
          'changing Settings never changes an old receipt');

-- ---------- parcel: same number series ----------
select tests.act_as('00000000-0000-4000-a000-000000000002');
insert into tests.vars select 'qr', public.owner_parcel_qr(false) ->> 'qr_token';
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000042');
insert into tests.vars select 'p', public.customer_parcel_order(tests.v('qr'),
  '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'gst-inv-0002')::text;
reset role;
insert into tests.vars select 'pid', tests.v('p')::jsonb -> 'parcel' ->> 'id';
insert into tests.vars select 'rid', (select id::text from public.parcel_rounds where parcel_id = tests.v('pid')::uuid);
insert into tests.vars select 'tok', (select token_no::text from public.parcels where id = tests.v('pid')::uuid);
select tests.act_as('00000000-0000-4000-a000-000000000002');
select public.owner_parcel_decide(tests.v('rid')::uuid, true);
select public.owner_parcel_paid(tests.v('rid')::uuid, tests.v('tok')::integer, 'cash');
reset role;
insert into tests.vars select 'pj', app_private.parcel_json(tests.v('pid')::uuid)::text;
select matches(tests.v('pj')::jsonb -> 'invoice' ->> 'no', '^SPI/[0-9]{2}-[0-9]{2}/000002$',
               'a paid parcel takes the next number in the same series');
select is((tests.v('pj')::jsonb -> 'invoice' ->> 'rate')::numeric, 12.00::numeric, 'parcel uses today''s GST rate');
select is((tests.v('pj')::jsonb -> 'invoice' -> 'payments' -> 0 ->> 'method'), 'cash', 'parcel lists how it was paid');

-- ---------- a shop without GST ----------
update public.restaurants set tax_percent = 0, gst_registered = false
 where id = '10000000-0000-4000-a000-000000000001';
select is((app_private.parcel_json(tests.v('pid')::uuid) -> 'invoice' ->> 'gst')::boolean, true,
          'an old GST parcel stays a tax invoice after GST is switched off');

select * from finish();
rollback;
