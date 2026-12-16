import { describe, expect, it } from 'vitest';
import { billFor, inr, upgradeHint } from './plans';
import type { Plan, PlanPricing } from './types';

const plans: Plan[] = [
  {
    id: 'basic',
    name: 'Basic',
    sort_order: 1,
    price_month: 699,
    price_year: 6990,
    tables_included: 8,
    features: { parcel: false },
  },
  {
    id: 'standard',
    name: 'Standard',
    sort_order: 2,
    price_month: 1199,
    price_year: 11990,
    tables_included: 15,
    features: {},
  },
  {
    id: 'premium',
    name: 'Premium',
    sort_order: 3,
    price_month: 1899,
    price_year: 18990,
    tables_included: 30,
    features: {},
  },
];
const pricing: PlanPricing = { extra_table_month: 69, extra_table_year: 690, setup_fee: 1999 };

describe('plans', () => {
  it('adds extra tables to the plan price', () => {
    expect(billFor(plans[0], pricing, 'monthly', 2)).toMatchObject({
      base: 699,
      extraCost: 138,
      total: 837,
      per: '/mo',
    });
    expect(billFor(plans[0], pricing, 'yearly', 2).total).toBe(6990 + 1380);
  });

  it('suggests the next plan only when it is about the same price', () => {
    expect(upgradeHint(plans[0], plans, pricing, 'monthly', 2)).toBeNull();
    const hint = upgradeHint(plans[0], plans, pricing, 'monthly', 7);
    expect(hint?.next.id).toBe('standard');
    expect(upgradeHint(plans[2], plans, pricing, 'monthly', 20)).toBeNull();
  });

  it('formats rupees the Indian way', () => {
    expect(inr(118990)).toBe('₹1,18,990');
  });
});
