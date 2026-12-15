import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { t } from '../lib/strings';
import { GstCard } from './GstCard';

function Harness({ start = false }: { start?: boolean }) {
  const [reg, setReg] = useState(start);
  const [gstin, setGstin] = useState('');
  const [rate, setRate] = useState('0');
  return (
    <GstCard
      registered={reg}
      gstin={gstin}
      rate={rate}
      errors={{}}
      onRegistered={(v) => {
        setReg(v);
        if (v) setRate('5');
      }}
      onGstin={setGstin}
      onRate={setRate}
    />
  );
}

describe('Settings: GST on bill', () => {
  it('not registered: only the switch and a clear note', () => {
    render(<Harness />);
    expect(screen.getByText(t.gstOffNote)).toBeTruthy();
    expect(screen.queryByLabelText(t.gstin)).toBeNull();
  });

  it('registered: GSTIN with state check, rate chips and a ₹100 preview', () => {
    render(<Harness />);
    fireEvent.click(screen.getByRole('switch', { name: t.gstRegistered }));
    fireEvent.change(screen.getByLabelText(t.gstin), { target: { value: '21abcde1234f1z5' } });
    expect(screen.getByText(/Odisha \(21\)/)).toBeTruthy();
    expect(screen.getByRole('button', { name: '5%' }).getAttribute('aria-pressed')).toBe('true');
    const preview = screen.getByTestId('gst-preview');
    expect(preview.textContent).toContain('CGST @ 2.5%');
    expect(preview.textContent).toContain('₹105.00');
    fireEvent.click(screen.getByRole('button', { name: '18%' }));
    expect(screen.getByTestId('gst-preview').textContent).toContain('₹118.00');
  });

  it('"Other" lets the owner type any rate', () => {
    render(<Harness start />);
    fireEvent.click(screen.getByRole('button', { name: t.gstOther }));
    fireEvent.change(screen.getByLabelText(t.gstOtherRate), { target: { value: '3' } });
    expect(screen.getByTestId('gst-preview').textContent).toContain('₹103.00');
  });
});
