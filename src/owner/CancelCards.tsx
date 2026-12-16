import { reasonText } from '../lib/cancel';
import { formatRupees } from '../lib/format';
import {
  CANCELLED_SHOW_MIN,
  waitedMinutes,
  type GuestCancelled,
  type ParcelCancelRequest,
} from '../lib/live';
import { t } from '../lib/strings';

const itemsText = (items: { name: string; qty: number }[]) =>
  items.map((i) => `${i.qty}× ${i.name}`).join(', ');

/** Red card: a guest cancelled. Stays 10 minutes so the kitchen does not make it. */
export function GuestCancelledCard({ c, now }: { c: GuestCancelled; now: number }) {
  const left = Math.max(0, CANCELLED_SHOW_MIN - waitedMinutes(c.at, now));
  const isParcel = c.kind === 'parcel';
  return (
    <li
      data-testid={`guest-cancelled-${c.id}`}
      className="relative flex flex-col gap-2 overflow-hidden rounded-[1.1rem] border-2 border-dashed border-[#e8b4b0] bg-[#fff6f5] py-3 pl-[1.1rem] pr-3"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-danger" />
      <div className="flex items-center gap-2.5">
        <span
          className={`grid h-10 min-w-11 place-items-center rounded-xl px-1.5 text-[16px] font-extrabold line-through ${
            isParcel ? 'bg-[#eeebfd] text-[#4b3fb0]' : 'bg-[#fde8e8] text-[#a3251d]'
          }`}
        >
          {isParcel ? `P-${c.token_no}` : `T${c.table_number}`}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-extrabold leading-tight">
            {isParcel ? `${t.parcelToken} ${c.token_no}` : `${t.table} ${c.table_number}`} ·{' '}
            {t.round} {c.round_no}
          </p>
          <p className="truncate text-xs font-bold text-muted">
            {c.customer_name ?? ''}
            {c.customer_name ? ' · ' : ''}
            {formatRupees(c.total)}
          </p>
        </div>
      </div>
      <span className="self-start rounded-full bg-danger px-2.5 py-1 text-[11px] font-extrabold tracking-wide text-white">
        {t.cancelledByGuest}
      </span>
      <p className="line-clamp-2 text-[13.5px] leading-snug text-muted line-through">
        {itemsText(c.items)}
      </p>
      <p className="rounded-xl bg-surface px-2.5 py-1.5 text-[13px] font-bold text-[#a3251d]">
        {t.cancelReasonLabel}: {reasonText(c.reason, c.note)}
      </p>
      <p className="text-xs font-extrabold text-[#a3251d]">
        {t.cancelDontMake} {left} {t.cancelMinLeft}
      </p>
    </li>
  );
}

/** A parcel guest asks to cancel an accepted, unpaid order: staff allow or keep. */
export function ParcelCancelCard({
  c,
  now,
  canDecide,
  busy,
  onAnswer,
}: {
  c: ParcelCancelRequest;
  now: number;
  canDecide: boolean;
  busy: boolean;
  onAnswer: (allow: boolean) => void;
}) {
  return (
    <li
      data-testid={`parcel-cancel-${c.id}`}
      className="relative flex flex-col gap-2 overflow-hidden rounded-[1.1rem] bg-[#fff6f5] py-3 pl-[1.1rem] pr-3 shadow-card"
    >
      <span aria-hidden className="absolute inset-y-0 left-0 w-1.5 bg-danger" />
      <div className="flex items-center gap-2.5">
        <span className="grid h-10 min-w-11 place-items-center rounded-xl bg-[#eeebfd] px-1.5 text-[16px] font-extrabold text-[#4b3fb0]">
          P-{c.token_no}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-extrabold leading-tight text-[#a3251d]">
            {t.cancelAskTitle}
          </p>
          <p className="truncate text-xs font-bold text-muted">
            {t.parcelToken} {c.token_no}
            {c.customer_name ? ` · ${c.customer_name}` : ''} · {waitedMinutes(c.requested_at, now)}m
          </p>
        </div>
      </div>
      <p className="line-clamp-2 text-[13.5px] leading-snug text-ink-2">
        {itemsText(c.items)} · <b className="tabular-nums">{formatRupees(c.total)}</b>
      </p>
      <p className="rounded-xl bg-surface px-2.5 py-1.5 text-[13px] font-bold text-[#a3251d]">
        {t.cancelReasonLabel}: {reasonText(c.reason, c.note)}
      </p>
      {canDecide ? (
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => onAnswer(false)}
            className="min-h-11 rounded-xl bg-surface font-extrabold shadow-sm disabled:opacity-60"
          >
            {t.cancelKeep}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onAnswer(true)}
            className="min-h-11 rounded-xl bg-danger font-extrabold text-white disabled:opacity-60"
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

/** Top banner when a guest cancels or asks to cancel (until "Got it"). */
export function CancelAlert({
  title,
  body,
  onDismiss,
}: {
  title: string;
  body: string;
  onDismiss: () => void;
}) {
  return (
    <div
      role="alert"
      data-testid="cancel-alert"
      className="mb-3 flex items-center gap-3 rounded-2xl border-2 border-danger bg-[#fff6f5] p-3 shadow-card"
    >
      <span
        aria-hidden
        className="grid size-11 shrink-0 place-items-center rounded-xl bg-danger text-xl text-white"
      >
        🔔
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-extrabold text-[#a3251d]">{title}</p>
        <p className="text-sm font-semibold text-ink-2">{body}</p>
      </div>
      <button
        type="button"
        onClick={onDismiss}
        className="min-h-11 shrink-0 rounded-xl bg-[#1b1b23] px-4 text-sm font-extrabold text-white"
      >
        {t.gotIt}
      </button>
    </div>
  );
}
