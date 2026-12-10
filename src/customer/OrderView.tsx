import { upiLink } from '../lib/billing';
import type { CartLine } from '../lib/cart';
import type { Bill, BillRound } from '../lib/customer';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { Badge, Button, Spinner } from '../ui';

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
  return (
    <div className="flex flex-col gap-0.5">
      <Row label={t.subtotal} value={formatRupees(bill.subtotal)} />
      {bill.discount_total > 0 && (
        <Row label={t.discount} value={`− ${formatRupees(bill.discount_total)}`} />
      )}
      {bill.tax_total > 0 && <Row label={t.tax} value={formatRupees(bill.tax_total)} />}
      {bill.round_off !== 0 && <Row label={t.roundOff} value={formatRupees(bill.round_off)} />}
      <div className="my-1 border-t border-line" />
      <Row label={t.grandTotal} value={formatRupees(bill.grand_total)} strong />
    </div>
  );
}

/** Compact list of rounds: one card, rounds separated by thin lines. */
function Rounds({ rounds }: { rounds: BillRound[] }) {
  return (
    <ul className="divide-y divide-line rounded-3xl bg-surface px-4 shadow-card">
      {rounds.map((r) => (
        <li key={r.id} className="py-3">
          <div className="mb-1 flex items-center justify-between gap-2">
            <p className="text-[15px] font-extrabold">
              {t.round} {r.round_no}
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
        </li>
      ))}
    </ul>
  );
}

/** "Your order" screen: queued / waiting / accepted rounds, the bill, request bill, UPI, Paid. */
export function OrderView({
  bill,
  queued,
  onAddMore,
  onCancel,
  onRequestBill,
  cancelling,
  requesting,
}: {
  bill: Bill | null;
  queued: CartLine[] | null;
  onAddMore: () => void;
  onCancel: (orderId: string) => void;
  onRequestBill: () => void;
  cancelling: boolean;
  requesting: boolean;
}) {
  const rounds = [...(bill?.rounds ?? [])].sort((a, b) => b.round_no - a.round_no);
  const latestMine = rounds.find((r) => r.is_mine);
  const hasAccepted = rounds.some((r) => r.status === 'accepted');
  const hasPending = rounds.some((r) => r.status === 'pending');
  const closed = bill && (bill.status === 'paid' || bill.status === 'unpaid_closed');

  if (bill && closed) {
    return (
      <div className="flex flex-col gap-3">
        <div
          role="status"
          className={`flex flex-col items-center gap-1 rounded-3xl p-5 text-center ${bill.status === 'paid' ? 'bg-success-soft' : 'bg-surface-2'}`}
        >
          {bill.status === 'paid' && (
            <span
              aria-hidden
              className="grid h-12 w-12 place-items-center rounded-full bg-success text-2xl text-white"
            >
              ✓
            </span>
          )}
          <p className="text-xl font-extrabold" data-testid="order-status">
            {bill.status === 'paid' ? t.paidThanks : t.closedUnpaidTitle}
          </p>
          {bill.status === 'paid' && <p className="text-[15px] text-muted">{t.paidBody}</p>}
        </div>
        <div className="rounded-3xl bg-surface p-4 shadow-card">
          <p className="mb-2 font-extrabold">
            {t.billNo} #{bill.bill_no} · {t.table} {bill.table_number}
          </p>
          <BillTotals bill={bill} />
        </div>
        <Rounds rounds={rounds.filter((r) => r.status === 'accepted')} />
        <Button block variant="secondary" onClick={onAddMore}>
          {t.orderAgain}
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {queued && (
        <div role="status" className="rounded-3xl bg-warning-soft p-4">
          <p className="text-lg font-extrabold text-warning">{t.queuedTitle}</p>
          <p className="text-[15px] text-ink">{t.queuedBody}</p>
          <p className="mt-1 text-[15px]">{queued.map((l) => `${l.qty} × ${l.name}`).join(', ')}</p>
        </div>
      )}

      {latestMine && !queued && (
        <div
          role="status"
          aria-live="polite"
          className={`flex flex-col gap-2 rounded-3xl p-4 ${
            latestMine.status === 'accepted'
              ? 'bg-success-soft'
              : latestMine.status === 'pending'
                ? 'bg-primary-soft'
                : 'bg-surface-2'
          }`}
        >
          <div className="flex items-center gap-3">
            {latestMine.status === 'pending' && <Spinner size={24} label="" />}
            <p className="text-lg font-extrabold leading-tight" data-testid="order-status">
              {ROUND_TEXT[latestMine.status]}
            </p>
          </div>
          {latestMine.status === 'pending' && (
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm text-muted">{t.orderWaitingBody}</p>
              <Button
                variant="secondary"
                loading={cancelling}
                onClick={() => onCancel(latestMine.id)}
              >
                {t.cancelOrder}
              </Button>
            </div>
          )}
        </div>
      )}

      {rounds.length > 0 && <Rounds rounds={rounds} />}

      {bill && hasAccepted && (
        <div className="rounded-3xl bg-surface p-4 shadow-card">
          <h2 className="mb-2 font-extrabold">
            {t.yourBill} · {t.billNo} #{bill.bill_no}
          </h2>
          <BillTotals bill={bill} />
          {bill.status === 'bill_requested' ? (
            <div className="mt-3 flex flex-col gap-2">
              <p role="status" className="text-[15px] font-bold text-success">
                {t.billRequested}
              </p>
              {bill.upi && (
                <a
                  href={upiLink(
                    bill.upi.upi_id,
                    bill.upi.payee_name,
                    bill.upi.amount,
                    bill.upi.note,
                  )}
                  className="inline-flex min-h-12 items-center justify-center rounded-xl bg-primary px-5 text-[15px] font-extrabold uppercase tracking-wide text-on-primary"
                >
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

      <Button block onClick={onAddMore} disabled={Boolean(queued)}>
        {t.addMore}
      </Button>
    </div>
  );
}
