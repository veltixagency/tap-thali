import { describe, expect, it } from 'vitest';
import { chunk } from '../owner/qr-utils';
import { isIdleExpired, IDLE_LIMIT_MS } from './auth';
import { friendlyError } from './errors';
import { formatRupees, tableUrl } from './format';
import { fitWithin } from './image';
import { t } from './strings';
import { groupSchema, itemSchema, passwordSchema, settingsSchema, slugify } from './validation';

describe('password rules', () => {
  it.each([
    ['short1', t.passwordTooShort],
    ['onlyletterslong', t.passwordNeedsMix],
    ['1234567890123', t.passwordNeedsMix],
  ])('refuses %s', (password, message) => {
    const r = passwordSchema.safeParse({ password, confirm: password });
    expect(r.success).toBe(false);
    expect(r.error?.issues[0].message).toBe(message);
  });
  it('refuses mismatched confirmation', () => {
    const r = passwordSchema.safeParse({ password: 'GoodPass123', confirm: 'GoodPass124' });
    expect(r.error?.issues[0].message).toBe(t.passwordMismatch);
  });
  it('accepts a good password', () => {
    expect(
      passwordSchema.safeParse({ password: 'GoodPass123', confirm: 'GoodPass123' }).success,
    ).toBe(true);
  });
});

describe('item form', () => {
  const base = {
    name: 'Lassi',
    description: '',
    price: '60',
    cost_price: '',
    is_veg: true,
    is_available: true,
  };
  it('turns text into numbers and empty fields into null', () => {
    expect(itemSchema.parse(base)).toEqual({
      name: 'Lassi',
      description: null,
      price: 60,
      cost_price: null,
      is_veg: true,
      is_available: true,
    });
  });
  it('rounds to paise', () => {
    expect(itemSchema.parse({ ...base, price: '99.999' }).price).toBe(100);
  });
  it.each(['-1', 'abc', '200000'])('refuses price %s', (price) => {
    expect(itemSchema.safeParse({ ...base, price }).success).toBe(false);
  });
  it('refuses an empty name', () => {
    expect(itemSchema.safeParse({ ...base, name: '   ' }).success).toBe(false);
  });
});

describe('add-on group', () => {
  it('refuses min > max', () => {
    expect(groupSchema.safeParse({ name: 'Size', min_select: 2, max_select: 1 }).success).toBe(
      false,
    );
  });
});

describe('settings', () => {
  const ok = {
    name: 'Spice Garden',
    upi_id: 'spice@okaxis',
    upi_payee_name: '',
    gst_registered: true,
    gstin: '21abcde1234f1z5',
    tax_percent: '5',
    strict_mode: false,
    geo_radius_m: '150',
  };
  it('accepts valid settings', () => {
    expect(settingsSchema.parse(ok).upi_payee_name).toBeNull();
  });
  it.each([
    ['upi_id', 'not a upi'],
    ['tax_percent', '40'],
    ['gstin', '21ABCDE1234'],
    ['phone', 'call me'],
    ['address', 'abc'],
  ])('refuses bad %s', (key, value) => {
    expect(settingsSchema.safeParse({ ...ok, [key]: value }).success).toBe(false);
  });
  it('cleans the GSTIN to capitals', () => {
    expect(settingsSchema.parse(ok).gstin).toBe('21ABCDE1234F1Z5');
  });
  it('GST registered needs a GSTIN and a rate above 0', () => {
    expect(settingsSchema.safeParse({ ...ok, gstin: '' }).success).toBe(false);
    expect(settingsSchema.safeParse({ ...ok, tax_percent: '0' }).success).toBe(false);
  });
  it('not registered: GST becomes 0 and no GSTIN is saved', () => {
    const v = settingsSchema.parse({ ...ok, gst_registered: false });
    expect(v.tax_percent).toBe(0);
    expect(v.gstin).toBeNull();
  });
});

describe('helpers', () => {
  it('slugify', () => {
    expect(slugify('Paneer Tikka (Half)!')).toBe('paneer-tikka-half');
    expect(slugify('!!!')).toBe('item');
  });
  it('fitWithin keeps the shape and never upscales', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(300, 200)).toEqual({ width: 300, height: 200 });
  });
  it('chunks tables into pages of 6', () => {
    expect(chunk([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 6).map((p) => p.length)).toEqual([6, 4]);
  });
  it('builds the QR link', () => {
    expect(tableUrl('https://order.example.in/', 'abc-123_XYZ')).toBe(
      'https://order.example.in/t/abc-123_XYZ',
    );
  });
  it('formats rupees the Indian way', () => {
    expect(formatRupees(123456.5)).toBe('₹1,23,456.5');
  });
  it('idle timeout after 12 hours', () => {
    const now = Date.now();
    expect(isIdleExpired(now - IDLE_LIMIT_MS - 1, now)).toBe(true);
    expect(isIdleExpired(now - 1000, now)).toBe(false);
    expect(isIdleExpired(0, now)).toBe(false);
  });
});

describe('friendly errors never leak internals', () => {
  it('maps database codes', () => {
    expect(friendlyError({ message: 'TABLE_HAS_OPEN_SESSION' })).toBe(
      'This table has an open bill.',
    );
    expect(friendlyError({ error: 'EMAIL_IN_USE' })).toBe('This email already has a login.');
  });
  it('hides raw SQL', () => {
    const msg = friendlyError({
      message: 'duplicate key value violates unique constraint "x" DETAIL: Key (id)=(1)',
      code: '23505',
    });
    expect(msg).toBe('This already exists.');
    expect(friendlyError({ message: 'syntax error at or near "select"' })).toBe(t.genericError);
  });
  it('recognises a wrong login', () => {
    expect(friendlyError({ message: 'Invalid login credentials' })).toBe(t.wrongLogin);
  });
});
