import { useState, type ReactNode } from 'react';
import { CancelSheet } from './CancelSheet';
import { GstLines } from './GstLines';
import { upiLink } from '../lib/billing';
import { billOwner, reasonText, tableToken, type CancelReason } from '../lib/cancel';
import type { CartLine } from '../lib/cart';
import type { Bill, BillRound } from '../lib/customer';
import { formatRupees } from '../lib/format';
import { downloadReceipt, type ReceiptRestaurant } from '../lib/receipt';
import { t } from '../lib/strings';
import { Badge, Button } from '../ui';
import { RateCard } from './RateCard';
import { GoogleReviewCard, ReceiptCard } from './ThankYou';

const ROUND_TEXT: Record<BillRound['status'], string> = {
  pending: t.orderWaiting,
  accepted: t.orderAccepted,
  rejected: t.orderRejected,
  expired: t.orderExpired,
  cancelled: t.orderCancelled,
};
const ROUND_SHORT: Record<BillRound['status'], string> = {
  pending: t.roundWaiting,
  accepted: t.accepted,
  rejected: t.rejected,
  expired: t.roundExpired,
  cancelled: t.roundCancelled,
};
const ROUND_TONE = {
  pending: 'warning',
  accepted: 'success',
  rejected: 'danger',
  expired: 'neutral',
  cancelled: 'neutral',
} as const;

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex justify-between ${strong ? 'text-lg font-extrabold' : 'text-[15px]'}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

export function BillTotals({ bill }: { bill: Bill }) {
  const coupon = bill.coupon?.code ? Number(bill.coupon.discount ?? 0) : 0;
  const other = Math.max(0, bill.discount_total - coupon);
  return (
    <div className="flex flex-col gap-0.5">
      <Row label={t.subtotal} value={formatRupees(bill.subtotal)} />
      {other > 0 && <Row label={t.discount} value={`− ${formatRupees(other)}`} />}
      {coupon > 0 && (
        <div className="flex justify-between text-[15px] font-extrabold text-success">
          <span>
            {t.couponLine} {bill.coupon?.code}
          </span>
          <span className="tabular-nums">− {formatRupees(coupon)}</span>
        </div>
      )}
      {bill.tax_total > 0 && bill.discount_total > 0 && (
        <Row label={t.taxableValue} value={formatRupees(bill.subtotal - bill.discount_total)} />
      )}
      {bill.tax_total > 0 &&
        (bill.invoice ? (
          <GstLines tax={bill.tax_total} rate={bill.invoice.rate} />
        ) : (
          <Row label={t.tax} value={formatRupees(bill.tax_total)} />
        ))}
      {bill.round_off !== 0 && <Row label={t.roundOff} value={formatRupees(bill.round_off)} />}
      <div className="my-1.5 border-t-2 border-dashed border-line" />
      <Row label={t.grandTotal} value={formatRupees(bill.grand_total)} strong />
    </div>
  );
}

/** Whose bill this is: name, table and token(s), as on the receipt. */
function BillOwner({ bill }: { bill: Bill }) {
  const { name, tokens } = billOwner(bill);
  if (!name && tokens.length === 0) return null;
  return (
    <p
      data-testid="bill-owner"
      className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl bg-surface-2 px-3.5 py-2.5 text-[17px] font-extrabold"
    >
      {name && <span className="min-w-0 break-words">{name}</span>}
      <span>
        {t.table} {bill.table_number}
      </span>
      {tokens.length > 0 && <span>{tokens.join(', ')}</span>}
    </p>
  );
}

/** Compact list of rounds: one card, rounds separated by thin lines. */
function Rounds({
  rounds,
  onAskCancel,
}: {
  rounds: BillRound[];
  /** Only passed while the bill is open: lets the guest ask to cancel an accepted round. */
  onAskCancel?: AskCancel;
}) {
  return (
    <ul className="guest-up divide-y divide-dashed divide-line rounded-3xl border border-line/70 bg-surface px-4 shadow-card">
      {rounds.map((r) => (
        <li key={r.id} className="py-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-2 text-[15px] font-extrabold">
              <span
                aria-hidden
                className="grid h-6 w-6 place-items-center rounded-lg bg-primary-soft text-xs text-accent-text"
              >
                {r.round_no}
              </span>
              {t.round} {r.round_no}
              {r.status === 'accepted' && tableToken(r.token_no) && (
                <span
                  data-testid="round-token"
                  className="rounded-lg bg-[#1b1b23] px-2 py-0.5 text-xs font-extrabold tracking-wide text-white"
                >
                  {tableToken(r.token_no)}
                </span>
              )}
              {!r.is_mine && (
                <span className="ml-2 text-sm font-medium text-muted">{t.others}</span>
              )}
            </p>
            <Badge tone={ROUND_TONE[r.status]}>{ROUND_SHORT[r.status]}</Badge>
          </div>
          <ul>
            {r.items.map((i) => (
              <li
                key={i.id}
                className={`flex justify-between gap-3 text-[15px] ${i.status !== 'active' || r.status !== 'accepted' ? 'text-muted' : ''}`}
              >
                <span className={i.status !== 'active' ? 'line-through' : ''}>
                  {i.qty} × {i.name}
                  {i.modifiers.length > 0 && (
                    <span className="text-sm text-muted">
                      {' '}
                      · {i.modifiers.map((m) => m.name).join(', ')}
                    </span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums">
                  {i.status === 'not_served'
                    ? t.notServed
                    : i.status === 'cancelled' && r.status === 'accepted'
                      ? t.removedItem
                      : formatRupees(i.line_total)}
                </span>
              </li>
            ))}
          </ul>
          {r.status === 'rejected' && r.reject_reason && (
            <p className="mt-1 text-sm font-bold text-danger">{r.reject_reason}</p>
          )}
          {r.is_mine && r.note && <p className="mt-1 text-sm text-muted">“{r.note}”</p>}
          {r.is_mine && r.status === 'cancelled' && r.cancel_reason && (
            <p className="mt-1 text-sm text-muted">
              {t.cancelReasonLabel}: {reasonText(r.cancel_reason, r.cancel_note)}
            </p>
          )}
          {r.status === 'accepted' && <CancelAsk round={r} onAsk={onAskCancel} />}
        </li>
      ))}
    </ul>
  );
}

/** Four-step tracker: Sent → Accepted → Bill → Paid. */
function Progress({ step }: { step: number }) {
  const steps = [t.stepSent, t.stepAccepted, t.stepBill, t.stepPaid];
  return (
    <ol aria-label={t.orderProgress} className="flex items-start">
      {steps.map((label, i) => {
        const done = i < step;
        const now = i === step;
        return (
          <li key={label} className="relative flex flex-1 flex-col items-center gap-1">
            {i > 0 && (
              <span
                aria-hidden
                className="absolute right-1/2 top-3.5 h-1 w-full -translate-x-3.5 overflow-hidden rounded-full bg-line"
              >
                <span
                  className="block h-full rounded-full bg-[#ffb21e] transition-[width] duration-700 ease-out"
                  style={{ width: i <= step ? '100%' : '0%' }}
                />
              </span>
            )}
            <span
              className={`relative z-10 grid h-8 w-8 place-items-center rounded-full text-xs font-extrabold transition ${
                done
                  ? 'bg-[#ffb21e] text-[#1b1b23]'
                  : now
                    ? 'bg-[#1b1b23] text-white ring-4 ring-[#ffb21e]/40'
                    : 'bg-surface-2 text-muted'
              }`}
            >
              {done ? '✓' : i + 1}
            </span>
            <span
              className={`text-[11px] font-bold ${done || now ? 'text-ink' : 'text-muted'}`}
              aria-current={now ? 'step' : undefined}
            >
              {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Round icon for the status card: pulsing for waiting, a drawn tick when accepted. */
function StatusIcon({ tone }: { tone: 'wait' | 'ok' | 'off' }) {
  if (tone === 'wait')
    return (
      <span aria-hidden className="relative grid h-14 w-14 shrink-0 place-items-center">
        <span className="guest-ring absolute inset-0 rounded-full bg-[#ffb21e]" />
        <span className="relative grid h-14 w-14 place-items-center rounded-full bg-[#ffb21e] text-[#1b1b23]">
          <svg
            viewBox="0 0 24 24"
            className="h-7 w-7"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M3 18h18M5 18a7 7 0 0 1 14 0M12 9V7M10.5 7h3" />
          </svg>
        </span>
      </span>
    );
  if (tone === 'ok')
    return (
      <span
        aria-hidden
        className="guest-pop grid h-14 w-14 shrink-0 place-items-center rounded-full bg-success text-white shadow-[0_10px_24px_-10px_rgb(30_122_68/0.9)]"
      >
        <svg
          viewBox="0 0 24 24"
          className="h-7 w-7"
          fill="none"
          stroke="currentColor"
          strokeWidth="3"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      </span>
    );
  return (
    <span
      aria-hidden
      className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-surface-2 text-2xl text-muted"
    >
      !
    </span>
  );
}

/** "Your order" screen: queued / waiting / accepted rounds, the bill, request bill, UPI, Paid. */
/** Cancel handlers return null when it worked, or the error to show. */
type AskCancel = (orderId: string, reason: CancelReason, note: string) => Promise<string | null>;

/** "Ask to cancel" for one accepted round (reason required), and the answer once staff decide. */
function CancelAsk({ round: r, onAsk }: { round: BillRound; onAsk?: AskCancel }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (r.cancel_requested_at) {
    const text =
      r.cancel_result === 'allowed'
        ? t.cancelGuestAllowed
        : r.cancel_result === 'kept'
          ? t.cancelGuestKept
          : t.cancelGuestWaiting;
    const tone =
      r.cancel_result === 'allowed'
        ? 'bg-success-soft text-success'
        : r.cancel_result === 'kept'
          ? 'bg-surface-2 text-ink-2'
          : 'bg-warning-soft text-warning';
    return (
      <div data-testid="cancel-status" className={`mt-2 rounded-xl px-3 py-2 text-sm ${tone}`}>
        <p className="font-bold">{text}</p>
        {r.cancel_reason && (
          <p className="opacity-80">
            {t.cancelReasonLabel}: {reasonText(r.cancel_reason, r.cancel_note)}
          </p>
        )}
      </div>
    );
  }
  if (!onAsk || !r.is_mine || !r.items.some((i) => i.status === 'active')) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setErr(null);
          setOpen(true);
        }}
        className="mt-1 min-h-10 text-sm font-bold text-muted underline underline-offset-4"
      >
        {t.cancelGuestAsk}
      </button>
      {open && (
        <CancelSheet
          mode="ask"
          busy={busy}
          error={err}
          onClose={() => setOpen(false)}
          onConfirm={async (reason, note) => {
            setBusy(true);
            const e = await onAsk(r.id, reason, note);
            setBusy(false);
            if (e) setErr(e);
            else setOpen(false);
          }}
        />
      )}
    </>
  );
}

export function OrderView({
  bill,
  restaurant,
  queued,
  onAddMore,
  onOrderAgain,
  onOrderMore,
  unlocking = false,
  movedToTable = null,
  onCallStaff,
  onCancel,
  onAskCancel,
  onRequestBill,
  cancelling,
  requesting,
  myRating = null,
  onRated,
  googleReviewUrl = null,
  ratingsOn = true,
  couponSlot = null,
  repeatSlot = null,
}: {
  /** Repeat guests: use a reward on this bill, or join after paying. */
  repeatSlot?: ReactNode;
  /** Coupon box (only passed while the bill is open and offers are allowed). */
  couponSlot?: ReactNode;
  /** Admin switch "Rating + Google review". */
  ratingsOn?: boolean;
  /** Shop's Google Maps review link (owner setting). Shown after paying. */
  googleReviewUrl?: string | null;
  myRating?: { stars: number; comment: string | null } | null;
  onRated?: () => void;
  bill: Bill | null;
  restaurant: ReceiptRestaurant;
  queued: CartLine[] | null;
  onAddMore: () => void;
  /** Only after the page was opened again on a paid bill: starts a new bill. */
  onOrderAgain?: () => void;
  /** Bill was asked: unlock it so the group can add items. */
  onOrderMore?: () => void;
  unlocking?: boolean;
  /** Staff moved this bill to another table. */
  movedToTable?: number | null;
  /** After paying: "Want something more? Call staff". */
  onCallStaff?: () => void;
  /** Cancel a round that is not accepted yet (reason required). */
  onCancel: AskCancel;
  /** Ask to cancel an accepted round (staff decide). */
  onAskCancel?: AskCancel;
  onRequestBill: () => void;
  cancelling: boolean;
  requesting: boolean;
}) {
  const rounds = [...(bill?.rounds ?? [])].sort((a, b) => b.round_no - a.round_no);
  const latestMine = rounds.find((r) => r.is_mine);
  const hasAccepted = rounds.some((r) => r.status === 'accepted');
  const hasPending = rounds.some((r) => r.status === 'pending');
  const closed = bill && (bill.status === 'paid' || bill.status === 'unpaid_closed');
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const myToken = latestMine?.status === 'accepted' ? tableToken(latestMine.token_no) : null;

  if (bill && closed) {
    return (
      <div className="flex flex-col gap-3 pb-6">
        <div
          role="status"
          className={`guest-up relative flex flex-col items-center gap-1 overflow-hidden rounded-[1.75rem] p-6 text-center ${bill.status === 'paid' ? 'bg-linear-to-b from-success-soft to-surface' : 'bg-surface-2'}`}
        >
          {bill.status === 'paid' && (
            <>
              {/* confetti dots (decoration) */}
              <svg
                aria-hidden
                viewBox="0 0 300 120"
                className="pointer-events-none absolute inset-x-0 top-0 h-28 w-full"
              >
                {[
                  [30, 20, '#ffb21e'],
                  [70, 60, '#f25c54'],
                  [110, 18, '#1c64b5'],
                  [190, 24, '#ffb21e'],
                  [235, 62, '#1e7a44'],
                  [270, 20, '#f25c54'],
                  [150, 70, '#ffd36e'],
                ].map(([x, y, c]) => (
                  <rect
                    key={`${x}`}
                    x={Number(x)}
                    y={Number(y)}
                    width="8"
                    height="4"
                    rx="2"
                    fill={String(c)}
                    transform={`rotate(${Number(x) % 60} ${x} ${y})`}
                  />
                ))}
              </svg>
              <span className="mb-1">
                <StatusIcon tone="ok" />
              </span>
            </>
          )}
          <p className="text-xl font-extrabold" data-testid="order-status">
            {bill.status === 'paid' ? t.paidThanks : t.closedUnpaidTitle}
          </p>
          {bill.status === 'paid' && <p className="text-[15px] text-muted">{t.paidBody}</p>}
          {bill.status === 'paid' && (
            <p className="mt-1 rounded-full bg-surface px-3 py-1 text-sm font-extrabold text-ink-2 shadow-card">
              {t.receiptDineIn} · {t.billNo} #{bill.bill_no} · {formatRupees(bill.grand_total)}
            </p>
          )}
        </div>
        {bill.status === 'paid' && (
          <>
            <ReceiptCard download={() => downloadReceipt(bill, restaurant)} />
            {repeatSlot}
            <GoogleReviewCard url={googleReviewUrl} />
            {ratingsOn && (
              <RateCard sessionId={bill.id} mine={myRating} onSaved={() => onRated?.()} />
            )}
          </>
        )}
        <Progress step={bill.status === 'paid' ? 4 : 3} />
        <div className="guest-up rounded-3xl border border-line/70 bg-surface p-4 shadow-card">
          <p className="mb-2 font-extrabold">
            {t.billNo} #{bill.bill_no} · {t.table} {bill.table_number}
          </p>
          <BillOwner bill={bill} />
          <BillTotals bill={bill} />
        </div>
        <Rounds rounds={rounds.filter((r) => r.status === 'accepted')} />
        {/* Right after paying: only "Call waiter". "Order again" (a new bill, a new token)
            comes when the guest opens or refreshes the page later. */}
        {(onCallStaff || onOrderAgain) && (
          <div className="no-print fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="mx-auto flex w-full max-w-md gap-2.5" data-testid="paid-bar">
              {onCallStaff && (
                <button
                  type="button"
                  onClick={onCallStaff}
                  className={`min-h-14 flex-1 rounded-2xl text-base font-extrabold ${
                    onOrderAgain
                      ? 'border border-line bg-surface text-ink'
                      : 'bg-[#1b1b23] text-white'
                  }`}
                >
                  {t.callStaff}
                </button>
              )}
              {onOrderAgain && (
                <button
                  type="button"
                  onClick={onOrderAgain}
                  className="min-h-14 flex-1 rounded-2xl bg-[#ffb21e] text-base font-extrabold text-[#1b1b23]"
                >
                  {t.thanksOrderAgain}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {queued && (
        <div
          role="status"
          className="guest-up rounded-[1.75rem] border border-warning/30 bg-warning-soft p-4"
        >
          <p className="text-lg font-extrabold text-warning">{t.queuedTitle}</p>
          <p className="text-[15px] text-ink">{t.queuedBody}</p>
          <p className="mt-1 text-[15px]">{queued.map((l) => `${l.qty} × ${l.name}`).join(', ')}</p>
        </div>
      )}

      <Progress
        step={
          queued ? 0 : bill?.status === 'bill_requested' ? 3 : hasAccepted ? 2 : latestMine ? 1 : 0
        }
      />

      {latestMine && !queued && (
        <div
          role="status"
          aria-live="polite"
          className={`guest-up flex flex-col gap-3 rounded-[1.75rem] border p-4 shadow-card ${
            latestMine.status === 'accepted'
              ? 'border-success/30 bg-linear-to-br from-success-soft to-surface'
              : latestMine.status === 'pending'
                ? 'border-[#ffb21e]/50 bg-linear-to-br from-primary-soft to-surface'
                : 'border-line bg-surface-2'
          }`}
        >
          <div className="flex items-center gap-3">
            <StatusIcon
              tone={
                latestMine.status === 'pending'
                  ? 'wait'
                  : latestMine.status === 'accepted'
                    ? 'ok'
                    : 'off'
              }
            />
            <p className="text-lg font-extrabold leading-tight" data-testid="order-status">
              {ROUND_TEXT[latestMine.status]}
            </p>
          </div>
          {latestMine.status === 'pending' && (
            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm text-muted">{t.orderWaitingBody}</p>
                <Button
                  variant="secondary"
                  loading={cancelling}
                  onClick={() => {
                    setCancelErr(null);
                    setCancelOpen(true);
                  }}
                >
                  {t.cancelOrder}
                </Button>
              </div>
              <p className="text-sm font-semibold text-ink-2">{t.tokenAfterAccept}</p>
            </div>
          )}
          {myToken && (
            <div
              data-testid="my-token"
              className="flex items-center gap-3 rounded-2xl bg-[#1b1b23] px-4 py-3 text-white"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-extrabold uppercase tracking-widest text-[#ffb27a]">
                  {t.tokenYours}
                </p>
                <p className="break-words text-lg font-extrabold leading-snug">
                  {latestMine.customer_name ? `${latestMine.customer_name}, ` : ''}
                  {t.table} {bill?.table_number}
                </p>
                <p className="text-sm text-white/80">{t.tokenTellWaiter}</p>
              </div>
              <span className="text-4xl font-extrabold leading-none tracking-wide">{myToken}</span>
            </div>
          )}
          {latestMine.status === 'cancelled' && latestMine.cancel_reason && (
            <p className="text-sm text-muted">
              {t.cancelReasonLabel}: {reasonText(latestMine.cancel_reason, latestMine.cancel_note)}
            </p>
          )}
          {cancelOpen && latestMine.status === 'pending' && (
            <CancelSheet
              mode="cancel"
              busy={cancelling}
              error={cancelErr}
              onClose={() => setCancelOpen(false)}
              onConfirm={async (reason, note) => {
                const e = await onCancel(latestMine.id, reason, note);
                if (e) setCancelErr(e);
                else setCancelOpen(false);
              }}
            />
          )}
        </div>
      )}

      {movedToTable !== null && (
        <p
          role="status"
          className="guest-up rounded-2xl bg-info-soft p-3 text-[15px] font-bold text-info"
        >
          {t.billMovedTo} {movedToTable}
        </p>
      )}

      {rounds.length > 0 && <Rounds rounds={rounds} onAskCancel={onAskCancel} />}

      {repeatSlot}
      {couponSlot}

      {bill && hasAccepted && (
        <div className="guest-up relative overflow-hidden rounded-3xl border border-line/70 bg-surface p-4 shadow-card">
          <span
            aria-hidden
            className="absolute inset-x-0 top-0 h-1.5 bg-linear-to-r from-[#ffc547] via-[#ff9f0a] to-[#f25c54]"
          />
          <h2 className="mb-2 mt-1 font-extrabold">
            {t.yourBill} · {t.billNo} #{bill.bill_no}
          </h2>
          <BillOwner bill={bill} />
          <BillTotals bill={bill} />
          {bill.status === 'bill_requested' || bill.status === 'at_counter' ? (
            <div className="mt-3 flex flex-col gap-2">
              <p
                role="status"
                className={`text-[15px] font-bold ${bill.status === 'at_counter' ? 'text-warning' : 'text-success'}`}
              >
                {bill.status === 'at_counter' ? t.billAtCounter : t.billRequested}
              </p>
              {bill.upi && (
                <a
                  href={upiLink(
                    bill.upi.upi_id,
                    bill.upi.payee_name,
                    bill.upi.amount,
                    bill.upi.note,
                  )}
                  className="inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-[#1b1b23] px-5 text-[15px] font-extrabold text-white shadow-[0_14px_30px_-12px_rgb(27_27_35/0.7)] transition active:scale-[0.98]"
                >
                  <span
                    aria-hidden
                    className="rounded-md bg-[#ffb21e] px-1.5 py-0.5 text-[11px] font-extrabold text-[#1b1b23]"
                  >
                    UPI
                  </span>
                  {t.payViaUpi} · {formatRupees(bill.upi.amount)}
                </a>
              )}
              <p className="text-center text-sm text-muted">{t.orScanCounter}</p>
            </div>
          ) : (
            <div className="mt-3">
              <Button
                block
                variant="secondary"
                loading={requesting}
                disabled={hasPending}
                onClick={onRequestBill}
              >
                {t.requestBill}
              </Button>
              {hasPending && <p className="mt-1 text-sm text-muted">{t.waitForPending}</p>}
            </div>
          )}
        </div>
      )}

      {bill?.status === 'at_counter' ? null : bill?.status === 'bill_requested' && onOrderMore ? (
        <div className="flex flex-col gap-1">
          <Button block variant="secondary" loading={unlocking} onClick={onOrderMore}>
            {t.orderMoreAfterBill}
          </Button>
          <p className="text-center text-sm text-muted">{t.orderMoreHelp}</p>
        </div>
      ) : (
        <Button block onClick={onAddMore} disabled={Boolean(queued)}>
          {t.addMore}
        </Button>
      )}
    </div>
  );
}
