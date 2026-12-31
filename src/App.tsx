import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom';
import type { ComponentType, ReactNode } from 'react';
import { AuthProvider } from './lib/auth';
import { t } from './lib/strings';
import { EmptyState, Spinner, ToastProvider } from './ui';

/**
 * Owner and admin screens load only when needed, so the customer menu
 * (the page opened by every QR scan) stays small and fast on cheap phones.
 */
/**
 * After a new version is deployed, an old open page may ask for a file that no
 * longer exists ("Failed to fetch dynamically imported module"). Then we reload
 * once to get the new version. The 30-second guard stops a reload loop.
 */
const RELOAD_KEY = 'to.chunkReloadAt';
function reloadOnceForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    /* storage blocked: still try one reload */
  }
  window.location.reload();
  return true;
}

async function loadFresh<M>(load: () => Promise<M>): Promise<M> {
  try {
    return await load();
  } catch (err) {
    if (reloadOnceForNewVersion()) return new Promise<M>(() => {}); // page is reloading
    throw err;
  }
}

function lazyNamed<M extends Record<string, unknown>, K extends keyof M>(
  load: () => Promise<M>,
  name: K,
) {
  return lazy(async () => ({
    default: (await loadFresh(load))[name] as ComponentType<Record<string, unknown>>,
  }));
}

/** Shown instead of the raw "Unexpected Application Error" screen. */
function AppError() {
  return (
    <main className="grid min-h-dvh place-items-center bg-[#F7F6F2] p-6 text-[#11121D]">
      <div className="flex max-w-sm flex-col items-center gap-3 text-center">
        <span
          aria-hidden="true"
          className="grid size-16 place-items-center rounded-full bg-[#FFB703] text-3xl"
        >
          ✨
        </span>
        <h1 className="m-0 text-2xl font-extrabold">{t.appUpdatedTitle}</h1>
        <p className="m-0 text-[15px] text-[#5B6072]">{t.appUpdatedBody}</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-2 h-12 rounded-full bg-[#11121D] px-8 text-[15px] font-extrabold text-white"
        >
          {t.reloadPage}
        </button>
      </div>
    </main>
  );
}
const owner = () => import('./owner/routes');
const CustomerPage = lazyNamed(() => import('./customer/CustomerPage'), 'CustomerPage');
const AdminPage = lazyNamed(() => import('./admin/AdminPage'), 'AdminPage');
const ParcelPage = lazyNamed(() => import('./customer/ParcelPage'), 'ParcelPage');
const RepeatPage = lazyNamed(() => import('./customer/RepeatPage'), 'RepeatPage');
const PrivacyPage = lazyNamed(() => import('./customer/PrivacyPage'), 'PrivacyPage');
const LoginPage = lazyNamed(owner, 'LoginPage');
const PasswordRoute = lazyNamed(owner, 'PasswordRoute');
const OwnerLayout = lazyNamed(owner, 'OwnerLayout');
const LivePage = lazyNamed(owner, 'LivePage');
const MenuPage = lazyNamed(owner, 'MenuPage');
const TablesPage = lazyNamed(owner, 'TablesPage');
const PrintQrPage = lazyNamed(owner, 'PrintQrPage');
const SettingsPage = lazyNamed(owner, 'SettingsPage');
const HistoryPage = lazyNamed(owner, 'HistoryPage');
const AnalyticsPage = lazyNamed(owner, 'AnalyticsPage');
const CouponsPage = lazyNamed(owner, 'CouponsPage');
const RepeatLayout = lazyNamed(owner, 'RepeatLayout');
const RepeatTodayPage = lazyNamed(owner, 'RepeatTodayPage');
const RepeatGuestsPage = lazyNamed(owner, 'RepeatGuestsPage');
const RepeatOffersPage = lazyNamed(owner, 'RepeatOffersPage');
const RepeatCardsPage = lazyNamed(owner, 'RepeatCardsPage');
const RepeatPrintPage = lazyNamed(owner, 'RepeatPrintPage');
const RepeatReportPage = lazyNamed(owner, 'RepeatReportPage');

function Load({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <main className="grid min-h-dvh place-items-center">
          <Spinner />
        </main>
      }
    >
      {children}
    </Suspense>
  );
}

// Dev-only component gallery; the import is removed from production builds.
const UiShowcase = import.meta.env.DEV ? lazy(() => import('./dev/UiShowcase')) : null;

function NotFound() {
  return (
    <main className="mx-auto max-w-md p-6">
      <EmptyState title={t.notFoundTitle} body={t.notFoundBody} />
    </main>
  );
}

const routes = [
  { path: '/', element: <Navigate to="/login" replace /> },
  {
    path: '/t/:qrToken',
    element: (
      <Load>
        <CustomerPage />
      </Load>
    ),
  },
  {
    path: '/p/:qrToken',
    element: (
      <Load>
        <ParcelPage />
      </Load>
    ),
  },
  {
    path: '/r/:token',
    element: (
      <Load>
        <RepeatPage />
      </Load>
    ),
  },
  {
    path: '/privacy',
    element: (
      <Load>
        <PrivacyPage />
      </Load>
    ),
  },
  {
    path: '/login',
    element: (
      <Load>
        <LoginPage />
      </Load>
    ),
  },
  {
    path: '/password',
    element: (
      <Load>
        <PasswordRoute />
      </Load>
    ),
  },
  {
    path: '/owner',
    element: (
      <Load>
        <OwnerLayout />
      </Load>
    ),
    children: [
      {
        index: true,
        element: (
          <Load>
            <LivePage />
          </Load>
        ),
      },
      {
        path: 'menu',
        element: (
          <Load>
            <MenuPage />
          </Load>
        ),
      },
      {
        path: 'tables',
        element: (
          <Load>
            <TablesPage />
          </Load>
        ),
      },
      {
        path: 'tables/print',
        element: (
          <Load>
            <PrintQrPage />
          </Load>
        ),
      },
      {
        path: 'history',
        element: (
          <Load>
            <HistoryPage />
          </Load>
        ),
      },
      {
        path: 'analytics',
        element: (
          <Load>
            <AnalyticsPage />
          </Load>
        ),
      },
      {
        path: 'offers',
        element: (
          <Load>
            <CouponsPage />
          </Load>
        ),
      },
      {
        path: 'repeat',
        element: (
          <Load>
            <RepeatLayout />
          </Load>
        ),
        children: [
          {
            index: true,
            element: (
              <Load>
                <RepeatTodayPage />
              </Load>
            ),
          },
          {
            path: 'guests',
            element: (
              <Load>
                <RepeatGuestsPage />
              </Load>
            ),
          },
          {
            path: 'offers',
            element: (
              <Load>
                <RepeatOffersPage />
              </Load>
            ),
          },
          {
            path: 'cards',
            element: (
              <Load>
                <RepeatCardsPage />
              </Load>
            ),
          },
          {
            path: 'cards/print',
            element: (
              <Load>
                <RepeatPrintPage />
              </Load>
            ),
          },
          {
            path: 'report',
            element: (
              <Load>
                <RepeatReportPage />
              </Load>
            ),
          },
        ],
      },
      {
        path: 'settings',
        element: (
          <Load>
            <SettingsPage />
          </Load>
        ),
      },
    ],
  },
  {
    path: '/admin',
    element: (
      <Load>
        <AdminPage />
      </Load>
    ),
  },
  ...(UiShowcase
    ? [
        {
          path: '/dev/ui',
          element: (
            <Suspense fallback={<Spinner />}>
              <UiShowcase />
            </Suspense>
          ),
        },
      ]
    : []),
  { path: '*', element: <NotFound /> },
];

// Every page gets the friendly error screen (and a missing old file reloads once first).
const router = createBrowserRouter(routes.map((r) => ({ ...r, errorElement: <AppError /> })));

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ToastProvider>
  );
}
