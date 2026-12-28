import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as api from '../lib/api';
import { useAuth } from '../lib/auth';
import { fetchAnalytics, istDate, type Analytics } from '../lib/billing';
import { reasonText } from '../lib/cancel';
import { friendlyError } from '../lib/errors';
import { featureOn } from '../lib/features';
import { formatRupees } from '../lib/format';
import {
  billsOf,
  cachedBoard,
  CANCELLED_SHOW_MIN,
  COOK_LATE_MIN,
  fetchBoard,
  listenToRestaurant,
  playCallSound,
  playNewOrderSound,
  REPEAT_BEEP_MS,
  sortInbox,
  waitedMinutes,
  type CancelRequest,
  type LiveBoard,
  type LiveCall,
  type LiveTable,
  type ParcelCancelRequest,
  type PendingOrder,
} from '../lib/live';
import { newId, useOnline } from '../lib/net';
import { ownerOutbox, type OutboxAction } from '../lib/outbox';
import { decideParcelCancel, fetchLiveParcels, type Parcel } from '../lib/parcel';
import { t } from '../lib/strings';
import { EmptyState, ErrorState, SkeletonList, useToast } from '../ui';
import { BillSheet } from './BillSheet';
import { CancelAlert } from './CancelCards';
import { KitchenBoard, parcelBuckets, type Lane } from './KitchenBoard';
import { useKot } from './kot';
import { OrderPopup } from './OrderPopup';
import { useOwner } from './OwnerLayout';
import { useShift } from './shift';
import { TablesBar, useTableSwitch } from './TablesBar';
import { TableSheet } from './TableSheet';
import { LIVE_CHANGED_EVENT, SYNCED_EVENT, useOutboxItems } from './useSync';

const POLL_MS = 20_000;

const clock = (now: number) =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: '2-digit',
  }).format(now);

/** Small on/off button in the header: "Taking orders", "Parcel on"… */
function Pill({
  on,
  label,
  name,
  disabled,
  onClick,
  testId,
}: {
  on: boolean;
  label: string;
  /** Fixed name for screen readers. */
  name: string;
  disabled?: boolean;
  onClick: () => void;
  testId?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={name}
      disabled={disabled}
      onClick={onClick}
      data-testid={testId}
      className="flex min-h-11 items-center gap-2.5 rounded-[10px] border border-lv-line bg-surface px-3.5 text-[15px] font-semibold text-lv-ink disabled:opacity-60"
    >
      <span
        aria-hidden
        className={`h-2.5 w-2.5 rounded-full ring-[3px] ${on ? 'bg-lv-on ring-lv-mint' : 'bg-lv-late ring-danger-soft'}`}
      />
      {label}
    </button>
  );
}

function LaneTab({
  on,
  label,
  count,
  tone,
  onClick,
}: {
  on: boolean;
  label: string;
  count: string | number;
  tone?: 'new' | 'late';
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={on}
      onClick={onClick}
      className={`flex min-h-[62px] flex-col items-center justify-center gap-0.5 rounded-[11px] px-1 py-1.5 ${
        on ? 'bg-lv-deep text-white' : 'bg-lv-bg text-lv-ink'
      }`}
    >
      <span
        className={`min-w-[1.1rem] rounded-lg px-2 py-0.5 text-center text-[19px] font-extrabold leading-tight tabular-nums ${
          tone === 'new'
            ? 'bg-lv-new text-[#12211b]'
            : tone === 'late'
              ? 'bg-lv-late text-white'
              : ''
        }`}
      >
        {count}
      </span>
      <span className="text-sm font-semibold">{label}</span>
    </button>
  );
}

/** The owner's live board: tables with switches, then New → Cooking → Counter. */
export function LivePage() {
  const { restaurant, syncNow, isOwner, staff } = useOwner();
  const canDiscount = isOwner || staff.can_discount;
  // Today's sales + orders per hour for the owner (staff cannot see money totals).
  const [today, setToday] = useState<Analytics | null>(null);
  const { session } = useAuth();
  const userId = session?.user.id ?? '';
  const online = useOnline();
  const outbox = useOutboxItems();

  const [board, setBoard] = useState<LiveBoard | null>(() => cachedBoard(restaurant.id));
  const [loadError, setLoadError] = useState(false);
  const { shiftOn, startShift, endShift } = useShift();
  const { feed: feedKot } = useKot();
  // The order opened in the full popup (details / remove items / reject reason / block)
  const [detail, setDetail] = useState<{
    id: string;
    rejecting: boolean;
  } | null>(null);
  // Live clock so waiting timers and the red "late" state update on their own
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  // Orders the owner already answered on this screen (hidden until the server confirms).
  const [handled, setHandled] = useState<Set<string>>(new Set());
  const seen = useRef<Set<string> | null>(null);
  // Calls answered on this screen, shown as such until the server agrees.
  const [callLocal, setCallLocal] = useState<Map<string, 'accepted' | 'done'>>(new Map());
  const seenCalls = useRef<Set<string> | null>(null);

  const [parcels, setParcels] = useState<Parcel[]>([]);
  const [hasParcelQr, setHasParcelQr] = useState(true);
  const [parcelAccepting, setParcelAccepting] = useState(true);
  const load = useCallback(async () => {
    try {
      const b = await fetchBoard(restaurant.id);
      setBoard(b);
      feedKot({ board: b });
      setLoadError(false);
    } catch {
      setLoadError(true); // keep showing the last saved board
    }
    // parcel orders: separate list, never part of a table bill
    fetchLiveParcels()
      .then((r) => {
        setParcels(r.parcels);
        feedKot({ parcels: r.parcels });
        setHasParcelQr(r.has_qr);
        setParcelAccepting(r.accepting ?? true);
      })
      .catch(() => undefined);
    if (isOwner) {
      const d = istDate();
      fetchAnalytics(d, d)
        .then(setToday)
        .catch(() => undefined); // optional extra: never blocks the live board
    }
  }, [restaurant.id, isOwner, feedKot]);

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
    () =>
      sortInbox(
        (board?.pending ?? []).filter((o) => !waitingTargets.has(o.id) && !handled.has(o.id)),
      ),
    [board, waitingTargets, handled],
  );
  const cancels = useMemo(
    () =>
      (board?.cancel_requests ?? []).filter(
        (c) => !waitingTargets.has(`cancel:${c.id}`) && !handled.has(`cancel:${c.id}`),
      ),
    [board, waitingTargets, handled],
  );
  const current = detail ? (queue.find((o) => o.id === detail.id) ?? null) : null;
  const openOrder = (id: string, rejecting = false) => setDetail({ id, rejecting });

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

  // A NEW parcel order or add-on rings too.
  const parcelFeature = featureOn(restaurant.features, 'parcel'); // admin switch
  const parcelsShown = parcelFeature ? parcels : [];
  const parcelPending = parcelsShown.flatMap((p) => p.rounds.filter((r) => r.status === 'pending'));
  const seenParcel = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set(parcelPending.map((r) => r.id));
    if (seenParcel.current && shiftOn && [...ids].some((id) => !seenParcel.current!.has(id))) {
      playNewOrderSound();
    }
    seenParcel.current = ids;
  }, [parcels, shiftOn]); // oxlint-disable-line react-hooks/exhaustive-deps

  // Guest cancels (shown 10 min) and parcel cancel requests
  const guestCancelled = useMemo(
    () =>
      (board?.guest_cancelled ?? []).filter((c) => waitedMinutes(c.at, now) < CANCELLED_SHOW_MIN),
    [board, now],
  );
  const parcelCancels = useMemo(
    () =>
      parcelFeature
        ? (board?.parcel_cancel_requests ?? []).filter((c) => !handled.has(`pcancel:${c.id}`))
        : [],
    [board, handled, parcelFeature],
  );
  // Red banner for the newest guest cancel / parcel request this screen has not shown yet.
  const [cancelAlert, setCancelAlert] = useState<{ title: string; body: string } | null>(null);
  const seenGuestCancels = useRef<Set<string> | null>(null);
  useEffect(() => {
    const all = [
      ...(board?.guest_cancelled ?? []).map((c) => ({
        id: `g:${c.id}`,
        title: `${c.kind === 'parcel' ? `${t.parcelToken} ${c.token_no}` : `${t.table} ${c.table_number}`} ${t.alertCancelled}`,
        body: `${t.cancelReasonLabel}: ${reasonText(c.reason, c.note)}`,
      })),
      ...(board?.parcel_cancel_requests ?? []).map((c) => ({
        id: `p:${c.id}`,
        title: `${t.parcelToken} ${c.token_no} ${t.alertAsksCancel}`,
        body: `${t.cancelReasonLabel}: ${reasonText(c.reason, c.note)}`,
      })),
    ];
    if (seenGuestCancels.current) {
      const fresh = all.find((a) => !seenGuestCancels.current!.has(a.id));
      if (fresh) {
        setCancelAlert({ title: fresh.title, body: fresh.body });
        if (shiftOn) playNewOrderSound();
      }
    }
    seenGuestCancels.current = new Set(all.map((a) => a.id));
  }, [board, shiftOn]);

  const answerParcelCancel = async (c: ParcelCancelRequest, allow: boolean) => {
    await decideParcelCancel(c.id, allow);
    setHandled((h) => new Set(h).add(`pcancel:${c.id}`));
    setCancelAlert(null);
    await load();
  };

  // While anything waits (order, cancel request, parcel), beep again every 30 seconds.
  const waitingCount = queue.length + cancels.length + parcelCancels.length + parcelPending.length;
  useEffect(() => {
    if (!shiftOn || waitingCount === 0) return;
    const id = window.setInterval(() => playNewOrderSound(), REPEAT_BEEP_MS);
    return () => window.clearInterval(id);
  }, [shiftOn, waitingCount]);

  // A NEW cancel request also rings once.
  const seenCancels = useRef<Set<string> | null>(null);
  useEffect(() => {
    const ids = new Set((board?.cancel_requests ?? []).map((c) => c.id));
    if (seenCancels.current && shiftOn && [...ids].some((id) => !seenCancels.current!.has(id))) {
      playNewOrderSound();
    }
    seenCancels.current = ids;
  }, [board, shiftOn]);
  useEffect(() => () => void (document.title = t.appName), []);

  // Calls from tables (with this screen's own presses applied on top)
  const calls = useMemo(
    () =>
      (board?.calls ?? [])
        .filter((c) => callLocal.get(c.id) !== 'done')
        .map((c) =>
          callLocal.get(c.id) === 'accepted' ? { ...c, status: 'accepted' as const } : c,
        )
        .sort((a, b) => (a.status === b.status ? 0 : a.status === 'open' ? -1 : 1)),
    [board, callLocal],
  );

  // Ding-dong when a NEW call appears; the tab title counts open calls too.
  useEffect(() => {
    const ids = new Set((board?.calls ?? []).filter((c) => c.status === 'open').map((c) => c.id));
    if (seenCalls.current && shiftOn && [...ids].some((id) => !seenCalls.current!.has(id))) {
      playCallSound();
    }
    seenCalls.current = ids;
    const orders = board?.pending.length ?? 0;
    const open = ids.size;
    if (orders + open > 0)
      document.title = `(${orders + open}) ${orders ? t.newOrder : t.callsTitle} · ${t.appName}`;
  }, [board, shiftOn]);

  const enqueue = async (
    kind: OutboxAction['kind'],
    args: Record<string, unknown>,
    targetId: string,
    label: string,
  ) => {
    if (kind !== 'set_table_open') setHandled((h) => new Set(h).add(targetId));
    await ownerOutbox().add({
      id: newId(),
      userId,
      kind,
      args,
      targetId,
      label,
    });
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

  const answerCancel = (c: CancelRequest, allow: boolean) =>
    void enqueue(
      'decide_cancel',
      { p_order_id: c.id, p_allow: allow },
      `cancel:${c.id}`,
      `${allow ? t.cancelAllow : t.cancelKeep} · ${t.table} ${c.table_number} · ${t.round} ${c.round_no}`,
    );

  const actOnCall = (c: LiveCall, action: 'accept' | 'done') => {
    setCallLocal((m) => new Map(m).set(c.id, action === 'accept' ? 'accepted' : 'done'));
    void enqueue(
      'service_request',
      { p_request_id: c.id, p_action: action },
      c.id,
      `${action === 'accept' ? t.callSendStaff : t.callMarkDone} · ${t.table} ${c.table_number}`,
    );
  };

  const toast = useToast();
  /** Phones show one lane at a time. */
  const [lane, setLane] = useState<Lane>('new');
  const [tableFor, setTableFor] = useState<string | null>(null);
  const [billFor, setBillFor] = useState<string | null>(null);
  const { enabled: kotOn, settings: kot, change: changeKot } = useKot();
  const canPay = isOwner || staff.can_mark_paid;

  const tables = board?.tables ?? [];
  const accepting = board?.accepting_orders ?? true; // whole-shop switch for table orders
  const offTables = board?.off_tables ?? [];
  const isOn = (id: string) => accepting && !offTables.includes(id);
  const { busy: switching, setTables } = useTableSwitch(accepting, load);
  const running = tables.reduce(
    (sum, x) => sum + billsOf(x).reduce((s, b) => s + b.grand_total, 0),
    0,
  );
  const calling = new Map(
    calls.filter((c) => c.status === 'open').map((c) => [c.table_id, c.kind] as const),
  );
  const billsAsked = tables.flatMap((x) =>
    billsOf(x)
      .filter((b) => b.status === 'bill_requested' && !waitingTargets.has(b.id))
      .map((b) => ({ ...b, table_id: x.id, table_number: x.number })),
  );
  const counterBills = (board?.counter_bills ?? []).filter((b) => !waitingTargets.has(b.id));
  const meta = new Map((board?.pending_meta ?? []).map((m) => [m.id, m]));
  const opened = tableFor ? tables.find((x) => x.id === tableFor) : undefined;
  const freeTables = tables
    .filter((x) => billsOf(x).length === 0)
    .map((x) => ({ id: x.id, number: x.number, label: x.label }));

  const flipShop = async () => {
    try {
      await api.setAcceptingOrders(!accepting);
      await load();
      toast.show(accepting ? t.shopClosedToast : t.shopOpenedToast);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
  };
  const flipParcel = async () => {
    try {
      await api.setParcelAccepting(!parcelAccepting);
      setParcelAccepting(!parcelAccepting);
      toast.show(parcelAccepting ? t.parcelClosedToast : t.parcelOpenedToast);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
  };
  const flipTable = (tb: LiveTable) =>
    void setTables(
      [tb.id],
      !isOn(tb.id),
      `${t.table} ${tb.number} · ${isOn(tb.id) ? t.tableOffToast : t.tableOnToast}`,
    );

  /** Several actions for one press (pay together, move everyone): saved one by one, then sent. */
  const addAll = async (actions: Pick<OutboxAction, 'kind' | 'args' | 'targetId' | 'label'>[]) => {
    for (const a of actions) await ownerOutbox().add({ id: newId(), userId, ...a });
    await syncNow();
    await load();
  };

  // phone tab numbers
  const buckets = parcelBuckets(parcelsShown);
  const newCount = waitingCount + guestCancelled.length + calls.length;
  const kitchen = board?.kitchen ?? [];
  const cookCount = kitchen.length + buckets.preparing.length;
  const anyLate = kitchen.some((k) => waitedMinutes(k.decided_at, now) >= COOK_LATE_MIN);
  const counterCount =
    billsAsked.length + counterBills.length + buckets.toPay.length + buckets.ready.length;
  const onCount = tables.filter((x) => isOn(x.id)).length;

  return (
    <>
      <h1 className="sr-only">{t.liveTitle}</h1>
      {/* ---------- top line: shop, time, money, switches ---------- */}
      <header className="sticky top-0 z-30 border-b border-lv-line-2 bg-surface md:static">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-3 pb-2.5 pt-3 md:px-6 md:pb-3">
          <p className="min-w-0 flex-1 truncate text-xl font-extrabold tracking-tight text-lv-ink md:flex-none">
            {restaurant.name}
          </p>
          <p className="hidden text-xl font-bold tabular-nums text-lv-ink md:block">{clock(now)}</p>
          <p className="hidden gap-x-5 text-[15px] text-lv-muted md:ml-auto md:flex">
            <span>
              {t.liveRunning}{' '}
              <b className="font-bold tabular-nums text-lv-ink">{formatRupees(running)}</b>
            </span>
            {isOwner && today && (
              <span>
                {t.liveToday}{' '}
                <b className="font-bold tabular-nums text-lv-ink">
                  {formatRupees(Math.round(today.sales))}
                </b>
              </span>
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            <Pill
              testId="shop-switch"
              name={t.switchButtonOpen}
              on={accepting}
              label={accepting ? t.switchButtonOpen : t.ordersClosed}
              disabled={!board}
              onClick={() => void flipShop()}
            />
            <span className="hidden gap-2 md:flex">
              {parcelFeature && hasParcelQr && (
                <Pill
                  testId="parcel-switch"
                  name={t.laneParcel}
                  on={parcelAccepting}
                  label={parcelAccepting ? t.parcelSwitchOn : t.parcelSwitchOff}
                  onClick={() => void flipParcel()}
                />
              )}
              {kotOn && (
                <Pill
                  name={t.kotAutoShort}
                  on={kot.auto}
                  label={kot.auto ? t.kotAutoShort : t.autoPrintOff}
                  onClick={() => changeKot({ auto: !kot.auto })}
                />
              )}
              <Pill
                name={t.orderSound}
                on={shiftOn}
                label={shiftOn ? t.soundOn : t.soundOff}
                onClick={() => (shiftOn ? endShift() : void startShift())}
              />
            </span>
          </div>
        </div>
        {/* phones: choose the lane */}
        <div
          role="tablist"
          aria-label={t.liveTitle}
          className="grid grid-cols-4 gap-1.5 px-3 pb-3 md:hidden"
        >
          <LaneTab
            on={lane === 'new'}
            label={t.colNew}
            count={newCount}
            tone={newCount > 0 ? 'new' : undefined}
            onClick={() => setLane('new')}
          />
          <LaneTab
            on={lane === 'cook'}
            label={t.laneCooking}
            count={cookCount}
            tone={anyLate ? 'late' : undefined}
            onClick={() => setLane('cook')}
          />
          <LaneTab
            on={lane === 'counter'}
            label={t.laneCounter}
            count={counterCount}
            onClick={() => setLane('counter')}
          />
          <LaneTab
            on={lane === 'tables'}
            label={t.tabTables}
            count={`${onCount}/${tables.length}`}
            onClick={() => setLane('tables')}
          />
        </div>
      </header>

      {(((!online || loadError) && board) || cancelAlert) && (
        <div className="px-3 pt-3 md:px-6">
          {(!online || loadError) && board && (
            <p
              role="status"
              className="rounded-xl bg-warning-soft p-3 text-base font-bold text-warning"
            >
              {t.ownerOfflineNote}
            </p>
          )}
          {cancelAlert && (
            <CancelAlert
              title={cancelAlert.title}
              body={cancelAlert.body}
              onDismiss={() => setCancelAlert(null)}
            />
          )}
        </div>
      )}

      {!board ? (
        <div className="p-3 md:px-6">
          {loadError ? <ErrorState onRetry={() => void load()} /> : <SkeletonList rows={4} />}
        </div>
      ) : (
        <>
          {tables.length === 0 ? (
            <div className={`p-3 md:block md:px-6 ${lane === 'tables' ? '' : 'hidden'}`}>
              <EmptyState
                title={t.noTables}
                action={
                  <Link to="/owner/tables" className="font-bold text-accent-text underline">
                    {t.navTables}
                  </Link>
                }
              />
            </div>
          ) : (
            <TablesBar
              className={lane === 'tables' ? 'flex' : 'hidden md:flex'}
              tables={tables}
              offTables={offTables}
              accepting={accepting}
              strict={board.strict_mode}
              calling={calling}
              waiting={waitingTargets}
              onOpen={(tb) => setTableFor(tb.id)}
              onSeat={(tb) =>
                void enqueue(
                  'set_table_open',
                  { p_table_id: tb.id, p_open: true },
                  tb.id,
                  `${t.openTable} · ${t.table} ${tb.number}`,
                )
              }
              onChanged={load}
            />
          )}
          <KitchenBoard
            lane={lane}
            guestCancelled={guestCancelled}
            parcelCancels={parcelCancels}
            onParcelCancelAnswer={answerParcelCancel}
            orders={queue}
            meta={meta}
            cancels={cancels}
            calls={calls}
            kitchen={kitchen}
            parcels={parcelsShown}
            billsAsked={billsAsked}
            counterBills={counterBills}
            now={now}
            soundOn={shiftOn}
            canDecideCancel={canDiscount}
            canPay={canPay}
            onAccept={(o) => void decide(o, 'accept', {})}
            onReject={(o) => openOrder(o.id, true)}
            onDetails={(o) => openOrder(o.id)}
            onCancelAnswer={answerCancel}
            onCall={actOnCall}
            onBill={setBillFor}
            onStartShift={() => void startShift()}
            onChanged={load}
            counterNote={
              /* no Parcel QR yet: one small nudge for the owner */
              isOwner && parcelFeature && !hasParcelQr ? (
                <Link
                  to="/owner/tables#parcel-qr"
                  className="rounded-xl border border-dashed border-lv-line p-3.5 text-[15px] text-lv-muted"
                >
                  <b className="block text-base text-lv-ink">{t.parcelNoQrTitle}</b>
                  {t.parcelNoQrBody}
                  <span className="mt-1.5 block font-bold text-lv-ink underline underline-offset-4">
                    {t.parcelNoQrAction}
                  </span>
                </Link>
              ) : null
            }
          />
        </>
      )}

      {opened && !current && !billFor && (
        <TableSheet
          key={opened.id}
          table={opened}
          on={isOn(opened.id)}
          switching={switching !== null}
          orders={queue.filter((o) => o.table_number === opened.number)}
          newPhone={(id) => meta.get(id)?.new_phone ?? false}
          freeTables={freeTables}
          canPay={canPay}
          now={now}
          onFlip={() => flipTable(opened)}
          onAccept={(o) => void decide(o, 'accept', {})}
          onReject={(o) => openOrder(o.id, true)}
          onDetails={(o) => openOrder(o.id)}
          onPayAll={(list) =>
            addAll(
              list.map((b) => ({
                kind: 'mark_paid' as const,
                args: { p_session_id: b.id, p_payments: b.payments },
                targetId: b.id,
                label: `${t.paymentDone} · ${t.table} ${opened.number}`,
              })),
            )
          }
          onMoveAll={async (ids, to) => {
            setTableFor(null);
            await addAll(
              ids.map((id) => ({
                kind: 'move_table' as const,
                args: { p_session_id: id, p_to_table_id: to.id },
                targetId: id,
                label: `${t.moveTable} → ${t.table} ${to.number}`,
              })),
            );
          }}
          onPaidBill={setBillFor}
          onClose={() => setTableFor(null)}
        />
      )}

      {billFor && (
        <BillSheet sessionId={billFor} onClose={() => setBillFor(null)} freeTables={freeTables} />
      )}

      {current && (
        <OrderPopup
          key={current.id}
          order={current}
          position={queue.indexOf(current) + 1}
          total={queue.length}
          startRejecting={detail?.rejecting}
          onClose={() => setDetail(null)}
          onAccept={(remove) => {
            setDetail(null);
            void decide(current, 'accept', { remove });
          }}
          onReject={(reason) => {
            setDetail(null);
            void decide(current, 'reject', { reason });
          }}
          onBlock={() => {
            setDetail(null);
            void enqueue(
              'block_device',
              { p_order_id: current.id, p_reason: null },
              current.id,
              `${t.blockDevice} · ${t.table} ${current.table_number}`,
            );
          }}
        />
      )}
    </>
  );
}
