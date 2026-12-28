/**
 * Bills, history and analytics for the owner app + small pure helpers
 * (UPI link, CSV export, India dates). All money maths happens in the database.
 */
import type { Bill } from './customer';
import type { LiveBill } from './live';
import { isNetworkError, readJson, writeJson } from './net';
import { getSupabase } from './supabase';

// ---------------- pure helpers ----------------

/** upi://pay link with payee, EXACT amount and a note like "Table 4 - Bill #12". */
export function upiLink(upiId: string, payee: string, amount: number, note: string): string {
  const q = new URLSearchParams({
    pa: upiId,
    pn: payee,
    am: amount.toFixed(2),
    cu: 'INR',
    tn: note.slice(0, 50),
  });
  return `upi://pay?${q.toString().replace(/\+/g, '%20')}`;
}

/**
 * One CSV cell. Cells that start with = + - @ (or tab / CR) are prefixed with ' so
 * Excel / Sheets never run them as a formula (CSV injection).
 */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** Today's date in India as YYYY-MM-DD (the database groups by Asia/Kolkata days too). */
export function istDate(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(d);
}
export function addDays(ymd: string, n: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export function istTime(iso: string | null): string {
  if (!iso) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(iso));
}

// ---------------- data ----------------
export interface Payment {
  id: string;
  method: 'upi' | 'cash' | 'card';
  amount: number;
  marked_at: string;
  reversed: boolean;
}
export interface OwnerBill extends Bill {
  payments: Payment[];
  close_note: string | null;
  undo_until: string | null;
  server_time: string;
}

export interface HistoryRow {
  id: string;
  /** for a parcel: the token number */
  bill_no: number;
  /** null for a parcel */
  table_number: number | null;
  status: 'paid' | 'unpaid_closed';
  /** 'parcel' rows are takeaway tokens (no table bill to open) */
  kind?: 'table' | 'parcel';
  subtotal: number;
  discount_total: number;
  tax_total: number;
  round_off: number;
  grand_total: number;
  opened_at: string;
  closed_at: string;
  paid_at: string | null;
  close_note: string | null;
  methods: string | null;
  item_count: number;
}

export interface Analytics {
  from: string;
  to: string;
  sales: number;
  bills: number;
  avg_bill: number;
  subtotal: number;
  discounts: number;
  tax: number;
  cost: number;
  items_missing_cost: number;
  profit: number;
  rejected_orders: number;
  unpaid_closes: number;
  unpaid_amount: number;
  by_table: { table_number: number; sales: number; bills: number }[];
  top_items: { name: string; qty: number; sales: number }[];
  hourly: { hour: number; orders: number }[];
  daily: { day: string; sales: number; bills: number }[];
  /** sales split (tables + parcels = sales) */
  table_sales?: number;
  parcel_sales?: number;
  parcel_orders?: number;
  /** money received by method, for the day-end cash count */
  by_method?: { cash: number; upi: number; card: number };
}

const db = () => getSupabase();
async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await db().rpc(fn, args);
  if (error) throw error;
  return data as T;
}

/** Bill detail; with no internet the last saved copy is shown (actions still go to the outbox). */
/** A table opened on the owner's screen: every guest's running bill, and who just paid. */
export interface TableBills {
  bills: OwnerBill[];
  paid: (LiveBill & { paid_at: string })[];
}
export async function fetchTableBills(tableId: string): Promise<TableBills> {
  const { data, error } = await getSupabase().rpc('owner_table_bills', { p_table_id: tableId });
  if (error) throw error;
  return data as TableBills;
}

export async function fetchOwnerBill(sessionId: string): Promise<OwnerBill> {
  const key = `to.bill.${sessionId}`;
  try {
    const bill = await rpc<OwnerBill>('owner_get_session', { p_session_id: sessionId });
    writeJson(key, bill);
    return bill;
  } catch (e) {
    const cached = readJson<OwnerBill>(key);
    if (cached && isNetworkError(e)) return cached;
    throw e;
  }
}
export const fetchHistory = (from: string, to: string, table: number | null) =>
  rpc<HistoryRow[]>('owner_history', { p_from: from, p_to: to, p_table_number: table });
export interface RatingsReport {
  count: number;
  average: number;
  spread: number[]; // how many 1★ … 5★
  recent: { stars: number; comment: string | null; table_number: number; created_at: string }[];
}
export const fetchRatings = (from: string, to: string) =>
  rpc<RatingsReport>('owner_ratings', { p_from: from, p_to: to });
export interface CancelStats {
  total: number;
  by_reason: Record<'wrong_item' | 'too_slow' | 'changed_plan' | 'ordered_twice' | 'other', number>;
}
/** Guest cancels by reason (owner only). */
export const fetchCancelStats = (from: string, to: string) =>
  rpc<CancelStats>('owner_cancel_stats', { p_from: from, p_to: to });
export const fetchAnalytics = (from: string, to: string) =>
  rpc<Analytics>('owner_analytics', { p_from: from, p_to: to });

export function historyCsv(rows: HistoryRow[]): string {
  return toCsv([
    [
      'Bill no',
      'Table',
      'Status',
      'Closed at (IST)',
      'Items',
      'Subtotal',
      'Discount',
      'Tax',
      'Round off',
      'Total',
      'Paid by',
      'Note',
    ],
    ...rows.map((r) => [
      r.kind === 'parcel' ? `P-${r.bill_no}` : r.bill_no,
      r.kind === 'parcel' ? 'Parcel' : r.table_number,
      r.status === 'paid' ? 'Paid' : 'Closed unpaid',
      istTime(r.closed_at),
      r.item_count,
      r.subtotal,
      r.discount_total,
      r.tax_total,
      r.round_off,
      r.grand_total,
      r.methods ?? '',
      r.close_note ?? '',
    ]),
  ]);
}
