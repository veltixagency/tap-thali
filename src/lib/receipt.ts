/**
 * Customer receipt as a PNG image (works on every phone: save, share, print).
 * Drawn on a <canvas> from what the DATABASE returned — the phone never
 * calculates prices or tax, it only prints what the server already decided.
 * One design for both kinds: DINE-IN (table bill) and PARCEL (takeaway token).
 */
import type { Bill } from './customer';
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
  amount: number;
}

export type ReceiptKind = 'table' | 'parcel';

export interface ReceiptData {
  kind: ReceiptKind;
  restaurant: string;
  initial: string;
  /** "DINE-IN" or "PARCEL · TAKEAWAY" */
  badge: string;
  meta: string; // "Table 4 · Bill #12" or "Token 7"
  when: string; // "10 Dec 2026, 9:41 pm" (India time)
  /** Small label/value boxes under the header (date, time, table/token, bill/guest). */
  info: { label: string; value: string }[];
  /** Parcel: the token number printed big. */
  token: number | null;
  lines: ReceiptLine[];
  totals: { label: string; value: string; strong?: boolean }[];
  fileName: string;
}

const inr = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

const IST = 'Asia/Kolkata';
function fmt(at: string | null | undefined, opts: Intl.DateTimeFormatOptions): string {
  return at
    ? new Intl.DateTimeFormat('en-IN', { timeZone: IST, ...opts }).format(new Date(at))
    : '';
}
const whenText = (at: string | null | undefined) =>
  fmt(at, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const dateText = (at: string | null | undefined) =>
  fmt(at, { day: 'numeric', month: 'short', year: 'numeric' });
const timeText = (at: string | null | undefined) => fmt(at, { hour: 'numeric', minute: '2-digit' });

const initialOf = (name: string) => name.trim().slice(0, 1).toUpperCase() || '#';
const safeSlug = (s: string, fallback: string) => s || fallback;

/** Pure: table bill receipt (only billed items: accepted rounds, active lines). */
export function receiptData(bill: Bill, r: ReceiptRestaurant): ReceiptData {
  const lines: ReceiptLine[] = bill.rounds
    .filter((round) => round.status === 'accepted')
    .flatMap((round) => round.items.filter((i) => i.status === 'active'))
    .map((i) => ({
      qty: i.qty,
      name: i.name,
      extras: i.modifiers.map((m) => m.name).join(', '),
      amount: i.line_total,
    }));
  const totals: ReceiptData['totals'] = [{ label: t.subtotal, value: inr(bill.subtotal) }];
  if (bill.discount_total > 0)
    totals.push({ label: t.discount, value: `− ${inr(bill.discount_total)}` });
  if (bill.tax_total > 0)
    totals.push({
      label: `${t.tax}${r.tax_percent ? ` (${r.tax_percent}%)` : ''}`,
      value: inr(bill.tax_total),
    });
  if (bill.round_off !== 0)
    totals.push({
      label: t.roundOff,
      value: `${bill.round_off > 0 ? '+' : '−'} ${inr(Math.abs(bill.round_off))}`,
    });
  totals.push({ label: t.grandTotal, value: inr(bill.grand_total), strong: true });

  const at = bill.paid_at ?? bill.closed_at;
  return {
    kind: 'table',
    restaurant: r.name,
    initial: initialOf(r.name),
    badge: t.receiptDineIn,
    meta: `${t.table} ${bill.table_number} · ${t.billNo} #${bill.bill_no}`,
    when: whenText(at),
    info: [
      { label: t.receiptDate, value: dateText(at) || '—' },
      { label: t.receiptTime, value: timeText(at) || '—' },
      { label: t.table, value: String(bill.table_number) },
      { label: t.receiptBill, value: `#${bill.bill_no}` },
    ],
    token: null,
    lines,
    totals,
    fileName: `receipt-${safeSlug(r.slug, 'bill')}-${bill.bill_no}.png`,
  };
}

/**
 * Pure: parcel receipt. Only PAID rounds are printed. Subtotal and tax are the
 * server's per-order numbers added up; "Total paid" is the server's paid_total.
 */
export function parcelReceiptData(p: Parcel, r: ReceiptRestaurant): ReceiptData {
  const paid = p.rounds.filter((round) => round.status === 'paid');
  const lines: ReceiptLine[] = paid.flatMap((round) =>
    round.items.map((i) => ({
      qty: i.qty,
      name: i.name,
      extras: i.modifiers.map((m) => m.name).join(', '),
      amount: i.line_total,
    })),
  );
  const cents = (n: number) => Math.round(n * 100);
  const sub = paid.reduce((s, x) => s + cents(x.subtotal), 0) / 100;
  const tax = paid.reduce((s, x) => s + cents(x.tax_total), 0) / 100;
  const roundOff = (cents(p.paid_total) - cents(sub) - cents(tax)) / 100;

  const totals: ReceiptData['totals'] = [{ label: t.subtotal, value: inr(sub) }];
  if (tax > 0)
    totals.push({
      label: `${t.tax}${r.tax_percent ? ` (${r.tax_percent}%)` : ''}`,
      value: inr(tax),
    });
  if (roundOff !== 0)
    totals.push({
      label: t.roundOff,
      value: `${roundOff > 0 ? '+' : '−'} ${inr(Math.abs(roundOff))}`,
    });
  totals.push({ label: t.grandTotal, value: inr(p.paid_total), strong: true });

  const lastPaid =
    paid
      .map((x) => x.paid_at)
      .filter(Boolean)
      .sort()
      .pop() ?? null;
  const at = p.handed_at ?? lastPaid ?? p.created_at;
  const info: ReceiptData['info'] = [
    { label: t.receiptDate, value: dateText(at) || '—' },
    { label: t.receiptTime, value: timeText(at) || '—' },
    { label: t.receiptToken, value: `#${p.token_no}` },
  ];
  if (p.customer_name) info.push({ label: t.receiptGuest, value: p.customer_name });
  return {
    kind: 'parcel',
    restaurant: r.name,
    initial: initialOf(r.name),
    badge: t.receiptParcel,
    meta: `${t.receiptToken} ${p.token_no}`,
    when: whenText(at),
    info,
    token: p.token_no,
    lines,
    totals,
    fileName: `receipt-${safeSlug(r.slug, 'parcel')}-token-${p.token_no}.png`,
  };
}

// ---------------- drawing ----------------
const W = 400; // CSS px; drawn at 3x for a sharp image
const M = 16; // outer margin (grey around the paper)
const PX = M + 22; // text inset inside the paper
const INK = '#181C2E';
const MUTED = '#646982';
const LINE = '#E6E9F0';
const NAVY = '#121223';
const GREEN = '#1E7A44';
const GREEN_SOFT = '#E3F4EA';
const BG = '#F1F2F6';
const AMBER = '#FFB21E';
const PURPLE = '#6D4AFF';
const FONT = `"Sen", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;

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
  r: ReceiptRestaurant,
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
  const rule = (y: number, dashed = false) => {
    if (!draw) return;
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 1;
    ctx.setLineDash(dashed ? [5, 4] : []);
    ctx.beginPath();
    ctx.moveTo(PX, y);
    ctx.lineTo(W - PX, y);
    ctx.stroke();
    ctx.setLineDash([]);
  };
  const accent = d.kind === 'parcel' ? PURPLE : AMBER;
  const cx = W / 2;
  const left = M;
  const right = W - M;

  // paper (white card with a torn bottom edge) on a light grey page
  if (draw) {
    ctx.fillStyle = BG;
    ctx.fillRect(0, 0, W, height);
    const bottom = height - M;
    const tooth = 10;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(left, M + 18);
    ctx.arcTo(left, M, left + 18, M, 18);
    ctx.lineTo(right - 18, M);
    ctx.arcTo(right, M, right, M + 18, 18);
    ctx.lineTo(right, bottom - tooth);
    for (let x = right, up = true; x > left; x -= tooth, up = !up) {
      ctx.lineTo(Math.max(left, x - tooth), up ? bottom : bottom - tooth);
    }
    ctx.lineTo(left, bottom - tooth);
    ctx.closePath();
    ctx.shadowColor = 'rgba(18,18,35,0.10)';
    ctx.shadowBlur = 18;
    ctx.shadowOffsetY = 6;
    ctx.fill();
    ctx.shadowColor = 'transparent';
  }

  // ---- header band (navy) ----
  let y = M;
  const headerTop = M;
  // measure header height first
  ctx.font = `800 21px ${FONT}`;
  const nameLines = wrap(ctx, d.restaurant, right - left - 48);
  const headerH = 130 + nameLines.length * 26;
  if (draw) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(left, headerTop + 18);
    ctx.arcTo(left, headerTop, left + 18, headerTop, 18);
    ctx.lineTo(right - 18, headerTop);
    ctx.arcTo(right, headerTop, right, headerTop + 18, 18);
    ctx.lineTo(right, headerTop + headerH);
    ctx.lineTo(left, headerTop + headerH);
    ctx.closePath();
    ctx.fillStyle = NAVY;
    ctx.fill();
    ctx.clip();
    // soft decorative circles
    ctx.fillStyle = 'rgba(255,255,255,0.05)';
    ctx.beginPath();
    ctx.arc(right - 20, headerTop + 10, 70, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(left + 10, headerTop + headerH, 50, 0, Math.PI * 2);
    ctx.fill();
    // accent stripe
    ctx.fillStyle = accent;
    ctx.fillRect(left, headerTop + headerH - 5, right - left, 5);
    ctx.restore();
  }

  // logo circle
  const cy = headerTop + 46;
  const rad = 26;
  if (draw) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, rad + 3, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx, cy, rad, 0, Math.PI * 2);
    ctx.closePath();
    ctx.fillStyle = logo ? '#FFFFFF' : r.brand_color || '#FF7622';
    ctx.fill();
    if (logo) {
      ctx.clip();
      ctx.drawImage(logo, cx - rad, cy - rad, rad * 2, rad * 2);
    }
    ctx.restore();
  }
  if (!logo) text(d.initial, cx, cy + 8, `800 22px ${FONT}`, '#FFFFFF', 'center');

  y = headerTop + 100;
  for (const l of nameLines) {
    text(l, cx, y, `800 21px ${FONT}`, '#FFFFFF', 'center');
    y += 26;
  }
  // kind badge
  ctx.font = `800 11px ${FONT}`;
  const bw = ctx.measureText(d.badge).width + 22;
  if (draw) {
    ctx.fillStyle = accent;
    roundRect(ctx, cx - bw / 2, y - 6, bw, 22, 11);
    ctx.fill();
  }
  text(d.badge, cx, y + 9, `800 11px ${FONT}`, d.kind === 'parcel' ? '#FFFFFF' : NAVY, 'center');
  y = headerTop + headerH;

  // ---- parcel: big token ----
  if (d.token !== null) {
    y += 22;
    const boxH = 86;
    if (draw) {
      ctx.fillStyle = '#F3F0FF';
      roundRect(ctx, PX, y, W - PX * 2, boxH, 16);
      ctx.fill();
      ctx.strokeStyle = '#CFC4FF';
      ctx.setLineDash([6, 5]);
      ctx.lineWidth = 1.5;
      roundRect(ctx, PX, y, W - PX * 2, boxH, 16);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    text(t.receiptToken.toUpperCase(), cx, y + 24, `800 11px ${FONT}`, '#4B3FB0', 'center');
    text(String(d.token), cx, y + 70, `800 44px ${FONT}`, PURPLE, 'center');
    y += boxH;
  }

  // ---- PAID pill ----
  y += 34;
  ctx.font = `800 13px ${FONT}`;
  const pill = `✓  ${t.receiptPaid}`;
  const pw = ctx.measureText(pill).width + 28;
  if (draw) {
    ctx.fillStyle = GREEN_SOFT;
    roundRect(ctx, cx - pw / 2, y - 18, pw, 28, 14);
    ctx.fill();
  }
  text(pill, cx, y + 1, `800 13px ${FONT}`, GREEN, 'center');
  y += 28;

  // ---- info boxes (2 per row) ----
  const gap = 10;
  const boxW = (W - PX * 2 - gap) / 2;
  const boxH = 50;
  for (let i = 0; i < d.info.length; i += 2) {
    for (let j = 0; j < 2 && i + j < d.info.length; j++) {
      const it = d.info[i + j];
      const bx = PX + j * (boxW + gap);
      if (draw) {
        ctx.fillStyle = '#F7F8FB';
        roundRect(ctx, bx, y, boxW, boxH, 12);
        ctx.fill();
      }
      text(it.label.toUpperCase(), bx + 12, y + 19, `700 10px ${FONT}`, MUTED);
      ctx.font = `800 14px ${FONT}`;
      let v = it.value;
      while (v.length > 1 && ctx.measureText(v).width > boxW - 24) v = v.slice(0, -1);
      if (v !== it.value) v = `${v.slice(0, -1)}…`;
      text(v, bx + 12, y + 38, `800 14px ${FONT}`, INK);
    }
    y += boxH + gap;
  }
  y += 14;

  // ---- items table ----
  const amountX = W - PX;
  const qtyX = W - PX - 92;
  const nameMax = qtyX - PX - 28;
  text(t.receiptItem.toUpperCase(), PX, y, `700 10px ${FONT}`, MUTED);
  text(t.receiptQty.toUpperCase(), qtyX, y, `700 10px ${FONT}`, MUTED, 'center');
  text(t.receiptAmount.toUpperCase(), amountX, y, `700 10px ${FONT}`, MUTED, 'right');
  y += 10;
  rule(y);
  y += 22;
  for (const l of d.lines) {
    ctx.font = `700 14px ${FONT}`;
    const nl = wrap(ctx, l.name, nameMax);
    text(`${l.qty}`, qtyX, y, `700 14px ${FONT}`, INK, 'center');
    text(inr(l.amount), amountX, y, `700 14px ${FONT}`, INK, 'right');
    for (const n of nl) {
      text(n, PX, y, `700 14px ${FONT}`, INK);
      y += 19;
    }
    if (l.extras) {
      ctx.font = `400 12px ${FONT}`;
      for (const el of wrap(ctx, `+ ${l.extras}`, nameMax)) {
        text(el, PX + 2, y - 2, `400 12px ${FONT}`, MUTED);
        y += 16;
      }
    }
    y += 8;
  }
  rule(y - 4, true);
  y += 22;

  // ---- totals ----
  for (const row of d.totals) {
    if (row.strong) {
      y += 4;
      const th = 52;
      if (draw) {
        ctx.fillStyle = NAVY;
        roundRect(ctx, PX - 8, y - 4, W - (PX - 8) * 2, th, 14);
        ctx.fill();
      }
      text(t.receiptTotalPaid, PX + 8, y + 28, `800 16px ${FONT}`, '#FFFFFF');
      text(
        row.value,
        amountX - 8,
        y + 29,
        `800 22px ${FONT}`,
        accent === AMBER ? AMBER : '#C9BCFF',
        'right',
      );
      y += th + 4;
    } else {
      text(row.label, PX, y, `400 14px ${FONT}`, MUTED);
      text(row.value, amountX, y, `600 14px ${FONT}`, INK, 'right');
      y += 23;
    }
  }

  // ---- footer ----
  y += 28;
  text(t.receiptThanks, cx, y, `800 15px ${FONT}`, INK, 'center');
  y += 19;
  if (d.when) {
    text(d.when, cx, y, `400 12px ${FONT}`, MUTED, 'center');
    y += 16;
  }
  text(t.receiptNote, cx, y, `400 11px ${FONT}`, MUTED, 'center');
  return y + 26 + 10 + M; // space + torn edge + outer margin
}

async function render(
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
    blob = await render(d, restaurant, logo);
  } catch {
    blob = await render(d, restaurant, null); // logo without CORS taints the canvas: draw the initial instead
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
