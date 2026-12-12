import { useMemo, useState, type ReactNode } from 'react';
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
  EmptyState,
  ErrorState,
  IconClock,
  IconDownload,
  IconWallet,
  Input,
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

/** Faint food-doodle pattern (fork, bowl, receipt) used behind the bill list. Drawn here, no image file. */
const DOODLES =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' fill='none' stroke='%23ffb21e' stroke-width='2' stroke-linecap='round' stroke-linejoin='round' opacity='0.18'%3E%3Cpath d='M22 18v22M16 18v10a6 6 0 0 0 12 0V18M22 40v18'/%3E%3Cpath d='M96 30h36a18 18 0 0 1-36 0zM104 22c0-4 4-4 4-8M114 22c0-4 4-4 4-8'/%3E%3Cpath d='M36 96h28v40l-5-4-4 4-5-4-5 4-4-4-5 4zM42 106h16M42 114h12'/%3E%3Ccircle cx='122' cy='118' r='14'/%3E%3Cpath d='M117 112h10M117 116h10M120 112c6 0 6 8 0 8l7 6'/%3E%3C/svg%3E\")";

/** Hero illustration: a plate with fork and knife, a paid receipt and a rupee coin. */
function HistoryArt() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 240 170"
      className="pointer-events-none absolute -bottom-3 right-2 hidden h-44 w-auto sm:block md:right-6 md:h-52"
    >
      {/* plate */}
      <ellipse cx="88" cy="128" rx="70" ry="20" fill="#1b1b23" opacity="0.08" />
      <circle cx="88" cy="96" r="52" fill="#fff" />
      <circle cx="88" cy="96" r="38" fill="#fff4dc" stroke="#ffd36e" strokeWidth="3" />
      <path d="M62 98c0-14 12-22 26-22s26 8 26 22c0 8-12 12-26 12s-26-4-26-12z" fill="#ffb21e" />
      <path
        d="M70 92c6-6 30-6 36 0"
        stroke="#f0a514"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      <path d="M80 84l6 6M96 82l-4 7" stroke="#4caf50" strokeWidth="4" strokeLinecap="round" />
      <path
        d="M100 96c4-2 8 0 9 3"
        stroke="#f25c54"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
      {/* fork + knife */}
      <path
        d="M22 60v28M16 60v12a6 6 0 0 0 12 0V60M22 88v40"
        stroke="#1b1b23"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
      <path
        d="M152 60c10 6 10 30 0 36v32"
        stroke="#1b1b23"
        strokeWidth="4"
        strokeLinecap="round"
        fill="none"
      />
      {/* steam */}
      <path
        d="M80 34c-5-6 5-10 0-18M96 34c-5-6 5-10 0-18"
        stroke="#fff"
        strokeWidth="3.5"
        strokeLinecap="round"
        fill="none"
        opacity="0.9"
      />
      {/* receipt */}
      <g transform="rotate(8 196 80)">
        <path
          d="M168 22h56v108l-7-6-7 6-7-6-7 6-7-6-7 6-7-6-7 6z"
          fill="#fff"
          stroke="#1b1b23"
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
        <rect x="178" y="34" width="36" height="6" rx="3" fill="#1b1b23" />
        <rect x="178" y="50" width="26" height="4" rx="2" fill="#c9c9d2" />
        <rect x="178" y="60" width="32" height="4" rx="2" fill="#c9c9d2" />
        <rect x="178" y="70" width="22" height="4" rx="2" fill="#c9c9d2" />
        <path d="M178 84h36" stroke="#1b1b23" strokeWidth="2" strokeDasharray="3 3" />
        <rect x="178" y="92" width="36" height="14" rx="7" fill="#1e7a44" />
        <path
          d="M188 99l3 3 6-6"
          stroke="#fff"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      </g>
      {/* rupee coin */}
      <circle cx="160" cy="140" r="18" fill="#ffd36e" stroke="#1b1b23" strokeWidth="2.5" />
      <text x="160" y="147" textAnchor="middle" fontSize="20" fontWeight="800" fill="#1b1b23">
        ₹
      </text>
    </svg>
  );
}

const METHOD_STYLE: Record<string, string> = {
  upi: 'bg-[#e8f0ff] text-[#1d4fb8]',
  cash: 'bg-[#e6f5ec] text-[#1e7a44]',
  card: 'bg-[#f3e9ff] text-[#6b2fb3]',
};

function MethodPill({ method }: { method: string }) {
  return (
    <span
      className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold tracking-wide ${
        METHOD_STYLE[method] ?? 'bg-surface-2 text-muted'
      }`}
    >
      {method.toUpperCase()}
    </span>
  );
}

function HeroStat({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-2xl bg-white/85 px-2.5 py-2 shadow-sm md:px-3 md:py-2.5 backdrop-blur">
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#1b1b23] md:h-9 md:w-9 text-[#ffb21e]">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block truncate text-[11px] font-bold uppercase tracking-wide text-[#5b5b66]">
          {label}
        </span>
        <span className="block truncate text-base font-extrabold tabular-nums text-[#1b1b23]">
          {value}
        </span>
      </span>
    </div>
  );
}

function dayLabel(ymd: string, today: string): string {
  if (ymd === today) return t.dayToday;
  if (ymd === addDays(today, -1)) return t.dayYesterday;
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${ymd}T12:00:00Z`));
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
  const rows = useMemo(() => data ?? [], [data]);
  const paid = rows.filter((r) => r.status === 'paid');
  const paidTotal = paid.reduce((s, r) => s + r.grand_total, 0);
  const unpaid = rows.length - paid.length;
  const avg = paid.length ? Math.round(paidTotal / paid.length) : 0;

  const groups = useMemo(() => {
    const map = new Map<string, HistoryRow[]>();
    for (const r of rows) {
      const day = istDate(new Date(r.closed_at));
      const list = map.get(day);
      if (list) list.push(r);
      else map.set(day, [r]);
    }
    return [...map.entries()];
  }, [rows]);

  const ranges: [string, number][] = [
    [t.rangeToday, 0],
    [t.range7, 6],
    [t.range30, 29],
  ];

  return (
    <>
      {/* ---------- hero with illustration ---------- */}
      <section className="owner-hero relative mb-3 overflow-hidden rounded-[1.75rem] px-5 py-5 shadow-card md:mb-4 md:px-8 md:py-7">
        <span
          aria-hidden
          className="pointer-events-none absolute -left-10 -top-14 h-40 w-40 rounded-full border-[18px] border-white/20"
        />
        <HistoryArt />
        <div className="relative sm:pr-56 md:pr-72">
          <h1 className="text-2xl font-extrabold text-[#1b1b23] md:text-[2rem]">
            {t.historyTitle}
          </h1>
          <p className="mt-1 max-w-md text-sm font-medium text-[#1b1b23]/80 md:text-[15px]">
            {t.historyHero}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2 lg:grid-cols-4">
            <HeroStat
              icon={<IconClock size={18} />}
              label={t.billsCount}
              value={String(rows.length)}
            />
            <HeroStat
              icon={<IconWallet size={18} />}
              label={t.statPaidTotal}
              value={formatRupees(paidTotal)}
            />
            <HeroStat
              icon={<span className="font-extrabold">₹</span>}
              label={t.statAvgBill}
              value={formatRupees(avg)}
            />
            <HeroStat
              icon={<span className="font-extrabold">!</span>}
              label={t.statUnpaid}
              value={String(unpaid)}
            />
          </div>
        </div>
      </section>

      {/* ---------- filters ---------- */}
      <section
        aria-label={t.filtersTitle}
        className="mb-3 rounded-3xl border border-line/70 bg-surface p-3 shadow-card md:mb-4 md:p-4"
      >
        <div
          role="group"
          aria-label={t.rangeLabel}
          className="mb-3 flex flex-wrap items-center gap-2"
        >
          {ranges.map(([label, back]) => {
            const active = to === today && from === addDays(today, -back);
            return (
              <button
                key={label}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setTo(today);
                  setFrom(addDays(today, -back));
                }}
                className={`min-h-10 rounded-full px-4 text-sm font-extrabold transition ${
                  active
                    ? 'bg-primary text-[#1b1b23] shadow-[0_6px_16px_-6px_rgb(255_178_30/0.8)]'
                    : 'bg-surface-2 text-muted hover:text-ink'
                }`}
              >
                {label}
              </button>
            );
          })}
          <span className="ml-auto hidden text-xs font-semibold text-muted sm:block">
            {t.historySubtitle}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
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
            <button
              type="button"
              disabled={rows.length === 0}
              onClick={() =>
                download(`${restaurant.slug}-bills-${from}-to-${to}.csv`, historyCsv(rows))
              }
              className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-ink px-4 font-extrabold text-surface shadow-card transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <IconDownload size={18} />
              {t.exportCsv}
            </button>
          </div>
        </div>
      </section>

      {/* ---------- bills, grouped by day ---------- */}
      <section
        className="relative rounded-3xl border border-line/70 bg-surface p-3 shadow-card md:p-5"
        style={{ backgroundImage: DOODLES, backgroundSize: '160px 160px' }}
      >
        {error ? (
          <ErrorState message={friendlyError(error)} onRetry={() => void reload()} />
        ) : loading && !data ? (
          <SkeletonList rows={5} />
        ) : rows.length === 0 ? (
          <EmptyState title={t.noBills} />
        ) : (
          <>
            <p
              className="mb-3 inline-flex rounded-full bg-primary-soft px-3 py-1 text-sm font-extrabold text-accent-text"
              data-testid="history-summary"
            >
              {rows.length} {t.billsCount} · {t.totalLabel} {formatRupees(paidTotal)}
            </p>
            <div className="space-y-4">
              {groups.map(([day, list]) => {
                const dayTotal = list
                  .filter((r) => r.status === 'paid')
                  .reduce((s, r) => s + r.grand_total, 0);
                return (
                  <div key={day}>
                    <h2 className="mb-2 flex items-center gap-2 text-sm font-extrabold">
                      <span>{dayLabel(day, today)}</span>
                      <span aria-hidden className="h-px flex-1 bg-line" />
                      <span className="tabular-nums text-muted">{formatRupees(dayTotal)}</span>
                    </h2>
                    <ul className="grid gap-2 lg:grid-cols-2">
                      {list.map((r) => {
                        const unpaidRow = r.status === 'unpaid_closed';
                        const parcelRow = r.kind === 'parcel';
                        return (
                          <li key={r.id}>
                            <button
                              type="button"
                              onClick={() => !parcelRow && setOpen(r.id)}
                              aria-disabled={parcelRow || undefined}
                              className={`group flex min-h-16 w-full items-center gap-3 rounded-2xl border bg-surface px-3 py-2.5 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-card ${
                                unpaidRow ? 'border-coral/40' : 'border-line/70'
                              }`}
                            >
                              <span
                                className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl text-lg font-extrabold ${
                                  parcelRow
                                    ? 'bg-[#6d4aff] text-[15px] text-white'
                                    : unpaidRow
                                      ? 'bg-coral-soft text-[#a3251d]'
                                      : 'bg-primary-soft text-accent-text'
                                }`}
                              >
                                {parcelRow ? `P-${r.bill_no}` : r.table_number}
                              </span>
                              <span className="min-w-0 flex-1">
                                <span className="block text-[15px] font-extrabold">
                                  {parcelRow ? `🛍 ${t.legendParcel}` : `#${r.bill_no}`} ·{' '}
                                  {istTime(r.closed_at)}
                                  {parcelRow && r.close_note ? ` · ${r.close_note}` : ''}
                                </span>
                                <span className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-muted">
                                  <span>
                                    {r.item_count} {t.itemsShort}
                                  </span>
                                  {r.methods?.split('+').map((m) => (
                                    <MethodPill key={m} method={m} />
                                  ))}
                                  {r.discount_total > 0 && (
                                    <span className="font-semibold text-success">
                                      −{formatRupees(r.discount_total)}
                                    </span>
                                  )}
                                </span>
                              </span>
                              <span className="flex shrink-0 flex-col items-end gap-1">
                                <span className="text-base font-extrabold tabular-nums">
                                  {formatRupees(r.grand_total)}
                                </span>
                                {unpaidRow && (
                                  <span className="rounded-full bg-coral-soft px-2 py-0.5 text-[11px] font-extrabold text-[#a3251d]">
                                    {t.closedUnpaid}
                                  </span>
                                )}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>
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
