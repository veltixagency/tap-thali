import { useState } from 'react';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { billFor, inr } from '../lib/plans';
import { fetchProof, lastMonths, MESSAGE_NAME, reportText, type ProofVisit } from '../lib/repeat';
import { r } from '../lib/strings-repeat';
import type { Plan, PlanPricing, Restaurant } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { MessageTable, MonthPick, ReportTotals, saveCsv } from '../owner/repeat/reportParts';
import { Button, ErrorState, SkeletonList } from '../ui';

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });

function why(v: ProofVisit): string {
  if (v.message) return `${r.colMessage}: ${MESSAGE_NAME[v.message]}`;
  if (v.kind === 'offer') return r.nextOffer;
  if (v.kind === 'free') return r.stampCard;
  if (v.kind === 'gift') return r.whyBirthday;
  if (v.kind === 'new') return r.first;
  return v.kind ? r.stampOnly : '';
}
const got = (v: ProofVisit) => v.reward ?? (v.discount > 0 ? formatRupees(v.discount) : '');
const STATUS: Record<ProofVisit['status'], string> = {
  confirmed: r.stConfirmed,
  rejected: r.stNot,
  expired: r.stNot,
  waiting: r.stWaiting,
  undone: r.stUndone,
};

/**
 * Admin → restaurant card → Repeat proof: what the owner sees, plus the visit record.
 * Full screen, because the record is a wide table. No full numbers here, on purpose.
 */
export function ProofModal({
  restaurant,
  plan,
  pricing,
  onClose,
}: {
  restaurant: Restaurant;
  plan: Plan | undefined;
  pricing: PlanPricing | null;
  onClose: () => void;
}) {
  const months = lastMonths(12);
  const [month, setMonth] = useState(months[0].id);
  const { data, error, reload } = useAsync(
    () => fetchProof(restaurant.id, month),
    [restaurant.id, month],
  );
  const fee =
    plan && pricing
      ? billFor(plan, pricing, restaurant.billing_cycle ?? 'monthly', restaurant.extra_tables ?? 0)
      : null;
  const head = [
    r.colTime,
    r.colGuest,
    r.colTable,
    r.colWhy,
    r.colBill,
    r.colGot,
    r.colCounter,
  ] as const;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${r.proofTitle}: ${restaurant.name}`}
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className="fixed inset-0 z-50 overflow-y-auto bg-[#F6F1E7] text-[#151726]"
    >
      <div className="mx-auto flex max-w-[1100px] flex-col gap-4 px-4 pb-16 pt-5 sm:px-8">
        <header className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" autoFocus onClick={onClose} className="bg-white">
            ← {r.proofTitle}
          </Button>
          <h1 className="m-0 min-w-0 flex-1 truncate text-2xl font-black">{restaurant.name}</h1>
          <MonthPick months={months} value={month} onChange={setMonth} />
        </header>
        {error ? (
          <ErrorState message={friendlyError(error)} onRetry={() => void reload()} />
        ) : !data ? (
          <SkeletonList rows={4} />
        ) : (
          <>
            <ReportTotals m={data} />
            <div className="flex flex-wrap items-center gap-3 rounded-3xl bg-white p-5">
              <div className="min-w-[240px] flex-1">
                {fee && (
                  <p className="m-0 text-lg font-black">
                    {r.feeLabel}: {plan?.name}, {inr(fee.total)}
                    {fee.per}
                  </p>
                )}
                <p className="m-0 text-[15px] text-[#5B6072]">
                  {data.policy_accepted_at
                    ? `${r.policyAccepted} ${when(data.policy_accepted_at)}.`
                    : r.policyNotYet}
                </p>
              </div>
              <a
                href={`https://wa.me/?text=${encodeURIComponent(reportText(restaurant.name, data))}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-12 items-center rounded-xl bg-[#11121D] px-5 font-extrabold text-white"
              >
                {r.sendProof}
              </a>
              <Button
                variant="secondary"
                disabled={data.visits.length === 0}
                onClick={() =>
                  saveCsv(
                    [
                      [...head],
                      ...data.visits.map((v) => [
                        when(v.at),
                        `${v.guest} ••${v.phone_end ?? ''}`,
                        v.table_number,
                        why(v),
                        v.bill_amount,
                        got(v),
                        STATUS[v.status],
                      ]),
                    ],
                    `${restaurant.slug}-repeat-${month.slice(0, 7)}.csv`,
                  )
                }
              >
                {r.downloadRecord}
              </Button>
            </div>
            <section className="rounded-3xl bg-white p-5">
              <h2 className="m-0 text-xl font-black">{r.afterMessage}</h2>
              <p className="mb-2 mt-1 text-[15px] text-[#5B6072]">{r.afterMessageHelp}</p>
              <MessageTable m={data} />
            </section>
            <section className="rounded-3xl bg-white p-5">
              <h2 className="m-0 text-xl font-black">{r.visitRecord}</h2>
              <p className="mb-2 mt-1 text-[15px] text-[#5B6072]">{r.visitRecordHelp}</p>
              {data.visits.length === 0 ? (
                <p className="font-bold">{r.noVisits}</p>
              ) : (
                <div
                  className="overflow-x-auto"
                  role="region"
                  tabIndex={0}
                  aria-label={r.visitRecord}
                >
                  <table className="w-full min-w-[760px] text-[15px]">
                    <thead>
                      <tr>
                        {head.map((h) => (
                          <th key={h} scope="col" className="py-2 pr-4 text-left font-bold">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {data.visits.map((v, i) => (
                        <tr key={i} className="border-t border-[#EFE9DD]">
                          <td className="whitespace-nowrap py-2.5 pr-4 tabular-nums">
                            {when(v.at)}
                          </td>
                          <td className="py-2.5 pr-4">
                            {v.guest}
                            {v.phone_end && (
                              <span className="text-[#5B6072]"> ••{v.phone_end}</span>
                            )}
                          </td>
                          <td className="py-2.5 pr-4">{v.table_number}</td>
                          <td className="py-2.5 pr-4">{why(v)}</td>
                          <td className="py-2.5 pr-4 tabular-nums">
                            {v.bill_amount !== null && formatRupees(v.bill_amount)}
                          </td>
                          <td className="py-2.5 pr-4 tabular-nums">{got(v)}</td>
                          <td
                            className={`py-2.5 font-bold ${v.status === 'confirmed' ? 'text-[#14643A]' : 'text-[#A61B10]'}`}
                          >
                            {STATUS[v.status]}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
