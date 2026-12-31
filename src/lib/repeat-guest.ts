/**
 * Repeat guests on the guest's phone. The phone has only its anonymous login; the database
 * decides what it may see (nothing about an existing guest until staff confirmed this phone).
 */
import { customerDb, ensureCustomerLogin, must } from './customer';
import { NOTICE_VERSION } from './strings-repeat';
import type { VisitKind } from './repeat';

export interface GuestRules {
  offer_on: boolean;
  offer_pct: number;
  offer_min_bill: number;
  offer_max: number;
  offer_days: number;
  stamps_on: boolean;
  visits_needed: number;
  gift_stamp: boolean;
  rewards: { id: string; name: string; price: number }[];
}
export interface GuestCard {
  name: string;
  visits: number;
  stamps: number;
  kind: VisitKind;
  wants_offers: boolean;
  visited_today: boolean;
  offer: { pct: number; min_bill: number; max: number; from: string; until: string } | null;
}
export interface GuestVisit {
  id: string;
  code: string;
  expires_at: string;
  reward_id?: string | null;
}
export interface RepeatOpen {
  state: 'ok' | 'off' | 'menu';
  menu_token?: string;
  restaurant: { name: string; logo_url: string | null };
  table_number: number;
  rules: GuestRules;
  card: GuestCard | null;
  visit: GuestVisit | null;
}
export interface RepeatBill {
  on: boolean;
  rules: GuestRules;
  card: GuestCard | null;
  /** A paid bill this phone can join with. */
  join_session_id: string | null;
  visit: GuestVisit | null;
  used: { kind: 'offer' | 'free' | 'gift'; short: boolean; reward: string | null } | null;
}
export interface JoinInput {
  name: string;
  phone: string;
  day: number | null;
  month: number | null;
  wantsOffers: boolean;
  adult: boolean;
}

async function call<T>(fn: string, args: Record<string, unknown>): Promise<T> {
  await ensureCustomerLogin();
  return must(await customerDb().rpc(fn, args)) as T;
}

const person = (j: JoinInput) => ({
  p_name: j.name.trim(),
  p_phone: j.phone,
  p_birth_day: j.day,
  p_birth_month: j.month,
  p_wants_offers: j.wantsOffers,
  p_adult: j.adult,
  p_notice_version: NOTICE_VERSION,
});

export const openRepeat = (token: string) =>
  call<RepeatOpen>('customer_repeat_open', { p_token: token });
export const joinRepeat = (token: string, j: JoinInput) =>
  call<RepeatOpen>('customer_repeat_join', { p_token: token, ...person(j) });
export const checkIn = (token: string, rewardId: string | null) =>
  call<RepeatOpen>('customer_repeat_checkin', { p_token: token, p_reward_id: rewardId });
export const myData = (token: string, action: 'offers_on' | 'offers_off' | 'leave' | 'forget') =>
  call('customer_repeat_my_data', { p_restaurant_token: token, p_action: action });

export const fetchRepeatBill = (qrToken: string) =>
  call<RepeatBill>('customer_repeat_bill', { p_qr_token: qrToken });
export const applyReward = (qrToken: string, on: boolean, rewardId: string | null) =>
  call<RepeatBill>('customer_repeat_use', {
    p_qr_token: qrToken,
    p_on: on,
    p_reward_id: rewardId,
  });
export const joinFromBill = (qrToken: string, j: JoinInput) =>
  call<RepeatBill>('customer_repeat_join_bill', { p_qr_token: qrToken, ...person(j) });

/** "+91 98123 45214", "098123-45214" → "9812345214". Anything else stays as typed digits. */
export function cleanPhone(v: string): string {
  let d = v.replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}
export const isPhone = (v: string) => /^[6-9]\d{9}$/.test(v);

export interface StampSlot {
  kind: 'gift' | 'visit' | 'free';
  done: boolean;
  /** Visit number under the stamp. */
  no: number;
}
/** The stamps to draw. The gift stamp is only a picture: the visits needed stay the same. */
export function stampSlots(
  rules: Pick<GuestRules, 'visits_needed' | 'gift_stamp'>,
  stamps: number,
): StampSlot[] {
  const visits = Array.from({ length: rules.visits_needed }, (_, i) => ({
    kind: 'visit' as const,
    done: i < stamps,
    no: i + 1,
  }));
  return [
    ...(rules.gift_stamp ? [{ kind: 'gift' as const, done: true, no: 0 }] : []),
    ...visits,
    { kind: 'free' as const, done: false, no: rules.visits_needed + 1 },
  ];
}
