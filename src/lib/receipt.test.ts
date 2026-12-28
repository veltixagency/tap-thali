import { describe, expect, it } from 'vitest';
import type { Bill } from './customer';
import type { InvoiceInfo } from './gst';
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
const invoice: InvoiceInfo = {
  no: 'SPI/26-27/000149',
  at: '2026-12-10T16:11:00Z',
  gst: true,
  gstin: '21ABCDE1234F1Z5',
  rate: 5,
  state_code: '21',
  cgst: 10.35,
  sgst: 10.35,
  sac: '996331',
  address: 'Shop 4, Saheed Nagar',
  phone: '+91 93378 05959',
  payments: [
    { method: 'cash', amount: 35 },
    { method: 'upi', amount: 400 },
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
      'Subtotal (2 items): ₹460.00',
      'Discount: − ₹46.00',
      'Taxable value: ₹414.00',
      'CGST @ 2.5%: ₹10.35',
      'SGST @ 2.5%: ₹10.35',
      'Round off: + ₹0.30',
    ]);
    expect(d.total).toEqual({ value: '₹435', sub: 'Incl. GST ₹20.70' });
    expect(d.words).toBe('Rupees Four Hundred Thirty Five only');
  });
  it('is a TAX INVOICE with GSTIN, invoice number, place of supply and GST summary', () => {
    const g = receiptData({ ...bill, invoice }, restaurant);
    expect(g.title).toBe('TAX INVOICE');
    expect(g.gstin).toBe('21ABCDE1234F1Z5');
    expect(g.contact).toBe('Shop 4, Saheed Nagar · +91 93378 05959');
    expect(g.info[0]).toEqual({ label: 'Invoice no.', value: 'SPI/26-27/000149' });
    expect(g.info[3]).toEqual({ label: 'Place of supply', value: 'Odisha (21)' });
    expect(g.gstSummary?.total).toBe('₹20.70');
    expect(g.payments.map((p) => `${p.label} ${p.value}`)).toEqual(['UPI ₹400.00', 'Cash ₹35.00']);
    expect(g.hero.paid).toBe('✓ PAID');
  });
  it('a shop without GST prints a plain BILL with no tax lines', () => {
    const plain = receiptData(
      {
        ...bill,
        tax_total: 0,
        round_off: 0,
        grand_total: 414,
        invoice: { ...invoice, gst: false, gstin: null, rate: 0, cgst: 0, sgst: 0, payments: [] },
      },
      restaurant,
    );
    expect(plain.title).toBe('BILL');
    expect(plain.gstin).toBeNull();
    expect(plain.totals.some((r) => r.label.startsWith('CGST'))).toBe(false);
    expect(plain.gstSummary).toBeNull();
    expect(plain.total.sub).toBe('No GST charged');
  });
  it('has restaurant, table, bill number, India date and a clean file name', () => {
    expect(d.restaurant).toBe('Spice Garden');
    expect(d.meta).toBe('Table 4 · Bill #12');
    expect(d.when).toMatch(/10 Dec 2026.*9:41/);
    expect(d.fileName).toBe('receipt-spice-garden-12.png');
  });
});

describe('receipt: dine-in vs parcel', () => {
  it('a table bill is marked DINE-IN with the table number big and items by round', () => {
    const d = receiptData(bill, restaurant);
    expect(d.kind).toBe('table');
    expect(d.badge).toBe('DINE-IN');
    expect(d.token).toBeNull();
    expect(d.hero.value).toBe('4');
    expect(d.hero.side).toBe('Bill #12');
    expect(d.groups.map((g) => g.title?.split(' · ')[0])).toEqual(['Round 1', 'Round 2']);
    expect(d.info.map((i) => i.label)).toEqual([
      'Invoice no.',
      'Date & time',
      'Order type',
      'Payment',
    ]);
    expect(d.info[0].value).toBe('#12');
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
    expect(d.hero.value).toBe('P-7');
    expect(d.hero.side).toBe('Ravi');
    expect(d.lines.map((l) => `${l.qty} × ${l.name}`)).toEqual(['1 × Veg Biryani', '2 × Chai']);
    expect(d.lines[0].extras).toBe('Extra raita');
    expect(d.lines[1].rate).toBe(25);
    expect(d.info.map((i) => `${i.label}: ${i.value}`)).toEqual([
      'Invoice no.: P-7',
      expect.stringMatching(/^Date & time: 12 Dec 2026.*2:54/),
      'Order type: Takeaway (parcel)',
      'Payment: —',
    ]);
    expect(d.fileName).toBe('receipt-spice-garden-token-7.png');
  });

  it('parcel totals: server subtotal + tax per order, total = server paid_total', () => {
    const d = parcelReceiptData(parcel, restaurant);
    expect(d.totals.map((r) => `${r.label}: ${r.value}`)).toEqual([
      'Taxable value (2 items): ₹250.00',
      'CGST @ 2.5%: ₹6.25',
      'SGST @ 2.5%: ₹6.25',
      'Round off: + ₹0.50',
    ]);
    expect(d.total.value).toBe('₹263');
  });
});

describe('own bill per guest', () => {
  it('prints the guest name and token(s) on a table receipt', () => {
    const mine: Bill = {
      ...bill,
      rounds: bill.rounds.map((r) => ({ ...r, customer_name: 'Riya', token_no: 12 })),
    };
    const info = receiptData(mine, {
      name: 'Spice',
      slug: 's',
      logo_url: null,
      brand_color: '#000000',
      tax_percent: 5,
    }).info;
    expect(info).toContainEqual({ label: 'Guest', value: 'Riya' });
    expect(info.find((r) => r.label === 'Token')?.value).toContain('G-12');
  });
});
