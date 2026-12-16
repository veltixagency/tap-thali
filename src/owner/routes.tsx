import { useAuth } from '../lib/auth';
import { ChangePasswordPage } from './ChangePasswordPage';
import { RequireLogin } from './OwnerLayout';

export { LoginPage } from './LoginPage';
export { OwnerLayout } from './OwnerLayout';
export { LivePage } from './LivePage';
export { HistoryPage } from './HistoryPage';
export { AnalyticsPage } from './AnalyticsPage';
export { MenuPage } from './MenuPage';
export { TablesPage } from './TablesPage';
export { PrintQrPage } from './PrintQrPage';
export { SettingsPage } from './SettingsPage';
export { CouponsPage } from './CouponsPage';

export function PasswordRoute() {
  const { staff } = useAuth();
  return (
    <RequireLogin>
      <ChangePasswordPage forced={Boolean(staff?.must_change_password)} />
    </RequireLogin>
  );
}
