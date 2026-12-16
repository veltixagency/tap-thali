/**
 * Festival coupons. The phone only ever sends a CODE; every discount is worked out
 * (and checked again at bill time) by the database. Nothing here is trusted for money.
 */
import { customerDb, ensureCustomerLogin, must } from './customer';
import { formatRupees } from './format';
import { getSupabase } from './supabase';
import { t } from './strings';

export type CouponKind = 'percent' | 'flat';
export type CouponScope = 'both' | 'table' | 'parcel';

/** Owner's view of a coupon (with how often it was used on paid bills). */
export interface Coupon {
  id: string;
  name: string;
  emoji: string;
  code: string;
  kind: CouponKind;
  value: number;
  max_discount: number | null;
  min_bill: number;
  scope: CouponScope;
  starts_at: string;
  ends_at: string;
  max_uses: number | null;
  per_device: number;
  show_code: boolean;
  is_active: boolean;
  used: number;
  given: number;
}

export type CouponInput = Omit<Coupon, 'id' | 'used' | 'given'> & { id: string | null };

/** What a guest sees on the menu banner. code is null when the owner hides it. */
export interface Offer {
  name: string;
  emoji: string;
  kind: CouponKind;
  value: number;
  max_discount: number | null;
  min_bill: number;
  ends_at: string;
  code: string | null;
}

/** Coupon details inside a bill / parcel (from the database). */
export interface BillCoupon {
  code?: string;
  name?: string;
  emoji?: string;
  kind?: CouponKind;
  value?: number;
  max_discount?: number | null;
  min_bill?: number;
  discount?: number;
  /** ₹ still needed to reach the minimum bill (discount is 0 until then). */
  short?: number;
  /** Set when the coupon was taken off (e.g. OFFER_ENDED). */
  removed?: string | null;
  round_id?: string;
}

export type CouponStatus = 'live' | 'scheduled' | 'ended' | 'off';

export function couponStatus(
  c: Pick<Coupon, 'is_active' | 'starts_at' | 'ends_at'>,
  now = Date.now(),
): CouponStatus {
  if (Date.parse(c.ends_at) < now) return 'ended';
  if (!c.is_active) return 'off';
  if (Date.parse(c.starts_at) > now) return 'scheduled';
  return 'live';
}

/** "20% off · up to ₹100" / "₹50 off" */
export function offerValueText(o: Pick<Offer, 'kind' | 'value' | 'max_discount'>): string {
  if (o.kind === 'percent') {
    const base = `${Math.round(o.value)}% ${t.couponOff}`;
    return o.max_discount ? `${base} · ${t.couponUpTo} ${formatRupees(o.max_discount)}` : base;
  }
  return `${formatRupees(o.value)} ${t.couponOff}`;
}

/** Same maths as the database (for the owner's preview only). */
export function previewDiscount(
  o: Pick<Offer, 'kind' | 'value' | 'max_discount' | 'min_bill'>,
  bill: number,
): number {
  if (bill < o.min_bill || bill <= 0) return 0;
  const raw = o.kind === 'percent' ? Math.round(bill * o.value) / 100 : o.value;
  const capped = o.kind === 'percent' && o.max_discount ? Math.min(raw, o.max_discount) : raw;
  return Math.min(capped, bill);
}

export function cleanCode(v: string): string {
  return v
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 15);
}

export function randomCode(prefix = ''): string {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  const tail = Array.from(bytes, (b) => letters[b % letters.length]).join('');
  return (
    cleanCode(prefix).slice(0, 8) +
    tail.slice(0, Math.max(4, 12 - cleanCode(prefix).slice(0, 8).length))
  );
}

// ---------------- owner ----------------

const db = () => getSupabase();

export async function fetchCoupons(restaurantId: string): Promise<Coupon[]> {
  const rows = must(await db().rpc('owner_coupons', { p_restaurant_id: restaurantId })) as Coupon[];
  return rows.map((c) => ({
    ...c,
    value: Number(c.value),
    max_discount: c.max_discount === null ? null : Number(c.max_discount),
    min_bill: Number(c.min_bill),
    used: Number(c.used),
    given: Number(c.given),
  }));
}

export async function saveCoupon(restaurantId: string, c: CouponInput): Promise<string> {
  const res = must(
    await db().rpc('owner_save_coupon', {
      p_restaurant_id: restaurantId,
      p_coupon_id: c.id,
      p_name: c.name,
      p_emoji: c.emoji,
      p_code: c.code,
      p_kind: c.kind,
      p_value: c.value,
      p_max_discount: c.kind === 'percent' ? c.max_discount : null,
      p_min_bill: c.min_bill,
      p_scope: c.scope,
      p_starts_at: c.starts_at,
      p_ends_at: c.ends_at,
      p_max_uses: c.max_uses,
      p_per_device: c.per_device,
      p_show_code: c.show_code,
      p_active: c.is_active,
    }),
  ) as { id: string };
  return res.id;
}

export async function setCouponActive(id: string, on: boolean): Promise<void> {
  must(await db().rpc('owner_set_coupon_active', { p_coupon_id: id, p_on: on }));
}

/** Owner: one use per phone (on) or repeat use allowed (off). */
export async function setCouponOnce(id: string, on: boolean): Promise<void> {
  must(await db().rpc('owner_set_coupon_once', { p_coupon_id: id, p_on: on }));
}

/** Staff: take a guest's coupon off a table bill. */
export async function removeCouponFromBill(sessionId: string): Promise<void> {
  must(await db().rpc('owner_remove_coupon', { p_session_id: sessionId }));
}

// ---------------- guest ----------------

export async function fetchOffers(token: string, kind: 'table' | 'parcel'): Promise<Offer[]> {
  await ensureCustomerLogin();
  const rows = must(
    await customerDb().rpc('customer_offers', { p_qr_token: token, p_kind: kind }),
  ) as Offer[];
  return (rows ?? []).map((o) => ({
    ...o,
    value: Number(o.value),
    min_bill: Number(o.min_bill),
    max_discount: o.max_discount === null ? null : Number(o.max_discount),
  }));
}

type ApplyResult = { ok: true } | { ok: false; error: string };

export async function applyCoupon(
  token: string,
  code: string,
  kind: 'table' | 'parcel',
): Promise<ApplyResult> {
  await ensureCustomerLogin();
  const fn = kind === 'table' ? 'customer_apply_coupon' : 'customer_apply_parcel_coupon';
  const res = must(await customerDb().rpc(fn, { p_qr_token: token, p_code: cleanCode(code) })) as {
    ok: boolean;
    error?: string;
  };
  return res.ok ? { ok: true } : { ok: false, error: res.error ?? 'COUPON_INVALID' };
}

export async function removeCoupon(token: string, kind: 'table' | 'parcel'): Promise<void> {
  await ensureCustomerLogin();
  const fn = kind === 'table' ? 'customer_remove_coupon' : 'customer_remove_parcel_coupon';
  must(await customerDb().rpc(fn, { p_qr_token: token }));
}
