/**
 * Plan maths shared by the admin panel and the owner's Tables page.
 * Prices are whole rupees.
 */
import type { BillingCycle, Plan, PlanId, PlanPricing, Restaurant } from './types';

export const PLAN_IDS: PlanId[] = ['basic', 'standard', 'premium', 'repeat'];

/** Where owners ask for more tables or a bigger plan (WhatsApp, digits only, with country code). */
export const SUPPORT_WHATSAPP = '919337805959';

export function inr(n: number): string {
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

export function planOf(r: Pick<Restaurant, 'plan_id'>, plans: Plan[]): Plan | undefined {
  return plans.find((p) => p.id === (r.plan_id ?? 'basic'));
}

export interface Bill {
  base: number;
  extraRate: number;
  extraCost: number;
  total: number;
  /** "/mo" or "/yr" */
  per: string;
}

export function billFor(
  plan: Plan,
  pricing: PlanPricing,
  cycle: BillingCycle,
  extraTables: number,
): Bill {
  const yearly = cycle === 'yearly';
  const base = yearly ? plan.price_year : plan.price_month;
  const extraRate = yearly ? pricing.extra_table_year : pricing.extra_table_month;
  const extraCost = Math.max(0, extraTables) * extraRate;
  return { base, extraRate, extraCost, total: base + extraCost, per: yearly ? '/yr' : '/mo' };
}

/**
 * The next plan up, when its price is close to (or below) what this restaurant pays now
 * — then an upgrade is the better deal. Close = within ~10% of the next plan's price.
 */
export function upgradeHint(
  plan: Plan,
  plans: Plan[],
  pricing: PlanPricing,
  cycle: BillingCycle,
  extraTables: number,
): { next: Plan; nextPrice: number; now: number } | null {
  if (plan.id === 'repeat') return null; // another product, not a smaller ordering plan
  const sorted = plans.filter((p) => p.id !== 'repeat').sort((a, b) => a.sort_order - b.sort_order);
  const i = sorted.findIndex((p) => p.id === plan.id);
  const next = i >= 0 ? sorted[i + 1] : undefined;
  if (!next) return null;
  const now = billFor(plan, pricing, cycle, extraTables).total;
  const nextPrice = billFor(next, pricing, cycle, 0).total;
  if (extraTables > 0 && now >= nextPrice * 0.9) return { next, nextPrice, now };
  return null;
}

/** wa.me link with a ready message from the owner. */
export function whatsAppLink(text: string): string {
  return `https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent(text)}`;
}
