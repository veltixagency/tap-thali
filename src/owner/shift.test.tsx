import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { t } from '../lib/strings';
import { ShiftProvider, useShift } from './shift';

function Probe() {
  const { shiftOn, startShift, endShift } = useShift();
  return (
    <div>
      <span data-testid="state">{shiftOn ? 'on' : 'off'}</span>
      <button onClick={() => void startShift()}>start</button>
      <button onClick={endShift}>end</button>
    </div>
  );
}

const ui = () => (
  <MemoryRouter initialEntries={['/owner']}>
    <ShiftProvider restaurantId="r1">
      <Probe />
    </ShiftProvider>
  </MemoryRouter>
);

describe('shift stays on', () => {
  afterEach(() => localStorage.clear());

  it('is remembered after a reload and resumes on the first tap', async () => {
    const first = render(ui());
    fireEvent.click(screen.getByText('start'));
    expect(await screen.findByText('on')).toBeTruthy();
    first.unmount(); // = page reload

    render(ui());
    expect(screen.getByTestId('state').textContent).toBe('off');
    expect(screen.getByText(new RegExp(t.tapToResumeSound.slice(0, 12)))).toBeTruthy();
    fireEvent.pointerDown(window);
    expect(await screen.findByText('on')).toBeTruthy();
  });

  it('End shift forgets it', async () => {
    render(ui());
    fireEvent.click(screen.getByText('start'));
    await screen.findByText('on');
    fireEvent.click(screen.getByText('end'));
    expect(screen.getByTestId('state').textContent).toBe('off');
    expect(localStorage.getItem('to.shiftDay')).toBeNull();
  });
});
