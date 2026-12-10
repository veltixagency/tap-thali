import type { CartLine } from '../lib/cart';
import type { Bill, BillRound } from '../lib/customer';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { Badge, Button, Card, Spinner } from '../ui';

const ROUND_TEXT: Record<BillRound['status'], string> = {
  pending: t.orderWaiting,
  accepted: t.orderAccepted,
  rejected: t.orderRejected,
  expired: t.orderExpired,
  cancelled: t.orderCancelled,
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
    <div className={`flex justify-between ${strong ? 'text-lg font-extrabold' : 'text-base'}`}>
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

/** "Your order" screen: queued / waiting / accepted rounds and the running bill. */
export function OrderView({
  bill,
  queued,
  onAddMore,
  onCancel,
  cancelling,
}: {
  bill: Bill | null;
  queued: CartLine[] | null;
  onAddMore: () => void;
  onCancel: (orderId: string) => void;
  cancelling: boolean;
}) {
  const rounds = [...(bill?.rounds ?? [])].sort((a, b) => b.round_no - a.round_no);
  const latestMine = rounds.find((r) => r.is_mine);
  const hasAccepted = rounds.some((r) => r.status === 'accepted');

  return (
    <div className="flex flex-col gap-4">
      {queued && (
        <Card className="border-warning bg-warning-soft">
          <div role="status" className="flex flex-col gap-2">
            <p className="text-lg font-extrabold text-warning">{t.queuedTitle}</p>
            <p className="text-base text-ink">{t.queuedBody}</p>
            <ul className="text-base">
              {queued.map((l) => (
                <li key={l.key}>
                  {l.qty} × {l.name}
                </li>
              ))}
            </ul>
          </div>
        </Card>
      )}

      {latestMine && !queued && (
        <div
          role="status"
          aria-live="polite"
          className={`flex flex-col items-center gap-2 rounded-3xl p-6 text-center ${
            latestMine.status === 'accepted'
              ? 'bg-success-soft'
              : latestMine.status === 'pending'
                ? 'bg-primary-soft'
                : 'bg-surface-2'
          }`}
        >
          {latestMine.status === 'pending' && <Spinner size={28} label="" />}
          <p className="text-xl font-extrabold" data-testid="order-status">
            {ROUND_TEXT[latestMine.status]}
          </p>
          {latestMine.status === 'pending' && (
            <p className="text-base text-muted">{t.orderWaitingBody}</p>
          )}
          {latestMine.reject_reason && latestMine.status === 'rejected' && (
            <p className="text-base font-bold text-danger">{latestMine.reject_reason}</p>
          )}
          {latestMine.status === 'pending' && (
            <Button
              variant="secondary"
              loading={cancelling}
              onClick={() => onCancel(latestMine.id)}
            >
              {t.cancelOrder}
            </Button>
          )}
        </div>
      )}

      {rounds.map((r) => (
        <Card key={r.id} as="div" className="p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="text-base font-extrabold">
              {t.round} {r.round_no}
              {!r.is_mine && (
                <span className="ml-2 text-sm font-medium text-muted">{t.others}</span>
              )}
            </p>
            <Badge tone={ROUND_TONE[r.status]}>{ROUND_TEXT[r.status].split(',')[0]}</Badge>
          </div>
          <ul className="flex flex-col gap-1">
            {r.items.map((i) => (
              <li
                key={i.id}
                className={`flex justify-between gap-3 text-base ${i.status !== 'active' ? 'text-muted line-through' : ''}`}
              >
                <span>
                  {i.qty} × {i.name}
                  {i.modifiers.length > 0 && (
                    <span className="block text-sm text-muted">
                      {i.modifiers.map((m) => m.name).join(', ')}
                    </span>
                  )}
                  {i.status === 'not_served' && (
                    <span className="block text-sm no-underline">{t.notServed}</span>
                  )}
                  {i.status === 'cancelled' && r.status === 'accepted' && (
                    <span className="block text-sm no-underline">{t.removedItem}</span>
                  )}
                </span>
                <span className="tabular-nums">{formatRupees(i.line_total)}</span>
              </li>
            ))}
          </ul>
          {r.is_mine && r.note && <p className="mt-2 text-sm text-muted">“{r.note}”</p>}
        </Card>
      ))}

      {bill && hasAccepted && (
        <Card as="div">
          <h2 className="mb-3 text-lg font-extrabold">
            {t.yourBill} · {t.billNo} #{bill.bill_no}
          </h2>
          <div className="flex flex-col gap-1">
            <Row label={t.subtotal} value={formatRupees(bill.subtotal)} />
            {bill.discount_total > 0 && (
              <Row label={t.discount} value={`− ${formatRupees(bill.discount_total)}`} />
            )}
            {bill.tax_total > 0 && <Row label={t.tax} value={formatRupees(bill.tax_total)} />}
            {bill.round_off !== 0 && (
              <Row label={t.roundOff} value={formatRupees(bill.round_off)} />
            )}
            <div className="my-2 border-t border-line" />
            <Row label={t.grandTotal} value={formatRupees(bill.grand_total)} strong />
          </div>
        </Card>
      )}

      <Button block onClick={onAddMore} disabled={Boolean(queued)}>
        {t.addMore}
      </Button>
    </div>
  );
}
