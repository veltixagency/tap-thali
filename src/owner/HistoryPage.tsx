import { useState } from 'react';
import {
  addDays,
  fetchHistory,
  historyCsv,
  istDate,
  istTime,
  type HistoryRow,
} from '../lib/billing';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { useAsync } from '../lib/useAsync';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  IconDownload,
  Input,
  PageHeader,
  Select,
  SkeletonList,
} from '../ui';
import { BillSheet } from './BillSheet';
import { useOwner } from './OwnerLayout';

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Closed bills by date (India time) and table, any bill opens in full, CSV export. */
export function HistoryPage() {
  const { restaurant } = useOwner();
  const today = istDate();
  const [from, setFrom] = useState(addDays(today, -6));
  const [to, setTo] = useState(today);
  const [table, setTable] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const valid = Boolean(from && to && from <= to);
  const { data, error, loading, reload } = useAsync<HistoryRow[]>(
    () => (valid ? fetchHistory(from, to, table ? Number(table) : null) : Promise.resolve([])),
    [from, to, table, valid],
  );
  const rows = data ?? [];
  const paidTotal = rows.filter((r) => r.status === 'paid').reduce((s, r) => s + r.grand_total, 0);

  return (
    <>
      <PageHeader title={t.historyTitle} subtitle={t.historySubtitle} />
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Input
          label={t.from}
          type="date"
          value={from}
          max={to}
          onChange={(e) => setFrom(e.target.value)}
        />
        <Input
          label={t.to}
          type="date"
          value={to}
          min={from}
          max={today}
          onChange={(e) => setTo(e.target.value)}
        />
        <Select label={t.table} value={table} onChange={(e) => setTable(e.target.value)}>
          <option value="">{t.allTables}</option>
          {Array.from({ length: 60 }, (_, i) => i + 1).map((n) => (
            <option key={n} value={n}>
              {t.table} {n}
            </option>
          ))}
        </Select>
        <div className="flex items-end">
          <Button
            block
            variant="secondary"
            icon={<IconDownload size={18} />}
            disabled={rows.length === 0}
            onClick={() =>
              download(`${restaurant.slug}-bills-${from}-to-${to}.csv`, historyCsv(rows))
            }
          >
            {t.exportCsv}
          </Button>
        </div>
      </div>

      {error ? (
        <ErrorState message={friendlyError(error)} onRetry={() => void reload()} />
      ) : loading && !data ? (
        <SkeletonList rows={5} />
      ) : rows.length === 0 ? (
        <EmptyState title={t.noBills} />
      ) : (
        <>
          <p className="mb-2 text-[15px] font-bold" data-testid="history-summary">
            {rows.length} {t.billsCount} · {t.totalLabel} {formatRupees(paidTotal)}
          </p>
          <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface">
            {rows.map((r) => (
              <li key={r.id}>
                <button
                  type="button"
                  onClick={() => setOpen(r.id)}
                  className="flex min-h-14 w-full items-center gap-3 px-3 py-2 text-left hover:bg-surface-2"
                >
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-surface-2 text-base font-extrabold">
                    {r.table_number}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-bold">
                      #{r.bill_no} · {istTime(r.closed_at)}
                    </span>
                    <span className="block truncate text-sm text-muted">
                      {r.item_count} items{r.methods ? ` · ${r.methods.toUpperCase()}` : ''}
                      {r.discount_total > 0 ? ` · −${formatRupees(r.discount_total)}` : ''}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-col items-end gap-0.5">
                    <span className="text-[15px] font-extrabold tabular-nums">
                      {formatRupees(r.grand_total)}
                    </span>
                    {r.status === 'unpaid_closed' && <Badge tone="danger">{t.closedUnpaid}</Badge>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {open && (
        <BillSheet
          sessionId={open}
          onClose={() => {
            setOpen(null);
            void reload();
          }}
        />
      )}
    </>
  );
}
