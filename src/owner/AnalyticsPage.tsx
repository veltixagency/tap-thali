import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { addDays, fetchAnalytics, istDate, type Analytics } from '../lib/billing';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { useAsync } from '../lib/useAsync';
import { ErrorState, PageHeader, SkeletonList } from '../ui';

type Period = 'today' | '7' | '30' | 'month';

function range(p: Period): [string, string] {
  const today = istDate();
  if (p === 'today') return [today, today];
  if (p === '7') return [addDays(today, -6), today];
  if (p === '30') return [addDays(today, -29), today];
  return [`${today.slice(0, 8)}01`, today];
}

const inr = (n: number) => formatRupees(Math.round(n));

function Tile({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: 'danger' | 'success';
}) {
  return (
    <div className="rounded-2xl bg-surface p-3 shadow-card">
      <p className="text-xs font-bold uppercase tracking-wide text-muted">{label}</p>
      <p
        className={`text-xl font-extrabold tabular-nums ${tone === 'danger' ? 'text-danger' : tone === 'success' ? 'text-success' : 'text-ink'}`}
      >
        {value}
      </p>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-2xl bg-surface p-3 shadow-card" aria-label={title}>
      <h2 className="mb-2 text-base font-extrabold">{title}</h2>
      {children}
    </section>
  );
}

/** Horizontal bars: label · bar · value. One colour (magnitude), value printed as text. */
function BarList({ rows }: { rows: { label: string; value: number; text: string }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="flex flex-col gap-1.5">
      {rows.map((r) => (
        <li
          key={r.label}
          className="grid grid-cols-[minmax(0,7rem)_1fr_auto] items-center gap-2 text-sm"
          title={`${r.label}: ${r.text}`}
        >
          <span className="truncate">{r.label}</span>
          <span
            className="h-3 rounded-r-[4px] bg-primary-ink"
            style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }}
          />
          <span className="font-bold tabular-nums">{r.text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Vertical bars (hours or days). Labels under a few bars only, values in the tooltip and the table. */
function Columns({
  cols,
  label,
}: {
  cols: { key: string; short: string; value: number; text: string }[];
  label: string;
}) {
  const max = Math.max(1, ...cols.map((c) => c.value));
  const every = cols.length > 12 ? Math.ceil(cols.length / 6) : 1;
  return (
    <div>
      <div className="flex h-28 items-end gap-[2px]" role="img" aria-label={label}>
        {cols.map((c) => (
          <div key={c.key} className="flex h-full flex-1 items-end" title={`${c.short}: ${c.text}`}>
            <div
              className="w-full rounded-t-[4px] bg-primary-ink"
              style={{ height: `${c.value > 0 ? Math.max(4, (c.value / max) * 100) : 0}%` }}
            />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-[2px] border-t border-line pt-1">
        {cols.map((c, i) => (
          <span key={c.key} className="flex-1 text-center text-[10px] text-muted">
            {i % every === 0 ? c.short : ''}
          </span>
        ))}
      </div>
      <details className="mt-1 text-sm">
        <summary className="cursor-pointer text-muted">{t.showTable}</summary>
        <table className="mt-1 w-full text-left">
          <tbody>
            {cols
              .filter((c) => c.value > 0)
              .map((c) => (
                <tr key={c.key}>
                  <td>{c.short}</td>
                  <td className="text-right tabular-nums">{c.text}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function hourLabel(h: number) {
  return `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'a' : 'p'}`;
}

/** Owner analytics. Every number is computed by the database (owner_analytics) in India time. */
export function AnalyticsPage() {
  const [period, setPeriod] = useState<Period>('today');
  const [from, to] = range(period);
  const { data, error, loading, reload } = useAsync<Analytics>(
    () => fetchAnalytics(from, to),
    [from, to],
  );

  const periods: [Period, string][] = [
    ['today', t.periodToday],
    ['7', t.period7],
    ['30', t.period30],
    ['month', t.periodMonth],
  ];

  return (
    <>
      <PageHeader title={t.analyticsTitle} subtitle={t.analyticsSubtitle} />
      <div
        role="group"
        aria-label={t.analyticsTitle}
        className="mb-3 grid grid-cols-4 gap-1 rounded-xl bg-surface-2 p-1"
      >
        {periods.map(([p, label]) => (
          <button
            key={p}
            type="button"
            aria-pressed={period === p}
            onClick={() => setPeriod(p)}
            className={`min-h-10 rounded-lg text-sm font-bold ${period === p ? 'bg-navy text-on-navy' : 'text-ink'}`}
          >
            {label}
          </button>
        ))}
      </div>

      {error ? (
        <ErrorState message={friendlyError(error)} onRetry={() => void reload()} />
      ) : loading || !data ? (
        <SkeletonList rows={4} />
      ) : (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4" data-testid="kpis">
            <Tile label={t.kpiSales} value={inr(data.sales)} />
            <Tile label={t.kpiBills} value={String(data.bills)} />
            <Tile label={t.kpiProfit} value={inr(data.profit)} tone="success" />
            <Tile label={t.kpiAvg} value={inr(data.avg_bill)} />
            <Tile label={t.kpiDiscounts} value={inr(data.discounts)} />
            <Tile label={t.kpiTax} value={inr(data.tax)} />
            <Tile
              label={t.kpiRejected}
              value={String(data.rejected_orders)}
              tone={data.rejected_orders ? 'danger' : undefined}
            />
            <Tile
              label={t.kpiUnpaid}
              value={`${data.unpaid_closes}${data.unpaid_amount ? ` · ${inr(data.unpaid_amount)}` : ''}`}
              tone={data.unpaid_closes ? 'danger' : undefined}
            />
          </div>

          {data.items_missing_cost > 0 && (
            <p className="rounded-2xl bg-warning-soft p-3 text-sm font-bold text-warning">
              {data.items_missing_cost} {t.costHint}{' '}
              <Link to="/owner/menu" className="underline">
                {t.navMenu}
              </Link>
            </p>
          )}

          {data.bills === 0 ? (
            <p className="rounded-2xl bg-surface-2 p-4 text-center text-[15px] text-muted">
              {t.noData}
            </p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2">
              <Section title={t.hourlyTitle}>
                <Columns
                  label={t.hourlyTitle}
                  cols={Array.from({ length: 24 }, (_, h) => {
                    const n = data.hourly.find((x) => x.hour === h)?.orders ?? 0;
                    return { key: String(h), short: hourLabel(h), value: n, text: String(n) };
                  }).slice(
                    Math.max(0, Math.min(...data.hourly.map((x) => x.hour)) - 1),
                    Math.min(24, Math.max(...data.hourly.map((x) => x.hour)) + 2),
                  )}
                />
              </Section>
              <Section title={t.topItemsTitle}>
                <BarList
                  rows={data.top_items.map((i) => ({
                    label: i.name,
                    value: i.qty,
                    text: `${i.qty}`,
                  }))}
                />
              </Section>
              <Section title={t.byTableTitle}>
                <BarList
                  rows={data.by_table.map((r) => ({
                    label: `${t.table} ${r.table_number}`,
                    value: r.sales,
                    text: inr(r.sales),
                  }))}
                />
              </Section>
              {period !== 'today' && (
                <Section title={t.dailyTitle}>
                  <Columns
                    label={t.dailyTitle}
                    cols={(() => {
                      const out = [];
                      for (let d = from; d <= to; d = addDays(d, 1)) {
                        const v = data.daily.find((x) => x.day === d)?.sales ?? 0;
                        out.push({ key: d, short: d.slice(8), value: v, text: inr(v) });
                      }
                      return out;
                    })()}
                  />
                </Section>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}
