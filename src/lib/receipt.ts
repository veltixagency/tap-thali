/**
 * Customer receipt as a PNG image (works on every phone: save, share, print).
 * Drawn on a <canvas> from what the DATABASE returned — the phone never
 * calculates prices or tax, it only prints what the server already decided.
 * One design for both kinds: DINE-IN (table bill, amber) and PARCEL (takeaway token, purple).
 * GST registered shops get a TAX INVOICE (GSTIN, CGST + SGST, GST summary);
 * others get a plain BILL that says no GST is charged.
 */
import { billOwner } from './cancel';
import type { Bill } from './customer';
import { gstState, halfRate, RESTAURANT_SAC, rupeesInWords, splitGst } from './gst';
import type { InvoiceInfo } from './gst';
import type { Parcel } from './parcel';
import { t } from './strings';

export interface ReceiptRestaurant {
  name: string;
  slug: string;
  logo_url: string | null;
  brand_color: string;
  tax_percent: number;
}

export interface ReceiptLine {
  qty: number;
  name: string;
  extras: string; // add-ons, e.g. "Hot, Extra butter"
  rate: number; // per piece, incl. add-ons (amount / qty)
  amount: number;
}

export type ReceiptKind = 'table' | 'parcel';

export interface ReceiptRow {
  label: string;
  value: string;
  tone?: 'green';
}

export interface ReceiptData {
  kind: ReceiptKind;
  restaurant: string;
  initial: string;
  /** "TAX INVOICE" (GST registered) or "BILL". */
  title: string;
  /** "DINE-IN" or "PARCEL · TAKEAWAY" */
  badge: string;
  /** Address · phone line under the name ('' when none). */
  contact: string;
  gstin: string | null;
  meta: string; // "Table 4 · Bill #12" or "Token 7"
  when: string; // "10 Dec 2026, 9:41 pm" (India time)
  hero: { label: string; value: string; side: string; paid: string };
  /** Small label/value pairs under the hero (2 per row). */
  info: ReceiptRow[];
  /** Parcel: the token number. */
  token: number | null;
  /** Items, grouped by round when there is more than one. */
  groups: { title: string | null; lines: ReceiptLine[] }[];
  /** Flat list of every printed line (handy for tests and counts). */
  lines: ReceiptLine[];
  totals: ReceiptRow[];
  total: { value: string; sub: string };
  words: string;
  /** Shown only when the bill was paid in more than one way. */
  payments: ReceiptRow[];
  gstSummary: { rows: ReceiptRow[]; total: string } | null;
  thanks: string;
  foot: string;
  fileName: string;
}

const inr = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
/** Always 2 decimals: tax lines and item rates. */
const inr2 = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const num2 = (n: number) =>
  n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const IST = 'Asia/Kolkata';
function fmt(at: string | null | undefined, opts: Intl.DateTimeFormatOptions): string {
  return at
    ? new Intl.DateTimeFormat('en-IN', { timeZone: IST, ...opts }).format(new Date(at))
    : '';
}
const whenText = (at: string | null | undefined) =>
  fmt(at, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const timeText = (at: string | null | undefined) => fmt(at, { hour: 'numeric', minute: '2-digit' });

const initialOf = (name: string) => name.trim().slice(0, 1).toUpperCase() || '#';
const safeSlug = (s: string, fallback: string) => s || fallback;
const cents = (n: number) => Math.round(n * 100);

const METHOD: Record<'upi' | 'cash' | 'card', string> = {
  upi: 'UPI',
  cash: t.cash,
  card: t.card,
};

/** What both kinds share: header, GST rows, total, payments, summary. */
function common(
  inv: InvoiceInfo | undefined,
  r: ReceiptRestaurant,
  tax: number,
): {
  gst: boolean;
  rate: number;
  cgst: number;
  sgst: number;
  gstin: string | null;
  contact: string;
  payments: ReceiptRow[];
  paidPill: string;
  placeOrPay: ReceiptRow;
} {
  // older cached data without "invoice": GST if the server added tax
  const gst = inv ? inv.gst : tax > 0;
  const rate = inv ? inv.rate : r.tax_percent;
  const split = inv && cents(inv.cgst + inv.sgst) === cents(tax) ? inv : splitGst(tax);
  const gstin = gst ? (inv?.gstin ?? null) : null;
  const contact = [inv?.address, inv?.phone].filter(Boolean).join(' · ');
  const pays = (inv?.payments ?? [])
    .filter((p) => p.amount > 0)
    .sort((a, b) => b.amount - a.amount);
  const payments =
    pays.length > 1 ? pays.map((p) => ({ label: METHOD[p.method], value: inr2(p.amount) })) : [];
  const one = pays.length === 1 ? METHOD[pays[0].method] : null;
  const state = gstState(gstin);
  return {
    gst,
    rate,
    cgst: split.cgst,
    sgst: split.sgst,
    gstin,
    contact,
    payments,
    paidPill: `✓ ${t.paid.toUpperCase()}${one ? ` · ${one}` : ''}`,
    placeOrPay:
      gst && state
        ? { label: t.receiptPlaceOfSupply, value: state }
        : {
            label: t.receiptPayment,
            value: pays.length ? pays.map((p) => METHOD[p.method]).join(' + ') : '—',
          },
  };
}

function gstRows(c: ReturnType<typeof common>, tax: number): ReceiptRow[] {
  if (!c.gst || tax <= 0) return [];
  const half = halfRate(c.rate);
  return [
    { label: `${t.cgst} @ ${half}%`, value: inr2(c.cgst) },
    { label: `${t.sgst} @ ${half}%`, value: inr2(c.sgst) },
  ];
}

function summary(c: ReturnType<typeof common>, taxable: number, tax: number) {
  if (!c.gst || tax <= 0) return null;
  const half = halfRate(c.rate);
  return {
    rows: [
      { label: t.taxableValue, value: inr2(taxable) },
      {
        label: `${t.cgst} ${half}% + ${t.sgst} ${half}%`,
        value: `${inr2(c.cgst)} + ${inr2(c.sgst)}`,
      },
    ],
    total: inr2(tax),
  };
}

function roundOffRow(v: number): ReceiptRow[] {
  return v !== 0 ? [{ label: t.roundOff, value: `${v > 0 ? '+' : '−'} ${inr2(Math.abs(v))}` }] : [];
}

const toLine = (i: {
  qty: number;
  name: string;
  modifiers: { name: string }[];
  line_total: number;
}): ReceiptLine => ({
  qty: i.qty,
  name: i.name,
  extras: i.modifiers.map((m) => m.name).join(', '),
  rate: i.qty ? Math.round((i.line_total / i.qty) * 100) / 100 : i.line_total,
  amount: i.line_total,
});

/** Pure: table bill receipt (only billed items: accepted rounds, active lines). */
export function receiptData(bill: Bill, r: ReceiptRestaurant): ReceiptData {
  const rounds = bill.rounds
    .filter((round) => round.status === 'accepted')
    .map((round) => ({
      round,
      lines: round.items.filter((i) => i.status === 'active').map(toLine),
    }))
    .filter((g) => g.lines.length > 0);
  const many = rounds.length > 1;
  const groups = rounds.map((g, i) => ({
    title: many
      ? `${t.receiptRound} ${i + 1}${g.round.placed_at ? ` · ${timeText(g.round.placed_at)}` : ''}`
      : null,
    lines: g.lines,
  }));
  const lines = groups.flatMap((g) => g.lines);

  const who = billOwner(bill);
  const c = common(bill.invoice, r, bill.tax_total);
  const taxable = (cents(bill.subtotal) - cents(bill.discount_total)) / 100;
  const totals: ReceiptRow[] = [
    {
      label: `${c.gst && bill.discount_total === 0 ? t.taxableValue : t.subtotal} (${lines.length} ${t.receiptItems})`,
      value: inr2(bill.subtotal),
    },
  ];
  if (bill.discount_total > 0) {
    totals.push({ label: t.discount, value: `− ${inr2(bill.discount_total)}`, tone: 'green' });
    if (c.gst) totals.push({ label: t.taxableValue, value: inr2(taxable) });
  }
  totals.push(...gstRows(c, bill.tax_total), ...roundOffRow(bill.round_off));

  const at = bill.invoice?.at ?? bill.paid_at ?? bill.closed_at;
  return {
    kind: 'table',
    restaurant: r.name,
    initial: initialOf(r.name),
    title: c.gst ? t.receiptTaxInvoice : t.receiptBillTitle,
    badge: t.receiptDineIn,
    contact: c.contact,
    gstin: c.gstin,
    meta: `${t.table} ${bill.table_number} · ${t.billNo} #${bill.bill_no}`,
    when: whenText(at),
    hero: {
      label: t.receiptTable.toUpperCase(),
      value: String(bill.table_number),
      side: `${t.billNo} #${bill.bill_no}`,
      paid: c.paidPill,
    },
    info: [
      {
        label: c.gst ? t.receiptInvoiceNo : t.receiptBillNo,
        value: bill.invoice?.no ?? `#${bill.bill_no}`,
      },
      { label: t.receiptDateTime, value: whenText(at) || '—' },
      {
        label: t.receiptOrderType,
        value: many
          ? `${t.receiptDineInType} · ${rounds.length} ${t.receiptRounds}`
          : t.receiptDineInType,
      },
      c.placeOrPay,
      ...(who.name ? [{ label: t.receiptGuest, value: who.name }] : []),
      ...(who.tokens.length ? [{ label: t.receiptToken, value: who.tokens.join(', ') }] : []),
    ],
    token: null,
    groups,
    lines,
    totals,
    total: {
      value: inr(bill.grand_total),
      sub:
        c.gst && bill.tax_total > 0
          ? `${t.receiptInclGst} ${inr2(bill.tax_total)}`
          : t.receiptNoGst,
    },
    words: rupeesInWords(bill.grand_total),
    payments: c.payments,
    gstSummary: summary(c, taxable, bill.tax_total),
    thanks: t.receiptThanksTable,
    foot: c.gst ? t.receiptFootInvoice : t.receiptFootBill,
    fileName: `receipt-${safeSlug(r.slug, 'bill')}-${bill.bill_no}.png`,
  };
}

/**
 * Pure: parcel receipt. Only PAID rounds are printed. Subtotal and tax are the
 * server's per-order numbers added up; "Total paid" is the server's paid_total.
 */
export function parcelReceiptData(p: Parcel, r: ReceiptRestaurant): ReceiptData {
  const paid = p.rounds.filter((round) => round.status === 'paid');
  const many = paid.length > 1;
  const groups = paid.map((round, i) => ({
    title: many
      ? `${i === 0 ? t.receiptOrder : `${t.parcelAddOn} ${i}`}${round.paid_at ? ` · ${timeText(round.paid_at)}` : ''}`
      : null,
    lines: round.items.map(toLine),
  }));
  const lines = groups.flatMap((g) => g.lines);
  const sub = paid.reduce((s, x) => s + cents(x.subtotal), 0) / 100;
  const tax = paid.reduce((s, x) => s + cents(x.tax_total), 0) / 100;
  const off = Number(p.coupon_paid ?? 0);
  const roundOff = (cents(p.paid_total) - cents(sub) + cents(off) - cents(tax)) / 100;

  const c = common(p.invoice, r, tax);
  const totals: ReceiptRow[] = [
    {
      label: `${c.gst && off === 0 ? t.taxableValue : t.subtotal} (${lines.length} ${t.receiptItems})`,
      value: inr2(sub),
    },
  ];
  if (off > 0) {
    totals.push({ label: t.couponLine, value: `− ${inr2(off)}`, tone: 'green' });
    if (c.gst) totals.push({ label: t.taxableValue, value: inr2((cents(sub) - cents(off)) / 100) });
  }
  totals.push(...gstRows(c, tax), ...roundOffRow(roundOff));

  const lastPaid =
    paid
      .map((x) => x.paid_at)
      .filter(Boolean)
      .sort()
      .pop() ?? null;
  const at = p.invoice?.at ?? lastPaid ?? p.handed_at ?? p.created_at;
  return {
    kind: 'parcel',
    restaurant: r.name,
    initial: initialOf(r.name),
    title: c.gst ? t.receiptTaxInvoice : t.receiptBillTitle,
    badge: t.receiptParcel,
    contact: c.contact,
    gstin: c.gstin,
    meta: `${t.receiptToken} ${p.token_no}`,
    when: whenText(at),
    hero: {
      label: t.receiptYourToken.toUpperCase(),
      value: `P-${p.token_no}`,
      side: p.customer_name ?? '',
      paid: c.paidPill,
    },
    info: [
      {
        label: c.gst ? t.receiptInvoiceNo : t.receiptBillNo,
        value: p.invoice?.no ?? `P-${p.token_no}`,
      },
      { label: t.receiptDateTime, value: whenText(at) || '—' },
      { label: t.receiptOrderType, value: t.receiptTakeaway },
      c.placeOrPay,
    ],
    token: p.token_no,
    groups,
    lines,
    totals,
    total: {
      value: inr(p.paid_total),
      sub: c.gst && tax > 0 ? `${t.receiptInclGst} ${inr2(tax)}` : t.receiptNoGst,
    },
    words: rupeesInWords(p.paid_total),
    payments: c.payments,
    gstSummary: summary(c, sub, tax),
    thanks: t.receiptThanksParcel,
    foot: c.gst ? t.receiptFootInvoice : t.receiptFootBill,
    fileName: `receipt-${safeSlug(r.slug, 'parcel')}-token-${p.token_no}.png`,
  };
}

// ---------------- drawing ----------------
const W = 440; // CSS px; drawn at 3x for a sharp image
const M = 20; // grey margin around the paper
const PX = M + 26; // text inset inside the paper
const INK = '#181C2E';
const INK2 = '#5A5F78';
const MUTED = '#646982';
const LINE = '#E6E9F0';
const NAVY = '#181C2E';
const GREEN = '#1E7A44';
const GREEN_SOFT = '#E3F4EA';
const BG = '#EEF0F5';
const SOFT = '#F7F8FB';
const AMBER = '#FFB21E';
const PURPLE = '#6D4AFF';
const FONT = `"Sen", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
const SAC = RESTAURANT_SAC;

function loadLogo(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // Supabase public storage sends CORS headers
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
    window.setTimeout(() => resolve(null), 4000);
  });
}

/** Splits text into lines that fit maxWidth. */
function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width <= maxWidth || !line) line = next;
    else {
      out.push(line);
      line = w;
    }
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, w, h, r);
  else ctx.rect(x, y, w, h); // older iPhones (iOS 15)
}

/**
 * Draws the receipt. Called twice: first with draw=false to measure the height,
 * then for real on a canvas of exactly that height.
 */
function paint(
  ctx: CanvasRenderingContext2D,
  d: ReceiptData,
  _r: ReceiptRestaurant,
  logo: HTMLImageElement | null,
  draw: boolean,
  height: number,
): number {
  const text = (
    s: string,
    x: number,
    y: number,
    font: string,
    color: string,
    align: CanvasTextAlign = 'left',
  ) => {
    ctx.font = font;
    if (!draw) return;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  };
  const rule = (y: number, opts: { dashed?: boolean; color?: string; width?: number } = {}) => {
    if (!draw) return;
    ctx.strokeStyle = opts.color ?? LINE;
    ctx.lineWidth = opts.width ?? 1;
    ctx.setLineDash(opts.dashed ? [4, 4] : []);
    ctx.beginPath();
    ctx.moveTo(PX, y);
    ctx.lineTo(W - PX, y);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  const box = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
    if (!draw) return;
    ctx.fillStyle = fill;
    roundRect(ctx, x, y, w, h, r);
    ctx.fill();
  };
  const pill = (s: string, right: number, y: number, bg: string, fg: string, size = 10) => {
    ctx.font = `800 ${size}px ${FONT}`;
    const w = ctx.measureText(s).width + 20;
    box(right - w, y, w, size + 12, (size + 12) / 2, bg);
    text(s, right - w / 2, y + size + 3, `800 ${size}px ${FONT}`, fg, 'center');
    return w;
  };

  const parcel = d.kind === 'parcel';
  const theme = parcel
    ? {
        accent: PURPLE,
        heroBg: '#F1EDFF',
        heroLabel: '#4B3FB0',
        heroValue: '#3B2BA8',
        badgeFg: '#FFFFFF',
        group: '#4B3FB0',
      }
    : {
        accent: AMBER,
        heroBg: '#FFF3D6',
        heroLabel: '#8A5A00',
        heroValue: INK,
        badgeFg: INK,
        group: '#8A5A00',
      };
  const cx = W / 2;
  const left = M;
  const right = W - M;
  const inner = W - PX * 2;

  // ---- paper: white, rounded top, torn bottom, soft shadow ----
  if (draw) {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, height);
    const bottom = height - M;
    const tooth = 8;
    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(left, M + 20);
    ctx.arcTo(left, M, left + 20, M, 20);
    ctx.lineTo(right - 20, M);
    ctx.arcTo(right, M, right, M + 20, 20);
    ctx.lineTo(right, bottom - tooth);
    for (let x = right, up = true; x > left; x -= tooth, up = !up) {
      ctx.lineTo(Math.max(left, x - tooth), up ? bottom : bottom - tooth);
    }
    ctx.lineTo(left, bottom - tooth);
    ctx.closePath();
    ctx.shadowColor = 'rgba(24,28,46,0.14)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.clip();
    ctx.fillStyle = theme.accent; // thin accent bar on top
    ctx.fillRect(left, M, right - left, 6);
    ctx.restore();
  }

  // ---- header: logo, name, address/phone, GSTIN ----
  let y = M + 30;
  const L = 56;
  if (draw) {
    ctx.save();
    roundRect(ctx, cx - L / 2, y, L, L, 18);
    ctx.fillStyle = NAVY;
    ctx.fill();
    if (logo) {
      ctx.clip();
      ctx.drawImage(logo, cx - L / 2, y, L, L);
    }
    ctx.restore();
  }
  if (!logo) text(d.initial, cx, y + 37, `800 26px ${FONT}`, AMBER, 'center');
  y += L + 30;
  ctx.font = `800 22px ${FONT}`;
  for (const l of wrap(ctx, d.restaurant, inner)) {
    text(l, cx, y, `800 22px ${FONT}`, INK, 'center');
    y += 27;
  }
  if (d.contact) {
    ctx.font = `400 12px ${FONT}`;
    for (const l of wrap(ctx, d.contact, inner)) {
      text(l, cx, y, `400 12px ${FONT}`, INK2, 'center');
      y += 17;
    }
  }
  if (d.gstin) {
    text(`GSTIN ${d.gstin}`, cx, y + 1, `700 12px ${FONT}`, INK, 'center');
    y += 18;
  }

  // ---- title row: TAX INVOICE / BILL + kind badge ----
  y += 6;
  rule(y);
  text(d.title, PX, y + 26, `800 12px ${FONT}`, INK);
  pill(d.badge, W - PX, y + 10, theme.accent, theme.badgeFg);
  y += 42;
  rule(y);

  // ---- hero: table number / token, PAID pill ----
  y += 18;
  const heroH = 86;
  box(PX, y, inner, heroH, 18, theme.heroBg);
  text(d.hero.label, PX + 18, y + 28, `700 11px ${FONT}`, theme.heroLabel);
  text(d.hero.value, PX + 18, y + 70, `800 42px ${FONT}`, theme.heroValue);
  pill(d.hero.paid, W - PX - 16, y + 18, GREEN_SOFT, GREEN, 11);
  if (d.hero.side)
    text(d.hero.side, W - PX - 16, y + 66, `700 12px ${FONT}`, theme.heroLabel, 'right');
  y += heroH + 18;

  // ---- info pairs (2 per row) ----
  const colW = (inner - 16) / 2;
  for (let i = 0; i < d.info.length; i += 2) {
    for (let j = 0; j < 2 && i + j < d.info.length; j++) {
      const it = d.info[i + j];
      const x = PX + j * (colW + 16);
      text(it.label, x, y + 12, `400 12px ${FONT}`, MUTED);
      ctx.font = `700 12px ${FONT}`;
      let v = it.value;
      while (v.length > 1 && ctx.measureText(v).width > colW) v = v.slice(0, -1);
      if (v !== it.value) v = `${v.slice(0, -1)}…`;
      text(v, x, y + 28, `700 12px ${FONT}`, INK);
    }
    y += 40;
  }

  // ---- items table ----
  y += 24;
  const amountX = W - PX;
  const rateX = amountX - 70;
  const qtyX = rateX - 64;
  const nameMax = qtyX - PX - 22;
  text(t.receiptItem.toUpperCase(), PX, y, `800 10px ${FONT}`, MUTED);
  text(t.receiptQty.toUpperCase(), qtyX, y, `800 10px ${FONT}`, MUTED, 'center');
  text(t.receiptRate.toUpperCase(), rateX, y, `800 10px ${FONT}`, MUTED, 'right');
  text(t.receiptAmount.toUpperCase(), amountX, y, `800 10px ${FONT}`, MUTED, 'right');
  y += 9;
  rule(y, { color: INK, width: 1.5 });
  y += 4;
  d.groups.forEach((g, gi) => {
    if (g.title) {
      y += 18;
      text(g.title.toUpperCase(), PX, y, `800 10px ${FONT}`, theme.group);
      y += 2;
    }
    g.lines.forEach((l, li) => {
      y += 22;
      ctx.font = `700 13px ${FONT}`;
      const nl = wrap(ctx, l.name, nameMax);
      text(`${l.qty}`, qtyX, y, `400 13px ${FONT}`, INK, 'center');
      text(num2(l.rate), rateX, y, `400 13px ${FONT}`, INK, 'right');
      text(num2(l.amount), amountX, y, `700 13px ${FONT}`, INK, 'right');
      nl.forEach((n, k) => {
        text(n, PX, y, `700 13px ${FONT}`, INK);
        if (k < nl.length - 1) y += 17;
      });
      if (l.extras) {
        ctx.font = `400 11px ${FONT}`;
        for (const el of wrap(ctx, l.extras, nameMax)) {
          y += 15;
          text(el, PX, y, `400 11px ${FONT}`, MUTED);
        }
      }
      y += 12;
      const lastOfAll = gi === d.groups.length - 1 && li === g.lines.length - 1;
      if (!lastOfAll) rule(y, { dashed: true });
    });
  });
  y += 4;
  rule(y);

  // ---- totals ----
  y += 6;
  for (const row of d.totals) {
    y += 22;
    text(row.label, PX, y, `400 13px ${FONT}`, INK2);
    text(row.value, amountX, y, `700 13px ${FONT}`, row.tone === 'green' ? GREEN : INK, 'right');
  }

  // ---- total paid (navy) ----
  y += 18;
  const th = 64;
  box(PX - 8, y, inner + 16, th, 16, NAVY);
  text(t.receiptTotalPaid.toUpperCase(), PX + 8, y + 27, `700 11px ${FONT}`, AMBER);
  text(d.total.sub, PX + 8, y + 45, `400 11px ${FONT}`, '#C9CCDA');
  text(d.total.value, amountX - 8, y + 43, `800 30px ${FONT}`, '#FFFFFF', 'right');
  y += th + 20;
  ctx.font = `400 11px ${FONT}`;
  for (const l of wrap(ctx, d.words, inner)) {
    text(l, PX, y, `400 11px ${FONT}`, INK2);
    y += 15;
  }

  // ---- payments split (only when paid in 2+ ways) ----
  if (d.payments.length) {
    y += 6;
    const n = d.payments.length;
    const pw = (inner - (n - 1) * 8) / n;
    d.payments.forEach((p, i) => {
      const x = PX + i * (pw + 8);
      box(x, y, pw, 46, 12, SOFT);
      text(p.label, x + 12, y + 19, `400 12px ${FONT}`, MUTED);
      text(p.value, x + 12, y + 36, `800 12px ${FONT}`, INK);
    });
    y += 46 + 4;
  }

  // ---- GST summary, or "not registered" note ----
  y += 10;
  if (d.gstSummary) {
    const rows = d.gstSummary.rows.length + 1;
    const h = 30 + rows * 17 + 8;
    box(PX, y, inner, h, 14, SOFT);
    text(t.receiptGstSummary.toUpperCase(), PX + 14, y + 22, `800 10px ${FONT}`, INK);
    text(`HSN/SAC ${SAC}`, W - PX - 14, y + 22, `800 10px ${FONT}`, INK, 'right');
    let yy = y + 22;
    for (const r of d.gstSummary.rows) {
      yy += 17;
      text(r.label, PX + 14, yy, `400 11px ${FONT}`, INK2);
      text(r.value, W - PX - 14, yy, `400 11px ${FONT}`, INK2, 'right');
    }
    yy += 17;
    text(t.receiptTotalGst, PX + 14, yy, `800 11px ${FONT}`, INK);
    text(d.gstSummary.total, W - PX - 14, yy, `800 11px ${FONT}`, INK, 'right');
    y += h;
  } else if (d.title === t.receiptBillTitle) {
    ctx.font = `400 11px ${FONT}`;
    const nl = wrap(ctx, t.receiptNotRegistered, inner - 28);
    const h = 22 + nl.length * 16;
    box(PX, y, inner, h, 14, SOFT);
    nl.forEach((l, i) => text(l, PX + 14, y + 26 + i * 16, `400 11px ${FONT}`, INK2));
    y += h;
  }

  // ---- footer ----
  y += 36;
  text(d.thanks, cx, y, `800 15px ${FONT}`, INK, 'center');
  y += 26;
  text(d.foot, cx, y, `400 10px ${FONT}`, '#8A8FA6', 'center');
  return y + 26 + 8 + M; // space + torn edge + outer margin
}

/** Draws the receipt PNG (also used to preview it in tests). */
export async function renderReceipt(
  d: ReceiptData,
  r: ReceiptRestaurant,
  logo: HTMLImageElement | null,
): Promise<Blob> {
  const scale = 3;
  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) throw new Error('RECEIPT_FAILED');
  const h = Math.ceil(paint(measure, d, r, logo, false, 0));
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('RECEIPT_FAILED');
  ctx.scale(scale, scale);
  paint(ctx, d, r, logo, true, h);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('RECEIPT_FAILED'))), 'image/png'),
  );
}

async function save(d: ReceiptData, restaurant: ReceiptRestaurant): Promise<void> {
  try {
    await document.fonts?.ready;
  } catch {
    /* fonts optional */
  }
  const logo = await loadLogo(restaurant.logo_url);
  let blob: Blob;
  try {
    blob = await renderReceipt(d, restaurant, logo);
  } catch {
    blob = await renderReceipt(d, restaurant, null); // logo without CORS taints the canvas: draw the initial instead
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = d.fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Table bill: builds the PNG and starts the download. */
export function downloadReceipt(bill: Bill, restaurant: ReceiptRestaurant): Promise<void> {
  return save(receiptData(bill, restaurant), restaurant);
}

/** Parcel: builds the PNG and starts the download. */
export function downloadParcelReceipt(p: Parcel, restaurant: ReceiptRestaurant): Promise<void> {
  return save(parcelReceiptData(p, restaurant), restaurant);
}
