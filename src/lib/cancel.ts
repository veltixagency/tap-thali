import { t } from './strings';

/** Why a guest cancels. The database accepts only these five. */
export const CANCEL_REASONS = [
  'wrong_item',
  'too_slow',
  'changed_plan',
  'ordered_twice',
  'other',
] as const;
export type CancelReason = (typeof CANCEL_REASONS)[number];

export const CANCEL_NOTE_MAX = 120;

export function reasonLabel(r: string | null | undefined): string {
  switch (r) {
    case 'wrong_item':
      return t.reasonWrongItem;
    case 'too_slow':
      return t.reasonTooSlow;
    case 'changed_plan':
      return t.reasonChangedPlan;
    case 'ordered_twice':
      return t.reasonOrderedTwice;
    case 'other':
      return t.reasonOther;
    default:
      return '';
  }
}

/** "Taking too long" or, for "Something else", the guest's own words. */
export function reasonText(r: string | null | undefined, note: string | null | undefined): string {
  if (r === 'other' && note?.trim()) return note.trim();
  const label = reasonLabel(r);
  return note?.trim() && label ? `${label} · ${note.trim()}` : label || note?.trim() || '';
}

/** Can the sheet send? A reason must be picked; "Something else" needs 3+ letters. */
export function reasonReady(r: CancelReason | null, note: string): boolean {
  if (!r) return false;
  if (r === 'other') return note.trim().length >= 3;
  return true;
}

/** Table (dine-in) order token: G-1, G-2 … Not "T" (T4 already means Table 4 on the board). */
export function tableToken(no: number | null | undefined): string | null {
  return no ? `G-${no}` : null;
}

/** Name and token(s) of the guest who owns a bill (latest name wins; tokens in order). */
export function billOwner(bill: {
  rounds: { status: string; customer_name: string | null; token_no?: number | null }[];
}): { name: string | null; tokens: string[] } {
  const live = bill.rounds.filter((r) => r.status === 'accepted' || r.status === 'pending');
  const name = [...live].reverse().find((r) => r.customer_name)?.customer_name ?? null;
  const tokens = live
    .filter((r) => r.status === 'accepted')
    .map((r) => tableToken(r.token_no))
    .filter((x): x is string => Boolean(x));
  return { name, tokens };
}
