import { beforeEach, describe, expect, it } from 'vitest';
import {
  ticketLabel,
  AUTO_MAX_AGE_MS,
  cancelledTickets,
  dueCancels,
  dueTickets,
  KOT_DEFAULTS,
  markSeen,
  markSent,
  parcelTickets,
  readKotLog,
  readKotSettings,
  tableTicket,
  writeKotLog,
} from './kot';
import type { KitchenRound } from './live';
import type { Parcel, ParcelRound } from './parcel';

const NOW = new Date('2026-12-28T15:00:00Z').getTime();
const iso = (minAgo: number) => new Date(NOW - minAgo * 60_000).toISOString();
const auto = { ...KOT_DEFAULTS, auto: true };

const round = (id: string, minAgo = 1): KitchenRound => ({
  id,
  session_id: 's',
  round_no: 1,
  table_number: 4,
  table_label: null,
  customer_name: 'Riya',
  note: 'Less spicy',
  decided_at: iso(minAgo),
  token_no: 12,
  items: [
    { id: 'i', name: 'Paneer', qty: 2, modifiers: [{ name: 'Extra cheese' }], line_total: 1 },
  ],
});
const pr = (id: string, status: ParcelRound['status']): ParcelRound => ({
  id,
  round_no: 1,
  status,
  note: null,
  subtotal: 1,
  tax_total: 0,
  total: 1,
  reject_reason: null,
  placed_at: iso(2),
  paid_at: status === 'paid' ? iso(1) : null,
  items: [{ id: 'i', name: 'Biryani', qty: 1, unit_price: 1, modifiers: [], line_total: 1 }],
});
const parcel = (pay_mode: 'before' | 'pickup', rounds: ParcelRound[]): Parcel => ({
  id: 'p',
  token_no: 3,
  status: 'open',
  customer_name: 'Aman',
  paid_total: 0,
  due: 0,
  created_at: iso(2),
  ready_at: null,
  pay_mode,
  rounds,
  upi: null,
});

describe('kitchen tickets', () => {
  beforeEach(() => localStorage.clear());

  it('a table ticket has the table, token, add-ons and note', () => {
    expect(tableTicket(round('a'))).toMatchObject({
      place: '4',
      token: 'G-12',
      note: 'Less spicy',
      items: [{ name: 'Paneer', qty: 2, extras: ['Extra cheese'] }],
    });
  });

  it('a pay-first parcel is ticketed only after payment; pay-at-pickup right after accept', () => {
    expect(parcelTickets(parcel('before', [pr('r', 'accepted')]))).toHaveLength(0);
    expect(parcelTickets(parcel('before', [pr('r', 'paid')]))).toHaveLength(1);
    expect(parcelTickets(parcel('pickup', [pr('r', 'accepted')]))).toHaveLength(1);
  });

  it('a pickup parcel is not printed a second time when it is paid later', () => {
    const log = markSent(
      {},
      parcelTickets(parcel('pickup', [pr('r', 'accepted')])).map((x) => x.key),
      NOW,
    );
    expect(
      dueTickets(parcelTickets(parcel('pickup', [pr('r', 'paid')])), log, auto, NOW),
    ).toHaveLength(0);
  });

  it('auto print: off by default, then each order once, oldest first', () => {
    const list = [tableTicket(round('new', 1)), tableTicket(round('old', 5))];
    expect(dueTickets(list, {}, KOT_DEFAULTS, NOW)).toHaveLength(0);
    const due = dueTickets(list, {}, auto, NOW);
    expect(due.map((x) => x.key)).toEqual(['o:old', 'o:new']);
    const log = markSent(
      {},
      due.map((x) => x.key),
      NOW,
    );
    expect(dueTickets(list, log, auto, NOW)).toHaveLength(0);
  });

  it('switching on does not print orders already cooking, but they can still be printed by hand', () => {
    const list = [tableTicket(round('a'))];
    const log = markSeen({}, list, NOW);
    expect(dueTickets(list, log, auto, NOW)).toHaveLength(0);
    expect(log['o:a'].n).toBe(0);
  });

  it('skips very old orders and switched-off kinds', () => {
    const old = tableTicket(round('a', AUTO_MAX_AGE_MS / 60_000 + 1));
    expect(dueTickets([old], {}, auto, NOW)).toHaveLength(0);
    expect(dueTickets([tableTicket(round('b'))], {}, { ...auto, table: false }, NOW)).toHaveLength(
      0,
    );
  });

  it('a CANCELLED ticket prints once, and only if this device sent the first ticket', () => {
    const cancels = cancelledTickets({
      kitchen_cancelled: [
        {
          id: 'a',
          round_no: 1,
          token_no: 12,
          table_number: 4,
          table_label: null,
          customer_name: 'Riya',
          at: iso(0),
          items: [{ name: 'Paneer', qty: 2 }],
        },
      ],
    });
    expect(dueCancels(cancels, {}, auto)).toHaveLength(0);
    expect(dueCancels(cancels, markSeen({}, [tableTicket(round('a'))], NOW), auto)).toEqual([]);
    const sent = markSent({}, ['o:a'], NOW);
    expect(dueCancels(cancels, sent, auto)).toHaveLength(1);
    expect(dueCancels(cancels, markSent(sent, ['x:a'], NOW), auto)).toHaveLength(0);
  });

  it('remembers on this device, forgets after 3 days, survives broken data', () => {
    writeKotLog('r1', markSent({}, ['o:a'], NOW), NOW);
    expect(readKotLog('r1')['o:a'].n).toBe(1);
    expect(writeKotLog('r1', readKotLog('r1'), NOW + 4 * 24 * 3600_000)).toEqual({});
    localStorage.setItem('to.kot.settings.r1', '{"paper":999,"copies":50,"auto":"yes"}');
    expect(readKotSettings('r1')).toEqual(KOT_DEFAULTS);
  });
});

describe('table name on the ticket', () => {
  it('leaves out a name that only repeats the number', () => {
    for (const same of ['table 1', 'Table 01', 'TABLE no. 1', '1', '  ', null])
      expect(ticketLabel(same, 1)).toBeNull();
    expect(ticketLabel('Terrace', 1)).toBe('Terrace');
    expect(ticketLabel('Table 12', 1)).toBe('Table 12');
  });
});
