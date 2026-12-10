import { lazy, Suspense } from 'react';
import { createBrowserRouter, Navigate, RouterProvider, useParams } from 'react-router-dom';
import type { ComponentType, ReactNode } from 'react';
import { AuthProvider } from './lib/auth';
import { t } from './lib/strings';
import { EmptyState, Spinner, ToastProvider } from './ui';

/**
 * Owner and admin screens load only when needed, so the customer menu
 * (the page opened by every QR scan) stays small and fast on cheap phones.
 */
function lazyNamed<M extends Record<string, unknown>, K extends keyof M>(
  load: () => Promise<M>,
  name: K,
) {
  return lazy(async () => ({
    default: (await load())[name] as ComponentType<Record<string, unknown>>,
  }));
}
const owner = () => import('./owner/routes');
const AdminPage = lazyNamed(() => import('./admin/AdminPage'), 'AdminPage');
const LoginPage = lazyNamed(owner, 'LoginPage');
const PasswordRoute = lazyNamed(owner, 'PasswordRoute');
const OwnerLayout = lazyNamed(owner, 'OwnerLayout');
const LivePage = lazyNamed(owner, 'LivePage');
const MenuPage = lazyNamed(owner, 'MenuPage');
const TablesPage = lazyNamed(owner, 'TablesPage');
const PrintQrPage = lazyNamed(owner, 'PrintQrPage');
const SettingsPage = lazyNamed(owner, 'SettingsPage');
const LaterPage = lazyNamed(owner, 'LaterPage');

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

function CustomerTable() {
  const { qrToken } = useParams();
  // Step 3 builds the customer menu. The token is never trusted; it is only passed to customer_get_table.
  return (
    <main className="mx-auto max-w-md p-6">
      <EmptyState title={t.appName} body={qrToken ? t.customerComingSoon : t.notFoundBody} />
    </main>
  );
}

function NotFound() {
  return (
    <main className="mx-auto max-w-md p-6">
      <EmptyState title={t.notFoundTitle} body={t.notFoundBody} />
    </main>
  );
}

const router = createBrowserRouter([
  { path: '/', element: <Navigate to="/login" replace /> },
  { path: '/t/:qrToken', element: <CustomerTable /> },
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
            <LaterPage title={t.historyTitle} />
          </Load>
        ),
      },
      {
        path: 'analytics',
        element: (
          <Load>
            <LaterPage title={t.analyticsTitle} />
          </Load>
        ),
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
]);

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <RouterProvider router={router} />
      </AuthProvider>
    </ToastProvider>
  );
}
