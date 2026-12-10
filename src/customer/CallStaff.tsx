import { useState, type ReactNode } from 'react';
import type { CallKind, StaffCall } from '../lib/customer';
import { t } from '../lib/strings';
import { Button, Modal, Textarea } from '../ui';

const OPTIONS: { kind: CallKind; label: string; icon: ReactNode }[] = [
  {
    kind: 'waiter',
    label: t.callWaiter,
    icon: (
      <>
        <path d="M3 18h18M5 18a7 7 0 0 1 14 0M12 9V7M10.5 7h3" />
      </>
    ),
  },
  {
    kind: 'water',
    label: t.callWater,
    icon: (
      <>
        <path d="M7 3h10l-1.6 16.2a1.5 1.5 0 0 1-1.5 1.3H10.1a1.5 1.5 0 0 1-1.5-1.3z" />
        <path d="M7.6 9c1.5 1 3 1 4.4 0s2.9-1 4.4 0" />
      </>
    ),
  },
  {
    kind: 'clean',
    label: t.callClean,
    icon: (
      <>
        <path d="M14 3l-4 9M7 12h10l2 9H5z" />
        <path d="M9 16v3M12 16v3M15 16v3" />
      </>
    ),
  },
  {
    kind: 'cutlery',
    label: t.callCutlery,
    icon: (
      <>
        <path d="M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10" />
        <path d="M17 3c-2 2-2 8 0 9v9" />
      </>
    ),
  },
];

function callLabel(kind: CallKind): string {
  return OPTIONS.find((o) => o.kind === kind)?.label ?? t.callWaiter;
}

function Glyph({ children, size = 24 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

/** White pill inside the hero that opens the "Need something?" sheet. */
export function CallButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="relative mt-3 inline-flex min-h-11 items-center gap-2 rounded-full bg-white py-1 pl-1 pr-4 text-sm font-extrabold text-[#1b1b23] shadow-md transition active:scale-95 disabled:opacity-60"
    >
      <span className="grid h-9 w-9 place-items-center rounded-full bg-[#1b1b23] text-[#ffb21e]">
        <Glyph size={18}>
          <path d="M3 18h18M5 18a7 7 0 0 1 14 0M12 9V7M10.5 7h3" />
        </Glyph>
      </span>
      {t.callStaff}
    </button>
  );
}

/** Bottom sheet: four big choices + optional note. */
export function CallSheet({
  sending,
  error,
  onClose,
  onSend,
}: {
  sending: boolean;
  error: string | null;
  onClose: () => void;
  onSend: (kind: CallKind, note: string) => void;
}) {
  const [kind, setKind] = useState<CallKind>('waiter');
  const [note, setNote] = useState('');
  return (
    <Modal
      open
      sheet
      onClose={onClose}
      title={t.callTitle}
      footer={
        <Button block loading={sending} onClick={() => onSend(kind, note)}>
          {sending ? t.callSending : t.callSend}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        <p className="text-[15px] text-muted">{t.callSubtitle}</p>
        <div role="radiogroup" aria-label={t.callTitle} className="grid grid-cols-2 gap-2.5">
          {OPTIONS.map((o) => {
            const on = kind === o.kind;
            return (
              <button
                key={o.kind}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => setKind(o.kind)}
                className={`flex min-h-24 flex-col items-center justify-center gap-2 rounded-2xl border-2 px-2 text-center text-sm font-extrabold transition ${
                  on
                    ? 'border-[#ffb21e] bg-primary-soft text-ink shadow-[0_10px_22px_-14px_rgb(255_159_10/0.9)]'
                    : 'border-line bg-surface text-ink-2'
                }`}
              >
                <span
                  className={`grid h-11 w-11 place-items-center rounded-2xl transition ${
                    on ? 'bg-[#ffb21e] text-[#1b1b23]' : 'bg-surface-2 text-muted'
                  }`}
                >
                  <Glyph>{o.icon}</Glyph>
                </span>
                {o.label}
              </button>
            );
          })}
        </div>
        <Textarea
          label={t.callNoteLabel}
          value={note}
          maxLength={120}
          placeholder={t.callNotePlaceholder}
          onChange={(e) => setNote(e.target.value)}
        />
        {error && (
          <p role="alert" className="rounded-xl bg-danger-soft p-3 text-base font-bold text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  );
}

/** Status of this phone's call: sent → staff on the way → done. */
export function CallStatus({
  call,
  cancelling,
  onCancel,
}: {
  call: StaffCall;
  cancelling: boolean;
  onCancel: () => void;
}) {
  const accepted = call.status === 'accepted';
  const done = call.status === 'done';
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="call-status"
      className={`guest-up flex items-center gap-3 rounded-2xl border p-3 shadow-card ${
        done
          ? 'border-success/30 bg-success-soft'
          : accepted
            ? 'border-success/30 bg-linear-to-r from-success-soft to-surface'
            : 'border-[#ffb21e]/50 bg-linear-to-r from-primary-soft to-surface'
      }`}
    >
      <span aria-hidden className="relative grid h-11 w-11 shrink-0 place-items-center">
        {!done && (
          <span
            className={`guest-ring absolute inset-0 rounded-full ${accepted ? 'bg-success' : 'bg-[#ffb21e]'}`}
          />
        )}
        <span
          className={`relative grid h-11 w-11 place-items-center rounded-full ${
            accepted || done ? 'bg-success text-white' : 'bg-[#ffb21e] text-[#1b1b23]'
          }`}
        >
          {done ? (
            <Glyph size={20}>
              <path d="M5 12.5l4.5 4.5L19 7.5" />
            </Glyph>
          ) : accepted ? (
            <Glyph size={20}>
              <circle cx="12" cy="5" r="2" />
              <path d="M10 22l1-7-2-2 1-5h4l2 4 3 1M11 15h3l1 7" />
            </Glyph>
          ) : (
            <Glyph size={20}>
              <path d="M3 18h18M5 18a7 7 0 0 1 14 0M12 9V7M10.5 7h3" />
            </Glyph>
          )}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-extrabold leading-tight">
          {done ? t.callDone : accepted ? t.callAccepted : t.callOpen}
        </span>
        <span className="block truncate text-xs font-semibold text-muted">
          {callLabel(call.kind)}
          {call.note ? ` · ${call.note}` : ''}
        </span>
      </span>
      {call.status === 'open' && (
        <button
          type="button"
          onClick={onCancel}
          disabled={cancelling}
          className="min-h-11 shrink-0 rounded-xl px-2 text-sm font-bold text-accent-text underline underline-offset-4 disabled:opacity-60"
        >
          {t.callCancel}
        </button>
      )}
    </div>
  );
}
