import QRCode from 'qrcode';
import type { CardStyle, CardTone } from '../../lib/repeat';

/**
 * Table cards of Repeat guests (A6, 397 x 561 at scale 1). Drawn on a canvas, so the preview,
 * the PNG and the printed sheet are the same picture.
 *
 * The QR has error correction H (it survives ~30% damage), so the logo in the middle and the
 * rounded dots stay readable for every phone camera.
 */
export const REPEAT_CARD_W = 397;
export const REPEAT_CARD_H = 561;
export const CARD_STYLES: CardStyle[] = ['offer', 'stamp', 'thali'];
export const CARD_TONES: CardTone[] = ['tomato', 'wine', 'emerald'];

/** ground, rings on it, number, corner squares of the QR */
export const TONES: Record<CardTone, [string, string, string, string]> = {
  tomato: ['#d8391a', '#c93213', '#ffffff', '#b92c0f'],
  wine: ['#5b1024', '#6b1730', '#ffb84a', '#7d1733'],
  emerald: ['#0c4a38', '#125a45', '#ffc64d', '#0c5a42'],
};

export interface RepeatCardInput {
  style: CardStyle;
  tone: CardTone;
  url: string;
  cafe: string;
  logoUrl: string | null;
  table: number;
  /** null = the next visit offer is off */
  offer: { pct: number; minBill: number; max: number } | null;
  /** null = no stamp card (off, or no free items yet) */
  visits: number | null;
}

type Ctx = CanvasRenderingContext2D;
const INK = '#1a0d10';
const GIFT =
  'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-5 0-5-4-2.5-4S12 7 12 7c0 0 0-4 2.5-4S17 7 12 7';
const CUP =
  'M5 9h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v2.5M12 3v2.5';

const font = (size: number, weight = 800) => `${weight} ${size}px Sen, system-ui, sans-serif`;

interface TextLook {
  size: number;
  color: string;
  weight?: number;
  align?: CanvasTextAlign;
  /** Shrinks until it fits (never under 60%), then cuts with "…". */
  max?: number;
  spacing?: number;
}

function text(c: Ctx, value: string, x: number, y: number, o: TextLook): number {
  let size = o.size;
  let s = value;
  c.textAlign = o.align ?? 'left';
  c.textBaseline = 'alphabetic';
  c.fillStyle = o.color;
  c.letterSpacing = `${(o.spacing ?? 0) * size}px`;
  c.font = font(size, o.weight);
  if (o.max) {
    while (size > Math.max(10, o.size * 0.6) && c.measureText(s).width > o.max) {
      size -= 0.5;
      c.font = font(size, o.weight);
    }
    while (s.length > 1 && c.measureText(s).width > o.max) s = `${s.slice(0, -2).trimEnd()}…`;
  }
  c.fillText(s, x, y);
  const w = c.measureText(s).width;
  c.letterSpacing = '0px';
  return w;
}

/** Text over several lines. Returns the y of the last line. */
function lines(
  c: Ctx,
  value: string,
  x: number,
  y: number,
  o: TextLook & { max: number; lead?: number },
): number {
  c.letterSpacing = '0px';
  c.font = font(o.size, o.weight);
  const out: string[] = [];
  for (const word of value.split(' ')) {
    const last = out[out.length - 1];
    if (last !== undefined && c.measureText(`${last} ${word}`).width <= o.max)
      out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  const step = o.size * (o.lead ?? 1.25);
  out.forEach((l, i) => text(c, l, x, y + i * step, o));
  return y + (out.length - 1) * step;
}

function icon(c: Ctx, d: string, cx: number, cy: number, size: number, color: string, width = 2) {
  c.save();
  c.translate(cx - size / 2, cy - size / 2);
  c.scale(size / 24, size / 24);
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  c.stroke(new Path2D(d));
  c.restore();
}

function circle(
  c: Ctx,
  x: number,
  y: number,
  radius: number,
  fill?: string,
  stroke?: string,
  w = 1,
) {
  c.beginPath();
  c.arc(x, y, radius, 0, Math.PI * 2);
  if (fill) {
    c.fillStyle = fill;
    c.fill();
  }
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = w;
    c.stroke();
  }
}

/** Round logo, or the first letter of the name when there is no picture. */
function badge(
  c: Ctx,
  i: RepeatCardInput,
  logo: HTMLImageElement | null,
  cx: number,
  cy: number,
  size: number,
  color: string,
  ring?: string,
) {
  const rad = size / 2;
  circle(c, cx, cy, rad, '#ffffff');
  if (logo) {
    const inner = rad - (ring ? 4 : 2);
    c.save();
    c.beginPath();
    c.arc(cx, cy, inner, 0, Math.PI * 2);
    c.clip();
    const k = Math.max((inner * 2) / logo.width, (inner * 2) / logo.height);
    const w = logo.width * k;
    const h = logo.height * k;
    c.drawImage(logo, cx - w / 2, cy - h / 2, w, h);
    c.restore();
  } else
    text(c, i.cafe.trim().charAt(0).toUpperCase(), cx, cy + size * 0.18, {
      size: size * 0.5,
      color,
      align: 'center',
    });
  if (ring) circle(c, cx, cy, rad - 1.5, undefined, ring, 3);
}

function qr(
  c: Ctx,
  i: RepeatCardInput,
  logo: HTMLImageElement | null,
  x: number,
  y: number,
  size: number,
  eye: string,
) {
  const m = QRCode.create(i.url, { errorCorrectionLevel: 'H' }).modules;
  const n = m.size;
  const u = size / n;
  const badgeSize = size * 0.27;
  const clear = badgeSize / 2 / u + 0.45;
  const finder = (row: number, col: number) =>
    (row < 7 && col < 7) || (row < 7 && col >= n - 7) || (row >= n - 7 && col < 7);
  const on = (row: number, col: number) =>
    row < n &&
    !!m.get(row, col) &&
    !finder(row, col) &&
    Math.hypot(row + 0.5 - n / 2, col + 0.5 - n / 2) >= clear;
  c.save();
  c.translate(x, y);
  c.scale(u, u);
  c.strokeStyle = INK;
  c.lineWidth = 0.86;
  c.lineCap = 'round';
  c.beginPath();
  for (let col = 0; col < n; col++) {
    for (let row = 0; row < n; row++) {
      if (!on(row, col)) continue;
      const from = row;
      while (on(row + 1, col)) row++;
      c.moveTo(col + 0.5, from + 0.5);
      c.lineTo(col + 0.5, Math.max(row, from + 0.001) + 0.5);
    }
  }
  c.stroke();
  for (const [ex, ey] of [
    [0, 0],
    [n - 7, 0],
    [0, n - 7],
  ]) {
    c.strokeStyle = eye;
    c.lineWidth = 1;
    c.beginPath();
    c.roundRect(ex + 0.5, ey + 0.5, 6, 6, 1.9);
    c.stroke();
    c.fillStyle = eye;
    c.beginPath();
    c.roundRect(ex + 2, ey + 2, 3, 3, 1);
    c.fill();
  }
  c.restore();
  badge(c, i, logo, x + size / 2, y + size / 2, badgeSize, eye, eye);
}

const visitsLine = (v: number) => `${v} visits, then one free item`;
const terms = (o: NonNullable<RepeatCardInput['offer']>) =>
  `On bills above ₹${o.minBill.toLocaleString('en-IN')}. Up to ₹${o.max.toLocaleString('en-IN')} off.`;

function drawOffer(c: Ctx, i: RepeatCardInput, logo: HTMLImageElement | null) {
  const [ground, ring, num, eye] = TONES[i.tone];
  const white = '#ffffff';
  const top = 318;
  c.save();
  c.beginPath();
  c.rect(0, 0, REPEAT_CARD_W, top);
  c.clip();
  c.fillStyle = ground;
  c.fillRect(0, 0, REPEAT_CARD_W, top);
  for (const rad of [70, 122, 174, 226, 278, 330]) circle(c, 318, 232, rad, undefined, ring, 22);
  c.restore();

  badge(c, i, logo, 51, 47, 46, eye);
  const tableText = `Table ${i.table}`;
  c.font = font(16, 700);
  const pill = c.measureText(tableText).width + 28;
  text(c, i.cafe, 85, 54, { size: 20, color: white, max: 369 - pill - 12 - 85 });
  c.strokeStyle = white;
  c.lineWidth = 1.5;
  c.beginPath();
  c.roundRect(369 - pill, 32, pill, 30, 15);
  c.stroke();
  text(c, tableText, 369 - pill / 2, 53, { size: 16, weight: 700, color: white, align: 'center' });

  let under = 'scan and join us';
  if (i.offer) {
    const w = text(c, String(i.offer.pct), 20, 243, { size: 196, color: num, spacing: -0.07 });
    text(c, '%', 32 + w, 163, { size: 88, color: white });
    text(c, 'off', 34 + w, 243, { size: 50, color: white, spacing: -0.02 });
    under = 'your next visit';
  } else if (i.visits) {
    const w = text(c, '1', 20, 243, { size: 196, color: num, spacing: -0.07 });
    text(c, 'free', 32 + w, 170, { size: 66, color: white, spacing: -0.02 });
    text(c, 'item', 32 + w, 243, { size: 66, color: white, spacing: -0.02 });
    under = `after ${i.visits} visits`;
  } else text(c, 'Hello', 24, 220, { size: 110, color: num, spacing: -0.04 });
  text(c, under, 28, 290, { size: 31, color: white, spacing: -0.01 });

  // ticket edge
  circle(c, 0, top, 13, white);
  circle(c, REPEAT_CARD_W, top, 13, white);
  c.save();
  c.strokeStyle = white;
  c.lineWidth = 3;
  c.lineCap = 'round';
  c.setLineDash([0.01, 6]);
  c.beginPath();
  c.moveTo(24, top);
  c.lineTo(REPEAT_CARD_W - 24, top);
  c.stroke();
  c.restore();

  qr(c, i, logo, 28, 351, 178, eye);
  const x = 230;
  const width = REPEAT_CARD_W - x - 18;
  const both = i.offer !== null && i.visits !== null;
  let y = lines(c, 'Scan before the bill', x, both ? 372 : 404, {
    size: 25,
    color: INK,
    max: width,
    lead: 1.1,
  });
  if (both && i.visits) {
    y += 34;
    const gift = 25;
    const gap = i.visits > 8 ? 3 : 5;
    const dot = Math.min(13, (width - gift - gap * i.visits) / i.visits);
    for (let k = 0; k < i.visits; k++)
      circle(c, x + dot / 2 + k * (dot + gap), y, dot / 2 - 1, undefined, INK, dot > 9 ? 2 : 1.5);
    icon(c, GIFT, x + i.visits * (dot + gap) + gift / 2, y - 1, gift, eye, 2.2);
    y = lines(c, visitsLine(i.visits), x, y + 31, {
      size: 16,
      weight: 600,
      color: INK,
      max: width,
    });
  }
  if (i.offer)
    lines(c, terms(i.offer), x, y + 25, { size: 12, weight: 600, color: INK, max: width });
}

function drawStamp(c: Ctx, i: RepeatCardInput, logo: HTMLImageElement | null) {
  c.fillStyle = '#ffb21e';
  c.fillRect(0, 0, REPEAT_CARD_W, 160);
  const w = text(c, `Table ${i.table}`, 369, 43, { size: 17, color: INK, align: 'right' });
  text(c, i.cafe, 28, 43, { size: 17, color: INK, max: 341 - w - 14 });
  const head = i.offer
    ? `Scan now, ${i.offer.pct}% off next visit`
    : 'Scan now, collect your stamps';
  lines(c, head, 28, 91, { size: 39, color: INK, max: 341, lead: 1.06 });
  const n = i.visits ?? 0;
  const size = n ? 206 : 260;
  qr(c, i, logo, (REPEAT_CARD_W - size) / 2, 182, size, '#8a5300');
  let y = n ? 430 : 500;
  if (n) {
    const gift = 52;
    const cup = Math.min(44, (341 - gift - 6 * n) / n);
    for (let k = 0; k < n; k++) {
      const cx = 28 + cup / 2 + (k * (341 - gift)) / n;
      c.save();
      c.setLineDash([4, 3]);
      circle(c, cx, y, cup / 2 - 1, undefined, '#6b6d78', 2);
      c.restore();
      if (cup > 24) icon(c, CUP, cx, y, cup / 2, '#4a4b57');
    }
    circle(c, 369 - gift / 2, y, gift / 2, '#ffb21e');
    icon(c, GIFT, 369 - gift / 2, y, 28, INK);
    y = 484;
    text(c, visitsLine(n), 28, y, { size: 19, color: INK, max: 341 });
    y += 24;
  }
  text(c, 'Scan before you ask for the bill.', 28, y, { size: 16, weight: 500, color: INK });
  if (i.offer) text(c, terms(i.offer), 28, y + 21, { size: 12, weight: 600, color: INK, max: 341 });
}

function drawThali(c: Ctx, i: RepeatCardInput, logo: HTMLImageElement | null) {
  const mid = REPEAT_CARD_W / 2;
  const look = { color: INK, align: 'center' as const, max: 345 };
  c.fillStyle = '#bfe0d2';
  c.fillRect(0, 0, REPEAT_CARD_W, REPEAT_CARD_H);
  text(c, `${i.cafe}, table ${i.table}`, mid, 38, { ...look, size: 17 });
  text(c, 'Scan the thali', mid, 78, { ...look, size: 36, spacing: -0.02 });
  const cy = 266;
  circle(c, mid, cy, 168, '#ffffff', INK, 3);
  circle(c, mid, cy, 158, undefined, INK, 1.5);
  const bowls: [number, number, string][] = [
    [0, -132, '#ffb21e'],
    [132, 0, '#1e7a44'],
    [0, 132, '#d6452b'],
    [-132, 0, '#ffe3a3'],
  ];
  for (const [dx, dy, fill] of bowls) {
    circle(c, mid + dx, cy + dy, 22, '#ffffff', INK, 2.5);
    circle(c, mid + dx, cy + dy, 16, fill);
  }
  circle(c, mid - 136, cy - 3, 2.3, '#8a5300');
  circle(c, mid - 128, cy + 4, 2.3, '#8a5300');
  qr(c, i, logo, mid - 77, cy - 77, 154, '#1e7a44');
  const head = i.offer
    ? `${i.offer.pct}% off your next visit`
    : i.visits
      ? visitsLine(i.visits)
      : 'Scan and join us';
  text(c, head, mid, 473, { ...look, size: 24 });
  const small = { ...look, size: 16, weight: 600 };
  let y = 498;
  if (i.offer && i.visits) {
    text(c, `${visitsLine(i.visits)}.`, mid, y, small);
    y += 21;
  }
  text(c, 'Scan before the bill.', mid, y, small);
  if (i.offer) text(c, terms(i.offer), mid, y + 22, { ...look, size: 12, weight: 600 });
}

function loadLogo(url: string | null): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((done) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // needed to save the card as a PNG
    img.onload = () => done(img);
    img.onerror = () => done(null); // the card still works, with the first letter
    // its own address: a copy the browser kept without the cross-origin header would be refused
    img.src = /^(data|blob):/.test(url) ? url : `${url}${url.includes('?') ? '&' : '?'}card=1`;
  });
}

export async function repeatCardUrl(i: RepeatCardInput, scale = 2): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(REPEAT_CARD_W * scale);
  canvas.height = Math.round(REPEAT_CARD_H * scale);
  const c = canvas.getContext('2d');
  if (!c) return '';
  await Promise.all(
    [500, 600, 700, 800].map((w) => document.fonts?.load(font(20, w), 'Scan 1₹')),
  ).catch(() => undefined);
  const logo = await loadLogo(i.logoUrl);
  c.scale(scale, scale);
  c.fillStyle = '#ffffff';
  c.fillRect(0, 0, REPEAT_CARD_W, REPEAT_CARD_H);
  (i.style === 'stamp' ? drawStamp : i.style === 'thali' ? drawThali : drawOffer)(c, i, logo);
  return canvas.toDataURL('image/png');
}
