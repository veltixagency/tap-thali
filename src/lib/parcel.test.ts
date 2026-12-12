import { describe, expect, it } from 'vitest';
import {
  parcelCanAddOn,
  parcelCookItems,
  parcelStage,
  parcelUrl,
  type Parcel,
  type ParcelRound,
} from './parcel';

const round = (status: ParcelRound['status'], n = 1): ParcelRound => ({
  id: `r${n}`,
  round_no: n,
  status,
  note: null,
  subtotal: 100,
  tax_total: 5,
  total: 105,
  reject_reason: null,
  placed_at: '2026-12-12T10:00:00Z',
  paid_at: null,
  items: [],
});
const parcel = (status: Parcel['status'], rounds: ParcelRound[]): Parcel => ({
  id: 'p1',
  token_no: 12,
  status,
  customer_name: null,
  paid_total: 0,
  due: 0,
  created_at: '2026-12-12T10:00:00Z',
  ready_at: null,
  rounds,
  upi: null,
});

describe('parcel stage', () => {
  it('walks new → pay → preparing → ready → done', () => {
    expect(parcelStage(parcel('open', [round('pending')]))).toBe('new');
    expect(parcelStage(parcel('open', [round('accepted')]))).toBe('pay');
    expect(parcelStage(parcel('open', [round('paid')]))).toBe('preparing');
    expect(parcelStage(parcel('ready', [round('paid')]))).toBe('ready');
    expect(parcelStage(parcel('handed', [round('paid')]))).toBe('done');
  });
  it('an add-on after payment is "new" again until the owner answers', () => {
    expect(parcelStage(parcel('open', [round('paid', 1), round('pending', 2)]))).toBe('new');
  });
  it('makes the parcel link', () => {
    expect(parcelUrl('https://x.dev/', 'abc')).toBe('https://x.dev/p/abc');
  });
});

describe('parcel: pay at pickup', () => {
  const pickup = (status: Parcel['status'], rounds: ParcelRound[]): Parcel => ({
    ...parcel(status, rounds),
    pay_mode: 'pickup',
  });
  const withItem = (r: ParcelRound, name: string): ParcelRound => ({
    ...r,
    items: [{ id: name, name, qty: 1, unit_price: 100, modifiers: [], line_total: 100 }],
  });
  it('skips "pay": accepted goes straight to preparing, then ready, then done', () => {
    expect(parcelStage(pickup('open', [round('pending')]))).toBe('new');
    expect(parcelStage(pickup('open', [round('accepted')]))).toBe('preparing');
    expect(parcelStage(pickup('ready', [round('accepted')]))).toBe('ready');
    expect(parcelStage(pickup('handed', [round('paid')]))).toBe('done');
  });
  it('the kitchen cooks accepted (unpaid) rounds; pay-first cooks only paid ones', () => {
    const rounds = [withItem(round('accepted', 1), 'Dosa'), withItem(round('pending', 2), 'Tea')];
    expect(parcelCookItems(pickup('open', rounds)).map((i) => i.name)).toEqual(['Dosa']);
    expect(parcelCookItems(parcel('open', rounds)).map((i) => i.name)).toEqual([]);
  });
  it('can add more while it is being prepared, not once it is ready', () => {
    expect(parcelCanAddOn(pickup('open', [round('accepted')]))).toBe(true);
    expect(parcelCanAddOn(pickup('ready', [round('accepted')]))).toBe(false);
    expect(parcelCanAddOn(parcel('open', [round('accepted')]))).toBe(false); // pay first
  });
});
