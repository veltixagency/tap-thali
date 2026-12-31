import { toCsv } from '../../lib/billing';
import { formatRupees } from '../../lib/format';
import { MESSAGE_NAME, type RepeatReport } from '../../lib/repeat';
import { r } from '../../lib/strings-repeat';

/* Report blocks used by the owner's Report page and the admin's proof (same numbers, same look). */

export function saveCsv(rows: unknown[][], name: string) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

export function MonthPick({
  months,
  value,
  onChange,
}: {
  months: { id: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <select
      aria-label={r.month}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className="min-h-12 rounded-xl border border-line bg-surface px-3.5 text-base font-bold text-ink"
    >
      {months.map((m) => (
        <option key={m.id} value={m.id}>
          {m.label}
        </option>
      ))}
    </select>
  );
}

/** Big line: guests who came back and their bills. Same block for owner and admin. */
export function ReportTotals({ m }: { m: RepeatReport }) {
  const small: [string, string][] = [
    [r.newGuests, String(m.new_guests)],
    [r.discountGiven, formatRupees(m.discount)],
    [r.freeGiven, String(m.free_items)],
  ];
  return (
    <section aria-label={r.cameBack} className="rounded-3xl bg-[#0d3d2e] p-5 text-white md:p-6">
      <h2 className="text-lg font-bold">{r.cameBack}</h2>
      <p
        data-testid="came-back"
        className="mt-1 text-4xl font-extrabold tracking-tight md:text-5xl"
      >
        {m.back_guests} {m.back_guests === 1 ? r.guest : r.guests}, {formatRupees(m.back_sales)}
      </p>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 md:grid-cols-3">
        {small.map(([label, value]) => (
          <div key={label}>
            <dt className="text-[15px] text-[#d6ebe2]">{label}</dt>
            <dd className="m-0 text-xl font-extrabold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {m.not_confirmed > 0 && (
        <p className="mt-4 text-[15px] leading-snug text-[#d6ebe2]">
          <b className="text-white">
            {m.not_confirmed} {r.notConfirmed.toLowerCase()}.
          </b>{' '}
          {r.notConfirmedHelp}
        </p>
      )}
    </section>
  );
}

export function MessageTable({ m }: { m: RepeatReport }) {
  const sum = (k: 'sent' | 'back' | 'sales') => m.messages.reduce((s, x) => s + x[k], 0);
  const cell = 'py-2.5 pl-3 text-right tabular-nums';
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-base">
        <thead>
          <tr className="text-[15px]">
            <th scope="col" className="py-2 text-left font-bold">
              {r.colMessage}
            </th>
            <th scope="col" className={cell}>
              {r.colSent}
            </th>
            <th scope="col" className={cell}>
              {r.colBack}
            </th>
            <th scope="col" className={cell}>
              {r.colSales}
            </th>
          </tr>
        </thead>
        <tbody>
          {m.messages.map((x) => (
            <tr key={x.kind} className="border-t border-line">
              <th scope="row" className="py-2.5 text-left font-normal">
                {MESSAGE_NAME[x.kind]}
              </th>
              <td className={cell}>{x.sent}</td>
              <td className={cell}>{x.back}</td>
              <td className={cell}>{formatRupees(x.sales)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t-2 border-ink font-extrabold">
            <th scope="row" className="py-2.5 text-left">
              {r.total}
            </th>
            <td className={cell}>{sum('sent')}</td>
            <td className={cell}>{sum('back')}</td>
            <td className={cell}>{formatRupees(sum('sales'))}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
