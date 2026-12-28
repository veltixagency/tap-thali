import type { KotSettings, KotTicket } from '../lib/kot';
import { t } from '../lib/strings';

/*
 * Puts a kitchen ticket on paper with the browser's own print. The device's printer
 * driver (Windows) or print app (Android) does the rest, so any printer that works
 * with the device works here.
 *
 * The ticket is drawn off-screen in the page; while printing, everything else is hidden.
 * All text is set with textContent, never as HTML.
 */

export interface PrintJob {
  ticket: KotTicket;
  reprint: boolean;
  settings: Pick<KotSettings, 'paper' | 'copies'>;
}

const HOST_ID = 'kot-print';
const STYLE_ID = 'kot-print-style';
const PRINTING = 'kot-printing';
/** Thermal heads print a little narrower than the paper. */
const PRINT_MM = { 80: 72, 58: 48 } as const;
const PX_TO_MM = 25.4 / 96;

function el(tag: string, style: string, text?: string): HTMLElement {
  const n = document.createElement(tag);
  n.style.cssText = style;
  if (text !== undefined) n.textContent = text;
  return n;
}
const TZ = 'Asia/Kolkata';
const clock = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: TZ, hour: 'numeric', minute: '2-digit' })
    .format(new Date(iso))
    .toLowerCase();
const day = (iso: string) =>
  new Intl.DateTimeFormat('en-IN', { timeZone: TZ, day: 'numeric', month: 'short' }).format(
    new Date(iso),
  );

/**
 * The paper itself (also the preview in Settings). A cook reads it from an arm's length:
 * table number and time first, then quantity and dish. Plain type and two rules, nothing
 * else, so it stays sharp on cheap thermal paper. Only CANCELLED is white on black.
 */
export function ticketNode(ticket: KotTicket, reprint: boolean, paper: 80 | 58): HTMLElement {
  const small = paper === 58;
  const size = (big: number, tight: number) => `${small ? tight : big}px`;
  const root = el(
    'section',
    `box-sizing:border-box;width:${PRINT_MM[paper]}mm;background:#fff;color:#000;` +
      "font-family:Arial,Helvetica,'Noto Sans',sans-serif;font-weight:400;line-height:1.2;overflow-wrap:anywhere",
  );
  const rule = () => el('div', 'border-top:2px solid #000');

  if (ticket.cancelled)
    root.append(
      el(
        'div',
        `background:#000;color:#fff;font-weight:700;font-size:${size(24, 18)};padding:1.5mm 2mm;margin-bottom:2.5mm;` +
          'print-color-adjust:exact;-webkit-print-color-adjust:exact',
        t.kotCancelled,
      ),
    );
  const remark = [
    reprint ? t.kotReprint : null,
    !ticket.cancelled && ticket.round > 1 ? `${t.kotAddOn} (${t.round} ${ticket.round})` : null,
  ].filter(Boolean);
  if (remark.length)
    root.append(
      el('div', `font-weight:700;font-size:${size(19, 15)};margin-bottom:2mm`, remark.join(', ')),
    );

  // table (or parcel) on the left, time on the right
  const head = el(
    'div',
    'display:flex;justify-content:space-between;align-items:flex-end;gap:3mm;padding-bottom:2.5mm',
  );
  const place = el('div', 'min-width:0');
  place.append(
    el(
      'div',
      `font-size:${size(15, 13)}`,
      [ticket.kind === 'parcel' ? t.kotParcel : t.table, ticket.label].filter(Boolean).join(', '),
    ),
    el(
      'div',
      `font-weight:700;font-size:${size(62, 44)};line-height:.92;letter-spacing:-.02em;white-space:nowrap`,
      ticket.place,
    ),
  );
  const when = el('div', 'flex:none;text-align:right;white-space:nowrap');
  when.append(
    el('div', `font-weight:700;font-size:${size(25, 18)};line-height:1.1`, clock(ticket.at)),
    el('div', `font-size:${size(14, 12)}`, day(ticket.at)),
  );
  if (ticket.token)
    when.append(el('div', `font-weight:700;font-size:${size(18, 15)}`, ticket.token));
  head.append(place, when);
  root.append(head, rule());

  const list = el('div', 'padding:2mm 0');
  for (const i of ticket.items) {
    const row = el(
      'div',
      `display:flex;font-size:${size(20, 16)};padding:1.1mm 0;break-inside:avoid`,
    );
    row.append(el('div', `flex:none;width:${small ? 7 : 10}mm;font-weight:700`, String(i.qty)));
    const dish = el('div', 'min-width:0');
    dish.append(
      el(
        'div',
        `font-weight:700${ticket.cancelled ? ';text-decoration:line-through' : ''}`,
        i.name,
      ),
      ...i.extras.map((x) => el('div', `font-size:${size(16, 13)}`, `+ ${x}`)),
    );
    row.append(dish);
    list.append(row);
  }
  root.append(list, rule());

  if (ticket.note) {
    const note = el('div', `font-size:${size(18, 15)};padding-top:2.5mm`);
    note.append(el('span', '', `${t.kotNote}: `), el('span', 'font-weight:700', ticket.note));
    root.append(note);
  }
  if (ticket.cancelled)
    root.append(
      el('div', `font-weight:700;font-size:${size(19, 15)};padding-top:2.5mm`, t.kotDoNotMake),
    );
  else {
    const foot = el(
      'div',
      `display:flex;justify-content:space-between;gap:3mm;font-size:${size(14, 12)};padding-top:2.5mm`,
    );
    const total = ticket.items.reduce((n, i) => n + i.qty, 0);
    foot.append(
      el('span', 'min-width:0', ticket.name ?? ''),
      el('span', 'flex:none', `${t.kotTotalQty} ${total}`),
    );
    root.append(foot);
  }
  return root;
}

function clean() {
  document.body.classList.remove(PRINTING);
  document.getElementById(HOST_ID)?.remove();
  document.getElementById(STYLE_ID)?.remove();
  window.removeEventListener('pointerdown', clean, true);
  window.removeEventListener('keydown', clean, true);
}

/** Draws the ticket and sizes the page to it (no long blank tail of paper). */
export function preparePage({ ticket, reprint, settings }: PrintJob): void {
  clean();
  const { paper, copies } = settings;
  const host = el('div', '');
  host.id = HOST_ID;
  host.setAttribute('aria-hidden', 'true');
  for (let c = 0; c < copies; c++) host.append(ticketNode(ticket, reprint, paper));

  const style = document.createElement('style');
  style.id = STYLE_ID;
  const css = (heightMm: number) => `
    #${HOST_ID}{position:fixed;left:-10000px;top:0;visibility:hidden}
    @media print{
      @page{size:${paper}mm ${heightMm}mm;margin:0}
      html,body.${PRINTING}{margin:0!important;padding:0!important;min-height:0!important;height:auto!important;background:#fff!important}
      body.${PRINTING}>*:not(#${HOST_ID}){display:none!important}
      #${HOST_ID}{position:static;visibility:visible;width:${PRINT_MM[paper]}mm;margin:0 auto}
      #${HOST_ID}>section{padding-top:3mm}
      #${HOST_ID}>section+section{break-before:page}
    }`;
  style.textContent = css(200);
  document.head.append(style);
  document.body.append(host);

  const px = host.firstElementChild?.getBoundingClientRect().height ?? 0;
  // 3 mm on top + 8 mm to tear off. Never wider than tall: some drivers would turn the page.
  const mm = Math.max(paper + 1, Math.ceil(px * PX_TO_MM) + 11);
  style.textContent = css(mm);
  document.body.classList.add(PRINTING);
}

/** Resolves when the browser is ready for the next ticket. */
function printNow(job: PrintJob): Promise<void> {
  return new Promise((resolve) => {
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      window.removeEventListener('afterprint', done);
      window.clearInterval(poll);
      resolve();
    };
    preparePage(job);
    window.addEventListener('afterprint', done);
    // Some browsers never send "afterprint": go on once the page is in front again.
    const started = Date.now();
    const poll = window.setInterval(() => {
      if (Date.now() - started > 4000 && document.visibilityState === 'visible') done();
    }, 500);
    try {
      window.print();
    } catch {
      done();
    }
    // Android redraws the ticket while its print screen is open, so the ticket stays in
    // place until the next touch or key; then normal printing (QR cards) works again.
    window.addEventListener('pointerdown', clean, true);
    window.addEventListener('keydown', clean, true);
  });
}

let running = false;
const queue: PrintJob[] = [];

/** One ticket at a time. The first one starts at once, inside the tap that asked for it. */
export function printTickets(jobs: PrintJob[]): void {
  queue.push(...jobs);
  if (!running) void drain();
}
async function drain() {
  running = true;
  try {
    for (let job = queue.shift(); job; job = queue.shift()) await printNow(job);
  } finally {
    running = false;
    if (!/android/i.test(navigator.userAgent)) clean();
  }
}
