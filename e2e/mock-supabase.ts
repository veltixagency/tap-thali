/**
 * In-browser fake of the Supabase HTTP API (Auth, PostgREST, Storage, Edge Functions)
 * used ONLY by Playwright UI tests. It intercepts requests to http://supabase.test.
 *
 * It mimics the shapes supabase-js expects and a simple "your restaurant only" filter,
 * so screens can be tested without Docker. The REAL security rules (RLS, functions)
 * are proven by the pgTAP tests in supabase/tests against real PostgreSQL.
 */
import type { Page, Route, WebSocketRoute } from '@playwright/test';

export const MOCK_URL = 'http://supabase.test';

type Row = Record<string, unknown>;

interface User {
  id: string;
  email: string;
  password: string;
  anonymous?: boolean;
}

interface Sock {
  ws: WebSocketRoute;
  topic: string; // e.g. "realtime:session:<id>"
  joinRef: string | null;
}

const R1 = '10000000-0000-4000-a000-000000000001';
const R2 = '10000000-0000-4000-a000-000000000002';

let seq = 1000;
const uuid = () => `e2e00000-0000-4000-a000-${String(seq++).padStart(12, '0')}`;
const now = () => new Date().toISOString();

export function seedDb() {
  const users: User[] = [
    {
      id: '00000000-0000-4000-a000-000000000001',
      email: 'admin@demo.test',
      password: 'DemoPass1234',
    },
    {
      id: '00000000-0000-4000-a000-000000000002',
      email: 'owner@spicegarden.test',
      password: 'DemoPass1234',
    },
    {
      id: '00000000-0000-4000-a000-000000000003',
      email: 'staff@spicegarden.test',
      password: 'DemoPass1234',
    },
    {
      id: '00000000-0000-4000-a000-000000000004',
      email: 'owner@chaipoint.test',
      password: 'DemoPass1234',
    },
  ];
  const restaurant = (id: string, name: string, slug: string, strict: boolean): Row => ({
    id,
    name,
    slug,
    logo_url: null,
    brand_color: '#C2410C',
    upi_id: `${slug.replace('-', '')}@upi`,
    upi_payee_name: name,
    tax_percent: 5,
    strict_mode: strict,
    geo_lat: null,
    geo_lng: null,
    geo_radius_m: 150,
    is_active: true,
    plan_expires_at: null,
    owner_seen_at: null as string | null,
    guest_wifi_name: id === R1 ? 'SpiceGarden-Guest' : null,
    guest_wifi_password: id === R1 ? 'naan2026' : null,
    last_bill_no: 0,
    created_at: now(),
  });
  const tables: Row[] = [];
  for (const [rid, slug] of [
    [R1, 'spice-garden'],
    [R2, 'chai-point'],
  ]) {
    for (let n = 1; n <= 6; n++)
      tables.push({
        id: uuid(),
        restaurant_id: rid,
        number: n,
        label: null,
        qr_token: `demo-${slug}-table-0${n}`,
        is_active: true,
        is_open: false,
      });
  }
  const cat = (id: string, rid: string, name: string, sort: number): Row => ({
    id,
    restaurant_id: rid,
    name,
    sort_order: sort,
    is_active: true,
    deleted_at: null,
  });
  const item = (
    rid: string,
    cid: string,
    name: string,
    price: number,
    sort: number,
    veg = true,
  ): Row => ({
    id: uuid(),
    restaurant_id: rid,
    category_id: cid,
    name,
    description: null,
    price,
    cost_price: null,
    image_url: null,
    is_veg: veg,
    is_available: true,
    sort_order: sort,
    deleted_at: null,
  });
  const dosa = item(R1, 'c2', 'Masala Dosa', 150, 2);
  dosa.description = 'Choose your spice level';
  const naan = item(R1, 'c2', 'Butter Naan', 40, 3);
  const groups: Row[] = [
    {
      id: 'g-spice',
      restaurant_id: R1,
      item_id: dosa.id,
      name: 'Spice level',
      min_select: 1,
      max_select: 1,
      sort_order: 0,
      deleted_at: null,
    },
    {
      id: 'g-extra',
      restaurant_id: R1,
      item_id: dosa.id,
      name: 'Extra',
      min_select: 0,
      max_select: 2,
      sort_order: 1,
      deleted_at: null,
    },
  ];
  const options: Row[] = [
    {
      id: 'o-mild',
      restaurant_id: R1,
      group_id: 'g-spice',
      name: 'Mild',
      price: 0,
      is_available: true,
      sort_order: 0,
      deleted_at: null,
    },
    {
      id: 'o-hot',
      restaurant_id: R1,
      group_id: 'g-spice',
      name: 'Hot',
      price: 0,
      is_available: true,
      sort_order: 1,
      deleted_at: null,
    },
    {
      id: 'o-butter',
      restaurant_id: R1,
      group_id: 'g-extra',
      name: 'Extra butter',
      price: 20,
      is_available: true,
      sort_order: 0,
      deleted_at: null,
    },
    {
      id: 'o-chutney',
      restaurant_id: R1,
      group_id: 'g-extra',
      name: 'Extra chutney',
      price: 10,
      is_available: true,
      sort_order: 1,
      deleted_at: null,
    },
  ];
  return {
    users,
    restaurants: [
      restaurant(R1, 'Spice Garden', 'spice-garden', false),
      restaurant(R2, 'Chai Point Corner', 'chai-point', true),
    ],
    platform_admins: [{ user_id: users[0].id }],
    staff: [
      {
        restaurant_id: R1,
        user_id: users[1].id,
        role: 'owner',
        display_name: 'Owner',
        can_discount: true,
        can_mark_paid: true,
        must_change_password: true,
      },
      {
        restaurant_id: R1,
        user_id: users[2].id,
        role: 'staff',
        display_name: 'Waiter',
        can_discount: false,
        can_mark_paid: false,
        must_change_password: false,
      },
      {
        restaurant_id: R2,
        user_id: users[3].id,
        role: 'owner',
        display_name: 'Owner',
        can_discount: true,
        can_mark_paid: true,
        must_change_password: false,
      },
    ] as Row[],
    tables,
    categories: [cat('c1', R1, 'Starters', 0), cat('c2', R1, 'Mains', 1), cat('c3', R2, 'Chai', 0)],
    menu_items: [
      item(R1, 'c1', 'Paneer Tikka', 240, 0),
      item(R1, 'c1', 'Chicken 65', 260, 1, false),
      item(R1, 'c2', 'Dal Makhani', 220, 0),
      item(R2, 'c3', 'Masala Chai', 30, 0),
      dosa,
      naan,
    ],
    modifier_groups: groups,
    modifier_options: options,
    uploads: [] as string[],
    // live data (step 3)
    table_sessions: [] as Row[],
    orders: [] as Row[],
    order_items: [] as Row[],
    session_devices: [] as Row[],
    blocked_devices: [] as Row[],
    discounts: [] as Row[],
    payments: [] as Row[],
    service_requests: [] as Row[],
    ratings: [] as Row[],
    processed_actions: {} as Record<string, { actor: string; result: unknown }>,
    sockets: [] as Sock[],
    /** pages that are "offline" for the fake server (requests fail like a dropped connection) */
    offlinePages: new Set<Page>(),
    rpcLog: [] as { fn: string; args: Row; user: string | null }[],
  };
}

export type MockDb = ReturnType<typeof seedDb>;
const SCOPED = [
  'tables',
  'categories',
  'menu_items',
  'modifier_groups',
  'modifier_options',
  'staff',
];

function b64url(obj: object) {
  return Buffer.from(JSON.stringify(obj)).toString('base64url');
}
function tokenFor(u: User) {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: u.id, email: u.email, role: 'authenticated', aud: 'authenticated', exp })}.sig`;
}
function userJson(u: User) {
  return {
    id: u.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: u.email,
    is_anonymous: Boolean(u.anonymous),
    app_metadata: { provider: 'email' },
    user_metadata: {},
    created_at: now(),
  };
}
function session(u: User) {
  return {
    access_token: tokenFor(u),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `refresh-${u.id}`,
    user: userJson(u),
  };
}

/** Attach the fake API to a page. Returns the in-memory database so tests can inspect it. */
export async function mockSupabase(page: Page, db: MockDb = seedDb()): Promise<MockDb> {
  const callerOf = (route: Route): User | null => {
    const auth = route.request().headers()['authorization'] ?? '';
    const token = auth.replace(/^Bearer\s+/i, '');
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    try {
      const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
      return db.users.find((u) => u.id === claims.sub) ?? null;
    } catch {
      return null;
    }
  };
  const isAdmin = (u: User | null) =>
    Boolean(u && db.platform_admins.some((a) => a.user_id === u.id));
  const restaurantOf = (u: User | null) =>
    u ? (db.staff.find((s) => s.user_id === u.id)?.restaurant_id as string | undefined) : undefined;
  const isOwner = (u: User | null) =>
    Boolean(u && db.staff.find((s) => s.user_id === u.id)?.role === 'owner');

  const json = (
    route: Route,
    status: number,
    body: unknown,
    headers: Record<string, string> = {},
  ) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', ...headers },
      body: JSON.stringify(body),
    });

  /** "Row level security" for the fake: you only see your restaurant (admins see restaurants). */
  function visible(table: string, u: User | null): Row[] {
    const rows = (db as unknown as Record<string, Row[]>)[table] ?? [];
    if (!u) return [];
    if (table === 'restaurants')
      return isAdmin(u) ? rows : rows.filter((r) => r.id === restaurantOf(u));
    if (table === 'platform_admins') return rows.filter((r) => r.user_id === u.id);
    if (table === 'staff')
      return rows.filter((r) => r.user_id === u.id || r.restaurant_id === restaurantOf(u));
    if (SCOPED.includes(table)) return rows.filter((r) => r.restaurant_id === restaurantOf(u));
    return [];
  }

  function applyFilters(rows: Row[], params: URLSearchParams): Row[] {
    let out = rows;
    for (const [key, value] of params) {
      if (['select', 'order', 'limit', 'offset', 'columns'].includes(key)) continue;
      const [op, ...rest] = value.split('.');
      const v = rest.join('.');
      if (op === 'eq') out = out.filter((r) => String(r[key]) === v);
      else if (op === 'neq') out = out.filter((r) => String(r[key]) !== v);
      else if (op === 'is' && v === 'null')
        out = out.filter((r) => r[key] === null || r[key] === undefined);
    }
    const order = params.get('order');
    if (order) {
      const keys = order.split(',').map((o) => {
        const [col, dir] = o.split('.');
        return { col, desc: dir === 'desc' };
      });
      out = [...out].sort((a, b) => {
        for (const { col, desc } of keys) {
          const x = a[col] as string | number;
          const y = b[col] as string | number;
          if (x === y) continue;
          return (x > y ? 1 : -1) * (desc ? -1 : 1);
        }
        return 0;
      });
    }
    return out;
  }

  function respondRows(route: Route, rows: Row[]) {
    const wantsObject = (route.request().headers()['accept'] ?? '').includes('vnd.pgrst.object');
    if (wantsObject) {
      if (rows.length !== 1)
        return json(route, 406, {
          code: 'PGRST116',
          message: 'JSON object requested, multiple (or no) rows returned',
        });
      return json(route, 200, rows[0]);
    }
    return json(route, 200, rows);
  }

  // ======================= live ordering (step 3) =======================
  // Mirrors the database rules closely enough for UI tests. The real rules are
  // proven against PostgreSQL by supabase/tests/*.sql.
  const fail = (code: string): never => {
    throw new Error(code);
  };
  const T = (iso: unknown) => new Date(iso as string).getTime();
  const restaurantById = (id: unknown) => db.restaurants.find((r) => r.id === id)!;
  const ownerOffline = (r: Row) =>
    r.owner_seen_at !== null && T(r.owner_seen_at) < Date.now() - 60_000;
  const isLive = (r: Row) =>
    r.is_active && (!r.plan_expires_at || T(r.plan_expires_at) > Date.now());
  /** Running bills of a table (every phone has its own), and the one of a given phone. */
  const runningAt = (tableId: unknown) =>
    db.table_sessions.filter(
      (x) => x.table_id === tableId && ['open', 'bill_requested'].includes(x.status as string),
    );
  const openSessionOf = (tableId: unknown, device?: unknown) =>
    runningAt(tableId).find(
      (x) =>
        device === undefined ||
        db.session_devices.some((d) => d.session_id === x.id && d.device_user_id === device),
    );
  const guestOf = (ses: Row) => {
    const orders = db.orders.filter((o) => o.session_id === ses.id);
    return {
      customer_name: orders.filter((o) => o.customer_name).pop()?.customer_name ?? null,
      tokens: orders.filter((o) => o.status === 'accepted' && o.token_no).map((o) => o.token_no),
    };
  };
  const liveBill = (ses: Row) => {
    recalc(ses.id);
    const count = (st: string) =>
      db.orders.filter((o) => o.session_id === ses.id && o.status === st).length;
    return {
      id: ses.id,
      status: ses.status,
      bill_no: ses.bill_no,
      grand_total: ses.grand_total,
      opened_at: ses.opened_at,
      pending_count: count('pending'),
      accepted_count: count('accepted'),
      ...guestOf(ses),
    };
  };
  /** The owner changed something guests can see. */
  function menuChanged(rid: unknown) {
    const r = restaurantById(rid);
    r.menu_version = Number(r.menu_version ?? 0) + 1;
    for (const x of db.sockets.filter((x) => x.topic === `realtime:menu:${rid}`)) {
      try {
        x.ws.send(
          JSON.stringify([
            x.joinRef,
            null,
            x.topic,
            'broadcast',
            { type: 'broadcast', event: 'menu', payload: {} },
          ]),
        );
      } catch {
        /* socket closed */
      }
    }
  }

  const callJson = (x: Row) => ({
    id: x.id,
    kind: x.kind,
    note: x.note,
    status: x.status,
    created_at: x.created_at,
    accepted_at: x.accepted_at,
    done_at: x.done_at,
  });

  function broadcast(rid: unknown, sessionId: unknown) {
    for (const s of db.sockets) {
      if (
        s.topic === `realtime:restaurant:${rid}` ||
        (sessionId && s.topic === `realtime:session:${sessionId}`)
      ) {
        try {
          s.ws.send(
            JSON.stringify([
              s.joinRef,
              null,
              s.topic,
              'broadcast',
              { type: 'broadcast', event: 'changed', payload: {} },
            ]),
          );
        } catch {
          /* socket closed */
        }
      }
    }
  }

  function cancelIfEmpty(sessionId: unknown) {
    const ses = db.table_sessions.find((x) => x.id === sessionId);
    if (
      ses &&
      ses.status === 'open' &&
      !db.orders.some(
        (o) => o.session_id === sessionId && ['pending', 'accepted'].includes(o.status as string),
      )
    ) {
      ses.status = 'cancelled';
      ses.closed_at = now();
    }
  }

  function expire(rid: unknown) {
    const r = restaurantById(rid);
    for (const o of db.orders.filter((x) => x.restaurant_id === rid && x.status === 'pending')) {
      if (ownerOffline(r)) {
        if (T(o.expires_at) < Date.now() + 9 * 60_000)
          o.expires_at = new Date(Date.now() + 600_000).toISOString();
      } else if (T(o.expires_at) <= Date.now()) {
        o.status = 'expired';
        cancelIfEmpty(o.session_id);
        broadcast(rid, o.session_id);
      }
    }
  }

  function recalc(sessionId: unknown) {
    const ses = db.table_sessions.find((x) => x.id === sessionId)!;
    const r = restaurantById(ses.restaurant_id);
    const accepted = new Set(
      db.orders
        .filter((o) => o.session_id === sessionId && o.status === 'accepted')
        .map((o) => o.id),
    );
    const sub = db.order_items
      .filter((i) => accepted.has(i.order_id) && i.status === 'active')
      .reduce((s, i) => s + (i.line_total as number), 0);
    let disc = 0;
    for (const d of db.discounts.filter((x) => x.session_id === sessionId && !x.removed)) {
      const base = d.order_item_id
        ? Number(
            db.order_items.find((i) => i.id === d.order_item_id && i.status === 'active')
              ?.line_total ?? 0,
          )
        : sub;
      disc +=
        d.type === 'flat'
          ? Math.min(Number(d.value), base)
          : Math.round(base * Number(d.value)) / 100;
    }
    disc = Math.min(disc, sub);
    const tax = Math.round((sub - disc) * (r.tax_percent as number)) / 100;
    const raw = sub - disc + tax;
    const grand = Math.round(raw);
    Object.assign(ses, {
      subtotal: sub,
      discount_total: disc,
      tax_total: tax,
      round_off: Math.round((grand - raw) * 100) / 100,
      grand_total: grand,
    });
  }

  function touchOwner(rid: unknown) {
    const r = restaurantById(rid);
    if (ownerOffline(r)) {
      for (const o of db.orders.filter((x) => x.restaurant_id === rid && x.status === 'pending')) {
        o.expires_at = new Date(Math.max(T(o.expires_at), Date.now() + 600_000)).toISOString();
      }
    }
    r.owner_seen_at = now();
  }

  function menuOf(rid: unknown) {
    return db.categories
      .filter((c) => c.restaurant_id === rid && c.is_active && !c.deleted_at)
      .sort((a, b) => (a.sort_order as number) - (b.sort_order as number))
      .map((c) => ({
        id: c.id,
        name: c.name,
        items: db.menu_items
          .filter((i) => i.category_id === c.id && !i.deleted_at)
          .sort((a, b) => (a.sort_order as number) - (b.sort_order as number))
          .map((i) => ({
            id: i.id,
            name: i.name,
            description: i.description,
            price: i.price,
            image_url: i.image_url,
            is_veg: i.is_veg,
            is_available: i.is_available,
            groups: db.modifier_groups
              .filter((g) => g.item_id === i.id && !g.deleted_at)
              .map((g) => ({
                id: g.id,
                name: g.name,
                min_select: g.min_select,
                max_select: g.max_select,
                options: db.modifier_options
                  .filter((o) => o.group_id === g.id && !o.deleted_at)
                  .map((o) => ({
                    id: o.id,
                    name: o.name,
                    price: o.price,
                    is_available: o.is_available,
                  })),
              })),
          })),
      }));
  }

  function billJson(sessionId: unknown, viewer: string | null, forStaff: boolean) {
    const ses = db.table_sessions.find((x) => x.id === sessionId)!;
    const tbl = db.tables.find((x) => x.id === ses.table_id)!;
    return {
      ...ses,
      table_number: tbl.number,
      rounds: db.orders
        .filter((o) => o.session_id === sessionId)
        .sort((a, b) => (a.round_no as number) - (b.round_no as number))
        .map((o) => ({
          id: o.id,
          round_no: o.round_no,
          status: o.status,
          is_mine: o.device_user_id === viewer,
          customer_name: forStaff || o.device_user_id === viewer ? o.customer_name : null,
          note: forStaff || o.device_user_id === viewer ? o.note : null,
          reject_reason: o.reject_reason,
          token_no: o.token_no ?? null,
          placed_at: o.placed_at,
          expires_at: o.expires_at,
          items: db.order_items
            .filter((i) => i.order_id === o.id)
            .map((i) => ({
              id: i.id,
              name: i.name_snapshot,
              qty: i.qty,
              unit_price: i.unit_price_snapshot,
              modifiers: i.modifiers_snapshot,
              line_total: i.line_total,
              status: i.status,
            })),
        })),
      discounts: db.discounts
        .filter((d) => d.session_id === sessionId && !d.removed)
        .map((d) => ({
          id: d.id,
          type: d.type,
          value: d.value,
          order_item_id: d.order_item_id,
          reason: forStaff ? d.reason : null,
        })),
      upi:
        ['open', 'bill_requested'].includes(ses.status as string) && Number(ses.grand_total) > 0
          ? (() => {
              const r = restaurantById(ses.restaurant_id);
              return {
                upi_id: r.upi_id,
                payee_name: r.upi_payee_name,
                amount: ses.grand_total,
                note: `Table ${tbl.number} - Bill #${ses.bill_no}`,
              };
            })()
          : null,
    };
  }

  const staffOf = (u: User | null) => (u ? db.staff.find((s) => s.user_id === u.id) : undefined);

  /** p_client_action_id: same id = same result, applied once (like processed_actions). */
  function once(u: User | null, args: Row, fn: () => unknown) {
    const id = args.p_client_action_id as string | undefined;
    if (id && db.processed_actions[id]) {
      if (db.processed_actions[id].actor !== u?.id) fail('INPUT_INVALID');
      return { ...(db.processed_actions[id].result as Row), replayed: true };
    }
    const result = fn();
    if (id) db.processed_actions[id] = { actor: u!.id, result };
    return result;
  }

  const liveRpcs: Record<string, (u: User | null, args: Row) => unknown> = {
    customer_get_table: (u, a) => {
      const tbl = db.tables.find((x) => x.qr_token === a.p_qr_token && x.is_active);
      if (!tbl) fail('QR_INVALID');
      const r = restaurantById(tbl!.restaurant_id);
      const ses = u ? openSessionOf(tbl!.id, u.id) : undefined;
      return {
        live_id: r.id,
        menu_version: Number(r.menu_version ?? 0),
        restaurant: {
          name: r.name,
          slug: r.slug,
          logo_url: r.logo_url,
          brand_color: r.brand_color,
          tax_percent: r.tax_percent,
        },
        table: { number: tbl!.number, label: tbl!.label },
        ordering_status: !isLive(r)
          ? 'paused'
          : r.accepting_orders === false
            ? 'shop_closed'
            : tbl!.ordering_off || (r.strict_mode && !tbl!.is_open)
              ? 'table_closed'
              : 'open',
        has_active_session: Boolean(ses),
        my_device_in_session: Boolean(
          u &&
          ses &&
          db.session_devices.some((d) => d.session_id === ses.id && d.device_user_id === u.id),
        ),
        owner_online: !ownerOffline(r),
        guest_wifi: r.guest_wifi_name
          ? { name: r.guest_wifi_name, password: r.guest_wifi_password }
          : null,
        menu: menuOf(r.id),
      };
    },
    customer_place_order: (u, a) => {
      if (!u) fail('AUTH_REQUIRED');
      const key = a.p_idempotency_key as string;
      if (!key || key.length < 8 || key.length > 100) fail('INPUT_INVALID');
      const dup = db.orders.find((o) => o.idempotency_key === key);
      if (dup) {
        if (dup.device_user_id !== u!.id) fail('INPUT_INVALID');
        return {
          order_id: dup.id,
          session_id: dup.session_id,
          round_no: dup.round_no,
          status: dup.status,
          duplicate: true,
        };
      }
      const name = ((a.p_customer_name as string | null) ?? '').trim() || null;
      const note = ((a.p_note as string | null) ?? '').trim() || null;
      if ((name?.length ?? 0) > 40 || (note?.length ?? 0) > 200) fail('INPUT_TOO_LONG');
      const tbl = db.tables.find((x) => x.qr_token === a.p_qr_token && x.is_active);
      if (!tbl) fail('QR_INVALID');
      const r = restaurantById(tbl!.restaurant_id);
      if (!isLive(r)) fail('RESTAURANT_PAUSED');
      if (tbl!.ordering_off || (r.strict_mode && !tbl!.is_open)) fail('TABLE_CLOSED');
      if (!name) fail('NAME_REQUIRED');
      if (db.blocked_devices.some((b) => b.restaurant_id === r.id && b.device_user_id === u!.id))
        fail('DEVICE_BLOCKED');
      expire(r.id);
      if (db.orders.some((o) => o.device_user_id === u!.id && o.status === 'pending'))
        fail('PENDING_ORDER_EXISTS');
      if (
        db.orders.filter((o) => o.device_user_id === u!.id && T(o.placed_at) > Date.now() - 600_000)
          .length >= 5
      )
        fail('TOO_MANY_ORDERS');
      const lines = a.p_items as Row[];
      if (!Array.isArray(lines) || lines.length < 1 || lines.length > 30) fail('ITEMS_INVALID');
      const built = lines.map((l) => {
        const qty = l.qty as number;
        if (!Number.isInteger(qty) || qty < 1 || qty > 20) fail('ITEMS_INVALID');
        const item = db.menu_items.find(
          (i) => i.id === l.item_id && i.restaurant_id === r.id && !i.deleted_at && i.is_available,
        );
        if (!item) fail('ITEM_UNAVAILABLE');
        const opts = ((l.options as Row[]) ?? []).map((o) => {
          const op = db.modifier_options.find(
            (x) => x.id === o.option_id && !x.deleted_at && x.is_available,
          );
          const g =
            op && db.modifier_groups.find((x) => x.id === op.group_id && x.item_id === item!.id);
          if (!op || !g) fail('OPTION_INVALID');
          return { op: op!, g: g! };
        });
        for (const g of db.modifier_groups.filter((x) => x.item_id === item!.id && !x.deleted_at)) {
          const n = opts.filter((o) => o.g.id === g.id).length;
          if (n < (g.min_select as number) || n > (g.max_select as number)) fail('OPTION_INVALID');
        }
        const unit = (item!.price as number) + opts.reduce((s, o) => s + (o.op.price as number), 0);
        return {
          item: item!,
          qty,
          unit,
          mods: opts.map((o) => ({ name: o.op.name, price: o.op.price, qty: 1, group: o.g.name })),
        };
      });
      let ses = openSessionOf(tbl!.id, u!.id);
      if (!ses) {
        r.last_bill_no = (r.last_bill_no as number) + 1;
        ses = {
          id: uuid(),
          restaurant_id: r.id,
          table_id: tbl!.id,
          status: 'open',
          bill_no: r.last_bill_no,
          subtotal: 0,
          discount_total: 0,
          tax_total: 0,
          round_off: 0,
          grand_total: 0,
          opened_at: now(),
        };
        db.table_sessions.push(ses);
      }
      if (!db.session_devices.some((d) => d.session_id === ses!.id && d.device_user_id === u!.id))
        db.session_devices.push({ session_id: ses.id, device_user_id: u!.id });
      const round = db.orders.filter((o) => o.session_id === ses!.id).length + 1;
      const order: Row = {
        id: uuid(),
        restaurant_id: r.id,
        session_id: ses.id,
        round_no: round,
        status: 'pending',
        device_user_id: u!.id,
        idempotency_key: key,
        customer_name: name,
        note,
        geo_status: 'unknown',
        geo_distance_m: null,
        placed_at: now(),
        expires_at: new Date(Date.now() + 600_000).toISOString(),
        reject_reason: null,
      };
      db.orders.push(order);
      for (const b of built)
        db.order_items.push({
          id: uuid(),
          order_id: order.id,
          name_snapshot: b.item.name,
          unit_price_snapshot: b.item.price,
          qty: b.qty,
          modifiers_snapshot: b.mods,
          line_total: b.unit * b.qty,
          status: 'active',
        });
      broadcast(r.id, ses.id);
      return {
        order_id: order.id,
        session_id: ses.id,
        round_no: round,
        status: 'pending',
        duplicate: false,
      };
    },
    customer_get_my_session: (u, a) => {
      if (!u) fail('AUTH_REQUIRED');
      const tbl = db.tables.find((x) => x.qr_token === a.p_qr_token);
      if (!tbl) fail('QR_INVALID');
      const r = restaurantById(tbl!.restaurant_id);
      expire(r.id);
      const mine = db.table_sessions
        .filter(
          (x) =>
            x.table_id === tbl!.id &&
            db.session_devices.some((d) => d.session_id === x.id && d.device_user_id === u!.id),
        )
        .filter(
          (x) =>
            ['open', 'bill_requested'].includes(x.status as string) ||
            (x.closed_at && T(x.closed_at) > Date.now() - 7_200_000),
        )
        .sort(
          (x, y) =>
            Number(['open', 'bill_requested'].includes(y.status as string)) -
            Number(['open', 'bill_requested'].includes(x.status as string)),
        );
      const call = db.service_requests
        .filter(
          (x) =>
            x.table_id === tbl!.id &&
            x.device_user_id === u!.id &&
            (['open', 'accepted'].includes(x.status as string) ||
              (x.status === 'done' && T(x.done_at) > Date.now() - 120_000)),
        )
        .sort((x, y) => T(y.created_at) - T(x.created_at))[0];
      const rating = mine[0]
        ? db.ratings.find((x) => x.session_id === mine[0].id && x.device_user_id === u!.id)
        : undefined;
      return {
        session: mine[0] ? billJson(mine[0].id, u!.id, false) : null,
        table_has_active_session: Boolean(openSessionOf(tbl!.id, u!.id)),
        menu_version: Number(r.menu_version ?? 0),
        owner_online: !ownerOffline(r),
        server_time: now(),
        call: call ? callJson(call) : null,
        my_rating: rating ? { stars: rating.stars, comment: rating.comment } : null,
      };
    },
    customer_call_staff: (u, a) => {
      if (!u) fail('AUTH_REQUIRED');
      if (!['waiter', 'water', 'clean', 'cutlery'].includes(a.p_kind as string))
        fail('INPUT_INVALID');
      const note = ((a.p_note as string | null) ?? '').trim() || null;
      if ((note?.length ?? 0) > 120) fail('INPUT_TOO_LONG');
      const tbl = db.tables.find((x) => x.qr_token === a.p_qr_token && x.is_active);
      if (!tbl) fail('QR_INVALID');
      const r = restaurantById(tbl!.restaurant_id);
      if (!isLive(r)) fail('RESTAURANT_PAUSED');
      if (db.blocked_devices.some((b) => b.restaurant_id === r.id && b.device_user_id === u!.id))
        fail('DEVICE_BLOCKED');
      const open = db.service_requests.find(
        (x) =>
          x.table_id === tbl!.id &&
          x.device_user_id === u!.id &&
          ['open', 'accepted'].includes(x.status as string),
      );
      if (open) return { request: callJson(open), duplicate: true };
      if (
        db.service_requests.filter(
          (x) => x.device_user_id === u!.id && T(x.created_at) > Date.now() - 1_800_000,
        ).length >= 6
      )
        fail('TOO_MANY_CALLS');
      const req: Row = {
        id: uuid(),
        restaurant_id: r.id,
        table_id: tbl!.id,
        device_user_id: u!.id,
        kind: a.p_kind,
        note,
        status: 'open',
        created_at: now(),
        accepted_at: null,
        done_at: null,
      };
      db.service_requests.push(req);
      broadcast(r.id, null);
      return { request: callJson(req), duplicate: false };
    },
    customer_cancel_call: (u, a) => {
      const req = db.service_requests.find(
        (x) => x.id === a.p_request_id && x.device_user_id === u?.id && x.status === 'open',
      );
      if (!req) fail('NOT_FOUND');
      req!.status = 'cancelled';
      broadcast(req!.restaurant_id, null);
      return { request: callJson(req!) };
    },
    customer_rate: (u, a) => {
      if (!u) fail('AUTH_REQUIRED');
      const stars = Number(a.p_stars);
      if (!Number.isInteger(stars) || stars < 1 || stars > 5) fail('INPUT_INVALID');
      const comment = ((a.p_comment as string | null) ?? '').trim() || null;
      if ((comment?.length ?? 0) > 300) fail('INPUT_TOO_LONG');
      const ses = db.table_sessions.find(
        (x) =>
          x.id === a.p_session_id &&
          db.session_devices.some((d) => d.session_id === x.id && d.device_user_id === u!.id),
      );
      if (!ses) fail('NOT_FOUND');
      if (ses!.status !== 'paid') fail('NOT_PAID_YET');
      const old = db.ratings.find((x) => x.session_id === ses!.id && x.device_user_id === u!.id);
      if (old) Object.assign(old, { stars, comment });
      else
        db.ratings.push({
          id: uuid(),
          restaurant_id: ses!.restaurant_id,
          session_id: ses!.id,
          device_user_id: u!.id,
          stars,
          comment,
          created_at: now(),
        });
      return { stars, comment };
    },
    owner_service_request: (u, a) =>
      once(u, a, () => {
        if (!['accept', 'done'].includes(a.p_action as string)) fail('INPUT_INVALID');
        const req = db.service_requests.find((x) => x.id === a.p_request_id);
        const s = staffOf(u);
        if (!req || !s || s.restaurant_id !== req.restaurant_id) fail('NOT_ALLOWED');
        if (['open', 'accepted'].includes(req!.status as string)) {
          if (a.p_action === 'accept' && req!.status === 'open')
            Object.assign(req!, { status: 'accepted', accepted_at: now() });
          else if (a.p_action === 'done')
            Object.assign(req!, {
              status: 'done',
              done_at: now(),
              accepted_at: req!.accepted_at ?? now(),
            });
          broadcast(req!.restaurant_id, null);
        }
        return { request: callJson(req!), status: req!.status };
      }),
    owner_ratings: (u) => {
      const s = staffOf(u);
      if (!s || s.role !== 'owner') fail('NOT_ALLOWED');
      const rows = db.ratings.filter((x) => x.restaurant_id === s!.restaurant_id);
      return {
        count: rows.length,
        average: rows.length
          ? Math.round((rows.reduce((n, x) => n + Number(x.stars), 0) / rows.length) * 100) / 100
          : 0,
        spread: [1, 2, 3, 4, 5].map((n) => rows.filter((x) => x.stars === n).length),
        recent: rows
          .slice()
          .reverse()
          .slice(0, 8)
          .map((x) => {
            const ses = db.table_sessions.find((y) => y.id === x.session_id)!;
            return {
              stars: x.stars,
              comment: x.comment,
              table_number: db.tables.find((y) => y.id === ses.table_id)!.number,
              created_at: x.created_at,
            };
          }),
      };
    },
    customer_cancel_pending_order: (u, a) => {
      const o = db.orders.find(
        (x) => x.id === a.p_order_id && x.device_user_id === u?.id && x.status === 'pending',
      );
      if (!o) fail('ORDER_NOT_CANCELLABLE');
      o!.status = 'cancelled';
      cancelIfEmpty(o!.session_id);
      broadcast(o!.restaurant_id, o!.session_id);
      return { order_id: o!.id, status: 'cancelled' };
    },
    owner_heartbeat: (u) => {
      const s = staffOf(u) ?? fail('NOT_ALLOWED');
      touchOwner(s.restaurant_id);
      return {
        server_time: now(),
        pending_count: db.orders.filter(
          (o) => o.restaurant_id === s.restaurant_id && o.status === 'pending',
        ).length,
      };
    },
    owner_live_board: (u) => {
      const s = staffOf(u) ?? fail('NOT_ALLOWED');
      const rid = s.restaurant_id;
      touchOwner(rid);
      expire(rid);
      return {
        server_time: now(),
        strict_mode: restaurantById(rid).strict_mode,
        tables: db.tables
          .filter((x) => x.restaurant_id === rid && x.is_active)
          .sort((x, y) => (x.number as number) - (y.number as number))
          .map((x) => {
            const bills = runningAt(x.id).map(liveBill);
            return {
              id: x.id,
              number: x.number,
              label: x.label,
              is_open: x.is_open,
              session: bills[0] ?? null,
              sessions: bills,
            };
          }),
        accepting_orders: restaurantById(rid).accepting_orders !== false,
        off_tables: db.tables
          .filter((x) => x.restaurant_id === rid && x.ordering_off)
          .map((x) => x.id),
        counter_bills: db.table_sessions
          .filter((x) => x.restaurant_id === rid && x.status === 'at_counter')
          .map((x) => ({
            ...liveBill(x),
            table_number: db.tables.find((y) => y.id === x.table_id)!.number,
            table_label: null,
            counter_at: x.counter_at,
          })),
        kitchen: db.orders
          .filter((o) => o.restaurant_id === rid && o.status === 'accepted' && !o.served_at)
          .map((o) => {
            const ses = db.table_sessions.find((x) => x.id === o.session_id)!;
            return {
              id: o.id,
              session_id: o.session_id,
              round_no: o.round_no,
              table_number: db.tables.find((x) => x.id === ses.table_id)!.number,
              table_label: null,
              customer_name: o.customer_name,
              note: o.note,
              decided_at: o.decided_at,
              token_no: o.token_no,
              items: db.order_items
                .filter((i) => i.order_id === o.id && i.status === 'active')
                .map((i) => ({
                  id: i.id,
                  name: i.name_snapshot,
                  qty: i.qty,
                  modifiers: i.modifiers_snapshot,
                  line_total: i.line_total,
                })),
            };
          }),
        calls: db.service_requests
          .filter(
            (x) => x.restaurant_id === rid && ['open', 'accepted'].includes(x.status as string),
          )
          .sort((x, y) => T(x.created_at) - T(y.created_at))
          .map((x) => {
            const tbl = db.tables.find((y) => y.id === x.table_id)!;
            return {
              ...callJson(x),
              table_id: tbl.id,
              table_number: tbl.number,
              table_label: tbl.label,
            };
          }),
        pending: db.orders
          .filter((o) => o.restaurant_id === rid && o.status === 'pending')
          .sort((x, y) => T(x.placed_at) - T(y.placed_at))
          .map((o) => {
            const ses = db.table_sessions.find((x) => x.id === o.session_id)!;
            const tbl = db.tables.find((x) => x.id === ses.table_id)!;
            return {
              id: o.id,
              session_id: o.session_id,
              round_no: o.round_no,
              table_number: tbl.number,
              table_label: tbl.label,
              customer_name: o.customer_name,
              note: o.note,
              geo_status: o.geo_status,
              geo_distance_m: o.geo_distance_m,
              placed_at: o.placed_at,
              expires_at: o.expires_at,
              device_count: db.session_devices.filter((d) => d.session_id === o.session_id).length,
              device_orders_today: db.orders.filter((x) => x.device_user_id === o.device_user_id)
                .length,
              items: db.order_items
                .filter((i) => i.order_id === o.id)
                .map((i) => ({
                  id: i.id,
                  name: i.name_snapshot,
                  qty: i.qty,
                  unit_price: i.unit_price_snapshot,
                  modifiers: i.modifiers_snapshot,
                  line_total: i.line_total,
                })),
            };
          }),
      };
    },
    owner_decide_order: (u, a) =>
      once(u, a, () => {
        const o = db.orders.find((x) => x.id === a.p_order_id) ?? fail('NOT_FOUND');
        const s = staffOf(u);
        if (!s || s.restaurant_id !== o.restaurant_id) fail('NOT_ALLOWED');
        if (o.status !== 'pending') fail('ORDER_ALREADY_DECIDED');
        if (T(o.expires_at) <= Date.now()) {
          expire(o.restaurant_id);
          return { order_id: o.id, status: 'expired' };
        }
        let decision = a.p_decision as string;
        let reason = ((a.p_reason as string | null) ?? '').trim() || null;
        if (decision === 'accept') {
          for (const i of db.order_items.filter(
            (x) =>
              x.order_id === o.id &&
              ((a.p_remove_item_ids as string[]) ?? []).includes(x.id as string),
          ))
            i.status = 'cancelled';
          if (!db.order_items.some((x) => x.order_id === o.id && x.status === 'active')) {
            decision = 'reject';
            reason ??= 'Items not available';
          }
        }
        if (decision === 'accept') {
          o.status = 'accepted';
          o.decided_at = now();
          const shop = restaurantById(o.restaurant_id);
          shop.token_last = Number(shop.token_last ?? 0) + 1;
          o.token_no = shop.token_last;
          recalc(o.session_id);
        } else {
          if (!reason || reason.length < 2) fail('REASON_REQUIRED');
          o.status = 'rejected';
          o.reject_reason = reason;
          cancelIfEmpty(o.session_id);
        }
        broadcast(o.restaurant_id, o.session_id);
        return { order_id: o.id, status: o.status };
      }),
    owner_block_device: (u, a) =>
      once(u, a, () => {
        const o = db.orders.find((x) => x.id === a.p_order_id) ?? fail('NOT_FOUND');
        const s = staffOf(u);
        if (!s || s.restaurant_id !== o.restaurant_id) fail('NOT_ALLOWED');
        db.blocked_devices.push({
          restaurant_id: o.restaurant_id,
          device_user_id: o.device_user_id,
        });
        for (const x of db.orders.filter(
          (y) => y.device_user_id === o.device_user_id && y.status === 'pending',
        )) {
          x.status = 'rejected';
          x.reject_reason = 'Blocked';
        }
        cancelIfEmpty(o.session_id);
        broadcast(o.restaurant_id, o.session_id);
        return { blocked: true };
      }),
    owner_mark_served: (u, a) => {
      const o = db.orders.find((x) => x.id === a.p_order_id) ?? fail('NOT_FOUND');
      if (staffOf(u)?.restaurant_id !== o.restaurant_id) fail('NOT_ALLOWED');
      o.served_at = now();
      broadcast(o.restaurant_id, null);
      return { order_id: o.id };
    },
    owner_live_parcels: () => ({ has_qr: true, accepting: true, parcels: [] }),
    owner_set_accepting: (u, a) => {
      const r = restaurantById(staffOf(u)!.restaurant_id);
      r.accepting_orders = a.p_open;
      menuChanged(r.id);
      return {};
    },
    owner_set_tables_ordering: (u, a) => {
      const rid = staffOf(u)!.restaurant_id;
      const ids = a.p_table_ids as string[] | null;
      for (const x of db.tables.filter(
        (y) => y.restaurant_id === rid && (!ids || ids.includes(y.id as string)),
      ))
        x.ordering_off = a.p_off;
      menuChanged(rid);
      return {};
    },
    owner_set_table_open: (u, a) =>
      once(u, a, () => {
        const tbl = db.tables.find((x) => x.id === a.p_table_id) ?? fail('NOT_FOUND');
        const s = staffOf(u);
        if (!s || s.restaurant_id !== tbl.restaurant_id) fail('NOT_ALLOWED');
        tbl.is_open = a.p_open;
        broadcast(tbl.restaurant_id, null);
        return { table_id: tbl.id, is_open: tbl.is_open };
      }),
  };

  // ======================= billing (step 4) =======================
  const sesById = (id: unknown) => db.table_sessions.find((x) => x.id === id) ?? fail('NOT_FOUND');
  const needStaff = (
    u: User | null,
    rid: unknown,
    need: 'any' | 'discount' | 'payment' | 'owner',
  ) => {
    const s = staffOf(u);
    if (!s || s.restaurant_id !== rid) fail('NOT_ALLOWED');
    const owner = s!.role === 'owner';
    if (
      (need === 'owner' && !owner) ||
      (need === 'discount' && !owner && !s!.can_discount) ||
      (need === 'payment' && !owner && !s!.can_mark_paid)
    )
      fail('NOT_ALLOWED');
  };
  const isOpenSes = (x: Row) =>
    ['open', 'bill_requested', 'at_counter'].includes(x.status as string);
  const ownerBill = (sid: unknown) => {
    const ses = sesById(sid);
    return {
      ...billJson(sid, null, true),
      close_note: ses.close_note ?? null,
      undo_until: ses.status === 'paid' ? new Date(T(ses.paid_at) + 300_000).toISOString() : null,
      server_time: now(),
      payments: db.payments.filter((p) => p.session_id === sid),
    };
  };
  const closedSince = (x: Row, from: string, to: string) => {
    const d = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
      new Date(x.closed_at as string),
    );
    return d >= from && d <= to;
  };
  const billRpcs: Record<string, (u: User | null, args: Row) => unknown> = {
    customer_request_bill: (u, a) => {
      const tbl = db.tables.find((x) => x.qr_token === a.p_qr_token);
      const ses =
        tbl &&
        db.table_sessions.find(
          (x) =>
            x.table_id === tbl.id &&
            isOpenSes(x) &&
            db.session_devices.some((d) => d.session_id === x.id && d.device_user_id === u?.id),
        );
      if (!ses) fail('NO_ACTIVE_SESSION');
      if (db.orders.some((o) => o.session_id === ses!.id && o.status === 'pending'))
        fail('PENDING_ORDER_EXISTS');
      if (!db.orders.some((o) => o.session_id === ses!.id && o.status === 'accepted'))
        fail('NOTHING_TO_BILL');
      ses!.status = 'bill_requested';
      recalc(ses!.id);
      broadcast(ses!.restaurant_id, ses!.id);
      return { session: billJson(ses!.id, u!.id, false) };
    },
    owner_table_bills: (u, a) => {
      const tbl = db.tables.find((x) => x.id === a.p_table_id) ?? fail('NOT_FOUND');
      needStaff(u, tbl.restaurant_id, 'any');
      return {
        bills: runningAt(tbl.id).map((x) => {
          recalc(x.id);
          return ownerBill(x.id);
        }),
        paid: db.table_sessions
          .filter((x) => x.table_id === tbl.id && x.status === 'paid')
          .map((x) => ({ ...liveBill(x), paid_at: x.paid_at }))
          .reverse(),
      };
    },
    owner_get_session: (u, a) => {
      const ses = sesById(a.p_session_id);
      needStaff(u, ses.restaurant_id, 'any');
      return ownerBill(ses.id);
    },
    owner_mark_item: (u, a) =>
      once(u, a, () => {
        const it = db.order_items.find((x) => x.id === a.p_order_item_id) ?? fail('NOT_FOUND');
        const o = db.orders.find((x) => x.id === it.order_id)!;
        const ses = sesById(o.session_id);
        needStaff(u, ses.restaurant_id, 'discount');
        if (!isOpenSes(ses) || o.status !== 'accepted') fail('SESSION_CLOSED');
        it.status = a.p_status;
        recalc(ses.id);
        broadcast(ses.restaurant_id, ses.id);
        return { order_item_id: it.id, status: it.status, grand_total: ses.grand_total };
      }),
    owner_add_discount: (u, a) =>
      once(u, a, () => {
        const ses = sesById(a.p_session_id);
        needStaff(u, ses.restaurant_id, 'discount');
        if (!isOpenSes(ses)) fail('SESSION_CLOSED');
        const reason = ((a.p_reason as string) ?? '').trim();
        if (reason.length < 2) fail('REASON_REQUIRED');
        const v = Number(a.p_value);
        if (!(v > 0) || (a.p_type === 'percent' && v > 100)) fail('INPUT_INVALID');
        recalc(ses.id);
        if (a.p_type === 'flat' && !a.p_order_item_id && v > (ses.subtotal as number))
          fail('DISCOUNT_TOO_LARGE');
        const d = {
          id: uuid(),
          session_id: ses.id,
          type: a.p_type,
          value: v,
          order_item_id: a.p_order_item_id ?? null,
          reason,
          removed: false,
        };
        db.discounts.push(d);
        recalc(ses.id);
        broadcast(ses.restaurant_id, ses.id);
        return {
          discount_id: d.id,
          grand_total: ses.grand_total,
          discount_total: ses.discount_total,
        };
      }),
    owner_remove_discount: (u, a) =>
      once(u, a, () => {
        const d =
          db.discounts.find((x) => x.id === a.p_discount_id && !x.removed) ?? fail('NOT_FOUND');
        const ses = sesById(d.session_id);
        needStaff(u, ses.restaurant_id, 'discount');
        d.removed = true;
        recalc(ses.id);
        broadcast(ses.restaurant_id, ses.id);
        return { grand_total: ses.grand_total };
      }),
    owner_mark_paid: (u, a) =>
      once(u, a, () => {
        const ses = sesById(a.p_session_id);
        needStaff(u, ses.restaurant_id, 'payment');
        if (!isOpenSes(ses)) fail('SESSION_CLOSED');
        if (db.orders.some((o) => o.session_id === ses.id && o.status === 'pending'))
          fail('PENDING_ORDERS');
        recalc(ses.id);
        const pays = a.p_payments as { method: string; amount: number }[];
        const sum = pays.reduce((s, p) => s + Number(p.amount), 0);
        if (Math.abs(sum - (ses.grand_total as number)) > 0.001) fail('PAYMENT_TOTAL_MISMATCH');
        for (const p of pays)
          db.payments.push({
            id: uuid(),
            session_id: ses.id,
            method: p.method,
            amount: Number(p.amount),
            marked_at: now(),
            reversed: false,
          });
        Object.assign(ses, { status: 'paid', paid_at: now(), closed_at: now() });
        if (runningAt(ses.table_id).length === 0)
          db.tables.find((x) => x.id === ses.table_id)!.is_open = false;
        broadcast(ses.restaurant_id, ses.id);
        return { session_id: ses.id, status: 'paid', grand_total: ses.grand_total };
      }),
    owner_move_to_counter: (u, a) =>
      once(u, a, () => {
        const ses = sesById(a.p_session_id);
        needStaff(u, ses.restaurant_id, 'any');
        if (!isOpenSes(ses)) fail('SESSION_CLOSED');
        Object.assign(ses, { status: 'at_counter', counter_at: now() });
        broadcast(ses.restaurant_id, ses.id);
        return { session_id: ses.id, status: 'at_counter' };
      }),
    owner_undo_payment: (u, a) =>
      once(u, a, () => {
        const ses = sesById(a.p_session_id);
        needStaff(u, ses.restaurant_id, 'payment');
        if (ses.status !== 'paid') fail('SESSION_NOT_PAID');
        if (T(ses.paid_at) < Date.now() - 300_000) fail('UNDO_WINDOW_OVER');
        if (openSessionOf(ses.table_id)) fail('TABLE_HAS_NEW_SESSION');
        db.payments.filter((p) => p.session_id === ses.id).forEach((p) => (p.reversed = true));
        Object.assign(ses, { status: 'bill_requested', paid_at: null, closed_at: null });
        broadcast(ses.restaurant_id, ses.id);
        return { session_id: ses.id, status: 'bill_requested' };
      }),
    owner_reopen_bill: (u, a) =>
      once(u, a, () => {
        const ses = sesById(a.p_session_id);
        needStaff(u, ses.restaurant_id, 'owner');
        if (ses.status !== 'paid') fail('SESSION_NOT_PAID');
        db.payments.filter((p) => p.session_id === ses.id).forEach((p) => (p.reversed = true));
        Object.assign(ses, { status: 'bill_requested', paid_at: null, closed_at: null });
        return { session_id: ses.id, status: 'bill_requested' };
      }),
    owner_close_unpaid: (u, a) =>
      once(u, a, () => {
        const ses = sesById(a.p_session_id);
        needStaff(u, ses.restaurant_id, 'payment');
        if (!isOpenSes(ses)) fail('SESSION_CLOSED');
        if (((a.p_note as string) ?? '').trim().length < 2) fail('REASON_REQUIRED');
        db.orders
          .filter((o) => o.session_id === ses.id && o.status === 'pending')
          .forEach((o) => (o.status = 'rejected'));
        recalc(ses.id);
        Object.assign(ses, { status: 'unpaid_closed', close_note: a.p_note, closed_at: now() });
        broadcast(ses.restaurant_id, ses.id);
        return { session_id: ses.id, status: 'unpaid_closed' };
      }),
    owner_history: (u, a) => {
      const s = staffOf(u) ?? fail('NOT_ALLOWED');
      return db.table_sessions
        .filter(
          (x) =>
            x.restaurant_id === s.restaurant_id &&
            ['paid', 'unpaid_closed'].includes(x.status as string),
        )
        .filter((x) => closedSince(x, a.p_from as string, a.p_to as string))
        .map((x) => {
          const tbl = db.tables.find((tt) => tt.id === x.table_id)!;
          return {
            ...x,
            table_number: tbl.number,
            close_note: x.close_note ?? null,
            methods:
              [
                ...new Set(
                  db.payments
                    .filter((p) => p.session_id === x.id && !p.reversed)
                    .map((p) => p.method),
                ),
              ]
                .sort()
                .join('+') || null,
            item_count: db.order_items
              .filter(
                (i) =>
                  i.status === 'active' &&
                  db.orders.some(
                    (o) => o.id === i.order_id && o.session_id === x.id && o.status === 'accepted',
                  ),
              )
              .reduce((n, i) => n + (i.qty as number), 0),
          };
        })
        .filter((x) => !a.p_table_number || x.table_number === a.p_table_number)
        .sort((x, y) => T(y.closed_at) - T(x.closed_at));
    },
    owner_analytics: (u, a) => {
      const s = staffOf(u);
      if (!s || s.role !== 'owner') fail('NOT_ALLOWED');
      const paid = db.table_sessions.filter(
        (x) =>
          x.restaurant_id === s!.restaurant_id &&
          x.status === 'paid' &&
          closedSince(x, a.p_from as string, a.p_to as string),
      );
      const sum = (rows: Row[], k: string) => rows.reduce((n, r) => n + Number(r[k]), 0);
      const lines = db.order_items.filter(
        (i) =>
          i.status === 'active' &&
          db.orders.some(
            (o) =>
              o.id === i.order_id &&
              o.status === 'accepted' &&
              paid.some((p) => p.id === o.session_id),
          ),
      );
      const tops = new Map<string, { qty: number; sales: number }>();
      lines.forEach((i) => {
        const c = tops.get(i.name_snapshot as string) ?? { qty: 0, sales: 0 };
        c.qty += i.qty as number;
        c.sales += i.line_total as number;
        tops.set(i.name_snapshot as string, c);
      });
      const hours = new Map<number, number>();
      db.orders
        .filter((o) => o.status === 'accepted' && paid.some((p) => p.id === o.session_id))
        .forEach((o) => {
          const h = Number(
            new Intl.DateTimeFormat('en-GB', {
              timeZone: 'Asia/Kolkata',
              hour: '2-digit',
              hourCycle: 'h23',
            }).format(new Date(o.placed_at as string)),
          );
          hours.set(h, (hours.get(h) ?? 0) + 1);
        });
      const sales = sum(paid, 'grand_total');
      return {
        from: a.p_from,
        to: a.p_to,
        sales,
        bills: paid.length,
        avg_bill: paid.length ? Math.round((sales / paid.length) * 100) / 100 : 0,
        subtotal: sum(paid, 'subtotal'),
        discounts: sum(paid, 'discount_total'),
        tax: sum(paid, 'tax_total'),
        cost: 0,
        items_missing_cost: new Set(lines.map((i) => i.name_snapshot)).size,
        profit: sum(paid, 'subtotal') - sum(paid, 'discount_total'),
        rejected_orders: db.orders.filter(
          (o) => o.restaurant_id === s!.restaurant_id && o.status === 'rejected',
        ).length,
        unpaid_closes: db.table_sessions.filter(
          (x) => x.restaurant_id === s!.restaurant_id && x.status === 'unpaid_closed',
        ).length,
        unpaid_amount: sum(
          db.table_sessions.filter(
            (x) => x.restaurant_id === s!.restaurant_id && x.status === 'unpaid_closed',
          ),
          'grand_total',
        ),
        by_table: [...new Set(paid.map((p) => p.table_id))]
          .map((tid) => {
            const rows = paid.filter((p) => p.table_id === tid);
            return {
              table_number: db.tables.find((x) => x.id === tid)!.number,
              sales: sum(rows, 'grand_total'),
              bills: rows.length,
            };
          })
          .sort((x, y) => y.sales - x.sales),
        top_items: [...tops.entries()]
          .map(([name, v]) => ({ name, ...v }))
          .sort((x, y) => y.qty - x.qty)
          .slice(0, 10),
        hourly: [...hours.entries()]
          .map(([hour, orders]) => ({ hour, orders }))
          .sort((x, y) => x.hour - y.hour),
        daily: [
          ...paid
            .reduce((m, p) => {
              const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(
                new Date((p.closed_at ?? p.paid_at) as string),
              );
              const c = m.get(day) ?? { day, sales: 0, bills: 0 };
              c.sales += Number(p.grand_total);
              c.bills += 1;
              return m.set(day, c);
            }, new Map<string, { day: string; sales: number; bills: number }>())
            .values(),
        ],
      };
    },
  };

  // ---------- realtime (Phoenix websocket, vsn 2.0.0 JSON arrays) ----------
  const canListen = (u: User | null, topic: string) => {
    if (!u) return false;
    const [, kind, id] = topic.split(':');
    if (kind === 'restaurant') return restaurantOf(u) === id;
    if (kind === 'menu') return true;
    if (kind === 'session')
      return (
        db.session_devices.some((d) => d.session_id === id && d.device_user_id === u.id) ||
        db.table_sessions.some((x) => x.id === id && x.restaurant_id === restaurantOf(u))
      );
    return false;
  };
  const userFromToken = (token: string | undefined) => {
    try {
      const claims = JSON.parse(Buffer.from((token ?? '').split('.')[1], 'base64url').toString());
      return db.users.find((x) => x.id === claims.sub) ?? null;
    } catch {
      return null;
    }
  };
  await page.routeWebSocket(/supabase\.test\/realtime\/v1\/websocket/, (ws) => {
    ws.onMessage((raw) => {
      let msg: unknown[];
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!Array.isArray(msg)) return;
      const [joinRef, ref, topic, event, payload] = msg as [
        string | null,
        string | null,
        string,
        string,
        Row,
      ];
      const reply = (status: string, response: unknown = {}) =>
        ws.send(JSON.stringify([joinRef, ref, topic, 'phx_reply', { status, response }]));
      if (topic === 'phoenix' && event === 'heartbeat') return reply('ok');
      if (event === 'phx_join') {
        const u = userFromToken(payload?.access_token as string | undefined);
        if (!canListen(u, topic)) {
          // same behaviour as RLS on realtime.messages: join refused
          return reply('error', { reason: 'Unauthorized' });
        }
        db.sockets.push({ ws, topic, joinRef });
        return reply('ok', { postgres_changes: [] });
      }
      if (event === 'phx_leave') {
        db.sockets = db.sockets.filter((x) => !(x.ws === ws && x.topic === topic));
        return reply('ok');
      }
      if (event === 'access_token') return;
      return reply('ok');
    });
    ws.onClose(() => {
      db.sockets = db.sockets.filter((x) => x.ws !== ws);
    });
  });

  const rpcs: Record<string, (u: User | null, args: Row) => unknown> = {
    ...liveRpcs,
    ...billRpcs,
    staff_mark_password_changed: (u) => {
      const s = db.staff.find((x) => x.user_id === u?.id);
      if (s) s.must_change_password = false;
      return null;
    },
    owner_set_table_count: (u, a) => {
      const rid = a.p_restaurant_id as string;
      if (!isOwner(u) || restaurantOf(u) !== rid) throw new Error('NOT_ALLOWED');
      const count = Number(a.p_count);
      for (let n = 1; n <= count; n++) {
        const existing = db.tables.find((x) => x.restaurant_id === rid && x.number === n);
        if (existing) existing.is_active = true;
        else
          db.tables.push({
            id: uuid(),
            restaurant_id: rid,
            number: n,
            label: null,
            qr_token: `tok-${uuid()}`,
            is_active: true,
            is_open: false,
          });
      }
      db.tables
        .filter((x) => x.restaurant_id === rid && (x.number as number) > count)
        .forEach((x) => (x.is_active = false));
      return { active_tables: count };
    },
    owner_regenerate_qr: (u, a) => {
      const tbl = db.tables.find((x) => x.id === a.p_table_id);
      if (!tbl || !isOwner(u) || restaurantOf(u) !== tbl.restaurant_id)
        throw new Error('NOT_ALLOWED');
      tbl.qr_token = `regen-${uuid()}`;
      return { table_id: tbl.id, qr_token: tbl.qr_token };
    },
    owner_update_staff: (u, a) => {
      const s = db.staff.find((x) => x.user_id === a.p_user_id);
      if (!s || !isOwner(u) || s.restaurant_id !== restaurantOf(u) || s.role === 'owner')
        throw new Error('NOT_ALLOWED');
      Object.assign(s, {
        display_name: a.p_display_name,
        can_discount: a.p_can_discount,
        can_mark_paid: a.p_can_mark_paid,
      });
      return { user_id: s.user_id };
    },
    owner_remove_staff: (u, a) => {
      const i = db.staff.findIndex(
        (x) =>
          x.user_id === a.p_user_id && x.role === 'staff' && x.restaurant_id === restaurantOf(u),
      );
      if (i < 0 || !isOwner(u)) throw new Error('NOT_ALLOWED');
      db.staff.splice(i, 1);
      return { removed: true };
    },
    admin_set_restaurant_status: (u, a) => {
      if (!isAdmin(u)) throw new Error('NOT_ALLOWED');
      const r = db.restaurants.find((x) => x.id === a.p_restaurant_id);
      if (!r) throw new Error('NOT_FOUND');
      r.is_active = a.p_is_active;
      r.plan_expires_at = a.p_plan_expires_at ?? null;
      return { restaurant_id: r.id };
    },
  };

  await page.route(`${MOCK_URL}/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();
    const body = (): Row => {
      try {
        return (req.postDataJSON() ?? {}) as Row;
      } catch {
        return {};
      }
    };
    if (db.offlinePages.has(page)) return route.abort('internetdisconnected');
    if (method === 'OPTIONS')
      return route.fulfill({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-headers': '*',
          'access-control-allow-methods': '*',
        },
      });

    // ---------- auth ----------
    if (path === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const { email, password } = body() as { email: string; password: string };
      const u = db.users.find((x) => x.email === email && x.password === password);
      if (!u)
        return json(route, 400, {
          code: 'invalid_credentials',
          error_code: 'invalid_credentials',
          msg: 'Invalid login credentials',
        });
      return json(route, 200, session(u));
    }
    if (path === '/auth/v1/signup' && method === 'POST') {
      // anonymous sign-in (customer phones)
      const nu: User = { id: uuid(), email: '', password: '', anonymous: true };
      db.users.push(nu);
      return json(route, 200, { ...session(nu), user: { ...userJson(nu), is_anonymous: true } });
    }
    if (path === '/auth/v1/user' && method === 'GET') {
      const u = callerOf(route);
      return u ? json(route, 200, userJson(u)) : json(route, 401, { msg: 'invalid JWT' });
    }
    if (path === '/auth/v1/user' && method === 'PUT') {
      const u = callerOf(route);
      if (!u) return json(route, 401, { msg: 'invalid JWT' });
      const { password } = body() as { password?: string };
      if (password) u.password = password;
      return json(route, 200, userJson(u));
    }
    if (path === '/auth/v1/logout')
      return route.fulfill({ status: 204, headers: { 'access-control-allow-origin': '*' } });
    if (path === '/auth/v1/recover') return json(route, 200, {});

    // ---------- storage ----------
    if (path.startsWith('/storage/v1/object/public/')) {
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
        'base64',
      );
      return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    }
    if (path.startsWith('/storage/v1/object/menu-images/') && method === 'POST') {
      const u = callerOf(route);
      const objectPath = decodeURIComponent(path.replace('/storage/v1/object/menu-images/', ''));
      if (!isOwner(u) || !objectPath.startsWith(`${restaurantOf(u)}/`))
        return json(route, 403, {
          statusCode: '403',
          error: 'Unauthorized',
          message: 'new row violates row-level security policy',
        });
      db.uploads.push(objectPath);
      return json(route, 200, { Key: `menu-images/${objectPath}`, Id: uuid() });
    }

    // ---------- edge functions ----------
    if (path === '/functions/v1/owner-create-staff') {
      const u = callerOf(route);
      if (!isOwner(u)) return json(route, 403, { error: 'NOT_ALLOWED' });
      const b = body() as {
        displayName: string;
        email: string;
        canDiscount: boolean;
        canMarkPaid: boolean;
      };
      if (db.users.some((x) => x.email === b.email))
        return json(route, 409, { error: 'EMAIL_IN_USE' });
      const nu = { id: uuid(), email: b.email, password: 'Temp4Pass7Abc' };
      db.users.push(nu);
      db.staff.push({
        restaurant_id: restaurantOf(u)!,
        user_id: nu.id,
        role: 'staff',
        display_name: b.displayName,
        can_discount: b.canDiscount,
        can_mark_paid: b.canMarkPaid,
        must_change_password: true,
      });
      return json(route, 200, { userId: nu.id, email: b.email, tempPassword: nu.password });
    }
    if (path === '/functions/v1/admin-create-owner') {
      const u = callerOf(route);
      if (!isAdmin(u)) return json(route, 403, { error: 'NOT_ALLOWED' });
      const b = body() as {
        restaurantName: string;
        slug: string;
        ownerEmail: string;
        tableCount: number;
      };
      if (db.restaurants.some((r) => r.slug === b.slug))
        return json(route, 409, { error: 'SLUG_IN_USE' });
      const rid = uuid();
      const nu = { id: uuid(), email: b.ownerEmail, password: 'Temp4Owner9Xyz' };
      db.users.push(nu);
      db.restaurants.push({
        ...db.restaurants[0],
        id: rid,
        name: b.restaurantName,
        slug: b.slug,
        upi_id: null,
        created_at: now(),
      });
      db.staff.push({
        restaurant_id: rid,
        user_id: nu.id,
        role: 'owner',
        display_name: null,
        can_discount: true,
        can_mark_paid: true,
        must_change_password: true,
      });
      return json(route, 200, {
        restaurantId: rid,
        ownerEmail: b.ownerEmail,
        tempPassword: nu.password,
      });
    }

    // ---------- rpc ----------
    if (path.startsWith('/rest/v1/rpc/')) {
      const fn = path.replace('/rest/v1/rpc/', '');
      const impl = rpcs[fn];
      if (!impl) return json(route, 404, { code: 'PGRST202', message: `function ${fn} not found` });
      const caller = callerOf(route);
      db.rpcLog.push({ fn, args: body(), user: caller?.id ?? null });
      // like the real GRANTs: a browser that is not logged in may only call customer_get_table
      if (!caller && fn !== 'customer_get_table')
        return json(route, 401, { code: '42501', message: `permission denied for function ${fn}` });
      try {
        return json(route, 200, impl(caller, body()));
      } catch (e) {
        return json(route, 400, { code: 'P0001', message: (e as Error).message });
      }
    }

    // ---------- tables ----------
    if (path.startsWith('/rest/v1/')) {
      const table = path.replace('/rest/v1/', '');
      const u = callerOf(route);
      const rows = (db as unknown as Record<string, Row[]>)[table];
      if (!rows) return json(route, 404, { message: 'not found' });
      if (method === 'GET')
        return respondRows(route, applyFilters(visible(table, u), url.searchParams));
      if (method === 'POST') {
        const input = body();
        const list = Array.isArray(input) ? input : [input];
        const ownerOk = (r: Row) => isOwner(u) && r.restaurant_id === restaurantOf(u);
        if (!list.every(ownerOk))
          return json(route, 403, {
            code: '42501',
            message: 'new row violates row-level security policy',
          });
        const created = list.map((r) => ({
          id: uuid(),
          deleted_at: null,
          is_active: true,
          is_available: true,
          created_at: now(),
          ...r,
        }));
        rows.push(...created);
        return respondRows(route, created);
      }
      if (method === 'PATCH') {
        const target = applyFilters(visible(table, u), url.searchParams);
        const allowed =
          table === 'restaurants'
            ? isOwner(u)
            : isOwner(u) && target.every((r) => r.restaurant_id === restaurantOf(u));
        const patch = body();
        const updated = allowed ? target : [];
        updated.forEach((r) => Object.assign(r, patch));
        if (updated.length && ['menu_items', 'categories', 'modifier_options'].includes(table))
          menuChanged(updated[0].restaurant_id);
        return respondRows(route, updated);
      }
    }
    return json(route, 404, { message: `mock: no handler for ${method} ${path}` });
  });
  return db;
}
