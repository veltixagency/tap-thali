import { useEffect, useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button';
import { t } from '../lib/strings';

/**
 * Accessible dialog: focus moves inside, Tab stays inside, Escape closes,
 * focus returns to the button that opened it. `sheet` = slides from the bottom on phones.
 */
export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  sheet = false,
  hero,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  footer?: ReactNode;
  sheet?: boolean;
  /** Warm amber header (owner app): a drawing on the right and extra lines under the title. */
  hero?: { art?: ReactNode; below?: ReactNode };
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const node = panel.current;
    const focusable = () =>
      Array.from(
        node?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    (focusable()[0] ?? node)?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
      } else if (e.key === 'Tab') {
        const items = focusable();
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, [open]);

  if (!open) return null;
  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex ${sheet ? 'items-end sm:items-center' : 'items-center'} justify-center`}
    >
      <div className="absolute inset-0 bg-black/50" aria-hidden onClick={onClose} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`relative flex max-h-[92dvh] w-full flex-col bg-surface shadow-card ${
          sheet ? 'rounded-t-[28px] sm:max-w-lg sm:rounded-[28px]' : 'mx-4 max-w-md rounded-[28px]'
        }`}
      >
        {hero ? (
          <div className="owner-hero relative shrink-0 overflow-hidden rounded-t-[28px] px-6 pb-5 pt-5">
            <span
              aria-hidden
              className="pointer-events-none absolute -left-10 -top-14 h-36 w-36 rounded-full border-[16px] border-white/25"
            />
            {hero.art && (
              <span aria-hidden className="pointer-events-none absolute -bottom-1 right-14">
                {hero.art}
              </span>
            )}
            <div className="relative flex items-start justify-between gap-2">
              <h2
                id={titleId}
                className="pr-24 text-xl font-extrabold leading-tight text-[#1b1b23]"
              >
                {title}
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label={t.close}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/80 text-2xl leading-none text-[#1b1b23] shadow-sm hover:bg-white"
              >
                ×
              </button>
            </div>
            {hero.below && <div className="relative mt-3 pr-24">{hero.below}</div>}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 px-6 pb-2 pt-5">
            <h2 id={titleId} className="text-xl font-extrabold text-ink">
              {title}
            </h2>
            <button
              type="button"
              onClick={onClose}
              aria-label={t.close}
              className="grid h-11 w-11 place-items-center rounded-full bg-surface-2 text-2xl leading-none text-ink hover:bg-line"
            >
              ×
            </button>
          </div>
        )}
        <div className={`overflow-y-auto px-6 ${hero ? 'pb-4 pt-5' : 'py-4'}`}>{children}</div>
        {footer && <div className="flex gap-3 px-6 pb-6 pt-2">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal
      open={open}
      onClose={onCancel}
      title={title}
      footer={
        <>
          <Button variant="secondary" block onClick={onCancel}>
            {t.cancel}
          </Button>
          <Button
            variant={danger ? 'danger' : 'primary'}
            block
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="text-base text-ink">{body}</div>
    </Modal>
  );
}
