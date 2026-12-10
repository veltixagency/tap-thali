/**
 * In-browser fake of the Supabase HTTP API (Auth, PostgREST, Storage, Edge Functions)
 * used ONLY by Playwright UI tests. It intercepts requests to http://supabase.test.
 *
 * It mimics the shapes supabase-js expects and a simple "your restaurant only" filter,
 * so screens can be tested without Docker. The REAL security rules (RLS, functions)
 * are proven by the pgTAP tests in supabase/tests against real PostgreSQL.
 */
import type { Page, Route } from '@playwright/test';

export const MOCK_URL = 'http://supabase.test';

type Row = Record<string, unknown>;

interface User {
  id: string;
  email: string;
  password: string;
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
    ],
    modifier_groups: [] as Row[],
    modifier_options: [] as Row[],
    uploads: [] as string[],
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
    is_anonymous: false,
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

  const rpcs: Record<string, (u: User | null, args: Row) => unknown> = {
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
      try {
        return json(route, 200, impl(callerOf(route), body()));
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
        return respondRows(route, updated);
      }
    }
    return json(route, 404, { message: `mock: no handler for ${method} ${path}` });
  });
  return db;
}
