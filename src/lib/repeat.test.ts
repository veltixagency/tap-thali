import { describe, expect, it } from 'vitest';
import { featureOn } from './features';
import {
  dayMonth,
  guestWhatsApp,
  lastMonths,
  offerDiscount,
  parseAmount,
  repeatUrl,
  reportText,
  whyMessage,
  type DueMessage,
} from './repeat';
import { cleanPhone, isPhone, stampSlots } from './repeat-guest';

describe('repeat guests: switches', () => {
  it('repeat must be given by the admin, ordering is there unless taken away', () => {
    expect(featureOn({}, 'repeat')).toBe(false);
    expect(featureOn(undefined, 'repeat')).toBe(false);
    expect(featureOn({ repeat: true }, 'repeat')).toBe(true);
    expect(featureOn({}, 'ordering')).toBe(true);
    expect(featureOn({ ordering: false }, 'ordering')).toBe(false);
  });
});

describe('repeat guests: money', () => {
  const o = { offer_pct: 10, offer_min_bill: 300, offer_max: 100 };
  it('needs the minimum bill and stops at the maximum', () => {
    expect(offerDiscount(299, o)).toBe(0);
    expect(offerDiscount(300, o)).toBe(30);
    expect(offerDiscount(805, o)).toBe(81);
    expect(offerDiscount(5000, o)).toBe(100);
    expect(offerDiscount(500, { offer_pct: null, offer_min_bill: null, offer_max: null })).toBe(0);
  });
  it('reads what staff type', () => {
    expect(parseAmount('₹1,250.50')).toBe(1250.5);
    expect(parseAmount(' 480 ')).toBe(480);
    for (const bad of ['', '0', '-5', '12a', '1e5', '100001', '4.567']) {
      expect(parseAmount(bad)).toBeNull();
    }
  });
});

describe('repeat guests: phone numbers', () => {
  it('accepts the usual ways to write an Indian number', () => {
    for (const v of ['9812345214', '+91 98123 45214', '098123-45214', '919812345214'])
      expect(cleanPhone(v)).toBe('9812345214');
  });
  it('refuses everything else', () => {
    for (const v of ['12345', '5812345214', '98123452141', ''])
      expect(isPhone(cleanPhone(v))).toBe(false);
  });
  it('makes a WhatsApp link with the text ready', () => {
    expect(guestWhatsApp('9812345214', 'Hi & bye?')).toBe(
      'https://wa.me/919812345214?text=Hi%20%26%20bye%3F',
    );
  });
});

describe('repeat guests: card', () => {
  it('the gift stamp is only a picture: visits needed stay the same', () => {
    const slots = stampSlots({ visits_needed: 5, gift_stamp: true }, 1);
    expect(slots).toHaveLength(7);
    expect(slots.filter((s) => s.done)).toHaveLength(2);
    expect(slots[6]).toMatchObject({ kind: 'free', no: 6 });
    expect(stampSlots({ visits_needed: 5, gift_stamp: false }, 0)[0].done).toBe(false);
  });
});

describe('repeat guests: words', () => {
  it('months, newest first, across the new year', () => {
    expect(lastMonths(3, '2027-01-02').map((m) => m.label)).toEqual([
      'January 2027',
      'December 2026',
      'November 2026',
    ]);
    expect(lastMonths(1, '2027-01-02')[0].id).toBe('2027-01-01');
    expect(dayMonth('2027-01-30')).toBe('30 January');
  });
  it('says why a guest is in the list', () => {
    const m = { kind: 'birthday', on_date: '2027-01-03' } as DueMessage;
    expect(whyMessage(m, '2027-01-03')).toBe('Birthday today');
    expect(whyMessage(m, '2027-01-01')).toBe('Birthday, 3 January');
    expect(whyMessage({ kind: 'missed', days_away: 34 } as DueMessage)).toBe(
      'Not seen for 34 days',
    );
  });
  it('the shared report has totals only', () => {
    const text = reportText('Brew Corner', {
      month: '2026-12-01',
      back_guests: 41,
      back_visits: 52,
      back_sales: 19270,
      new_guests: 36,
      discount: 1640,
      free_items: 5,
      not_confirmed: 3,
      messages: [{ kind: 'missed', sent: 27, back: 6, sales: 2610 }],
    });
    expect(text).toContain('41 (52 visits), sales ₹19,270');
    expect(text).toContain('27 sent, 6 came back');
  });
  it('the card link is short and safe', () => {
    expect(repeatUrl('https://x.test/', 'aB-_12')).toBe('https://x.test/r/aB-_12');
  });
});
