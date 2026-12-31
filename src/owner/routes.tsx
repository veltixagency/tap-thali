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
export { RepeatLayout } from './repeat/RepeatLayout';
export { RepeatTodayPage } from './repeat/TodayPage';
export { RepeatGuestsPage } from './repeat/GuestsPage';
export { RepeatOffersPage } from './repeat/OffersPage';
export { RepeatCardsPage, RepeatPrintPage } from './repeat/CardsPage';
export { RepeatReportPage } from './repeat/ReportPage';

export function PasswordRoute() {
  const { staff } = useAuth();
  return (
    <RequireLogin>
      <ChangePasswordPage forced={Boolean(staff?.must_change_password)} />
    </RequireLogin>
  );
}
