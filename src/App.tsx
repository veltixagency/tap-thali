import { createBrowserRouter, RouterProvider, useParams } from 'react-router-dom';
import { t } from './lib/strings';

// Step 1 only sets up routes. Real screens are built in steps 2 and 3.
function Placeholder({ text }: { text: string }) {
  return (
    <main className="min-h-dvh bg-[#FFF8F0] p-6 text-[#1F1A17]">
      <h1 className="text-2xl font-bold">{t.appName}</h1>
      <p className="mt-2 text-base">{text}</p>
    </main>
  );
}

function CustomerTable() {
  const { qrToken } = useParams();
  // The token is never trusted; it is only passed to customer_get_table (step 3).
  return <Placeholder text={qrToken ? t.customerComingSoon : t.notFoundBody} />;
}

const router = createBrowserRouter([
  { path: '/t/:qrToken', element: <CustomerTable /> },
  { path: '/owner/*', element: <Placeholder text={t.ownerComingSoon} /> },
  { path: '/admin/*', element: <Placeholder text={t.adminComingSoon} /> },
  { path: '*', element: <Placeholder text={t.notFoundBody} /> },
]);

export default function App() {
  return <RouterProvider router={router} />;
}
