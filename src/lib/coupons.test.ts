import { describe, expect, it } from 'vitest';
import { cleanCode, couponStatus, offerValueText, previewDiscount, randomCode } from './coupons';

describe('coupons', () => {
  it('works out the same discount as the database', () => {
    const pct = { kind: 'percent' as const, value: 20, max_discount: 100, min_bill: 300 };
    expect(previewDiscount(pct, 440)).toBe(88);
    expect(previewDiscount(pct, 1200)).toBe(100); // capped
    expect(previewDiscount(pct, 299)).toBe(0); // under the minimum bill
    expect(previewDiscount({ kind: 'flat', value: 50, max_discount: null, min_bill: 0 }, 30)).toBe(
      30,
    );
  });

  it('knows when an offer is live', () => {
    const now = Date.parse('2026-12-20T12:00:00Z');
    const base = {
      is_active: true,
      starts_at: '2026-12-19T00:00:00Z',
      ends_at: '2026-12-21T00:00:00Z',
    };
    expect(couponStatus(base, now)).toBe('live');
    expect(couponStatus({ ...base, is_active: false }, now)).toBe('off');
    expect(couponStatus({ ...base, starts_at: '2026-12-20T18:00:00Z' }, now)).toBe('scheduled');
    expect(couponStatus({ ...base, ends_at: '2026-12-20T00:00:00Z' }, now)).toBe('ended');
  });

  it('cleans codes and writes the offer', () => {
    expect(cleanCode(' diwali-20! ')).toBe('DIWALI20');
    expect(randomCode('Diwali')).toMatch(/^[A-Z0-9]{8,15}$/);
    expect(offerValueText({ kind: 'percent', value: 20, max_discount: 200 })).toBe(
      '20% off · up to ₹200',
    );
  });
});
