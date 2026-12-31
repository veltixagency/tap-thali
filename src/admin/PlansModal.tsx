import { useState } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { FEATURE_INFO, FEATURE_KEYS, featureOn, type FeatureKey } from '../lib/features';
import { r } from '../lib/strings-repeat';
import { t } from '../lib/strings';
import type { Plan, PlanPricing, Restaurant } from '../lib/types';
import { Button, Input, Modal, Toggle, useToast } from '../ui';

const PLAN_BORDER: Record<Plan['id'], string> = {
  basic: 'border-t-[#2E9E5B]',
  standard: 'border-t-[#FF7A1A]',
  premium: 'border-t-[#6D28D9]',
  repeat: 'border-t-[#0D7A5A]',
};

/** Ordering plans: its parts + Repeat guests as an extra. */
const EDIT_KEYS: FeatureKey[] = [...FEATURE_KEYS, 'repeat'];

function toInt(v: string): number {
  const n = Number(v.replace(/[^\d]/g, ''));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Admin → Plans & prices. Edit each plan's prices, tables and features, and the
 * prices that are the same for every plan. Each Save applies at once to every
 * restaurant on that plan (tables made / switched off, features shown / hidden).
 */
export function PlansModal({
  plans,
  pricing,
  restaurants,
  onClose,
  onChanged,
}: {
  plans: Plan[];
  pricing: PlanPricing;
  restaurants: Restaurant[];
  onClose: () => void;
  onChanged: () => void;
}) {
  return (
    <Modal open onClose={onClose} title={t.plansTitle}>
      <div className="flex flex-col gap-4">
        <p className="m-0 text-sm text-[#5B6072]">{t.plansHelp}</p>
        {plans.map((p) => (
          <PlanEditor
            key={p.id}
            plan={p}
            count={restaurants.filter((r) => (r.plan_id ?? 'basic') === p.id).length}
            onSaved={onChanged}
          />
        ))}
        <PricingEditor pricing={pricing} onSaved={onChanged} />
      </div>
    </Modal>
  );
}

function PlanEditor({ plan, count, onSaved }: { plan: Plan; count: number; onSaved: () => void }) {
  const toast = useToast();
  const [month, setMonth] = useState(String(plan.price_month));
  const [year, setYear] = useState(String(plan.price_year));
  const [tables, setTables] = useState(String(plan.tables_included));
  const [on, setOn] = useState<Record<FeatureKey, boolean>>(
    () =>
      Object.fromEntries(EDIT_KEYS.map((k) => [k, featureOn(plan.features, k)])) as Record<
        FeatureKey,
        boolean
      >,
  );
  const [busy, setBusy] = useState(false);

  async function save() {
    const tablesN = toInt(tables);
    if (tablesN < 1 || tablesN > 200) {
      toast.show(friendlyError('INPUT_INVALID'), 'error');
      return;
    }
    setBusy(true);
    try {
      await api.adminSavePlan({
        ...plan,
        price_month: toInt(month),
        price_year: toInt(year),
        tables_included: tablesN,
        features: Object.fromEntries(EDIT_KEYS.map((k) => [k, on[k]])),
      });
      toast.show(`${plan.name} · ${t.saved}`);
      onSaved();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={`flex flex-col gap-3 rounded-[20px] border border-t-[6px] border-[#EFE9DD] bg-white p-4 ${PLAN_BORDER[plan.id]}`}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="m-0 text-xl font-black">{plan.name}</h3>
        <span className="text-xs font-bold text-[#5B6072]">
          {count} {t.plansRestaurantsOn}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Input
          label={t.plansPriceMonth}
          inputMode="numeric"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
        />
        <Input
          label={t.plansPriceYear}
          inputMode="numeric"
          value={year}
          onChange={(e) => setYear(e.target.value)}
        />
        <Input
          label={t.plansTablesIncluded}
          inputMode="numeric"
          value={tables}
          onChange={(e) => setTables(e.target.value)}
        />
      </div>
      {plan.id === 'repeat' ? (
        <p className="m-0 text-sm text-[#5B6072]">{r.featureRepeatHelp}</p>
      ) : (
        <div className="flex flex-col gap-1">
          <span className="text-xs font-black tracking-[0.06em] text-[#5B6072] uppercase">
            {t.plansFeatures}
          </span>
          <ul className="m-0 grid list-none grid-cols-1 gap-x-4 p-0 sm:grid-cols-2">
            {EDIT_KEYS.map((k) => (
              <li key={k}>
                <Toggle
                  label={FEATURE_INFO[k].label}
                  checked={on[k]}
                  disabled={busy}
                  onChange={(v) => setOn({ ...on, [k]: v })}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      <Button onClick={() => void save()} loading={busy}>
        {t.plansSave} {plan.name}
      </Button>
    </section>
  );
}

function PricingEditor({ pricing, onSaved }: { pricing: PlanPricing; onSaved: () => void }) {
  const toast = useToast();
  const [m, setM] = useState(String(pricing.extra_table_month));
  const [y, setY] = useState(String(pricing.extra_table_year));
  const [fee, setFee] = useState(String(pricing.setup_fee));
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    try {
      await api.adminSavePlanPricing({
        extra_table_month: toInt(m),
        extra_table_year: toInt(y),
        setup_fee: toInt(fee),
      });
      toast.show(t.saved);
      onSaved();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-[20px] border border-[#EFE9DD] bg-[#FAF7F1] p-4">
      <h3 className="m-0 text-lg font-black">{t.plansCommon}</h3>
      <div className="grid grid-cols-3 gap-2">
        <Input
          label={t.plansExtraMonth}
          inputMode="numeric"
          value={m}
          onChange={(e) => setM(e.target.value)}
        />
        <Input
          label={t.plansExtraYear}
          inputMode="numeric"
          value={y}
          onChange={(e) => setY(e.target.value)}
        />
        <Input
          label={t.plansSetupFee}
          inputMode="numeric"
          value={fee}
          onChange={(e) => setFee(e.target.value)}
        />
      </div>
      <Button variant="secondary" onClick={() => void save()} loading={busy}>
        {t.plansSave}
      </Button>
    </section>
  );
}
