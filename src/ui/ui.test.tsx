import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import {
  Button,
  ConfirmDialog,
  Input,
  Modal,
  Stepper,
  Toggle,
  ToastProvider,
  useToast,
} from './index';

describe('Button', () => {
  it('is disabled and marked busy while loading', () => {
    render(<Button loading>Save</Button>);
    const btn = screen.getByRole('button', { name: /save/i });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute('aria-busy', 'true');
  });
});

describe('Input', () => {
  it('links the error message to the field for screen readers', () => {
    render(<Input label="Price (₹)" error="Enter a price" />);
    const input = screen.getByLabelText('Price (₹)');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter a price');
  });
});

describe('Toggle', () => {
  it('is a switch that flips on click', async () => {
    function Demo() {
      const [on, setOn] = useState(false);
      return <Toggle label="Available" checked={on} onChange={setOn} />;
    }
    render(<Demo />);
    const sw = screen.getByRole('switch', { name: 'Available' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sw);
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });
});

describe('Stepper', () => {
  it('never goes below min or above max', async () => {
    function Demo() {
      const [v, setV] = useState(1);
      return <Stepper label="Naan" value={v} onChange={setV} min={1} max={2} />;
    }
    render(<Demo />);
    const minus = screen.getByRole('button', { name: 'Decrease Naan' });
    const plus = screen.getByRole('button', { name: 'Increase Naan' });
    expect(minus).toBeDisabled();
    await userEvent.click(plus);
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(plus).toBeDisabled();
  });
});

describe('Modal', () => {
  it('is a labelled dialog that closes on Escape', async () => {
    const onClose = vi.fn();
    render(
      <Modal open onClose={onClose} title="Edit item">
        <input aria-label="Name" />
      </Modal>,
    );
    expect(screen.getByRole('dialog', { name: 'Edit item' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });

  it('moves focus inside when opened', () => {
    render(
      <Modal open onClose={() => {}} title="T">
        <input aria-label="Name" />
      </Modal>,
    );
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
  });
});

describe('ConfirmDialog', () => {
  it('calls confirm and cancel', async () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog
        open
        title="Delete?"
        body="Sure?"
        confirmLabel="Delete"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});

describe('Toast', () => {
  it('announces messages and runs the undo action', async () => {
    const undo = vi.fn();
    function Demo() {
      const toast = useToast();
      return (
        <button
          onClick={() => toast.show('Item deleted', 'success', { label: 'Undo', onClick: undo })}
        >
          go
        </button>
      );
    }
    render(
      <ToastProvider>
        <Demo />
      </ToastProvider>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'go' }));
    expect(screen.getByText('Item deleted')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(undo).toHaveBeenCalled();
    expect(screen.queryByText('Item deleted')).not.toBeInTheDocument();
  });
});
