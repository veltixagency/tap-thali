import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { featureOn } from '../lib/features';
import { GstLines } from './GstLines';
import { useParams } from 'react-router-dom';
import {
  addLine,
  cartCount,
  cartTotal,
  lineKey,
  lostDishes,
  reconcileCart,
  setQty,
  toOrderPayload,
  type CartLine,
  type CustomerMenuItem,
} from '../lib/cart';
import { upiLink } from '../lib/billing';
import { errorCode, friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { newId, readJson, writeJson } from '../lib/net';
import {
  cancelParcelRound,
  requestParcelCancel,
  fetchParcel,
  isPayAtPickup,
  parcelCanAddOn,
  parcelStage,
  placeParcelOrder,
  rateParcel,
  type Parcel,
  type ParcelInfo,
} from '../lib/parcel';
import { downloadParcelReceipt, type ReceiptRestaurant } from '../lib/receipt';
import { t } from '../lib/strings';
import { Button, EmptyState, Skeleton } from '../ui';
import { CancelSheet } from './CancelSheet';
import { CartSheet } from './CartSheet';
import { reasonText, type CancelReason } from '../lib/cancel';
import { ItemSheet } from './ItemSheet';
import { SoldOutNote, useMenuLive } from './liveMenu';
import { MenuList } from './MenuList';
import { CouponBox } from './CouponBox';
import { OfferBanner, useOffers } from './OfferBanner';
import { RateCard } from './RateCard';
import { GoogleReviewCard, ReceiptCard } from './ThankYou';

const PURPLE = '#6D4AFF';

/** /p/:qrToken — the counter's Parcel QR. Every order here is its own bill with a token. */
export function ParcelPage() {
  const { qrToken = '' } = useParams();
  const cartKey = `to.pcart.${qrToken}`;
  const [info, setInfo] = useState<ParcelInfo | null>(null);
  const [fatal, setFatal] = useState<'invalid' | 'error' | null>(null);
  const [cart, setCart] = useState<CartLine[]>(() => readJson<CartLine[]>(cartKey) ?? []);
  const [name, setName] = useState(() => readJson<string>('to.name') ?? '');
  const [note, setNote] = useState('');
  const [cartOpen, setCartOpen] = useState(false);
  const [openItem, setOpenItem] = useState<CustomerMenuItem | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<'menu' | 'status' | 'thanks'>('menu');
  const sendingRef = useRef(false);
  const lastStage = useRef<string | null>(null);
  const wasLive = useRef(false);

  // dishes that sold out while they were in this cart (told once, then closed)
  const [soldOut, setSoldOut] = useState<string[]>([]);
  const cartRef = useRef(cart);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  useEffect(() => writeJson(cartKey, cart.length ? cart : null), [cart, cartKey]);

  const load = useCallback(async () => {
    try {
      const fresh = await fetchParcel(qrToken);
      setInfo(fresh);
      setFatal(null);
      const lost = lostDishes(cartRef.current, fresh.menu);
      if (lost.length > 0) setSoldOut(lost);
      setCart((c) => (c.length ? reconcileCart(c, fresh.menu) : c));
      setOpenItem((o) => {
        if (!o) return o;
        const now = fresh.menu.flatMap((c) => c.items).find((i) => i.id === o.id);
        return now?.is_available ? now : null;
      });
      // the parcel just became ready: buzz the phone
      const stage = fresh.parcel ? parcelStage(fresh.parcel) : null;
      if (stage === 'ready' && lastStage.current && lastStage.current !== 'ready') {
        navigator.vibrate?.([300, 120, 300, 120, 300]);
      }
      lastStage.current = stage;
      // staff pressed "Handed over" while this page was open: say thank you
      const isLive = Boolean(
        fresh.parcel && fresh.parcel.status !== 'handed' && fresh.parcel.status !== 'closed',
      );
      if (isLive) wasLive.current = true;
      else if (wasLive.current && fresh.last_parcel) {
        wasLive.current = false;
        setView('thanks');
      }
    } catch (e) {
      setFatal(errorCode(e) === 'QR_INVALID' ? 'invalid' : 'error');
    }
  }, [qrToken]);

  useEffect(() => {
    void load();
  }, [load]);

  useMenuLive(info?.live_id, () => void load()); // sold out, price, parcel off: at once

  const parcel = info?.parcel ?? null;
  const live = parcel && parcel.status !== 'handed' && parcel.status !== 'closed';
  const couponsOn = !!info && featureOn(info.restaurant.features, 'coupons');
  const { offers } = useOffers(qrToken, 'parcel', couponsOn);
  // collected in the last 3 hours (server decides): the thank-you screen
  const done = !live ? (info?.last_parcel ?? null) : null;

  // open on the status page while a parcel is going, on thank-you right after collecting
  const first = useRef(true);
  useEffect(() => {
    if (first.current && info) {
      first.current = false;
      if (live) setView('status');
      else if (done) setView('thanks');
    }
  }, [info, live, done]);

  // poll: fast while the parcel is going, slow otherwise
  useEffect(() => {
    const id = window.setInterval(
      () => document.visibilityState === 'visible' && void load(),
      live ? 5000 : 30000,
    );
    return () => window.clearInterval(id);
  }, [load, live]);

  async function place() {
    if (sendingRef.current || cart.length === 0) return;
    sendingRef.current = true;
    setSending(true);
    setError(null);
    writeJson('to.name', name.trim() || null);
    try {
      const p = await placeParcelOrder(qrToken, {
        items: toOrderPayload(cart),
        idempotencyKey: newId(),
        name,
        note,
      });
      setInfo((i) => (i ? { ...i, parcel: p } : i));
      setCart([]);
      setNote('');
      setCartOpen(false);
      setView('status');
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  if (fatal === 'invalid')
    return (
      <Shell>
        <EmptyState title={t.qrInvalidTitle} body={t.qrInvalidBody} />
      </Shell>
    );
  if (!info)
    return (
      <Shell>
        {fatal ? (
          <EmptyState title={t.genericError} body={t.checkInternet} />
        ) : (
          <Skeleton className="h-40 w-full" />
        )}
      </Shell>
    );
  if (info.ordering_status === 'paused')
    return (
      <Shell>
        <EmptyState title={t.pausedTitle} body={t.pausedBody} />
      </Shell>
    );

  const canOrder = info.ordering_status === 'open' && (!parcel || !live || parcelCanAddOn(parcel));
  const receiptShop: ReceiptRestaurant = {
    name: info.restaurant.name,
    slug: info.restaurant.slug,
    logo_url: info.restaurant.logo_url,
    brand_color: info.restaurant.brand_color,
    tax_percent: info.restaurant.tax_percent,
  };
  const count = cartCount(cart);

  return (
    <Shell>
      {/* header */}
      <header
        className="guest-up flex items-center gap-3 rounded-[1.75rem] p-4 text-white shadow-card"
        style={{ background: PURPLE }}
      >
        <span className="grid h-12 w-12 place-items-center rounded-2xl bg-white/20 text-2xl">
          🛍
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-extrabold uppercase tracking-[0.15em] opacity-80">
            {t.parcelTitle}
          </p>
          <p className="truncate text-xl font-extrabold">{info.restaurant.name}</p>
        </div>
        {live && parcel && view === 'menu' && (
          <button
            type="button"
            onClick={() => setView('status')}
            className="rounded-2xl bg-white px-3 py-2 text-sm font-extrabold"
            style={{ color: PURPLE }}
          >
            {t.parcelToken} {parcel.token_no}
          </button>
        )}
        {!live && done && view === 'menu' && (
          <button
            type="button"
            onClick={() => setView('thanks')}
            className="rounded-2xl bg-white px-3 py-2 text-sm font-extrabold"
            style={{ color: PURPLE }}
          >
            🧾 {t.parcelToken} {done.token_no}
          </button>
        )}
      </header>

      <SoldOutNote names={soldOut} onClose={() => setSoldOut([])} />

      {info.ordering_status === 'shop_closed' && !live ? (
        <div className="guest-up flex flex-col items-center gap-2 rounded-[1.75rem] bg-surface p-6 text-center shadow-card">
          <span className="grid h-16 w-16 place-items-center rounded-full bg-[#fde8e8] text-3xl">
            🌙
          </span>
          <p className="text-xl font-extrabold">{t.closedNowTitle}</p>
          <p className="text-[15px] text-muted">{t.shopClosedBanner}</p>
        </div>
      ) : null}

      {view === 'thanks' && done ? (
        <ParcelThanks
          parcel={done}
          shop={receiptShop}
          googleReviewUrl={info.restaurant.google_review_url ?? null}
          ratingsOn={featureOn(info.restaurant.features, 'reviews')}
          canOrder={info.ordering_status === 'open'}
          onRated={(r) =>
            setInfo((i) =>
              i?.last_parcel ? { ...i, last_parcel: { ...i.last_parcel, rating: r } } : i,
            )
          }
          onOrderAgain={() => setView('menu')}
        />
      ) : view === 'status' && parcel ? (
        <ParcelStatus
          parcel={parcel}
          couponSlot={
            couponsOn &&
            parcel.rounds.some((r) => r.status === 'pending' || r.status === 'accepted') ? (
              <CouponBox
                token={qrToken}
                kind="parcel"
                coupon={parcel.coupon}
                offers={offers}
                onChanged={load}
              />
            ) : null
          }
          onMenu={() => setView('menu')}
          onCancel={async (roundId, reason, note) => {
            try {
              const p = await cancelParcelRound(roundId, reason, note);
              setInfo((i) => (i ? { ...i, parcel: p } : i));
              return null;
            } catch (e) {
              return friendlyError(e);
            }
          }}
          onAskCancel={async (roundId, reason, note) => {
            try {
              const p = await requestParcelCancel(roundId, reason, note);
              setInfo((i) => (i ? { ...i, parcel: p } : i));
              return null;
            } catch (e) {
              return friendlyError(e);
            }
          }}
          error={error}
        />
      ) : (
        <>
          {live && parcel && !canOrder && (
            <button
              type="button"
              onClick={() => setView('status')}
              className="rounded-2xl bg-[#eeebfd] p-3 text-left text-[15px] font-bold text-[#4b3fb0]"
            >
              {isPayAtPickup(parcel) ? t.parcelFinishFirstPickup : t.parcelFinishFirst} →{' '}
              {t.parcelToken} {parcel.token_no}
            </button>
          )}
          <OfferBanner offers={offers} />
          <MenuList
            menu={info.menu}
            cart={cart}
            canOrder={canOrder}
            onOpenItem={setOpenItem}
            onQuickAdd={(item) =>
              setCart((c) =>
                addLine(c, {
                  key: lineKey(item.id, []),
                  itemId: item.id,
                  name: item.name,
                  isVeg: item.is_veg,
                  basePrice: item.price,
                  qty: 1,
                  options: [],
                }),
              )
            }
            onSetQty={(key, q) => setCart((c) => setQty(c, key, q))}
          />
        </>
      )}

      {view === 'menu' && count > 0 && canOrder && (
        <div className="guest-up fixed inset-x-0 bottom-0 z-30 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="mx-auto flex min-h-16 w-full max-w-md items-center gap-3 rounded-[1.25rem] py-2 pl-2 pr-4 text-white shadow-[0_18px_40px_-12px_rgb(27_27_35/0.6)]"
            style={{ background: '#1b1b23' }}
          >
            <span
              className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-lg font-extrabold"
              style={{ background: PURPLE }}
            >
              {count}
            </span>
            <span className="flex-1 text-left text-base font-extrabold">
              {parcel && live ? t.parcelAddOnCart : t.parcelCart} · {formatRupees(cartTotal(cart))}
            </span>
            <span className="text-sm font-extrabold text-[#c9bcff]">{t.viewCart} →</span>
          </button>
        </div>
      )}

      {openItem && (
        <ItemSheet
          item={openItem}
          onClose={() => setOpenItem(null)}
          onAdd={(line) => {
            setCart((c) => addLine(c, line));
            setOpenItem(null);
          }}
        />
      )}
      {cartOpen && (
        <CartSheet
          lines={cart}
          name={name}
          note={note}
          sending={sending}
          error={error}
          taxPercent={info.restaurant.tax_percent}
          onName={setName}
          onNote={setNote}
          onSetQty={(key, q) => setCart((c) => setQty(c, key, q))}
          onClose={() => setCartOpen(false)}
          onPlace={() => void place()}
        />
      )}
    </Shell>
  );
}

type ParcelCancel = (roundId: string, reason: CancelReason, note: string) => Promise<string | null>;

function ParcelStatus({
  parcel,
  onMenu,
  onCancel,
  onAskCancel,
  error,
  couponSlot = null,
}: {
  couponSlot?: ReactNode;
  parcel: Parcel;
  onMenu: () => void;
  /** Cancel a waiting round (reason required). null = done, else the error. */
  onCancel: ParcelCancel;
  /** Accepted, not paid: ask staff to cancel. */
  onAskCancel: ParcelCancel;
  error: string | null;
}) {
  const [sheet, setSheet] = useState<{ id: string; mode: 'cancel' | 'ask' } | null>(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetErr, setSheetErr] = useState<string | null>(null);
  const openSheet = (id: string, mode: 'cancel' | 'ask') => {
    setSheetErr(null);
    setSheet({ id, mode });
  };
  const recentAnswer = [...parcel.rounds]
    .reverse()
    .find((r) => r.cancel_result === 'allowed' && r.status === 'cancelled');
  const stage = parcelStage(parcel);
  const pickup = isPayAtPickup(parcel);
  // pay first: Ordered → Pay → Preparing → Ready · pay at pickup: Ordered → Preparing → Ready → Pay & collect
  const steps: { id: string; label: string }[] = pickup
    ? [
        { id: 'new', label: t.parcelStepOrdered },
        { id: 'preparing', label: t.parcelStepPreparing },
        { id: 'ready', label: t.parcelStepReady },
        { id: 'collect', label: t.parcelStepCollect },
      ]
    : [
        { id: 'new', label: t.parcelStepOrdered },
        { id: 'pay', label: t.parcelStepPay },
        { id: 'preparing', label: t.parcelStepPreparing },
        { id: 'ready', label: t.parcelStepReady },
      ];
  const at = Math.max(
    0,
    steps.findIndex((s) => s.id === (stage === 'done' ? 'ready' : stage)),
  );
  const pending = parcel.rounds.find((r) => r.status === 'pending');
  const visible = parcel.rounds.filter((r) => ['pending', 'accepted', 'paid'].includes(r.status));
  const lastRejected = [...parcel.rounds].reverse().find((r) => r.status === 'rejected');

  if (stage === 'ready')
    return (
      <div className="flex flex-col gap-3">
        <div className="guest-up flex flex-col items-center gap-2 rounded-[1.75rem] bg-[#f3fbf6] p-7 text-center shadow-card">
          <span className="grid h-20 w-20 place-items-center rounded-full bg-[#1e7a44] text-4xl text-white">
            ✓
          </span>
          <p className="text-sm font-extrabold uppercase tracking-wide text-[#1e7a44]">
            {t.parcelReadyTitle}
          </p>
          <p className="text-7xl font-extrabold leading-none">{parcel.token_no}</p>
          <p className="text-[15px] text-ink-2">
            {pickup && parcel.due > 0 ? t.parcelReadyPayBody : t.parcelReadyBody}
          </p>
        </div>
        {pickup && parcel.due > 0 && (
          <div className="guest-up flex flex-col gap-2 rounded-3xl bg-surface p-4 shadow-card">
            <p className="flex items-baseline justify-between">
              <span className="text-sm font-extrabold uppercase text-muted">
                {t.parcelReadyPayAmount}
              </span>
              <span className="text-2xl font-extrabold tabular-nums">
                {formatRupees(parcel.due)}
              </span>
            </p>
            {parcel.upi && (
              <a
                href={upiLink(
                  parcel.upi.upi_id,
                  parcel.upi.payee_name,
                  parcel.upi.amount,
                  parcel.upi.note,
                )}
                className="inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-[#1b1b23] text-[15px] font-extrabold text-white"
              >
                UPI · {t.payViaUpi} {formatRupees(parcel.due)}
              </a>
            )}
          </div>
        )}
      </div>
    );

  return (
    <div className="flex flex-col gap-3">
      <div
        className="guest-up flex flex-col items-center gap-1 rounded-[1.75rem] p-6 text-center text-white shadow-card"
        style={{ background: PURPLE }}
      >
        <span className="text-sm opacity-80">{t.parcelYourToken}</span>
        <span className="text-7xl font-extrabold leading-none">{parcel.token_no}</span>
        <span className="mt-2 rounded-full bg-white px-3 py-1 text-sm font-extrabold text-[#4b3fb0]">
          {stage === 'new'
            ? t.parcelWaitAccept
            : stage === 'pay'
              ? `${t.parcelPleasePay} ${formatRupees(parcel.due)}`
              : pickup
                ? t.parcelPrepPayLater
                : t.parcelPreparing}
        </span>
      </div>

      <ol className="grid grid-cols-4 gap-1 text-center text-xs font-extrabold">
        {steps.map((s, i) => (
          <li
            key={s.id}
            className={`rounded-xl px-1 py-2 ${i <= at ? 'bg-[#eeebfd] text-[#4b3fb0]' : 'bg-surface-2 text-muted'}`}
          >
            {i < at ? '✓ ' : ''}
            {s.label}
          </li>
        ))}
      </ol>

      {lastRejected && stage !== 'pay' && (
        <p className="rounded-2xl bg-danger-soft p-3 text-sm font-bold text-danger">
          {t.parcelRejected}
          {lastRejected.reject_reason ? `: ${lastRejected.reject_reason}` : ''}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-2xl bg-danger-soft p-3 text-sm font-bold text-danger">
          {error}
        </p>
      )}

      {stage === 'pay' && (
        <div className="flex flex-col gap-2 rounded-3xl bg-surface p-4 shadow-card">
          {parcel.upi && (
            <a
              href={upiLink(
                parcel.upi.upi_id,
                parcel.upi.payee_name,
                parcel.upi.amount,
                parcel.upi.note,
              )}
              className="inline-flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-[#1b1b23] text-[15px] font-extrabold text-white"
            >
              UPI · {t.payViaUpi} {formatRupees(parcel.due)}
            </a>
          )}
          <p className="text-center text-sm text-muted">
            {t.parcelShowToken} <b className="text-ink">{parcel.token_no}</b>
          </p>
        </div>
      )}

      {couponSlot}

      <ul className="flex flex-col gap-2 rounded-3xl bg-surface p-4 shadow-card">
        {visible.map((r) => {
          const off =
            parcel.coupon?.code && parcel.coupon.round_id === r.id
              ? Number(parcel.coupon.discount ?? 0)
              : 0;
          return (
            <li key={r.id} className="text-[15px]">
              <p className="mb-1 flex justify-between text-xs font-extrabold uppercase text-muted">
                <span>{r.round_no > 1 ? `${t.parcelAddOn} ${r.round_no}` : t.parcelOrder}</span>
                <span>
                  {r.status === 'paid'
                    ? `✓ ${t.paid}`
                    : r.status === 'accepted'
                      ? pickup
                        ? t.parcelUnpaid
                        : t.parcelStepPay
                      : t.parcelStepOrdered}
                </span>
              </p>
              {r.items.map((i) => (
                <p key={i.id} className="flex justify-between">
                  <span>
                    {i.qty} × {i.name}
                  </span>
                  <span className="tabular-nums">{formatRupees(i.line_total)}</span>
                </p>
              ))}
              {off > 0 && (
                <p className="mt-1 flex justify-between border-t border-dashed border-line pt-1 font-extrabold text-success">
                  <span>
                    {t.couponLine} {parcel.coupon?.code}
                  </span>
                  <span className="tabular-nums">− {formatRupees(off)}</span>
                </p>
              )}
              {r.tax_total > 0 && (
                <div className="mt-1 border-t border-dashed border-line pt-1">
                  <p className="flex justify-between text-sm text-ink-2">
                    <span>{t.taxableValue}</span>
                    <span className="tabular-nums">{formatRupees(r.subtotal - off)}</span>
                  </p>
                  <GstLines
                    tax={r.tax_total}
                    rate={parcel.invoice?.rate ?? 0}
                    className="text-sm"
                  />
                </div>
              )}
              <p className="mt-1 flex justify-between font-extrabold">
                <span>{t.total}</span>
                <span className="tabular-nums">{formatRupees(r.total)}</span>
              </p>
              {r.cancel_requested_at ? (
                <div
                  data-testid="parcel-cancel-status"
                  className={`mt-2 rounded-xl px-3 py-2 text-sm ${
                    r.cancel_result === 'kept'
                      ? 'bg-surface-2 text-ink-2'
                      : 'bg-warning-soft text-warning'
                  }`}
                >
                  <p className="font-bold">
                    {r.cancel_result === 'kept' ? t.parcelCancelKept : t.cancelGuestWaiting}
                  </p>
                  <p className="opacity-80">
                    {t.cancelReasonLabel}: {reasonText(r.cancel_reason, r.cancel_note)}
                  </p>
                </div>
              ) : (
                r.status === 'accepted' &&
                parcel.status === 'open' && (
                  <button
                    type="button"
                    onClick={() => openSheet(r.id, 'ask')}
                    className="mt-1 min-h-10 text-sm font-bold text-muted underline underline-offset-4"
                  >
                    {t.cancelGuestAsk}
                  </button>
                )
              )}
            </li>
          );
        })}
      </ul>

      {recentAnswer && (
        <p role="status" className="rounded-2xl bg-success-soft p-3 text-sm font-bold text-success">
          {t.parcelCancelAllowed}
        </p>
      )}
      {pending && (
        <Button variant="secondary" onClick={() => openSheet(pending.id, 'cancel')}>
          {t.cancelOrder}
        </Button>
      )}
      {sheet && (
        <CancelSheet
          mode={sheet.mode}
          busy={sheetBusy}
          error={sheetErr}
          onClose={() => setSheet(null)}
          onConfirm={async (reason, note) => {
            setSheetBusy(true);
            const e = await (sheet.mode === 'cancel' ? onCancel : onAskCancel)(
              sheet.id,
              reason,
              note,
            );
            setSheetBusy(false);
            if (e) setSheetErr(e);
            else setSheet(null);
          }}
        />
      )}
      {stage === 'preparing' && (
        <Button variant="secondary" onClick={onMenu}>
          + {t.parcelAddMore}
        </Button>
      )}
    </div>
  );
}

/** After the parcel was handed over: thank you → receipt → Google review → stars. */
function ParcelThanks({
  parcel,
  shop,
  googleReviewUrl,
  ratingsOn,
  canOrder,
  onRated,
  onOrderAgain,
}: {
  parcel: Parcel;
  shop: ReceiptRestaurant;
  googleReviewUrl: string | null;
  ratingsOn: boolean;
  canOrder: boolean;
  onRated: (r: { stars: number; comment: string | null }) => void;
  onOrderAgain: () => void;
}) {
  const items = parcel.rounds
    .filter((r) => r.status === 'paid')
    .reduce((n, r) => n + r.items.reduce((m, i) => m + i.qty, 0), 0);
  const name = parcel.customer_name?.trim();
  return (
    <div className="flex flex-col gap-3" data-testid="parcel-thanks">
      <div
        role="status"
        className="guest-up relative flex flex-col items-center gap-1 overflow-hidden rounded-[1.75rem] bg-linear-to-b from-[#eeebfd] to-surface p-6 text-center shadow-card"
      >
        <svg
          aria-hidden
          viewBox="0 0 300 120"
          className="pointer-events-none absolute inset-x-0 top-0 h-28 w-full"
        >
          {[
            [30, 20, '#ffb21e'],
            [70, 60, '#f25c54'],
            [110, 18, PURPLE],
            [190, 24, '#ffb21e'],
            [235, 62, '#1e7a44'],
            [270, 20, '#f25c54'],
            [150, 70, '#c9bcff'],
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
        <span
          className="mb-1 grid h-16 w-16 place-items-center rounded-full text-3xl text-white"
          style={{ background: PURPLE }}
        >
          ✓
        </span>
        <p className="text-sm font-extrabold uppercase tracking-wide text-[#4b3fb0]">
          {t.thanksHi}
          {name ? `, ${name}` : ''}!
        </p>
        <p className="text-2xl font-extrabold">{t.thanksParcelTitle}</p>
        <p className="text-[15px] text-muted">{t.thanksParcelBody}</p>
        <p className="mt-2 rounded-full bg-surface px-3 py-1 text-sm font-extrabold text-ink-2 shadow-card">
          {t.parcelToken} #{parcel.token_no} · {items} {items === 1 ? t.thanksItem : t.thanksItems}{' '}
          · {t.thanksPaidVia} {formatRupees(parcel.paid_total)}
        </p>
      </div>

      <ReceiptCard download={() => downloadParcelReceipt(parcel, shop)} />
      <GoogleReviewCard url={googleReviewUrl} />
      {ratingsOn && (
        <RateCard
          mine={parcel.rating ?? null}
          save={async (stars, comment) => {
            const r = await rateParcel(parcel.id, stars, comment);
            onRated(r);
            return r;
          }}
          onSaved={() => undefined}
        />
      )}
      {canOrder && (
        <Button variant="secondary" onClick={onOrderAgain}>
          {t.thanksOrderAgain}
        </Button>
      )}
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-3 bg-bg px-3 pb-28 pt-3">
      {children}
    </main>
  );
}
