/**
 * Owner live board data: tables, waiting orders, heartbeat and the actions on them.
 * Order actions go through the offline outbox (see outbox.ts), so pressing Accept
 * with no internet is saved and sent later — exactly once.
 */
import { friendlyError } from './errors';
import { isNetworkError, readJson, writeJson } from './net';
import type { OutboxAction, OutboxSender } from './outbox';
import { getSupabase } from './supabase';

export interface PendingItem {
  id: string;
  name: string;
  qty: number;
  unit_price: number;
  modifiers: { name: string; price: number; qty: number }[];
  line_total: number;
}
export interface PendingOrder {
  id: string;
  session_id: string;
  round_no: number;
  table_number: number;
  table_label: string | null;
  customer_name: string | null;
  note: string | null;
  geo_status: 'inside' | 'far' | 'unknown';
  geo_distance_m: number | null;
  placed_at: string;
  expires_at: string;
  device_count: number;
  device_orders_today: number;
  items: PendingItem[];
}
/** One guest's running bill at a table. */
export interface LiveBill {
  id: string;
  status: 'open' | 'bill_requested';
  bill_no: number;
  grand_total: number;
  opened_at: string;
  pending_count: number;
  accepted_count: number;
  customer_name?: string | null;
  /** Tokens of the accepted orders on this bill, oldest first. */
  tokens?: number[];
}
export interface LiveTable {
  id: string;
  number: number;
  label: string | null;
  is_open: boolean;
  /** One bill of the table (kept for a board saved by an older version). Use billsOf(). */
  session: LiveBill | null;
  /** Every running bill: each guest's phone has its own. */
  sessions?: LiveBill[];
}
/** All running bills of a table. */
export function billsOf(t: LiveTable): LiveBill[] {
  return t.sessions ?? (t.session ? [t.session] : []);
}
export interface LiveCall {
  id: string;
  kind: 'waiter' | 'water' | 'clean' | 'cutlery';
  note: string | null;
  status: 'open' | 'accepted';
  created_at: string;
  accepted_at: string | null;
  table_id: string;
  table_number: number;
  table_label: string | null;
}
export interface LiveBoard {
  server_time: string;
  strict_mode: boolean;
  tables: LiveTable[];
  pending: PendingOrder[];
  /** Guests calling staff (open = nobody sent yet, accepted = staff on the way). */
  calls?: LiveCall[];
  /** Guests asking to cancel an order that was already accepted (oldest first). */
  cancel_requests?: CancelRequest[];
  /** Bills moved to the counter: the table is free, the bill still needs paying. */
  counter_bills?: CounterBill[];
  /** Kitchen board: accepted table rounds not served yet. */
  kitchen?: KitchenRound[];
  /** false = owner closed the shop for new orders. */
  accepting_orders?: boolean;
  /** Which phone sent each waiting order (Guest 1, 2…) and if it is new on that bill. */
  pending_meta?: { id: string; guest_no: number; new_phone: boolean }[];
  /** Ids of tables where ordering is switched off. */
  off_tables?: string[];
  /** Guests who cancelled in the last 10 minutes (table before accept, parcel any time). */
  guest_cancelled?: GuestCancelled[];
  /** Accepted table orders whose cancel was allowed in the last 10 minutes (for the kitchen ticket). */
  kitchen_cancelled?: KitchenCancelled[];
  /** Parcel guests asking to cancel an accepted, unpaid order. */
  parcel_cancel_requests?: ParcelCancelRequest[];
}

export interface KitchenCancelled {
  id: string; // order id
  round_no: number;
  token_no: number | null;
  table_number: number;
  table_label: string | null;
  customer_name: string | null;
  at: string;
  items: { name: string; qty: number }[];
}

export interface GuestCancelled {
  id: string;
  kind: 'table' | 'parcel';
  table_number: number | null;
  table_label: string | null;
  round_no: number;
  token_no: number | null;
  customer_name: string | null;
  reason: string | null;
  note: string | null;
  at: string;
  total: number;
  items: { name: string; qty: number }[];
}

export interface ParcelCancelRequest {
  id: string; // parcel round id
  parcel_id: string;
  token_no: number;
  round_no: number;
  customer_name: string | null;
  reason: string | null;
  note: string | null;
  requested_at: string;
  total: number;
  items: { name: string; qty: number }[];
}

/** Minutes a guest-cancelled order stays on the board. */
export const CANCELLED_SHOW_MIN = 10;

export interface KitchenRound {
  id: string; // order id
  session_id: string;
  round_no: number;
  table_number: number;
  table_label: string | null;
  customer_name: string | null;
  note: string | null;
  decided_at: string;
  /** Daily dine-in token (G-n), given on accept. */
  token_no?: number | null;
  items: {
    id: string;
    name: string;
    qty: number;
    modifiers: { name: string }[];
    line_total: number;
  }[];
}

export interface CounterBill {
  id: string; // session id
  bill_no: number;
  grand_total: number;
  table_number: number;
  table_label: string | null;
  counter_at: string;
  customer_name?: string | null;
  tokens?: number[];
}

export interface CancelRequest {
  id: string; // order id
  session_id: string;
  round_no: number;
  table_number: number;
  table_label: string | null;
  requested_at: string;
  note: string | null;
  reason?: string | null;
  token_no?: number | null;
  items: { id: string; name: string; qty: number; line_total: number }[];
}

/** Minutes after which a waiting order turns red in the inbox. */
export const LATE_AFTER_MIN = 3;
/** Cooking cards: yellow after this many minutes, red after the second number. */
export const COOK_SLOW_MIN = 10;
export const COOK_LATE_MIN = 15;
/** While anything waits, the beep repeats this often. */
export const REPEAT_BEEP_MS = 30_000;

/** Waiting orders, oldest first (ties broken by table then round so the order never jumps). */
export function sortInbox<T extends { placed_at: string; table_number: number; round_no: number }>(
  list: T[],
): T[] {
  return [...list].sort(
    (a, b) =>
      new Date(a.placed_at).getTime() - new Date(b.placed_at).getTime() ||
      a.table_number - b.table_number ||
      a.round_no - b.round_no,
  );
}

/** Whole minutes an order has waited (never negative, even if the phone clock is behind). */
export function waitedMinutes(placedAt: string, now: number): number {
  return Math.max(0, Math.floor((now - new Date(placedAt).getTime()) / 60_000));
}

export function isLate(placedAt: string, now: number): boolean {
  return waitedMinutes(placedAt, now) >= LATE_AFTER_MIN;
}

export type TableState = 'closed' | 'free' | 'pending' | 'active' | 'bill';

/** What matters most at this table: an order to accept, then a bill to take, then eating. */
export function tableState(t: LiveTable, strict: boolean): TableState {
  const bills = billsOf(t);
  if (bills.some((b) => b.pending_count > 0)) return 'pending';
  if (bills.some((b) => b.status === 'bill_requested')) return 'bill';
  if (bills.length > 0) return 'active';
  return strict && !t.is_open ? 'closed' : 'free';
}

const db = () => getSupabase();
const boardKey = (restaurantId: string) => `to.board.${restaurantId}`;

export function cachedBoard(restaurantId: string): LiveBoard | null {
  return readJson<LiveBoard>(boardKey(restaurantId));
}

export async function fetchBoard(restaurantId: string): Promise<LiveBoard> {
  const { data, error } = await db().rpc('owner_live_board');
  if (error) throw error;
  writeJson(boardKey(restaurantId), data);
  return data as LiveBoard;
}

export async function heartbeat(): Promise<void> {
  const { error } = await db().rpc('owner_heartbeat');
  if (error) throw error;
}

/** Realtime pings for this restaurant (private channel; only its staff may join). */
export function listenToRestaurant(restaurantId: string, onChange: () => void): () => void {
  const client = db();
  const channel = client
    .channel(`restaurant:${restaurantId}`, { config: { private: true } })
    .on('broadcast', { event: 'changed' }, () => onChange())
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}

/**
 * Fires when the platform admin suspends/activates this restaurant or changes its plan date.
 * Separate topic ("status:<id>") so it never clashes with the live-board channel.
 */
export function listenToRestaurantStatus(restaurantId: string, onChange: () => void): () => void {
  const client = db();
  const channel = client
    .channel(`status:${restaurantId}`, { config: { private: true } })
    .on('broadcast', { event: 'status' }, () => onChange())
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}

/** Fires when a guest scans, joins or picks a reward (Repeat guests). Empty ping, staff only. */
export function listenToRepeat(restaurantId: string, onChange: () => void): () => void {
  const client = db();
  const channel = client
    .channel(`repeat:${restaurantId}`, { config: { private: true } })
    .on('broadcast', { event: 'changed' }, () => onChange())
    .subscribe();
  return () => {
    void client.removeChannel(channel);
  };
}

/** Sends one outbox action to the database with its client_action_id. */
export const sendOutboxAction: OutboxSender = async (a: OutboxAction) => {
  // every kind maps to the database function owner_<kind>, which accepts p_client_action_id
  const { data, error } = await db().rpc(`owner_${a.kind}`, {
    ...a.args,
    p_client_action_id: a.id,
  });
  if (error) {
    if (isNetworkError(error)) throw error;
    return { failed: friendlyError(error) };
  }
  if ((data as { status?: string } | null)?.status === 'expired') {
    return { failed: friendlyError('ORDER_EXPIRED') };
  }
  return 'ok';
};

// ---------------- sound + screen awake ----------------
let audio: AudioContext | null = null;

/** Must be called from a tap (browsers only allow sound after the person interacts). */
export function unlockSound(): boolean {
  try {
    const Ctx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return false;
    audio ??= new Ctx();
    void audio.resume();
    return true;
  } catch {
    return false;
  }
}

// ---------- order alert sound: chosen per device, saved on this phone/tablet ----------
export type AlertSound = 'beep' | 'bell' | 'chime' | 'alarm' | 'soft';
export type AlertVolume = 'low' | 'normal' | 'loud';
export const ALERT_SOUNDS: AlertSound[] = ['beep', 'bell', 'chime', 'alarm', 'soft'];
const SOUND_KEY = 'to.alertSound';
const VOLUME_KEY = 'to.alertVolume';
const VOLUME_LEVEL: Record<AlertVolume, number> = { low: 0.3, normal: 0.65, loud: 1 };

export function getAlertSound(): AlertSound {
  const v = readJson<string>(SOUND_KEY);
  return ALERT_SOUNDS.includes(v as AlertSound) ? (v as AlertSound) : 'beep';
}
export function getAlertVolume(): AlertVolume {
  const v = readJson<string>(VOLUME_KEY);
  return v === 'low' || v === 'loud' ? v : 'normal';
}
export function setAlertSound(sound: AlertSound, volume: AlertVolume) {
  writeJson(SOUND_KEY, sound);
  writeJson(VOLUME_KEY, volume);
}

type Note = { f: number; at: number; dur: number; wave: OscillatorType; peak: number };
const PATTERNS: Record<AlertSound, Note[]> = {
  // two short beeps (the original sound)
  beep: [
    { f: 880, at: 0, dur: 0.22, wave: 'sine', peak: 0.6 },
    { f: 1175, at: 0.25, dur: 0.22, wave: 'sine', peak: 0.6 },
  ],
  // shop-counter bell: bright hit with a long ring, twice
  bell: [
    { f: 1568, at: 0, dur: 0.9, wave: 'triangle', peak: 0.6 },
    { f: 3136, at: 0, dur: 0.5, wave: 'sine', peak: 0.2 },
    { f: 1568, at: 0.55, dur: 0.9, wave: 'triangle', peak: 0.55 },
    { f: 3136, at: 0.55, dur: 0.5, wave: 'sine', peak: 0.18 },
  ],
  // three rising notes
  chime: [
    { f: 1047, at: 0, dur: 0.35, wave: 'triangle', peak: 0.55 },
    { f: 1319, at: 0.18, dur: 0.35, wave: 'triangle', peak: 0.55 },
    { f: 1568, at: 0.36, dur: 0.6, wave: 'triangle', peak: 0.6 },
  ],
  // loud alarm for a noisy kitchen: fast high-low, 1.2 seconds
  alarm: [0, 1, 2, 3, 4, 5].map((i) => ({
    f: i % 2 ? 740 : 988,
    at: i * 0.2,
    dur: 0.18,
    wave: 'square' as OscillatorType,
    peak: 0.35,
  })),
  // one gentle tone for a quiet café
  soft: [{ f: 660, at: 0, dur: 0.55, wave: 'sine', peak: 0.45 }],
};

function playPattern(notes: Note[], volume: number) {
  if (!audio || audio.state !== 'running') return;
  const now = audio.currentTime;
  for (const n of notes) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = n.wave;
    osc.frequency.value = n.f;
    const peak = Math.max(0.0002, n.peak * volume);
    gain.gain.setValueAtTime(0.0001, now + n.at);
    gain.gain.exponentialRampToValueAtTime(peak, now + n.at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + n.at + n.dur);
    osc.connect(gain).connect(audio.destination);
    osc.start(now + n.at);
    osc.stop(now + n.at + n.dur + 0.02);
  }
}

/** New order / cancel request: the sound chosen in Settings (no sound file needed). */
export function playNewOrderSound(sound: AlertSound = getAlertSound()): void {
  playPattern(PATTERNS[sound], VOLUME_LEVEL[getAlertVolume()]);
  if ('vibrate' in navigator) navigator.vibrate?.([200, 100, 200]);
}

/** Is the sound allowed right now? (false until a tap after the page opened) */
export function soundReady(): boolean {
  return Boolean(audio && audio.state === 'running');
}

/** Soft "ding-dong" for a table calling staff (different from the new-order beeps). */
export function playCallSound(): void {
  if (!audio || audio.state !== 'running') return;
  const now = audio.currentTime;
  for (const [i, freq] of [1319, 988].entries()) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + i * 0.32);
    gain.gain.exponentialRampToValueAtTime(
      Math.max(0.0002, 0.5 * VOLUME_LEVEL[getAlertVolume()]),
      now + i * 0.32 + 0.02,
    );
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.32 + 0.5);
    osc.connect(gain).connect(audio.destination);
    osc.start(now + i * 0.32);
    osc.stop(now + i * 0.32 + 0.52);
  }
  if ('vibrate' in navigator) navigator.vibrate?.([120, 80, 120]);
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}
let wakeLock: WakeLockSentinelLike | null = null;
export async function keepScreenOn(): Promise<boolean> {
  try {
    const wl = (
      navigator as unknown as {
        wakeLock?: { request: (t: 'screen') => Promise<WakeLockSentinelLike> };
      }
    ).wakeLock;
    if (!wl) return false;
    wakeLock = await wl.request('screen');
    return true;
  } catch {
    return false;
  }
}
export function releaseScreen() {
  void wakeLock?.release();
  wakeLock = null;
}
