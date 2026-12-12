import { describe, expect, it } from 'vitest';
import type { Bill } from './customer';
import type { Parcel } from './parcel';
import { parcelReceiptData, receiptData } from './receipt';

const bill: Bill = {
  id: 's1',
  status: 'paid',
  bill_no: 12,
  table_number: 4,
  subtotal: 460,
  discount_total: 46,
  tax_total: 20.7,
  round_off: 0.3,
  grand_total: 435,
  paid_at: '2026-12-10T16:11:00Z', // 9:41 pm India time
  closed_at: '2026-12-10T16:11:00Z',
  discounts: [],
  upi: null,
  rounds: [
    {
      id: 'o1',
      round_no: 1,
      status: 'accepted',
      is_mine: true,
      customer_name: null,
      note: null,
      reject_reason: null,
      placed_at: '',
      expires_at: '',
      items: [
        {
          id: 'a',
          name: 'Masala Dosa',
          qty: 1,
          unit_price: 150,
          modifiers: [
            { name: 'Hot', price: 0, qty: 1 },
            { name: 'Extra butter', price: 20, qty: 1 },
          ],
          line_total: 170,
          status: 'active',
        },
        {
          id: 'b',
          name: 'Butter Naan',
          qty: 2,
          unit_price: 40,
          modifiers: [],
          line_total: 80,
          status: 'not_served',
        },
      ],
    },
    {
      id: 'o2',
      round_no: 2,
      status: 'rejected',
      is_mine: true,
      customer_name: null,
      note: null,
      reject_reason: 'Item finished',
      placed_at: '',
      expires_at: '',
      items: [
        {
          id: 'c',
          name: 'Gulab Jamun',
          qty: 1,
          unit_price: 90,
          modifiers: [],
          line_total: 90,
          status: 'active',
        },
      ],
    },
    {
      id: 'o3',
      round_no: 3,
      status: 'accepted',
      is_mine: false,
      customer_name: null,
      note: null,
      reject_reason: null,
      placed_at: '',
      expires_at: '',
      items: [
        {
          id: 'd',
          name: 'Paneer Tikka',
          qty: 1,
          unit_price: 290,
          modifiers: [],
          line_total: 290,
          status: 'active',
        },
      ],
    },
  ],
};
const restaurant = {
  name: 'Spice Garden',
  slug: 'spice-garden',
  logo_url: null,
  brand_color: '#C2410C',
  tax_percent: 5,
};

describe('receipt', () => {
  const d = receiptData(bill, restaurant);
  it('shows only billed items (accepted rounds, served lines), from every phone at the table', () => {
    expect(d.lines.map((l) => `${l.qty} × ${l.name}`)).toEqual([
      '1 × Masala Dosa',
      '1 × Paneer Tikka',
    ]);
    expect(d.lines[0].extras).toBe('Hot, Extra butter');
  });
  it('prints the totals the server calculated, never its own maths', () => {
    expect(d.totals.map((r) => `${r.label}: ${r.value}`)).toEqual([
      'Subtotal: ₹460',
      'Discount: − ₹46',
      'Tax (5%): ₹20.70',
      'Round off: + ₹0.30',
      'Total: ₹435',
    ]);
  });
  it('has restaurant, table, bill number, India date and a clean file name', () => {
    expect(d.restaurant).toBe('Spice Garden');
    expect(d.meta).toBe('Table 4 · Bill #12');
    expect(d.when).toMatch(/10 Dec 2026.*9:41/);
    expect(d.fileName).toBe('receipt-spice-garden-12.png');
  });
});

describe('receipt: dine-in vs parcel', () => {
  it('a table bill is marked DINE-IN with date, time, table and bill boxes', () => {
    const d = receiptData(bill, restaurant);
    expect(d.kind).toBe('table');
    expect(d.badge).toBe('DINE-IN');
    expect(d.token).toBeNull();
    expect(d.info.map((i) => i.label)).toEqual(['Date', 'Time', 'Table', 'Bill']);
    expect(d.info[2].value).toBe('4');
    expect(d.info[3].value).toBe('#12');
  });

  const parcel: Parcel = {
    id: 'p1',
    token_no: 7,
    status: 'handed',
    customer_name: 'Ravi',
    paid_total: 263,
    due: 0,
    created_at: '2026-12-12T09:00:00Z',
    ready_at: '2026-12-12T09:20:00Z',
    handed_at: '2026-12-12T09:25:00Z', // 2:55 pm India time
    pay_mode: 'pickup',
    rounds: [
      {
        id: 'r1',
        round_no: 1,
        status: 'paid',
        note: null,
        subtotal: 200,
        tax_total: 10,
        total: 210,
        reject_reason: null,
        placed_at: '',
        paid_at: '2026-12-12T09:24:00Z',
        items: [
          {
            id: 'i1',
            name: 'Veg Biryani',
            qty: 1,
            unit_price: 180,
            modifiers: [{ name: 'Extra raita', price: 20 }],
            line_total: 200,
          },
        ],
      },
      {
        id: 'r2',
        round_no: 2,
        status: 'rejected',
        note: null,
        subtotal: 90,
        tax_total: 4.5,
        total: 95,
        reject_reason: 'Item finished',
        placed_at: '',
        paid_at: null,
        items: [{ id: 'i2', name: 'Kulfi', qty: 1, unit_price: 90, modifiers: [], line_total: 90 }],
      },
      {
        id: 'r3',
        round_no: 3,
        status: 'paid',
        note: null,
        subtotal: 50,
        tax_total: 2.5,
        total: 53,
        reject_reason: null,
        placed_at: '',
        paid_at: '2026-12-12T09:24:30Z',
        items: [{ id: 'i3', name: 'Chai', qty: 2, unit_price: 25, modifiers: [], line_total: 50 }],
      },
    ],
    upi: null,
  };

  it('a parcel is marked PARCEL with the token big and only paid orders', () => {
    const d = parcelReceiptData(parcel, restaurant);
    expect(d.kind).toBe('parcel');
    expect(d.badge).toBe('PARCEL · TAKEAWAY');
    expect(d.token).toBe(7);
    expect(d.meta).toBe('Token 7');
    expect(d.lines.map((l) => `${l.qty} × ${l.name}`)).toEqual(['1 × Veg Biryani', '2 × Chai']);
    expect(d.lines[0].extras).toBe('Extra raita');
    expect(d.info.map((i) => `${i.label}: ${i.value}`)).toEqual([
      'Date: 12 Dec 2026',
      expect.stringMatching(/^Time: 2:55/),
      'Token: #7',
      'Guest: Ravi',
    ]);
    expect(d.fileName).toBe('receipt-spice-garden-token-7.png');
  });

  it('parcel totals: server subtotal + tax per order, total = server paid_total', () => {
    const d = parcelReceiptData(parcel, restaurant);
    expect(d.totals.map((r) => `${r.label}: ${r.value}`)).toEqual([
      'Subtotal: ₹250',
      'Tax (5%): ₹12.50',
      'Round off: + ₹0.50',
      'Total: ₹263',
    ]);
  });
});
