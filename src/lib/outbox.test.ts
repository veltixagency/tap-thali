import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryStore, Outbox, type OutboxAction } from './outbox';
import { isNetworkError } from './net';

const base = { userId: 'u1', kind: 'decide_order' as const, args: {}, label: 'x' };
const netError = () => Object.assign(new Error('TypeError: Failed to fetch'), { code: '' });

afterEach(() => vi.restoreAllMocks());

describe('owner offline outbox', () => {
  it('keeps actions in order and sends each exactly once', async () => {
    const box = new Outbox(memoryStore());
    await box.add({ ...base, id: 'a1', targetId: 'o1' });
    await box.add({ ...base, id: 'a2', targetId: 'o2' });
    const sent: string[] = [];
    await box.flush('u1', async (a) => {
      sent.push(a.id);
      return 'ok';
    });
    await box.flush('u1', async (a) => {
      sent.push(a.id);
      return 'ok';
    });
    expect(sent).toEqual(['a1', 'a2']);
    expect(box.snapshot()).toEqual([]);
  });

  it('stops at a network error and keeps everything for later (nothing lost, order kept)', async () => {
    const box = new Outbox(memoryStore());
    await box.add({ ...base, id: 'a1', targetId: 'o1' });
    await box.add({ ...base, id: 'a2', targetId: 'o2' });
    const send = vi.fn(async () => {
      throw netError();
    });
    await box.flush('u1', send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(box.snapshot().map((a) => [a.id, a.status])).toEqual([
      ['a1', 'waiting'],
      ['a2', 'waiting'],
    ]);
  });

  it('a refused action moves to "could not sync" and the rest continue', async () => {
    const box = new Outbox(memoryStore());
    await box.add({ ...base, id: 'a1', targetId: 'o1' });
    await box.add({ ...base, id: 'a2', targetId: 'o2' });
    await box.flush('u1', async (a: OutboxAction) =>
      a.id === 'a1' ? { failed: 'Order expired' } : 'ok',
    );
    expect(box.snapshot()).toEqual([
      expect.objectContaining({ id: 'a1', status: 'failed', error: 'Order expired' }),
    ]);
    await box.dismiss('a1');
    expect(box.snapshot()).toEqual([]);
  });

  it('survives a reload: a new Outbox on the same store sees saved actions', async () => {
    const store = memoryStore();
    const first = new Outbox(store);
    await first.add({ ...base, id: 'a1', targetId: 'o1' });
    const second = new Outbox(store);
    await second.ready();
    expect(second.snapshot().map((a) => a.id)).toEqual(['a1']);
  });

  it("never sends another person's actions", async () => {
    const box = new Outbox(memoryStore());
    await box.add({ ...base, id: 'a1', targetId: 'o1', userId: 'someone-else' });
    const send = vi.fn(async () => 'ok' as const);
    await box.flush('u1', send);
    expect(send).not.toHaveBeenCalled();
  });

  it('only real connection problems count as network errors', () => {
    expect(isNetworkError(netError())).toBe(true);
    expect(isNetworkError({ message: 'ORDER_ALREADY_DECIDED', code: 'P0001' })).toBe(false);
  });
});
