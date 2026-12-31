/**
 * Repeat guests: owner, staff and admin side. Every call goes through owner_repeat_* /
 * admin_repeat_* functions; the tables themselves cannot be read by anyone.
 * Nothing with a phone number is ever saved on this device (no cache on purpose).
 */
import { getSupabase } from './supabase';
import { MONTHS, r } from './strings-repeat';

export type CardStyle = 'offer' | 'stamp' | 'thali';
export type CardTone = 'tomato' | 'wine' | 'emerald';
export type VisitKind = 'new' | 'stamp' | 'offer' | 'free' | 'gift';
export type MessageKind = 'birthday' | 'festival' | 'almost' | 'missed';

export interface RepeatSettings {
  offer_on: boolean;
  offer_pct: number;
  offer_min_bill: number;
  offer_max: number;
  offer_days: number;
  one_claim: boolean;
  stamps_on: boolean;
  visits_needed: number;
  gift_stamp: boolean;
  double_on: boolean;
  /** 1 = Monday … 7 = Sunday */
  double_days: number[];
  double_from: string;
  double_to: string;
  card_style: CardStyle;
  card_tone: CardTone;
  policy_version: string | null;
  policy_accepted_at: string | null;
}
export interface Reward {
  id: string;
  name: string;
  price: number;
  is_active: boolean;
}
export interface Festival {
  id: string;
  name: string;
  on_date: string;
  is_active: boolean;
}
export interface RepeatSetup {
  settings: RepeatSettings;
  fee: { plan: string; name: string; amount: number; cycle: 'monthly' | 'yearly' };
  rewards: Reward[];
  festivals: Festival[];
}
export interface WaitingScan {
  id: string;
  code: string;
  table_number: number | null;
  name: string;
  visit_no: number;
  created_at: string;
  expires_at: string;
  new_phone: boolean;
  visited_today: boolean;
  kind: VisitKind;
  /** Set when the guest joined from a paid Tap Thali bill. */
  bill_amount: number | null;
  offer_pct: number | null;
  offer_min_bill: number | null;
  offer_max: number | null;
  reward: string | null;
}
export interface RepeatToday {
  server_time: string;
  confirmed_today: number;
  waiting: WaitingScan[];
  recent: {
    id: string;
    name: string;
    table_number: number | null;
    bill_amount: number;
    discount: number;
    kind: VisitKind;
    reward: string | null;
    confirmed_at: string;
  }[];
  to_give: {
    session_id: string;
    table_number: number;
    name: string;
    reward: string;
    kind: 'free' | 'gift';
  }[];
}
export interface DueMessage {
  guest_id: string;
  kind: MessageKind;
  festival_id: string | null;
  festival_name: string | null;
  on_date: string | null;
  name: string;
  phone: string;
  days_away: number;
  text: string;
}
export interface GuestRow {
  id: string;
  name: string;
  phone_end: string;
  birth_day: number | null;
  birth_month: number | null;
  visits: number;
  stamps: number;
  last_visit_at: string | null;
  spent: number;
  wants_offers: boolean;
}
export interface RepeatReport {
  month: string;
  back_guests: number;
  back_visits: number;
  back_sales: number;
  new_guests: number;
  discount: number;
  free_items: number;
  not_confirmed: number;
  messages: { kind: MessageKind; sent: number; back: number; sales: number }[];
}
export interface ProofVisit {
  at: string;
  guest: string;
  phone_end: string | null;
  table_number: number | null;
  kind: VisitKind | null;
  visit_no: number | null;
  reward: string | null;
  message: MessageKind | null;
  bill_amount: number | null;
  discount: number;
  source: 'scan' | 'bill';
  status: 'waiting' | 'confirmed' | 'rejected' | 'expired' | 'undone';
}
export interface AdminProof extends RepeatReport {
  policy_accepted_at: string | null;
  policy_version: string | null;
  visits: ProofVisit[];
}

async function call<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await getSupabase().rpc(fn, args);
  if (error) throw error;
  return data as T;
}

export const fetchSetup = () => call<RepeatSetup>('owner_repeat_setup');
export const acceptPolicy = (version: string) =>
  call<RepeatSetup>('owner_repeat_accept_policy', { p_version: version });
export const saveSettings = (patch: Partial<RepeatSettings>) =>
  call<RepeatSetup>('owner_repeat_save', { p: patch });
export const addReward = (name: string, price: number) =>
  call<RepeatSetup>('owner_repeat_reward', {
    p_id: null,
    p_name: name,
    p_price: price,
    p_active: true,
  });
export const changeReward = (w: Reward, change: { active?: boolean; remove?: boolean }) =>
  call<RepeatSetup>('owner_repeat_reward', {
    p_id: w.id,
    p_name: w.name,
    p_price: w.price,
    p_active: change.active ?? w.is_active,
    p_delete: change.remove ?? false,
  });
export const addFestival = (name: string, date: string) =>
  call<RepeatSetup>('owner_repeat_festival', {
    p_id: null,
    p_name: name,
    p_on_date: date,
    p_active: true,
  });
export const removeFestival = (f: Festival) =>
  call<RepeatSetup>('owner_repeat_festival', {
    p_id: f.id,
    p_name: f.name,
    p_on_date: f.on_date,
    p_active: false,
    p_delete: true,
  });

export const fetchToday = () => call<RepeatToday>('owner_repeat_today');
export const confirmVisit = (id: string, bill: number | null) =>
  call<{ kind: VisitKind; to_pay: number; discount: number; reward: string | null }>(
    'owner_repeat_confirm',
    { p_visit_id: id, p_bill_amount: bill },
  );
export const rejectVisit = (id: string) => call('owner_repeat_reject', { p_visit_id: id });
export const undoVisit = (id: string) => call('owner_repeat_undo', { p_visit_id: id });
export const markGiven = (sessionId: string) =>
  call('owner_repeat_given', { p_session_id: sessionId });

export const fetchMessages = () =>
  call<{ sent_today: number; daily_limit: number; due: DueMessage[] }>('owner_repeat_messages');
export const messageSent = (guestId: string, kind: MessageKind) =>
  call('owner_repeat_message_sent', { p_guest_id: guestId, p_kind: kind });

export const fetchGuests = (search: string, offset: number) =>
  call<{ total: number; visits_needed: number; guests: GuestRow[] }>('owner_repeat_guests', {
    p_search: search.trim() || null,
    p_offset: offset,
  });
export const guestAction = (id: string, action: 'stop' | 'forget') =>
  call('owner_repeat_guest', { p_guest_id: id, p_action: action });
export const exportGuests = () =>
  call<(Omit<GuestRow, 'id' | 'phone_end' | 'stamps'> & { phone: string })[]>(
    'owner_repeat_export',
  );
export const changeTable = (id: string, change: { off?: boolean; newLink?: boolean }) =>
  call('owner_repeat_table', {
    p_table_id: id,
    p_off: change.off ?? null,
    p_new_link: change.newLink ?? false,
  });

export const fetchReport = (month: string) =>
  call<RepeatReport>('owner_repeat_report', { p_month: month });
export const fetchProof = (restaurantId: string, month: string) =>
  call<AdminProof>('admin_repeat_report', { p_restaurant_id: restaurantId, p_month: month });

// ---------------- words and numbers ----------------
export function repeatUrl(origin: string, token: string): string {
  return `${origin.replace(/\/+$/, '')}/r/${encodeURIComponent(token)}`;
}

export function guestWhatsApp(phone: string, text: string): string {
  return `https://wa.me/91${phone}?text=${encodeURIComponent(text)}`;
}

/** Same rule as the database (app_private.repeat_discount); only for the preview at the counter. */
export function offerDiscount(
  bill: number,
  o: { offer_pct: number | null; offer_min_bill: number | null; offer_max: number | null },
): number {
  if (!o.offer_pct || !(bill > 0) || bill < (o.offer_min_bill ?? 0)) return 0;
  return Math.min(Math.round((bill * o.offer_pct) / 100), o.offer_max ?? bill, bill);
}

/** "480", "₹1,250.50" → number. null when it is not an amount. */
export function parseAmount(v: string): number | null {
  const clean = v.replace(/[₹,\s]/g, '');
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(clean)) return null;
  const n = Number(clean);
  return n > 0 && n <= 100000 ? n : null;
}

/** Today in India, "2026-12-31". */
export function todayIst(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

/** First day of this month and of the months before it, newest first. */
export function lastMonths(count: number, today = todayIst()): { id: string; label: string }[] {
  const [y, m] = today.split('-').map(Number);
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return {
      id: d.toISOString().slice(0, 10),
      label: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`,
    };
  });
}

/** "2027-01-30" → "30 January" */
export function dayMonth(date: string): string {
  const [, m, d] = date.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

export const MESSAGE_NAME: Record<MessageKind, string> = {
  missed: r.kindMissed,
  birthday: r.kindBirthday,
  almost: r.kindAlmost,
  festival: r.kindFestival,
};

export function whyMessage(m: DueMessage, today = todayIst()): string {
  if (m.kind === 'birthday')
    return m.on_date === today ? r.whyBirthdayToday : `${r.whyBirthday}, ${dayMonth(m.on_date!)}`;
  if (m.kind === 'festival') return `${m.festival_name}, ${dayMonth(m.on_date!)}`;
  if (m.kind === 'almost') return r.whyAlmost;
  return `${r.whyMissed} ${m.days_away} ${r.whyDays}`;
}

/** The month in a few lines, for WhatsApp. Totals only, no guest details. */
export function reportText(name: string, m: RepeatReport): string {
  const month = lastMonths(1, m.month)[0].label;
  const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
  const sent = m.messages.reduce((s, x) => s + x.sent, 0);
  const back = m.messages.reduce((s, x) => s + x.back, 0);
  return [
    `${name}, ${month}`,
    `${r.cameBack}: ${m.back_guests} (${m.back_visits} ${r.visitsWord}), ${r.colSales.toLowerCase()} ${inr(m.back_sales)}`,
    `${r.newGuests}: ${m.new_guests}`,
    `${r.discountGiven}: ${inr(m.discount)}`,
    `${r.freeGiven}: ${m.free_items}`,
    `${r.messages.split(' ')[0]}: ${sent} ${r.colSent.toLowerCase()}, ${back} ${r.colBack.toLowerCase()}`,
  ].join('\n');
}
