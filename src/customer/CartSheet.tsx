import { cartTotal, lineTotal, NAME_MAX, NOTE_MAX, type CartLine } from '../lib/cart';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { Button, Input, Modal, Stepper, Textarea, VegMark } from '../ui';

export function CartSheet({
  lines,
  name,
  note,
  sending,
  error,
  taxPercent,
  onName,
  onNote,
  onSetQty,
  onClose,
  onPlace,
}: {
  lines: CartLine[];
  name: string;
  note: string;
  sending: boolean;
  error: string | null;
  taxPercent: number;
  onName: (v: string) => void;
  onNote: (v: string) => void;
  onSetQty: (key: string, qty: number) => void;
  onClose: () => void;
  onPlace: () => void;
}) {
  const total = cartTotal(lines);
  return (
    <Modal
      open
      sheet
      onClose={onClose}
      title={t.yourOrder}
      footer={
        <Button block loading={sending} disabled={lines.length === 0} onClick={onPlace}>
          {sending ? t.sendingOrder : `${t.placeOrder} · ${formatRupees(total)}`}
        </Button>
      }
    >
      {lines.length === 0 ? (
        <p className="py-6 text-center text-base text-muted">{t.cartEmpty}</p>
      ) : (
        <div className="flex flex-col gap-5">
          <ul className="flex flex-col divide-y divide-line">
            {lines.map((l) => (
              <li key={l.key} className="flex items-center gap-3 py-3">
                <VegMark veg={l.isVeg} />
                <div className="min-w-0 flex-1">
                  <p className="text-base font-bold">{l.name}</p>
                  {l.options.length > 0 && (
                    <p className="text-sm text-muted">{l.options.map((o) => o.name).join(', ')}</p>
                  )}
                  <p className="text-sm font-bold text-ink-2">{formatRupees(lineTotal(l))}</p>
                </div>
                <Stepper
                  value={l.qty}
                  onChange={(q) => onSetQty(l.key, q)}
                  min={0}
                  max={20}
                  label={`${l.name} ${t.quantity}`}
                />
              </li>
            ))}
          </ul>
          <div className="flex items-center justify-between rounded-2xl bg-surface-2 px-4 py-3">
            <span className="text-base font-bold">{t.totalApprox}</span>
            <span className="text-lg font-extrabold">{formatRupees(total)}</span>
          </div>
          {taxPercent > 0 && <p className="-mt-3 text-sm text-muted">{t.taxNote}</p>}
          <Input
            label={t.yourName}
            value={name}
            maxLength={NAME_MAX}
            autoComplete="given-name"
            onChange={(e) => onName(e.target.value)}
          />
          <Textarea
            label={t.noteLabel}
            value={note}
            maxLength={NOTE_MAX}
            placeholder={t.notePlaceholder}
            onChange={(e) => onNote(e.target.value)}
          />
          <p className="text-sm text-muted">{t.shareLocationNote}</p>
          {error && (
            <p
              role="alert"
              className="rounded-xl bg-danger-soft p-3 text-base font-bold text-danger"
            >
              {error}
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}
