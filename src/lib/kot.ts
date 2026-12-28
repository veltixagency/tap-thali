/**
 * Kitchen tickets (KOT): what goes on the paper, and which tickets this device already sent.
 *
 * - Settings and the "already sent" list live on THIS device only, because the printer is
 *   connected to one device. Nothing here is stored on the server.
 * - A browser cannot know if paper really came out (printer off, no paper), so the app
 *   only ever says "sent to the printer".
 */
import { tableToken } from './cancel';
import type { KitchenRound, LiveBoard } from './live';
import { readJson, writeJson } from './net';
import { isPayAtPickup, type Parcel } from './parcel';

export type PaperMm = 80 | 58;
export interface KotSettings {
  /** Print by itself when an order is accepted. Off until switched on for the printer's device. */
  auto: boolean;
  table: boolean;
  parcel: boolean;
  paper: PaperMm;
  copies: 1 | 2;
}
export const KOT_DEFAULTS: KotSettings = {
  auto: false,
  table: true,
  parcel: true,
  paper: 80,
  copies: 1,
};

export interface KotItem {
  name: string;
  qty: number;
  extras: string[];
}
export interface KotTicket {
  /** o:<order id> table round, r:<round id> parcel round, x:<id> cancelled. */
  key: string;
  kind: 'table' | 'parcel';
  cancelled: boolean;
  /** The big text: "4" (table number) or "P-3" */
  place: string;
  /** "G-12"; parcels use the token as the place, so null there. */
  token: string | null;
  label: string | null;
  round: number;
  name: string | null;
  at: string;
  note: string | null;
  items: KotItem[];
}

type RawItem = { name: string; qty: number; modifiers?: { name: string; qty?: number }[] };
const toItems = (items: RawItem[]): KotItem[] =>
  items.map((i) => ({
    name: i.name,
    qty: i.qty,
    extras: (i.modifiers ?? []).map((m) => ((m.qty ?? 1) > 1 ? `${m.name} × ${m.qty}` : m.name)),
  }));

export const tableKey = (orderId: string) => `o:${orderId}`;
export const parcelKey = (roundId: string) => `r:${roundId}`;

/** A table named "Table 1" is just table 1: do not print "Table table 1". */
export function ticketLabel(label: string | null, number: number): string | null {
  const text = label?.trim() ?? '';
  const plain = text.toLowerCase().replace(/^table\s*(no\.?|#)?\s*/, '');
  return plain === '' || plain.replace(/^0+/, '') === String(number) ? null : text;
}

export function tableTicket(k: KitchenRound): KotTicket {
  return {
    key: tableKey(k.id),
    kind: 'table',
    cancelled: false,
    place: String(k.table_number),
    token: tableToken(k.token_no),
    label: ticketLabel(k.table_label, k.table_number),
    round: k.round_no,
    name: k.customer_name,
    at: k.decided_at,
    note: k.note,
    items: toItems(k.items),
  };
}

/** One ticket per round the kitchen must make: paid ones, or accepted ones in pay-at-pickup. */
export function parcelTickets(p: Parcel): KotTicket[] {
  if (p.status !== 'open') return [];
  const pickup = isPayAtPickup(p);
  return p.rounds
    .filter((r) => r.status === 'paid' || (pickup && r.status === 'accepted'))
    .map((r) => ({
      key: parcelKey(r.id),
      kind: 'parcel' as const,
      cancelled: false,
      place: `P-${p.token_no}`,
      token: null,
      label: null,
      round: r.round_no,
      name: p.customer_name,
      at: r.paid_at ?? r.placed_at,
      note: r.note,
      items: toItems(r.items),
    }));
}

/** Cancelled orders, newest state from the server (last 10 minutes). */
export function cancelledTickets(
  b: Pick<LiveBoard, 'kitchen_cancelled' | 'guest_cancelled'>,
): (KotTicket & { original: string })[] {
  const tables = (b.kitchen_cancelled ?? []).map((c) => ({
    key: `x:${c.id}`,
    original: tableKey(c.id),
    kind: 'table' as const,
    cancelled: true,
    place: String(c.table_number),
    token: tableToken(c.token_no),
    label: ticketLabel(c.table_label, c.table_number),
    round: c.round_no,
    name: c.customer_name,
    at: c.at,
    note: null,
    items: toItems(c.items),
  }));
  const parcels = (b.guest_cancelled ?? [])
    .filter((c) => c.kind === 'parcel')
    .map((c) => ({
      key: `x:${c.id}`,
      original: parcelKey(c.id),
      kind: 'parcel' as const,
      cancelled: true,
      place: `P-${c.token_no}`,
      token: null,
      label: null,
      round: c.round_no,
      name: c.customer_name,
      at: c.at,
      note: null,
      items: toItems(c.items),
    }));
  return [...tables, ...parcels];
}

/* ---------- what this device already sent ---------- */

/** n = times sent to the printer (0 = seen, but not printed). at = when, for cleaning up. */
export type KotLog = Record<string, { n: number; at: number }>;

const LOG_KEEP_MS = 3 * 24 * 60 * 60_000;
/** An order accepted longer ago than this is not printed by itself (app was closed for long). */
export const AUTO_MAX_AGE_MS = 2 * 60 * 60_000;

const setKey = (rid: string) => `to.kot.settings.${rid}`;
const logKey = (rid: string) => `to.kot.log.${rid}`;

export function readKotSettings(rid: string): KotSettings {
  const s = readJson<Partial<KotSettings>>(setKey(rid)) ?? {};
  return {
    auto: s.auto === true,
    table: s.table !== false,
    parcel: s.parcel !== false,
    paper: s.paper === 58 ? 58 : 80,
    copies: s.copies === 2 ? 2 : 1,
  };
}
export const writeKotSettings = (rid: string, s: KotSettings) => writeJson(setKey(rid), s);

export const readKotLog = (rid: string): KotLog => readJson<KotLog>(logKey(rid)) ?? {};
export function writeKotLog(rid: string, log: KotLog, now = Date.now()): KotLog {
  const kept = Object.fromEntries(Object.entries(log).filter(([, v]) => now - v.at < LOG_KEEP_MS));
  writeJson(logKey(rid), kept);
  return kept;
}
export const kotLogKey = logKey;
export const kotSettingsKey = setKey;

/** Orders already on the board when auto print is switched on: do not print them all at once. */
export function markSeen(log: KotLog, tickets: KotTicket[], now: number): KotLog {
  const next = { ...log };
  for (const x of tickets) next[x.key] ??= { n: 0, at: now };
  return next;
}

export function markSent(log: KotLog, keys: string[], now: number): KotLog {
  const next = { ...log };
  for (const k of keys) next[k] = { n: (next[k]?.n ?? 0) + 1, at: now };
  return next;
}

/** New tickets auto print should send now, oldest first. */
export function dueTickets(
  tickets: KotTicket[],
  log: KotLog,
  s: KotSettings,
  now: number,
): KotTicket[] {
  if (!s.auto) return [];
  return tickets
    .filter(
      (x) =>
        s[x.kind] &&
        !log[x.key] &&
        x.items.length > 0 &&
        now - new Date(x.at).getTime() < AUTO_MAX_AGE_MS,
    )
    .sort((a, b) => a.at.localeCompare(b.at));
}

/** CANCELLED tickets: only when the first ticket went out from this device. */
export function dueCancels(
  cancels: (KotTicket & { original: string })[],
  log: KotLog,
  s: KotSettings,
): KotTicket[] {
  if (!s.auto) return [];
  return cancels.filter((x) => (log[x.original]?.n ?? 0) > 0 && !log[x.key] && x.items.length > 0);
}
