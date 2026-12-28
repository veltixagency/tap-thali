import { cartTotal, lineTotal, NAME_MAX, NOTE_MAX, type CartLine } from '../lib/cart';
import { gstShortLabel } from '../lib/gst';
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
  nameRequired = false,
}: {
  /** Table orders: the waiter needs a name to bring the food. */
  nameRequired?: boolean;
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
          <ul className="flex flex-col gap-2">
            {lines.map((l) => (
              <li
                key={l.key}
                className="flex items-center gap-3 rounded-2xl border border-line/70 bg-surface p-3 shadow-sm"
              >
                <span
                  aria-hidden
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${l.isVeg ? 'bg-success-soft' : 'bg-danger-soft'}`}
                >
                  <VegMark veg={l.isVeg} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-base font-extrabold leading-snug">{l.name}</p>
                  {l.options.length > 0 && (
                    <p className="text-sm text-muted">{l.options.map((o) => o.name).join(', ')}</p>
                  )}
                  <p className="text-sm font-extrabold text-accent-text">
                    {formatRupees(lineTotal(l))}
                  </p>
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
          <div className="owner-hero relative flex items-center justify-between overflow-hidden rounded-2xl px-4 py-3.5">
            <span className="text-base font-extrabold text-[#1b1b23]">{t.totalApprox}</span>
            <span className="text-xl font-extrabold tabular-nums text-[#1b1b23]">
              {formatRupees(total)}
            </span>
          </div>
          {taxPercent > 0 && (
            <p className="-mt-3 text-sm text-muted">
              {t.gstNote} {gstShortLabel(taxPercent)}
            </p>
          )}
          <Input
            label={nameRequired ? t.yourNameTable : t.yourName}
            value={name}
            maxLength={NAME_MAX}
            required={nameRequired}
            error={error === t.nameNeeded ? error : undefined}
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
          {error && error !== t.nameNeeded && (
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
