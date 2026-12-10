import { describe, expect, it } from 'vitest';
import { isGoneStatus, OrderInsertWebhook, pushMessage, safeEqual } from './push';

const ok = {
  type: 'INSERT',
  table: 'orders',
  schema: 'public',
  record: {
    id: '11111111-1111-4111-8111-111111111111',
    restaurant_id: '22222222-2222-4222-8222-222222222222',
    session_id: '33333333-3333-4333-8333-333333333333',
    round_no: 2,
    status: 'pending',
    customer_name: 'Asha',
    note: 'secret note',
  },
};

describe('push-new-order logic', () => {
  it('accepts a real orders INSERT webhook and rejects anything else', () => {
    expect(OrderInsertWebhook.safeParse(ok).success).toBe(true);
    expect(OrderInsertWebhook.safeParse({ ...ok, table: 'payments' }).success).toBe(false);
    expect(OrderInsertWebhook.safeParse({ ...ok, type: 'UPDATE' }).success).toBe(false);
  });

  it('message never contains customer name or note', () => {
    const m = pushMessage(4, 2, 3);
    expect(m.title).toBe('New order · Table 4');
    expect(JSON.stringify(m)).not.toMatch(/Asha|secret/);
  });

  it('secret check', () => {
    expect(safeEqual('abc123', 'abc123')).toBe(true);
    expect(safeEqual('abc123', 'abc124')).toBe(false);
    expect(safeEqual('', '')).toBe(false);
  });

  it('dead subscriptions are recognised', () => {
    expect(isGoneStatus(410)).toBe(true);
    expect(isGoneStatus(201)).toBe(false);
  });
});
