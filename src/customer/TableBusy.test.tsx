import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../lib/strings';
import { TableBusy } from './TableBusy';

describe('table busy screen', () => {
  it('lets a friend join or new guests call staff', () => {
    const onJoin = vi.fn();
    const onCall = vi.fn();
    render(
      <TableBusy
        finishing={false}
        callOpen={false}
        calling={false}
        onJoin={onJoin}
        onCallStaff={onCall}
      />,
    );
    fireEvent.click(screen.getByText(t.busyJoin));
    fireEvent.click(screen.getByText(t.busyNewGuests));
    expect(onJoin).toHaveBeenCalledOnce();
    expect(onCall).toHaveBeenCalledOnce();
  });

  it('shows "finishing" when the old bill was asked, and staff-coming after a call', () => {
    const { rerender } = render(
      <TableBusy
        finishing
        callOpen={false}
        calling={false}
        onJoin={() => {}}
        onCallStaff={() => {}}
      />,
    );
    expect(screen.getByText(t.busyFinishingTitle)).toBeTruthy();
    rerender(
      <TableBusy finishing callOpen calling={false} onJoin={() => {}} onCallStaff={() => {}} />,
    );
    expect(screen.getByText(t.busyStaffComing)).toBeTruthy();
  });

  it('a phone that already paid here cannot join, only call staff', () => {
    render(
      <TableBusy
        finishing={false}
        paidHere
        callOpen={false}
        calling={false}
        onJoin={() => {}}
        onCallStaff={() => {}}
      />,
    );
    expect(screen.getByText(t.paidHereTitle)).toBeTruthy();
    expect(screen.queryByText(t.busyJoin)).toBeNull();
    expect(screen.getByText(t.busyCallFinishing)).toBeTruthy();
  });

  it('call waiter switched off: asks the guest to tell the counter instead', () => {
    render(<TableBusy finishing={false} callOpen={false} calling={false} onJoin={() => {}} />);
    expect(screen.queryByText(t.busyNewGuests)).toBeNull();
    expect(screen.getByText(t.busyAskStaff)).toBeTruthy();
  });
});
