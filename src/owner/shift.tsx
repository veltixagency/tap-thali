import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  fetchBoard,
  keepScreenOn,
  listenToRestaurant,
  playCallSound,
  playNewOrderSound,
  releaseScreen,
  REPEAT_BEEP_MS,
  unlockSound,
  type LiveBoard,
} from '../lib/live';
import { readJson, writeJson } from '../lib/net';
import { fetchLiveParcels, type Parcel } from '../lib/parcel';
import { enablePush } from '../lib/push';
import { t } from '../lib/strings';
import { useKot } from './kot';

/*
 * The shift lives in the owner layout, not in the Live page, so it stays on when
 * you open Menu / Tables / History / Settings.
 *
 * - "Start shift" is remembered on this device for the day.
 * - After a reload the browser needs ONE tap before it may play sound again,
 *   so we show a small bar "Tap anywhere to turn the sound back on" and resume
 *   on the very first tap anywhere.
 * - On every page except Live, a light watcher keeps listening: it beeps for new
 *   orders / cancel requests / calls and shows a pill that opens the Live page.
 */

type Shift = {
  shiftOn: boolean;
  /** Shift was on before a reload; waiting for one tap to resume the sound. */
  needsTap: boolean;
  startShift: () => Promise<void>;
  endShift: () => void;
};
const ShiftCtx = createContext<Shift | null>(null);
export const useShift = () => {
  const v = useContext(ShiftCtx);
  if (!v) throw new Error('useShift outside ShiftProvider');
  return v;
};

const SHIFT_KEY = 'to.shiftDay';
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); // YYYY-MM-DD

export function ShiftProvider({
  restaurantId,
  children,
}: {
  restaurantId: string;
  children: ReactNode;
}) {
  const [shiftOn, setShiftOn] = useState(false);
  const [remembered, setRemembered] = useState(() => readJson<string>(SHIFT_KEY) === today());

  const turnOn = useCallback(async () => {
    unlockSound();
    await keepScreenOn();
    setShiftOn(true);
    setRemembered(true);
    writeJson(SHIFT_KEY, today());
  }, []);

  const startShift = useCallback(async () => {
    await turnOn();
    playNewOrderSound();
    // Background notifications are a bonus: never block the shift if they fail.
    void enablePush().catch(() => undefined);
  }, [turnOn]);

  const endShift = useCallback(() => {
    setShiftOn(false);
    setRemembered(false);
    writeJson(SHIFT_KEY, null);
    releaseScreen();
  }, []);

  // After a reload: the first tap anywhere turns the sound back on.
  const needsTap = remembered && !shiftOn;
  useEffect(() => {
    if (!needsTap) return;
    const resume = () => void turnOn();
    window.addEventListener('pointerdown', resume, { once: true });
    window.addEventListener('keydown', resume, { once: true });
    return () => {
      window.removeEventListener('pointerdown', resume);
      window.removeEventListener('keydown', resume);
    };
  }, [needsTap, turnOn]);

  // The screen lock is dropped by the browser when the tab is hidden: take it again.
  useEffect(() => {
    if (!shiftOn) return;
    const back = () => {
      if (document.visibilityState === 'visible') void keepScreenOn();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [shiftOn]);

  useEffect(() => () => releaseScreen(), []);

  return (
    <ShiftCtx.Provider value={{ shiftOn, needsTap, startShift, endShift }}>
      {needsTap && (
        <button
          type="button"
          className="no-print fixed inset-x-3 top-3 z-50 mx-auto flex max-w-md items-center justify-center gap-2 rounded-2xl bg-[#1b1b23] px-4 py-3 text-sm font-extrabold text-white shadow-lg"
        >
          🔔 {t.tapToResumeSound}
        </button>
      )}
      <AwayWatcher restaurantId={restaurantId} shiftOn={shiftOn} />
      {children}
    </ShiftCtx.Provider>
  );
}

/** Runs only when you are NOT on the Live page (Live has its own full inbox). */
function AwayWatcher({ restaurantId, shiftOn }: { restaurantId: string; shiftOn: boolean }) {
  const location = useLocation();
  const { feed: feedKot } = useKot();
  const away = location.pathname !== '/owner' && location.pathname !== '/owner/';
  const [board, setBoard] = useState<LiveBoard | null>(null);
  const [parcels, setParcels] = useState<Parcel[]>([]);
  const seen = useRef<{ orders: Set<string>; cancels: Set<string>; calls: Set<string> } | null>(
    null,
  );

  useEffect(() => {
    if (!away) {
      seen.current = null;
      setBoard(null);
      return;
    }
    let alive = true;
    const load = () => {
      void fetchBoard(restaurantId)
        .then((b) => {
          if (!alive) return;
          setBoard(b);
          feedKot({ board: b });
        })
        .catch(() => undefined);
      void fetchLiveParcels()
        .then((r) => {
          if (!alive) return;
          setParcels(r.parcels);
          feedKot({ parcels: r.parcels });
        })
        .catch(() => undefined);
    };
    load();
    const stop = listenToRestaurant(restaurantId, load);
    const poll = window.setInterval(load, 20_000);
    return () => {
      alive = false;
      stop();
      window.clearInterval(poll);
    };
  }, [away, restaurantId, feedKot]);

  const orders = board?.pending ?? [];
  const cancels = [
    ...(board?.cancel_requests ?? []).map((c) => ({ id: c.id })),
    // parcel orders / add-ons waiting for an answer ring like new orders
    ...parcels
      .flatMap((p) => p.rounds.filter((r) => r.status === 'pending'))
      .map((r) => ({ id: r.id })),
  ];
  const calls = (board?.calls ?? []).filter((c) => c.status === 'open');

  // ring once for anything NEW
  useEffect(() => {
    if (!board) return;
    const now = {
      orders: new Set(orders.map((o) => o.id)),
      cancels: new Set(cancels.map((c) => c.id)),
      calls: new Set(calls.map((c) => c.id)),
    };
    const before = seen.current;
    if (before && shiftOn) {
      const fresh = (a: Set<string>, b: Set<string>) => [...a].some((id) => !b.has(id));
      if (fresh(now.orders, before.orders) || fresh(now.cancels, before.cancels)) {
        playNewOrderSound();
      } else if (fresh(now.calls, before.calls)) {
        playCallSound();
      }
    }
    seen.current = now;
  }, [board]); // oxlint-disable-line react-hooks/exhaustive-deps

  // keep ringing every 30 s while orders wait
  const waiting = orders.length + cancels.length;
  useEffect(() => {
    if (!away || !shiftOn || waiting === 0) return;
    const id = window.setInterval(() => playNewOrderSound(), REPEAT_BEEP_MS);
    return () => window.clearInterval(id);
  }, [away, shiftOn, waiting]);

  if (!away || waiting + calls.length === 0) return null;
  return (
    <Link
      to="/owner"
      data-testid="away-pill"
      className="no-print fixed bottom-[5.5rem] left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 whitespace-nowrap rounded-full bg-[#1b1b23] px-5 py-3 text-sm font-extrabold text-white shadow-lg md:bottom-6"
    >
      <span className="relative flex h-3 w-3" aria-hidden>
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#ffb21e] opacity-70" />
        <span className="relative inline-flex h-3 w-3 rounded-full bg-[#ffb21e]" />
      </span>
      {waiting > 0 ? `${waiting} ${t.awayNewOrders}` : `${calls.length} ${t.callsTitle}`}
      <span className="rounded-full bg-[#ffb21e] px-2.5 py-0.5 text-[#1b1b23]">
        {t.awayOpenLive}
      </span>
    </Link>
  );
}
