import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { formatRupees } from '../lib/format';
import {
  cachedBoard,
  fetchBoard,
  keepScreenOn,
  listenToRestaurant,
  playNewOrderSound,
  releaseScreen,
  tableState,
  unlockSound,
  type LiveBoard,
  type PendingOrder,
  type TableState,
} from '../lib/live';
import { newId, useOnline } from '../lib/net';
import { enablePush } from '../lib/push';
import { ownerOutbox, type OutboxAction } from '../lib/outbox';
import { BillSheet } from './BillSheet';
import { t } from '../lib/strings';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, SkeletonList } from '../ui';
import { OrderPopup } from './OrderPopup';
import { useOwner } from './OwnerLayout';
import { LIVE_CHANGED_EVENT, SYNCED_EVENT, useOutboxItems } from './useSync';

const POLL_MS = 20_000;

const STATE_STYLE: Record<TableState, { box: string; label: string }> = {
  closed: { box: 'bg-surface-2 text-muted border-line', label: t.tableStatusClosed },
  free: { box: 'bg-surface text-ink border-line', label: t.tableStatusFree },
  pending: { box: 'bg-primary text-on-primary border-primary', label: t.tableStatusPending },
  active: { box: 'bg-success-soft text-success border-success', label: t.tableStatusActive },
  bill: { box: 'bg-info-soft text-info border-info', label: t.tableStatusBill },
};

export function LivePage() {
  const { restaurant, syncNow } = useOwner();
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const online = useOnline();
  const outbox = useOutboxItems();

  const [board, setBoard] = useState<LiveBoard | null>(() => cachedBoard(restaurant.id));
  const [loadError, setLoadError] = useState(false);
  const [shiftOn, setShiftOn] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  // Orders the owner already answered on this screen (hidden until the server confirms).
  const [handled, setHandled] = useState<Set<string>>(new Set());
  const seen = useRef<Set<string> | null>(null);

  const load = useCallback(async () => {
    try {
      const b = await fetchBoard(restaurant.id);
      setBoard(b);
      setLoadError(false);
    } catch {
      setLoadError(true); // keep showing the last saved board
    }
  }, [restaurant.id]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), POLL_MS);
    const onVisible = () => document.visibilityState === 'visible' && void load();
    const onSynced = () => void load();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener(SYNCED_EVENT, onSynced);
    const stop = listenToRestaurant(restaurant.id, () => {
      void load();
      window.dispatchEvent(new Event(LIVE_CHANGED_EVENT));
    });
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener(SYNCED_EVENT, onSynced);
      stop();
    };
  }, [load, restaurant.id]);

  // Orders that already have an action waiting in the outbox are not asked again.
  const waitingTargets = useMemo(
    () => new Set(outbox.filter((a) => a.status === 'waiting').map((a) => a.targetId)),
    [outbox],
  );
  const queue = useMemo(
    () => (board?.pending ?? []).filter((o) => !waitingTargets.has(o.id) && !handled.has(o.id)),
    [board, waitingTargets, handled],
  );

  const visibleQueue = queue.filter((o) => !hidden.has(o.id));
  const current = visibleQueue[0] ?? null;

  // Sound + title when a NEW order id appears.
  useEffect(() => {
    const ids = new Set((board?.pending ?? []).map((o) => o.id));
    if (seen.current) {
      const fresh = [...ids].some((id) => !seen.current!.has(id));
      if (fresh && shiftOn) playNewOrderSound();
    }
    seen.current = ids;
    document.title = ids.size > 0 ? `(${ids.size}) ${t.newOrder} · ${t.appName}` : t.appName;
  }, [board, shiftOn]);
  useEffect(() => () => void (document.title = t.appName), []);

  useEffect(() => () => releaseScreen(), []);

  const startShift = async () => {
    unlockSound();
    playNewOrderSound();
    await keepScreenOn();
    setShiftOn(true);
    // Background notifications are a bonus: never block the shift if they fail.
    void enablePush().catch(() => undefined);
  };

  const enqueue = async (
    kind: OutboxAction['kind'],
    args: Record<string, unknown>,
    targetId: string,
    label: string,
  ) => {
    if (kind !== 'set_table_open') setHandled((h) => new Set(h).add(targetId));
    await ownerOutbox().add({ id: newId(), userId, kind, args, targetId, label });
    await syncNow();
  };

  const decide = (
    o: PendingOrder,
    decision: 'accept' | 'reject',
    extra: { reason?: string; remove?: string[] },
  ) =>
    enqueue(
      'decide_order',
      {
        p_order_id: o.id,
        p_decision: decision,
        p_reason: extra.reason ?? null,
        p_remove_item_ids: extra.remove ?? [],
      },
      o.id,
      `${decision === 'accept' ? t.accept : t.reject} · ${t.table} ${o.table_number} · ${t.round} ${o.round_no}`,
    );

  const [billFor, setBillFor] = useState<string | null>(null);
  const paidWaiting = useMemo(
    () =>
      new Set(
        outbox
          .filter((a) => a.status === 'waiting' && a.kind === 'mark_paid')
          .map((a) => a.targetId),
      ),
    [outbox],
  );

  return (
    <>
      <PageHeader
        title={t.liveTitle}
        subtitle={restaurant.name}
        actions={
          <>
            {queue.length > 0 && (
              <button
                type="button"
                onClick={() => setHidden(new Set())}
                className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-primary px-4 font-extrabold text-on-primary"
              >
                <span data-testid="pending-count">{queue.length}</span> {t.pendingOrders}
              </button>
            )}
            {shiftOn ? (
              <Badge tone="success">{t.shiftOn}</Badge>
            ) : (
              <Button onClick={() => void startShift()}>{t.startShift}</Button>
            )}
          </>
        }
      />

      {(!online || loadError) && board && (
        <p
          role="status"
          className="mb-3 rounded-2xl bg-warning-soft p-3 text-base font-bold text-warning"
        >
          {t.ownerOfflineNote}
        </p>
      )}

      {!board ? (
        loadError ? (
          <ErrorState onRetry={() => void load()} />
        ) : (
          <SkeletonList rows={4} />
        )
      ) : board.tables.length === 0 ? (
        <EmptyState
          title={t.noTables}
          action={
            <Link to="/owner/tables" className="font-bold text-accent-text underline">
              {t.navTables}
            </Link>
          }
        />
      ) : (
        <>
          {queue.length === 0 && <p className="mb-3 text-base text-muted">{t.liveEmpty}</p>}
          <ul
            className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6"
            aria-label={t.navTables}
          >
            {board.tables.map((tbl) => {
              const st = tableState(tbl, board.strict_mode);
              const style = STATE_STYLE[st];
              const firstPending = queue.find((o) => o.table_number === tbl.number);
              const syncing = waitingTargets.has(tbl.id);
              return (
                <li key={tbl.id}>
                  {tbl.session ? (
                    <button
                      type="button"
                      onClick={() =>
                        firstPending
                          ? setHidden((h) => {
                              const n = new Set(h);
                              n.delete(firstPending.id);
                              return n;
                            })
                          : setBillFor(tbl.session!.id)
                      }
                      aria-label={`${t.table} ${tbl.number}: ${firstPending ? t.newOrder : t.viewBill}`}
                      className={`flex min-h-24 w-full flex-col justify-between gap-1 rounded-2xl border-2 p-3 text-left ${style.box}`}
                      data-testid={`table-${tbl.number}`}
                      data-state={st}
                    >
                      <span className="flex w-full items-start justify-between gap-1">
                        <span className="text-2xl font-extrabold leading-none">{tbl.number}</span>
                        <span className="text-[11px] font-extrabold uppercase leading-tight tracking-wide">
                          {style.label}
                        </span>
                      </span>
                      {paidWaiting.has(tbl.session.id) ? (
                        <span className="text-xs font-bold">{t.paidWaitingSync}</span>
                      ) : (
                        <span className="text-[15px] font-bold tabular-nums">
                          {formatRupees(tbl.session.grand_total)}
                        </span>
                      )}
                    </button>
                  ) : (
                    <div
                      className={`flex min-h-24 flex-col justify-between gap-1 rounded-2xl border-2 p-3 ${style.box}`}
                      data-testid={`table-${tbl.number}`}
                      data-state={st}
                    >
                      <span className="flex items-start justify-between gap-1">
                        <span className="text-2xl font-extrabold leading-none">{tbl.number}</span>
                        <span className="text-[11px] font-extrabold uppercase leading-tight tracking-wide">
                          {style.label}
                        </span>
                      </span>
                      {tbl.label && <span className="truncate text-xs">{tbl.label}</span>}
                      {st === 'closed' && (
                        <button
                          type="button"
                          disabled={syncing}
                          onClick={() =>
                            void enqueue(
                              'set_table_open',
                              { p_table_id: tbl.id, p_open: true },
                              tbl.id,
                              `${t.openTable} · ${t.table} ${tbl.number}`,
                            )
                          }
                          className="min-h-10 rounded-xl bg-navy px-2 text-xs font-extrabold text-on-navy disabled:opacity-60"
                        >
                          {syncing ? t.waitingToSync : t.openTable}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}

      <Card className="mt-3 p-3 md:hidden">
        <div className="grid grid-cols-2 gap-2">
          <Link
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-surface-2 px-4 font-bold"
            to="/owner/history"
          >
            {t.navHistory}
          </Link>
          <Link
            className="inline-flex min-h-11 items-center justify-center rounded-xl bg-surface-2 px-4 font-bold"
            to="/owner/analytics"
          >
            {t.navAnalytics}
          </Link>
        </div>
      </Card>

      {billFor && <BillSheet sessionId={billFor} onClose={() => setBillFor(null)} />}

      {current && (
        <OrderPopup
          key={current.id}
          order={current}
          position={1}
          total={visibleQueue.length}
          onClose={() => setHidden((h) => new Set(h).add(current.id))}
          onAccept={(remove) => void decide(current, 'accept', { remove })}
          onReject={(reason) => void decide(current, 'reject', { reason })}
          onBlock={() =>
            void enqueue(
              'block_device',
              { p_order_id: current.id, p_reason: null },
              current.id,
              `${t.blockDevice} · ${t.table} ${current.table_number}`,
            )
          }
        />
      )}
    </>
  );
}
