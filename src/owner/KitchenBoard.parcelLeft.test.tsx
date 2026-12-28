import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Parcel } from '../lib/parcel';
import { t } from '../lib/strings';
import { ToastProvider } from '../ui';

const parcelStatus = vi.fn().mockResolvedValue({});
const parcelBlockPhone = vi.fn().mockResolvedValue({});
vi.mock('../lib/parcel', async (orig) => ({
  ...(await orig<typeof import('../lib/parcel')>()),
  parcelStatus: (id: string, s: string) => parcelStatus(id, s),
  parcelBlockPhone: (id: string, reason: string) => parcelBlockPhone(id, reason),
}));

const { KitchenBoard } = await import('./KitchenBoard');

const PARCEL: Parcel = {
  id: 'parcel-1',
  token_no: 7,
  status: 'open',
  customer_name: 'Ravi',
  paid_total: 0,
  due: 120,
  created_at: new Date().toISOString(),
  ready_at: null,
  pay_mode: 'before',
  rounds: [
    {
      id: 'round-1',
      round_no: 1,
      status: 'accepted',
      note: null,
      subtotal: 120,
      tax_total: 0,
      total: 120,
      reject_reason: null,
      placed_at: new Date().toISOString(),
      paid_at: null,
      items: [],
    },
  ],
  upi: null,
};

function board() {
  const onChanged = vi.fn();
  render(
    <ToastProvider>
      <KitchenBoard
        lane="counter"
        calls={[]}
        billsAsked={[]}
        counterBills={[]}
        onCall={() => undefined}
        onBill={() => undefined}
        orders={[]}
        meta={new Map()}
        cancels={[]}
        kitchen={[]}
        parcels={[PARCEL]}
        now={Date.now()}
        soundOn={false}
        canDecideCancel
        canPay
        onAccept={() => undefined}
        onReject={() => undefined}
        onDetails={() => undefined}
        onCancelAnswer={() => undefined}
        onStartShift={() => undefined}
        onChanged={onChanged}
      />
    </ToastProvider>,
  );
  fireEvent.click(screen.getByRole('button', { name: `${t.takePayment}: P-7` }));
  fireEvent.click(screen.getByRole('button', { name: t.parcelCustomerLeft }));
  return { box: screen.getByTestId('parcel-left-7'), onChanged };
}

describe('parcel customer left without paying', () => {
  beforeEach(() => {
    parcelStatus.mockClear();
    parcelBlockPhone.mockClear();
  });

  it('asks first, with "block this phone" ticked by default', () => {
    const { box } = board();
    expect(parcelStatus).not.toHaveBeenCalled();
    expect((within(box).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  });

  it('closes the parcel and blocks the phone', async () => {
    const { box, onChanged } = board();
    fireEvent.click(within(box).getByRole('button', { name: t.parcelLeftConfirm }));
    await waitFor(() => expect(parcelStatus).toHaveBeenCalledWith('parcel-1', 'closed'));
    await waitFor(() =>
      expect(parcelBlockPhone).toHaveBeenCalledWith('parcel-1', t.parcelCustomerLeft),
    );
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('only closes when the box is unticked', async () => {
    const { box } = board();
    fireEvent.click(within(box).getByRole('checkbox'));
    fireEvent.click(within(box).getByRole('button', { name: t.parcelLeftConfirm }));
    await waitFor(() => expect(parcelStatus).toHaveBeenCalledWith('parcel-1', 'closed'));
    expect(parcelBlockPhone).not.toHaveBeenCalled();
  });

  it('cancel does nothing', () => {
    const { box } = board();
    fireEvent.click(within(box).getByRole('button', { name: t.cancel }));
    expect(parcelStatus).not.toHaveBeenCalled();
    expect(screen.queryByTestId('parcel-left-7')).toBeNull();
  });
});
