import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Navigate, Outlet } from 'react-router-dom';
import { fetchRestaurant } from '../lib/api';
import { useAuth } from '../lib/auth';
import { t } from '../lib/strings';
import type { Restaurant, StaffRow } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { ErrorState, OfflineBanner, Spinner, TabBar, type TabItem } from '../ui';

interface OwnerCtx {
  restaurant: Restaurant;
  setRestaurant: (r: Restaurant) => void;
  staff: StaffRow;
  isOwner: boolean;
  dark: boolean;
  setDark: (v: boolean) => void;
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
  { to: '/owner', label: t.navLive, icon: '◉', end: true },
  { to: '/owner/menu', label: t.navMenu, icon: '☰' },
  { to: '/owner/tables', label: t.navTables, icon: '▦' },
  { to: '/owner/history', label: t.navHistory, icon: '⟲' },
  { to: '/owner/analytics', label: t.navAnalytics, icon: '▥' },
  { to: '/owner/settings', label: t.navSettings, icon: '⚙' },
];

function FullScreen({ children }: { children: ReactNode }) {
  return <main className="grid min-h-dvh place-items-center p-6">{children}</main>;
}

/** Guards every /owner page: must be signed in, linked to a restaurant, and past the forced password change. */
export function OwnerLayout() {
  const { status, staff, isAdmin, signOut } = useAuth();
  const [dark, setDarkState] = useState(readDark);
  const restaurantId = staff?.restaurant_id ?? null;
  const {
    data: restaurant,
    setData,
    error,
    reload,
  } = useAsync(
    () => (restaurantId ? fetchRestaurant(restaurantId) : Promise.resolve(null)),
    [restaurantId],
  );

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

  if (status === 'loading')
    return (
      <FullScreen>
        <Spinner />
      </FullScreen>
    );
  if (status === 'signedOut') return <Navigate to="/login" replace />;
  if (!staff) return isAdmin ? <Navigate to="/admin" replace /> : <Navigate to="/login" replace />;
  if (staff.must_change_password) return <Navigate to="/password" replace />;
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

  return (
    <Ctx.Provider value={{ restaurant, setRestaurant: setData, staff, isOwner, dark, setDark }}>
      <OfflineBanner />
      <div className="flex min-h-dvh flex-col">
        <header className="no-print sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-line bg-surface/95 px-4 py-2 backdrop-blur">
          <div className="flex min-w-0 items-center gap-3">
            {restaurant.logo_url ? (
              <img src={restaurant.logo_url} alt="" className="h-9 w-9 rounded-lg object-cover" />
            ) : (
              <span
                aria-hidden
                className="grid h-9 w-9 place-items-center rounded-lg bg-primary font-bold text-on-primary"
              >
                {restaurant.name.slice(0, 1)}
              </span>
            )}
            <div className="min-w-0">
              <p className="truncate text-base font-bold">{restaurant.name}</p>
              <p className="text-xs text-muted">
                {isOwner ? t.owner : (staff.display_name ?? t.staffRole)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void signOut()}
            className="min-h-11 rounded-xl px-3 text-sm font-semibold text-muted hover:bg-surface-2"
          >
            {t.signOut}
          </button>
        </header>
        <div className="flex flex-1">
          <TabBar items={NAV} label={t.ownerNav} />
          <main className="mx-auto w-full max-w-5xl flex-1 px-4 pb-28 pt-5 md:pb-10">
            <Outlet />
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
