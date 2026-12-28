import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { featureOn } from '../lib/features';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { formatRupees } from '../lib/format';
import {
  cachedBoard,
  CANCELLED_SHOW_MIN,
  fetchBoard,
  listenToRestaurant,
  playCallSound,
  playNewOrderSound,
  REPEAT_BEEP_MS,
  sortInbox,
  tableState,
  type LiveBoard,
  type CancelRequest,
  type LiveCall,
  type PendingOrder,
  type ParcelCancelRequest,
  type TableState,
  waitedMinutes,
} from '../lib/live';
import { reasonText } from '../lib/cancel';
import { CancelAlert } from './CancelCards';
import { newId, useOnline } from '../lib/net';
import { ownerOutbox, type OutboxAction } from '../lib/outbox';
import { BillSheet } from './BillSheet';
import { t } from '../lib/strings';
import { fetchAnalytics, istDate, istTime, type Analytics } from '../lib/billing';
import {
  Card,
  EmptyState,
  ErrorState,
  IconBell,
  IconChart,
  IconTable,
  IconWallet,
  SkeletonList,
} from '../ui';
import { KitchenBoard } from './KitchenBoard';
import { useKot } from './kot';
import { useShift } from './shift';
import { decideParcelCancel, fetchLiveParcels, type Parcel } from '../lib/parcel';
import { ShopSwitchSheet } from './ShopSwitch';
import { OrderPopup } from './OrderPopup';
import { useOwner } from './OwnerLayout';
import { LIVE_CHANGED_EVENT, SYNCED_EVENT, useOutboxItems } from './useSync';

const POLL_MS = 20_000;

type Look = {
  box: string;
  num: string;
  chip: string;
  dot: string;
  chairs: string;
  top: string;
  plates: boolean;
  label: string;
};

const STATE_STYLE: Record<TableState, Look> = {
  closed: {
    box: 'border border-dashed border-line bg-surface/80 backdrop-blur-sm',
    num: 'bg-surface-2 text-muted',
    chip: 'bg-surface-2 text-muted',
    dot: 'bg-muted',
    chairs: 'text-muted/30',
    top: 'text-muted/15',
    plates: false,
    label: t.tableStatusClosed,
  },
  free: {
    box: 'border border-line/70 bg-surface',
    num: 'bg-primary-soft text-accent-text',
    chip: 'bg-surface-2 text-muted',
    dot: 'bg-muted',
    chairs: 'text-[#ffb21e]/60',
    top: 'text-[#ffb21e]/20',
    plates: false,
    label: t.tableStatusFree,
  },
  pending: {
    box: 'ring-2 ring-primary bg-linear-to-br from-primary-soft via-surface to-surface shadow-[0_14px_30px_-16px_rgb(255_178_30/0.9)]',
    num: 'bg-primary text-on-primary shadow-[0_6px_14px_-6px_rgb(255_178_30/0.9)]',
    chip: 'bg-primary text-on-primary',
    dot: 'bg-on-primary animate-pulse',
    chairs: 'text-[#ffb21e]',
    top: 'text-[#ffb21e]/35',
    plates: true,
    label: t.tableStatusPending,
  },
  active: {
    box: 'border border-success/25 bg-linear-to-br from-success-soft via-surface to-surface shadow-[0_14px_30px_-18px_rgb(30_122_68/0.6)]',
    num: 'bg-success text-surface',
    chip: 'bg-success-soft text-success',
    dot: 'bg-success',
    chairs: 'text-success/70',
    top: 'text-success/20',
    plates: true,
    label: t.tableStatusActive,
  },
  bill: {
    box: 'ring-2 ring-info/40 bg-linear-to-br from-info-soft via-surface to-surface shadow-[0_14px_30px_-18px_rgb(28_100_181/0.6)]',
    num: 'bg-info text-surface',
    chip: 'bg-info-soft text-info',
    dot: 'bg-info',
    chairs: 'text-info/70',
    top: 'text-info/20',
    plates: true,
    label: t.tableStatusBill,
  },
};

/** Top view of a round table with four chairs; plates appear when guests are seated. Decorative. */
function TableTop({ look, className = '' }: { look: Look; className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 64 64" className={`pointer-events-none ${className}`}>
      <g className={look.chairs} fill="currentColor">
        <rect x="23" y="1" width="18" height="10" rx="5" />
        <rect x="23" y="53" width="18" height="10" rx="5" />
        <rect x="1" y="23" width="10" height="18" rx="5" />
        <rect x="53" y="23" width="10" height="18" rx="5" />
      </g>
      <circle cx="32" cy="32" r="19" className={look.top} fill="currentColor" />
      <circle
        cx="32"
        cy="32"
        r="19"
        className={look.chairs}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      {look.plates && (
        <g fill="#fff" stroke="currentColor" strokeWidth="1.2" className={look.chairs}>
          <circle cx="32" cy="20.5" r="4.5" />
          <circle cx="32" cy="43.5" r="4.5" />
          <circle cx="20.5" cy="32" r="4.5" />
          <circle cx="43.5" cy="32" r="4.5" />
        </g>
      )}
    </svg>
  );
}

/** Faint restaurant-floor pattern (tables, chairs, cutlery) behind the tables section. Drawn here, no image file. */
const FLOOR =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='180' height='180' fill='none' stroke='%23ffb21e' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' opacity='0.10'%3E%3Ccircle cx='40' cy='40' r='12'/%3E%3Cpath d='M34 22h12M34 58h12M22 34v12M58 34v12'/%3E%3Crect x='112' y='112' width='34' height='24' rx='5'/%3E%3Cpath d='M118 106h8M132 106h8M118 142h8M132 142h8'/%3E%3Cpath d='M140 30v18M135 30v8a5 5 0 0 0 10 0v-8M140 48v14'/%3E%3Cpath d='M28 128c8 6 8 22 0 26v10'/%3E%3C/svg%3E\")";

/** Hero illustration: serving cloche on a tray, a service bell and an order ticket. Decorative. */
function LiveArt() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 260 150"
      className="pointer-events-none absolute -bottom-2 right-3 hidden h-40 w-auto md:block lg:right-8"
    >
      {/* order ticket */}
      <g transform="rotate(-10 40 70)">
        <path
          d="M18 24h46v86l-6-5-6 5-6-5-6 5-6-5-6 5-5-5z"
          fill="#fff"
          stroke="#1b1b23"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <rect x="26" y="34" width="30" height="6" rx="3" fill="#1b1b23" />
        <rect x="26" y="48" width="22" height="4" rx="2" fill="#c9c9d2" />
        <rect x="26" y="58" width="28" height="4" rx="2" fill="#c9c9d2" />
        <rect x="26" y="68" width="18" height="4" rx="2" fill="#c9c9d2" />
        <rect x="26" y="82" width="30" height="12" rx="6" fill="#f25c54" />
      </g>
      {/* tray + cloche */}
      <ellipse cx="148" cy="132" rx="78" ry="12" fill="#1b1b23" opacity="0.1" />
      <rect x="72" y="116" width="152" height="10" rx="5" fill="#1b1b23" />
      <path d="M86 116a62 62 0 0 1 124 0z" fill="#fff" stroke="#1b1b23" strokeWidth="2.5" />
      <path
        d="M104 100a46 46 0 0 1 30-34"
        stroke="#ffd36e"
        strokeWidth="6"
        strokeLinecap="round"
        fill="none"
      />
      <rect x="140" y="44" width="16" height="12" rx="4" fill="#1b1b23" />
      <circle cx="148" cy="42" r="7" fill="#1b1b23" />
      {/* steam */}
      <path
        d="M126 30c-5-6 5-10 0-18M170 30c-5-6 5-10 0-18"
        stroke="#fff"
        strokeWidth="3.5"
        strokeLinecap="round"
        fill="none"
      />
      {/* service bell */}
      <g transform="translate(222 86)">
        <rect x="-20" y="26" width="40" height="6" rx="3" fill="#1b1b23" />
        <path d="M-16 26a16 16 0 0 1 32 0z" fill="#ffd36e" stroke="#1b1b23" strokeWidth="2.5" />
        <circle cx="0" cy="8" r="3.5" fill="#1b1b23" />
        <path
          d="M-22 0l-6-6M22 0l6-6M0 -6v-8"
          stroke="#fff"
          strokeWidth="3"
          strokeLinecap="round"
        />
      </g>
      {/* sparkles */}
      <path d="M90 22l3 8 8 3-8 3-3 8-3-8-8-3 8-3z" fill="#fff" />
      <path d="M210 30l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fff" />
    </svg>
  );
}

const TONES = {
  amber: {
    icon: 'bg-linear-to-br from-[#ffc547] to-[#ff9f0a] text-[#1b1b23] shadow-[0_8px_18px_-8px_rgb(255_159_10/0.9)]',
    card: 'from-primary-soft/80',
    glow: 'shadow-[0_18px_36px_-22px_rgb(255_178_30/0.85)]',
    mark: 'text-[#ffb21e]',
    bar: 'bg-[#ffb21e]',
  },
  green: {
    icon: 'bg-linear-to-br from-[#3fb874] to-[#1e7a44] text-white shadow-[0_8px_18px_-8px_rgb(30_122_68/0.8)]',
    card: 'from-success-soft/80',
    glow: 'shadow-[0_18px_36px_-22px_rgb(30_122_68/0.6)]',
    mark: 'text-success',
    bar: 'bg-success',
  },
  blue: {
    icon: 'bg-linear-to-br from-[#4f95e8] to-[#1c64b5] text-white shadow-[0_8px_18px_-8px_rgb(28_100_181/0.8)]',
    card: 'from-info-soft/80',
    glow: 'shadow-[0_18px_36px_-22px_rgb(28_100_181/0.6)]',
    mark: 'text-info',
    bar: 'bg-info',
  },
  coral: {
    icon: 'bg-linear-to-br from-[#ff8a7a] to-[#e0453c] text-white shadow-[0_8px_18px_-8px_rgb(242_92_84/0.8)]',
    card: 'from-coral-soft/80',
    glow: 'shadow-[0_18px_36px_-22px_rgb(242_92_84/0.6)]',
    mark: 'text-coral',
    bar: 'bg-coral',
  },
} as const;

/** Small hand-drawn doodle in the top-right corner of each stat card. Decorative. */
function Doodle({ tone }: { tone: keyof typeof TONES }) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
  };
  return (
    <svg
      aria-hidden
      viewBox="0 0 80 40"
      className={`pointer-events-none absolute right-2 top-2 -z-10 hidden h-9 w-[4.5rem] opacity-60 md:block ${TONES[tone].mark}`}
    >
      {tone === 'amber' && (
        <g {...common}>
          <path d="M60 6l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" fill="currentColor" stroke="none" />
          <path
            d="M40 10l1.2 3.5 3.5 1.2-3.5 1.2L40 19.4l-1.2-3.5-3.5-1.2 3.5-1.2z"
            fill="currentColor"
            stroke="none"
          />
          <path d="M8 30c6-8 12 8 18 0s12 8 18 0" />
          <circle cx="74" cy="30" r="2" fill="currentColor" stroke="none" />
        </g>
      )}
      {tone === 'green' && (
        <g fill="currentColor">
          {[0, 1, 2, 3].map((r) =>
            [0, 1, 2, 3, 4].map((c) => (
              <circle key={`${r}${c}`} cx={36 + c * 9} cy={6 + r * 9} r="1.8" />
            )),
          )}
          <circle cx="18" cy="16" r="9" {...common} />
        </g>
      )}
      {tone === 'blue' && (
        <g {...common}>
          <path d="M14 10c8-6 14 6 22 0s14 6 22 0 14 6 18 2" />
          <path d="M14 20c8-6 14 6 22 0s14 6 22 0 14 6 18 2" />
          <path d="M14 30c8-6 14 6 22 0s14 6 22 0 14 6 18 2" />
        </g>
      )}
      {tone === 'coral' && (
        <g {...common}>
          <path d="M10 30l8-10 8 6 10-14 8 8 10-12" />
          <path d="M60 4h8v8" />
          <path d="M70 26l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="currentColor" stroke="none" />
        </g>
      )}
    </svg>
  );
}

function Stat({
  icon,
  bigIcon,
  label,
  value,
  tone,
  meter,
}: {
  icon: ReactNode;
  bigIcon: ReactNode;
  label: string;
  value: string;
  tone: keyof typeof TONES;
  /** Optional 0..1 fill shown as a thin bar under the value. */
  meter?: number;
}) {
  const c = TONES[tone];
  return (
    <li
      className={`relative isolate overflow-hidden rounded-3xl border border-line/60 bg-linear-to-br ${c.card} via-surface to-surface p-3 md:p-4 ${c.glow}`}
    >
      {/* soft light blob + big faded icon: static decoration only */}
      <span
        aria-hidden
        className="pointer-events-none absolute -left-8 -top-10 -z-10 h-24 w-24 rounded-full bg-surface/70 blur-2xl"
      />
      <span
        aria-hidden
        className={`pointer-events-none absolute -bottom-5 -right-4 -z-10 rotate-[-12deg] opacity-[0.12] ${c.mark}`}
      >
        {bigIcon}
      </span>
      <Doodle tone={tone} />
      <span className="flex items-center gap-3">
        <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${c.icon}`}>
          {icon}
        </span>
        <span className="min-w-0">
          <span className="block truncate text-xs font-bold text-muted">{label}</span>
          <span className="block truncate text-lg font-extrabold tabular-nums md:text-2xl">
            {value}
          </span>
        </span>
      </span>
      {meter !== undefined && (
        <span aria-hidden className="mt-3 block h-1.5 overflow-hidden rounded-full bg-surface-2">
          <span
            className={`block h-full rounded-full ${c.bar}`}
            style={{
              width: `${Math.round(Math.min(1, Math.max(0, meter)) * 100)}%`,
            }}
          />
        </span>
      )}
    </li>
  );
}

/** Small one-colour bar chart of today's orders per hour (owner only). */
function MiniHours({ hourly }: { hourly: { hour: number; orders: number }[] }) {
  const from = Math.max(0, Math.min(...hourly.map((h) => h.hour)) - 1);
  const to = Math.min(23, Math.max(...hourly.map((h) => h.hour)) + 1);
  const max = Math.max(1, ...hourly.map((h) => h.orders));
  const cols = Array.from({ length: to - from + 1 }, (_, i) => {
    const hour = from + i;
    return { hour, orders: hourly.find((h) => h.hour === hour)?.orders ?? 0 };
  });
  const label = (h: number) => `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`;
  return (
    <div>
      <div
        className="flex h-24 items-end gap-1"
        role="img"
        aria-label={cols.map((c) => `${label(c.hour)} ${c.orders}`).join(', ')}
      >
        {cols.map((c) => (
          <div
            key={c.hour}
            className="flex h-full flex-1 items-end"
            title={`${label(c.hour)}: ${c.orders}`}
          >
            <div
              className="w-full rounded-t-[4px] bg-primary"
              style={{
                height: `${c.orders ? Math.max(6, (c.orders / max) * 100) : 0}%`,
              }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[10px] text-muted">
        <span>{label(from)}</span>
        <span>{label(to)}</span>
      </div>
    </div>
  );
}

const CALL_LABEL: Record<LiveCall['kind'], string> = {
  waiter: t.callWaiter,
  water: t.callWater,
  clean: t.callClean,
  cutlery: t.callCutlery,
};

function ago(iso: string, now: number): string {
  const mins = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  return mins < 1 ? t.callJustNow : `${mins} ${t.minutes} ${t.callAgo}`;
}

/** Guests calling staff: one card per call with "Send staff" → "Done". */
function CallsPanel({
  calls,
  now,
  onAct,
}: {
  calls: LiveCall[];
  now: number;
  onAct: (c: LiveCall, action: 'accept' | 'done') => void;
}) {
  return (
    <section
      aria-labelledby="calls-h"
      className="mb-4 rounded-[1.75rem] border border-[#ffb21e]/60 bg-linear-to-br from-primary-soft via-surface to-surface p-3 shadow-card md:p-4"
    >
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <span aria-hidden className="relative grid h-9 w-9 place-items-center">
          <span className="guest-ring absolute inset-0 rounded-full bg-[#ffb21e]" />
          <span className="relative grid h-9 w-9 place-items-center rounded-full bg-[#ffb21e] text-[#1b1b23]">
            <IconBell size={18} />
          </span>
        </span>
        <h2 id="calls-h" className="text-lg font-extrabold">
          {t.callsTitle}
        </h2>
        <span className="rounded-full bg-[#1b1b23] px-2.5 py-0.5 text-xs font-extrabold text-white">
          {calls.length}
        </span>
        <p className="w-full text-xs text-muted sm:ml-auto sm:w-auto">{t.callsHint}</p>
      </div>
      <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
        {calls.map((c) => {
          const sent = c.status === 'accepted';
          return (
            <li
              key={c.id}
              data-testid={`call-${c.table_number}`}
              className={`flex items-center gap-3 rounded-2xl border bg-surface p-3 shadow-sm ${
                sent ? 'border-success/40' : 'border-[#ffb21e]'
              }`}
            >
              <span
                className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-lg font-extrabold ${
                  sent ? 'bg-success-soft text-success' : 'bg-[#ffb21e] text-[#1b1b23]'
                }`}
              >
                {c.table_number}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-extrabold">
                  {t.table} {c.table_number} · {CALL_LABEL[c.kind]}
                </span>
                {c.note && <span className="block truncate text-sm text-ink-2">“{c.note}”</span>}
                <span className="block text-xs font-semibold text-muted">
                  {sent ? `${t.callStaffSent} · ` : ''}
                  {ago(c.created_at, now)}
                </span>
              </span>
              {sent ? (
                <button
                  type="button"
                  onClick={() => onAct(c, 'done')}
                  aria-label={`${t.callMarkDone}: ${t.table} ${c.table_number}`}
                  className="min-h-11 shrink-0 rounded-xl border-2 border-success px-3 text-sm font-extrabold text-success transition hover:bg-success-soft"
                >
                  ✓ {t.callMarkDone}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onAct(c, 'accept')}
                  aria-label={`${t.callSendStaff}: ${t.table} ${c.table_number}`}
                  className="min-h-11 shrink-0 rounded-xl bg-[#1b1b23] px-3 text-sm font-extrabold text-white shadow-md transition active:scale-95"
                >
                  {t.callSendStaff}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function LivePage() {
  const { restaurant, syncNow, isOwner, staff } = useOwner();
  const canDiscount = isOwner || staff.can_discount;
  // Today's sales + orders per hour for the owner (staff cannot see money totals).
  const [today, setToday] = useState<Analytics | null>(null);
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const online = useOnline();
  const outbox = useOutboxItems();

  const [board, setBoard] = useState<LiveBoard | null>(() => cachedBoard(restaurant.id));
  const [loadError, setLoadError] = useState(false);
  const { shiftOn, startShift, endShift } = useShift();
  const { feed: feedKot } = useKot();
  // The order opened in the full popup (details / remove items / reject reason / block)
  const [detail, setDetail] = useState<{
    id: string;
    rejecting: boolean;
  } | null>(null);
  // Live clock so waiting timers and the red "late" state update on their own
  const [now, setNow] = useState(() => Date.now());
  const [switchOpen, setSwitchOpen] = useState(false);
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  // Orders the owner already answered on this screen (hidden until the server confirms).
  const [handled, setHandled] = useState<Set<string>>(new Set());
  const seen = useRef<Set<string> | null>(null);
  // Calls answered on this screen, shown as such until the server agrees.
  const [callLocal, setCallLocal] = useState<Map<string, 'accepted' | 'done'>>(new Map());
  const seenCalls = useRef<Set<string> | null>(null);

  const [parcels, setParcels] = useState<Parcel[]>([]);
  const [hasParcelQr, setHasParcelQr] = useState(true);
  const [parcelAccepting, setParcelAccepting] = useState(true);
  const load = useCallback(async () => {
    try {
      const b = await fetchBoard(restaurant.id);
      setBoard(b);
      feedKot({ board: b });
      setLoadError(false);
    } catch {
      setLoadError(true); // keep showing the last saved board
    }
    // parcel orders: separate list, never part of a table bill
    fetchLiveParcels()
      .then((r) => {
        setParcels(r.parcels);
        feedKot({ parcels: r.parcels });
        setHasParcelQr(r.has_qr);
        setParcelAccepting(r.accepting ?? true);
      })
      .catch(() => undefined);
    if (isOwner) {
      const d = istDate();
      fetchAnalytics(d, d)
        .then(setToday)
        .catch(() => undefined); // optional extra: never blocks the live board
    }
  }, [restaurant.id, isOwner, feedKot]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && void load();
    const onSynced = () => void load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(SYNCED_EVENT, onSynced);
    const stop = listenToRestaurant(restaurant.id, () => {
      void load();
      window.dispatchEvent(new Event(LIVE_CHANGED_EVENT));
    });
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(SYNCED_EVENT, onSynced);
      stop();
    };
  }, [load, restaurant.id]);

  // Orders that already have an action waiting in the outbox are not asked again.
  const waitingTargets = useMemo(
    () => new Set(outbox.filter((a) => a.status === 'waiting').map((a) => a.targetId)),
    [outbox],
  );
  const queue = useMemo(
    () =>
      sortInbox(
        (board?.pending ?? []).filter((o) => !waitingTargets.has(o.id) && !handled.has(o.id)),
      ),
    [board, waitingTargets, handled],
  );
  const cancels = useMemo(
    () =>
      (board?.cancel_requests ?? []).filter(
        (c) => !waitingTargets.has(`cancel:${c.id}`) && !handled.has(`cancel:${c.id}`),
      ),
    [board, waitingTargets, handled],
  );
  const current = detail ? (queue.find((o) => o.id === detail.id) ?? null) : null;
  const openOrder = (id: string, rejecting = false) => setDetail({ id, rejecting });

  // Sound + title when a NEW order id appears.
  useEffect(() => {
    const ids = new Set((board?.pending ?? []).map((o) => o.id));
    if (seen.current) {
      const fresh = [...ids].some((id) => !seen.current!.has(id));
      if (fresh && shiftOn) playNewOrderSound();
    }
    seen.current = ids;
    document.title = ids.size > 0 ? `(${ids.size}) ${t.newOrder} · ${t.appName}` : t.appName;
  }, [board, shiftOn]);

  // A NEW parcel order or add-on rings too.
  const parcelFeature = featureOn(restaurant.features, 'parcel'); // admin switch
  const parcelsShown = parcelFeature ? parcels : [];
  const parcelPending = parcelsShown.flatMap((p) => p.rounds.filter((r) => r.status === 'pending'));
  const seenParcel = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(parcelPending.map((r) => r.id));
    if (seenParcel.current && shiftOn && [...ids].some((id) => !seenParcel.current!.has(id))) {
      playNewOrderSound();
    }
    seenParcel.current = ids;
  }, [parcels, shiftOn]); // oxlint-disable-line react-hooks/exhaustive-deps

  // Guest cancels (shown 10 min) and parcel cancel requests
  const guestCancelled = useMemo(
    () =>
      (board?.guest_cancelled ?? []).filter((c) => waitedMinutes(c.at, now) < CANCELLED_SHOW_MIN),
    [board, now],
  );
  const parcelCancels = useMemo(
    () =>
      parcelFeature
        ? (board?.parcel_cancel_requests ?? []).filter((c) => !handled.has(`pcancel:${c.id}`))
        : [],
    [board, handled, parcelFeature],
  );
  // Red banner for the newest guest cancel / parcel request this screen has not shown yet.
  const [cancelAlert, setCancelAlert] = useState<{ title: string; body: string } | null>(null);
  const seenGuestCancels = useRef<Set<string> | null>(null);
  useEffect(() => {
    const all = [
      ...(board?.guest_cancelled ?? []).map((c) => ({
        id: `g:${c.id}`,
        title: `${c.kind === 'parcel' ? `${t.parcelToken} ${c.token_no}` : `${t.table} ${c.table_number}`} ${t.alertCancelled}`,
        body: `${t.cancelReasonLabel}: ${reasonText(c.reason, c.note)}`,
      })),
      ...(board?.parcel_cancel_requests ?? []).map((c) => ({
        id: `p:${c.id}`,
        title: `${t.parcelToken} ${c.token_no} ${t.alertAsksCancel}`,
        body: `${t.cancelReasonLabel}: ${reasonText(c.reason, c.note)}`,
      })),
    ];
    if (seenGuestCancels.current) {
      const fresh = all.find((a) => !seenGuestCancels.current!.has(a.id));
      if (fresh) {
        setCancelAlert({ title: fresh.title, body: fresh.body });
        if (shiftOn) playNewOrderSound();
      }
    }
    seenGuestCancels.current = new Set(all.map((a) => a.id));
  }, [board, shiftOn]);

  const answerParcelCancel = async (c: ParcelCancelRequest, allow: boolean) => {
    await decideParcelCancel(c.id, allow);
    setHandled((h) => new Set(h).add(`pcancel:${c.id}`));
    setCancelAlert(null);
    await load();
  };

  // While anything waits (order, cancel request, parcel), beep again every 30 seconds.
  const waitingCount = queue.length + cancels.length + parcelCancels.length + parcelPending.length;
  useEffect(() => {
    if (!shiftOn || waitingCount === 0) return;
    const id = window.setInterval(() => playNewOrderSound(), REPEAT_BEEP_MS);
    return () => window.clearInterval(id);
  }, [shiftOn, waitingCount]);

  // A NEW cancel request also rings once.
  const seenCancels = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set((board?.cancel_requests ?? []).map((c) => c.id));
    if (seenCancels.current && shiftOn && [...ids].some((id) => !seenCancels.current!.has(id))) {
      playNewOrderSound();
    }
    seenCancels.current = ids;
  }, [board, shiftOn]);
  useEffect(() => () => void (document.title = t.appName), []);

  // Calls from tables (with this screen's own presses applied on top)
  const calls = useMemo(
    () =>
      (board?.calls ?? [])
        .filter((c) => callLocal.get(c.id) !== 'done')
        .map((c) =>
          callLocal.get(c.id) === 'accepted' ? { ...c, status: 'accepted' as const } : c,
        )
        .sort((a, b) => (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1)),
    [board, callLocal],
  );
  const callingTables = useMemo(
    () => new Set(calls.filter((c) => c.status === 'open').map((c) => c.table_id)),
    [calls],
  );

  // Ding-dong when a NEW call appears; the tab title counts open calls too.
  useEffect(() => {
    const ids = new Set((board?.calls ?? []).filter((c) => c.status === 'open').map((c) => c.id));
    if (seenCalls.current && shiftOn && [...ids].some((id) => !seenCalls.current!.has(id))) {
      playCallSound();
    }
    seenCalls.current = ids;
    const orders = board?.pending.length ?? 0;
    const open = ids.size;
    if (orders + open > 0)
      document.title = `(${orders + open}) ${orders ? t.newOrder : t.callsTitle} · ${t.appName}`;
  }, [board, shiftOn]);

  const enqueue = async (
    kind: OutboxAction['kind'],
    args: Record<string, unknown>,
    targetId: string,
    label: string,
  ) => {
    if (kind !== 'set_table_open') setHandled((h) => new Set(h).add(targetId));
    await ownerOutbox().add({
      id: newId(),
      userId,
      kind,
      args,
      targetId,
      label,
    });
    await syncNow();
  };

  const decide = (
    o: PendingOrder,
    decision: 'accept' | 'reject',
    extra: { reason?: string; remove?: string[] },
  ) =>
    enqueue(
      'decide_order',
      {
        p_order_id: o.id,
        p_decision: decision,
        p_reason: extra.reason ?? null,
        p_remove_item_ids: extra.remove ?? [],
      },
      o.id,
      `${decision === 'accept' ? t.accept : t.reject} · ${t.table} ${o.table_number} · ${t.round} ${o.round_no}`,
    );

  const answerCancel = (c: CancelRequest, allow: boolean) =>
    void enqueue(
      'decide_cancel',
      { p_order_id: c.id, p_allow: allow },
      `cancel:${c.id}`,
      `${allow ? t.cancelAllow : t.cancelKeep} · ${t.table} ${c.table_number} · ${t.round} ${c.round_no}`,
    );

  const actOnCall = (c: LiveCall, action: 'accept' | 'done') => {
    setCallLocal((m) => new Map(m).set(c.id, action === 'accept' ? 'accepted' : 'done'));
    void enqueue(
      'service_request',
      { p_request_id: c.id, p_action: action },
      c.id,
      `${action === 'accept' ? t.callSendStaff : t.callMarkDone} · ${t.table} ${c.table_number}`,
    );
  };

  const [billFor, setBillFor] = useState<string | null>(null);
  const paidWaiting = useMemo(
    () =>
      new Set(
        outbox
          .filter((a) => a.status === 'waiting' && a.kind === 'mark_paid')
          .map((a) => a.targetId),
      ),
    [outbox],
  );

  const tables = board?.tables ?? [];
  const accepting = board?.accepting_orders ?? true; // table QR orders
  // no Parcel QR, or parcel switched off by admin: nothing to close
  const parcelOn = !parcelFeature || parcelAccepting || !hasParcelQr;
  const offTables = board?.off_tables ?? [];
  // At least one table can take orders?
  const tablesOn =
    accepting && (tables.length === 0 || tables.some((x) => !offTables.includes(x.id)));
  const allOpen = accepting && offTables.length === 0 && parcelOn;
  const allClosed = !tablesOn && !parcelOn;
  const mostlyOpen = tablesOn && parcelOn; // only some tables off
  const busy = tables.filter((x) => x.session).length;
  const billsAsked = tables.filter((x) => x.session?.status === 'bill_requested').length;
  const running = tables.reduce((sum, x) => sum + (x.session?.grand_total ?? 0), 0);

  return (
    <>
      {/* ---------- hero banner ---------- */}
      <section className="owner-hero relative mb-3 overflow-hidden rounded-[1.75rem] px-5 py-4 shadow-card md:mb-4 md:px-8 md:py-7">
        <span
          aria-hidden
          className="pointer-events-none absolute -left-10 -top-14 h-40 w-40 rounded-full border-[18px] border-white/20"
        />
        <LiveArt />
        <div className="relative flex flex-wrap items-end justify-between gap-4 md:pr-64 lg:pr-72">
          <div className="max-w-xl">
            <h1 className="text-2xl font-extrabold md:text-[2rem]">{t.liveTitle}</h1>
            <p className="mt-1 text-sm font-medium text-[#1b1b23]/80 md:text-[15px]">
              {t.heroLine}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {queue.length + parcelPending.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  document
                    .querySelector('[data-testid="order-inbox"]')
                    ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
                }
                className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#1b1b23] px-4 font-extrabold text-white shadow-card"
              >
                <span data-testid="pending-count">{queue.length + parcelPending.length}</span>{' '}
                {t.pendingOrders}
              </button>
            )}
            <button
              type="button"
              onClick={() => setSwitchOpen(true)}
              data-testid="shop-switch"
              className={`inline-flex min-h-12 items-center gap-2 rounded-2xl px-4 text-sm font-extrabold shadow-card ${
                allOpen || mostlyOpen
                  ? 'bg-white text-[#1e7a44]'
                  : allClosed
                    ? 'bg-[#a3251d] text-white'
                    : 'bg-white text-[#a3251d]'
              }`}
            >
              <span
                aria-hidden
                className={`h-2.5 w-2.5 rounded-full ${
                  allOpen || mostlyOpen ? 'bg-[#1e7a44]' : allClosed ? 'bg-white' : 'bg-[#a3251d]'
                }`}
              />
              {allOpen || mostlyOpen
                ? t.switchButtonOpen
                : allClosed
                  ? t.switchButtonClosed
                  : !tablesOn
                    ? t.switchTablesOff
                    : t.switchParcelOff}
              {offTables.length > 0 && tablesOn && (
                <span className="rounded-full bg-[#fde8e8] px-2 py-0.5 text-xs text-[#a3251d]">
                  {offTables.length} {t.tableOffBadge}
                </span>
              )}
            </button>
            {shiftOn ? (
              <span className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-white/90 px-4 text-sm font-extrabold text-[#1e7a44]">
                <span aria-hidden className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#1e7a44]" />
                {t.shiftOn}
                <button
                  type="button"
                  onClick={endShift}
                  className="ml-1 rounded-lg px-1.5 py-1 text-xs font-bold text-muted underline underline-offset-2 hover:text-ink"
                >
                  {t.endShift}
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void startShift()}
                className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-white px-5 font-extrabold text-[#1b1b23] shadow-card hover:bg-white/90"
              >
                <IconBell size={20} />
                {t.startShift}
              </button>
            )}
          </div>
        </div>
      </section>

      <ShopSwitchSheet
        open={switchOpen}
        accepting={accepting}
        parcelAccepting={parcelAccepting}
        hasParcelQr={hasParcelQr}
        parcelFeature={parcelFeature}
        onParcelChanged={setParcelAccepting}
        tables={tables}
        offTables={offTables}
        onClose={() => setSwitchOpen(false)}
        onChanged={load}
      />

      {(!online || loadError) && board && (
        <p
          role="status"
          className="mb-3 rounded-2xl bg-warning-soft p-3 text-base font-bold text-warning"
        >
          {t.ownerOfflineNote}
        </p>
      )}

      {cancelAlert && (
        <CancelAlert
          title={cancelAlert.title}
          body={cancelAlert.body}
          onDismiss={() => setCancelAlert(null)}
        />
      )}

      {/* ---------- order inbox: every waiting order, oldest first ---------- */}
      <KitchenBoard
        guestCancelled={guestCancelled}
        parcelCancels={parcelCancels}
        onParcelCancelAnswer={answerParcelCancel}
        orders={queue}
        meta={new Map((board?.pending_meta ?? []).map((m) => [m.id, m]))}
        cancels={cancels}
        kitchen={board?.kitchen ?? []}
        parcels={parcelsShown}
        now={now}
        soundOn={shiftOn}
        canDecideCancel={canDiscount}
        canPay={isOwner || staff.can_mark_paid}
        onAccept={(o) => void decide(o, 'accept', {})}
        onReject={(o) => openOrder(o.id, true)}
        onDetails={(o) => openOrder(o.id)}
        onCancelAnswer={answerCancel}
        onStartShift={() => void startShift()}
        onChanged={load}
      />

      {/* ---------- bills waiting at the counter ---------- */}
      {(board?.counter_bills ?? []).length > 0 && (
        <section
          aria-label={t.counterTitle}
          data-testid="counter-bills"
          className="mb-4 rounded-[1.75rem] border border-line/70 bg-surface p-3 shadow-card md:p-5"
        >
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-lg font-extrabold">
              💳 {t.counterTitle}{' '}
              <span className="rounded-full bg-warning-soft px-2.5 py-0.5 text-sm text-warning">
                {board!.counter_bills!.length}
              </span>
            </h2>
            <p className="text-sm text-muted">{t.counterHelp}</p>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {board!.counter_bills!.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setBillFor(c.id)}
                  className="flex min-h-16 w-full items-center justify-between gap-3 rounded-2xl bg-surface-2 px-4 text-left hover:bg-primary-soft"
                >
                  <span>
                    <span className="block font-extrabold">
                      {t.billNo} #{c.bill_no}
                    </span>
                    <span className="block text-sm text-muted">
                      {t.wasTable} {c.table_number} · {istTime(c.counter_at)}
                    </span>
                  </span>
                  <span className="text-lg font-extrabold tabular-nums">
                    {formatRupees(c.grand_total)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {/* no Parcel QR yet: one small nudge for the owner */}
      {isOwner && parcelFeature && !hasParcelQr && (
        <Link
          to="/owner/tables#parcel-qr"
          className="mb-4 flex items-center justify-between gap-3 rounded-2xl border-2 border-dashed border-[#d9d4fb] bg-[#f7f5ff] p-3 text-[#4b3fb0]"
        >
          <span>
            <span className="block font-extrabold">🛍 {t.parcelNoQrTitle}</span>
            <span className="block text-sm text-ink-2">{t.parcelNoQrBody}</span>
          </span>
          <span className="shrink-0 rounded-xl bg-[#4b3fb0] px-3 py-2 text-sm font-extrabold text-white">
            {t.parcelNoQrAction}
          </span>
        </Link>
      )}

      {/* ---------- guests calling staff ---------- */}
      {calls.length > 0 && <CallsPanel calls={calls} now={now} onAct={actOnCall} />}

      {/* ---------- stats ---------- */}
      {board && (
        <ul className="mb-4 grid grid-cols-2 gap-2.5 md:grid-cols-4 md:gap-4">
          <Stat
            icon={<IconBell size={20} />}
            bigIcon={<IconBell size={84} strokeWidth={2.2} />}
            tone="amber"
            label={t.statWaiting}
            value={String(queue.length)}
          />
          <Stat
            icon={<IconTable size={20} />}
            bigIcon={<IconTable size={84} strokeWidth={2.2} />}
            tone="green"
            label={t.statBusy}
            value={`${busy}/${tables.length}`}
            meter={tables.length ? busy / tables.length : 0}
          />
          <Stat
            icon={<IconWallet size={20} />}
            bigIcon={<IconWallet size={84} strokeWidth={2.2} />}
            tone="blue"
            label={t.statRunning}
            value={formatRupees(running)}
          />
          {isOwner ? (
            <Stat
              icon={<IconChart size={20} />}
              bigIcon={<IconChart size={84} strokeWidth={2.2} />}
              tone="coral"
              label={t.statToday}
              value={today ? formatRupees(Math.round(today.sales)) : '—'}
            />
          ) : (
            <Stat
              icon={<IconWallet size={20} />}
              bigIcon={<IconWallet size={84} strokeWidth={2.2} />}
              tone="coral"
              label={t.statBills}
              value={String(billsAsked)}
            />
          )}
        </ul>
      )}

      {!board ? (
        loadError ? (
          <ErrorState onRetry={() => void load()} />
        ) : (
          <SkeletonList rows={4} />
        )
      ) : board.tables.length === 0 ? (
        <EmptyState
          title={t.noTables}
          action={
            <Link to="/owner/tables" className="font-bold text-accent-text underline">
              {t.navTables}
            </Link>
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
          {/* ---------- tables ---------- */}
          <section
            aria-labelledby="tables-h"
            className="relative overflow-hidden rounded-[1.75rem] border border-line/70 bg-surface p-3 shadow-card md:p-5"
            style={{ backgroundImage: FLOOR, backgroundSize: '180px 180px' }}
          >
            <span
              aria-hidden
              className="pointer-events-none absolute -right-16 -top-20 h-48 w-48 rounded-full bg-primary-soft blur-2xl"
            />
            <div className="relative mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 id="tables-h" className="text-lg font-extrabold md:text-xl">
                {t.navTables}
              </h2>
              <ul aria-label={t.tableLegend} className="flex flex-wrap gap-x-3 gap-y-1">
                {(['free', 'pending', 'active', 'bill', 'closed'] as const).map((k) => (
                  <li key={k} className="flex items-center gap-1.5 text-xs font-bold text-muted">
                    <TableTop look={STATE_STYLE[k]} className="h-4 w-4" />
                    {STATE_STYLE[k].label}
                  </li>
                ))}
              </ul>
            </div>
            <ul
              className="relative grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] md:gap-3"
              aria-label={t.navTables}
            >
              {board.tables.map((tbl) => {
                const st = tableState(tbl, board.strict_mode);
                const style = STATE_STYLE[st];
                const firstPending = queue.find((o) => o.table_number === tbl.number);
                const syncing = waitingTargets.has(tbl.id);
                const calling = callingTables.has(tbl.id);
                const switchedOff = offTables.includes(tbl.id);
                const head = (
                  <span className="relative flex w-full flex-wrap items-start justify-between gap-1">
                    {calling && (
                      <span
                        className="absolute -right-1 -top-1 z-10 inline-flex items-center gap-1 rounded-full bg-[#1b1b23] py-0.5 pl-0.5 pr-2 text-[10px] font-extrabold text-white shadow-md"
                        data-testid={`calling-${tbl.number}`}
                      >
                        <span className="relative grid h-4 w-4 place-items-center">
                          <span
                            aria-hidden
                            className="guest-ring absolute inset-0 rounded-full bg-[#ffb21e]"
                          />
                          <span
                            aria-hidden
                            className="relative h-2 w-2 rounded-full bg-[#ffb21e]"
                          />
                        </span>
                        {t.callingBadge}
                      </span>
                    )}
                    <span
                      className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-lg font-extrabold ${style.num}`}
                    >
                      {tbl.number}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-extrabold uppercase leading-tight tracking-wide ${style.chip}`}
                    >
                      <span aria-hidden className={`h-1.5 w-1.5 rounded-full ${style.dot}`} />
                      {style.label}
                    </span>
                    {switchedOff && (
                      <span className="rounded-full bg-[#fde8e8] px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#a3251d]">
                        {t.tableOffBadge}
                      </span>
                    )}
                  </span>
                );
                return (
                  <li key={tbl.id}>
                    {tbl.session ? (
                      <button
                        type="button"
                        onClick={() =>
                          firstPending ? openOrder(firstPending.id) : setBillFor(tbl.session!.id)
                        }
                        aria-label={`${t.table} ${tbl.number}: ${firstPending ? t.newOrder : t.viewBill}`}
                        className={`relative isolate flex min-h-[10rem] w-full flex-col justify-between gap-1.5 overflow-hidden rounded-3xl p-2.5 text-left shadow-card transition-[box-shadow,translate] hover:-translate-y-0.5 hover:shadow-lg md:p-3 ${style.box}`}
                        data-testid={`table-${tbl.number}`}
                        data-state={st}
                      >
                        {head}
                        <TableTop
                          look={style}
                          className={`mx-auto h-11 w-11 md:h-14 md:w-14 ${st === 'pending' ? 'animate-[pulse_2s_ease-in-out_infinite]' : ''}`}
                        />
                        {paidWaiting.has(tbl.session.id) ? (
                          <span className="text-xs font-bold text-warning">
                            {t.paidWaitingSync}
                          </span>
                        ) : (
                          <span className="text-center text-lg font-extrabold tabular-nums">
                            {formatRupees(tbl.session.grand_total)}
                          </span>
                        )}
                      </button>
                    ) : (
                      <div
                        className={`relative isolate flex min-h-[10rem] flex-col justify-between gap-1.5 overflow-hidden rounded-3xl p-2.5 shadow-card md:p-3 ${style.box}`}
                        data-testid={`table-${tbl.number}`}
                        data-state={st}
                      >
                        {head}
                        <TableTop
                          look={style}
                          className={`mx-auto h-11 w-11 md:h-14 md:w-14 ${st === 'pending' ? 'animate-[pulse_2s_ease-in-out_infinite]' : ''}`}
                        />
                        {tbl.label && (
                          <span className="truncate text-center text-xs text-muted">
                            {tbl.label}
                          </span>
                        )}
                        {st === 'closed' && accepting && !switchedOff && (
                          <button
                            type="button"
                            disabled={syncing}
                            onClick={() =>
                              void enqueue(
                                'set_table_open',
                                { p_table_id: tbl.id, p_open: true },
                                tbl.id,
                                `${t.openTable} · ${t.table} ${tbl.number}`,
                              )
                            }
                            className="min-h-10 whitespace-nowrap rounded-xl bg-primary px-1.5 text-xs font-extrabold text-on-primary shadow-[0_6px_14px_-8px_rgb(255_178_30/0.9)] disabled:opacity-60"
                          >
                            {syncing ? t.waitingToSync : t.openTable}
                          </button>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>

          {/* ---------- right column: waiting orders + today ---------- */}
          <aside className="flex flex-col gap-4">
            <Card className="p-4">
              <h2 className="mb-2 text-base font-extrabold">{t.waitingPanel}</h2>
              {queue.length === 0 ? (
                <p className="py-3 text-sm text-muted">{t.noWaiting}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {queue.slice(0, 6).map((o) => {
                    const mins = Math.max(
                      0,
                      Math.floor((now - new Date(o.placed_at).getTime()) / 60000),
                    );
                    const total = o.items.reduce((sum, i) => sum + i.line_total, 0);
                    const qty = o.items.reduce((sum, i) => sum + i.qty, 0);
                    return (
                      <li key={o.id}>
                        <button
                          type="button"
                          onClick={() => openOrder(o.id)}
                          className="flex min-h-14 w-full items-center gap-3 rounded-2xl px-2 py-2 text-left hover:bg-surface-2"
                        >
                          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-primary-soft text-base font-extrabold text-accent-text">
                            {o.table_number}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[15px] font-bold">
                              {o.items.map((i) => i.name).join(', ')}
                            </span>
                            <span className="block text-xs text-muted">
                              {t.round} {o.round_no} · {qty} {t.itemsShort} · {mins} {t.minutes}
                            </span>
                          </span>
                          <span className="text-sm font-extrabold tabular-nums">
                            {formatRupees(total)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>

            {isOwner && today && today.hourly.length > 0 && (
              <Card className="p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-base font-extrabold">{t.todayHourly}</h2>
                  <Link to="/owner/analytics" className="text-sm font-bold text-accent-text">
                    {t.viewAll} ›
                  </Link>
                </div>
                <MiniHours hourly={today.hourly} />
              </Card>
            )}
          </aside>
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2 md:hidden">
        <Link
          className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-surface font-bold shadow-card"
          to="/owner/history"
        >
          {t.navHistory}
        </Link>
        <Link
          className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-surface font-bold shadow-card"
          to="/owner/analytics"
        >
          {t.navAnalytics}
        </Link>
      </div>

      {billFor && (
        <BillSheet
          sessionId={billFor}
          onClose={() => setBillFor(null)}
          freeTables={tables
            .filter((x) => !x.session)
            .map((x) => ({ id: x.id, number: x.number, label: x.label }))}
        />
      )}

      {current && (
        <OrderPopup
          key={current.id}
          order={current}
          position={queue.indexOf(current) + 1}
          total={queue.length}
          startRejecting={detail?.rejecting}
          onClose={() => setDetail(null)}
          onAccept={(remove) => {
            setDetail(null);
            void decide(current, 'accept', { remove });
          }}
          onReject={(reason) => {
            setDetail(null);
            void decide(current, 'reject', { reason });
          }}
          onBlock={() => {
            setDetail(null);
            void enqueue(
              'block_device',
              { p_order_id: current.id, p_reason: null },
              current.id,
              `${t.blockDevice} · ${t.table} ${current.table_number}`,
            );
          }}
        />
      )}
    </>
  );
}
