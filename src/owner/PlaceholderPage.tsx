import { t } from '../lib/strings';
import { EmptyState, PageHeader } from '../ui';

export function LaterPage({ title }: { title: string }) {
  return (
    <>
      <PageHeader title={title} />
      <EmptyState title={title} body={t.laterStep} />
    </>
  );
}
