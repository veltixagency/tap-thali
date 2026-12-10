import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { fetchRestaurant } from '../lib/api';
import { isNetworkError, readJson, useOnline, writeJson } from '../lib/net';
import { useAuth } from '../lib/auth';
import { t } from '../lib/strings';
import type { Restaurant, StaffRow } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { SyncPanel } from './SyncPanel';
import { useOwnerSync } from './useSync';
import {
  ErrorState,
  IconChart,
  IconGrid,
  IconHistory,
  IconLogout,
  IconMenu,
  IconPlus,
  IconQr,
  IconUser,
  OfflineBanner,
  Spinner,
  TabBar,
  type TabItem,
} from '../ui';

interface OwnerCtx {
  restaurant: Restaurant;
  setRestaurant: (r: Restaurant) => void;
  staff: StaffRow;
  isOwner: boolean;
  dark: boolean;
  setDark: (v: boolean) => void;
  /** heartbeat + send offline actions now */
  syncNow: () => Promise<void>;
}

const Ctx = createContext<OwnerCtx | null>(null);
export function useOwner(): OwnerCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useOwner outside OwnerLayout');
  return c;
}

const DARK_KEY = 'to.dark';
function readDark() {
  try {
    return localStorage.getItem(DARK_KEY) === '1';
  } catch {
    return false;
  }
}

const NAV: TabItem[] = [
  { to: '/owner', label: t.navLive, icon: <IconGrid />, end: true },
  { to: '/owner/menu', label: t.navMenu, icon: <IconMenu /> },
  { to: '/owner/tables', label: t.navTables, icon: <IconQr /> },
  { to: '/owner/history', label: t.navHistory, icon: <IconHistory />, mobile: false },
  { to: '/owner/analytics', label: t.navAnalytics, icon: <IconChart />, mobile: false },
  { to: '/owner/settings', label: t.navSettings, icon: <IconUser /> },
];

function FullScreen({ children }: { children: ReactNode }) {
  return <main className="grid min-h-dvh place-items-center p-6">{children}</main>;
}

/** Guards every /owner page: must be signed in, linked to a restaurant, and past the forced password change. */
export function OwnerLayout() {
  const { status, staff, isAdmin } = useAuth();
  if (status === 'ready' && staff && !staff.must_change_password) return <OwnerShell />;
  if (status === 'loading')
    return (
      <FullScreen>
        <Spinner />
      </FullScreen>
    );
  if (status === 'signedOut') return <Navigate to="/login" replace />;
  if (!staff) return isAdmin ? <Navigate to="/admin" replace /> : <Navigate to="/login" replace />;
  return <Navigate to="/password" replace />;
}

/** Last restaurant row, so the owner app opens with no internet. */
async function loadRestaurant(id: string) {
  const key = `to.restaurant.${id}`;
  try {
    const r = await fetchRestaurant(id);
    writeJson(key, r);
    return r;
  } catch (e) {
    const cached = readJson<Restaurant>(key);
    if (cached && isNetworkError(e)) return cached;
    throw e;
  }
}

function OwnerShell() {
  const { staff: staffOrNull, session, signOut } = useAuth();
  const staff = staffOrNull!;
  const navigate = useNavigate();
  const location = useLocation();
  const online = useOnline();
  const syncNow = useOwnerSync(session?.user.id ?? '');
  const [dark, setDarkState] = useState(readDark);
  const restaurantId = staff.restaurant_id;
  const {
    data: restaurant,
    setData,
    error,
    reload,
  } = useAsync(() => loadRestaurant(restaurantId), [restaurantId]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    return () => document.documentElement.classList.remove('dark');
  }, [dark]);

  // Owner dashboard colours (amber). Removed again when leaving, so customer pages keep theirs.
  useEffect(() => {
    document.documentElement.classList.add('theme-owner');
    return () => document.documentElement.classList.remove('theme-owner');
  }, []);

  const setDark = (v: boolean) => {
    setDarkState(v);
    try {
      localStorage.setItem(DARK_KEY, v ? '1' : '0');
    } catch {
      /* ignore */
    }
  };

  if (error)
    return (
      <FullScreen>
        <ErrorState onRetry={() => void reload()} />
      </FullScreen>
    );
  if (!restaurant)
    return (
      <FullScreen>
        <Spinner />
      </FullScreen>
    );

  const isOwner = staff.role === 'owner';
  // Menu, tables and settings change prices and QR codes: only with internet (no half-saved data).
  const editsLocked = !online && location.pathname !== '/owner';

  return (
    <Ctx.Provider
      value={{ restaurant, setRestaurant: setData, staff, isOwner, dark, setDark, syncNow }}
    >
      <OfflineBanner />
      <div className="flex min-h-dvh">
        <TabBar
          items={NAV}
          label={t.ownerNav}
          top={<Brand />}
          bottom={<SideCard />}
          action={
            isOwner
              ? {
                  label: t.addItem,
                  icon: <IconPlus size={24} />,
                  onClick: () => navigate('/owner/menu', { state: { addItem: Date.now() } }),
                }
              : undefined
          }
        />
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 bg-bg/90 px-3 py-2.5 backdrop-blur md:px-8 md:py-5">
            <div className="flex min-w-0 items-center gap-3">
              <span className="md:hidden">
                <Avatar restaurant={restaurant} size="sm" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-lg font-extrabold leading-tight md:text-2xl">
                  {greeting()}, {firstName(staff.display_name) ?? (isOwner ? t.owner : t.staffRole)}
                </p>
                <p className="truncate text-xs text-muted md:text-sm">
                  {restaurant.name} · {todayLabel()}
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <span
                className={`hidden items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold sm:inline-flex ${
                  online ? 'bg-success-soft text-success' : 'bg-warning-soft text-warning'
                }`}
              >
                <span
                  aria-hidden
                  className={`h-2 w-2 rounded-full ${online ? 'bg-success' : 'bg-warning'}`}
                />
                {online ? t.statusOnline : t.statusOffline}
              </span>
              <button
                type="button"
                onClick={() => void signOut()}
                className="inline-flex min-h-11 items-center gap-2 rounded-2xl bg-surface px-3 text-sm font-bold text-ink shadow-card hover:bg-surface-2 md:px-4"
              >
                <IconLogout size={18} />
                <span className="hidden sm:inline">{t.signOut}</span>
                <span className="sr-only sm:hidden">{t.signOut}</span>
              </button>
              <span className="hidden md:block">
                <Avatar restaurant={restaurant} size="md" />
              </span>
            </div>
          </header>
          <main className="mx-auto w-full max-w-6xl flex-1 px-3 pb-24 pt-1 md:px-8 md:pb-10 md:pt-2">
            {editsLocked && (
              <p
                role="status"
                className="mb-4 rounded-2xl bg-warning-soft p-3 text-base font-bold text-warning"
              >
                {t.offlineEditsDisabled}
              </p>
            )}
            <SyncPanel />
            <fieldset disabled={editsLocked} className="m-0 min-w-0 border-0 p-0">
              <Outlet />
            </fieldset>
          </main>
        </div>
      </div>
    </Ctx.Provider>
  );
}

function greeting() {
  const h = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date()),
  );
  return h < 12 ? t.goodMorning : h < 17 ? t.goodAfternoon : t.goodEvening;
}
function todayLabel() {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date());
}
function firstName(name: string | null | undefined) {
  const n = (name ?? '').trim().split(/\s+/)[0];
  return n && n.toLowerCase() !== 'owner' ? n : null;
}

function Avatar({ restaurant, size }: { restaurant: Restaurant; size: 'sm' | 'md' }) {
  const box = size === 'sm' ? 'h-10 w-10 text-base' : 'h-12 w-12 text-lg';
  return restaurant.logo_url ? (
    <img
      src={restaurant.logo_url}
      alt=""
      className={`${box} rounded-2xl object-cover shadow-card`}
    />
  ) : (
    <span
      aria-hidden
      className={`${box} grid place-items-center rounded-2xl bg-primary font-extrabold text-on-primary shadow-card`}
    >
      {restaurant.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** Side bar logo: "Table Order." with an amber dot (GoMeal style). */
function Brand() {
  return (
    <Link
      to="/owner"
      className="inline-flex items-baseline text-[1.65rem] font-extrabold tracking-tight text-ink"
    >
      {t.appName}
      <span aria-hidden className="text-primary">
        .
      </span>
    </Link>
  );
}

/** Amber card at the bottom of the side bar: the most useful next step. */
function SideCard() {
  return (
    <div className="owner-hero relative overflow-hidden rounded-3xl p-5">
      <span aria-hidden className="absolute right-3 top-3 grid grid-cols-4 gap-1 opacity-50">
        {Array.from({ length: 12 }, (_, i) => (
          <span key={i} className="h-1 w-1 rounded-full bg-white" />
        ))}
      </span>
      <p className="max-w-[11rem] text-[15px] font-extrabold leading-snug">{t.sideCardTitle}</p>
      <Link
        to="/owner/tables"
        className="mt-3 inline-flex min-h-10 items-center rounded-xl bg-white px-4 text-sm font-bold text-[#1b1b23] shadow-card"
      >
        {t.sideCardAction}
      </Link>
    </div>
  );
}

/** Wrapper for the forced password page so it still requires a login. */
export function RequireLogin({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  if (status === 'loading')
    return (
      <FullScreen>
        <Spinner />
      </FullScreen>
    );
  if (status === 'signedOut') return <Navigate to="/login" replace />;
  return <>{children}</>;
}
