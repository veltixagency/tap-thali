import { useState } from 'react';
import {
  CANCEL_NOTE_MAX,
  CANCEL_REASONS,
  reasonLabel,
  reasonReady,
  type CancelReason,
} from '../lib/cancel';
import { t } from '../lib/strings';
import { Button, Modal } from '../ui';

/**
 * Bottom sheet: the guest must pick why they cancel.
 * mode "cancel" = order not accepted yet (cancels at once);
 * mode "ask" = already accepted (the restaurant decides).
 */
export function CancelSheet({
  mode,
  busy,
  error,
  onClose,
  onConfirm,
}: {
  mode: 'cancel' | 'ask';
  busy: boolean;
  error?: string | null;
  onClose: () => void;
  onConfirm: (reason: CancelReason, note: string) => void;
}) {
  const [reason, setReason] = useState<CancelReason | null>(null);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const ready = reasonReady(reason, note);

  const confirm = () => {
    setTried(true);
    if (ready && reason) onConfirm(reason, note.trim());
  };

  return (
    <Modal
      open
      sheet
      onClose={onClose}
      title={mode === 'cancel' ? t.cancelWhy : t.guestAskTitle}
      footer={
        <div className="grid grid-cols-2 gap-2">
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {mode === 'cancel' ? t.cancelKeep : t.back}
          </Button>
          <Button
            variant="danger"
            loading={busy}
            aria-disabled={!ready}
            className={ready ? '' : 'opacity-50'}
            onClick={confirm}
          >
            {mode === 'cancel' ? t.cancelConfirm : t.cancelGuestSend}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-3" data-testid="cancel-sheet">
        <p className="text-[15px] text-muted">
          {mode === 'cancel' ? t.cancelWhyHelp : t.guestAskHelp}
        </p>
        <div role="radiogroup" aria-label={t.cancelWhy} className="flex flex-col gap-2">
          {CANCEL_REASONS.map((r) => {
            const on = reason === r;
            return (
              <button
                key={r}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setReason(r)}
                className={`flex min-h-12 items-center gap-3 rounded-2xl border-2 px-3.5 text-left text-[15px] font-bold ${
                  on ? 'border-primary bg-primary-soft' : 'border-line bg-surface'
                }`}
              >
                <span
                  aria-hidden
                  className={`grid size-5 shrink-0 place-items-center rounded-full border-2 ${
                    on ? 'border-primary' : 'border-line'
                  }`}
                >
                  {on && <span className="size-2.5 rounded-full bg-primary" />}
                </span>
                {reasonLabel(r)}
              </button>
            );
          })}
        </div>
        {reason === 'other' && (
          <input
            value={note}
            maxLength={CANCEL_NOTE_MAX}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t.cancelOtherPlaceholder}
            aria-label={t.cancelOtherPlaceholder}
            autoFocus
            className="min-h-12 rounded-xl border-2 border-line bg-surface px-3 text-[15px]"
          />
        )}
        {tried && !ready && (
          <p role="alert" className="text-sm font-bold text-danger">
            {reason === 'other' ? t.cancelOtherNeeded : t.cancelPickFirst}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm font-bold text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}
