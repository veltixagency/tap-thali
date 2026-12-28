import { useCallback, useState } from 'react';
import { tableToken } from '../lib/cancel';
import { fetchTableBills, istTime, type TableBills } from '../lib/billing';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import type { LiveTable, PendingOrder } from '../lib/live';
import { t } from '../lib/strings';
import { Button, ErrorState, Modal, SkeletonList } from '../ui';
import { BillPanel, PayForm, useBillRefresh, type FreeTable } from './BillSheet';
import { OrderCard } from './KitchenBoard';
import { Knob } from './OwnerDock';
import { useOutboxItems } from './useSync';

type Pay = { method: 'upi' | 'cash' | 'card'; amount: number };

/**
 * One table, opened from the live board: every guest has their own bill here.
 * Take money for one guest, or for the whole table together (each bill is still
 * marked paid on its own, so every guest keeps the right receipt).
 */
export function TableSheet({
  table,
  on,
  switching,
  orders,
  newPhone,
  freeTables,
  canPay,
  now,
  onFlip,
  onAccept,
  onReject,
  onDetails,
  onPayAll,
  onMoveAll,
  onPaidBill,
  onClose,
}: {
  table: LiveTable;
  /** Takes orders? */
  on: boolean;
  switching: boolean;
  orders: PendingOrder[];
  newPhone: (orderId: string) => boolean;
  freeTables: FreeTable[];
  canPay: boolean;
  now: number;
  onFlip: () => void;
  onAccept: (o: PendingOrder) => void;
  onReject: (o: PendingOrder) => void;
  onDetails: (o: PendingOrder) => void;
  onPayAll: (bills: { id: string; payments: Pay[] }[]) => Promise<void>;
  onMoveAll: (sessionIds: string[], to: FreeTable) => Promise<void>;
  /** A bill that was just paid: open it (undo, receipt details). */
  onPaidBill: (sessionId: string) => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<TableBills | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [mode, setMode] = useState<'main' | 'payAll' | 'move'>('main');
  const outbox = useOutboxItems();

  const load = useCallback(async () => {
    try {
      setData(await fetchTableBills(table.id));
      setLoadedAt(Date.now());
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [table.id]);
  useBillRefresh(load);

  // Bills whose payment is still on its way to the server are not asked for again.
  const paying = new Set(
    outbox.filter((a) => a.status === 'waiting' && a.kind === 'mark_paid').map((a) => a.targetId),
  );
  const bills = data?.bills ?? [];
  // the very first order of a guest is a bill with nothing accepted: shown as an order card only
  const shown = bills.filter((b) => b.rounds.some((r) => r.status === 'accepted'));
  const payable = shown.filter(
    (b) => !b.rounds.some((r) => r.status === 'pending') && !paying.has(b.id),
  );
  const total = payable.reduce((s, b) => s + b.grand_total, 0);
  const guests = bills.length;

  return (
    <Modal open sheet onClose={onClose} title={`${t.table} ${table.number}`}>
      <div className="flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[15px] text-lv-muted">
            {guests === 0
              ? t.tableFreeNote
              : `${guests} ${guests === 1 ? t.ownBillOne : t.ownBillMany}`}
            {table.label ? ` · ${table.label}` : ''}
          </p>
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={`${t.takeOrdersOn} ${table.number}`}
            disabled={switching}
            onClick={onFlip}
            className="flex min-h-12 shrink-0 items-center gap-2.5 rounded-[10px] border border-lv-line px-3 text-[15px] font-bold text-lv-ink disabled:opacity-60"
          >
            {on ? t.ordersOn : t.ordersOff}
            <Knob on={on} />
          </button>
        </div>

        {orders.length > 0 && (
          <ul className="flex flex-col gap-3">
            {orders.map((o) => (
              <OrderCard
                key={o.id}
                order={o}
                newPhone={newPhone(o.id)}
                now={now}
                onAccept={() => onAccept(o)}
                onReject={() => onReject(o)}
                onDetails={() => onDetails(o)}
              />
            ))}
          </ul>
        )}

        {!data ? (
          error ? (
            <ErrorState message={friendlyError(error)} onRetry={() => void load()} />
          ) : (
            <SkeletonList rows={2} />
          )
        ) : (
          <>
            {Boolean(error) && (
              <p
                role="alert"
                className="rounded-xl bg-danger-soft p-3 text-[15px] font-bold text-danger"
              >
                {friendlyError(error)}
              </p>
            )}
            {shown.map((b) => (
              <section
                key={b.id}
                aria-label={`${t.billNo} #${b.bill_no}`}
                className="rounded-2xl border border-lv-line p-3.5"
              >
                <p className="mb-1 text-right text-[15px] text-lv-muted">
                  {t.billNo} #{b.bill_no}
                </p>
                <BillPanel bill={b} loadedAt={loadedAt} onReload={load} onError={setError} />
              </section>
            ))}

            {mode === 'main' && shown.length > 0 && (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setMode('move')}
                  className="min-h-[52px] rounded-[10px] border border-lv-line px-4 text-base font-bold text-lv-ink"
                >
                  {t.moveTable}
                </button>
                {canPay && payable.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setMode('payAll')}
                    className="flex min-h-[52px] flex-1 items-center justify-between gap-3 rounded-[10px] bg-lv-new px-4 text-base font-extrabold text-[#12211b]"
                  >
                    <span className="text-left">
                      {t.payWord} {payable.length} {t.payTogether}
                    </span>
                    <span className="tabular-nums">{formatRupees(total)}</span>
                  </button>
                )}
              </div>
            )}
            {mode === 'payAll' && payable.length > 0 && (
              <div data-testid="pay-all">
                {payable.length < bills.length && (
                  <p className="mb-2 text-[15px] text-lv-muted">{t.payTogetherPart}</p>
                )}
                <PayForm
                  total={total}
                  allowSplit={false}
                  onCancel={() => setMode('main')}
                  onConfirm={(p) => {
                    setMode('main');
                    void onPayAll(
                      payable.map((b) => ({
                        id: b.id,
                        // a bill of ₹0 (full discount) has no payment row
                        payments:
                          b.grand_total > 0 ? [{ method: p[0].method, amount: b.grand_total }] : [],
                      })),
                    ).then(load);
                  }}
                />
              </div>
            )}
            {mode === 'move' && (
              <div className="flex flex-col gap-3 rounded-2xl border border-lv-line p-3.5">
                <p className="font-bold">{freeTables.length ? t.moveAllPick : t.noFreeTable}</p>
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                  {freeTables.map((ft) => (
                    <button
                      key={ft.id}
                      type="button"
                      aria-label={`${t.moveTable}: ${t.table} ${ft.number}`}
                      onClick={() => {
                        setMode('main');
                        void onMoveAll(
                          bills.map((b) => b.id),
                          ft,
                        );
                      }}
                      className="grid min-h-14 place-items-center rounded-xl bg-lv-bg text-lg font-extrabold text-lv-ink"
                    >
                      {ft.number}
                    </button>
                  ))}
                </div>
                <Button variant="secondary" onClick={() => setMode('main')}>
                  {t.cancel}
                </Button>
              </div>
            )}

            {data.paid.length > 0 && (
              <section aria-label={t.paidClosedTitle}>
                <h3 className="mb-2 text-base font-extrabold text-lv-ink">{t.paidClosedTitle}</h3>
                <ul className="overflow-hidden rounded-xl bg-lv-mint">
                  {data.paid.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => onPaidBill(p.id)}
                        className="flex min-h-12 w-full items-center justify-between gap-3 px-3.5 text-left text-base text-lv-ink"
                      >
                        <span className="min-w-0 break-words">
                          <b>{p.customer_name || `${t.billNo} #${p.bill_no}`}</b>
                          {(p.tokens ?? []).length > 0 &&
                            `, ${(p.tokens ?? []).map((n) => tableToken(n)).join(', ')}`}
                        </span>
                        <span className="shrink-0 tabular-nums">
                          {formatRupees(p.grand_total)}, {istTime(p.paid_at).split(', ').pop()}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
