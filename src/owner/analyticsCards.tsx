import { useState, type ReactNode } from 'react';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { useEntered } from './analyticsCharts';

/**
 * Analytics cards that react to taps: where sales came from, money by method,
 * Quick look (explains a number and points at it), Top dishes and Sales by table.
 * Neutral colours use the theme tokens so dark mode keeps working.
 */

const inr = (n: number) => formatRupees(Math.round(n));
const pctOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

function Pills<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex gap-1 rounded-2xl bg-surface-2 p-1">
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`min-h-9 rounded-xl px-3 text-[13px] font-extrabold transition-colors ${
            value === id ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function CardShell({
  title,
  hint,
  right,
  children,
}: {
  title: string;
  hint?: string;
  right?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className="flex flex-col gap-3.5 rounded-3xl border border-line/60 bg-surface p-4 shadow-card md:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-base font-extrabold md:text-lg">{title}</h2>
          {hint && <p className="text-xs font-semibold text-muted md:text-[13px]">{hint}</p>}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Where sales came from: table vs parcel                              */
/* ------------------------------------------------------------------ */

const TableArt = (
  <svg
    width="28"
    height="28"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M3 10h18M5 10v9M19 10v9M8 6h8l2 4H6z" />
  </svg>
);
const BagArt = (
  <svg
    width="28"
    height="28"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden
  >
    <path d="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2" />
  </svg>
);

export function ChannelSplit({
  tableSales,
  tableBills,
  parcelSales,
  parcelOrders,
}: {
  tableSales: number;
  tableBills: number;
  parcelSales: number;
  parcelOrders: number;
}) {
  const [pick, setPick] = useState<'table' | 'parcel' | null>(null);
  const on = useEntered(`${tableSales}-${parcelSales}`);
  const total = tableSales + parcelSales;
  const rows = [
    {
      id: 'table' as const,
      label: t.splitTable,
      amount: tableSales,
      count: `${tableBills} ${tableBills === 1 ? t.billWord : t.billsCount}`,
      avg: tableSales / Math.max(1, tableBills),
      art: TableArt,
      color: '#ff7622',
      soft: 'bg-[#fff1e8] dark:bg-[#3a2416]',
      ring: 'border-[#ff7622]',
    },
    {
      id: 'parcel' as const,
      label: t.splitParcel,
      amount: parcelSales,
      count: `${parcelOrders} ${t.ordersWord}`,
      avg: parcelSales / Math.max(1, parcelOrders),
      art: BagArt,
      color: '#7c3aed',
      soft: 'bg-[#f3edff] dark:bg-[#2a2140]',
      ring: 'border-[#7c3aed]',
    },
  ];
  const note =
    pick === 'table'
      ? `${t.splitTableNote1} ${pctOf(tableSales, total)}% ${t.splitTableNote2} ${tableBills} ${t.billsCount}.`
      : pick === 'parcel'
        ? `${t.splitParcelAvg} ${inr(parcelSales / Math.max(1, parcelOrders))}, ${t.splitTableAvg} ${inr(tableSales / Math.max(1, tableBills))}.`
        : t.splitHint;

  return (
    <CardShell
      title={t.splitTitle}
      right={
        <span className="text-sm font-bold text-muted">
          {t.splitTotal} {inr(total)}
        </span>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2" data-testid="channel-split">
        {rows.map((r) => {
          const active = pick === r.id;
          return (
            <button
              key={r.id}
              type="button"
              aria-pressed={active}
              onClick={() => setPick(active ? null : r.id)}
              className={`flex items-center gap-3.5 rounded-[22px] border-2 p-3.5 text-left transition md:p-4 ${
                active ? `${r.ring} ${r.soft}` : 'border-line/70 bg-surface hover:border-line'
              }`}
            >
              <span
                className="grid size-14 shrink-0 place-items-center rounded-[18px] text-white md:size-16"
                style={{ background: r.color }}
              >
                {r.art}
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-extrabold md:text-[15px]">{r.label}</span>
                  <span
                    className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs font-extrabold"
                    style={{ color: r.color }}
                  >
                    {pctOf(r.amount, total)}%
                  </span>
                </span>
                <span className="text-2xl font-extrabold tabular-nums md:text-[28px]">
                  {inr(r.amount)}
                </span>
                <span className="text-[13px] font-bold text-muted">
                  {r.count} · {t.splitAvg} {inr(r.avg)}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex h-3.5 overflow-hidden rounded-full bg-surface-2" aria-hidden>
        {rows.map((r) => (
          <span
            key={r.id}
            className="h-full transition-[width,opacity] duration-700 ease-out"
            style={{
              width: on ? `${total > 0 ? (r.amount / total) * 100 : 0}%` : '0%',
              background: r.color,
              opacity: pick && pick !== r.id ? 0.3 : 1,
            }}
          />
        ))}
      </div>
      <p className="text-sm font-semibold text-muted">{note}</p>
    </CardShell>
  );
}

/* ------------------------------------------------------------------ */
/* Money received by method                                            */
/* ------------------------------------------------------------------ */

export function MoneyByMethod({ cash, upi, card }: { cash: number; upi: number; card: number }) {
  const on = useEntered(`${cash}-${upi}-${card}`);
  const total = cash + upi + card;
  const rows: [string, string, number, string][] = [
    ['💵', t.cash, cash, '#1e7a44'],
    ['📱', 'UPI', upi, '#1c64b5'],
    ['💳', t.card, card, '#7c3aed'],
  ];
  return (
    <CardShell title={t.moneyTitleShort} hint={t.moneyHint}>
      <div className="grid grid-cols-3 gap-2 sm:gap-2.5" data-testid="by-method">
        {rows.map(([icon, label, amount, color]) => (
          <div
            key={label}
            className="flex min-w-0 flex-col gap-2 rounded-2xl bg-surface-2 p-2.5 sm:p-3.5"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="truncate text-[11px] font-bold uppercase tracking-wide text-muted sm:text-xs">
                <span aria-hidden>{icon}</span> {label}
              </span>
              <span className="text-xs font-extrabold" style={{ color }}>
                {pctOf(amount, total)}%
              </span>
            </span>
            <span className="truncate text-base font-extrabold tabular-nums sm:text-xl md:text-2xl">
              {inr(amount)}
            </span>
            <span className="h-2 overflow-hidden rounded-full bg-surface" aria-hidden>
              <span
                className="block h-full rounded-full transition-[width] duration-700 ease-out"
                style={{ width: on ? `${pctOf(amount, total)}%` : '0%', background: color }}
              />
            </span>
          </div>
        ))}
      </div>
    </CardShell>
  );
}

/* ------------------------------------------------------------------ */
/* Quick look                                                          */
/* ------------------------------------------------------------------ */

export type InsightId = 'hour' | 'dish' | 'table' | 'margin' | 'discount';

export interface Insight {
  id: InsightId;
  icon: ReactNode;
  label: string;
  value: string;
  /** Small line under the value: where tapping takes you. */
  sub: string;
  /** Plain words shown when the card is open. */
  explain: string;
  color: string;
}

export function QuickLook({
  items,
  open,
  onOpen,
}: {
  items: Insight[];
  open: InsightId | null;
  onOpen: (id: InsightId | null) => void;
}) {
  const active = items.find((x) => x.id === open);
  return (
    <section aria-label={t.quickLook} className="flex flex-col gap-2.5">
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-base font-extrabold md:text-lg">{t.quickLook}</h2>
        <span className="text-xs font-semibold text-muted md:text-[13px]">{t.quickLookHint}</span>
      </div>
      <ul className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
        {items.map((x) => {
          const on = x.id === open;
          return (
            <li key={x.id} className="min-w-0 last:col-span-2 md:last:col-span-1">
              <button
                type="button"
                aria-expanded={on}
                onClick={() => onOpen(on ? null : x.id)}
                className={`relative flex h-full w-full flex-col gap-2.5 overflow-hidden rounded-[22px] border-2 bg-surface p-3.5 text-left shadow-sm transition ${
                  on ? '-translate-y-0.5 shadow-card' : 'border-transparent hover:-translate-y-0.5'
                }`}
                style={on ? { borderColor: x.color } : undefined}
              >
                <span
                  aria-hidden
                  className="pointer-events-none absolute -right-7 -top-7 size-20 rounded-full opacity-15"
                  style={{ background: x.color }}
                />
                <span className="relative flex items-center justify-between">
                  <span
                    className="grid size-10 place-items-center rounded-xl text-white"
                    style={{ background: x.color }}
                  >
                    {x.icon}
                  </span>
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke={x.color}
                    strokeWidth="2.6"
                    strokeLinecap="round"
                    aria-hidden
                    className={`transition-transform ${on ? 'rotate-180' : ''}`}
                  >
                    <path d="M6 9l6 6 6-6" />
                  </svg>
                </span>
                <span className="relative flex min-w-0 flex-col gap-0.5">
                  <span className="text-[11px] font-bold uppercase tracking-wide text-muted">
                    {x.label}
                  </span>
                  <span className="line-clamp-2 text-[15px] font-extrabold leading-snug md:text-base">
                    {x.value}
                  </span>
                  <span className="text-[11px] font-bold" style={{ color: x.color }}>
                    {x.sub}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      {active && (
        <p
          role="status"
          className="flex items-start gap-3 rounded-2xl bg-[#121223] px-4 py-3 text-sm font-semibold leading-relaxed text-white"
        >
          <span
            aria-hidden
            className="mt-1.5 size-2.5 shrink-0 rounded-full"
            style={{ background: active.color }}
          />
          {active.explain}
        </p>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Top dishes                                                          */
/* ------------------------------------------------------------------ */

const MEDALS = ['#ffb21e', '#c7ccd6', '#e9a46b'];

export function TopDishes({
  items,
  open,
  onOpen,
}: {
  items: { name: string; qty: number; sales: number }[];
  open: string | null;
  onOpen: (name: string | null) => void;
}) {
  const [sort, setSort] = useState<'qty' | 'sales'>('qty');
  const on = useEntered(items.map((x) => x.name).join());
  const rows = [...items].sort((a, b) => (sort === 'qty' ? b.qty - a.qty : b.sales - a.sales));
  const max = Math.max(1, ...rows.map((x) => (sort === 'qty' ? x.qty : x.sales)));
  const foodTotal = items.reduce((a, x) => a + x.sales, 0);
  const main = (x: { qty: number; sales: number }) =>
    sort === 'qty' ? `${x.qty} ${t.soldWord}` : inr(x.sales);
  const podium = rows.length >= 3 ? [1, 0, 2].map((i) => ({ i, x: rows[i] })) : [];

  return (
    <CardShell
      title={t.topDishesTitle}
      hint={t.topDishesHint}
      right={
        <Pills
          label={t.topDishesTitle}
          value={sort}
          onChange={setSort}
          options={[
            ['qty', t.sortMostSold],
            ['sales', t.sortMostMoney],
          ]}
        />
      }
    >
      {rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted">{t.noData}</p>
      ) : (
        <>
          {podium.length > 0 && (
            <div className="grid grid-cols-3 items-end gap-2.5" aria-hidden>
              {podium.map(({ i, x }) => (
                <button
                  key={x.name}
                  type="button"
                  tabIndex={-1}
                  onClick={() => onOpen(open === x.name ? null : x.name)}
                  className="flex min-w-0 flex-col items-center gap-1"
                >
                  <span className="line-clamp-2 text-center text-[13px] font-extrabold leading-tight md:text-sm">
                    {x.name}
                  </span>
                  <span className="text-xs font-bold text-muted">{main(x)}</span>
                  <span
                    className={`flex w-full justify-center rounded-t-2xl rounded-b-md pt-2 transition-[height] duration-700 ease-out ${
                      open === x.name ? 'ring-2 ring-ink ring-offset-2 ring-offset-surface' : ''
                    }`}
                    style={{ height: on ? [104, 80, 62][i] : 0, background: MEDALS[i] }}
                  >
                    <span className="grid size-8 place-items-center rounded-full bg-white text-sm font-extrabold text-[#1b1b23]">
                      {i + 1}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          <ol className="flex flex-col gap-1.5">
            {rows.map((x, i) => {
              const isOpen = open === x.name;
              const v = sort === 'qty' ? x.qty : x.sales;
              return (
                <li key={x.name}>
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => onOpen(isOpen ? null : x.name)}
                    className={`flex w-full flex-col gap-2 rounded-2xl border px-3 py-2.5 text-left transition ${
                      isOpen
                        ? 'border-[#ff9f0a] bg-primary-soft'
                        : 'border-transparent hover:bg-surface-2/70'
                    }`}
                  >
                    <span className="flex w-full items-center gap-2.5">
                      <span
                        className="grid size-[26px] shrink-0 place-items-center rounded-lg text-xs font-extrabold"
                        style={i < 3 ? { background: MEDALS[i], color: '#1b1b23' } : undefined}
                      >
                        <span className={i < 3 ? '' : 'text-muted'}>{i + 1}</span>
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[15px] font-extrabold">
                        {x.name}
                      </span>
                      <span className="shrink-0 text-[15px] font-extrabold tabular-nums">
                        {main(x)}
                      </span>
                    </span>
                    <span
                      className="ml-9 h-2 overflow-hidden rounded-full bg-surface-2"
                      aria-hidden
                    >
                      <span
                        className="block h-full rounded-full bg-linear-to-r from-[#ffc547] to-[#ff9f0a] transition-[width] duration-700 ease-out"
                        style={{ width: on ? `${(v / max) * 100}%` : '0%' }}
                      />
                    </span>
                    {isOpen && (
                      <span className="ml-9 flex flex-wrap gap-1.5">
                        {[
                          `${x.qty} ${t.soldWord}`,
                          `${inr(x.sales)} ${t.salesWord}`,
                          `${pctOf(x.sales, foodTotal)}% ${t.ofFoodSales}`,
                        ].map((chip) => (
                          <span
                            key={chip}
                            className="rounded-full bg-surface px-2.5 py-1 text-xs font-extrabold"
                          >
                            {chip}
                          </span>
                        ))}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </CardShell>
  );
}

/* ------------------------------------------------------------------ */
/* Sales by table: heat grid                                           */
/* ------------------------------------------------------------------ */

export function TableHeat({
  rows,
  open,
  onOpen,
}: {
  rows: { table_number: number; sales: number; bills: number }[];
  open: number | null;
  onOpen: (n: number) => void;
}) {
  const [by, setBy] = useState<'sales' | 'bills'>('sales');
  const sorted = [...rows].sort((a, b) => a.table_number - b.table_number);
  const max = Math.max(1, ...rows.map((r) => (by === 'sales' ? r.sales : r.bills)));
  const total = rows.reduce((a, r) => a + r.sales, 0);
  const top = [...rows].sort((a, b) => b.sales - a.sales)[0];
  const focus = rows.find((r) => r.table_number === open) ?? top;
  const bills = (n: number) => `${n} ${n === 1 ? t.billWord : t.billsCount}`;

  return (
    <CardShell
      title={t.byTableTitle}
      hint={t.byTableHint}
      right={
        <Pills
          label={t.byTableTitle}
          value={by}
          onChange={setBy}
          options={[
            ['sales', t.sortByMoney],
            ['bills', t.sortByBills],
          ]}
        />
      }
    >
      {rows.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted">{t.noData}</p>
      ) : (
        <>
          <div className="grid grid-cols-4 gap-2 sm:gap-2.5">
            {sorted.map((r) => {
              const v = by === 'sales' ? r.sales : r.bills;
              const k = v / max;
              const on = r.table_number === focus?.table_number;
              const strong = k > 0.5;
              return (
                <button
                  key={r.table_number}
                  type="button"
                  aria-pressed={on}
                  aria-label={`${t.table} ${r.table_number}: ${inr(r.sales)}, ${bills(r.bills)}`}
                  onClick={() => onOpen(r.table_number)}
                  className={`flex aspect-square min-w-0 flex-col items-center justify-center gap-0.5 rounded-2xl border-2 p-1 transition ${
                    on ? 'border-ink' : 'border-transparent'
                  } ${v === 0 ? 'bg-surface-2' : ''} ${strong ? 'text-white' : ''}`}
                  style={
                    v === 0
                      ? undefined
                      : { background: `rgba(28,100,181,${(0.18 + k * 0.82).toFixed(2)})` }
                  }
                >
                  <span className="text-[11px] font-extrabold opacity-85">T{r.table_number}</span>
                  <span className="max-w-full truncate text-sm font-extrabold tabular-nums sm:text-base">
                    {by === 'sales' ? (r.sales ? inr(r.sales) : '—') : r.bills}
                  </span>
                  <span className="hidden text-[11px] font-bold opacity-85 sm:block">
                    {by === 'sales' ? bills(r.bills) : inr(r.sales)}
                  </span>
                </button>
              );
            })}
          </div>
          {focus && (
            <div className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#1c64b5] text-[15px] font-extrabold text-white">
                T{focus.table_number}
              </span>
              <span className="min-w-0">
                <span className="block text-[15px] font-extrabold">
                  {t.table} {focus.table_number} · {inr(focus.sales)}
                </span>
                <span className="block text-[13px] font-semibold text-muted">
                  {focus.sales
                    ? `${bills(focus.bills)} · ${t.splitAvg} ${inr(focus.sales / Math.max(1, focus.bills))} · ${pctOf(focus.sales, total)}% ${t.ofTableSales}`
                    : t.noBillsYet}
                </span>
              </span>
            </div>
          )}
        </>
      )}
    </CardShell>
  );
}
