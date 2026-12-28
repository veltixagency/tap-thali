import type { BillCoupon } from './coupons';
import type { InvoiceInfo } from './gst';
import type { GuestFeatures } from './features';
import type { CustomerCategory } from './cart';
import { customerDb, ensureCustomerLogin, must } from './customer';
import { getSupabase } from './supabase';

/* Parcel (takeaway) orders: one Parcel QR per restaurant, one bill per token. */

export interface ParcelItem {
  id: string;
  name: string;
  qty: number;
  unit_price: number;
  modifiers: { name: string; price: number; qty?: number }[];
  line_total: number;
}
export interface ParcelRound {
  id: string;
  round_no: number;
  status: 'pending' | 'accepted' | 'paid' | 'rejected' | 'expired' | 'cancelled';
  note: string | null;
  subtotal: number;
  tax_total: number;
  total: number;
  reject_reason: string | null;
  placed_at: string;
  paid_at: string | null;
  items: ParcelItem[];
  cancel_reason?: string | null;
  cancel_note?: string | null;
  cancel_requested_at?: string | null;
  cancel_result?: 'allowed' | 'kept' | null;
  cancelled_at?: string | null;
}
export interface Parcel {
  id: string;
  token_no: number;
  status: 'open' | 'ready' | 'handed' | 'closed';
  customer_name: string | null;
  paid_total: number;
  /** accepted but not yet paid */
  due: number;
  created_at: string;
  ready_at: string | null;
  /** When it was handed over (or closed after payment). */
  handed_at?: string | null;
  /** 'before' = pay first · 'pickup' = pay at the counter when collecting. Older rows: before. */
  pay_mode?: 'before' | 'pickup';
  /** This parcel's guest rating, if any. */
  rating?: { stars: number; comment: string | null } | null;
  rounds: ParcelRound[];
  upi: { upi_id: string; payee_name: string; amount: number; note: string } | null;
  /** GST + invoice details (from the database). */
  invoice?: InvoiceInfo;
  /** Festival coupon on the latest order round (or why it was taken off). */
  coupon?: BillCoupon | null;
  /** Coupon discount on rounds already paid (for the receipt). */
  coupon_paid?: number;
}
export interface ParcelInfo {
  restaurant: {
    name: string;
    slug: string;
    logo_url: string | null;
    brand_color: string;
    tax_percent: number;
    google_review_url?: string | null;
    parcel_pay_mode?: 'before' | 'pickup';
    features?: GuestFeatures;
  };
  ordering_status: 'open' | 'paused' | 'shop_closed';
  menu: CustomerCategory[];
  parcel: Parcel | null;
  /** Nothing going: this phone's parcel collected in the last 3 hours (thank-you screen). */
  last_parcel?: Parcel | null;
  server_time: string;
  /** Id of this shop's live-menu channel. */
  live_id?: string;
}

export const isPayAtPickup = (p: Pick<Parcel, 'pay_mode'>) => p.pay_mode === 'pickup';

/**
 * What the guest should see / the owner should do next for this parcel.
 * Pay first:      new → pay → preparing → ready → done
 * Pay at pickup:  new → preparing → ready (pay at the counter) → done
 */
export type ParcelStage = 'new' | 'pay' | 'preparing' | 'ready' | 'done';
export function parcelStage(p: Parcel): ParcelStage {
  if (p.status === 'handed' || p.status === 'closed') return 'done';
  if (p.status === 'ready') return 'ready';
  if (p.rounds.some((r) => r.status === 'pending')) return 'new';
  if (!isPayAtPickup(p) && p.rounds.some((r) => r.status === 'accepted')) return 'pay';
  return 'preparing';
}

/** Accepted rounds: what the kitchen makes (paid ones, plus unpaid ones in pay-at-pickup). */
export function parcelCookItems(p: Parcel): ParcelItem[] {
  const pickup = isPayAtPickup(p);
  return p.rounds
    .filter((r) => r.status === 'paid' || (pickup && r.status === 'accepted'))
    .flatMap((r) => r.items);
}

/** Can this phone add more to its running parcel right now? */
export function parcelCanAddOn(p: Parcel): boolean {
  return p.status === 'open' && parcelStage(p) === 'preparing';
}

export async function rateParcel(
  parcelId: string,
  stars: number,
  comment: string,
): Promise<{ stars: number; comment: string | null }> {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_rate_parcel', {
      p_parcel_id: parcelId,
      p_stars: stars,
      p_comment: comment.trim() || null,
    }),
  ) as { stars: number; comment: string | null };
}

export const parcelUrl = (origin: string, token: string) =>
  `${origin.replace(/\/+$/, '')}/p/${encodeURIComponent(token)}`;

// ---------------- guest ----------------
export async function fetchParcel(token: string): Promise<ParcelInfo> {
  await ensureCustomerLogin();
  return must(await customerDb().rpc('customer_get_parcel', { p_qr_token: token })) as ParcelInfo;
}

export async function placeParcelOrder(
  token: string,
  input: { items: unknown; idempotencyKey: string; name: string; note: string },
): Promise<Parcel> {
  await ensureCustomerLogin();
  const r = must(
    await customerDb().rpc('customer_parcel_order', {
      p_qr_token: token,
      p_items: input.items,
      p_idempotency_key: input.idempotencyKey,
      p_customer_name: input.name.trim() || null,
      p_note: input.note.trim() || null,
    }),
  ) as { parcel: Parcel };
  return r.parcel;
}

export async function cancelParcelRound(
  roundId: string,
  reason: string,
  note: string,
): Promise<Parcel> {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_cancel_parcel_round', {
      p_round_id: roundId,
      p_reason: reason,
      p_note: note.trim() || null,
    }),
  ) as Parcel;
}

/** Accepted but not paid: the guest asks, staff allow or keep. */
export async function requestParcelCancel(
  roundId: string,
  reason: string,
  note: string,
): Promise<Parcel> {
  await ensureCustomerLogin();
  return must(
    await customerDb().rpc('customer_request_parcel_cancel', {
      p_round_id: roundId,
      p_reason: reason,
      p_note: note.trim() || null,
    }),
  ) as Parcel;
}

// ---------------- owner ----------------
const db = () => getSupabase();
function ok<T>(res: { data: T | null; error: unknown }): T {
  if (res.error) throw res.error;
  return res.data as T;
}

export interface LiveParcels {
  has_qr: boolean;
  /** Parcel QR ordering switch (older servers: missing = on). */
  accepting?: boolean;
  parcels: Parcel[];
}
export async function fetchLiveParcels(): Promise<LiveParcels> {
  return ok(await db().rpc('owner_live_parcels')) as LiveParcels;
}
export async function getParcelQr(): Promise<string | null> {
  const r = ok(await db().rpc('owner_get_parcel_qr')) as { qr_token: string | null } | null;
  return r?.qr_token ?? null;
}
export async function makeParcelQr(regenerate: boolean): Promise<string> {
  const r = ok(await db().rpc('owner_parcel_qr', { p_regenerate: regenerate })) as {
    qr_token: string;
  };
  return r.qr_token;
}
export async function parcelDecide(roundId: string, accept: boolean, reason?: string) {
  return ok(
    await db().rpc('owner_parcel_decide', {
      p_round_id: roundId,
      p_accept: accept,
      p_reason: reason ?? null,
    }),
  ) as Parcel;
}
export async function parcelPaid(
  roundId: string,
  tokenNo: number,
  method: 'upi' | 'cash' | 'card',
) {
  return ok(
    await db().rpc('owner_parcel_paid', {
      p_round_id: roundId,
      p_token_no: tokenNo,
      p_method: method,
    }),
  ) as Parcel;
}
export async function parcelStatus(parcelId: string, status: 'ready' | 'handed' | 'closed') {
  return ok(
    await db().rpc('owner_parcel_status', { p_parcel_id: parcelId, p_status: status }),
  ) as Parcel;
}
/** Customer left without paying: block the phone that ordered this parcel (same list as tables). */
export async function parcelBlockPhone(parcelId: string, reason: string) {
  return ok(
    await db().rpc('owner_block_parcel_device', { p_parcel_id: parcelId, p_reason: reason }),
  );
}

/** Staff: allow or keep a parcel guest's cancel request. */
export async function decideParcelCancel(roundId: string, allow: boolean): Promise<Parcel> {
  return ok(
    await db().rpc('owner_decide_parcel_cancel', { p_round_id: roundId, p_allow: allow }),
  ) as Parcel;
}
