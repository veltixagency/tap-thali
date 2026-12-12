import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { t } from '../lib/strings';
import { GoogleReviewCard, ReceiptCard } from './ThankYou';

describe('thank-you cards', () => {
  it('Google review button opens the shop link in a new tab', () => {
    render(<GoogleReviewCard url="https://g.page/r/abc123/review" />);
    const a = screen.getByTestId('google-review');
    expect(a.getAttribute('href')).toBe('https://g.page/r/abc123/review');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toContain('noopener');
    expect(screen.getByText(t.googleReviewTitle)).toBeTruthy();
  });

  it('is hidden when the owner set no link or a non-Google link', () => {
    const { container, rerender } = render(<GoogleReviewCard url={null} />);
    expect(container.innerHTML).toBe('');
    rerender(<GoogleReviewCard url="https://evil.example.com/google.com" />);
    expect(container.innerHTML).toBe('');
  });

  it('receipt button downloads, and shows an error if it fails', async () => {
    const ok = vi.fn().mockResolvedValue(undefined);
    const { unmount } = render(<ReceiptCard download={ok} />);
    fireEvent.click(screen.getByTestId('download-receipt'));
    await waitFor(() => expect(ok).toHaveBeenCalledOnce());
    unmount();

    const bad = vi.fn().mockRejectedValue(new Error('x'));
    render(<ReceiptCard download={bad} />);
    fireEvent.click(screen.getByTestId('download-receipt'));
    expect(await screen.findByText(t.receiptFailed)).toBeTruthy();
  });
});
