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
import { t } from '../lib/strings';
import { Badge, Button, Card, EmptyState, ErrorState, PageHeader, SkeletonList } from '../ui';
import { OrderPopup } from './OrderPopup';
import { useOwner } from './OwnerLayout';
import { SYNCED_EVENT, useOutboxItems } from './useSync';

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
    const stop = listenToRestaurant(restaurant.id, () => void load());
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

  const waiting = outbox.filter((a) => a.status === 'waiting');
  const failed = outbox.filter((a) => a.status === 'failed');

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

      {waiting.length > 0 && (
        <Card className="mb-3 border-warning bg-warning-soft">
          <p className="text-base font-bold text-warning" role="status">
            <span data-testid="sync-waiting">{waiting.length}</span> {t.syncWaitingCount}
          </p>
          <ul className="mt-2 flex flex-col gap-1">
            {waiting.map((a) => (
              <li key={a.id} className="flex items-center gap-2 text-base">
                <Badge tone="warning">{t.waitingToSync}</Badge>
                {a.label}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {failed.length > 0 && (
        <Card className="mb-3 border-danger">
          <p className="text-base font-extrabold text-danger" role="alert">
            {t.couldNotSync}
          </p>
          <p className="text-sm text-muted">{t.couldNotSyncBody}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {failed.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-base">
                  <strong>{a.label}</strong> — {a.error}
                </span>
                <Button variant="secondary" onClick={() => void ownerOutbox().dismiss(a.id)}>
                  {t.dismiss}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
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
            className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
            aria-label={t.navTables}
          >
            {board.tables.map((tbl) => {
              const st = tableState(tbl, board.strict_mode);
              const style = STATE_STYLE[st];
              const firstPending = queue.find((o) => o.table_number === tbl.number);
              const syncing = waitingTargets.has(tbl.id);
              return (
                <li key={tbl.id}>
                  <div
                    className={`flex min-h-32 flex-col justify-between gap-2 rounded-3xl border-2 p-4 ${style.box}`}
                    data-testid={`table-${tbl.number}`}
                    data-state={st}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-2xl font-extrabold">{tbl.number}</p>
                      <span className="text-xs font-extrabold uppercase tracking-wide">
                        {style.label}
                      </span>
                    </div>
                    {tbl.label && <p className="text-sm">{tbl.label}</p>}
                    {tbl.session && (
                      <p className="text-base font-bold tabular-nums">
                        {formatRupees(tbl.session.grand_total)}
                      </p>
                    )}
                    {firstPending && (
                      <button
                        type="button"
                        onClick={() =>
                          setHidden((h) => {
                            const n = new Set(h);
                            n.delete(firstPending.id);
                            return n;
                          })
                        }
                        className="min-h-11 rounded-xl bg-navy px-3 text-sm font-extrabold text-on-navy"
                      >
                        {t.newOrder}
                      </button>
                    )}
                    {st === 'closed' && (
                      <Button
                        variant="secondary"
                        disabled={syncing}
                        onClick={() =>
                          void enqueue(
                            'set_table_open',
                            { p_table_id: tbl.id, p_open: true },
                            tbl.id,
                            `${t.openTable} · ${t.table} ${tbl.number}`,
                          )
                        }
                      >
                        {syncing ? t.waitingToSync : t.openTable}
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}

      <Card className="mt-4 md:hidden">
        <div className="flex flex-wrap gap-2">
          <Link
            className="inline-flex min-h-12 items-center rounded-xl bg-surface-2 px-5 font-bold"
            to="/owner/history"
          >
            {t.navHistory}
          </Link>
          <Link
            className="inline-flex min-h-12 items-center rounded-xl bg-surface-2 px-5 font-bold"
            to="/owner/analytics"
          >
            {t.navAnalytics}
          </Link>
        </div>
      </Card>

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
