import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  addDays,
  fetchAnalytics,
  fetchCancelStats,
  fetchRatings,
  istDate,
  type Analytics,
  type CancelStats,
  type RatingsReport,
} from '../lib/billing';
import { CANCEL_REASONS, reasonLabel } from '../lib/cancel';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { useAsync } from '../lib/useAsync';
import {
  ErrorState,
  IconChart,
  IconClock,
  IconDish,
  IconTable,
  IconWallet,
  SkeletonList,
} from '../ui';
import {
  AnalyticsArt,
  AreaChart,
  ColumnChart,
  CountUp,
  StackBar,
  useEntered,
  type Point,
} from './analyticsCharts';
import {
  ChannelSplit,
  MoneyByMethod,
  QuickLook,
  TableHeat,
  TopDishes,
  type Insight,
  type InsightId,
} from './analyticsCards';
import { featureOn } from '../lib/features';
import { useOwner } from './OwnerLayout';

type Period = 'today' | '7' | '30' | 'month';

function range(p: Period): [string, string] {
  const today = istDate();
  if (p === 'today') return [today, today];
  if (p === '7') return [addDays(today, -6), today];
  if (p === '30') return [addDays(today, -29), today];
  return [`${today.slice(0, 8)}01`, today];
}

/** The same number of days just before [from, to]. */
function previous(from: string, to: string): [string, string] {
  const days =
    Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
  return [addDays(from, -days), addDays(from, -1)];
}

const inr = (n: number) => formatRupees(Math.round(n));
const whole = (n: number) => String(Math.round(n));

function hourLabel(h: number) {
  return `${h % 12 === 0 ? 12 : h % 12}${h < 12 ? 'am' : 'pm'}`;
}

const TONES = {
  amber:
    'bg-linear-to-br from-[#ffc547] to-[#ff9f0a] text-[#1b1b23] shadow-[0_8px_18px_-8px_rgb(255_159_10/0.9)]',
  green:
    'bg-linear-to-br from-[#3fb874] to-[#1e7a44] text-white shadow-[0_8px_18px_-8px_rgb(30_122_68/0.8)]',
  blue: 'bg-linear-to-br from-[#4f95e8] to-[#1c64b5] text-white shadow-[0_8px_18px_-8px_rgb(28_100_181/0.8)]',
  coral:
    'bg-linear-to-br from-[#ff8a7a] to-[#e0453c] text-white shadow-[0_8px_18px_-8px_rgb(242_92_84/0.8)]',
} as const;

/** Fades and lifts its content in, a little after the one before it. */
function Reveal({
  children,
  delay = 0,
  className = '',
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const on = useEntered();
  return (
    <div
      className={`transition-[opacity,translate] duration-500 ease-out ${on ? 'translate-y-0 opacity-100' : 'translate-y-3 opacity-0'} ${className}`}
      style={{ transitionDelay: `${delay}ms` }}
    >
      {children}
    </div>
  );
}

function Delta({ now, before }: { now: number; before: number | undefined }) {
  if (before === undefined || before <= 0) return null;
  const change = (now - before) / before;
  const up = change >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 rounded-full px-2 py-0.5 text-[11px] font-extrabold ${
        up ? 'bg-success-soft text-success' : 'bg-danger-soft text-danger'
      }`}
      title={t.vsPrevious}
    >
      <span aria-hidden>{up ? '▲' : '▼'}</span>
      {Math.abs(Math.round(change * 100))}%<span className="sr-only"> {t.vsPrevious}</span>
    </span>
  );
}

function Kpi({
  icon,
  tone,
  label,
  value,
  format,
  before,
  valueClass = '',
}: {
  icon: ReactNode;
  tone: keyof typeof TONES;
  label: string;
  value: number;
  format: (n: number) => string;
  before?: number;
  valueClass?: string;
}) {
  return (
    <div className="group relative isolate h-full overflow-hidden rounded-3xl border border-line/60 bg-surface p-3.5 shadow-card transition hover:-translate-y-0.5 md:p-4">
      <span
        aria-hidden
        className="pointer-events-none absolute -right-8 -top-8 -z-10 h-24 w-24 rounded-full bg-primary-soft/70 blur-xl transition-transform duration-500 group-hover:scale-125"
      />
      <div className="flex items-center justify-between gap-2">
        <span className={`grid h-10 w-10 place-items-center rounded-2xl ${TONES[tone]}`}>
          {icon}
        </span>
        <Delta now={value} before={before} />
      </div>
      <p className="mt-3 text-xs font-bold uppercase tracking-wide text-muted">{label}</p>
      <p className={`text-2xl font-extrabold tabular-nums md:text-[1.75rem] ${valueClass}`}>
        <CountUp value={value} format={format} />
      </p>
    </div>
  );
}

// MiniTile: small extra numbers under the KPIs
function MiniTile({ label, value, bad }: { label: string; value: string; bad?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-2xl border border-line/60 bg-surface px-3.5 py-3 shadow-sm">
      <span className="truncate text-[11px] font-bold uppercase text-muted md:text-xs md:tracking-wide">
        {label}
      </span>
      <span
        className={`shrink-0 text-base font-extrabold tabular-nums ${bad ? 'text-danger' : ''}`}
      >
        {value}
      </span>
    </div>
  );
}

function Card({
  title,
  meta,
  children,
  className = '',
}: {
  title: string;
  meta?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={`h-full rounded-3xl border border-line/60 bg-surface p-4 shadow-card md:p-5 ${className}`}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-extrabold md:text-lg">{title}</h2>
        {meta}
      </div>
      {children}
    </section>
  );
}

/** Guest cancels by reason: shows what to fix (slow kitchen, confusing menu …). */
function CancelStatsCard({ stats }: { stats: CancelStats }) {
  const max = Math.max(1, ...CANCEL_REASONS.map((r) => stats.by_reason[r] ?? 0));
  return (
    <Card
      title={t.cancelStatsTitle}
      meta={
        <span
          data-testid="cancel-total"
          className="rounded-full bg-[#fde8e8] px-3 py-1 text-sm font-extrabold text-[#a3251d] tabular-nums"
        >
          {stats.total}
        </span>
      }
    >
      {stats.total === 0 ? (
        <p className="text-sm text-muted">{t.cancelStatsNone}</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {CANCEL_REASONS.map((r) => {
            const n = stats.by_reason[r] ?? 0;
            return (
              <div key={r} className="grid grid-cols-[minmax(0,10rem)_1fr_2rem] items-center gap-3">
                <span className="truncate text-sm font-bold">{reasonLabel(r)}</span>
                <span className="h-3 overflow-hidden rounded-full bg-surface-2">
                  <span
                    className="block h-full rounded-full bg-danger"
                    style={{ width: `${(n / max) * 100}%` }}
                  />
                </span>
                <span className="text-right text-sm font-extrabold tabular-nums">{n}</span>
              </div>
            );
          })}
          {(stats.by_reason.too_slow ?? 0) > 0 && (
            <p className="mt-1 text-xs font-semibold text-muted">{t.cancelStatsHint}</p>
          )}
        </div>
      )}
    </Card>
  );
}

function Stars({ value, size = 18 }: { value: number; size?: number }) {
  return (
    <span className="inline-flex" aria-hidden>
      {[1, 2, 3, 4, 5].map((n) => {
        const fill = Math.max(0, Math.min(1, value - (n - 1)));
        return (
          <svg key={n} width={size} height={size} viewBox="0 0 24 24">
            <defs>
              <linearGradient id={`sf-${n}-${Math.round(fill * 100)}`}>
                <stop offset={`${fill * 100}%`} stopColor="#ffb21e" />
                <stop offset={`${fill * 100}%`} stopColor="transparent" />
              </linearGradient>
            </defs>
            <path
              d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"
              fill={`url(#sf-${n}-${Math.round(fill * 100)})`}
              stroke="#e59a00"
              strokeWidth="1.4"
              strokeLinejoin="round"
            />
          </svg>
        );
      })}
    </span>
  );
}

/** Average stars, how they spread (5★ → 1★) and the latest comments. */
function RatingsCard({ r }: { r: RatingsReport }) {
  const on = useEntered(r.count);
  const max = Math.max(1, ...r.spread);
  return (
    <Card title={t.ratingsTitle}>
      {r.count === 0 ? (
        <p className="py-4 text-center text-sm text-muted">{t.ratingsNone}</p>
      ) : (
        <div className="grid gap-5 md:grid-cols-[14rem_1fr_1.2fr]">
          <div className="flex flex-col items-center justify-center rounded-3xl bg-linear-to-br from-primary-soft to-surface p-4 text-center">
            <p className="text-5xl font-extrabold tabular-nums" data-testid="rating-average">
              <CountUp value={r.average} format={(n) => n.toFixed(1)} />
            </p>
            <p className="text-xs font-bold text-muted">{t.ratingsOutOf}</p>
            <span className="mt-1">
              <Stars value={r.average} size={22} />
            </span>
            <p className="mt-1 text-sm font-bold">
              {r.count} {t.ratingsCount}
            </p>
          </div>
          <ul className="flex flex-col justify-center gap-2">
            {[5, 4, 3, 2, 1].map((star) => {
              const n = r.spread[star - 1] ?? 0;
              return (
                <li key={star} className="flex items-center gap-2 text-sm">
                  <span className="w-6 font-extrabold tabular-nums">{star}★</span>
                  <span className="h-2.5 flex-1 overflow-hidden rounded-full bg-surface-2">
                    <span
                      className="block h-full rounded-full bg-linear-to-r from-[#ffc547] to-[#ff9f0a] transition-[width] duration-700 ease-out"
                      style={{ width: on ? `${(n / max) * 100}%` : '0%' }}
                    />
                  </span>
                  <span className="w-6 text-right font-bold tabular-nums text-muted">{n}</span>
                </li>
              );
            })}
          </ul>
          <ul className="flex flex-col gap-2">
            {r.recent.map((x, i) => (
              <li key={`${x.created_at}-${i}`} className="rounded-2xl bg-surface-2/70 p-3">
                <div className="flex items-center justify-between gap-2">
                  <Stars value={x.stars} size={14} />
                  <span className="text-[11px] font-bold text-muted">
                    {t.table} {x.table_number}
                  </span>
                </div>
                {x.comment && <p className="mt-1 text-sm leading-snug">“{x.comment}”</p>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Card>
  );
}

/** Owner analytics. Every number is computed by the database (owner_analytics) in India time. */
export function AnalyticsPage() {
  const { restaurant } = useOwner();
  const [period, setPeriod] = useState<Period>('today');
  const [focus, setFocus] = useState<InsightId | null>(null);
  const [dish, setDish] = useState<string | null>(null);
  const [table, setTable] = useState<number | null>(null);
  const [from, to] = range(period);
  const { data, error, loading, reload } = useAsync<{
    now: Analytics;
    before: Analytics | null;
    ratings: RatingsReport | null;
    cancels: CancelStats | null;
  }>(async () => {
    const [pf, pt] = previous(from, to);
    const [now, before, ratings, cancels] = await Promise.all([
      fetchAnalytics(from, to),
      fetchAnalytics(pf, pt).catch(() => null),
      fetchRatings(from, to).catch(() => null), // optional extra: never blocks the page
      fetchCancelStats(from, to).catch(() => null),
    ]);
    return { now, before, ratings, cancels };
  }, [from, to]);

  const periods: [Period, string][] = [
    ['today', t.periodToday],
    ['7', t.period7],
    ['30', t.period30],
    ['month', t.periodMonth],
  ];
  const index = periods.findIndex(([p]) => p === period);

  const d = data?.now;
  const b = data?.before ?? undefined;

  // ---------- chart data ----------
  const hourly: Point[] = d
    ? (() => {
        const hours = d.hourly.map((x) => x.hour);
        let lo = hours.length ? Math.max(0, Math.min(...hours) - 2) : 10;
        let hi = hours.length ? Math.min(23, Math.max(...hours) + 2) : 22;
        // at least 10 hours on screen, so a quiet day still reads as a day
        while (hi - lo < 9) {
          if (hi < 23) hi++;
          if (hi - lo < 9 && lo > 0) lo--;
        }
        return Array.from({ length: hi - lo + 1 }, (_, i) => {
          const h = lo + i;
          const v = d.hourly.find((x) => x.hour === h)?.orders ?? 0;
          return { key: String(h), short: hourLabel(h), value: v, text: `${v} ${t.ordersWord}` };
        });
      })()
    : [];
  const daily: Point[] = d
    ? (() => {
        const out: Point[] = [];
        for (let day = from; day <= to; day = addDays(day, 1)) {
          const v = d.daily.find((x) => x.day === day)?.sales ?? 0;
          const short = new Intl.DateTimeFormat('en-IN', {
            day: 'numeric',
            month: 'short',
            timeZone: 'UTC',
          }).format(new Date(`${day}T12:00:00Z`));
          out.push({ key: day, short, value: v, text: inr(v) });
        }
        return out;
      })()
    : [];

  const peak = d?.hourly.reduce<{ hour: number; orders: number } | null>(
    (best, x) => (!best || x.orders > best.orders ? x : best),
    null,
  );
  const best = d?.top_items[0];
  const topTable = d?.by_table[0];
  const margin = d && d.sales > 0 ? Math.round((d.profit / d.sales) * 100) : null;
  const discountRate = d && d.subtotal > 0 ? Math.round((d.discounts / d.subtotal) * 100) : null;
  const insights: Insight[] = d
    ? [
        {
          id: 'hour',
          icon: <IconClock size={20} />,
          label: t.insightPeak,
          value: peak ? `${hourLabel(peak.hour)} · ${peak.orders} ${t.ordersWord}` : '—',
          sub: period === 'today' ? t.insightSeeChart : t.insightWhat,
          explain: peak ? `${t.explainPeak1} ${hourLabel(peak.hour)}. ${t.explainPeak2}` : t.noData,
          color: '#ff9f0a',
        },
        {
          id: 'dish',
          icon: <IconDish size={20} />,
          label: t.insightBest,
          value: best ? `${best.name} · ${best.qty}` : '—',
          sub: t.insightSeeDishes,
          explain: best
            ? `${best.name} ${t.explainBest1} ${best.qty} ${t.explainBest2} ${inr(best.sales)}. ${t.explainBest3}`
            : t.noData,
          color: '#e0453c',
        },
        {
          id: 'table',
          icon: <IconTable size={20} />,
          label: t.insightTable,
          value: topTable ? `${t.table} ${topTable.table_number} · ${inr(topTable.sales)}` : '—',
          sub: t.insightSeeTables,
          explain: topTable
            ? `${t.table} ${topTable.table_number} ${t.explainTable1} ${inr(topTable.sales)}, ${t.explainTable2}`
            : t.noData,
          color: '#1c64b5',
        },
        {
          id: 'margin',
          icon: <IconWallet size={20} />,
          label: t.insightMargin,
          value: margin !== null ? `${margin}%` : '—',
          sub: t.insightWhat,
          explain:
            d.items_missing_cost > 0 || margin === null
              ? t.explainMarginNoCost
              : `${t.explainMargin1} ₹${margin} ${t.explainMargin2}`,
          color: '#1e7a44',
        },
        {
          id: 'discount',
          icon: <IconChart size={20} />,
          label: t.insightDiscount,
          value: discountRate !== null ? `${discountRate}%` : '—',
          sub: t.insightWhat,
          explain:
            d.discounts > 0
              ? `${t.explainDiscount1} ${inr(d.discounts)} (${discountRate}%) ${t.explainDiscount2}`
              : t.explainDiscountNone,
          color: '#7c3aed',
        },
      ]
    : [];

  function openInsight(id: InsightId | null) {
    setFocus(id);
    if (id === 'dish' && best) setDish(best.name);
    if (id === 'table' && topTable) setTable(topTable.table_number);
  }
  const activeHour =
    focus === 'hour' && peak ? hourly.findIndex((p) => p.key === String(peak.hour)) : null;
  const tableBills = d ? d.by_table.reduce((a, r) => a + r.bills, 0) : 0;
  const showSplit = !!d && ((d.parcel_sales ?? 0) > 0 || featureOn(restaurant.features, 'parcel'));

  return (
    <>
      {/* ---------- hero with illustration + period switch ---------- */}
      <section className="owner-hero relative mb-4 overflow-hidden rounded-[1.75rem] px-5 py-5 shadow-card md:mb-5 md:px-8 md:py-7">
        <span
          aria-hidden
          className="pointer-events-none absolute -left-10 -top-14 h-40 w-40 rounded-full border-[18px] border-white/20"
        />
        <AnalyticsArt />
        <div className="relative md:pr-64 lg:pr-72">
          <h1 className="text-2xl font-extrabold text-[#1b1b23] md:text-[2rem]">
            {t.analyticsTitle}
          </h1>
          <p className="mt-1 text-sm font-medium text-[#1b1b23]/80 md:text-[15px]">
            {t.analyticsHero} <span className="whitespace-nowrap">{t.analyticsSubtitle}</span>
          </p>
          <div
            role="group"
            aria-label={t.periodLabel}
            className="relative mt-4 grid max-w-lg grid-cols-4 rounded-2xl bg-white/70 p-1 shadow-sm backdrop-blur"
          >
            <span
              aria-hidden
              className="absolute bottom-1 left-1 top-1 rounded-xl bg-[#1b1b23] shadow-md transition-transform duration-300 ease-out"
              style={{
                width: 'calc((100% - 0.5rem) / 4)',
                transform: `translateX(${index * 100}%)`,
              }}
            />
            {periods.map(([p, label]) => (
              <button
                key={p}
                type="button"
                aria-pressed={period === p}
                onClick={() => setPeriod(p)}
                className={`relative min-h-10 whitespace-nowrap rounded-xl text-[13px] font-extrabold md:text-sm transition-colors duration-300 ${
                  period === p ? 'text-white' : 'text-[#1b1b23] hover:text-black'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </section>

      {error ? (
        <ErrorState message={friendlyError(error)} onRetry={() => void reload()} />
      ) : !d ? (
        <SkeletonList rows={4} />
      ) : (
        <div
          className={`relative flex flex-col gap-4 transition-opacity duration-200 ${loading ? 'opacity-60' : ''}`}
          aria-busy={loading}
        >
          {loading && (
            <span className="absolute -top-3 right-0 z-10 rounded-full bg-[#1b1b23] px-3 py-1 text-xs font-bold text-white shadow">
              {t.updating}
            </span>
          )}

          {/* ---------- KPIs ---------- */}
          <div data-testid="kpis" className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-2.5 md:gap-3 lg:grid-cols-4">
              <Reveal delay={0}>
                <Kpi
                  icon={<IconWallet size={20} />}
                  tone="amber"
                  label={t.kpiSales}
                  value={d.sales}
                  format={inr}
                  before={b?.sales}
                />
              </Reveal>
              <Reveal delay={60}>
                <Kpi
                  icon={<IconTable size={20} />}
                  tone="blue"
                  label={t.kpiBills}
                  value={d.bills}
                  format={whole}
                  before={b?.bills}
                />
              </Reveal>
              <Reveal delay={120}>
                <Kpi
                  icon={<IconChart size={20} />}
                  tone="green"
                  label={t.kpiProfit}
                  value={d.profit}
                  format={inr}
                  before={b?.profit}
                  valueClass="text-success"
                />
              </Reveal>
              <Reveal delay={180}>
                <Kpi
                  icon={<IconDish size={20} />}
                  tone="coral"
                  label={t.kpiAvg}
                  value={d.avg_bill}
                  format={inr}
                  before={b?.avg_bill}
                />
              </Reveal>
            </div>
            <Reveal delay={220}>
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
                <MiniTile label={t.kpiDiscounts} value={inr(d.discounts)} />
                <MiniTile label={t.kpiTax} value={inr(d.tax)} />
                <MiniTile
                  label={t.kpiRejected}
                  value={String(d.rejected_orders)}
                  bad={d.rejected_orders > 0}
                />
                <MiniTile
                  label={t.kpiUnpaid}
                  value={`${d.unpaid_closes}${d.unpaid_amount ? ` · ${inr(d.unpaid_amount)}` : ''}`}
                  bad={d.unpaid_closes > 0}
                />
              </div>
            </Reveal>
          </div>

          {/* ---------- where sales came from + day-end money ---------- */}
          {showSplit && (
            <Reveal delay={240}>
              <ChannelSplit
                tableSales={d.table_sales ?? d.sales - (d.parcel_sales ?? 0)}
                tableBills={tableBills}
                parcelSales={d.parcel_sales ?? 0}
                parcelOrders={d.parcel_orders ?? 0}
              />
            </Reveal>
          )}
          {d.by_method && (
            <Reveal delay={250}>
              <MoneyByMethod
                cash={d.by_method.cash}
                upi={d.by_method.upi}
                card={d.by_method.card}
              />
            </Reveal>
          )}

          {d.items_missing_cost > 0 && (
            <p className="rounded-2xl bg-warning-soft p-3 text-sm font-bold text-warning">
              {d.items_missing_cost} {t.costHint}{' '}
              <Link to="/owner/menu" className="underline">
                {t.navMenu}
              </Link>
            </p>
          )}

          {d.bills === 0 ? (
            <Reveal delay={260}>
              <div className="flex flex-col items-center gap-3 rounded-3xl border border-dashed border-line bg-surface px-4 py-10 text-center">
                <svg aria-hidden viewBox="0 0 120 80" className="h-20 w-auto">
                  <rect x="10" y="10" width="100" height="60" rx="10" fill="#fff4dc" />
                  <path
                    d="M24 56l20-14 16 6 22-20"
                    stroke="#ffb21e"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    fill="none"
                  />
                  <circle cx="82" cy="28" r="5" fill="#ff9f0a" />
                  <path d="M24 62h72" stroke="#ffd36e" strokeWidth="3" strokeLinecap="round" />
                </svg>
                <p className="text-[15px] font-semibold text-muted">{t.noData}</p>
              </div>
            </Reveal>
          ) : (
            <>
              {/* ---------- quick look ---------- */}
              <Reveal delay={260}>
                <QuickLook items={insights} open={focus} onOpen={openInsight} />
              </Reveal>

              {/* ---------- charts ---------- */}
              <div className="grid gap-4 lg:grid-cols-3">
                <Reveal
                  delay={320}
                  className={period === 'today' ? 'lg:col-span-3' : 'lg:col-span-2'}
                >
                  {period === 'today' ? (
                    <Card title={t.trendToday}>
                      <AreaChart
                        points={hourly}
                        label={t.trendToday}
                        axis={whole}
                        active={activeHour}
                      />
                    </Card>
                  ) : (
                    <Card title={t.dailyTitle} meta={<Delta now={d.sales} before={b?.sales} />}>
                      <AreaChart points={daily} label={t.dailyTitle} axis={inr} />
                    </Card>
                  )}
                </Reveal>
                {period !== 'today' && (
                  <Reveal delay={360}>
                    <Card title={t.hourlyTitle}>
                      <ColumnChart points={hourly} label={t.hourlyTitle} />
                    </Card>
                  </Reveal>
                )}
              </div>

              <div className="grid items-start gap-4 lg:grid-cols-2">
                <Reveal delay={400}>
                  <TopDishes items={d.top_items} open={dish} onOpen={setDish} />
                </Reveal>
                <Reveal delay={440}>
                  <TableHeat rows={d.by_table} open={table} onOpen={setTable} />
                </Reveal>
              </div>

              {data.cancels && (
                <Reveal delay={480}>
                  <CancelStatsCard stats={data.cancels} />
                </Reveal>
              )}

              <div className="grid gap-4">
                <Reveal delay={520}>
                  <Card
                    title={t.moneyTitle}
                    meta={
                      <span className="text-lg font-extrabold tabular-nums">{inr(d.sales)}</span>
                    }
                  >
                    <StackBar
                      parts={[
                        {
                          label: t.moneyFood,
                          value: Math.max(0, d.subtotal - d.discounts),
                          text: inr(d.subtotal - d.discounts),
                          color: '#ffb21e',
                        },
                        {
                          label: t.moneyTax,
                          value: d.tax,
                          text: inr(d.tax),
                          color: '#1c64b5',
                        },
                      ]}
                    />
                  </Card>
                </Reveal>
              </div>
            </>
          )}

          {data?.ratings && (
            <Reveal delay={560}>
              <RatingsCard r={data.ratings} />
            </Reveal>
          )}
        </div>
      )}
    </>
  );
}
