import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useParams } from 'react-router-dom';
import {
  addLine,
  cartCount,
  cartTotal,
  lineKey,
  reconcileCart,
  setQty,
  toOrderPayload,
  type CartLine,
  type CustomerMenuItem,
} from '../lib/cart';
import {
  cachedTable,
  cancelOrder,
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
import { t } from '../lib/strings';
import { Button, EmptyState, IconBack, Skeleton } from '../ui';
import { CartSheet } from './CartSheet';
import { ItemSheet } from './ItemSheet';
import { MenuList } from './MenuList';
import { OrderView } from './OrderView';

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

  // keep the cart on the phone
  useEffect(() => writeJson(cartKey, cart.length ? cart : null), [cart, cartKey]);
  useEffect(() => writeJson(queueKey, queued), [queued, queueKey]);

  // ---------- menu (cached first, then fresh) ----------
  const loadTable = useCallback(async () => {
    try {
      const fresh = await fetchTable(token);
      setInfo(fresh);
      setFromCache(false);
      setFatal(null);
      setCart((c) => reconcileCart(c, fresh.menu));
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
  const loadMine = useCallback(async () => {
    try {
      const m = await fetchMySession(token);
      setMine(m);
      // Coming back to the page (or a reload) while an order is running: show its status first.
      if (firstSession.current) {
        firstSession.current = false;
        if (m.session) setView('order');
      }
    } catch {
      /* offline or bot check pending: keep what we have, try again later */
    }
  }, [token]);

  useEffect(() => {
    void loadTable();
    void loadMine();
  }, [loadTable, loadMine]);

  // refresh on a timer, when the tab comes back and when the internet returns
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadMine();
    };
    const back = () => {
      void loadTable();
      void loadMine();
    };
    const timer = window.setInterval(refresh, POLL_MS);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', back);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', back);
    };
  }, [loadMine, loadTable]);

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

  const doCancel = async (orderId: string) => {
    setCancelling(true);
    try {
      await cancelOrder(orderId);
      await loadMine();
    } catch (e) {
      setOrderError(friendlyError(e));
    } finally {
      setCancelling(false);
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
  const activeBill = bill && (bill.status === 'open' || bill.status === 'bill_requested');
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

      <Header info={info} />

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
            queued={queued?.lines ?? null}
            cancelling={cancelling}
            requesting={requesting}
            onRequestBill={() => void doRequestBill()}
            onCancel={(id) => void doCancel(id)}
            onAddMore={() => setView('menu')}
          />
        </>
      ) : (
        <>
          {info.ordering_status === 'table_closed' && (
            <p role="status" className="rounded-2xl bg-info-soft p-3 text-base font-bold text-info">
              {t.tableClosedBanner}
            </p>
          )}
          {fromCache && !online && <p className="text-sm text-muted">{t.showingSavedMenu}</p>}
          {(activeBill || queued) && (
            <button
              type="button"
              onClick={() => setView('order')}
              className="flex min-h-12 items-center justify-between rounded-2xl bg-navy px-4 text-left font-bold text-on-navy"
            >
              <span>{queued ? t.queuedTitle : t.yourOrder}</span>
              <span aria-hidden>›</span>
            </button>
          )}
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
        <div className="fixed inset-x-0 bottom-0 z-30 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="mx-auto flex min-h-14 w-full max-w-md items-center justify-between rounded-2xl bg-navy px-5 text-on-navy shadow-card"
          >
            <span className="text-base font-bold">
              {count} {count === 1 ? t.itemCount : t.itemsCount} · {formatRupees(cartTotal(cart))}
            </span>
            <span className="text-sm font-extrabold uppercase tracking-wide">{t.viewCart}</span>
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
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 px-3 pb-24 pt-3">
      {children}
    </main>
  );
}

function Header({ info }: { info: TableInfo }) {
  return (
    <header className="flex items-center gap-3 rounded-3xl bg-navy px-4 py-3 text-on-navy">
      {info.restaurant.logo_url ? (
        <img
          src={info.restaurant.logo_url}
          alt=""
          width={40}
          height={40}
          className="h-10 w-10 rounded-full bg-white object-cover"
        />
      ) : (
        <span
          aria-hidden
          className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-lg font-extrabold text-white"
          style={{ backgroundColor: info.restaurant.brand_color }}
        >
          {info.restaurant.name.slice(0, 1)}
        </span>
      )}
      <div className="min-w-0">
        <h1 className="truncate text-lg font-extrabold leading-tight">{info.restaurant.name}</h1>
        <p className="text-xs font-bold uppercase tracking-[0.08em] text-accent">
          {t.tableNo} {info.table.number}
          {info.table.label ? ` · ${info.table.label}` : ''}
        </p>
      </div>
    </header>
  );
}
