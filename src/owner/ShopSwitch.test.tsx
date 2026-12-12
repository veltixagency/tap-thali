import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../lib/strings';
import { ToastProvider } from '../ui';

const setAcceptingOrders = vi.fn().mockResolvedValue({});
const setParcelAccepting = vi.fn().mockResolvedValue({});
vi.mock('../lib/api', () => ({
  setAcceptingOrders: (open: boolean) => setAcceptingOrders(open),
  setParcelAccepting: (open: boolean) => setParcelAccepting(open),
  setTablesOrdering: vi.fn(),
}));

const { ShopSwitchSheet } = await import('./ShopSwitch');

function sheet(accepting: boolean, parcelAccepting: boolean) {
  const onChanged = vi.fn();
  const onParcelChanged = vi.fn();
  render(
    <ToastProvider>
      <ShopSwitchSheet
        open
        accepting={accepting}
        parcelAccepting={parcelAccepting}
        hasParcelQr
        tables={[]}
        offTables={[]}
        onClose={() => undefined}
        onChanged={onChanged}
        onParcelChanged={onParcelChanged}
      />
    </ToastProvider>,
  );
  return { onChanged, onParcelChanged };
}

describe('ordering switches: tables and parcel are separate', () => {
  beforeEach(() => {
    setAcceptingOrders.mockClear();
    setParcelAccepting.mockClear();
  });

  it('one tap closes table orders only', async () => {
    const { onChanged } = sheet(true, true);
    fireEvent.click(
      within(screen.getByTestId('lane-tables')).getByRole('button', { name: t.closeTables }),
    );
    await waitFor(() => expect(setAcceptingOrders).toHaveBeenCalledWith(false));
    expect(setParcelAccepting).not.toHaveBeenCalled();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('one tap closes parcel orders only', async () => {
    const { onParcelChanged } = sheet(true, true);
    fireEvent.click(
      within(screen.getByTestId('lane-parcel')).getByRole('button', { name: t.closeParcel }),
    );
    await waitFor(() => expect(setParcelAccepting).toHaveBeenCalledWith(false));
    expect(setAcceptingOrders).not.toHaveBeenCalled();
    await waitFor(() => expect(onParcelChanged).toHaveBeenCalledWith(false));
  });

  it('shows OFF and one tap opens each again', async () => {
    sheet(false, false);
    expect(within(screen.getByTestId('lane-tables')).getByText(t.laneOff)).toBeTruthy();
    expect(within(screen.getByTestId('lane-parcel')).getByText(t.laneOff)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: t.openTables }));
    await waitFor(() => expect(setAcceptingOrders).toHaveBeenCalledWith(true));
    fireEvent.click(screen.getByRole('button', { name: t.openParcel }));
    await waitFor(() => expect(setParcelAccepting).toHaveBeenCalledWith(true));
  });
});
