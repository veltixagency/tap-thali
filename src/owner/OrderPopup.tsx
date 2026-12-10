import { useEffect, useState } from 'react';
import { formatRupees } from '../lib/format';
import type { PendingOrder } from '../lib/live';
import { t } from '../lib/strings';
import { Badge, Button, ConfirmDialog, Input, Modal } from '../ui';

function minutesSince(iso: string, now: number) {
  return Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
}

/**
 * The "new order" popup. Shows one waiting order at a time (oldest first).
 * Owner can untick items that ran out, accept, reject with a reason, or block the phone.
 */
export function OrderPopup({
  order,
  position,
  total,
  onAccept,
  onReject,
  onBlock,
  onClose,
}: {
  order: PendingOrder;
  position: number;
  total: number;
  onAccept: (removeItemIds: string[]) => void;
  onReject: (reason: string) => void;
  onBlock: () => void;
  onClose: () => void;
}) {
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [confirmBlock, setConfirmBlock] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, []);

  const keep = order.items.filter((i) => !removed.has(i.id));
  const total2 = keep.reduce((s, i) => s + i.line_total, 0);
  const geo =
    order.geo_status === 'inside'
      ? { tone: 'success' as const, text: t.locationInside }
      : order.geo_status === 'far'
        ? {
            tone: 'danger' as const,
            text: `${t.locationFar}${order.geo_distance_m !== null ? ` · ${(order.geo_distance_m / 1000).toFixed(1)} km` : ''}`,
          }
        : { tone: 'neutral' as const, text: t.locationUnknown };

  const title = `${t.newOrder} · ${t.table} ${order.table_number}${order.table_label ? ` (${order.table_label})` : ''}`;

  return (
    <>
      <Modal
        open={!confirmBlock}
        onClose={onClose}
        title={title}
        footer={
          rejecting ? (
            <>
              <Button variant="secondary" block onClick={() => setRejecting(false)}>
                {t.back}
              </Button>
              <Button
                variant="danger"
                block
                disabled={reason.trim().length < 2}
                onClick={() => onReject(reason.trim())}
              >
                {t.rejectSend}
              </Button>
            </>
          ) : (
            <>
              <Button variant="secondary" block onClick={() => setRejecting(true)}>
                {t.reject}
              </Button>
              <Button block onClick={() => onAccept([...removed])} disabled={keep.length === 0}>
                {t.accept}
              </Button>
            </>
          )
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="primary">
              {t.round} {order.round_no}
            </Badge>
            {total > 1 && (
              <Badge>
                {position} {t.orderOf} {total}
              </Badge>
            )}
            <Badge tone={minutesSince(order.placed_at, now) >= 5 ? 'warning' : 'neutral'}>
              {t.waitingFor} {minutesSince(order.placed_at, now)} {t.minutes}
            </Badge>
          </div>

          {rejecting ? (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap gap-2">
                {t.rejectReasons.split('|').map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setReason(r)}
                    aria-pressed={reason === r}
                    className={`min-h-11 rounded-full px-4 text-sm font-bold ${reason === r ? 'bg-navy text-on-navy' : 'bg-surface-2 text-ink'}`}
                  >
                    {r}
                  </button>
                ))}
              </div>
              <Input
                label={t.rejectReason}
                value={reason}
                maxLength={200}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>
          ) : (
            <>
              <fieldset>
                <legend className="mb-2 text-sm text-muted">{t.untickHelp}</legend>
                <ul className="flex flex-col gap-2">
                  {order.items.map((i) => {
                    const on = !removed.has(i.id);
                    return (
                      <li key={i.id}>
                        <label
                          className={`flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border-2 px-3 py-2 ${on ? 'border-line' : 'border-line bg-surface-2 opacity-60'}`}
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setRemoved((s) => {
                                const n = new Set(s);
                                if (n.has(i.id)) n.delete(i.id);
                                else n.add(i.id);
                                return n;
                              })
                            }
                            className="mt-1 h-5 w-5 accent-[var(--accent-ui)]"
                          />
                          <span className="flex-1">
                            <span
                              className={`block text-base font-bold ${on ? '' : 'line-through'}`}
                            >
                              {i.qty} × {i.name}
                            </span>
                            {i.modifiers.length > 0 && (
                              <span className="block text-sm text-muted">
                                + {i.modifiers.map((m) => m.name).join(', ')}
                              </span>
                            )}
                          </span>
                          <span className="text-base font-bold tabular-nums">
                            {formatRupees(i.line_total)}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
              <p className="flex justify-between text-lg font-extrabold">
                <span>{t.subtotal}</span>
                <span className="tabular-nums">{formatRupees(total2)}</span>
              </p>
              {(order.customer_name || order.note) && (
                <div className="rounded-xl bg-surface-2 p-3 text-base">
                  {order.customer_name && (
                    <p>
                      <span className="font-bold">{t.customerLabel}:</span> {order.customer_name}
                    </p>
                  )}
                  {order.note && (
                    <p data-testid="order-note">
                      <span className="font-bold">{t.noteFromCustomer}:</span> {order.note}
                    </p>
                  )}
                </div>
              )}
              <dl className="grid grid-cols-2 gap-2 text-sm">
                <div className="rounded-xl bg-surface-2 p-2">
                  <dt className="text-muted">{t.location}</dt>
                  <dd>
                    <Badge tone={geo.tone}>{geo.text}</Badge>
                  </dd>
                </div>
                <div className="rounded-xl bg-surface-2 p-2">
                  <dt className="text-muted">{t.phonesAtTable}</dt>
                  <dd className="text-base font-bold">{order.device_count}</dd>
                </div>
                <div className="col-span-2 rounded-xl bg-surface-2 p-2">
                  <dt className="text-muted">{t.ordersToday}</dt>
                  <dd className="text-base font-bold">{order.device_orders_today}</dd>
                </div>
              </dl>
              <button
                type="button"
                onClick={() => setConfirmBlock(true)}
                className="min-h-11 self-start rounded-xl px-2 text-sm font-bold text-danger underline"
              >
                {t.blockDevice}
              </button>
            </>
          )}
        </div>
      </Modal>
      <ConfirmDialog
        open={confirmBlock}
        title={t.blockTitle}
        body={t.blockBody}
        confirmLabel={t.blockDevice}
        danger
        onCancel={() => setConfirmBlock(false)}
        onConfirm={() => {
          setConfirmBlock(false);
          onBlock();
        }}
      />
    </>
  );
}
