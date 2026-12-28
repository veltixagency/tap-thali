-- Migration 32: own bill per phone at a table, order again after paying, live menu.
begin;
create extension if not exists pgtap with schema extensions;

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;
create table tests.vars (k text primary key, v text);
grant all on tests.vars to anon, authenticated, service_role;
create function tests.v(p_k text) returns text language sql as $$ select v from tests.vars where k = p_k $$;
create function tests.act_as(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
insert into auth.users (id, email, is_anonymous, aud, role)
select ('c0000000-0000-4000-a000-00000000000' || n)::uuid, null, true, 'authenticated', 'authenticated'
  from generate_series(1, 4) n;
create function tests.place(p_n int, p_table text, p_key text, p_name text) returns text language plpgsql as $$
declare v jsonb;
begin
  perform tests.act_as(('c0000000-0000-4000-a000-00000000000' || p_n)::uuid);
  v := public.customer_place_order(p_table, '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', p_key, p_name);
  return v ->> 'order_id';
end $$;
create function tests.bill_of(p_order text) returns uuid language sql security definer as $$
  select session_id from public.orders where id = p_order::uuid $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

select plan(30);
\set T1 '\'demo-spice-garden-table-01\''
\set OWNER '\'00000000-0000-4000-a000-000000000002\''

-- ---------- two friends, one table ----------
insert into tests.vars select 'a1', tests.place(1, :T1, 'own-key-a1', 'Riya'); reset role;
insert into tests.vars select 'b1', tests.place(2, :T1, 'own-key-b1', 'Sneha'); reset role;
select isnt(tests.bill_of(tests.v('a1')), tests.bill_of(tests.v('b1')), 'two phones at one table have two bills');
select is((select count(*)::int from public.table_sessions where status = 'open'), 2, 'both bills run together');

select tests.act_as(:OWNER);
select is(jsonb_array_length(public.owner_live_board() -> 'pending'), 2, 'both requests reach the owner');
select is((select jsonb_array_length(t -> 'sessions') from jsonb_array_elements(public.owner_live_board() -> 'tables') t
            where (t ->> 'number')::int = 1), 2, 'the table shows both bills');
select ok((select t -> 'session' ->> 'id' is not null from jsonb_array_elements(public.owner_live_board() -> 'tables') t
            where (t ->> 'number')::int = 1), 'older owner app still gets one bill');
select public.owner_decide_order(tests.v('a1')::uuid, 'accept');
select is((select (m ->> 'new_phone')::boolean from jsonb_array_elements(public.owner_live_board() -> 'pending_meta') m
            where m ->> 'id' = tests.v('b1')), true, 'a new phone at a table with food is marked');
select public.owner_decide_order(tests.v('b1')::uuid, 'accept');
select is((select jsonb_agg(b ->> 'customer_name' order by b ->> 'customer_name')
             from jsonb_array_elements(public.owner_live_board() -> 'tables') t, jsonb_array_elements(t -> 'sessions') b),
          '["Riya", "Sneha"]'::jsonb, 'each bill carries its guest name');
select is((select count(distinct b -> 'tokens' ->> 0)::int
             from jsonb_array_elements(public.owner_live_board() -> 'tables') t, jsonb_array_elements(t -> 'sessions') b),
          2, 'each bill carries its own token');
select is(jsonb_array_length(public.owner_table_bills((select id from public.tables where qr_token = :T1)) -> 'bills'), 2,
          'opening the table returns both bills');
reset role;

select tests.act_as('c0000000-0000-4000-a000-000000000001');
select is(jsonb_array_length(public.customer_get_my_session(:T1) -> 'session' -> 'rounds'), 1, 'a guest sees only their own dishes');
select throws_ok($$ select public.owner_table_bills((select id from public.tables limit 1)) $$, 'P0001', null, 'a guest cannot open a table''s bills');
select public.customer_request_bill(:T1);
reset role;
select is((select status from public.table_sessions where id = tests.bill_of(tests.v('b1'))), 'open',
          'one guest asking for the bill does not lock the friend');

-- ---------- third phone looks: nobody else's bill ----------
select tests.act_as('c0000000-0000-4000-a000-000000000003');
select is(public.customer_get_my_session(:T1) -> 'session', 'null'::jsonb, 'a new phone sees no bill');
select is((public.customer_get_my_session(:T1) ->> 'table_has_active_session')::boolean, false, 'and is free to order');
reset role;

-- ---------- pay one, the other keeps running (also in strict mode) ----------
update public.restaurants set strict_mode = true where id = '10000000-0000-4000-a000-000000000001';
update public.tables set is_open = true where qr_token = :T1;
select tests.act_as(:OWNER);
select is((select public.owner_mark_paid(s.id, jsonb_build_array(jsonb_build_object('method', 'upi', 'amount', s.grand_total))) ->> 'status'
             from (select (b ->> 'id')::uuid as id, (b ->> 'grand_total')::numeric as grand_total
                     from jsonb_array_elements(public.owner_live_board() -> 'tables') t, jsonb_array_elements(t -> 'sessions') b
                    where b ->> 'customer_name' = 'Riya') s), 'paid', 'Riya pays her own bill');
reset role;
select is((select status from public.table_sessions where id = tests.bill_of(tests.v('b1'))), 'open', 'Sneha''s bill keeps running');
select is((select is_open from public.tables where qr_token = :T1), true, 'the table stays open while a friend is eating');
update public.restaurants set strict_mode = false where id = '10000000-0000-4000-a000-000000000001';

-- ---------- order again: new bill, new token ----------
insert into tests.vars select 'a2', tests.place(1, :T1, 'own-key-a2', 'Riya'); reset role;
select isnt(tests.bill_of(tests.v('a2')), tests.bill_of(tests.v('a1')), 'ordering again after paying starts a new bill');
select tests.act_as(:OWNER);
select public.owner_decide_order(tests.v('a2')::uuid, 'accept');
select is((public.owner_undo_payment(tests.bill_of(tests.v('a1'))) ->> 'status'), 'at_counter',
          'undoing the old payment does not mix with the new bill');
reset role;
select isnt((select token_no from public.orders where id = tests.v('a2')::uuid),
            (select token_no from public.orders where id = tests.v('a1')::uuid), 'the new order has a new token');

-- ---------- move the whole party ----------
select tests.act_as(:OWNER);
select public.owner_move_table(tests.bill_of(tests.v('a2')), (select id from public.tables where qr_token = 'demo-spice-garden-table-05'));
select lives_ok($$ select public.owner_move_table(tests.bill_of(tests.v('b1')), (select id from public.tables where qr_token = 'demo-spice-garden-table-05')) $$,
                'friends can be moved to the same new table');
reset role;
insert into tests.vars select 'c1', tests.place(3, :T1, 'own-key-c1', 'Dev'); reset role;
select tests.act_as(:OWNER);
select throws_ok($$ select public.owner_move_table(tests.bill_of(tests.v('b1')), (select id from public.tables where qr_token = 'demo-spice-garden-table-01')) $$,
                 'P0001', 'TABLE_BUSY', 'but not onto a table with other guests');
reset role;
insert into tests.vars select 'b2', tests.place(2, :T1, 'own-key-b2', 'Sneha'); reset role;
select is(tests.bill_of(tests.v('b2')), tests.bill_of(tests.v('b1')), 'a moved guest keeps ordering on their bill with the old QR');

-- ---------- live menu ----------
select tests.act_as('c0000000-0000-4000-a000-000000000003');
insert into tests.vars select 'v0', public.customer_get_table(:T1) ->> 'menu_version';
select ok(app_private.can_listen('menu:10000000-0000-4000-a000-000000000001'), 'a guest may listen to menu pings');
select ok(not app_private.can_listen('restaurant:10000000-0000-4000-a000-000000000001'), 'but not to the owner channel');
reset role;
select tests.act_as(:OWNER);
update public.menu_items set is_available = false where id = '30000000-0000-4000-a000-000000000008';
reset role;
select tests.act_as('c0000000-0000-4000-a000-000000000003');
select is((public.customer_get_my_session(:T1) ->> 'menu_version')::bigint, tests.v('v0')::bigint + 1, 'sold out raises the menu version by one');
select is((select (i ->> 'is_available')::boolean from jsonb_array_elements(public.customer_get_table(:T1) -> 'menu') c,
                  jsonb_array_elements(c -> 'items') i where i ->> 'id' = '30000000-0000-4000-a000-000000000008'), false,
          'the guest menu says sold out');
reset role;
select tests.act_as(:OWNER);
select public.owner_heartbeat();
select public.owner_set_tables_ordering(array[(select id from public.tables where qr_token = :T1)], true);
reset role;
select is(app_private.menu_version('10000000-0000-4000-a000-000000000001'), tests.v('v0')::bigint + 2,
          'a table switch counts too; the owner heartbeat does not');
select tests.act_as('c0000000-0000-4000-a000-000000000003');
select is(public.customer_get_table(:T1) ->> 'ordering_status', 'table_closed', 'the guest page learns the table is off');
select throws_ok($$ select * from app_private.menu_versions $$, '42501', null, 'the version table itself is private');
reset role;

select * from finish();
rollback;
