import '@fontsource/fraunces/600.css';
import '@fontsource/fraunces/400-italic.css';
import QRCode from 'qrcode';
import type { QrStyle } from '../lib/types';

/**
 * Fancy table QR card (600 x 860 at scale 1), drawn on a canvas so the preview, the
 * downloaded PNG and the printed sheet are exactly the same picture.
 *
 * The QR is a real QR (error correction H = survives ~30% damage). Each dark square is
 * drawn as a dot and joined to its dark neighbours, which gives the "liquid" look while
 * every module centre stays the right colour, so phones still read it.
 */

export const QR_STYLES: QrStyle[] = ['saffron', 'malachite', 'ink'];
export const DEFAULT_QR_STYLE: QrStyle = 'saffron';

interface Theme {
  bg: string;
  ink: string;
  sub: string;
  /** One "band" of the stone pattern, repeated outwards from the centre. */
  bands: string[];
}

const THEMES: Record<QrStyle, Theme> = {
  malachite: {
    bg: '#E3E8D9',
    ink: '#1E2A22',
    sub: '#3F5247',
    bands: ['#0A3527', '#11603F', '#1B8152', '#0F5138'],
  },
  saffron: {
    bg: '#FBF1E2',
    ink: '#2A1406',
    sub: '#7A4A26',
    bands: ['#6E2600', '#A8430A', '#D4621A', '#953A08'],
  },
  ink: {
    bg: '#F4EFE6',
    ink: '#151726',
    sub: '#8A6A2E',
    bands: ['#11121D', '#25283B', '#343852', '#1B1D2B'],
  },
};

export function isQrStyle(v: unknown): v is QrStyle {
  return v === 'malachite' || v === 'saffron' || v === 'ink';
}

export function themeOf(style: QrStyle | null | undefined): Theme {
  return THEMES[isQrStyle(style) ? style : DEFAULT_QR_STYLE];
}

export interface QrCardInput {
  url: string;
  style: QrStyle | null | undefined;
  restaurantName: string;
  /** Big line on top, e.g. "Table 4". */
  title: string;
  /** Optional small line under the title (table label). */
  label?: string | null;
  scanText: string;
  helpText: string;
  /** Optional Wi-Fi line near the bottom. */
  wifiText?: string | null;
  poweredBy: string;
}

export const CARD_W = 600;
export const CARD_H = 860;

// ---------------------------------------------------------------------------
// QR shape
// ---------------------------------------------------------------------------

function num(v: number): string {
  return String(Math.round(v * 100) / 100);
}

function roundRect(x: number, y: number, w: number, h: number, r: number): string {
  return (
    `M${num(x + r)} ${num(y)}h${num(w - 2 * r)}a${r} ${r} 0 0 1 ${r} ${r}` +
    `v${num(h - 2 * r)}a${r} ${r} 0 0 1 ${-r} ${r}h${num(-(w - 2 * r))}` +
    `a${r} ${r} 0 0 1 ${-r} ${-r}v${num(-(h - 2 * r))}a${r} ${r} 0 0 1 ${r} ${-r}z`
  );
}

export interface LiquidQr {
  size: number;
  /** Data modules (nonzero fill). */
  body: string;
  /** The three corner rings (even-odd fill). */
  rings: string;
  /** The three corner centres. */
  eyes: string;
}

/** Builds the liquid QR as SVG path strings in "module" units (1 = one QR square). */
export function liquidQr(text: string): LiquidQr {
  const qr = QRCode.create(text, { errorCorrectionLevel: 'H' });
  const n = qr.modules.size;
  const isFinder = (r: number, c: number) =>
    (r < 7 && c < 7) || (r < 7 && c >= n - 7) || (r >= n - 7 && c < 7);
  const dark = (r: number, c: number) =>
    r >= 0 && r < n && c >= 0 && c < n && !isFinder(r, c) && !!qr.modules.get(r, c);

  const parts: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!dark(r, c)) continue;
      const x = c + 0.5;
      const y = r + 0.5;
      // dot (clockwise, same direction as the joins so nonzero fill keeps them solid)
      parts.push(`M${num(x - 0.5)} ${num(y)}a0.5 0.5 0 1 1 1 0a0.5 0.5 0 1 1 -1 0z`);
      if (dark(r, c + 1)) parts.push(`M${num(x)} ${num(y - 0.5)}h1v1h-1z`);
      if (dark(r + 1, c)) parts.push(`M${num(x - 0.5)} ${num(y)}h1v1h-1z`);
      if (dark(r, c + 1) && dark(r + 1, c) && dark(r + 1, c + 1))
        parts.push(`M${num(x)} ${num(y)}h1v1h-1z`);
    }
  }

  const corners: [number, number][] = [
    [0, 0],
    [0, n - 7],
    [n - 7, 0],
  ];
  let rings = '';
  let eyes = '';
  for (const [r0, c0] of corners) {
    rings += roundRect(c0, r0, 7, 7, 2.9) + roundRect(c0 + 1, r0 + 1, 5, 5, 1.9);
    eyes += roundRect(c0 + 2, r0 + 2, 3, 3, 1.4);
  }
  return { size: n, body: parts.join(''), rings, eyes };
}

// ---------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------

function hexToRgb(h: string): [number, number, number] {
  const v = parseInt(h.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

function mix(a: string, b: string, t: number): string {
  const [r1, g1, b1] = hexToRgb(a);
  const [r2, g2, b2] = hexToRgb(b);
  const m = (x: number, y: number) => Math.round(x + (y - x) * t);
  return `rgb(${m(r1, r2)},${m(g1, g2)},${m(b1, b2)})`;
}

/** Fills the current clip with stone-like rings around (cx, cy). */
function paintBands(
  ctx: CanvasRenderingContext2D,
  bands: string[],
  cx: number,
  cy: number,
  period: number,
  maxR: number,
  angle: number,
) {
  const steps = 6; // soft steps between two band colours
  const colours: string[] = [];
  for (let i = 0; i < bands.length; i++) {
    const a = bands[i];
    const b = bands[(i + 1) % bands.length];
    for (let s = 0; s < steps; s++) colours.push(mix(a, b, s / steps));
  }
  const step = period / colours.length;
  const count = Math.ceil(maxR / step);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);
  ctx.scale(1, 0.78);
  for (let i = count; i > 0; i--) {
    ctx.beginPath();
    ctx.arc(0, 0, i * step, 0, Math.PI * 2);
    ctx.fillStyle = colours[i % colours.length];
    ctx.fill();
  }
  ctx.restore();
}

const STONE_A = 'M40 8C70 0 104 14 112 44C120 76 100 104 68 110C34 116 6 98 2 66C-2 36 14 14 40 8Z';
const STONE_B = 'M30 4C54 -2 78 10 82 34C86 60 66 80 42 80C16 80 0 62 2 38C3 20 12 8 30 4Z';

function stone(
  ctx: CanvasRenderingContext2D,
  d: string,
  x: number,
  y: number,
  theme: Theme,
  cx: number,
  cy: number,
) {
  const p = new Path2D(d);
  ctx.save();
  ctx.translate(x, y);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.22)';
  ctx.shadowBlur = 14;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = theme.bands[0];
  ctx.fill(p);
  ctx.restore();
  ctx.clip(p);
  paintBands(ctx, theme.bands, cx, cy, 34, 140, 0.5);
  ctx.restore();
}

/** Draws text with extra letter spacing (works on every browser). */
function spacedText(
  ctx: CanvasRenderingContext2D,
  text: string,
  cx: number,
  y: number,
  gap: number,
) {
  const widths = [...text].map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + gap * Math.max(0, widths.length - 1);
  let x = cx - total / 2;
  ctx.textAlign = 'left';
  [...text].forEach((ch, i) => {
    ctx.fillText(ch, x, y);
    x += widths[i] + gap;
  });
  ctx.textAlign = 'center';
  return total;
}

/** Biggest font size (down to `min`) at which `text` fits `maxW`. */
function fit(
  ctx: CanvasRenderingContext2D,
  text: string,
  font: (px: number) => string,
  start: number,
  min: number,
  maxW: number,
  extra = 0,
): number {
  let px = start;
  for (; px > min; px -= 2) {
    ctx.font = font(px);
    if (ctx.measureText(text).width + extra * text.length <= maxW) break;
  }
  ctx.font = font(px);
  return px;
}

let fontsReady: Promise<void> | null = null;
function loadFonts(): Promise<void> {
  if (!fontsReady) {
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    fontsReady = fonts
      ? Promise.all([
          fonts.load('600 76px Fraunces'),
          fonts.load('italic 400 50px Fraunces'),
          fonts.load('700 15px Sen'),
          fonts.load('800 13px Sen'),
        ]).then(
          () => undefined,
          () => undefined,
        )
      : Promise.resolve();
  }
  return fontsReady;
}

/** Draws the whole card on `ctx` (call with the context already scaled). */
export function drawQrCard(ctx: CanvasRenderingContext2D, input: QrCardInput) {
  const th = themeOf(input.style);
  const W = CARD_W;
  const H = CARD_H;

  ctx.fillStyle = th.bg;
  ctx.fillRect(0, 0, W, H);

  stone(ctx, STONE_A, W - 96, 34, th, 52, 50);
  stone(ctx, STONE_B, -14, H - 66, th, 44, 40);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // Restaurant name (small caps, spaced)
  const name = input.restaurantName.toUpperCase();
  ctx.fillStyle = th.sub;
  fit(ctx, name, (px) => `800 ${px}px Sen, system-ui, sans-serif`, 13, 9, 420, 3.2);
  spacedText(ctx, name, W / 2, 82, 3.2);

  // Table title
  ctx.fillStyle = th.ink;
  fit(ctx, input.title, (px) => `600 ${px}px Fraunces, Georgia, serif`, 76, 40, 440);
  ctx.fillText(input.title, W / 2, 164);

  let qrTop = 208;
  if (input.label) {
    ctx.fillStyle = th.sub;
    fit(ctx, input.label, (px) => `700 ${px}px Sen, system-ui, sans-serif`, 18, 12, 440);
    ctx.fillText(input.label, W / 2, 196);
    qrTop = 222;
  }

  // QR
  const q = liquidQr(input.url);
  const box = input.label ? 374 : 388;
  const s = box / (q.size + 1.2);
  ctx.save();
  ctx.translate((W - box) / 2 + 0.6 * s, qrTop + 0.6 * s);
  ctx.scale(s, s);
  const body = new Path2D(q.body);
  const rings = new Path2D(q.rings);
  const eyes = new Path2D(q.eyes);
  const reach = q.size * 1.5;
  // soft shadow under the shapes
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.28)';
  ctx.shadowBlur = 2 * s;
  ctx.shadowOffsetY = 1.5 * s;
  ctx.fillStyle = th.bands[0];
  ctx.fill(body);
  ctx.fill(rings, 'evenodd');
  ctx.fill(eyes);
  ctx.restore();
  // stone pattern inside the shapes
  for (const [p, rule] of [
    [body, 'nonzero'],
    [rings, 'evenodd'],
    [eyes, 'nonzero'],
  ] as const) {
    ctx.save();
    ctx.clip(p, rule);
    paintBands(ctx, th.bands, 14, 12, 3.4, reach, 0.42);
    ctx.restore();
  }
  ctx.restore();

  // Scan to order
  const below = qrTop + box + 92;
  ctx.fillStyle = th.ink;
  fit(ctx, input.scanText, (px) => `italic 400 ${px}px Fraunces, Georgia, serif`, 50, 30, 480);
  ctx.fillText(input.scanText, W / 2, below);

  ctx.fillStyle = th.sub;
  ctx.font = '700 15px Sen, system-ui, sans-serif';
  ctx.fillText(input.helpText, W / 2, below + 34);

  if (input.wifiText) {
    fit(ctx, input.wifiText, (px) => `700 ${px}px Sen, system-ui, sans-serif`, 14, 10, 460);
    ctx.fillText(input.wifiText, W / 2, below + 62);
  }

  ctx.globalAlpha = 0.8;
  ctx.font = '800 11px Sen, system-ui, sans-serif';
  spacedText(ctx, input.poweredBy.toUpperCase(), W / 2, H - 44, 2);
  ctx.globalAlpha = 1;
}

/** PNG data URL of the card. `scale` 2 ≈ 1200 x 1720 px (sharp when printed). */
export async function qrCardDataUrl(input: QrCardInput, scale = 2): Promise<string | null> {
  await loadFonts();
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(CARD_W * scale);
  canvas.height = Math.round(CARD_H * scale);
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }
  if (!ctx) return null; // e.g. tests without a canvas
  ctx.scale(scale, scale);
  drawQrCard(ctx, input);
  return canvas.toDataURL('image/png');
}
