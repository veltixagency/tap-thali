import type { BillCoupon } from './coupons';
/**
 * Everything the customer's phone does. Customers have no account: each phone gets a
 * Supabase *anonymous* login (after the Turnstile bot check) and can only call the
 * customer_* database functions. Prices and totals always come from the database.
 */
import type { GuestFeatures } from './features';
import type { InvoiceInfo } from './gst';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CustomerCategory } from './cart';
import { parsePublicEnv } from './env';
import { offlineAwareFetch, readJson, writeJson } from './net';

export interface TableInfo {
  restaurant: {
    name: string;
    slug: string;
    logo_url: string | null;
    brand_color: string;
    tax_percent: number;
    /** Admin feature switches (all four, true/false). Older servers: missing = all on. */
    features?: GuestFeatures;
  };
  table: { number: number; label: string | null };
  ordering_status: 'open' | 'paused' | 'table_closed' | 'shop_closed';
  has_active_session: boolean;
  my_device_in_session: boolean;
  owner_online: boolean;
  guest_wifi: { name: string; password: string | null } | null;
  /** Shop's Google Maps review link (optional, owner setting). */
  google_review_url?: string | null;
  menu: CustomerCategory[];
  /** Id of this shop's live-menu channel, and the version of the menu above. */
  live_id?: string;
  menu_version?: number;
  /** No ordering here: this table's Repeat guests page. */
  repeat_token?: string | null;
}

export interface BillItem {
  id: string;
  name: string;
  qty: number;
  unit_price: number;
  modifiers: { name: string; price: number; qty: number }[];
  line_total: number;
  status: 'active' | 'not_served' | 'cancelled';
}
export interface BillRound {
  id: string;
  round_no: number;
  status: 'pending' | 'accepted' | 'rejected' | 'cancelled' | 'expired';
  is_mine: boolean;
  customer_name: string | null;
  note: string | null;
  reject_reason: string | null;
  placed_at: string;
  expires_at: string;
  /** Set when the guest asked to cancel this round after it was accepted. */
  cancel_requested_at?: string | null;
  cancel_note?: string | null;
  /** Staff answer: allowed (items cancelled) or kept. null = still waiting. */
  cancel_result?: 'allowed' | 'kept' | null;
  /** Why the guest cancelled or asked to cancel (only their own rounds). */
  cancel_reason?: string | null;
  /** Daily table token (T-1, T-2 …), given when staff accept the round. */
  token_no?: number | null;
  items: BillItem[];
}
export interface Bill {
  id: string;
  status: 'open' | 'bill_requested' | 'at_counter' | 'paid' | 'unpaid_closed' | 'cancelled';
  bill_no: number;
  table_number: number;
  subtotal: number;
  discount_total: number;
  tax_total: number;
  round_off: number;
  grand_total: number;
  paid_at: string | null;
  closed_at: string | null;
  rounds: BillRound[];
  discounts: {
    id: string;
    type: 'flat' | 'percent';
    value: number;
    order_item_id: string | null;
    reason: string | null;
  }[];
  upi: {
    upi_id: string;
    payee_name: string;
    amount: number;
    note: string;
  } | null;
  /** GST + invoice details (from the database). Older cached bills may not have it. */
  invoice?: InvoiceInfo;
  /** Festival coupon on this bill (or why it was taken off). Worked out by the database. */
  coupon?: BillCoupon | null;
}
export type CallKind = 'waiter' | 'water' | 'clean' | 'cutlery';
export interface StaffCall {
  id: string;
  kind: CallKind;
  note: string | null;
  status: 'open' | 'accepted' | 'done' | 'cancelled';
  created_at: string;
  accepted_at: string | null;
  done_at: string | null;
}
export interface MySession {
  session: Bill | null;
  table_has_active_session: boolean;
  /** Status of the table's running bill (it may be other people's). */
  table_session_status?: 'open' | 'bill_requested' | null;
  /** true when that running bill is this phone's own. */
  table_session_mine?: boolean;
  /** Staff moved this phone's bill to another table. */
  moved_to_table?: number | null;
  /** This phone paid (or was closed) on this table in the last 3 hours. */
  paid_here_recently?: boolean;
  owner_online: boolean;
  /** Newest menu version: different from the loaded menu = load it again. */
  menu_version?: number;
  call?: StaffCall | null;
  my_rating?: { stars: number; comment: string | null } | null;
}

let client: SupabaseClient | null = null;
let siteKey = '';

/** Separate client + storage key so an owner testing a QR on their own phone is not mixed up. */
export function customerDb(): SupabaseClient {
  if (!client) {
    const env = parsePublicEnv(import.meta.env as Record<string, unknown>);
    siteKey = env.VITE_TURNSTILE_SITE_KEY;
    client = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        storageKey: 'to-customer-auth',
      },
      global: { fetch: offlineAwareFetch },
    });
  }
  return client;
}

export function must<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data as T;
}

// ---------------- bot check + anonymous login ----------------
let turnstileScript: Promise<void> | null = null;
interface TurnstileApi {
  render: (el: HTMLElement, opts: Record<string, unknown>) => string;
  remove: (id: string) => void;
}

function loadTurnstile(): Promise<void> {
  turnstileScript ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      turnstileScript = null;
      reject(new Error('Network: bot check could not load'));
    };
    document.head.appendChild(s);
  });
  return turnstileScript;
}

/** Runs Cloudflare Turnstile invisibly and returns its one-time token. */
async function turnstileToken(): Promise<string> {
  await loadTurnstile();
  const api = (window as unknown as { turnstile?: TurnstileApi }).turnstile;
  if (!api) throw new Error('Network: bot check missing');
  const holder = document.createElement('div');
  holder.style.position = 'fixed';
  holder.style.bottom = '0';
  holder.style.left = '0';
  document.body.appendChild(holder);
  try {
    return await new Promise<string>((resolve, reject) => {
      const id = api.render(holder, {
        sitekey: siteKey,
        appearance: 'interaction-only',
        callback: (token: string) => {
          api.remove(id);
          resolve(token);
        },
        'error-callback': () => reject(new Error('BOT_CHECK_FAILED')),
      });
    });
  } finally {
    holder.remove();
  }
}

let signingIn: Promise<void> | null = null;
/** Makes sure this phone has its anonymous login. Safe to call many times. */
export function ensureCustomerLogin(): Promise<void> {
  signingIn ??= (async () => {
    const db = customerDb();
    const { data } = await db.auth.getSession();
    if (data.session) return;
    const captchaToken = siteKey ? await turnstileToken() : undefined;
    const { error } = await db.auth.signInAnonymously(
      captchaToken ? { options: { captchaToken } } : undefined,
    );
    if (error) throw error;
  })().catch((e) => {
    signingIn = null; // let the next call try again
    throw e;
  });
  return signingIn;
}

// ---------------- data ----------------
const menuKey = (token: string) => `to.menu.${token}`;

/** Last menu seen for this table, so the page opens even on a weak connection. */
export function cachedTable(token: string): TableInfo | null {
  return readJson<TableInfo>(menuKey(token));
}

export async function fetchTable(token: string): Promise<TableInfo> {
  const data = must(
    await customerDb().rpc('customer_get_table', { p_qr_token: token }),
  ) as TableInfo;
  writeJson(menuKey(token), data);
  return data;
}

export async function fetchMySession(token: string): Promise<MySession> {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_get_my_session', { p_qr_token: token }),
  ) as MySession;
}

export interface PlaceOrderInput {
  idempotencyKey: string;
  items: unknown[];
  name: string;
  note: string;
  lat: number | null;
  lng: number | null;
}

export async function placeOrder(token: string, input: PlaceOrderInput) {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_place_order', {
      p_qr_token: token,
      p_items: input.items,
      p_idempotency_key: input.idempotencyKey,
      p_customer_name: input.name || null,
      p_note: input.note || null,
      p_lat: input.lat,
      p_lng: input.lng,
    }),
  ) as {
    order_id: string;
    session_id: string;
    round_no: number;
    status: string;
  };
}

export async function requestBill(token: string) {
  await ensureCustomerLogin();
  return must(await customerDb().rpc('customer_request_bill', { p_qr_token: token }));
}

/** After "Ask for bill": unlock the bill so the group can order more. */
export async function orderMore(token: string) {
  await ensureCustomerLogin();
  return must(await customerDb().rpc('customer_order_more', { p_qr_token: token }));
}

export async function cancelOrder(orderId: string, reason: string, note: string) {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_cancel_pending_order', {
      p_order_id: orderId,
      p_reason: reason,
      p_note: note.trim() || null,
    }),
  );
}

/** After a round was accepted the guest can only ASK to cancel it; staff decide. */
export async function requestCancel(orderId: string, reason: string, note: string) {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_request_cancel', {
      p_order_id: orderId,
      p_reason: reason,
      p_note: note.trim() || null,
    }),
  ) as {
    order_id: string;
    cancel_requested_at: string;
    cancel_result: 'allowed' | 'kept' | null;
  };
}

export async function callStaff(token: string, kind: CallKind, note: string) {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_call_staff', {
      p_qr_token: token,
      p_kind: kind,
      p_note: note.trim() || null,
    }),
  ) as { request: StaffCall; duplicate: boolean };
}

export async function cancelCall(requestId: string) {
  await ensureCustomerLogin();
  return must(await customerDb().rpc('customer_cancel_call', { p_request_id: requestId }));
}

export async function rateBill(sessionId: string, stars: number, comment: string) {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_rate', {
      p_session_id: sessionId,
      p_stars: stars,
      p_comment: comment.trim() || null,
    }),
  ) as { stars: number; comment: string | null };
}

/** Live "something changed" pings for this phone's bill (private channel, checked by RLS). */
export function listenToBill(sessionId: string, onChange: () => void): () => void {
  const db = customerDb();
  const channel = db
    .channel(`session:${sessionId}`, { config: { private: true } })
    .on('broadcast', { event: 'changed' }, () => onChange())
    .subscribe();
  return () => {
    void db.removeChannel(channel);
  };
}

/** Live "the menu changed" pings (sold out, price, table or shop switched off). */
export function listenToMenu(liveId: string, onChange: () => void): () => void {
  let stop: (() => void) | null = null;
  let ended = false;
  ensureCustomerLogin()
    .then(() => {
      if (ended) return;
      const db = customerDb();
      const channel = db
        .channel(`menu:${liveId}`, { config: { private: true } })
        .on('broadcast', { event: 'menu' }, () => onChange())
        .subscribe();
      stop = () => void db.removeChannel(channel);
    })
    .catch(() => undefined); // no live line: the version check still catches every change
  return () => {
    ended = true;
    stop?.();
  };
}

// ---------------- location (optional, asked once) ----------------
const GEO_KEY = 'to.geo';
export async function maybeLocation(): Promise<{
  lat: number;
  lng: number;
} | null> {
  if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
  if (readJson<string>(GEO_KEY) === 'denied') return null;
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), 4000); // never block the order
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        window.clearTimeout(timer);
        writeJson(GEO_KEY, 'granted');
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      (err) => {
        window.clearTimeout(timer);
        if (err.code === err.PERMISSION_DENIED) writeJson(GEO_KEY, 'denied');
        resolve(null);
      },
      { enableHighAccuracy: false, timeout: 3500, maximumAge: 120000 },
    );
  });
}
