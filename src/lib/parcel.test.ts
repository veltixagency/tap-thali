import { describe, expect, it } from 'vitest';
import { parcelStage, parcelUrl, type Parcel, type ParcelRound } from './parcel';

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
