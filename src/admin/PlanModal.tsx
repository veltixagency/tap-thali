import { useState } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { PLAN_IDS, billFor, inr, upgradeHint } from '../lib/plans';
import { featureOn } from '../lib/features';
import { r } from '../lib/strings-repeat';
import { t } from '../lib/strings';
import type { BillingCycle, Plan, PlanId, PlanPricing, Restaurant } from '../lib/types';
import { Button, Modal, Stepper, Toggle, useToast } from '../ui';

const PLAN_DOT: Record<PlanId, string> = {
  basic: 'bg-[#2E9E5B]',
  standard: 'bg-[#FF7A1A]',
  premium: 'bg-[#6D28D9]',
  repeat: 'bg-[#0D7A5A]',
};

/**
 * Admin → restaurant card → Manage plan.
 * Plan, billing, paid extra tables, the bill, and "Mark paid + extend".
 * Saving makes the new tables at once (they appear on the owner's Tables page with their QR).
 */
export function PlanModal({
  restaurant,
  plans,
  pricing,
  onClose,
  onChanged,
}: {
  restaurant: Restaurant;
  plans: Plan[];
  pricing: PlanPricing;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [planId, setPlanId] = useState<PlanId>(restaurant.plan_id ?? 'basic');
  const [cycle, setCycle] = useState<BillingCycle>(restaurant.billing_cycle ?? 'monthly');
  const [extra, setExtra] = useState(restaurant.extra_tables ?? 0);
  // Repeat guests stays with the restaurant when its plan changes (its guests are kept either way)
  const hadRepeat = featureOn(restaurant.features, 'repeat');
  const [repeat, setRepeat] = useState(hadRepeat);
  const [busy, setBusy] = useState<'save' | 'renew' | null>(null);

  const plan = plans.find((p) => p.id === planId) ?? plans[0];
  if (!plan) return null;
  const bill = billFor(plan, pricing, cycle, extra);
  const limit = plan.tables_included + extra;
  const hint = upgradeHint(plan, plans, pricing, cycle, extra);
  const dirty =
    planId !== (restaurant.plan_id ?? 'basic') ||
    cycle !== (restaurant.billing_cycle ?? 'monthly') ||
    extra !== (restaurant.extra_tables ?? 0) ||
    (planId !== 'repeat' && repeat !== hadRepeat);

  async function savePlan() {
    const saved = await api.adminSetPlan(restaurant.id, planId, cycle, extra);
    if (planId !== 'repeat' && featureOn(saved.features, 'repeat') !== repeat)
      await api.setRestaurantFeature(restaurant.id, 'repeat', repeat);
  }

  async function save() {
    setBusy('save');
    try {
      await savePlan();
      toast.show(t.planSaved);
      onChanged();
      onClose();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function renew() {
    setBusy('renew');
    try {
      // save first so the right billing (month / year) is used
      if (dirty) await savePlan();
      const { plan_expires_at } = await api.adminRenewPlan(restaurant.id);
      const until = new Date(plan_expires_at).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      });
      toast.show(`${t.planRenewed} ${until}`);
      onChanged();
      onClose();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open onClose={onClose} title={`${t.planManageTitle}: ${restaurant.name}`}>
      <div className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase">
            {t.planPick}
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {PLAN_IDS.map((id) => {
              const p = plans.find((x) => x.id === id);
              if (!p) return null;
              const on = id === planId;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setPlanId(id)}
                  className={`flex min-w-0 flex-col items-start gap-1 rounded-2xl border-2 px-3 py-3 text-left ${
                    on ? 'border-[#11121D] bg-[#FFF6EE]' : 'border-[#EFE9DD] bg-white'
                  }`}
                >
                  <span className="flex items-center gap-2 text-[15px] font-black">
                    <span className={`size-2.5 rounded-full ${PLAN_DOT[id]}`} />
                    {p.name}
                  </span>
                  <span className="text-xs font-bold text-[#5B6072]">
                    {inr(cycle === 'yearly' ? p.price_year : p.price_month)}
                    {cycle === 'yearly' ? '/yr' : '/mo'} · {p.tables_included} {t.planTables}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {planId !== 'repeat' && (
          <Toggle label={r.repeatWithPlan} checked={repeat} onChange={setRepeat} />
        )}

        <div className="flex flex-col gap-2">
          <span className="text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase">
            {t.planBilling}
          </span>
          <div
            role="group"
            aria-label={t.planBilling}
            className="flex gap-1.5 rounded-2xl bg-[#F3EEE4] p-[5px]"
          >
            {(
              [
                ['monthly', t.planMonthly],
                ['yearly', t.planYearlyFree],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={cycle === id}
                onClick={() => setCycle(id)}
                className={`h-10 flex-1 rounded-xl text-sm font-extrabold ${
                  cycle === id
                    ? 'bg-white text-[#11121D] shadow-[0_2px_8px_rgba(17,18,29,0.10)]'
                    : 'text-[#5B6072]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-3 rounded-[18px] border border-[#F0EADF] bg-[#FAF7F1] p-4">
          <div className="grid grid-cols-3 items-center gap-3 text-center">
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-black tracking-wide text-[#5B6072] uppercase">
                {t.planTablesIn}
              </span>
              <span className="text-2xl font-black">{plan.tables_included}</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <span className="text-[11px] font-black tracking-wide text-[#8A3D06] uppercase">
                {t.planExtraTables}
              </span>
              <Stepper
                value={extra}
                onChange={setExtra}
                min={0}
                max={200}
                label={t.planExtraTables}
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[11px] font-black tracking-wide text-[#5B6072] uppercase">
                {t.planTableLimit}
              </span>
              <span className="text-2xl font-black">{limit}</span>
            </div>
          </div>
          <p className="m-0 text-xs text-[#5B6072]">{t.planTablesHelp}</p>
        </div>

        <div className="flex flex-col gap-2 rounded-[18px] border border-[#EFE9DD] bg-white p-4 text-[15px]">
          <div className="flex justify-between gap-3 font-bold">
            <span>
              {plan.name} ({plan.tables_included} {t.planTables})
            </span>
            <span>
              {inr(bill.base)}
              {bill.per}
            </span>
          </div>
          <div className="flex justify-between gap-3 font-bold">
            <span>
              {t.planExtraLine} · {extra} × {inr(bill.extraRate)}
            </span>
            <span>
              {inr(bill.extraCost)}
              {bill.per}
            </span>
          </div>
          <div className="flex justify-between gap-3 border-t border-[#E4DDCF] pt-2 font-black">
            <span>{t.planOwnerPays}</span>
            <span>
              {inr(bill.total)}
              {bill.per}
            </span>
          </div>
        </div>

        {hint && (
          <p className="m-0 rounded-2xl bg-[#FFF1CC] px-4 py-3 text-sm font-bold text-[#6B4400]">
            {t.planUpgradeHint} {hint.next.name} ({inr(hint.nextPrice)}
            {bill.per}, {hint.next.tables_included} {t.planTables}) {t.planUpgradeHint2} (
            {inr(hint.now)}
            {bill.per}).
          </p>
        )}

        <div className="flex flex-col gap-2">
          <Button
            block
            onClick={() => void save()}
            loading={busy === 'save'}
            disabled={!dirty || busy !== null}
          >
            {t.planSavePlan}
          </Button>
          <Button
            block
            variant="secondary"
            onClick={() => void renew()}
            loading={busy === 'renew'}
            disabled={busy !== null}
          >
            {t.planMarkPaid}
          </Button>
          <p className="m-0 text-xs text-[#5B6072]">{t.planMarkPaidHelp}</p>
        </div>
      </div>
    </Modal>
  );
}
