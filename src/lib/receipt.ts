/**
 * Customer receipt as a PNG image (works on every phone: save, share, print).
 * Drawn on a <canvas> from the bill the DATABASE returned — the phone never
 * calculates money, it only prints what the server already decided.
 */
import type { Bill } from './customer';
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

export interface ReceiptData {
  restaurant: string;
  initial: string;
  meta: string; // "Table 4 · Bill #12"
  when: string; // "10 Dec 2026, 9:41 pm" (India time)
  lines: ReceiptLine[];
  totals: { label: string; value: string; strong?: boolean }[];
  fileName: string;
}

const inr = (n: number) =>
  `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;

/** Pure: what goes on the receipt (only billed items: accepted rounds, active lines). */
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
  const when = at
    ? new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(at))
    : '';
  return {
    restaurant: r.name,
    initial: r.name.trim().slice(0, 1).toUpperCase() || '#',
    meta: `${t.table} ${bill.table_number} · ${t.billNo} #${bill.bill_no}`,
    when,
    lines,
    totals,
    fileName: `receipt-${r.slug || 'bill'}-${bill.bill_no}.png`,
  };
}

// ---------------- drawing ----------------
const W = 380; // CSS px; drawn at 3x for a sharp image
const PAD = 24;
const INK = '#181C2E';
const MUTED = '#646982';
const LINE = '#E6E9F0';
const NAVY = '#121223';
const GREEN = '#1E7A44';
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
    ctx.moveTo(PAD, y);
    ctx.lineTo(W - PAD, y);
    ctx.stroke();
    ctx.setLineDash([]);
  };

  // header band
  const headerH = 150;
  if (draw) {
    ctx.fillStyle = NAVY;
    ctx.fillRect(0, 0, W, headerH);
  }
  // logo circle
  const cx = W / 2;
  const cy = 46;
  const rad = 26;
  if (draw) {
    ctx.save();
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

  ctx.font = `800 20px ${FONT}`;
  let y = 98;
  for (const l of wrap(ctx, d.restaurant, W - PAD * 2)) {
    text(l, cx, y, `800 20px ${FONT}`, '#FFFFFF', 'center');
    y += 24;
  }
  text(d.meta.toUpperCase(), cx, y + 2, `700 11px ${FONT}`, '#FFD27C', 'center');
  const top = Math.max(headerH, y + 20);
  if (draw && top > headerH) {
    ctx.fillStyle = NAVY;
    ctx.fillRect(0, headerH, W, top - headerH);
  }

  // PAID pill + date
  y = top + 30;
  ctx.font = `800 13px ${FONT}`;
  const pill = `✓ ${t.receiptPaid}`;
  const pw = ctx.measureText(pill).width + 24;
  if (draw) {
    ctx.fillStyle = '#E3F4EA';
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') ctx.roundRect(cx - pw / 2, y - 18, pw, 26, 13);
    else ctx.rect(cx - pw / 2, y - 18, pw, 26); // older iPhones (iOS 15)
    ctx.fill();
  }
  text(pill, cx, y, `800 13px ${FONT}`, GREEN, 'center');
  y += 26;
  if (d.when) {
    text(d.when, cx, y, `400 12px ${FONT}`, MUTED, 'center');
    y += 14;
  }
  y += 12;
  rule(y);
  y += 26;

  // items
  const amountX = W - PAD;
  const nameMax = W - PAD * 2 - 90;
  for (const l of d.lines) {
    ctx.font = `700 14px ${FONT}`;
    const nameLines = wrap(ctx, `${l.qty} × ${l.name}`, nameMax);
    text(inr(l.amount), amountX, y, `700 14px ${FONT}`, INK, 'right');
    for (const nl of nameLines) {
      text(nl, PAD, y, `700 14px ${FONT}`, INK);
      y += 19;
    }
    if (l.extras) {
      ctx.font = `400 12px ${FONT}`;
      for (const el of wrap(ctx, l.extras, nameMax)) {
        text(el, PAD + 14, y - 2, `400 12px ${FONT}`, MUTED);
        y += 16;
      }
    }
    y += 6;
  }
  y += 2;
  rule(y, true);
  y += 26;

  // totals
  for (const row of d.totals) {
    if (row.strong) {
      rule(y - 14, true);
      y += 10;
      text(row.label, PAD, y, `800 18px ${FONT}`, INK);
      text(row.value, amountX, y, `800 18px ${FONT}`, INK, 'right');
      y += 26;
    } else {
      text(row.label, PAD, y, `400 14px ${FONT}`, MUTED);
      text(row.value, amountX, y, `400 14px ${FONT}`, INK, 'right');
      y += 22;
    }
  }

  // footer
  y += 12;
  rule(y);
  y += 28;
  text(t.receiptThanks, cx, y, `700 14px ${FONT}`, INK, 'center');
  y += 18;
  text(t.receiptNote, cx, y, `400 11px ${FONT}`, MUTED, 'center');
  return y + 24;
}

async function render(
  d: ReceiptData,
  r: ReceiptRestaurant,
  logo: HTMLImageElement | null,
): Promise<Blob> {
  const scale = 3;
  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) throw new Error('RECEIPT_FAILED');
  const h = Math.ceil(paint(measure, d, r, logo, false));
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('RECEIPT_FAILED');
  ctx.scale(scale, scale);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, W, h);
  paint(ctx, d, r, logo, true);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('RECEIPT_FAILED'))), 'image/png'),
  );
}

/** Builds the PNG and starts the download. */
export async function downloadReceipt(bill: Bill, restaurant: ReceiptRestaurant): Promise<void> {
  const d = receiptData(bill, restaurant);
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
