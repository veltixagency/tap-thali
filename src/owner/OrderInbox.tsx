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
      className="mb-4 rounded-[1.75rem] border border-line/70 bg-surface p-3 shadow-card md:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-lg font-extrabold md:text-xl">
          <span aria-hidden className="relative flex h-3 w-3">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ffb21e] opacity-70" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-[#ffb21e]" />
          </span>
          {t.inboxTitle}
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
        <ul className="mb-3 grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
          {cancels.map((c) => {
            const total = c.items.reduce((s, i) => s + i.line_total, 0);
            return (
              <li
                key={c.id}
                data-testid={`cancel-${c.id}`}
                className="rounded-3xl border-2 border-[#f2b8b5] bg-[#fff6f5] p-3.5"
              >
                <p className="text-xs font-extrabold uppercase tracking-wide text-danger">
                  {t.cancelAskTitle}
                </p>
                <p className="mt-1 text-base font-extrabold">
                  {t.table} {c.table_number}
                  {c.table_label ? ` (${c.table_label})` : ''} · {t.round} {c.round_no}
                </p>
                <p className="mt-1 text-sm text-ink-2">
                  {c.items.map((i) => `${i.qty} × ${i.name}`).join(', ')} ·{' '}
                  <b className="tabular-nums">{formatRupees(total)}</b>
                </p>
                {c.note && (
                  <p className="mt-1 text-sm">
                    <b>{t.noteFromCustomer}:</b> {c.note}
                  </p>
                )}
                <p className="mt-1 text-xs font-semibold text-muted">
                  {waitedMinutes(c.requested_at, now)} {t.minutes} · {t.cancelAskHelp}
                </p>
                {canDecideCancel ? (
                  <div className="mt-3 grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onCancelAnswer(c, false)}
                      className="min-h-12 rounded-2xl bg-surface font-extrabold shadow-sm"
                    >
                      {t.cancelKeep}
                    </button>
                    <button
                      type="button"
                      onClick={() => onCancelAnswer(c, true)}
                      className="min-h-12 rounded-2xl bg-danger font-extrabold text-white"
                    >
                      {t.cancelAllow}
                    </button>
                  </div>
                ) : (
                  <p className="mt-3 rounded-2xl bg-surface p-2.5 text-sm font-bold">
                    {t.cancelAskOwner}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {orders.length > 0 && (
        <ul className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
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

function InboxCard({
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
  const shown = o.items.slice(0, 4);
  const more = o.items.length - shown.length;

  return (
    <li
      data-testid={`inbox-${o.id}`}
      data-late={late ? 'yes' : 'no'}
      className={`inbox-card flex flex-col rounded-3xl border-2 p-3.5 ${
        late ? 'inbox-late border-danger bg-[#fff6f5]' : 'inbox-new border-[#ffb21e] bg-surface'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span
            className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl text-lg font-extrabold ${
              late ? 'bg-danger text-white' : 'bg-primary-soft text-accent-text'
            }`}
          >
            {o.table_number}
          </span>
          <span>
            <span className="block text-base font-extrabold leading-tight">
              {t.table} {o.table_number}
              {o.table_label ? ` (${o.table_label})` : ''}
            </span>
            <span className="block text-xs font-bold text-muted">
              #{rank} · {t.round} {o.round_no}
              {info ? ` · ${t.guestLabel} ${info.guest_no}` : ''}
            </span>
          </span>
        </div>
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-extrabold tabular-nums ${
            late ? 'bg-danger text-white' : 'bg-surface-2 text-ink'
          }`}
        >
          {mins < 1 ? t.justNow : `${mins} ${t.minutes}`}
        </span>
      </div>

      <ul className="mt-2.5 flex-1 text-sm">
        {shown.map((i) => (
          <li key={i.id} className="flex justify-between gap-2 py-0.5">
            <span className="min-w-0 truncate">
              <b>{i.qty} ×</b> {i.name}
              {i.modifiers.length > 0 && (
                <span className="text-muted"> + {i.modifiers.map((m) => m.name).join(', ')}</span>
              )}
            </span>
          </li>
        ))}
        {more > 0 && (
          <li className="text-xs font-bold text-muted">
            + {more} {t.moreItems}
          </li>
        )}
      </ul>

      {o.note && (
        <p className="mt-1 truncate text-sm">
          <b>{t.noteFromCustomer}:</b> {o.note}
        </p>
      )}
      {info?.new_phone && (
        <p className="mt-1.5 rounded-xl bg-[#fff3d6] px-2.5 py-1.5 text-xs font-extrabold text-[#8a5a00]">
          📱 {t.newPhoneBadge} · {t.newPhoneHelp}
        </p>
      )}
      {o.geo_status === 'far' && (
        <p className="mt-1.5 rounded-xl bg-[#fde8e8] px-2.5 py-1.5 text-xs font-extrabold text-[#a3251d]">
          ⚠ {t.locationFar}
          {o.geo_distance_m !== null ? ` · ${(o.geo_distance_m / 1000).toFixed(1)} km` : ''} ·{' '}
          {t.farCheck}
        </p>
      )}

      <div className="mt-2.5 flex items-center justify-between">
        <button
          type="button"
          onClick={onDetails}
          className="min-h-10 rounded-xl px-1 text-sm font-bold text-accent-text underline underline-offset-4"
        >
          {t.inboxDetails}
        </button>
        <span className="text-base font-extrabold tabular-nums">{formatRupees(total)}</span>
      </div>

      <div className="mt-2 grid grid-cols-[1fr_1.6fr] gap-2">
        <button
          type="button"
          onClick={onReject}
          className="min-h-12 rounded-2xl bg-surface-2 font-extrabold"
        >
          {t.reject}
        </button>
        <button
          type="button"
          onClick={onAccept}
          className="min-h-12 rounded-2xl bg-[#1e7a44] font-extrabold text-white shadow-sm"
        >
          ✓ {t.accept}
        </button>
      </div>
    </li>
  );
}
