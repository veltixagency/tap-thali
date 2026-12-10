import { describe, expect, it } from 'vitest';
import type { Bill } from './customer';
import { receiptData } from './receipt';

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
