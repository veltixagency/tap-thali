import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../lib/strings';
import type { Restaurant } from '../lib/types';
import { ToastProvider } from '../ui';

const setRestaurantFeature = vi.fn();
/** Set to make the next save fail (kept outside vi.fn so the rejection is only seen by the modal). */
let failWith: Error | null = null;
vi.mock('../lib/api', () => ({
  setRestaurantFeature: (...a: unknown[]) => {
    if (failWith) return Promise.reject(failWith);
    return setRestaurantFeature(...a);
  },
}));
const { FeaturesModal } = await import('./FeaturesModal');

const r = { id: 'r1', name: 'Pinky', features: { wifi: false } } as unknown as Restaurant;
const all = { parcel: true, call_waiter: true, wifi: true, reviews: true };

function open() {
  const onChanged = vi.fn();
  render(
    <ToastProvider>
      <FeaturesModal restaurant={r} onClose={() => undefined} onChanged={onChanged} />
    </ToastProvider>,
  );
  return { onChanged };
}

describe('admin feature switches', () => {
  beforeEach(() => {
    setRestaurantFeature.mockReset();
    failWith = null;
  });

  it('shows each switch from the saved flags (missing = on)', () => {
    open();
    expect(screen.getByRole('switch', { name: t.featureParcel }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(screen.getByRole('switch', { name: t.featureWifi }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('one tap saves that switch and tells the page', async () => {
    setRestaurantFeature.mockResolvedValue({ ...all, parcel: false, wifi: false });
    const { onChanged } = open();
    fireEvent.click(screen.getByRole('switch', { name: t.featureParcel }));
    await waitFor(() => expect(setRestaurantFeature).toHaveBeenCalledWith('r1', 'parcel', false));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(screen.getByRole('switch', { name: t.featureParcel }).getAttribute('aria-checked')).toBe(
      'false',
    );
  });

  it('goes back if saving fails', async () => {
    failWith = new Error('NOT_ALLOWED');
    open();
    fireEvent.click(screen.getByRole('switch', { name: t.featureReviews }));
    await waitFor(() =>
      expect(
        screen.getByRole('switch', { name: t.featureReviews }).getAttribute('aria-checked'),
      ).toBe('true'),
    );
  });
});
