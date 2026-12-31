import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { featureOn } from '../lib/features';
import { Link, Navigate, useParams } from 'react-router-dom';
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
import {
  cachedTable,
  callStaff,
  cancelCall,
  cancelOrder,
  requestCancel,
  orderMore,
  type CallKind,
  fetchMySession,
  fetchTable,
  listenToBill,
  maybeLocation,
  placeOrder,
  requestBill,
  type MySession,
  type TableInfo,
} from '../lib/customer';
import { errorCode, friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { isNetworkError, newId, readJson, useOnline, writeJson } from '../lib/net';
import { r } from '../lib/strings-repeat';
import { t } from '../lib/strings';
import { Button, EmptyState, IconBack, Skeleton } from '../ui';
import { CartSheet } from './CartSheet';
import { ItemSheet } from './ItemSheet';
import { CallButton, CallSheet, CallStatus } from './CallStaff';
import { MenuList } from './MenuList';
import { CouponBox } from './CouponBox';
import { OfferBanner, useOffers } from './OfferBanner';
import { OrderView } from './OrderView';
import { RepeatOnBill } from './RepeatOnBill';
import { SoldOutNote, useMenuLive } from './liveMenu';

/** An order that was pressed but has not reached the server yet (kept on the phone). */
interface QueuedOrder {
  key: string; // idempotency key: the SAME key is used for every retry
  items: ReturnType<typeof toOrderPayload>;
  lines: CartLine[];
  name: string;
  note: string;
  lat: number | null;
  lng: number | null;
}

const POLL_MS = 15_000;
const RETRY_MS = 8_000;
const CALL_POLL_MS = 5_000;

export function CustomerPage() {
  const token = useParams().qrToken ?? '';
  const online = useOnline();
  const cartKey = `to.cart.${token}`;
  const queueKey = `to.queue.${token}`;
  const nameKey = 'to.name';

  const [info, setInfo] = useState<TableInfo | null>(() => cachedTable(token));
  const [fromCache, setFromCache] = useState(() => cachedTable(token) !== null);
  const [fatal, setFatal] = useState<'invalid' | 'offline' | 'error' | null>(null);
  const [cart, setCart] = useState<CartLine[]>(() => readJson<CartLine[]>(cartKey) ?? []);
  const [queued, setQueued] = useState<QueuedOrder | null>(() => readJson<QueuedOrder>(queueKey));
  const [mine, setMine] = useState<MySession | null>(null);
  const [view, setView] = useState<'menu' | 'order'>(() =>
    readJson<QueuedOrder>(queueKey) ? 'order' : 'menu',
  );
  const [openItem, setOpenItem] = useState<CustomerMenuItem | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [name, setName] = useState(() => readJson<string>(nameKey) ?? '');
  const [note, setNote] = useState('');
  const [orderError, setOrderError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [requesting, setRequesting] = useState(false);
  const sendingRef = useRef(false);
  const [callOpen, setCallOpen] = useState(false);
  const [calling, setCalling] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [callCancelling, setCallCancelling] = useState(false);

  // warm guest theme on <html> while this page is open (same palette as the owner app)
  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('theme-guest');
    return () => html.classList.remove('theme-guest');
  }, []);

  // keep the cart on the phone
  useEffect(() => writeJson(cartKey, cart.length ? cart : null), [cart, cartKey]);
  useEffect(() => writeJson(queueKey, queued), [queued, queueKey]);

  // a call to staff is on its way: check every few seconds (the phone has no live channel for it)
  const callLive = mine?.call?.status === 'open' || mine?.call?.status === 'accepted';

  // dishes that sold out while they were in this cart (told once, then closed)
  const [soldOut, setSoldOut] = useState<string[]>([]);
  const cartRef = useRef(cart);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  // ---------- menu (cached first, then fresh) ----------
  const loadTable = useCallback(async () => {
    try {
      const fresh = await fetchTable(token);
      setInfo(fresh);
      setFromCache(false);
      setFatal(null);
      const lost = lostDishes(cartRef.current, fresh.menu);
      if (lost.length > 0) setSoldOut(lost);
      setCart((c) => reconcileCart(c, fresh.menu));
      // a dish that is open on screen shows its new price / add-ons, or closes when it is gone
      setOpenItem((o) => {
        if (!o) return o;
        const now = fresh.menu.flatMap((c) => c.items).find((i) => i.id === o.id);
        return now?.is_available ? now : null;
      });
    } catch (e) {
      if (errorCode(e) === 'QR_INVALID') {
        setFatal('invalid');
        setInfo(null);
      } else if (isNetworkError(e)) {
        if (!cachedTable(token)) setFatal('offline');
      } else if (!cachedTable(token)) setFatal('error');
    }
  }, [token]);

  // ---------- this phone's bill ----------
  const firstSession = useRef(true);
  /** A bill that was already paid when the page opened: only then "Order again" is offered. */
  const [paidBefore, setPaidBefore] = useState<string | null>(null);
  const loadMine = useCallback(async () => {
    try {
      const m = await fetchMySession(token);
      setMine(m);
      // Coming back to the page (or a reload) while an order is running: show its status first.
      if (firstSession.current) {
        firstSession.current = false;
        // A running bill, or one this phone just paid (refresh): show it first.
        const st = m.session?.status;
        if (st === 'open' || st === 'bill_requested' || st === 'at_counter' || st === 'paid')
          setView('order');
        if (st === 'paid') setPaidBefore(m.session!.id);
      }
    } catch {
      /* offline or bot check pending: keep what we have, try again later */
    }
  }, [token]);

  useEffect(() => {
    void loadTable();
    void loadMine();
  }, [loadTable, loadMine]);

  // Live menu: a ping from the owner's change, and a version check (every few seconds) as backup.
  useMenuLive(info?.live_id, () => void loadTable());
  useEffect(() => {
    if (!mine || mine.menu_version === undefined || info?.menu_version === undefined) return;
    if (mine.menu_version !== info.menu_version) void loadTable();
  }, [mine]); // oxlint-disable-line react-hooks/exhaustive-deps

  // festival offers: shown only while the owner has one on and running (re-checked every 20 s)
  const couponsOn = !!info && featureOn(info.restaurant.features, 'coupons');
  const { offers } = useOffers(token, 'table', couponsOn);

  // refresh on a timer, when the tab comes back and when the internet returns
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadMine();
    };
    const back = () => {
      void loadTable();
      void loadMine();
    };
    const timer = window.setInterval(refresh, callLive ? CALL_POLL_MS : POLL_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', back);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', back);
    };
  }, [loadMine, loadTable, callLive]);

  // live pings for this bill
  const sessionId = mine?.session?.id;
  useEffect(() => {
    if (!sessionId) return;
    return listenToBill(sessionId, () => void loadMine());
  }, [sessionId, loadMine]);

  // ---------- sending (with automatic retry, same key) ----------
  const send = useCallback(
    async (q: QueuedOrder) => {
      if (sendingRef.current) return;
      sendingRef.current = true;
      setSending(true);
      try {
        await placeOrder(token, {
          idempotencyKey: q.key,
          items: q.items,
          name: q.name,
          note: q.note,
          lat: q.lat,
          lng: q.lng,
        });
        setQueued(null);
        setCart([]);
        setNote('');
        setOrderError(null);
        await loadMine();
      } catch (e) {
        if (!isNetworkError(e)) {
          // The restaurant said no (e.g. item ran out): give the cart back with the reason.
          setQueued(null);
          setOrderError(friendlyError(e));
          setView('menu');
          setCartOpen(true);
          void loadTable();
        }
        // network error: keep it queued; the retry timer / 'online' event will send it
      } finally {
        sendingRef.current = false;
        setSending(false);
      }
    },
    [token, loadMine, loadTable],
  );

  useEffect(() => {
    if (!queued) return;
    const tryNow = () => void send(queued);
    const timer = window.setInterval(tryNow, RETRY_MS);
    window.addEventListener('online', tryNow);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', tryNow);
    };
  }, [queued, send]);

  const placeNow = async () => {
    if (queued || sendingRef.current || cart.length === 0) return;
    if (!name.trim()) {
      setOrderError(t.nameNeeded);
      return;
    }
    sendingRef.current = true; // blocks a double tap while we read the location
    setSending(true);
    setOrderError(null);
    writeJson(nameKey, name.trim() || null);
    const loc = navigator.onLine ? await maybeLocation() : null;
    const q: QueuedOrder = {
      key: newId(),
      items: toOrderPayload(cart),
      lines: cart,
      name: name.trim(),
      note: note.trim(),
      lat: loc?.lat ?? null,
      lng: loc?.lng ?? null,
    };
    setQueued(q); // saved on the phone first, so nothing is lost if the net drops now
    setCartOpen(false);
    setView('order');
    sendingRef.current = false;
    await send(q);
  };

  const doRequestBill = async () => {
    setRequesting(true);
    try {
      await requestBill(token);
      await loadMine();
    } catch (e) {
      setOrderError(friendlyError(e));
    } finally {
      setRequesting(false);
    }
  };

  // "Order more" after asking for the bill: unlock it, then back to the menu.
  const [unlocking, setUnlocking] = useState(false);
  const doOrderMore = async () => {
    setUnlocking(true);
    setOrderError(null);
    try {
      await orderMore(token);
      await loadMine();
      setView('menu');
    } catch (e) {
      setOrderError(friendlyError(e));
    } finally {
      setUnlocking(false);
    }
  };

  const doCall = async (kind: CallKind, callNote: string) => {
    setCalling(true);
    setCallError(null);
    try {
      const r = await callStaff(token, kind, callNote);
      setMine((m) => (m ? { ...m, call: r.request } : m));
      setCallOpen(false);
      void loadMine();
    } catch (e) {
      setCallError(friendlyError(e));
    } finally {
      setCalling(false);
    }
  };

  const doCancelCall = async (id: string) => {
    setCallCancelling(true);
    try {
      await cancelCall(id);
      setMine((m) => (m ? { ...m, call: null } : m));
      void loadMine();
    } catch (e) {
      setCallError(friendlyError(e));
    } finally {
      setCallCancelling(false);
    }
  };

  const doCancel = async (orderId: string, reason: string, note: string) => {
    setCancelling(true);
    try {
      await cancelOrder(orderId, reason, note);
      await loadMine();
      return null;
    } catch (e) {
      return friendlyError(e);
    } finally {
      setCancelling(false);
    }
  };

  // After the order was accepted the guest can only ask; staff decide (shown in the bill).
  const doAskCancel = async (orderId: string, reason: string, note: string) => {
    try {
      await requestCancel(orderId, reason, note);
      await loadMine();
      return null;
    } catch (e) {
      return friendlyError(e);
    }
  };

  // ---------- screens ----------
  if (fatal === 'invalid')
    return (
      <Shell>
        <EmptyState title={t.qrInvalidTitle} body={t.qrInvalidBody} />
      </Shell>
    );
  if (!info) {
    if (fatal === 'offline' || fatal === 'error')
      return (
        <Shell>
          <EmptyState
            title={fatal === 'offline' ? t.noInternetTitle : t.genericError}
            body={fatal === 'offline' ? t.customerOffline : undefined}
            action={<Button onClick={() => void loadTable()}>{t.retry}</Button>}
          />
        </Shell>
      );
    return (
      <Shell>
        <div role="status" aria-label={t.loading} className="flex flex-col gap-4">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-12 w-full" />
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-32 w-full" />
          ))}
        </div>
      </Shell>
    );
  }
  // this restaurant has no ordering, only the stamp card: the same QR opens that
  if (info.repeat_token)
    return <Navigate to={`/r/${encodeURIComponent(info.repeat_token)}`} replace />;
  if (info.ordering_status === 'paused')
    return (
      <Shell>
        <Header info={info} />
        <EmptyState title={t.pausedTitle} body={t.pausedBody} />
      </Shell>
    );

  const canOrder = info.ordering_status === 'open' && !queued;
  const ownerOnline = mine?.owner_online ?? info.owner_online;
  const bill = mine?.session ?? null;
  const activeBill =
    bill &&
    (bill.status === 'open' || bill.status === 'bill_requested' || bill.status === 'at_counter');
  const callOn = featureOn(info.restaurant.features, 'call_waiter'); // admin switch
  const count = cartCount(cart);

  return (
    <Shell>
      {!online && (
        <div
          role="status"
          className="rounded-2xl bg-warning-soft p-3 text-base font-bold text-warning"
        >
          {t.customerOffline}
          {info.guest_wifi && (
            <span className="mt-1 block font-medium text-ink">
              {t.wifiName}: <strong>{info.guest_wifi.name}</strong>
              {info.guest_wifi.password && (
                <>
                  {' · '}
                  {t.wifiPassword}: <strong>{info.guest_wifi.password}</strong>
                </>
              )}
            </span>
          )}
        </div>
      )}
      {online && !ownerOnline && (bill || queued) && (
        <div
          role="status"
          className="rounded-2xl bg-warning-soft p-3 text-base font-bold text-warning"
        >
          {t.ownerOfflineBanner}
        </div>
      )}

      <Header
        info={info}
        action={
          callOn ? (
            <CallButton
              disabled={
                !online || mine?.call?.status === 'open' || mine?.call?.status === 'accepted'
              }
              onClick={() => {
                setCallError(null);
                setCallOpen(true);
              }}
            />
          ) : undefined
        }
      />
      {mine?.call && mine.call.status !== 'cancelled' && (
        <CallStatus
          call={mine.call}
          cancelling={callCancelling}
          onCancel={() => void doCancelCall(mine.call!.id)}
        />
      )}

      <SoldOutNote names={soldOut} onClose={() => setSoldOut([])} />

      {view === 'order' ? (
        <>
          <button
            type="button"
            onClick={() => setView('menu')}
            className="inline-flex min-h-11 items-center gap-2 self-start font-bold text-accent-text"
          >
            <IconBack size={20} />
            {t.navMenu}
          </button>
          {orderError && !cartOpen && (
            <p
              role="alert"
              className="rounded-2xl bg-danger-soft p-3 text-[15px] font-bold text-danger"
            >
              {orderError}
            </p>
          )}
          <OrderView
            bill={bill}
            couponSlot={
              bill &&
              couponsOn &&
              (bill.status === 'open' ||
                bill.status === 'bill_requested' ||
                bill.status === 'at_counter') ? (
                <CouponBox
                  token={token}
                  kind="table"
                  coupon={bill.coupon}
                  offers={offers}
                  onChanged={loadMine}
                />
              ) : null
            }
            repeatSlot={
              bill && featureOn(info.restaurant.features, 'repeat') ? (
                <RepeatOnBill
                  token={token}
                  bill={bill}
                  guestName={name}
                  cafe={info.restaurant.name}
                  onChanged={loadMine}
                />
              ) : null
            }
            restaurant={info.restaurant}
            queued={queued?.lines ?? null}
            cancelling={cancelling}
            requesting={requesting}
            onRequestBill={() => void doRequestBill()}
            onCancel={doCancel}
            onAskCancel={doAskCancel}
            onAddMore={() => setView('menu')}
            onOrderAgain={
              bill && bill.id === paidBefore && info.ordering_status === 'open'
                ? () => setView('menu')
                : undefined
            }
            onOrderMore={() => void doOrderMore()}
            unlocking={unlocking}
            movedToTable={mine?.moved_to_table ?? null}
            onCallStaff={
              callOn
                ? () => {
                    setCallError(null);
                    setCallOpen(true);
                  }
                : undefined
            }
            ratingsOn={featureOn(info.restaurant.features, 'reviews')}
            myRating={mine?.my_rating ?? null}
            googleReviewUrl={info.google_review_url ?? null}
            onRated={() => void loadMine()}
          />
        </>
      ) : (
        <>
          {info.ordering_status === 'shop_closed' && (
            <p
              role="status"
              className="rounded-2xl bg-warning-soft p-3 text-base font-bold text-warning"
            >
              {t.shopClosedBanner}
            </p>
          )}
          {info.ordering_status === 'table_closed' && (
            <p role="status" className="rounded-2xl bg-info-soft p-3 text-base font-bold text-info">
              {t.tableClosedBanner}
            </p>
          )}
          {fromCache && !online && <p className="text-sm text-muted">{t.showingSavedMenu}</p>}
          {bill && !activeBill && !queued && (
            <button
              type="button"
              onClick={() => setView('order')}
              className="self-start text-sm font-bold text-muted underline underline-offset-4"
            >
              {t.lastBillLink} #{bill.bill_no}
            </button>
          )}
          {(activeBill || queued) && (
            <button
              type="button"
              onClick={() => setView('order')}
              className="guest-up flex min-h-14 items-center gap-3 rounded-2xl bg-[#1b1b23] px-4 text-left font-bold text-white shadow-card"
            >
              <span aria-hidden className="relative grid h-8 w-8 place-items-center">
                <span className="guest-ring absolute inset-0 rounded-full bg-[#ffb21e]" />
                <span className="relative h-3 w-3 rounded-full bg-[#ffb21e]" />
              </span>
              <span className="flex-1">{queued ? t.queuedTitle : t.yourOrder}</span>
              <span aria-hidden className="text-xl text-[#ffb21e]">
                ›
              </span>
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
          <Link
            to="/privacy"
            target="_blank"
            className="inline-flex min-h-11 items-center self-center text-sm text-muted underline underline-offset-4"
          >
            {r.privacyLink}
          </Link>
        </>
      )}

      {view === 'menu' && count > 0 && canOrder && (
        <div className="guest-up fixed inset-x-0 bottom-0 z-30 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="mx-auto flex min-h-16 w-full max-w-md items-center gap-3 rounded-[1.25rem] bg-[#1b1b23] py-2 pl-2 pr-4 text-white shadow-[0_18px_40px_-12px_rgb(27_27_35/0.6)] transition active:scale-[0.98]"
          >
            <span
              key={count}
              aria-hidden
              className="guest-pop grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#ffb21e] text-lg font-extrabold text-[#1b1b23]"
            >
              {count}
            </span>
            <span className="flex min-w-0 flex-1 flex-col text-left">
              <span className="text-base font-extrabold">
                {count} {count === 1 ? t.itemCount : t.itemsCount} · {formatRupees(cartTotal(cart))}
              </span>
              {info.restaurant.tax_percent > 0 && (
                <span className="text-xs font-medium text-white/65">
                  {t.plusGst} {info.restaurant.tax_percent}% · {t.gstOnBillShort}
                </span>
              )}
            </span>
            <span className="inline-flex items-center gap-1 text-sm font-extrabold text-[#ffb21e]">
              {t.viewCart}
              <span aria-hidden className="text-lg">
                →
              </span>
            </span>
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
      {callOpen && (
        <CallSheet
          sending={calling}
          error={callError}
          onClose={() => setCallOpen(false)}
          onSend={(kind, callNote) => void doCall(kind, callNote)}
        />
      )}
      {cartOpen && (
        <CartSheet
          nameRequired
          lines={cart}
          name={name}
          note={note}
          sending={sending}
          error={orderError}
          taxPercent={info.restaurant.tax_percent}
          onName={setName}
          onNote={setNote}
          onSetQty={(key, q) => setCart((c) => setQty(c, key, q))}
          onClose={() => setCartOpen(false)}
          onPlace={() => void placeNow()}
        />
      )}
    </Shell>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 px-3 pb-28 pt-3">
      {children}
    </main>
  );
}

function greeting(): string {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date()),
  );
  return h < 12 ? t.guestMorning : h < 17 ? t.guestAfternoon : t.guestEvening;
}

/** Warm hero: logo, restaurant name, table pill, a greeting and a small floating dish drawing. */
function Header({ info, action }: { info: TableInfo; action?: ReactNode }) {
  return (
    <header className="owner-hero guest-up relative overflow-hidden rounded-[1.75rem] px-4 pb-4 pt-4 shadow-card">
      <span
        aria-hidden
        className="pointer-events-none absolute -left-10 -top-12 h-32 w-32 rounded-full border-[14px] border-white/25"
      />
      <HeroDish />
      <div className="relative flex items-center gap-3 pr-24">
        {info.restaurant.logo_url ? (
          <img
            src={info.restaurant.logo_url}
            alt=""
            width={48}
            height={48}
            className="h-12 w-12 shrink-0 rounded-2xl bg-white object-cover shadow-md ring-2 ring-white"
          />
        ) : (
          <span
            aria-hidden
            className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-xl font-extrabold text-white shadow-md ring-2 ring-white"
            style={{ backgroundColor: info.restaurant.brand_color }}
          >
            {info.restaurant.name.slice(0, 1)}
          </span>
        )}
        <div className="min-w-0">
          <h1 className="truncate text-xl font-extrabold leading-tight text-[#1b1b23]">
            {info.restaurant.name}
          </h1>
          <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-[#1b1b23] px-2.5 py-0.5 text-xs font-extrabold text-white">
            <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-[#ffb21e]" />
            <span>
              {t.tableNo} {info.table.number}
            </span>
            {info.table.label && (
              <span className="font-medium text-white/70">· {info.table.label}</span>
            )}
          </p>
        </div>
      </div>
      <p className="relative mt-3 pr-24 text-sm font-semibold leading-snug text-[#1b1b23]/85">
        <span className="font-extrabold text-[#1b1b23]">{greeting()}!</span> {t.guestHero}
      </p>
      {action}
    </header>
  );
}

/** Decorative bowl with steam, gently floating. */
function HeroDish() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 120 110"
      className="guest-float pointer-events-none absolute -right-1 bottom-1 h-28 w-auto"
    >
      <ellipse cx="60" cy="100" rx="44" ry="6" fill="#1b1b23" opacity="0.12" />
      <path d="M14 58h92a46 36 0 0 1-92 0z" fill="#fff" stroke="#1b1b23" strokeWidth="2.5" />
      <ellipse cx="60" cy="58" rx="46" ry="9" fill="#f25c54" stroke="#1b1b23" strokeWidth="2.5" />
      <path
        d="M42 55l6 4M62 52l-3 6M76 56l6-2"
        stroke="#4caf50"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      <path
        d="M46 40c-5-6 5-10 0-18M62 38c-5-6 5-10 0-18M78 40c-5-6 5-10 0-18"
        stroke="#fff"
        strokeWidth="3.5"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M100 14l2.5 6.5 6.5 2.5-6.5 2.5-2.5 6.5-2.5-6.5-6.5-2.5 6.5-2.5z" fill="#fff" />
      <path d="M16 20l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fff" />
    </svg>
  );
}
