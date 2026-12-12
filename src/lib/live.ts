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
export interface LiveTable {
  id: string;
  number: number;
  label: string | null;
  is_open: boolean;
  session: {
    id: string;
    status: 'open' | 'bill_requested';
    bill_no: number;
    grand_total: number;
    opened_at: string;
    pending_count: number;
    accepted_count: number;
  } | null;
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
  /** false = owner closed the shop for new orders. */
  accepting_orders?: boolean;
  /** Ids of tables where ordering is switched off. */
  off_tables?: string[];
}

export interface CounterBill {
  id: string; // session id
  bill_no: number;
  grand_total: number;
  table_number: number;
  table_label: string | null;
  counter_at: string;
}

export interface CancelRequest {
  id: string; // order id
  session_id: string;
  round_no: number;
  table_number: number;
  table_label: string | null;
  requested_at: string;
  note: string | null;
  items: { id: string; name: string; qty: number; line_total: number }[];
}

/** Minutes after which a waiting order turns red in the inbox. */
export const LATE_AFTER_MIN = 3;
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

export function tableState(t: LiveTable, strict: boolean): TableState {
  if (t.session?.status === 'bill_requested') return 'bill';
  if (t.session && t.session.pending_count > 0) return 'pending';
  if (t.session) return 'active';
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

/** Two short loud beeps; no sound file needed. */
export function playNewOrderSound(): void {
  if (!audio || audio.state !== 'running') return;
  const now = audio.currentTime;
  for (const [i, freq] of [880, 1175].entries()) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + i * 0.25);
    gain.gain.exponentialRampToValueAtTime(0.6, now + i * 0.25 + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.25 + 0.22);
    osc.connect(gain).connect(audio.destination);
    osc.start(now + i * 0.25);
    osc.stop(now + i * 0.25 + 0.24);
  }
  if ('vibrate' in navigator) navigator.vibrate?.([200, 100, 200]);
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
    gain.gain.exponentialRampToValueAtTime(0.5, now + i * 0.32 + 0.02);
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
