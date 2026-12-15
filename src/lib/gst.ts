/**
 * GST helpers (pure). The DATABASE decides every rupee; these only label and split
 * what the server already returned, so the phone never invents a tax number.
 * Restaurants supply inside their own state, so GST is always CGST + SGST, half each.
 */
import { t } from './strings';

/** "invoice" object the database adds to every table bill and parcel. */
export interface InvoiceInfo {
  /** e.g. "PIN/26-27/000148"; null until the bill is paid. */
  no: string | null;
  at: string | null;
  /** true = Tax invoice (GST registered) · false = plain bill, no GST. */
  gst: boolean;
  gstin: string | null;
  rate: number;
  state_code: string | null;
  cgst: number;
  sgst: number;
  sac: string;
  address: string | null;
  phone: string | null;
  payments: { method: 'upi' | 'cash' | 'card'; amount: number }[];
}

export const GSTIN_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** Common restaurant rates. 5% = most restaurants (no input credit). */
export const GST_RATES = [5, 12, 18] as const;

/** Restaurant service code printed on a tax invoice. */
export const RESTAURANT_SAC = '996331';

const STATES: Record<string, string> = {
  '01': 'Jammu & Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra & Nagar Haveli and Daman & Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman & Nicobar',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

/** Cleans what the owner typed: spaces out, capitals. */
export const cleanGstin = (v: string) => v.replace(/\s+/g, '').toUpperCase();

export const isGstin = (v: string) => GSTIN_RE.test(cleanGstin(v));

/** "Odisha (21)" from a GSTIN, or null. */
export function gstState(gstin: string | null | undefined): string | null {
  if (!gstin) return null;
  const code = gstin.slice(0, 2);
  const name = STATES[code];
  return name ? `${name} (${code})` : null;
}

const paise = (n: number) => Math.round(n * 100);

/** Splits a GST amount into CGST + SGST (half each; any odd paisa goes to SGST). */
export function splitGst(tax: number): { cgst: number; sgst: number } {
  const total = paise(tax);
  const c = Math.round(total / 2);
  return { cgst: c / 100, sgst: (total - c) / 100 };
}

/** "2.5" for 5 (half rate, no trailing zeros). */
export const halfRate = (rate: number) => String(Math.round((rate / 2) * 100) / 100);

/** What a guest pays for `amount` of food at `rate`% GST (preview only). */
export function previewGst(amount: number, rate: number) {
  const tax = Math.round(amount * rate) / 100;
  return { ...splitGst(tax), tax, total: Math.round((amount + tax) * 100) / 100 };
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below1000(n: number): string {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts: string[] = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (r)
    parts.push(r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ''}`);
  return parts.join(' ');
}

/** Indian words for a rupee amount: 605 → "Rupees Six Hundred Five only". */
export function rupeesInWords(amount: number): string {
  const rupees = Math.floor(Math.round(amount * 100) / 100);
  const p = Math.round((amount - rupees) * 100);
  if (rupees === 0 && p === 0) return 'Rupees Zero only';
  const crore = Math.floor(rupees / 1e7);
  const lakh = Math.floor((rupees % 1e7) / 1e5);
  const thousand = Math.floor((rupees % 1e5) / 1000);
  const rest = rupees % 1000;
  const parts: string[] = [];
  if (crore) parts.push(`${below1000(crore)} Crore`);
  if (lakh) parts.push(`${below1000(lakh)} Lakh`);
  if (thousand) parts.push(`${below1000(thousand)} Thousand`);
  if (rest) parts.push(below1000(rest));
  const words = parts.join(' ') || 'Zero';
  return `Rupees ${words}${p ? ` and ${below1000(p)} Paise` : ''} only`;
}

/** "+ 5% (CGST 2.5% + SGST 2.5%)" for the cart. */
export function gstShortLabel(rate: number): string {
  return `${t.plusGst} ${rate}% (${t.cgst} ${halfRate(rate)}% + ${t.sgst} ${halfRate(rate)}%)`;
}
