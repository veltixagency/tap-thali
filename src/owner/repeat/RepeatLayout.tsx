import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Navigate, NavLink, Outlet, useLocation } from 'react-router-dom';
import { featureOn } from '../../lib/features';
import { friendlyError } from '../../lib/errors';
import { formatRupees } from '../../lib/format';
import { listenToRepeat, playNewOrderSound } from '../../lib/live';
import {
  acceptPolicy,
  fetchSetup,
  fetchToday,
  type RepeatSetup,
  type RepeatToday,
} from '../../lib/repeat';
import { POLICY_VERSION, r } from '../../lib/strings-repeat';
import { useAsync } from '../../lib/useAsync';
import { Button, EmptyState, ErrorState, SkeletonList, useToast } from '../../ui';
import { useOwner } from '../OwnerLayout';
import { useShift } from '../shift';

interface RepeatCtx {
  setup: RepeatSetup;
  setSetup: (s: RepeatSetup) => void;
}
const Ctx = createContext<RepeatCtx | null>(null);
export function useRepeat(): RepeatCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useRepeat outside RepeatLayout');
  return c;
}

/** Frame of all Repeat guests pages: the policy first, then the page. */
export function RepeatLayout() {
  const { restaurant, isOwner } = useOwner();
  const { data, setData, error, reload } = useAsync(fetchSetup, [restaurant.id]);
  // With ordering the bottom bar has one "Repeat" button, so the pages sit in tabs here.
  const tabs = featureOn(restaurant.features, 'ordering');
  const { pathname } = useLocation();
  // staff logins have only the counter page (the database refuses the rest too)
  if (!isOwner && !/^\/owner\/repeat\/?$/.test(pathname))
    return <Navigate to="/owner/repeat" replace />;

  if (error) return <ErrorState message={friendlyError(error)} onRetry={() => void reload()} />;
  if (!data) return <SkeletonList rows={4} />;
  if (!data.settings.policy_accepted_at || data.settings.policy_version !== POLICY_VERSION) {
    if (isOwner) return <PolicyGate setup={data} name={restaurant.name} onAccepted={setData} />;
    if (!data.settings.policy_accepted_at) return <EmptyState title={r.policyAskOwner} />;
  }
  const items = [
    { to: '/owner/repeat', label: r.tabToday, end: true },
    ...(isOwner
      ? [
          { to: '/owner/repeat/guests', label: r.tabGuests },
          { to: '/owner/repeat/offers', label: r.tabOffers },
          { to: '/owner/repeat/cards', label: r.tabCards },
          { to: '/owner/repeat/report', label: r.tabReport },
        ]
      : []),
  ];
  return (
    <Ctx.Provider value={{ setup: data, setSetup: setData }}>
      {tabs && items.length > 1 && (
        <nav
          aria-label={r.nav}
          className="no-print no-scrollbar -mx-3 mb-4 flex gap-1.5 overflow-x-auto px-3 md:mx-0 md:px-0"
        >
          {items.map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              end={i.end}
              className={({ isActive }) =>
                `inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-base font-bold ${
                  isActive ? 'bg-lv-deep text-white' : 'bg-lv-mint text-lv-ink'
                }`
              }
            >
              {i.label}
            </NavLink>
          ))}
        </nav>
      )}
      <Outlet />
    </Ctx.Provider>
  );
}

const cycleWord = (c: RepeatSetup['fee']['cycle']) => (c === 'yearly' ? 'year' : 'month');

/** The five points the owner agrees to. Also shown later under Report. */
export function PolicyPoints({ setup }: { setup: RepeatSetup }) {
  const { restaurant } = useOwner();
  const both = featureOn(restaurant.features, 'ordering');
  const fee = `${formatRupees(setup.fee.amount)} a ${cycleWord(setup.fee.cycle)}`;
  const points: [string, string][] = [
    [
      'What we count',
      both
        ? 'A visit counts when the bill is paid, or when you press Confirm. A second visit makes a returning guest.'
        : 'A guest scans your table QR and you press Confirm with the bill amount. A second visit makes a returning guest.',
    ],
    [
      'What Tap Thali sees',
      'Your totals, and a visit record with the guest’s first name and last 3 digits. Not full numbers or birthdays.',
    ],
    [
      'Your guests’ details',
      'They belong to your cafe. Use them only for this card and for offers a guest agreed to. When a guest says STOP or asks to be deleted, do it the same day. Never sell or share the list.',
    ],
    [
      'Reviews and offers',
      'Give the discount exactly as shown on your card. Do not give anything in return for a Google review.',
    ],
    [
      'Your fee',
      `${both ? `Your ${setup.fee.name} plan is ${fee}` : fee}, after your free month if you were given one, due by the 5th. We do not promise more sales.`,
    ],
    [
      'If a number looks wrong',
      'Tell us within 7 days of the report and we check the record together.',
    ],
    [
      'Stop any time',
      'Tell us before the next month starts. You can download your guest list first.',
    ],
  ];
  return (
    <dl className="flex flex-col gap-4">
      {points.map(([title, body]) => (
        <div key={title}>
          <dt className="text-lg font-extrabold text-lv-ink">{title}</dt>
          <dd className="m-0 mt-0.5 text-base leading-snug text-lv-muted">{body}</dd>
        </div>
      ))}
    </dl>
  );
}

function PolicyGate({
  setup,
  name,
  onAccepted,
}: {
  setup: RepeatSetup;
  name: string;
  onAccepted: (s: RepeatSetup) => void;
}) {
  const toast = useToast();
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);
  async function go() {
    setBusy(true);
    try {
      onAccepted(await acceptPolicy(POLICY_VERSION));
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="mx-auto flex max-w-2xl flex-col gap-6 rounded-3xl bg-surface p-5 shadow-card md:p-8">
      <div>
        <p className="font-bold text-lv-muted">
          {name}, {r.featureRepeat}
        </p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight text-lv-ink">{r.policyTitle}</h1>
      </div>
      <PolicyPoints setup={setup} />
      <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl bg-lv-bg px-4 py-3 text-base font-bold text-lv-ink">
        <input
          type="checkbox"
          checked={ok}
          onChange={(e) => setOk(e.target.checked)}
          className="size-6 shrink-0 accent-[#12834e]"
        />
        {r.policyAgree}
      </label>
      <Button block disabled={!ok} loading={busy} onClick={() => void go()} className="min-h-14">
        {r.policyGo}
      </Button>
    </section>
  );
}

/**
 * Who waits at the counter, kept fresh: a live ping, plus a check every 20 seconds and when
 * the tab is opened again. Rings when a new code appears (only while the order sound is on).
 */
export function useRepeatToday() {
  const { restaurant } = useOwner();
  const { shiftOn } = useShift();
  const [today, setToday] = useState<RepeatToday | null>(null);
  const [error, setError] = useState<unknown>(null);
  const seen = useRef<Set<string> | null>(null);
  const sound = useRef(shiftOn);
  useEffect(() => {
    sound.current = shiftOn;
  }, [shiftOn]);

  const load = useCallback(async () => {
    try {
      const d = await fetchToday();
      const ids = [...d.waiting.map((w) => w.id), ...d.to_give.map((g) => g.session_id)];
      if (seen.current && sound.current && ids.some((id) => !seen.current!.has(id)))
        playNewOrderSound();
      seen.current = new Set(ids);
      setToday(d);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, []);

  useEffect(() => {
    void load();
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const stop = listenToRepeat(restaurant.id, () => void load());
    const timer = window.setInterval(refresh, 20_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      stop();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [load, restaurant.id]);

  return { today, error, load };
}

/** White panel with a heading, used on every Repeat page. */
export function Panel({
  title,
  side,
  help,
  children,
}: {
  title: string;
  side?: ReactNode;
  help?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-col gap-3.5 rounded-3xl bg-surface p-4 shadow-card md:p-5"
    >
      <div>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 className="text-xl font-extrabold tracking-tight text-lv-ink">{title}</h2>
          {side}
        </div>
        {help && <p className="mt-1 text-[15px] leading-snug text-lv-muted">{help}</p>}
      </div>
      {children}
    </section>
  );
}
