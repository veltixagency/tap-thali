import { useEffect, useRef, useState } from 'react';
import { t } from '../lib/strings';

/**
 * Charts and drawings for the owner Analytics page. Plain SVG/HTML, no chart library,
 * so they load instantly. Every chart has a hover tooltip and a "Show as table" view;
 * animations are short and switched off for people who ask for reduced motion.
 */

const reduceMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** True one frame after mount: lets CSS transitions run from their start values. */
export function useEntered(key: unknown = null) {
  const [state, setState] = useState<{ key: unknown; on: boolean }>({ key, on: false });
  if (state.key !== key && state.on) setState({ key, on: false });
  useEffect(() => {
    const id = requestAnimationFrame(() => setState({ key, on: true }));
    return () => cancelAnimationFrame(id);
  }, [key]);
  return state.on && state.key === key;
}

/** Counts from the last shown value to `value` in ~0.7 s (ease-out). */
export function CountUp({ value, format }: { value: number; format: (n: number) => string }) {
  const [shown, setShown] = useState(() => (reduceMotion() ? value : 0));
  const last = useRef(shown);
  useEffect(() => {
    const from = last.current;
    if (reduceMotion() || from === value) {
      last.current = value;
      setShown(value);
      return;
    }
    const start = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 700);
      const v = from + (value - from) * (1 - Math.pow(1 - p, 3));
      last.current = v;
      setShown(p < 1 ? v : value);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  return <>{format(shown)}</>;
}

export interface Point {
  key: string;
  short: string;
  value: number;
  text: string;
}

function TableView({ points }: { points: Point[] }) {
  return (
    <details className="mt-2 text-sm">
      <summary className="cursor-pointer text-muted">{t.showTable}</summary>
      <table className="mt-1 w-full text-left">
        <tbody>
          {points
            .filter((p) => p.value > 0)
            .map((p) => (
              <tr key={p.key} className="border-b border-line/60 last:border-0">
                <td className="py-1">{p.short}</td>
                <td className="py-1 text-right tabular-nums">{p.text}</td>
              </tr>
            ))}
        </tbody>
      </table>
    </details>
  );
}

function Tooltip({ left, title, value }: { left: number; title: string; value: string }) {
  return (
    <div
      role="presentation"
      className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-xl bg-[#1b1b23] px-2.5 py-1.5 text-xs font-bold text-white shadow-lg"
      style={{ left: `${Math.min(92, Math.max(8, left))}%` }}
    >
      <span className="block text-[10px] font-semibold text-white/70">{title}</span>
      {value}
    </div>
  );
}

/** Smooth area + line chart with a crosshair tooltip. One series, one axis. */
export function AreaChart({
  points,
  label,
  axis,
  active = null,
}: {
  points: Point[];
  label: string;
  axis: (n: number) => string;
  /** Point to show the tooltip for when nothing is hovered (e.g. picked from Quick look). */
  active?: number | null;
}) {
  const [hovered, setHover] = useState<number | null>(null);
  const hover =
    hovered ?? (active !== null && active >= 0 && active < points.length ? active : null);
  const on = useEntered(points.map((p) => p.key).join());
  const W = 600;
  const H = 200;
  const max = Math.max(1, ...points.map((p) => p.value));
  const n = points.length;
  const x = (i: number) => (n === 1 ? W / 2 : (i / (n - 1)) * W);
  const y = (v: number) => H - 8 - (v / max) * (H - 24);
  // Catmull-Rom → Bezier for a soft curve that still passes through every point.
  let line = `M${x(0)},${y(points[0]?.value ?? 0)}`;
  for (let i = 0; i < n - 1; i++) {
    const p0 = points[Math.max(0, i - 1)];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[Math.min(n - 1, i + 2)];
    const c1x = x(i) + (x(i + 1) - x(Math.max(0, i - 1))) / 6;
    const c1y = y(p1.value) + (y(p2.value) - y(p0.value)) / 6;
    const c2x = x(i + 1) - (x(Math.min(n - 1, i + 2)) - x(i)) / 6;
    const c2y = y(p2.value) - (y(p3.value) - y(p1.value)) / 6;
    line += ` C${c1x},${Math.min(H - 8, c1y)} ${c2x},${Math.min(H - 8, c2y)} ${x(i + 1)},${y(p2.value)}`;
  }
  const area = `${line} L${x(n - 1)},${H} L${x(0)},${H} Z`;
  const every = n > 12 ? Math.ceil(n / 6) : 1;
  const h = hover !== null ? points[hover] : null;

  return (
    <div>
      <div className="relative">
        {/* y grid: recessive, three lines with values */}
        <div aria-hidden className="pointer-events-none absolute inset-0">
          {[1, 0.5, 0].map((f) => (
            <div
              key={f}
              className="absolute inset-x-0 border-t border-dashed border-line/80"
              style={{ top: `${((H - 8 - f * (H - 24)) / H) * 100}%` }}
            >
              <span className="absolute -top-2.5 right-0 bg-surface pl-1 text-[10px] font-semibold text-muted">
                {axis(max * f)}
              </span>
            </div>
          ))}
        </div>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="relative block h-48 w-full md:h-56"
          role="img"
          aria-label={label}
        >
          <defs>
            <linearGradient id="area-fill" x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="#ffb21e" stopOpacity="0.38" />
              <stop offset="100%" stopColor="#ffb21e" stopOpacity="0" />
            </linearGradient>
          </defs>
          <path
            d={area}
            fill="url(#area-fill)"
            className="transition-opacity duration-700"
            style={{ opacity: on ? 1 : 0 }}
          />
          <path
            d={line}
            fill="none"
            stroke="#ff9f0a"
            strokeWidth="2.5"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
            pathLength={1}
            strokeDasharray="1"
            className="transition-[stroke-dashoffset] duration-1000 ease-out"
            style={{ strokeDashoffset: on ? 0 : 1 }}
          />
        </svg>
        {/* crosshair + dot (HTML so the dot stays round) */}
        {h && hover !== null && (
          <>
            <span
              aria-hidden
              className="pointer-events-none absolute bottom-0 top-0 w-px bg-[#1b1b23]/25 dark:bg-white/30"
              style={{ left: `${(x(hover) / W) * 100}%` }}
            />
            <span
              aria-hidden
              className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-surface bg-[#ff9f0a] shadow"
              style={{ left: `${(x(hover) / W) * 100}%`, top: `${(y(h.value) / H) * 100}%` }}
            />
            <Tooltip left={(x(hover) / W) * 100} title={h.short} value={h.text} />
          </>
        )}
        {/* hover targets: one column per point, wider than the mark */}
        <div className="absolute inset-0 flex" onMouseLeave={() => setHover(null)}>
          {points.map((p, i) => (
            <div key={p.key} className="h-full flex-1" onMouseEnter={() => setHover(i)} />
          ))}
        </div>
      </div>
      <div className="mt-1.5 flex">
        {points.map((p, i) => (
          <span key={p.key} className="flex-1 text-center text-[10px] font-semibold text-muted">
            {i % every === 0 ? p.short : ''}
          </span>
        ))}
      </div>
      <TableView points={points} />
    </div>
  );
}

/** Columns that grow from the baseline; hover shows the value. */
export function ColumnChart({ points, label }: { points: Point[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const on = useEntered(points.map((p) => p.key).join());
  const max = Math.max(1, ...points.map((p) => p.value));
  const peak = points.reduce((b, p, i) => (p.value > points[b].value ? i : b), 0);
  const every = points.length > 12 ? Math.ceil(points.length / 6) : 1;
  return (
    <div>
      <div
        className="relative flex h-40 items-end gap-1 border-b border-line"
        role="img"
        aria-label={label}
        onMouseLeave={() => setHover(null)}
      >
        {points.map((p, i) => (
          <div
            key={p.key}
            className="relative flex h-full flex-1 items-end"
            onMouseEnter={() => setHover(i)}
          >
            <div
              className={`w-full origin-bottom rounded-t-[6px] transition-transform duration-700 ease-out ${
                i === peak && p.value > 0
                  ? 'bg-linear-to-t from-[#ff9f0a] to-[#ffc547]'
                  : 'bg-primary/45'
              } ${hover === i ? 'brightness-95' : ''}`}
              style={{
                height: `${p.value > 0 ? Math.max(5, (p.value / max) * 100) : 0}%`,
                transform: `scaleY(${on ? 1 : 0})`,
                transitionDelay: `${i * 25}ms`,
              }}
            />
          </div>
        ))}
        {hover !== null && (
          <Tooltip
            left={((hover + 0.5) / points.length) * 100}
            title={points[hover].short}
            value={points[hover].text}
          />
        )}
      </div>
      <div className="mt-1.5 flex gap-1">
        {points.map((p, i) => (
          <span key={p.key} className="flex-1 text-center text-[10px] font-semibold text-muted">
            {i % every === 0 ? p.short : ''}
          </span>
        ))}
      </div>
      <TableView points={points} />
    </div>
  );
}

/** Ranked horizontal bars (dishes, tables). Bars slide in; values printed as text. */
export function RankList({
  rows,
}: {
  rows: { label: string; value: number; text: string; sub?: string }[];
}) {
  const on = useEntered(rows.map((r) => r.label).join());
  const max = Math.max(1, ...rows.map((r) => r.value));
  const medal = [
    'bg-[#ffb21e] text-[#1b1b23]',
    'bg-[#d5d7de] text-[#1b1b23]',
    'bg-[#e9b38a] text-[#1b1b23]',
  ];
  return (
    <ol className="flex flex-col gap-2.5">
      {rows.map((r, i) => (
        <li key={r.label} className="flex items-center gap-3" title={`${r.label}: ${r.text}`}>
          <span
            className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-extrabold ${
              medal[i] ?? 'bg-surface-2 text-muted'
            }`}
          >
            {i + 1}
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex items-baseline justify-between gap-2">
              <span className="truncate text-sm font-bold">{r.label}</span>
              <span className="shrink-0 text-sm font-extrabold tabular-nums">{r.text}</span>
            </span>
            <span className="mt-1 block h-2 overflow-hidden rounded-full bg-surface-2">
              <span
                className="block h-full rounded-full bg-linear-to-r from-[#ffc547] to-[#ff9f0a] transition-[width] duration-700 ease-out"
                style={{
                  width: on ? `${Math.max(3, (r.value / max) * 100)}%` : '0%',
                  transitionDelay: `${i * 40}ms`,
                }}
              />
            </span>
            {r.sub && <span className="mt-0.5 block text-[11px] text-muted">{r.sub}</span>}
          </span>
        </li>
      ))}
    </ol>
  );
}

/** One stacked bar (parts of a whole) with a legend that carries the values. */
export function StackBar({
  parts,
}: {
  parts: { label: string; value: number; text: string; color: string }[];
}) {
  const on = useEntered(parts.map((p) => p.value).join());
  const total = Math.max(
    1,
    parts.reduce((s, p) => s + p.value, 0),
  );
  return (
    <div>
      <div className="flex h-4 gap-0.5 overflow-hidden rounded-full bg-surface-2">
        {parts.map((p) =>
          p.value > 0 ? (
            <span
              key={p.label}
              className="h-full transition-[width] duration-700 ease-out first:rounded-l-full last:rounded-r-full"
              style={{ width: on ? `${(p.value / total) * 100}%` : '0%', background: p.color }}
              title={`${p.label}: ${p.text}`}
            />
          ) : null,
        )}
      </div>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {parts.map((p) => (
          <li key={p.label} className="flex items-start gap-2 rounded-2xl bg-surface-2/70 p-2.5">
            <span
              aria-hidden
              className="mt-1 h-3 w-3 shrink-0 rounded-full"
              style={{ background: p.color }}
            />
            <span className="min-w-0">
              <span className="block text-xs font-semibold text-muted">{p.label}</span>
              <span className="block text-base font-extrabold tabular-nums">{p.text}</span>
              <span className="block text-[11px] text-muted">
                {Math.round((p.value / total) * 100)}%
              </span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Hero illustration: a growing bar chart on a board, an arrow up, a coin stack and a magnifier. */
export function AnalyticsArt() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 260 160"
      className="pointer-events-none absolute -bottom-2 right-3 hidden h-44 w-auto md:block lg:right-8"
    >
      <rect
        x="40"
        y="22"
        width="130"
        height="112"
        rx="14"
        fill="#fff"
        stroke="#1b1b23"
        strokeWidth="2.5"
      />
      <path d="M56 118h98" stroke="#c9c9d2" strokeWidth="2" strokeDasharray="4 4" />
      {[
        [62, 92, '#ffd36e'],
        [86, 74, '#ffb21e'],
        [110, 82, '#ffd36e'],
        [134, 50, '#ff9f0a'],
      ].map(([x0, top, c]) => (
        <rect
          key={String(x0)}
          x={Number(x0)}
          y={Number(top)}
          width="16"
          height={118 - Number(top)}
          rx="4"
          fill={String(c)}
        />
      ))}
      <path
        d="M58 84l28-18 24 8 34-34"
        stroke="#1e7a44"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <path
        d="M132 40h14v14"
        stroke="#1e7a44"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      {/* coins */}
      {[0, 1, 2, 3].map((i) => (
        <g key={i} transform={`translate(0 ${-i * 9})`}>
          <ellipse
            cx="206"
            cy="136"
            rx="24"
            ry="8"
            fill="#ffd36e"
            stroke="#1b1b23"
            strokeWidth="2.2"
          />
          <path d="M182 136v-5M230 136v-5" stroke="#1b1b23" strokeWidth="2.2" />
        </g>
      ))}
      <ellipse cx="206" cy="104" rx="24" ry="8" fill="#ffe59a" stroke="#1b1b23" strokeWidth="2.2" />
      <text x="206" y="108" textAnchor="middle" fontSize="11" fontWeight="800" fill="#1b1b23">
        ₹
      </text>
      {/* magnifier */}
      <circle
        cx="214"
        cy="52"
        r="18"
        fill="#fff"
        fillOpacity="0.6"
        stroke="#1b1b23"
        strokeWidth="3"
      />
      <path d="M227 65l14 14" stroke="#1b1b23" strokeWidth="5" strokeLinecap="round" />
      <path
        d="M205 46a10 10 0 0 1 10-4"
        stroke="#ffb21e"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
      {/* sparkles */}
      <path d="M26 30l2.5 6.5 6.5 2.5-6.5 2.5-2.5 6.5-2.5-6.5-6.5-2.5 6.5-2.5z" fill="#fff" />
      <path d="M182 18l2 5 5 2-5 2-2 5-2-5-5-2 5-2z" fill="#fff" />
    </svg>
  );
}
