import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { r } from '../lib/strings-repeat';

const openRepeat = vi.fn();
const joinRepeat = vi.fn();
vi.mock('../lib/repeat-guest', async (original) => ({
  ...(await original<typeof import('../lib/repeat-guest')>()),
  openRepeat: (...a: unknown[]) => openRepeat(...a),
  joinRepeat: (...a: unknown[]) => joinRepeat(...a),
}));
const { RepeatPage } = await import('./RepeatPage');

const base = {
  state: 'ok',
  restaurant: { name: 'Brew Corner', logo_url: null },
  table_number: 4,
  rules: {
    offer_on: true,
    offer_pct: 10,
    offer_min_bill: 300,
    offer_max: 100,
    offer_days: 30,
    stamps_on: true,
    visits_needed: 5,
    gift_stamp: true,
    rewards: [{ id: 'w1', name: 'Cold Coffee', price: 120 }],
  },
  card: null,
  visit: null,
};
function open() {
  render(
    <MemoryRouter initialEntries={['/r/abc12345']}>
      <Routes>
        <Route path="/r/:token" element={<RepeatPage />} />
        <Route path="/t/:qrToken" element={<p>MENU</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('guest offer page', () => {
  beforeEach(() => {
    openRepeat.mockReset();
    joinRepeat.mockReset();
  });

  it('asks plainly: conditions shown, no box ticked for the guest', async () => {
    openRepeat.mockResolvedValue(base);
    open();
    await screen.findByText('10% off your next visit');
    expect(screen.getByText(/On bills above ₹300, up to ₹100 off, for 30 days/)).toBeTruthy();
    for (const box of screen.getAllByRole('checkbox'))
      expect((box as HTMLInputElement).checked).toBe(false);
  });

  it('sends nothing until 18+ is confirmed, and joins without offers', async () => {
    openRepeat.mockResolvedValue(base);
    joinRepeat.mockResolvedValue({
      ...base,
      visit: { id: 'v', code: 'T4-82', expires_at: new Date(Date.now() + 9e5).toISOString() },
    });
    open();
    fireEvent.change(await screen.findByLabelText(r.name), { target: { value: 'Riya' } });
    fireEvent.change(screen.getByLabelText(r.phone), { target: { value: '98123 45214' } });
    fireEvent.click(screen.getByRole('button', { name: r.startCard }));
    await screen.findByRole('alert');
    expect(joinRepeat).not.toHaveBeenCalled();
    fireEvent.click(screen.getByLabelText(r.adult));
    fireEvent.click(screen.getByRole('button', { name: r.startCard }));
    await waitFor(() => expect(screen.getByTestId('counter-code').textContent).toBe('T4-82'));
    expect(joinRepeat).toHaveBeenCalledWith(
      'abc12345',
      expect.objectContaining({ phone: '9812345214', wantsOffers: false, adult: true, day: null }),
    );
  });

  it('opens the menu when this restaurant takes orders', async () => {
    openRepeat.mockResolvedValue({ state: 'menu', menu_token: 'demo' });
    open();
    expect(await screen.findByText('MENU')).toBeTruthy();
  });
});
