import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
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
      <div className="flex min-h-dvh flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 bg-surface/95 px-3 py-2 backdrop-blur md:px-4 md:py-3 md:border-b md:border-line">
          <div className="flex min-w-0 items-center gap-3">
            {restaurant.logo_url ? (
              <img src={restaurant.logo_url} alt="" className="h-9 w-9 rounded-full object-cover" />
            ) : (
              <span
                aria-hidden
                className="grid h-9 w-9 place-items-center rounded-full bg-navy font-extrabold text-on-navy"
              >
                {restaurant.name.slice(0, 1)}
              </span>
            )}
            <div className="min-w-0">
              <p className="text-xs font-bold uppercase tracking-[0.08em] text-accent-text">
                {isOwner ? t.owner : (staff.display_name ?? t.staffRole)}
              </p>
              <p className="truncate text-base font-bold">{restaurant.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-surface-2 px-4 text-sm font-bold text-ink hover:bg-line"
          >
            <IconLogout size={18} />
            {t.signOut}
          </button>
        </header>
        <div className="flex flex-1">
          <TabBar
            items={NAV}
            label={t.ownerNav}
            action={
              isOwner
                ? {
                    label: t.addItem,
                    icon: <IconPlus size={26} />,
                    onClick: () => navigate('/owner/menu', { state: { addItem: Date.now() } }),
                  }
                : undefined
            }
          />
          <main className="mx-auto w-full max-w-5xl flex-1 px-3 pb-24 pt-3 md:px-4 md:pb-10 md:pt-5">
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
