import { useState, type ReactNode } from 'react';
import * as api from '../lib/api';
import { reasonText, tableToken } from '../lib/cancel';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { parcelTickets, tableTicket, type KotTicket } from '../lib/kot';
import {
  COOK_LATE_MIN,
  COOK_SLOW_MIN,
  isLate,
  waitedMinutes,
  type CancelRequest,
  type CounterBill,
  type GuestCancelled,
  type KitchenRound,
  type LiveBill,
  type LiveCall,
  type ParcelCancelRequest,
  type PendingOrder,
} from '../lib/live';
import {
  isPayAtPickup,
  parcelBlockPhone,
  parcelCookItems,
  parcelDecide,
  parcelPaid,
  parcelStage,
  parcelStatus,
  type Parcel,
  type ParcelRound,
} from '../lib/parcel';
import { t } from '../lib/strings';
import { IconPrint, useToast } from '../ui';
import { GuestCancelledCard } from './CancelCards';
import { useKot } from './kot';

/*
 * The live board: three lanes, read left to right.
 *   New      orders to accept, guests calling, cancel requests
 *   Cooking  accepted food, oldest first, with the minutes it has been cooking
 *   Counter  bills to take, parcels to pay, parcels to hand over
 * On a phone one lane shows at a time (tabs on the Live page choose it).
 */

export type Lane = 'new' | 'cook' | 'counter' | 'tables';
type Meta = Map<string, { guest_no: number; new_phone: boolean }>;
type BillAtTable = LiveBill & { table_id: string; table_number: number };

/** Customer left without paying: close the parcel, and block the phone if asked. */
async function closeLeft(parcelId: string, block: boolean) {
  await parcelStatus(parcelId, 'closed');
  if (block) await parcelBlockPhone(parcelId, t.parcelCustomerLeft);
}
const leftToast = (tokenNo: number, block: boolean) =>
  `P-${tokenNo} · ${t.parcelClosed}${block ? ` · ${t.parcelPhoneBlocked}` : ''}`;

/** Sorts live parcels into the lanes. */
export function parcelBuckets(parcels: Parcel[]) {
  const newParcels: { p: Parcel; r: ParcelRound }[] = [];
  const toPay: { p: Parcel; r: ParcelRound }[] = [];
  const preparing: Parcel[] = [];
  const ready: Parcel[] = [];
  for (const p of parcels) {
    const pending = p.rounds.find((r) => r.status === 'pending');
    const accepted = p.rounds.find((r) => r.status === 'accepted');
    if (pending) newParcels.push({ p, r: pending });
    const pickup = isPayAtPickup(p);
    if (accepted && !pickup) toPay.push({ p, r: accepted });
    const stage = parcelStage(p);
    if (p.status === 'ready') ready.push(p);
    else if (
      pickup
        ? Boolean(accepted) || p.paid_total > 0
        : p.paid_total > 0 && (stage === 'preparing' || pending || accepted)
    )
      preparing.push(p);
  }
  newParcels.sort((a, b) => a.r.placed_at.localeCompare(b.r.placed_at));

  return { newParcels, toPay, preparing, ready };
}

const CALL_TEXT: Record<LiveCall['kind'], string> = {
  waiter: t.callWaiter,
  water: t.callWater,
  clean: t.callClean,
  cutlery: t.callCutlery,
};

export function KitchenBoard({
  lane,
  orders,
  meta,
  cancels,
  calls,
  kitchen,
  parcels,
  billsAsked,
  counterBills,
  now,
  soundOn,
  canDecideCancel,
  canPay,
  onAccept,
  onReject,
  onDetails,
  onCancelAnswer,
  onCall,
  onBill,
  onStartShift,
  onChanged,
  guestCancelled = [],
  parcelCancels = [],
  onParcelCancelAnswer,
  counterNote,
}: {
  /** Phones: the lane on screen. Bigger screens show all three. */
  lane: Lane;
  /** Guests who cancelled in the last 10 minutes (red cards: don't make it). */
  guestCancelled?: GuestCancelled[];
  /** Parcel guests asking to cancel an accepted order. */
  parcelCancels?: ParcelCancelRequest[];
  onParcelCancelAnswer?: (c: ParcelCancelRequest, allow: boolean) => Promise<void>;
  orders: PendingOrder[];
  meta: Meta;
  cancels: CancelRequest[];
  calls: LiveCall[];
  kitchen: KitchenRound[];
  parcels: Parcel[];
  /** Guests at a table who asked for their bill. */
  billsAsked: BillAtTable[];
  /** Bills moved to the counter. */
  counterBills: CounterBill[];
  now: number;
  soundOn: boolean;
  canDecideCancel: boolean;
  canPay: boolean;
  onAccept: (o: PendingOrder) => void;
  onReject: (o: PendingOrder) => void;
  onDetails: (o: PendingOrder) => void;
  onCancelAnswer: (c: CancelRequest, allow: boolean) => void;
  onCall: (c: LiveCall, action: 'accept' | 'done') => void;
  onBill: (sessionId: string) => void;
  onStartShift: () => void;
  onChanged: () => Promise<void> | void;
  counterNote?: ReactNode;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  async function run(key: string, fn: () => Promise<unknown>, done?: string) {
    setBusy(key);
    try {
      await fn();
      await onChanged();
      if (done) toast.show(done);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  const { newParcels, toPay, preparing, ready } = parcelBuckets(parcels);
  const newCount =
    orders.length +
    newParcels.length +
    cancels.length +
    parcelCancels.length +
    guestCancelled.length +
    calls.length;

  // cooking: tables and parcels together, longest waiting first
  const cooking = [
    ...kitchen.map((k) => ({ kind: 'table' as const, k, at: k.decided_at })),
    ...preparing.map((p) => ({ kind: 'parcel' as const, p, at: cookingSince(p) })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  const late = cooking.filter((c) => waitedMinutes(c.at, now) >= COOK_LATE_MIN).length;
  const counterCount = billsAsked.length + counterBills.length + toPay.length + ready.length;
  const show = (l: Lane) => (lane === l ? 'flex' : 'hidden md:flex');

  return (
    <div
      data-testid="order-inbox"
      className="flex flex-wrap items-start gap-x-5 gap-y-6 px-3 pb-4 pt-4 md:px-6"
    >
      {/* ---------- New ---------- */}
      <Section
        title={t.colNew}
        count={newCount}
        className={`${show('new')} basis-full md:basis-[17.5rem] md:grow`}
      >
        {!soundOn && newCount > 0 && (
          <button
            type="button"
            onClick={onStartShift}
            className="min-h-11 rounded-xl bg-lv-note px-3.5 py-2 text-left text-[15px] font-bold text-lv-ink"
          >
            {t.inboxSoundOff}
          </button>
        )}
        {newCount === 0 && <Empty>{t.emptyNew}</Empty>}
        <ul className="flex flex-col gap-3 empty:hidden">
          {cancels.map((c) => (
            <Ask
              key={c.id}
              testId={`cancel-${c.id}`}
              title={`${t.table} ${c.table_number} ${t.asksCancel}`}
              ago={ago(c.requested_at, now)}
              body={`${itemsText(c.items)}. ${t.cancelReasonLabel}: ${reasonText(c.reason, c.note) || '-'}`}
              note={canDecideCancel ? undefined : t.cancelAskOwner}
              actions={
                canDecideCancel
                  ? [
                      { label: t.cancelKeep, onClick: () => onCancelAnswer(c, false) },
                      {
                        label: t.cancelAllowShort,
                        onClick: () => onCancelAnswer(c, true),
                        main: true,
                      },
                    ]
                  : []
              }
            />
          ))}
          {parcelCancels.map((c) => {
            const answer = (allow: boolean) =>
              void run(
                `pc:${c.id}`,
                () => onParcelCancelAnswer?.(c, allow) ?? Promise.resolve(),
                `P-${c.token_no} · ${allow ? t.cancelAllow : t.cancelKeep}`,
              );
            return (
              <Ask
                key={c.id}
                testId={`parcel-cancel-${c.id}`}
                title={`P-${c.token_no} ${t.asksCancel}`}
                ago={ago(c.requested_at, now)}
                body={`${itemsText(c.items)}. ${t.cancelReasonLabel}: ${reasonText(c.reason, c.note) || '-'}`}
                note={canDecideCancel ? undefined : t.cancelAskOwner}
                actions={
                  canDecideCancel
                    ? [
                        {
                          label: t.cancelKeep,
                          onClick: () => answer(false),
                          disabled: busy !== null,
                        },
                        {
                          label: t.cancelAllowShort,
                          onClick: () => answer(true),
                          disabled: busy !== null,
                          main: true,
                        },
                      ]
                    : []
                }
              />
            );
          })}
          {calls.map((c) => {
            const sent = c.status === 'accepted';
            return (
              <Ask
                key={c.id}
                testId={`call-${c.table_number}`}
                title={`${t.table} ${c.table_number} ${t.callingNow}`}
                ago={ago(c.created_at, now)}
                body={`${CALL_TEXT[c.kind]}${c.note ? ` · “${c.note}”` : ''}${sent ? ` · ${t.staffSent}` : ''}`}
                actions={[
                  sent
                    ? {
                        label: t.callMarkDone,
                        aria: `${t.callMarkDone}: ${t.table} ${c.table_number}`,
                        onClick: () => onCall(c, 'done'),
                      }
                    : {
                        label: t.callSendStaff,
                        aria: `${t.callSendStaff}: ${t.table} ${c.table_number}`,
                        onClick: () => onCall(c, 'accept'),
                        main: true,
                      },
                ]}
              />
            );
          })}
          {merged(orders, newParcels).map((x) =>
            x.kind === 'table' ? (
              <OrderCard
                key={x.o.id}
                order={x.o}
                newPhone={meta.get(x.o.id)?.new_phone ?? false}
                now={now}
                onAccept={() => onAccept(x.o)}
                onReject={() => onReject(x.o)}
                onDetails={() => onDetails(x.o)}
              />
            ) : (
              <NewCard
                key={x.r.id}
                testId={`parcel-${x.p.token_no}-new`}
                place={`P-${x.p.token_no}`}
                name={x.p.customer_name || t.parcelNoName}
                sub={x.p.paid_total > 0 ? t.parcelAddOn : t.legendParcel}
                minutes={waitedMinutes(x.r.placed_at, now)}
                late={isLate(x.r.placed_at, now)}
                items={x.r.items}
                note={x.r.note}
                total={x.r.total}
                who={`P-${x.p.token_no}`}
                disabled={busy !== null}
                onReject={() =>
                  void run(x.r.id, () => parcelDecide(x.r.id, false, t.parcelRejectReason))
                }
                onAccept={() => void run(x.r.id, () => parcelDecide(x.r.id, true))}
              />
            ),
          )}
          {guestCancelled.map((c) => (
            <GuestCancelledCard key={c.id} c={c} now={now} />
          ))}
        </ul>
      </Section>

      {/* ---------- Cooking ---------- */}
      <Section
        title={t.laneCooking}
        count={cooking.length}
        extra={
          late > 0 && (
            <span className="ml-auto text-base font-bold text-lv-late-ink">
              {late} {t.lateWord}
            </span>
          )
        }
        className={`${show('cook')} basis-full md:basis-[24rem] md:grow-[99]`}
      >
        {cooking.length === 0 && <Empty>{t.emptyCooking}</Empty>}
        <ul className="grid items-start gap-3.5 empty:hidden md:grid-cols-[repeat(auto-fill,minmax(14rem,1fr))]">
          {cooking.map((x) =>
            x.kind === 'table' ? (
              <CookCard
                key={x.k.id}
                testId={`cook-${x.k.table_number}`}
                place={String(x.k.table_number)}
                name={x.k.customer_name || `${t.table} ${x.k.table_number}`}
                sub={[
                  tableToken(x.k.token_no),
                  x.k.round_no > 1 ? `${t.round} ${x.k.round_no}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
                minutes={waitedMinutes(x.at, now)}
                items={x.k.items}
                note={x.k.note}
                tickets={[tableTicket(x.k)]}
                ticketLabel={`T${x.k.table_number}`}
                action={{
                  label: t.markServed2,
                  disabled: busy !== null,
                  onClick: () =>
                    void run(
                      x.k.id,
                      () => api.markServed(x.k.id),
                      `${t.table} ${x.k.table_number} · ${t.served}`,
                    ),
                }}
              />
            ) : (
              <ParcelCooking
                key={x.p.id}
                p={x.p}
                minutes={waitedMinutes(x.at, now)}
                disabled={busy !== null}
                onReady={() =>
                  void run(
                    x.p.id,
                    () => parcelStatus(x.p.id, 'ready'),
                    `P-${x.p.token_no} · ${t.ready}`,
                  )
                }
              />
            ),
          )}
        </ul>
      </Section>

      {/* ---------- Counter ---------- */}
      <Section
        title={t.laneCounter}
        count={counterCount}
        className={`${show('counter')} basis-full md:basis-[15rem] md:grow`}
      >
        {counterCount === 0 && <Empty>{t.emptyCounter}</Empty>}
        <ul className="flex flex-col gap-3 empty:hidden">
          {billsAsked.map((b) => (
            <BillRow
              key={b.id}
              place={String(b.table_number)}
              what={t.wantsBill}
              bill={b}
              onClick={() => onBill(b.id)}
            />
          ))}
          {counterBills.map((b) => (
            <BillRow
              key={b.id}
              place={String(b.table_number)}
              what={t.movedToCounter}
              bill={b}
              onClick={() => onBill(b.id)}
            />
          ))}
          {toPay.map(({ p, r }) => (
            <PayCard
              key={r.id}
              p={p}
              r={r}
              canPay={canPay}
              busy={busy === r.id}
              disabled={busy !== null}
              onPaid={(token, method) =>
                void run(r.id, () => parcelPaid(r.id, token, method), `P-${p.token_no} · ${t.paid}`)
              }
              onLeft={(block) =>
                void run(r.id, () => closeLeft(p.id, block), leftToast(p.token_no, block))
              }
            />
          ))}
          {ready.map((p) => {
            // pay at pickup: take the money on this card first, then hand over
            const unpaid = isPayAtPickup(p)
              ? p.rounds.find((r) => r.status === 'accepted')
              : undefined;
            if (unpaid)
              return (
                <PayCard
                  key={unpaid.id}
                  p={p}
                  r={unpaid}
                  ready
                  canPay={canPay}
                  busy={busy === unpaid.id}
                  disabled={busy !== null}
                  onPaid={(token, method) =>
                    void run(
                      unpaid.id,
                      () => parcelPaid(unpaid.id, token, method),
                      `P-${p.token_no} · ${t.paid}`,
                    )
                  }
                  onLeft={(block) =>
                    void run(unpaid.id, () => closeLeft(p.id, block), leftToast(p.token_no, block))
                  }
                />
              );
            return (
              <CounterCard
                key={p.id}
                testId={`parcel-${p.token_no}-ready`}
                place={`P-${p.token_no}`}
                what={t.readyPaid}
                whatClass="text-lv-on"
                name={p.customer_name || t.parcelNoName}
              >
                <p className="text-[15px] leading-snug text-lv-muted">
                  {itemsText(parcelCookItems(p))}
                </p>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() =>
                    void run(
                      p.id,
                      () => parcelStatus(p.id, 'handed'),
                      `P-${p.token_no} · ${t.handedOver}`,
                    )
                  }
                  className={OUTLINE}
                >
                  {t.handedOver}
                </button>
              </CounterCard>
            );
          })}
        </ul>
        {counterNote}
      </Section>
    </div>
  );
}

const itemsText = (items: { name: string; qty: number }[]) =>
  items.map((i) => `${i.qty} ${i.name}`).join(', ');
const ago = (iso: string, now: number) => {
  const m = waitedMinutes(iso, now);
  return m < 1 ? t.justNow : `${m} ${t.minutes}`;
};
/** Cooking starts when the food was accepted (pay at pickup) or paid, not when it was ordered. */
function cookingSince(p: Parcel): string {
  const times = p.rounds
    .filter((r) => r.status === 'paid' || r.status === 'accepted')
    .map((r) => r.paid_at ?? r.placed_at)
    .sort();
  return times[0] ?? p.created_at;
}

const OUTLINE =
  'min-h-[46px] w-full rounded-[9px] border border-lv-deep bg-surface px-3 text-base font-bold text-lv-ink disabled:opacity-60 dark:border-lv-deep-line';

function Section({
  title,
  count,
  extra,
  className,
  children,
}: {
  title: string;
  count: number;
  extra?: ReactNode;
  className: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className={`min-w-0 flex-col gap-3 ${className}`}>
      <h2 className="hidden items-baseline gap-2.5 text-lg font-extrabold text-lv-ink md:flex">
        {title} <span className="font-semibold text-lv-muted">{count}</span>
        {extra}
      </h2>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed border-lv-line px-4 py-5 text-base leading-relaxed text-lv-muted">
      {children}
    </p>
  );
}

/** Deep green card: a guest needs an answer (call, cancel request). */
function Ask({
  title,
  ago: when,
  body,
  note,
  actions,
  testId,
}: {
  title: string;
  ago: string;
  body: string;
  note?: string;
  testId: string;
  actions: {
    label: string;
    aria?: string;
    onClick: () => void;
    main?: boolean;
    disabled?: boolean;
  }[];
}) {
  return (
    <li
      data-testid={testId}
      className="flex flex-col gap-2.5 rounded-xl bg-lv-deep px-3.5 py-3 text-white"
    >
      <p className="flex justify-between gap-2.5 text-base font-bold">
        <span>{title}</span>
        <span className="shrink-0 font-semibold text-lv-deep-muted">{when}</span>
      </p>
      <p className="break-words text-[15px] leading-snug text-lv-deep-muted">{body}</p>
      {note && <p className="text-[15px] font-bold">{note}</p>}
      {actions.length > 0 && (
        <div className="flex gap-2">
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              aria-label={a.aria}
              disabled={a.disabled}
              onClick={a.onClick}
              className={`min-h-11 flex-1 rounded-[9px] px-3 text-[15px] font-bold disabled:opacity-60 ${
                a.main ? 'bg-white text-[#12211b]' : 'border border-lv-deep-line text-white'
              }`}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

type Dish = { name: string; qty: number; modifiers?: { name: string }[] };

function Dishes({
  items,
  note,
  big = false,
}: {
  items: Dish[];
  note?: string | null;
  big?: boolean;
}) {
  return (
    <>
      <ul className={`flex flex-col gap-1.5 leading-snug ${big ? 'text-lg' : 'text-[17px]'}`}>
        {items.map((i, n) => (
          <li key={n} className="flex gap-2.5 text-lv-ink">
            <b className="min-w-5 shrink-0 font-extrabold tabular-nums">{i.qty}</b>
            <span className="min-w-0 break-words font-semibold">
              {i.name}
              {i.modifiers && i.modifiers.length > 0 && (
                <span className="block text-[15px] font-medium text-lv-muted">
                  {i.modifiers.map((m) => m.name).join(', ')}
                </span>
              )}
            </span>
          </li>
        ))}
      </ul>
      {note && (
        <p className="break-words rounded-lg bg-lv-note px-3 py-2 text-base font-bold leading-snug text-lv-ink">
          {note}
        </p>
      )}
    </>
  );
}

function Band({
  place,
  name,
  sub,
  right,
  tone,
  big = false,
}: {
  place: string;
  name: string;
  sub: string;
  right: string;
  tone: 'ok' | 'slow' | 'late';
  big?: boolean;
}) {
  const cls = {
    ok: 'bg-lv-mint text-lv-ink',
    slow: 'bg-lv-slow text-[#12211b]',
    late: 'bg-lv-late text-white',
  }[tone];
  return (
    <div className={`flex items-center gap-3 px-3.5 py-2.5 ${cls}`}>
      <span className="shrink-0 text-[32px] font-extrabold leading-none tracking-tight">
        {place}
      </span>
      <span className="min-w-0 flex-1 text-[15px] font-semibold leading-tight">
        <b className="block truncate text-lg font-extrabold leading-tight">{name}</b>
        {sub && <span className="block break-words">{sub}</span>}
      </span>
      <span
        className={`shrink-0 font-extrabold tabular-nums ${big ? 'text-[22px]' : 'text-[17px]'}`}
      >
        {right}
      </span>
    </div>
  );
}

/** A waiting order (table or parcel): Reject / Accept. Red after 3 minutes. */
function NewCard({
  place,
  name,
  sub,
  minutes,
  late,
  items,
  note,
  total,
  who,
  testId,
  disabled,
  onAccept,
  onReject,
  onDetails,
}: {
  place: string;
  name: string;
  sub: string;
  minutes: number;
  late: boolean;
  items: Dish[];
  note: string | null;
  total: number;
  /** For screen readers: "Accept: Table 4, Riya". */
  who: string;
  testId: string;
  disabled?: boolean;
  onAccept: () => void;
  onReject: () => void;
  onDetails?: () => void;
}) {
  return (
    <li
      data-testid={testId}
      data-late={late ? 'yes' : 'no'}
      className={`overflow-hidden rounded-xl border-2 bg-surface ${late ? 'border-lv-late' : 'border-lv-new'}`}
    >
      <Band
        place={place}
        name={name}
        sub={sub}
        right={minutes < 1 ? t.justNow : `${minutes} ${t.minutes}`}
        tone={late ? 'late' : 'slow'}
      />
      <div className="flex flex-col gap-3 px-3.5 pb-3.5 pt-3">
        <Dishes items={items} note={note} />
        {onDetails && (
          <button
            type="button"
            onClick={onDetails}
            aria-label={`${t.inboxDetails}: ${who}`}
            className="-my-1.5 min-h-10 self-start text-[15px] font-bold text-lv-muted underline underline-offset-4"
          >
            {t.inboxDetails}
          </button>
        )}
        <div className="flex gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={onReject}
            aria-label={`${t.reject}: ${who}`}
            className="min-h-[50px] rounded-[9px] border border-lv-line px-4 text-base font-bold text-lv-ink disabled:opacity-60"
          >
            {t.reject}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={onAccept}
            aria-label={`${t.accept}: ${who}`}
            className="flex min-h-[50px] flex-1 items-center justify-between gap-2 rounded-[9px] bg-lv-new px-4 text-[17px] font-extrabold text-[#12211b] disabled:opacity-60"
          >
            <span>{t.accept}</span>
            <span className="tabular-nums">{formatRupees(total)}</span>
          </button>
        </div>
      </div>
    </li>
  );
}

/** One guest's waiting order at a table (also used inside the opened table). */
export function OrderCard({
  order: o,
  newPhone,
  now,
  onAccept,
  onReject,
  onDetails,
}: {
  order: PendingOrder;
  newPhone: boolean;
  now: number;
  onAccept: () => void;
  onReject: () => void;
  onDetails: () => void;
}) {
  const far =
    o.geo_status === 'far'
      ? `${t.locationFar}${o.geo_distance_m !== null ? ` ${(o.geo_distance_m / 1000).toFixed(1)} km` : ''}`
      : null;
  const place = `${t.table} ${o.table_number}`;
  return (
    <NewCard
      testId={`inbox-${o.id}`}
      place={String(o.table_number)}
      name={o.customer_name || place}
      sub={[
        newPhone ? t.newPhoneBadge : o.round_no > 1 ? `${t.round} ${o.round_no}` : t.firstOrder,
        far,
      ]
        .filter(Boolean)
        .join(' · ')}
      minutes={waitedMinutes(o.placed_at, now)}
      late={isLate(o.placed_at, now)}
      items={o.items}
      note={o.note}
      total={o.items.reduce((s, i) => s + i.line_total, 0)}
      who={o.customer_name ? `${place}, ${o.customer_name}` : place}
      onAccept={onAccept}
      onReject={onReject}
      onDetails={onDetails}
    />
  );
}

function CookCard({
  place,
  name,
  sub,
  minutes,
  items,
  note,
  tickets,
  ticketLabel,
  testId,
  status,
  action,
}: {
  place: string;
  name: string;
  sub: string;
  minutes: number;
  items: Dish[];
  note?: string | null;
  tickets: KotTicket[];
  ticketLabel: string;
  testId: string;
  status?: ReactNode;
  action?: { label: string; disabled: boolean; onClick: () => void };
}) {
  const tone = minutes >= COOK_LATE_MIN ? 'late' : minutes >= COOK_SLOW_MIN ? 'slow' : 'ok';
  return (
    <li data-testid={testId} data-tone={tone} className="overflow-hidden rounded-xl bg-surface">
      <Band place={place} name={name} sub={sub} right={`${minutes}m`} tone={tone} big />
      <div className="flex flex-col gap-3 px-3.5 pb-3.5 pt-3">
        <Dishes items={items} note={note} big />
        {status}
        <TicketStatus tickets={tickets} label={ticketLabel} />
        <div className="flex gap-2">
          <TicketButton tickets={tickets} label={ticketLabel} />
          {action && (
            <button
              type="button"
              disabled={action.disabled}
              onClick={action.onClick}
              className="min-h-12 flex-1 rounded-[9px] bg-lv-deep px-3 text-base font-bold text-white disabled:opacity-60"
            >
              {action.label}
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

function ParcelCooking({
  p,
  minutes,
  disabled,
  onReady,
}: {
  p: Parcel;
  minutes: number;
  disabled: boolean;
  onReady: () => void;
}) {
  const pickup = isPayAtPickup(p);
  const waiting = p.rounds.some(
    (r) => r.status === 'pending' || (!pickup && r.status === 'accepted'),
  );
  return (
    <CookCard
      testId={`parcel-${p.token_no}-prep`}
      place={`P-${p.token_no}`}
      name={p.customer_name || t.parcelNoName}
      sub={pickup && p.due > 0 ? `${t.parcelPayAtPickup} · ${formatRupees(p.due)}` : t.paid}
      minutes={minutes}
      items={parcelCookItems(p)}
      tickets={parcelTickets(p)}
      ticketLabel={`P-${p.token_no}`}
      status={
        waiting && (
          <p className="rounded-lg bg-lv-bg px-3 py-2 text-[15px] font-bold text-lv-ink">
            {t.parcelAddOnWaiting}
          </p>
        )
      }
      action={waiting ? undefined : { label: t.markReady, disabled, onClick: onReady }}
    />
  );
}

/** "Sent to printer", once this device printed the ticket. */
function TicketStatus({ tickets, label }: { tickets: KotTicket[]; label: string }) {
  const { enabled, sent } = useKot();
  if (!enabled || tickets.length === 0 || tickets.some((x) => sent(x.key) === 0)) return null;
  return (
    <p data-testid={`kot-status-${label}`} className="text-[15px] font-semibold text-lv-on">
      {t.kotSent}
    </p>
  );
}

/** Kitchen ticket: print, or print again (marked REPRINT). Hidden when the admin switched it off. */
function TicketButton({ tickets, label }: { tickets: KotTicket[]; label: string }) {
  const { enabled, sent, print } = useKot();
  if (!enabled || tickets.length === 0) return null;
  const fresh = tickets.filter((x) => sent(x.key) === 0);
  const again = fresh.length === 0;
  const text = again ? t.kotPrintAgain : t.kotPrint;
  return (
    <button
      type="button"
      onClick={() => print(again ? tickets : fresh)}
      aria-label={`${text}: ${label}`}
      title={text}
      className="grid min-h-12 w-12 shrink-0 place-items-center rounded-[9px] border border-lv-line text-lv-ink"
    >
      <IconPrint size={20} />
    </button>
  );
}

function CounterCard({
  place,
  what,
  whatClass,
  name,
  amount,
  testId,
  children,
}: {
  place: string;
  what: string;
  whatClass: string;
  name: string;
  amount?: number;
  testId: string;
  children: ReactNode;
}) {
  return (
    <li data-testid={testId} className="flex flex-col gap-3 rounded-xl bg-surface p-3.5">
      <div className="flex items-center gap-3">
        <span className="shrink-0 text-[27px] font-extrabold leading-none tracking-tight text-lv-ink">
          {place}
        </span>
        <span className={`min-w-0 flex-1 text-[15px] font-bold leading-tight ${whatClass}`}>
          {what}
          <span className="block break-words font-semibold text-lv-ink">{name}</span>
        </span>
        {amount !== undefined && (
          <span className="shrink-0 text-lg font-extrabold tabular-nums text-lv-ink">
            {formatRupees(amount)}
          </span>
        )}
      </div>
      {children}
    </li>
  );
}

function BillRow({
  place,
  what,
  bill,
  onClick,
}: {
  place: string;
  what: string;
  bill: { bill_no: number; grand_total: number; customer_name?: string | null; tokens?: number[] };
  onClick: () => void;
}) {
  const who = [bill.customer_name, ...(bill.tokens ?? []).map((n) => tableToken(n))]
    .filter(Boolean)
    .join(', ');
  return (
    <CounterCard
      testId={`counter-bill-${bill.bill_no}`}
      place={place}
      what={what}
      whatClass="text-lv-bill-ink"
      name={who || `${t.billNo} #${bill.bill_no}`}
      amount={bill.grand_total}
    >
      <button
        type="button"
        onClick={onClick}
        aria-label={`${t.takePayment}: ${t.table} ${place}, ${who || bill.bill_no}`}
        className={OUTLINE}
      >
        {t.takePayment}
      </button>
    </CounterCard>
  );
}

/** New lane: table orders and parcel orders together, oldest first. */
function merged(orders: PendingOrder[], parcels: { p: Parcel; r: ParcelRound }[]) {
  type X =
    | { kind: 'table'; o: PendingOrder; at: string }
    | { kind: 'parcel'; p: Parcel; r: ParcelRound; at: string };
  const list: X[] = [
    ...orders.map((o) => ({ kind: 'table' as const, o, at: o.placed_at })),
    ...parcels.map(({ p, r }) => ({ kind: 'parcel' as const, p, r, at: r.placed_at })),
  ];
  return list.sort((a, b) => a.at.localeCompare(b.at));
}

/** To pay: choose method, type the customer's token, then Paid. */
function PayCard({
  p,
  r,
  canPay,
  busy,
  disabled,
  onPaid,
  onLeft,
  ready = false,
}: {
  p: Parcel;
  r: ParcelRound;
  /** Pay-at-pickup parcel that is ready: collect at the counter, then hand over. */
  ready?: boolean;
  canPay: boolean;
  busy: boolean;
  disabled: boolean;
  onPaid: (token: number, method: 'upi' | 'cash' | 'card') => void;
  onLeft: (block: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [block, setBlock] = useState(true);
  const [method, setMethod] = useState<'upi' | 'cash' | 'card'>('upi');
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);
  const methods: { id: 'upi' | 'cash' | 'card'; label: string }[] = [
    { id: 'upi', label: 'UPI' },
    { id: 'cash', label: t.cash },
    { id: 'card', label: t.card },
  ];
  function submit() {
    if (Number(token) !== p.token_no) {
      setError(t.tokenWrong);
      return;
    }
    setError(null);
    onPaid(p.token_no, method);
  }
  return (
    <CounterCard
      testId={`parcel-${p.token_no}-${ready ? 'ready' : 'pay'}`}
      place={`P-${p.token_no}`}
      what={
        ready
          ? t.readyToPay
          : p.paid_total > 0
            ? `${t.toPayShort} · ${t.parcelAddOn}`
            : t.toPayShort
      }
      whatClass="text-lv-bill-ink"
      name={p.customer_name || t.parcelNoName}
      amount={r.total}
    >
      {canPay && !open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`${t.takePayment}: P-${p.token_no}`}
          className={OUTLINE}
        >
          {t.takePayment}
        </button>
      ) : canPay ? (
        <>
          <div className="flex gap-1.5" role="radiogroup" aria-label={t.payMethod}>
            {methods.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={method === m.id}
                onClick={() => setMethod(m.id)}
                className={`min-h-11 flex-1 rounded-[9px] px-2 text-[15px] font-extrabold ${
                  method === m.id ? 'bg-lv-deep text-white' : 'bg-lv-bg text-lv-ink'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input
              inputMode="numeric"
              value={token}
              onChange={(e) => {
                setToken(e.target.value.replace(/\D/g, '').slice(0, 4));
                setError(null);
              }}
              placeholder={t.tokenPlaceholder}
              aria-label={`${t.tokenPlaceholder} P-${p.token_no}`}
              className="h-11 w-24 rounded-xl border-2 border-lv-line bg-surface px-3 text-base font-extrabold tracking-widest outline-none"
            />
            <button
              type="submit"
              disabled={disabled}
              className="flex min-h-11 flex-1 items-center justify-center rounded-xl bg-lv-deep text-base font-extrabold text-white disabled:opacity-70"
            >
              {busy ? '…' : t.paid}
            </button>
          </form>
          {error && (
            <p role="alert" className="text-[15px] font-extrabold text-danger">
              {error}
            </p>
          )}
          {leaving ? (
            <div
              data-testid={`parcel-left-${p.token_no}`}
              className="flex flex-col gap-2 rounded-2xl border border-danger/30 bg-danger-soft p-3"
            >
              <p className="text-base font-extrabold">{t.parcelLeftTitle}</p>
              <p className="text-[15px] text-ink-2">{t.parcelLeftHelp}</p>
              <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl bg-surface px-2.5 text-[15px] font-bold">
                <input
                  type="checkbox"
                  checked={block}
                  onChange={(e) => setBlock(e.target.checked)}
                  className="h-5 w-5 shrink-0 accent-[var(--accent-ui)]"
                />
                {t.parcelLeftBlock}
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setLeaving(false)}
                  disabled={disabled}
                  className="min-h-11 rounded-xl bg-surface text-[15px] font-extrabold text-ink"
                >
                  {t.cancel}
                </button>
                <button
                  type="button"
                  onClick={() => onLeft(block)}
                  disabled={disabled}
                  className="min-h-11 rounded-xl bg-danger text-[15px] font-extrabold text-white disabled:opacity-70"
                >
                  {busy ? '…' : t.parcelLeftConfirm}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setLeaving(true)}
              disabled={disabled}
              className="self-start min-h-11 text-[15px] font-bold text-lv-muted underline underline-offset-2"
            >
              {t.parcelCustomerLeft}
            </button>
          )}
        </>
      ) : (
        <p className="rounded-xl bg-lv-bg p-2.5 text-[15px] font-bold">{t.noMoneyRights}</p>
      )}
    </CounterCard>
  );
}
