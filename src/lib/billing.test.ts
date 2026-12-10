import { describe, expect, it } from 'vitest';
import { addDays, csvCell, historyCsv, istDate, toCsv, upiLink } from './billing';

describe('UPI link', () => {
  it('has payee, exact amount in rupees, INR and the note', () => {
    const link = upiLink('spicegarden@okaxis', 'Spice Garden', 399, 'Table 4 - Bill #12');
    expect(link.startsWith('upi://pay?')).toBe(true);
    const q = new URLSearchParams(link.split('?')[1]);
    expect(q.get('pa')).toBe('spicegarden@okaxis');
    expect(q.get('pn')).toBe('Spice Garden');
    expect(q.get('am')).toBe('399.00');
    expect(q.get('cu')).toBe('INR');
    expect(q.get('tn')).toBe('Table 4 - Bill #12');
    expect(link).not.toContain('+'); // spaces as %20, some UPI apps break on +
  });
});

describe('CSV export', () => {
  it.each(['=1+1', '+91 98', '-5', '@SUM(A1)', '\tcmd'])('neutralises formula cell %s', (v) => {
    expect(csvCell(v).replace(/^"/, '').startsWith("'")).toBe(true);
  });
  it('quotes commas, quotes and new lines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell(399)).toBe('399');
    expect(csvCell(null)).toBe('');
  });
  it('starts with a BOM so Excel shows ₹ and Hindi correctly', () => {
    expect(toCsv([['x']]).charCodeAt(0)).toBe(0xfeff);
  });
  it('a malicious close note is exported safely', () => {
    const csv = historyCsv([
      {
        id: '1',
        bill_no: 7,
        table_number: 2,
        status: 'unpaid_closed',
        subtotal: 100,
        discount_total: 0,
        tax_total: 5,
        round_off: 0,
        grand_total: 105,
        opened_at: '2026-12-09T14:00:00Z',
        closed_at: '2026-12-09T15:00:00Z',
        paid_at: null,
        close_note: '=HYPERLINK("http://evil")',
        methods: null,
        item_count: 1,
      },
    ]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
  });
});

describe('India dates', () => {
  it('11:59 PM and 12:01 AM IST fall on different days', () => {
    expect(istDate(new Date('2026-12-09T18:29:00Z'))).toBe('2026-12-09');
    expect(istDate(new Date('2026-12-09T18:31:00Z'))).toBe('2026-12-10');
    expect(addDays('2026-12-01', -1)).toBe('2026-11-30');
  });
});
