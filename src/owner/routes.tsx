import { useAuth } from '../lib/auth';
import { ChangePasswordPage } from './ChangePasswordPage';
import { RequireLogin } from './OwnerLayout';

export { LoginPage } from './LoginPage';
export { OwnerLayout } from './OwnerLayout';
export { LivePage, LaterPage } from './PlaceholderPage';
export { MenuPage } from './MenuPage';
export { TablesPage } from './TablesPage';
export { PrintQrPage } from './PrintQrPage';
export { SettingsPage } from './SettingsPage';

export function PasswordRoute() {
  const { staff } = useAuth();
  return (
    <RequireLogin>
      <ChangePasswordPage forced={Boolean(staff?.must_change_password)} />
    </RequireLogin>
  );
}
