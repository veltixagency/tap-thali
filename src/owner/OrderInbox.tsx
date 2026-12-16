import { reasonText, tableToken } from '../lib/cancel';
import { formatRupees } from '../lib/format';
import {
  isLate,
  LATE_AFTER_MIN,
  waitedMinutes,
  type CancelRequest,
  type PendingOrder,
} from '../lib/live';
import { t } from '../lib/strings';

/**
 * The order inbox: every waiting order as a card, oldest first.
 * - A waiting card glows until someone presses Accept or Reject.
 * - After 3 minutes it turns red so nobody forgets it.
 * - "Details" opens the full popup (remove finished items, block phone).
 * Cancel requests (guest wants to cancel an ACCEPTED order) show on top in their own row.
 */
export function OrderInbox({
  orders,
  meta,
  cancels,
  now,
  soundOn,
  canDecideCancel,
  onAccept,
  onReject,
  onDetails,
  onCancelAnswer,
  onStartShift,
}: {
  orders: PendingOrder[];
  /** order id → which phone (Guest 1, 2…) and whether it is new on that bill */
  meta?: Map<string, { guest_no: number; new_phone: boolean }>;
  cancels: CancelRequest[];
  now: number;
  soundOn: boolean;
  canDecideCancel: boolean;
  onAccept: (o: PendingOrder) => void;
  onReject: (o: PendingOrder) => void;
  onDetails: (o: PendingOrder) => void;
  onCancelAnswer: (c: CancelRequest, allow: boolean) => void;
  onStartShift: () => void;
}) {
  if (orders.length === 0 && cancels.length === 0) return null;
  const late = orders.filter((o) => isLate(o.placed_at, now)).length;

  return (
    <section
      aria-label={t.inboxTitle}
      data-testid="order-inbox"
      className="mb-4 rounded-[1.75rem] border-2 border-[#ffe3a3] bg-[#fffcf5] p-3 md:p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-extrabold md:text-xl">
          <span aria-hidden className="relative flex h-3 w-3">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-[4px] bg-[#ffb21e] opacity-70" />
            <span className="relative inline-flex h-3 w-3 rounded-[4px] bg-[#ffb21e]" />
          </span>
          {t.tableLane}
          {orders.length > 0 && (
            <span className="rounded-full bg-[#1b1b23] px-2.5 py-0.5 text-sm text-white">
              {orders.length}
            </span>
          )}
        </h2>
        <p className="text-sm font-semibold text-muted">
          {late > 0 ? (
            <span className="font-extrabold text-danger">
              {late} {t.inboxLate}
            </span>
          ) : (
            t.inboxHint
          )}
        </p>
      </div>

      {!soundOn && orders.length > 0 && (
        <button
          type="button"
          onClick={onStartShift}
          className="mb-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-warning-soft px-4 text-sm font-extrabold text-warning"
        >
          🔔 {t.inboxSoundOff}
        </button>
      )}

      {cancels.length > 0 && (
        <ul className="mb-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
          {cancels.map((c) => {
            return (
              <CancelCard
                key={c.id}
                c={c}
                now={now}
                canDecide={canDecideCancel}
                onAnswer={(allow) => onCancelAnswer(c, allow)}
              />
            );
          })}
        </ul>
      )}

      {orders.length > 0 && (
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {orders.map((o, idx) => (
            <InboxCard
              key={o.id}
              order={o}
              info={meta?.get(o.id)}
              rank={idx + 1}
              now={now}
              onAccept={() => onAccept(o)}
              onReject={() => onReject(o)}
              onDetails={() => onDetails(o)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

export function InboxCard({
  order: o,
  info,
  rank,
  now,
  onAccept,
  onReject,
  onDetails,
}: {
  order: PendingOrder;
  info?: { guest_no: number; new_phone: boolean };
  rank: number;
  now: number;
  onAccept: () => void;
  onReject: () => void;
  onDetails: () => void;
}) {
  const mins = waitedMinutes(o.placed_at, now);
  const late = mins >= LATE_AFTER_MIN;
  const total = o.items.reduce((s, i) => s + i.line_total, 0);
  const shown = o.items.slice(0, 3);
  const more = o.items.length - shown.length;

  return (
    <li
      data-testid={`inbox-${o.id}`}
      data-late={late ? 'yes' : 'no'}
      className={`inbox-card relative flex flex-col gap-2 overflow-hidden rounded-[1.1rem] py-3 pl-[1.1rem] pr-3 ${
        late ? 'inbox-late bg-[#fff6f5]' : 'inbox-new bg-surface'
      }`}
    >
      <span
        aria-hidden
        className={`absolute inset-y-0 left-0 w-1.5 ${late ? 'bg-danger' : 'bg-[#ffb21e]'}`}
      />
      <div className="flex items-center gap-2.5">
        <span
          className={`grid h-10 min-w-11 place-items-center rounded-xl px-1.5 text-[17px] font-extrabold ${
            late ? 'bg-danger text-white' : 'bg-[#ffb21e] text-[#1b1b23]'
          }`}
        >
          T{o.table_number}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-extrabold leading-tight">
            {t.table} {o.table_number}
            {o.table_label ? ` · ${o.table_label}` : ''}
          </p>
          <p className="truncate text-xs font-bold text-muted">
            #{rank} · {t.round} {o.round_no}
            {info ? ` · ${t.guestLabel} ${info.guest_no}` : ''}
            {o.customer_name ? ` · ${o.customer_name}` : ''}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-extrabold tabular-nums ${
            late ? 'bg-danger text-white' : 'bg-surface-2 text-ink'
          }`}
        >
          {mins < 1 ? t.justNow : `${mins}m`}
        </span>
      </div>

      <button
        type="button"
        onClick={onDetails}
        className="text-left text-[13.5px] leading-snug text-ink-2 hover:text-ink"
        aria-label={`${t.inboxDetails}: ${t.table} ${o.table_number}`}
      >
        <span className="line-clamp-2">
          {shown
            .map(
              (i) =>
                `${i.qty}× ${i.name}${i.modifiers.length ? ` (${i.modifiers.map((m) => m.name).join(', ')})` : ''}`,
            )
            .join(', ')}
          {more > 0 && (
            <span className="text-muted">
              {' '}
              +{more} {t.moreItems}
            </span>
          )}
        </span>
        {o.note && <span className="mt-0.5 block truncate text-xs text-muted">“{o.note}”</span>}
      </button>

      {(info?.new_phone || o.geo_status === 'far') && (
        <div className="flex flex-wrap gap-1.5">
          {info?.new_phone && (
            <span
              title={t.newPhoneHelp}
              className="rounded-full bg-[#fff3d6] px-2 py-0.5 text-[11.5px] font-extrabold text-[#8a5a00]"
            >
              📱 {t.newPhoneBadge}
            </span>
          )}
          {o.geo_status === 'far' && (
            <span className="rounded-full bg-[#fde8e8] px-2 py-0.5 text-[11.5px] font-extrabold text-[#a3251d]">
              📍 {t.locationFar}
              {o.geo_distance_m !== null ? ` ${(o.geo_distance_m / 1000).toFixed(1)} km` : ''}
            </span>
          )}
        </div>
      )}

      <div className="flex gap-2">
        <button
          type="button"
          onClick={onReject}
          aria-label={`${t.reject}: ${t.table} ${o.table_number}`}
          className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-surface-2 text-lg font-extrabold text-muted hover:text-danger"
        >
          ✕
        </button>
        <button
          type="button"
          onClick={onAccept}
          className="flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#1e7a44] text-[14px] font-extrabold text-white shadow-sm"
        >
          ✓ {t.accept} · <span className="tabular-nums">{formatRupees(total)}</span>
        </button>
      </div>
    </li>
  );
}

/** Guest asks to cancel an accepted round: Keep / Allow cancel. */
export function CancelCard({
  c,
  now,
  canDecide,
  onAnswer,
}: {
  c: CancelRequest;
  now: number;
  canDecide: boolean;
  onAnswer: (allow: boolean) => void;
}) {
  const total = c.items.reduce((s, i) => s + i.line_total, 0);
  return (
    <li
      data-testid={`cancel-${c.id}`}
      className="relative flex flex-col gap-2 overflow-hidden rounded-[1.1rem] bg-[#fff6f5] py-3 pl-[1.1rem] pr-3 shadow-card"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-danger" />
      <div className="flex items-center gap-2.5">
        <span className="grid h-10 min-w-11 place-items-center rounded-xl bg-[#fde8e8] px-1.5 text-[17px] font-extrabold text-[#a3251d]">
          T{c.table_number}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-extrabold leading-tight text-[#a3251d]">
            {t.cancelAskTitle}
          </p>
          <p className="truncate text-xs font-bold text-muted">
            {t.table} {c.table_number} · {t.round} {c.round_no}
            {tableToken(c.token_no) ? ` · ${tableToken(c.token_no)}` : ''} ·{' '}
            {waitedMinutes(c.requested_at, now)}m
          </p>
        </div>
      </div>
      <p className="line-clamp-2 text-[13.5px] leading-snug text-ink-2">
        {c.items.map((i) => `${i.qty}× ${i.name}`).join(', ')} ·{' '}
        <b className="tabular-nums">{formatRupees(total)}</b>
      </p>
      {(c.reason || c.note) && (
        <p className="rounded-xl bg-surface px-2.5 py-1.5 text-[13px] font-bold text-[#a3251d]">
          {t.cancelReasonLabel}: {reasonText(c.reason, c.note)}
        </p>
      )}
      {canDecide ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => onAnswer(false)}
            className="min-h-11 rounded-xl bg-surface font-extrabold shadow-sm"
          >
            {t.cancelKeep}
          </button>
          <button
            type="button"
            onClick={() => onAnswer(true)}
            className="min-h-11 rounded-xl bg-danger font-extrabold text-white"
          >
            {t.cancelAllow}
          </button>
        </div>
      ) : (
        <p className="rounded-xl bg-surface p-2 text-sm font-bold">{t.cancelAskOwner}</p>
      )}
    </li>
  );
}
