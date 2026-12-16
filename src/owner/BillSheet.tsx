import { useCallback, useEffect, useMemo, useState } from 'react';
import { BillTotals } from '../customer/OrderView';
import { reasonText, tableToken } from '../lib/cancel';
import { removeCouponFromBill } from '../lib/coupons';
import { useAuth } from '../lib/auth';
import { fetchOwnerBill, istTime, type OwnerBill } from '../lib/billing';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { newId } from '../lib/net';
import { ownerOutbox, type OutboxKind } from '../lib/outbox';
import { t } from '../lib/strings';
import { Badge, Button, ErrorState, Input, Modal, Select, SkeletonList } from '../ui';
import { useOwner } from './OwnerLayout';
import { LIVE_CHANGED_EVENT, SYNCED_EVENT, useOutboxItems } from './useSync';

type Mode = 'main' | 'discount' | 'pay' | 'unpaid' | 'reopen' | 'move';
type Method = 'upi' | 'cash' | 'card' | 'split';

const DISCOUNT_REASONS = ['Late order', 'Regular customer', 'Food not good'];

/**
 * Table / bill detail for the owner: rounds, not served, discounts, payment done
 * (UPI / cash / card / split), 5-minute undo, close unpaid, reopen. Every money
 * action goes through the offline outbox, so it is never lost and never applied twice.
 */
export function BillSheet({
  sessionId,
  onClose,
  freeTables,
}: {
  sessionId: string;
  onClose: () => void;
  /** Free tables (from the live board). When given, the bill can be moved to one. */
  freeTables?: { id: string; number: number; label: string | null }[];
}) {
  const { staff, isOwner, syncNow } = useOwner();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const outbox = useOutboxItems();
  const [bill, setBill] = useState<OwnerBill | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);
  const [error, setError] = useState<unknown>(null);
  const [mode, setMode] = useState<Mode>('main');
  const [now, setNow] = useState(() => Date.now());

  const canDiscount = isOwner || staff.can_discount;
  const canPay = isOwner || staff.can_mark_paid;

  const load = useCallback(async () => {
    try {
      setBill(await fetchOwnerBill(sessionId));
      setLoadedAt(Date.now());
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [sessionId]);

  useEffect(() => {
    void load();
    const onChange = () => void load();
    window.addEventListener(SYNCED_EVENT, onChange);
    window.addEventListener(LIVE_CHANGED_EVENT, onChange);
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    const poll = window.setInterval(onChange, 15_000);
    return () => {
      window.removeEventListener(SYNCED_EVENT, onChange);
      window.removeEventListener(LIVE_CHANGED_EVENT, onChange);
      window.clearInterval(timer);
      window.clearInterval(poll);
    };
  }, [load]);

  const waiting = useMemo(
    () => outbox.filter((a) => a.status === 'waiting' && a.targetId === sessionId),
    [outbox, sessionId],
  );
  const paidWaiting = waiting.some((a) => a.kind === 'mark_paid');

  const act = async (kind: OutboxKind, args: Record<string, unknown>, label: string) => {
    await ownerOutbox().add({
      id: newId(),
      userId,
      kind,
      args,
      targetId: sessionId,
      label: `${label} · ${t.table} ${bill?.table_number ?? ''}`,
    });
    setMode('main');
    await syncNow();
  };

  // "Guest left without paying": close the bill as unpaid (table becomes free) and,
  // if asked, block every phone that ordered on this bill so it cannot order again.
  const closeUnpaid = async (note: string, block: boolean) => {
    const label = `${t.closeUnpaid} · ${t.table} ${bill?.table_number ?? ''}`;
    await ownerOutbox().add({
      id: newId(),
      userId,
      kind: 'close_unpaid',
      args: { p_session_id: sessionId, p_note: note },
      targetId: sessionId,
      label,
    });
    if (block && bill) {
      for (const r of bill.rounds.filter((x) => x.status === 'accepted')) {
        await ownerOutbox().add({
          id: newId(),
          userId,
          kind: 'block_device',
          args: { p_order_id: r.id, p_reason: note },
          targetId: sessionId,
          label: `${t.blockDevice} · ${t.table} ${bill.table_number} · ${t.round} ${r.round_no}`,
        });
      }
    }
    setMode('main');
    await syncNow();
  };

  const title = bill
    ? `${t.table} ${bill.table_number} · ${t.billNo} #${bill.bill_no}`
    : t.tableBill;

  if (error && !bill)
    return (
      <Modal open sheet onClose={onClose} title={title}>
        <ErrorState message={friendlyError(error)} onRetry={() => void load()} />
      </Modal>
    );
  if (!bill)
    return (
      <Modal open sheet onClose={onClose} title={title}>
        <SkeletonList rows={3} />
      </Modal>
    );

  const atCounter = bill.status === 'at_counter';
  const open = bill.status === 'open' || bill.status === 'bill_requested' || atCounter;
  const accepted = bill.rounds.filter((r) => r.status === 'accepted');
  const hasPending = bill.rounds.some((r) => r.status === 'pending');
  const activeItems = accepted.flatMap((r) => r.items.filter((i) => i.status === 'active'));
  const undoMsLeft = bill.undo_until
    ? new Date(bill.undo_until).getTime() - new Date(bill.server_time).getTime() - (now - loadedAt)
    : 0;

  return (
    <Modal open sheet onClose={onClose} title={title}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          {bill.status === 'bill_requested' && <Badge tone="info">{t.billRequestedBadge}</Badge>}
          {atCounter && <Badge tone="warning">{t.atCounterBadge}</Badge>}
          {bill.status === 'paid' && <Badge tone="success">✓ {t.paid}</Badge>}
          {bill.status === 'unpaid_closed' && <Badge tone="danger">{t.closedUnpaid}</Badge>}
          {paidWaiting && <Badge tone="warning">{t.paidWaitingSync}</Badge>}
          {waiting.length > 0 && !paidWaiting && <Badge tone="warning">{t.waitingToSync}</Badge>}
        </div>

        <ul className="divide-y divide-line rounded-2xl bg-surface-2 px-3">
          {bill.rounds.map((r) => (
            <li key={r.id} className="py-2">
              <p className="text-sm font-bold text-muted">
                {t.round} {r.round_no} · {istTime(r.placed_at)}
                {tableToken(r.token_no) && ` · ${tableToken(r.token_no)}`}
                {r.customer_name && ` · ${r.customer_name}`}
                {r.status !== 'accepted' && ` · ${r.status}`}
              </p>
              {r.cancel_requested_at && (
                <p
                  className={`my-1 rounded-xl px-2.5 py-1.5 text-xs font-extrabold ${
                    r.cancel_result === 'allowed'
                      ? 'bg-surface text-muted'
                      : r.cancel_result === 'kept'
                        ? 'bg-surface text-ink-2'
                        : 'bg-[#fde8e8] text-[#a3251d]'
                  }`}
                >
                  {r.cancel_result === 'allowed'
                    ? t.cancelWasAllowed
                    : r.cancel_result === 'kept'
                      ? t.cancelWasKept
                      : t.cancelAskTitle}
                  {r.cancel_reason || r.cancel_note
                    ? ` · ${reasonText(r.cancel_reason, r.cancel_note)}`
                    : ''}
                </p>
              )}
              <ul>
                {r.items.map((i) => {
                  const off = i.status !== 'active' || r.status !== 'accepted';
                  return (
                    <li
                      key={i.id}
                      className="flex min-h-10 items-center justify-between gap-2 text-[15px]"
                    >
                      <span className={off ? 'text-muted line-through' : ''}>
                        {i.qty} × {i.name}
                        {i.modifiers.length > 0 && (
                          <span className="text-sm text-muted">
                            {' '}
                            · {i.modifiers.map((m) => m.name).join(', ')}
                          </span>
                        )}
                      </span>
                      <span className="flex shrink-0 items-center gap-2">
                        <span className="tabular-nums">{formatRupees(i.line_total)}</span>
                        {open &&
                          canDiscount &&
                          r.status === 'accepted' &&
                          i.status !== 'cancelled' && (
                            <button
                              type="button"
                              onClick={() =>
                                void act(
                                  'mark_item',
                                  {
                                    p_order_item_id: i.id,
                                    p_status: i.status === 'active' ? 'not_served' : 'active',
                                  },
                                  `${i.status === 'active' ? t.markNotServed : t.markServed}: ${i.name}`,
                                )
                              }
                              className="min-h-10 rounded-lg bg-surface px-2 text-xs font-bold text-accent-text"
                            >
                              {i.status === 'active' ? t.markNotServed : t.markServed}
                            </button>
                          )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>

        {bill.discounts.length > 0 && (
          <ul className="flex flex-col gap-1">
            {bill.discounts.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 text-[15px]">
                <span>
                  {t.discount}: {d.type === 'flat' ? formatRupees(d.value) : `${d.value}%`}
                  <span className="text-sm text-muted"> · {d.reason}</span>
                </span>
                {open && canDiscount && (
                  <button
                    type="button"
                    aria-label={t.removeDiscount}
                    onClick={() =>
                      void act('remove_discount', { p_discount_id: d.id }, t.removeDiscount)
                    }
                    className="grid h-10 w-10 place-items-center rounded-full bg-surface-2 font-bold"
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}

        {bill.coupon?.code && (
          <div className="flex items-center justify-between gap-2 rounded-2xl bg-success-soft px-3 py-2 text-[15px]">
            <span className="min-w-0">
              <span aria-hidden>{bill.coupon.emoji} </span>
              <b>{bill.coupon.code}</b>
              <span className="text-sm text-muted"> · {bill.coupon.name}</span>
            </span>
            {open && canDiscount && (
              <button
                type="button"
                onClick={async () => {
                  try {
                    await removeCouponFromBill(sessionId);
                    await load();
                  } catch (e) {
                    setError(e);
                  }
                }}
                className="min-h-10 shrink-0 rounded-xl bg-surface px-3 text-xs font-extrabold text-danger"
              >
                {t.couponStaffRemove}
              </button>
            )}
          </div>
        )}

        <BillTotals bill={bill} />

        {bill.payments.length > 0 && (
          <p className="text-sm text-muted">
            {t.paymentsLabel}:{' '}
            {bill.payments
              .map(
                (p) =>
                  `${p.method.toUpperCase()} ${formatRupees(p.amount)}${p.reversed ? ' (undone)' : ''}`,
              )
              .join(' · ')}
          </p>
        )}
        {bill.close_note && (
          <p className="text-sm text-muted">
            {t.reasonLabel}: {bill.close_note}
          </p>
        )}

        {/* ---------- actions ---------- */}
        {open && !paidWaiting && mode === 'main' && (
          <div className="grid grid-cols-2 gap-2">
            {!canPay && !canDiscount && (
              <p className="col-span-2 text-sm text-muted">{t.noMoneyRights}</p>
            )}
            {canPay && (
              <Button
                className="col-span-2"
                disabled={hasPending || accepted.length === 0}
                onClick={() => setMode('pay')}
              >
                {t.paymentDone} · {formatRupees(bill.grand_total)}
              </Button>
            )}
            {hasPending && canPay && (
              <p className="col-span-2 text-sm text-muted">{t.pendingFirst}</p>
            )}
            {canDiscount && (
              <Button
                variant="secondary"
                disabled={activeItems.length === 0}
                onClick={() => setMode('discount')}
              >
                {t.addDiscount}
              </Button>
            )}
            {canPay && (
              <Button variant="secondary" onClick={() => setMode('unpaid')}>
                {t.closeUnpaid}
              </Button>
            )}
            {!atCounter && (
              <div className="col-span-2 mt-1 rounded-2xl bg-surface-2 p-3">
                <p className="mb-2 text-sm font-bold">{t.tableHandoverTitle}</p>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    variant="secondary"
                    disabled={hasPending || accepted.length === 0}
                    onClick={() =>
                      void act('move_to_counter', { p_session_id: sessionId }, t.moveToCounter)
                    }
                  >
                    {t.moveToCounter}
                  </Button>
                  {freeTables && (
                    <Button
                      variant="secondary"
                      disabled={freeTables.length === 0}
                      onClick={() => setMode('move')}
                    >
                      {t.moveTable}
                    </Button>
                  )}
                </div>
                <p className="mt-2 text-xs text-muted">
                  {hasPending ? t.pendingFirst : t.moveToCounterHelp}
                </p>
              </div>
            )}
          </div>
        )}

        {mode === 'move' && freeTables && (
          <div className="flex flex-col gap-3 rounded-2xl border-2 border-line p-3">
            <p className="font-bold">{t.moveTablePick}</p>
            <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
              {freeTables.map((ft) => (
                <button
                  key={ft.id}
                  type="button"
                  onClick={() =>
                    void act(
                      'move_table',
                      { p_session_id: sessionId, p_to_table_id: ft.id },
                      `${t.moveTable} → ${t.table} ${ft.number}`,
                    )
                  }
                  className="grid min-h-14 place-items-center rounded-2xl bg-surface-2 text-lg font-extrabold hover:bg-primary-soft"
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

        {mode === 'pay' && (
          <PayForm
            total={bill.grand_total}
            onCancel={() => setMode('main')}
            onConfirm={(payments) =>
              void act(
                'mark_paid',
                { p_session_id: sessionId, p_payments: payments },
                t.paymentDone,
              )
            }
          />
        )}
        {mode === 'discount' && (
          <DiscountForm
            items={activeItems.map((i) => ({
              id: i.id,
              label: `${i.qty} × ${i.name}`,
            }))}
            onCancel={() => setMode('main')}
            onConfirm={(d) =>
              void act(
                'add_discount',
                {
                  p_session_id: sessionId,
                  p_type: d.type,
                  p_value: d.value,
                  p_reason: d.reason,
                  p_order_item_id: d.itemId,
                },
                `${t.addDiscount} ${d.type === 'flat' ? formatRupees(d.value) : `${d.value}%`}`,
              )
            }
          />
        )}
        {mode === 'unpaid' && (
          <UnpaidForm
            total={bill.grand_total}
            onCancel={() => setMode('main')}
            onConfirm={(text, block) => void closeUnpaid(text, block)}
          />
        )}
        {mode === 'reopen' && (
          <ReasonForm
            label={t.reopenReason}
            confirm={t.reopenBill}
            danger={false}
            onCancel={() => setMode('main')}
            onConfirm={(text) =>
              void act('reopen_bill', { p_session_id: sessionId, p_reason: text }, t.reopenBill)
            }
          />
        )}

        {bill.status === 'paid' && mode === 'main' && waiting.length === 0 && (
          <div className="flex flex-col gap-2">
            {undoMsLeft > 0 && canPay ? (
              <Button
                variant="secondary"
                onClick={() => void act('undo_payment', { p_session_id: sessionId }, t.undoPayment)}
              >
                {t.undoPayment} · {Math.floor(undoMsLeft / 60000)}:
                {String(Math.floor((undoMsLeft % 60000) / 1000)).padStart(2, '0')} {t.undoLeft}
              </Button>
            ) : (
              isOwner && (
                <Button variant="secondary" onClick={() => setMode('reopen')}>
                  {t.reopenBill}
                </Button>
              )
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

function PayForm({
  total,
  onCancel,
  onConfirm,
}: {
  total: number;
  onCancel: () => void;
  onConfirm: (payments: { method: 'upi' | 'cash' | 'card'; amount: number }[]) => void;
}) {
  const [method, setMethod] = useState<Method>('upi');
  const [split, setSplit] = useState({ upi: '', cash: '', card: '' });
  const splitSum = Object.values(split).reduce((s, v) => s + (Number(v) || 0), 0);
  const splitOk =
    Math.abs(splitSum - total) < 0.005 &&
    Object.values(split).every((v) => v === '' || Number(v) > 0);
  const options: [Method, string][] = [
    ['upi', t.methodUpi],
    ['cash', t.methodCash],
    ['card', t.methodCard],
    ['split', t.methodSplit],
  ];
  return (
    <fieldset className="flex flex-col gap-2 rounded-2xl border-2 border-line p-3">
      <legend className="px-1 text-sm font-bold">{t.paymentMethod}</legend>
      <div className="grid grid-cols-4 gap-1.5">
        {options.map(([m, label]) => (
          <button
            key={m}
            type="button"
            aria-pressed={method === m}
            onClick={() => setMethod(m)}
            className={`min-h-11 rounded-xl text-sm font-bold ${method === m ? 'bg-navy text-on-navy' : 'bg-surface-2 text-ink'}`}
          >
            {label}
          </button>
        ))}
      </div>
      {method === 'split' && (
        <div className="grid grid-cols-3 gap-2">
          {(['upi', 'cash', 'card'] as const).map((m) => (
            <Input
              key={m}
              label={m.toUpperCase()}
              inputMode="decimal"
              value={split[m]}
              onChange={(e) => setSplit((s) => ({ ...s, [m]: e.target.value }))}
            />
          ))}
          <p className={`col-span-3 text-sm ${splitOk ? 'text-success' : 'text-muted'}`}>
            {t.splitMustMatch} {formatRupees(total)} ({formatRupees(splitSum)})
          </p>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t.cancel}
        </Button>
        <Button
          disabled={method === 'split' && !splitOk}
          onClick={() =>
            onConfirm(
              method === 'split'
                ? (['upi', 'cash', 'card'] as const)
                    .filter((m) => Number(split[m]) > 0)
                    .map((m) => ({ method: m, amount: Number(split[m]) }))
                : [{ method, amount: total }],
            )
          }
        >
          {t.confirmPaid}
        </Button>
      </div>
    </fieldset>
  );
}

function DiscountForm({
  items,
  onCancel,
  onConfirm,
}: {
  items: { id: string; label: string }[];
  onCancel: () => void;
  onConfirm: (d: {
    type: 'flat' | 'percent';
    value: number;
    reason: string;
    itemId: string | null;
  }) => void;
}) {
  const [type, setType] = useState<'flat' | 'percent'>('flat');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [itemId, setItemId] = useState('');
  const v = Number(value);
  const ok = v > 0 && (type === 'flat' || v <= 100) && reason.trim().length >= 2;
  return (
    <fieldset className="flex flex-col gap-2 rounded-2xl border-2 border-line p-3">
      <legend className="px-1 text-sm font-bold">{t.addDiscount}</legend>
      <div className="grid grid-cols-2 gap-2">
        {(['flat', 'percent'] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={type === k}
            onClick={() => setType(k)}
            className={`min-h-11 rounded-xl text-sm font-bold ${type === k ? 'bg-navy text-on-navy' : 'bg-surface-2 text-ink'}`}
          >
            {k === 'flat' ? t.discountFlat : t.discountPercent}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Input
          label={t.discountValue}
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        <Select label={t.discountOn} value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">{t.wholeBill}</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>
              {i.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {DISCOUNT_REASONS.map((r) => (
          <button
            key={r}
            type="button"
            onClick={() => setReason(r)}
            className="min-h-10 rounded-full bg-surface-2 px-3 text-sm font-bold"
          >
            {r}
          </button>
        ))}
      </div>
      <Input
        label={t.discountReason}
        value={reason}
        maxLength={200}
        onChange={(e) => setReason(e.target.value)}
      />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t.cancel}
        </Button>
        <Button
          disabled={!ok}
          onClick={() =>
            onConfirm({
              type,
              value: v,
              reason: reason.trim(),
              itemId: itemId || null,
            })
          }
        >
          {t.save}
        </Button>
      </div>
    </fieldset>
  );
}

function ReasonForm({
  label,
  confirm,
  danger,
  onCancel,
  onConfirm,
}: {
  label: string;
  confirm: string;
  danger: boolean;
  onCancel: () => void;
  onConfirm: (text: string) => void;
}) {
  const [text, setText] = useState('');
  return (
    <div className="flex flex-col gap-2 rounded-2xl border-2 border-line p-3">
      <Input label={label} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t.cancel}
        </Button>
        <Button
          variant={danger ? 'danger' : 'primary'}
          disabled={text.trim().length < 2}
          onClick={() => onConfirm(text.trim())}
        >
          {confirm}
        </Button>
      </div>
    </div>
  );
}

function UnpaidForm({
  total,
  onCancel,
  onConfirm,
}: {
  total: number;
  onCancel: () => void;
  onConfirm: (note: string, block: boolean) => void;
}) {
  const reasons = t.unpaidReasons.split('|');
  const [text, setText] = useState(reasons[0]);
  const [block, setBlock] = useState(true);
  return (
    <div className="flex flex-col gap-3 rounded-2xl border-2 border-[#f2b8b5] bg-[#fff6f5] p-3">
      <p className="text-base font-extrabold">{t.unpaidTitle}</p>
      <p className="text-sm text-ink-2">
        {t.unpaidHelp} <b className="tabular-nums">{formatRupees(total)}</b>
      </p>
      <div className="flex flex-wrap gap-2">
        {reasons.map((r) => (
          <button
            key={r}
            type="button"
            aria-pressed={text === r}
            onClick={() => setText(r)}
            className={`min-h-11 rounded-full px-4 text-sm font-bold ${
              text === r ? 'bg-navy text-on-navy' : 'bg-surface text-ink'
            }`}
          >
            {r}
          </button>
        ))}
      </div>
      <Input
        label={t.closeUnpaidNote}
        value={text}
        maxLength={200}
        onChange={(e) => setText(e.target.value)}
      />
      <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl bg-surface px-3 text-sm font-bold">
        <input
          type="checkbox"
          checked={block}
          onChange={(e) => setBlock(e.target.checked)}
          className="h-5 w-5 accent-[var(--accent-ui)]"
        />
        {t.unpaidBlock}
      </label>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t.cancel}
        </Button>
        <Button
          variant="danger"
          disabled={text.trim().length < 2}
          onClick={() => onConfirm(text.trim(), block)}
        >
          {t.unpaidConfirm}
        </Button>
      </div>
    </div>
  );
}
