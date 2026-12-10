import { Link } from 'react-router-dom';
import { t } from '../lib/strings';
import { Card, EmptyState, PageHeader } from '../ui';
import { useOwner } from './OwnerLayout';

export function LivePage() {
  const { restaurant } = useOwner();
  return (
    <>
      <PageHeader title={t.liveTitle} subtitle={restaurant.name} />
      <EmptyState title={t.liveTitle} body={t.liveComingSoon} />
      <Card className="mt-4 md:hidden">
        <div className="flex flex-wrap gap-2">
          <Link
            className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 font-semibold"
            to="/owner/history"
          >
            {t.navHistory}
          </Link>
          <Link
            className="inline-flex min-h-11 items-center rounded-xl border border-line px-4 font-semibold"
            to="/owner/analytics"
          >
            {t.navAnalytics}
          </Link>
        </div>
      </Card>
    </>
  );
}

export function LaterPage({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState title={title} body={t.laterStep} />
    </>
  );
}
