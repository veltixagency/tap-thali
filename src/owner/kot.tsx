import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { featureOn } from '../lib/features';
import {
  cancelledTickets,
  dueCancels,
  dueTickets,
  KOT_DEFAULTS,
  kotLogKey,
  kotSettingsKey,
  markSeen,
  markSent,
  parcelTickets,
  readKotLog,
  readKotSettings,
  tableTicket,
  writeKotLog,
  writeKotSettings,
  type KotLog,
  type KotSettings,
  type KotTicket,
} from '../lib/kot';
import type { LiveBoard } from '../lib/live';
import type { Parcel } from '../lib/parcel';
import { t } from '../lib/strings';
import type { Restaurant } from '../lib/types';
import { printTickets } from './kotPrint';

/*
 * Kitchen tickets for the whole owner app. It lives in the layout, so auto print keeps
 * working on Menu / Tables / Settings too. The Live page and the "away" watcher already
 * fetch the board; they hand every fresh copy to feed().
 */
interface Kot {
  /** Admin switch for this restaurant. */
  enabled: boolean;
  settings: KotSettings;
  change: (patch: Partial<KotSettings>) => void;
  /** How many times this device sent the ticket. */
  sent: (key: string) => number;
  /** Print button. A ticket that was sent before is marked REPRINT. */
  print: (tickets: KotTicket[]) => void;
  test: () => void;
  feed: (fresh: { board?: LiveBoard; parcels?: Parcel[] }) => void;
}
const OFF: Kot = {
  enabled: false,
  settings: KOT_DEFAULTS,
  change: () => undefined,
  sent: () => 0,
  print: () => undefined,
  test: () => undefined,
  feed: () => undefined,
};
const KotCtx = createContext<Kot>(OFF);
export const useKot = () => useContext(KotCtx);

/** Two tabs on one computer must not both print the same ticket. */
async function oneTabAtATime(name: string, fn: () => void) {
  if (navigator.locks) await navigator.locks.request(name, fn);
  else fn();
}

export function sampleTicket(): KotTicket {
  return {
    key: 'test',
    kind: 'table',
    cancelled: false,
    place: '4',
    token: 'G-12',
    label: null,
    round: 1,
    name: t.kotTestName,
    at: new Date().toISOString(),
    note: t.kotTestNote,
    items: [
      { name: 'Paneer Tikka', qty: 2, extras: ['Extra cheese'] },
      { name: 'Dal Makhani', qty: 1, extras: [] },
      { name: 'Butter Naan', qty: 4, extras: [] },
    ],
  };
}

export function KotProvider({
  restaurant,
  children,
}: {
  restaurant: Restaurant;
  children: ReactNode;
}) {
  const rid = restaurant.id;
  const enabled = featureOn(restaurant.features, 'kot');
  const parcelFeature = featureOn(restaurant.features, 'parcel');
  const [settings, setSettings] = useState<KotSettings>(() => readKotSettings(rid));
  const [log, setLog] = useState<KotLog>(() => readKotLog(rid));

  // Newest values for feed(), which is called from timers and realtime callbacks.
  const live = useRef({ enabled, parcelFeature, settings });
  useEffect(() => {
    live.current = { enabled, parcelFeature, settings };
  }, [enabled, parcelFeature, settings]);
  const last = useRef<{ tables: KotTicket[] | null; parcels: KotTicket[] | null }>({
    tables: null,
    parcels: null,
  });
  /** Just switched on: whatever is on the board now counts as seen. */
  const baseline = useRef({ tables: false, parcels: false });

  // Another tab changed the settings or printed something.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === kotLogKey(rid)) setLog(readKotLog(rid));
      if (e.key === kotSettingsKey(rid)) setSettings(readKotSettings(rid));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [rid]);

  const saveLog = useCallback((next: KotLog) => setLog(writeKotLog(rid, next)), [rid]);

  const feed = useCallback<Kot['feed']>(
    ({ board, parcels }) => {
      const tables = board ? (board.kitchen ?? []).map((k) => tableTicket(k)) : null;
      const packs = parcels
        ? live.current.parcelFeature
          ? parcels.flatMap(parcelTickets)
          : []
        : null;
      if (tables) last.current.tables = tables;
      if (packs) last.current.parcels = packs;
      if (!live.current.enabled || !live.current.settings.auto) return;

      void oneTabAtATime(`kot-${rid}`, () => {
        const { settings: s, enabled: on } = live.current;
        if (!on || !s.auto) return;
        const now = Date.now();
        let next = readKotLog(rid); // from storage: another tab may have printed meanwhile
        if (tables && baseline.current.tables) {
          next = markSeen(next, tables, now);
          baseline.current.tables = false;
        }
        if (packs && baseline.current.parcels) {
          next = markSeen(next, packs, now);
          baseline.current.parcels = false;
        }
        const due = [
          ...dueTickets([...(tables ?? []), ...(packs ?? [])], next, s, now),
          ...(board ? dueCancels(cancelledTickets(board), next, s) : []),
        ];
        saveLog(
          markSent(
            next,
            due.map((x) => x.key),
            now,
          ),
        );
        if (due.length)
          printTickets(due.map((ticket) => ({ ticket, reprint: false, settings: s })));
      });
    },
    [rid, saveLog],
  );

  const change = useCallback<Kot['change']>(
    (patch) => {
      const before = live.current.settings;
      const next = { ...before, ...patch };
      // Switched on now: do not print the orders that are already cooking.
      const now = Date.now();
      let seen = readKotLog(rid);
      const starts = (kind: 'table' | 'parcel') =>
        next.auto && next[kind] && !(before.auto && before[kind]);
      if (starts('table')) {
        if (last.current.tables) seen = markSeen(seen, last.current.tables, now);
        else baseline.current.tables = true;
      }
      if (starts('parcel')) {
        if (last.current.parcels) seen = markSeen(seen, last.current.parcels, now);
        else baseline.current.parcels = true;
      }
      saveLog(seen);
      live.current = { ...live.current, settings: next };
      writeKotSettings(rid, next);
      setSettings(next);
    },
    [rid, saveLog],
  );

  const print = useCallback<Kot['print']>(
    (tickets) => {
      const before = readKotLog(rid);
      saveLog(
        markSent(
          before,
          tickets.map((x) => x.key),
          Date.now(),
        ),
      );
      printTickets(
        tickets.map((ticket) => ({
          ticket,
          reprint: (before[ticket.key]?.n ?? 0) > 0,
          settings: live.current.settings,
        })),
      );
    },
    [rid, saveLog],
  );

  const test = useCallback(
    () =>
      printTickets([{ ticket: sampleTicket(), reprint: false, settings: live.current.settings }]),
    [],
  );

  const value = useMemo<Kot>(
    () => ({ enabled, settings, change, print, test, feed, sent: (key) => log[key]?.n ?? 0 }),
    [enabled, settings, change, print, test, feed, log],
  );
  return <KotCtx.Provider value={value}>{children}</KotCtx.Provider>;
}
