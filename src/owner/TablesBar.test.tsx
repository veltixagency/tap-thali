import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveBill, LiveTable } from '../lib/live';
import { ToastProvider } from '../ui';

const setTablesOrdering = vi.fn().mockResolvedValue({});
const setAcceptingOrders = vi.fn().mockResolvedValue({});
vi.mock('../lib/api', () => ({
  setTablesOrdering: (ids: string[] | null, off: boolean) => setTablesOrdering(ids, off),
  setAcceptingOrders: (open: boolean) => setAcceptingOrders(open),
  setParcelAccepting: vi.fn(),
}));
const { TablesBar, tileFor } = await import('./TablesBar');

const bill = (over: Partial<LiveBill> = {}): LiveBill => ({
  id: 'b',
  status: 'open',
  bill_no: 1,
  grand_total: 100,
  opened_at: '',
  pending_count: 0,
  accepted_count: 1,
  ...over,
});
const table = (n: number, sessions: LiveBill[] = []): LiveTable => ({
  id: `t${n}`,
  number: n,
  label: null,
  is_open: false,
  session: sessions[0] ?? null,
  sessions,
});

function bar(accepting: boolean, offTables: string[] = []) {
  const onChanged = vi.fn().mockResolvedValue(undefined);
  const onOpen = vi.fn();
  render(
    <ToastProvider>
      <TablesBar
        tables={[table(1), table(2, [bill()])]}
        offTables={offTables}
        accepting={accepting}
        strict={false}
        calling={new Map()}
        waiting={new Set()}
        onOpen={onOpen}
        onSeat={() => undefined}
        onChanged={onChanged}
      />
    </ToastProvider>,
  );
  return { onChanged, onOpen };
}

describe('tables bar', () => {
  beforeEach(() => {
    setTablesOrdering.mockClear();
    setAcceptingOrders.mockClear();
  });

  it('a tile shows the most important thing: call, then new order, then bill, then guests', () => {
    const two = [bill({ status: 'bill_requested' }), bill({ pending_count: 1, grand_total: 50 })];
    const opts = { on: true, strict: false };
    expect(tileFor(table(1, two), { ...opts, call: 'water' }).look).toBe('call');
    expect(tileFor(table(1, two), opts)).toMatchObject({
      look: 'fresh',
      top: '2 guests',
      sub: '1 new order',
    });
    expect(tileFor(table(1, [two[0], bill()]), opts)).toMatchObject({ look: 'bill', sub: '₹200' });
    expect(tileFor(table(1, [bill()]), opts)).toMatchObject({ look: 'busy', top: '1 guest' });
    // switched off, but the guests who are eating still show
    expect(tileFor(table(1, [bill()]), { ...opts, on: false }).look).toBe('busy');
    expect(tileFor(table(1), { ...opts, on: false }).look).toBe('off');
    expect(tileFor(table(1), { ...opts, strict: true }).tapOpens).toBe(true);
  });

  it('switches one table off without opening it', async () => {
    const { onChanged, onOpen } = bar(true);
    fireEvent.click(screen.getByRole('switch', { name: 'Take orders on table 1' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(setTablesOrdering).toHaveBeenCalledWith(['t1'], true);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('turning a table on also lifts the whole-shop switch', async () => {
    const { onChanged } = bar(false);
    fireEvent.click(screen.getByRole('switch', { name: 'Take orders on table 2' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(setAcceptingOrders).toHaveBeenCalledWith(true);
    expect(setTablesOrdering).toHaveBeenCalledWith(['t2'], false);
  });

  it('Close all and Open all use one request', async () => {
    const { onChanged } = bar(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close all' }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(setTablesOrdering).toHaveBeenCalledWith(null, true);
  });
});
