import { useState } from 'react';
import { fetchReport, lastMonths, reportText } from '../../lib/repeat';
import { r } from '../../lib/strings-repeat';
import { useAsync } from '../../lib/useAsync';
import { ErrorState, PageHeader, SkeletonList } from '../../ui';
import { useOwner } from '../OwnerLayout';
import { Panel, PolicyPoints, useRepeat } from './RepeatLayout';
import { MessageTable, MonthPick, ReportTotals } from './reportParts';

export function RepeatReportPage() {
  const { restaurant } = useOwner();
  const { setup } = useRepeat();
  const months = lastMonths(12);
  const [month, setMonth] = useState(months[0].id);
  const { data, error, reload } = useAsync(() => fetchReport(month), [month]);
  return (
    <>
      <PageHeader
        title={r.tabReport}
        actions={
          <>
            <MonthPick months={months} value={month} onChange={setMonth} />
            {data && (
              <a
                href={`https://wa.me/?text=${encodeURIComponent(reportText(restaurant.name, data))}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-12 items-center rounded-xl bg-lv-deep px-5 font-bold text-white"
              >
                {r.shareReport}
              </a>
            )}
          </>
        }
      />
      {error ? (
        <ErrorState onRetry={() => void reload()} />
      ) : !data ? (
        <SkeletonList rows={3} />
      ) : (
        <div className="flex flex-col gap-4">
          <ReportTotals m={data} />
          <Panel title={r.afterMessage} help={r.afterMessageHelp}>
            <MessageTable m={data} />
          </Panel>
          <p className="px-1 text-[15px] text-lv-muted">
            {r.sameNumbers} {r.salesHelp}
          </p>
          <details className="rounded-3xl bg-surface p-4 shadow-card md:p-5">
            <summary className="min-h-8 cursor-pointer text-lg font-extrabold text-lv-ink">
              {r.policyRead}
            </summary>
            <div className="mt-4 max-w-2xl">
              <PolicyPoints setup={setup} />
            </div>
          </details>
        </div>
      )}
    </>
  );
}
