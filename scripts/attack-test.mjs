// Attacker simulation against a real PostgreSQL with all migrations + seed.
// Each attack runs as the role/user an attacker would have and must be BLOCKED.
// Run with: bash scripts/attack-test.sh   (builds a throwaway database first)
import pg from 'pg';

const db = new pg.Client({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT),
  user: 'postgres',
  database: 'app',
});
await db.connect();

const R1 = '10000000-0000-4000-a000-000000000001';
const OWNER1 = '00000000-0000-4000-a000-000000000002';
const OWNER2 = '00000000-0000-4000-a000-000000000004';
const A = 'aa000000-0000-4000-a000-00000000000a'; // victim phone
const B = 'bb000000-0000-4000-a000-00000000000b'; // attacker phone
const C = 'cc000000-0000-4000-a000-00000000000c'; // second attacker phone (B already has a waiting order)

async function as(uid, sql, params = []) {
  await db.query('begin');
  try {
    if (uid === 'anon') {
      await db.query(`select set_config('request.jwt.claims', '{"role":"anon"}', true)`);
      await db.query('set local role anon');
    } else if (uid) {
      await db.query(`select set_config('request.jwt.claims', $1, true)`, [
        JSON.stringify({ sub: uid, role: 'authenticated' }),
      ]);
      await db.query('set local role authenticated');
    }
    const r = await db.query(sql, params);
    await db.query('commit');
    return { ok: true, rows: r.rows };
  } catch (e) {
    await db.query('rollback');
    return { ok: false, code: e.code, msg: e.message };
  }
}
const one = async (uid, sql, params) => {
  const r = await as(uid, sql, params);
  if (!r.ok) throw new Error(`setup failed: ${r.msg}`);
  return r.rows[0] ? Object.values(r.rows[0])[0] : null;
};

// ---------- setup: victim A orders at table 1, owner accepts ----------
await db.query(
  `insert into auth.users (id, is_anonymous) values ($1, true), ($2, true), ($3, true)`,
  [A, B, C],
);
const placed = await one(
  A,
  `select public.customer_place_order('demo-spice-garden-table-01',
  '[{"item_id":"30000000-0000-4000-a000-000000000005","qty":1}]', 'victim-key-0001', 'Victim', 'secret note')`,
);
const orderA = placed.order_id;
const sessA = placed.session_id;
await one(OWNER1, `select public.owner_decide_order($1, 'accept')`, [orderA]);
const itemA = await one(null, `select id from public.order_items where order_id = $1`, [orderA]);

const results = [];
async function attack(name, uid, sql, params, isBlocked, how) {
  const r = await as(uid, sql, params);
  const blocked = isBlocked(r);
  results.push({
    attack: name,
    result: blocked ? 'BLOCKED' : 'NOT BLOCKED ✗',
    how: blocked ? how(r) : JSON.stringify(r).slice(0, 120),
  });
}
const err = (code) => (r) => !r.ok && (r.msg === code || r.code === code);
const said = (r) =>
  r.ok ? 'returned nothing useful' : `${r.code === 'P0001' ? r.msg : `${r.code} ${r.msg}`}`;

// IDOR
await attack(
  "IDOR: phone B reads phone A's bill via its QR",
  B,
  `select public.customer_get_my_session('demo-spice-garden-table-01') -> 'session' as s`,
  [],
  (r) => r.ok && r.rows[0].s === null,
  () => 'session = null (B never ordered at this bill)',
);
await attack(
  "IDOR: phone B cancels phone A's order by id",
  B,
  `select public.customer_cancel_pending_order($1)`,
  [orderA],
  err('ORDER_NOT_CANCELLABLE'),
  said,
);
await attack(
  'IDOR: phone B reads orders table directly',
  B,
  `select count(*)::int as n from public.orders`,
  [],
  (r) => r.ok && r.rows[0].n === 0,
  () => 'RLS returns 0 rows',
);
await attack(
  "IDOR: phone B listens to A's realtime channel",
  B,
  `select app_private.can_listen('session:' || $1) as ok`,
  [sessA],
  (r) => r.ok && r.rows[0].ok === false,
  () => 'can_listen() = false (RLS on realtime.messages)',
);
await attack(
  "Other restaurant: owner 2 opens owner 1's bill",
  OWNER2,
  `select public.owner_get_session($1)`,
  [sessA],
  err('NOT_ALLOWED'),
  said,
);
await attack(
  "Other restaurant: owner 2 adds discount on owner 1's bill",
  OWNER2,
  `select public.owner_add_discount($1, 'percent', 100, 'free food')`,
  [sessA],
  err('NOT_ALLOWED'),
  said,
);
await attack(
  "Other restaurant: owner 2 marks owner 1's item not served",
  OWNER2,
  `select public.owner_mark_item($1, 'not_served')`,
  [itemA],
  err('NOT_ALLOWED'),
  said,
);
await attack(
  "Other restaurant: owner 2 marks owner 1's bill paid",
  OWNER2,
  `select public.owner_mark_paid($1, '[{"method":"cash","amount":336}]')`,
  [sessA],
  err('NOT_ALLOWED'),
  said,
);
await attack(
  'Other restaurant: item id of restaurant 2 in an order',
  B,
  `select public.customer_place_order('demo-spice-garden-table-02', '[{"item_id":"30000000-0000-4000-a000-000000000011","qty":1}]', 'cross-rest-0001')`,
  [],
  err('ITEM_UNAVAILABLE'),
  said,
);

// Customers calling owner / admin functions
await attack(
  'Customer phone accepts orders (owner RPC)',
  B,
  `select public.owner_decide_order($1, 'accept')`,
  [orderA],
  err('NOT_ALLOWED'),
  said,
);
await attack(
  'No-login browser calls owner RPC',
  'anon',
  `select public.owner_live_board()`,
  [],
  err('42501'),
  said,
);
await attack(
  'Owner calls admin-only create_restaurant',
  OWNER1,
  `select public.admin_create_restaurant('x','evil-rest',$1,1)`,
  [OWNER1],
  err('42501'),
  said,
);
await attack(
  'Owner suspends another restaurant (admin RPC)',
  OWNER1,
  `select public.admin_set_restaurant_status('10000000-0000-4000-a000-000000000002', false)`,
  [],
  err('NOT_ALLOWED'),
  said,
);
await attack(
  'Customer inserts an order row directly',
  B,
  `insert into public.orders (restaurant_id, session_id, round_no, device_user_id, idempotency_key) values ($1, $2, 9, $3, 'direct-insert-01')`,
  [R1, sessA, B],
  err('42501'),
  said,
);
await attack(
  'Owner sets a price-free order line directly',
  OWNER1,
  `update public.order_items set line_total = 0 where id = $1`,
  [itemA],
  err('42501'),
  said,
);

// Tampering
await attack(
  'Price tampering: price/total fields in the request',
  B,
  `select (public.customer_place_order('demo-spice-garden-table-03', '[{"item_id":"30000000-0000-4000-a000-000000000005","qty":1,"price":1,"line_total":1}]', 'tamper-key-0001') ->> 'order_id')::uuid as id`,
  [],
  (r) => r.ok,
  () => 'extra fields ignored; database priced it at ₹320',
);
const tampered = (
  await db.query(
    `select line_total from public.order_items oi join public.orders o on o.id = oi.order_id where o.idempotency_key = 'tamper-key-0001'`,
  )
).rows[0];
results.at(-1).how += ` (stored line_total = ${tampered.line_total})`;
if (Number(tampered.line_total) !== 320) results.at(-1).result = 'NOT BLOCKED ✗';
await attack(
  'Quantity 0',
  A,
  `select public.customer_place_order('demo-spice-garden-table-01', '[{"item_id":"30000000-0000-4000-a000-000000000005","qty":0}]', 'qty-zero-00001')`,
  [],
  err('ITEMS_INVALID'),
  said,
);
await attack(
  'Quantity 999',
  A,
  `select public.customer_place_order('demo-spice-garden-table-01', '[{"item_id":"30000000-0000-4000-a000-000000000005","qty":999}]', 'qty-big-000001')`,
  [],
  err('ITEMS_INVALID'),
  said,
);
await attack(
  "Replay: phone B re-uses phone A's idempotency key",
  B,
  `select public.customer_place_order('demo-spice-garden-table-01', '[{"item_id":"30000000-0000-4000-a000-000000000005","qty":1}]', 'victim-key-0001')`,
  [],
  err('INPUT_INVALID'),
  said,
);
await attack(
  "Replay: owner 2 re-uses owner 1's offline action id",
  OWNER2,
  `select public.owner_heartbeat()`,
  [],
  (r) => r.ok,
  () => 'n/a',
);
results.pop();
await one(
  OWNER1,
  `select public.owner_set_table_open((select id from public.tables where restaurant_id = $1 and number = 5), true, 'cccccccc-0000-4000-a000-000000000001')`,
  [R1],
);
await attack(
  'Replay: another login re-uses an offline action id',
  '00000000-0000-4000-a000-000000000003',
  `select public.owner_set_table_open((select id from public.tables where restaurant_id = $1 and number = 5), true, 'cccccccc-0000-4000-a000-000000000001')`,
  [R1],
  err('INPUT_INVALID'),
  said,
);

// Injection + XSS (stored as plain text; the UI never renders HTML — proven by Playwright)
const sqli = `'); drop table public.orders; --`;
await attack(
  'SQL injection in an item id',
  C,
  `select public.customer_place_order('demo-spice-garden-table-04', $1::jsonb, 'sqli-id-000001')`,
  [JSON.stringify([{ item_id: "1' OR '1'='1", qty: 1 }])],
  err('ITEMS_INVALID'),
  said,
);
await attack(
  'SQL injection in the note',
  C,
  `select public.customer_place_order('demo-spice-garden-table-04', '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'sqli-note-0001', 'x', $1) ->> 'status' as s`,
  [sqli],
  (r) => r.ok,
  () => 'stored as text (parameters, no dynamic SQL); orders table still there',
);
const still = (await db.query(`select count(*)::int as n from public.orders`)).rows[0].n;
if (!(still > 0)) results.at(-1).result = 'NOT BLOCKED ✗';
await attack(
  'SQL injection in the QR token',
  'anon',
  `select public.customer_get_table($1)`,
  [`x' or '1'='1' --  padding`],
  err('QR_INVALID'),
  said,
);
await attack(
  'XSS in a menu item name (owner)',
  OWNER1,
  `update public.menu_items set name = '<img src=x onerror=alert(1)>' where id = '30000000-0000-4000-a000-000000000010' returning name`,
  [],
  (r) => r.ok,
  () =>
    'stored as text; React renders it as text, never HTML (no dangerouslySetInnerHTML; Playwright XSS test)',
);
await attack(
  'Very long note (2,000 chars)',
  B,
  `select public.customer_place_order('demo-spice-garden-table-04', '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'long-note-0001', null, repeat('a', 2000))`,
  [],
  err('INPUT_TOO_LONG'),
  said,
);

// Session / table rules
await one(OWNER1, `select public.owner_mark_paid($1, '[{"method":"cash","amount":336}]')`, [sessA]);
await attack(
  'Ordering on a closed (paid) bill: ask for its bill again',
  A,
  `select public.customer_request_bill('demo-spice-garden-table-01')`,
  [],
  err('NO_ACTIVE_SESSION'),
  said,
);
await attack(
  'Strict mode: order from outside on a table staff did not open',
  B,
  `select public.customer_place_order('demo-chai-point-table-03', '[{"item_id":"30000000-0000-4000-a000-000000000011","qty":1}]', 'strict-key-0001')`,
  [],
  err('TABLE_CLOSED'),
  said,
);
await attack(
  'Old / random QR token',
  B,
  `select public.customer_get_table('random-token-that-does-not-exist')`,
  [],
  err('QR_INVALID'),
  said,
);
await db.query(
  `insert into public.blocked_devices (restaurant_id, device_user_id) values ($1, $2)`,
  [R1, B],
);
await attack(
  'Blocked phone orders again',
  B,
  `select public.customer_place_order('demo-spice-garden-table-06', '[{"item_id":"30000000-0000-4000-a000-000000000008","qty":1}]', 'blocked-key-0001')`,
  [],
  err('DEVICE_BLOCKED'),
  said,
);

// Accounts / storage
await attack(
  'Public email self-signup',
  null,
  `insert into auth.users (id, email, is_anonymous) values ('ee000000-0000-4000-a000-00000000000e', 'evil@x.test', false)`,
  [],
  err('SIGNUP_DISABLED'),
  said,
);
const bucket = (
  await db.query(
    `select file_size_limit, allowed_mime_types from storage.buckets where id = 'menu-images'`,
  )
).rows[0];
results.push({
  attack: 'Upload a non-image / a too-big file',
  result:
    bucket &&
    bucket.file_size_limit <= 307200 &&
    !bucket.allowed_mime_types.some((m) => !m.startsWith('image/'))
      ? 'BLOCKED'
      : 'NOT BLOCKED ✗',
  how: `bucket allows only ${bucket?.allowed_mime_types.join(', ')} up to ${Math.round(bucket?.file_size_limit / 1024)} KB (enforced by Supabase Storage)`,
});
await attack(
  "Owner 1 uploads into restaurant 2's photo folder",
  OWNER1,
  `insert into storage.objects (bucket_id, name) values ('menu-images', '10000000-0000-4000-a000-000000000002/evil.webp')`,
  [],
  err('42501'),
  said,
);

results.push({
  attack: 'Brute-force owner login',
  result: 'CONFIG',
  how: 'Supabase Auth rate limit (sign_in_sign_ups 30 / 5 min / IP) — verify on the live project (docs/DEPLOY.md step 5)',
});
results.push({
  attack: 'Mass anonymous sign-ups (bots)',
  result: 'CONFIG',
  how: 'Turnstile captcha + 100 anonymous sign-ins / hour / IP — verify on the live project',
});

console.table(results);
const bad = results.filter((r) => r.result.startsWith('NOT'));
console.log(
  bad.length
    ? `✗ ${bad.length} attack(s) NOT blocked`
    : `✓ All ${results.length - 2} database attacks blocked (2 are server config, checked at deploy)`,
);
await db.end();
process.exit(bad.length ? 1 : 0);
