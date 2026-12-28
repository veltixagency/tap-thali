import { tableToken } from '../lib/cancel';
import { GuestCancelledCard, ParcelCancelCard } from './CancelCards';
import { useState, type ReactNode } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import {
  isLate,
  waitedMinutes,
  type CancelRequest,
  type GuestCancelled,
  type KitchenRound,
  type ParcelCancelRequest,
  type PendingOrder,
} from '../lib/live';
import {
  isPayAtPickup,
  parcelCookItems,
  parcelDecide,
  parcelBlockPhone,
  parcelPaid,
  parcelStage,
  parcelStatus,
  type Parcel,
  type ParcelRound,
} from '../lib/parcel';
import { t } from '../lib/strings';
import { parcelTickets, tableTicket, type KotTicket } from '../lib/kot';
import { IconPrint, useToast } from '../ui';
import { useKot } from './kot';
import { CancelCard, InboxCard } from './OrderInbox';

/*
 * Option C — kitchen board. Every order moves left → right:
 *   🔔 New  →  💳 To pay (parcels only)  →  🍳 Preparing  →  ✅ Ready (parcels)
 * "Pay at pickup" parcels skip To pay: they cook first and are paid on the Ready card.
 * Yellow strip = table, purple = parcel, red = late / cancel, green = ready.
 */

type Meta = Map<string, { guest_no: number; new_phone: boolean }>;

/** Customer left without paying: close the parcel, and block the phone if asked. */
async function closeLeft(parcelId: string, block: boolean) {
  await parcelStatus(parcelId, 'closed');
  if (block) await parcelBlockPhone(parcelId, t.parcelCustomerLeft);
}
const leftToast = (tokenNo: number, block: boolean) =>
  `P-${tokenNo} · ${t.parcelClosed}${block ? ` · ${t.parcelPhoneBlocked}` : ''}`;

export function KitchenBoard({
  orders,
  meta,
  cancels,
  kitchen,
  parcels,
  now,
  soundOn,
  canDecideCancel,
  canPay,
  onAccept,
  onReject,
  onDetails,
  onCancelAnswer,
  onStartShift,
  onChanged,
  guestCancelled = [],
  parcelCancels = [],
  onParcelCancelAnswer,
}: {
  /** Guests who cancelled in the last 10 minutes (red cards: don't make it). */
  guestCancelled?: GuestCancelled[];
  /** Parcel guests asking to cancel an accepted order. */
  parcelCancels?: ParcelCancelRequest[];
  onParcelCancelAnswer?: (c: ParcelCancelRequest, allow: boolean) => Promise<void>;
  orders: PendingOrder[];
  meta: Meta;
  cancels: CancelRequest[];
  kitchen: KitchenRound[];
  parcels: Parcel[];
  now: number;
  soundOn: boolean;
  canDecideCancel: boolean;
  canPay: boolean;
  onAccept: (o: PendingOrder) => void;
  onReject: (o: PendingOrder) => void;
  onDetails: (o: PendingOrder) => void;
  onCancelAnswer: (c: CancelRequest, allow: boolean) => void;
  onStartShift: () => void;
  onChanged: () => Promise<void> | void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try {
      await fn();
      await onChanged();
      if (done) toast.show(done);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  // parcel buckets
  const newParcels: { p: Parcel; r: ParcelRound }[] = [];
  const toPay: { p: Parcel; r: ParcelRound }[] = [];
  const preparing: Parcel[] = [];
  const ready: Parcel[] = [];
  for (const p of parcels) {
    const pending = p.rounds.find((r) => r.status === 'pending');
    const accepted = p.rounds.find((r) => r.status === 'accepted');
    if (pending) newParcels.push({ p, r: pending });
    const pickup = isPayAtPickup(p);
    if (accepted && !pickup) toPay.push({ p, r: accepted });
    const stage = parcelStage(p);
    if (p.status === 'ready') ready.push(p);
    else if (
      pickup
        ? Boolean(accepted) || p.paid_total > 0
        : p.paid_total > 0 && (stage === 'preparing' || pending || accepted)
    )
      preparing.push(p);
  }
  newParcels.sort((a, b) => a.r.placed_at.localeCompare(b.r.placed_at));

  const total =
    orders.length +
    cancels.length +
    guestCancelled.length +
    parcelCancels.length +
    newParcels.length +
    toPay.length +
    kitchen.length +
    preparing.length +
    ready.length;
  if (total === 0) return null;
  const newCount =
    orders.length +
    cancels.length +
    parcelCancels.length +
    guestCancelled.length +
    newParcels.length;

  return (
    <section
      aria-label={t.boardTitle}
      data-testid="order-inbox"
      className="mb-4 rounded-[1.75rem] border border-line/70 bg-surface p-3 shadow-card md:p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-extrabold">
          {newCount > 0 && (
            <span aria-hidden className="relative flex h-3 w-3">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ffb21e] opacity-70" />
              <span className="relative inline-flex h-3 w-3 rounded-full bg-[#ffb21e]" />
            </span>
          )}
          {t.boardTitle}
        </h2>
        <div className="flex flex-wrap items-center gap-2 text-xs font-extrabold">
          <AutoPrintSwitch />
          <span className="rounded-full bg-[#fff3d6] px-2.5 py-1 text-[#8a5a00]">
            ▌ {t.legendTable}
          </span>
          <span className="rounded-full bg-[#eeebfd] px-2.5 py-1 text-[#4b3fb0]">
            ▌ {t.legendParcel}
          </span>
        </div>
      </div>

      {!soundOn && newCount > 0 && (
        <button
          type="button"
          onClick={onStartShift}
          className="mb-3 flex min-h-11 w-full items-center justify-center gap-2 rounded-2xl bg-warning-soft px-4 text-sm font-extrabold text-warning"
        >
          🔔 {t.inboxSoundOff}
        </button>
      )}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {/* ---------- 1. New ---------- */}
        <Column icon="🔔" title={t.colNew} count={newCount} tone="bg-[#fff3d6] text-[#8a5a00]">
          {guestCancelled.map((c) => (
            <GuestCancelledCard key={c.id} c={c} now={now} />
          ))}
          {parcelCancels.map((c) => (
            <ParcelCancelCard
              key={c.id}
              c={c}
              now={now}
              canDecide={canDecideCancel}
              busy={busy === `pc:${c.id}`}
              onAnswer={(allow) =>
                void run(
                  `pc:${c.id}`,
                  () => onParcelCancelAnswer?.(c, allow) ?? Promise.resolve(),
                  `P-${c.token_no} · ${allow ? t.cancelAllow : t.cancelKeep}`,
                )
              }
            />
          ))}
          {cancels.map((c) => (
            <CancelCard
              key={c.id}
              c={c}
              now={now}
              canDecide={canDecideCancel}
              onAnswer={(allow) => onCancelAnswer(c, allow)}
            />
          ))}
          {merged(orders, newParcels).map((x, i) =>
            x.kind === 'table' ? (
              <InboxCard
                key={x.o.id}
                order={x.o}
                info={meta.get(x.o.id)}
                rank={i + 1}
                now={now}
                onAccept={() => onAccept(x.o)}
                onReject={() => onReject(x.o)}
                onDetails={() => onDetails(x.o)}
              />
            ) : (
              <ParcelShell key={x.r.id} p={x.p} tone="new" now={now} placedAt={x.r.placed_at}>
                <p className="text-xs font-extrabold text-[#4b3fb0]">
                  {x.p.paid_total > 0
                    ? `+ ${t.parcelAddOn} · ${t.round} ${x.r.round_no}`
                    : t.parcelNew}
                </p>
                <Items items={x.r.items} note={x.r.note} />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy !== null}
                    aria-label={`${t.reject}: P-${x.p.token_no}`}
                    onClick={() =>
                      void run(x.r.id, () => parcelDecide(x.r.id, false, t.parcelRejectReason))
                    }
                    className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-surface-2 text-lg font-extrabold text-muted hover:text-danger disabled:opacity-60"
                  >
                    ✕
                  </button>
                  <Action
                    busy={busy === x.r.id}
                    disabled={busy !== null}
                    className="bg-[#4b3fb0]"
                    onClick={() => void run(x.r.id, () => parcelDecide(x.r.id, true))}
                  >
                    ✓ {t.accept} · {formatRupees(x.r.total)}
                  </Action>
                </div>
              </ParcelShell>
            ),
          )}
        </Column>

        {/* ---------- 2. To pay (parcels) ---------- */}
        <Column
          icon="💳"
          title={t.colToPay}
          count={toPay.length}
          tone="bg-[#fff3d6] text-[#8a5a00]"
        >
          {toPay.length === 0 && <p className="px-1 text-xs text-muted">{t.colToPayEmpty}</p>}
          {toPay.map(({ p, r }) => (
            <PayCard
              key={r.id}
              p={p}
              r={r}
              canPay={canPay}
              busy={busy === r.id}
              disabled={busy !== null}
              onPaid={(token, method) =>
                void run(r.id, () => parcelPaid(r.id, token, method), `P-${p.token_no} · ${t.paid}`)
              }
              onLeft={(block) =>
                void run(r.id, () => closeLeft(p.id, block), leftToast(p.token_no, block))
              }
            />
          ))}
        </Column>

        {/* ---------- 3. Preparing ---------- */}
        <Column
          icon="🍳"
          title={t.colPreparing}
          count={kitchen.length + preparing.length}
          tone="bg-[#eeebfd] text-[#4b3fb0]"
        >
          {kitchen.map((k) => (
            <div
              key={k.id}
              className="relative flex flex-col gap-2 overflow-hidden rounded-[1.1rem] bg-surface py-3 pl-[1.1rem] pr-3 shadow-card"
            >
              <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-[#ffb21e]" />
              <Head
                badge={`T${k.table_number}`}
                badgeClass="bg-[#ffb21e] text-[#1b1b23]"
                title={`${t.table} ${k.table_number}`}
                sub={`${t.round} ${k.round_no}${k.customer_name ? ` · ${k.customer_name}` : ''}`}
                time={`${waitedMinutes(k.decided_at, now)}m`}
              />
              {tableToken(k.token_no) && (
                <p
                  data-testid="kitchen-token"
                  className="flex items-center justify-between rounded-xl bg-[#1b1b23] px-3 py-1.5 text-white"
                >
                  <span className="text-xs font-extrabold uppercase tracking-wide text-[#ffb27a]">
                    {t.tokenForWaiter}
                  </span>
                  <span className="text-lg font-extrabold tracking-wide">
                    {tableToken(k.token_no)}
                  </span>
                </p>
              )}
              <Items items={k.items} note={k.note} />
              <TicketButton tickets={[tableTicket(k)]} label={`T${k.table_number}`} />
              <Action
                busy={busy === k.id}
                disabled={busy !== null}
                className="bg-[#1b1b23]"
                onClick={() =>
                  void run(k.id, () => api.markServed(k.id), `T${k.table_number} · ${t.served}`)
                }
              >
                🍽 {t.markServed2}
              </Action>
            </div>
          ))}
          {preparing.map((p) => {
            const pickup = isPayAtPickup(p);
            const waiting = p.rounds.some(
              (r) => r.status === 'pending' || (!pickup && r.status === 'accepted'),
            );
            return (
              <ParcelShell key={p.id} p={p} tone="prep" now={now} placedAt={p.created_at}>
                {pickup && p.due > 0 ? (
                  <p className="text-xs font-extrabold text-[#8a5a00]">
                    {t.parcelPayAtPickup} · {t.parcelUnpaid} {formatRupees(p.due)}
                  </p>
                ) : (
                  <p className="text-xs font-extrabold text-[#1e7a44]">
                    {t.paid} {formatRupees(p.paid_total)}
                  </p>
                )}
                <Items items={parcelCookItems(p)} />
                <TicketButton tickets={parcelTickets(p)} label={`P-${p.token_no}`} />
                {waiting ? (
                  <p className="rounded-xl bg-[#f7f5ff] p-2 text-xs font-bold text-[#4b3fb0]">
                    {t.parcelAddOnWaiting}
                  </p>
                ) : (
                  <Action
                    busy={busy === p.id}
                    disabled={busy !== null}
                    className="bg-[#1b1b23]"
                    onClick={() =>
                      void run(
                        p.id,
                        () => parcelStatus(p.id, 'ready'),
                        `P-${p.token_no} · ${t.ready}`,
                      )
                    }
                  >
                    🔔 {t.markReady}
                  </Action>
                )}
              </ParcelShell>
            );
          })}
        </Column>

        {/* ---------- 4. Ready ---------- */}
        <Column
          icon="✅"
          title={t.colReady}
          count={ready.length}
          tone="bg-[#e3f4ea] text-[#1e7a44]"
        >
          {ready.length === 0 && <p className="px-1 text-xs text-muted">{t.colReadyEmpty}</p>}
          {ready.map((p) => {
            // pay at pickup: take the money on this card first, then hand over
            const unpaid = isPayAtPickup(p)
              ? p.rounds.find((r) => r.status === 'accepted')
              : undefined;
            if (unpaid)
              return (
                <PayCard
                  key={unpaid.id}
                  p={p}
                  r={unpaid}
                  ready
                  canPay={canPay}
                  busy={busy === unpaid.id}
                  disabled={busy !== null}
                  onPaid={(token, method) =>
                    void run(
                      unpaid.id,
                      () => parcelPaid(unpaid.id, token, method),
                      `P-${p.token_no} · ${t.paid}`,
                    )
                  }
                  onLeft={(block) =>
                    void run(unpaid.id, () => closeLeft(p.id, block), leftToast(p.token_no, block))
                  }
                />
              );
            return (
              <ParcelShell
                key={p.id}
                p={p}
                tone="ready"
                now={now}
                placedAt={p.ready_at ?? p.created_at}
              >
                <p className="text-sm font-extrabold text-[#1e7a44]">
                  {t.callToken} {p.token_no}
                </p>
                <Items items={parcelCookItems(p)} />
                <Action
                  busy={busy === p.id}
                  disabled={busy !== null}
                  className="bg-[#1e7a44]"
                  onClick={() =>
                    void run(
                      p.id,
                      () => parcelStatus(p.id, 'handed'),
                      `P-${p.token_no} · ${t.handedOver}`,
                    )
                  }
                >
                  ✓ {t.handedOver}
                </Action>
              </ParcelShell>
            );
          })}
        </Column>
      </div>
    </section>
  );
}

/** Kitchen ticket: print, or print again (marked REPRINT). Hidden when the admin switched it off. */
function TicketButton({ tickets, label }: { tickets: KotTicket[]; label: string }) {
  const { enabled, sent, print } = useKot();
  if (!enabled || tickets.length === 0) return null;
  const fresh = tickets.filter((x) => sent(x.key) === 0);
  const again = fresh.length === 0;
  return (
    <div className="flex items-center justify-between gap-2">
      <span
        data-testid={`kot-status-${label}`}
        className="flex min-w-0 items-center gap-1 text-xs font-extrabold text-success"
      >
        {again && <>✓ {t.kotSent}</>}
      </span>
      <button
        type="button"
        onClick={() => print(again ? tickets : fresh)}
        aria-label={`${again ? t.kotPrintAgain : t.kotPrint}: ${label}`}
        className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl border-2 border-line bg-surface px-3 text-[13px] font-extrabold text-ink hover:border-ink"
      >
        <IconPrint size={16} />
        {again ? t.kotPrintAgain : t.kotPrint}
      </button>
    </div>
  );
}

/** Quick switch for the device with the printer (same setting as in Settings). */
function AutoPrintSwitch() {
  const { enabled, settings, change } = useKot();
  if (!enabled) return null;
  return (
    <button
      type="button"
      role="switch"
      aria-checked={settings.auto}
      onClick={() => change({ auto: !settings.auto })}
      className={`inline-flex min-h-11 items-center gap-2 rounded-full border-2 px-3 ${
        settings.auto ? 'border-success text-success' : 'border-line text-muted'
      }`}
    >
      <IconPrint size={16} />
      {t.kotAutoShort}
      <span
        aria-hidden
        className={`relative h-5 w-9 rounded-full ${settings.auto ? 'bg-success' : 'bg-muted/45'}`}
      >
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-[left] ${settings.auto ? 'left-[1.125rem]' : 'left-0.5'}`}
        />
      </span>
    </button>
  );
}

/** New column: table orders and parcel orders together, oldest first. */
function merged(orders: PendingOrder[], parcels: { p: Parcel; r: ParcelRound }[]) {
  type X =
    | { kind: 'table'; o: PendingOrder; at: string }
    | { kind: 'parcel'; p: Parcel; r: ParcelRound; at: string };
  const list: X[] = [
    ...orders.map((o) => ({ kind: 'table' as const, o, at: o.placed_at })),
    ...parcels.map(({ p, r }) => ({ kind: 'parcel' as const, p, r, at: r.placed_at })),
  ];
  return list.sort((a, b) => a.at.localeCompare(b.at));
}

function Column({
  icon,
  title,
  count,
  tone,
  children,
}: {
  icon: string;
  title: string;
  count: number;
  tone: string;
  children: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2.5">
      <div
        className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-extrabold ${tone}`}
      >
        <span aria-hidden>{icon}</span>
        {title}
        <span className="ml-auto rounded-full bg-white/80 px-2 py-0.5 text-xs">{count}</span>
      </div>
      <ul className="m-0 flex list-none flex-col gap-2.5 p-0">{children}</ul>
    </div>
  );
}

function Head({
  badge,
  badgeClass,
  title,
  sub,
  time,
  timeClass = 'bg-surface-2 text-ink',
}: {
  badge: string;
  badgeClass: string;
  title: string;
  sub: string;
  time?: string;
  timeClass?: string;
}) {
  return (
    <div className="flex items-center gap-2.5">
      <span
        className={`grid h-10 min-w-11 place-items-center rounded-xl px-1.5 text-[16px] font-extrabold ${badgeClass}`}
      >
        {badge}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] font-extrabold leading-tight">{title}</p>
        <p className="truncate text-xs font-bold text-muted">{sub}</p>
      </div>
      {time && (
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-extrabold tabular-nums ${timeClass}`}
        >
          {time}
        </span>
      )}
    </div>
  );
}

function Items({
  items,
  note,
}: {
  items: { name: string; qty: number; modifiers?: { name: string }[] }[];
  note?: string | null;
}) {
  const shown = items.slice(0, 3);
  const more = items.length - shown.length;
  return (
    <p className="text-[13.5px] leading-snug text-ink-2">
      <span className="line-clamp-2">
        {shown
          .map(
            (i) =>
              `${i.qty}× ${i.name}${i.modifiers?.length ? ` (${i.modifiers.map((m) => m.name).join(', ')})` : ''}`,
          )
          .join(', ')}
        {more > 0 && (
          <span className="text-muted">
            {' '}
            +{more} {t.moreItems}
          </span>
        )}
      </span>
      {note && <span className="mt-0.5 block truncate text-xs text-muted">“{note}”</span>}
    </p>
  );
}

function Action({
  children,
  className,
  busy,
  disabled,
  onClick,
}: {
  children: ReactNode;
  className: string;
  busy: boolean;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl px-2 text-[14px] font-extrabold text-white shadow-sm disabled:opacity-70 ${className}`}
    >
      {busy ? '…' : children}
    </button>
  );
}

/** Purple parcel card frame: strip, token badge, name, timer. */
function ParcelShell({
  p,
  tone,
  now,
  placedAt,
  children,
}: {
  p: Parcel;
  tone: 'new' | 'pay' | 'prep' | 'ready';
  now: number;
  placedAt: string;
  children: ReactNode;
}) {
  const late = tone === 'new' && isLate(placedAt, now);
  const strip =
    tone === 'ready'
      ? 'bg-[#1e7a44]'
      : tone === 'pay'
        ? 'bg-[#ffb21e]'
        : late
          ? 'bg-danger'
          : 'bg-[#6d4aff]';
  const bg =
    tone === 'ready'
      ? 'bg-[#f3fbf6]'
      : tone === 'pay'
        ? 'bg-[#fffbf0]'
        : late
          ? 'bg-[#fff6f5]'
          : 'bg-surface';
  return (
    <li
      data-testid={`parcel-${p.token_no}-${tone}`}
      className={`relative flex flex-col gap-2 overflow-hidden rounded-[1.1rem] py-3 pl-[1.1rem] pr-3 shadow-card ${bg} ${
        tone === 'new' ? (late ? 'inbox-late' : 'parcel-new') : ''
      }`}
    >
      <span aria-hidden className={`absolute inset-y-0 left-0 w-1.5 ${strip}`} />
      <Head
        badge={`P-${p.token_no}`}
        badgeClass={tone === 'ready' ? 'bg-[#1e7a44] text-white' : 'bg-[#6d4aff] text-white'}
        title={`🛍 ${t.legendParcel}`}
        sub={p.customer_name ? p.customer_name : t.parcelNoName}
        time={`${waitedMinutes(placedAt, now)}m`}
        timeClass={late ? 'bg-danger text-white' : 'bg-surface-2 text-ink'}
      />
      {children}
    </li>
  );
}

/** To pay: choose method, type the customer's token, then Paid. */
function PayCard({
  p,
  r,
  canPay,
  busy,
  disabled,
  onPaid,
  onLeft,
  ready = false,
}: {
  p: Parcel;
  r: ParcelRound;
  /** Pay-at-pickup parcel that is ready: collect at the counter, then hand over. */
  ready?: boolean;
  canPay: boolean;
  busy: boolean;
  disabled: boolean;
  onPaid: (token: number, method: 'upi' | 'cash' | 'card') => void;
  onLeft: (block: boolean) => void;
}) {
  const [leaving, setLeaving] = useState(false);
  const [block, setBlock] = useState(true);
  const [method, setMethod] = useState<'upi' | 'cash' | 'card'>('upi');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const methods: { id: 'upi' | 'cash' | 'card'; label: string }[] = [
    { id: 'upi', label: 'UPI' },
    { id: 'cash', label: t.cash },
    { id: 'card', label: t.card },
  ];
  function submit() {
    if (Number(token) !== p.token_no) {
      setError(t.tokenWrong);
      return;
    }
    setError(null);
    onPaid(p.token_no, method);
  }
  return (
    <ParcelShell
      p={p}
      tone={ready ? 'ready' : 'pay'}
      now={Date.now()}
      placedAt={ready ? (p.ready_at ?? r.placed_at) : r.placed_at}
    >
      {ready && (
        <p className="text-sm font-extrabold text-[#1e7a44]">
          {t.callToken} {p.token_no} · {t.parcelCollectAtPickup}
        </p>
      )}
      <p className="text-sm font-extrabold">
        {t.collect} <span className="tabular-nums">{formatRupees(r.total)}</span>
        {p.paid_total > 0 && <span className="text-xs text-[#4b3fb0]"> · {t.parcelAddOn}</span>}
      </p>
      <Items items={r.items} />
      {canPay ? (
        <>
          <div className="flex gap-1.5" role="radiogroup" aria-label={t.payMethod}>
            {methods.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={method === m.id}
                onClick={() => setMethod(m.id)}
                className={`min-h-9 rounded-full px-3 text-xs font-extrabold ${
                  method === m.id ? 'bg-[#1b1b23] text-white' : 'bg-surface-2 text-ink'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input
              inputMode="numeric"
              value={token}
              onChange={(e) => {
                setToken(e.target.value.replace(/\D/g, '').slice(0, 4));
                setError(null);
              }}
              placeholder={t.tokenPlaceholder}
              aria-label={`${t.tokenPlaceholder} P-${p.token_no}`}
              className="h-11 w-24 rounded-xl border-2 border-[#6d4aff] bg-surface px-3 text-base font-extrabold tracking-widest outline-none"
            />
            <button
              type="submit"
              disabled={disabled}
              className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-[#1e7a44] text-[14px] font-extrabold text-white disabled:opacity-70"
            >
              {busy ? '…' : `✓ ${t.paid}`}
            </button>
          </form>
          {error && (
            <p role="alert" className="text-xs font-extrabold text-danger">
              {error}
            </p>
          )}
          {leaving ? (
            <div
              data-testid={`parcel-left-${p.token_no}`}
              className="flex flex-col gap-2 rounded-2xl border-2 border-[#f2b8b5] bg-[#fff6f5] p-2.5"
            >
              <p className="text-sm font-extrabold">{t.parcelLeftTitle}</p>
              <p className="text-xs text-ink-2">{t.parcelLeftHelp}</p>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-surface px-2.5 text-xs font-bold">
                <input
                  type="checkbox"
                  checked={block}
                  onChange={(e) => setBlock(e.target.checked)}
                  className="h-5 w-5 shrink-0 accent-[var(--accent-ui)]"
                />
                {t.parcelLeftBlock}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setLeaving(false)}
                  disabled={disabled}
                  className="min-h-11 rounded-xl bg-surface text-xs font-extrabold text-ink"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => onLeft(block)}
                  disabled={disabled}
                  className="min-h-11 rounded-xl bg-[#a3251d] text-xs font-extrabold text-white disabled:opacity-70"
                >
                  {busy ? '…' : t.parcelLeftConfirm}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setLeaving(true)}
              disabled={disabled}
              className="self-start text-xs font-bold text-muted underline underline-offset-2"
            >
              {t.parcelCustomerLeft}
            </button>
          )}
        </>
      ) : (
        <p className="rounded-xl bg-surface-2 p-2 text-xs font-bold">{t.noMoneyRights}</p>
      )}
    </ParcelShell>
  );
}
