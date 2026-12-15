import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LiveTable } from '../lib/live';
import { t } from '../lib/strings';
import { ToastProvider } from '../ui';

const setAcceptingOrders = vi.fn().mockResolvedValue({});
const setParcelAccepting = vi.fn().mockResolvedValue({});
const setTablesOrdering = vi.fn().mockResolvedValue({});
vi.mock('../lib/api', () => ({
  setAcceptingOrders: (open: boolean) => setAcceptingOrders(open),
  setParcelAccepting: (open: boolean) => setParcelAccepting(open),
  setTablesOrdering: (ids: string[] | null, off: boolean) => setTablesOrdering(ids, off),
}));

const { ShopSwitchSheet } = await import('./ShopSwitch');

const TABLES = [
  { id: 'a', number: 1, session: null },
  { id: 'b', number: 2, session: null },
] as unknown as LiveTable[];

function sheet(
  accepting: boolean,
  parcelAccepting: boolean,
  offTables: string[] = [],
  parcelFeature = true,
) {
  const onChanged = vi.fn();
  const onParcelChanged = vi.fn();
  render(
    <ToastProvider>
      <ShopSwitchSheet
        open
        accepting={accepting}
        parcelAccepting={parcelAccepting}
        hasParcelQr
        parcelFeature={parcelFeature}
        tables={TABLES}
        offTables={offTables}
        onClose={() => undefined}
        onChanged={onChanged}
        onParcelChanged={onParcelChanged}
      />
    </ToastProvider>,
  );
  return { onChanged, onParcelChanged };
}

describe('ordering popup: tables + a small parcel switch', () => {
  beforeEach(() => {
    setAcceptingOrders.mockClear();
    setParcelAccepting.mockClear();
    setTablesOrdering.mockClear();
  });

  it('has no big table/parcel cards any more', () => {
    sheet(true, true);
    expect(screen.queryByTestId('lane-tables')).toBeNull();
    expect(screen.queryByTestId('lane-parcel')).toBeNull();
    expect(screen.getByText(t.tablesSwitchTitle)).toBeTruthy();
    expect(screen.getByTestId('parcel-switch')).toBeTruthy();
  });

  it('one tap closes parcel orders only', async () => {
    const { onParcelChanged } = sheet(true, true);
    fireEvent.click(
      within(screen.getByTestId('parcel-switch')).getByRole('button', { name: t.closeParcel }),
    );
    await waitFor(() => expect(setParcelAccepting).toHaveBeenCalledWith(false));
    expect(setAcceptingOrders).not.toHaveBeenCalled();
    expect(setTablesOrdering).not.toHaveBeenCalled();
    await waitFor(() => expect(onParcelChanged).toHaveBeenCalledWith(false));
  });

  it('one tap opens parcel orders again', async () => {
    sheet(true, false);
    fireEvent.click(screen.getByRole('button', { name: t.openParcel }));
    await waitFor(() => expect(setParcelAccepting).toHaveBeenCalledWith(true));
  });

  it('close all tables switches every table off', async () => {
    const { onChanged } = sheet(true, true);
    fireEvent.click(screen.getByRole('button', { name: t.closeAllTables }));
    await waitFor(() => expect(setTablesOrdering).toHaveBeenCalledWith(null, true));
    expect(setParcelAccepting).not.toHaveBeenCalled();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('tapping an off table turns it on', async () => {
    sheet(true, true, ['a']);
    fireEvent.click(screen.getByRole('button', { name: /^1/ }));
    await waitFor(() => expect(setTablesOrdering).toHaveBeenCalledWith(['a'], false));
    expect(setAcceptingOrders).not.toHaveBeenCalled();
  });

  it('opening tables also lifts the old whole-shop switch', async () => {
    sheet(false, true);
    fireEvent.click(screen.getByRole('button', { name: t.openAllTables }));
    await waitFor(() => expect(setAcceptingOrders).toHaveBeenCalledWith(true));
    await waitFor(() => expect(setTablesOrdering).toHaveBeenCalledWith(null, false));
  });

  it('parcel switched off by admin: no parcel row at all', () => {
    sheet(true, true, [], false);
    expect(screen.queryByTestId('parcel-switch')).toBeNull();
    expect(screen.getByText(t.tablesSwitchTitle)).toBeTruthy();
  });
});
