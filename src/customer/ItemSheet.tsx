import { useState } from 'react';
import {
  invalidGroups,
  lineKey,
  toggleOption,
  unitPrice,
  type CartLine,
  type CustomerMenuItem,
} from '../lib/cart';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { Button, Modal, Stepper, VegMark } from '../ui';

function groupHint(min: number, max: number) {
  if (min === 1 && max === 1) return `${t.required} · ${t.chooseOne}`;
  if (min > 0) return `${t.required} · ${t.chooseAtLeast} ${min}, ${t.chooseUpTo} ${max}`;
  return `${t.optional} · ${t.chooseUpTo} ${max}`;
}

/** Bottom sheet to pick add-ons and quantity. Shows a live price preview. */
export function ItemSheet({
  item,
  onClose,
  onAdd,
}: {
  item: CustomerMenuItem;
  onClose: () => void;
  onAdd: (line: CartLine) => void;
}) {
  const [chosen, setChosen] = useState<Set<string>>(() => new Set());
  const [qty, setQty] = useState(1);
  const [showErrors, setShowErrors] = useState(false);

  const groups = item.groups.filter((g) => g.options.length > 0);
  const options = groups.flatMap((g) => g.options).filter((o) => chosen.has(o.id));
  const unit = unitPrice({ basePrice: item.price, options });
  const bad = invalidGroups(groups, chosen);

  const add = () => {
    if (bad.length) {
      setShowErrors(true);
      return;
    }
    onAdd({
      key: lineKey(
        item.id,
        options.map((o) => o.id),
      ),
      itemId: item.id,
      name: item.name,
      isVeg: item.is_veg,
      basePrice: item.price,
      qty,
      options: options.map((o) => ({ id: o.id, name: o.name, price: o.price })),
    });
  };

  return (
    <Modal
      open
      sheet
      onClose={onClose}
      title={item.name}
      footer={
        <div className="flex w-full items-center gap-3">
          <Stepper value={qty} onChange={setQty} min={1} max={20} label={t.quantity} />
          <Button block onClick={add}>
            {`${t.addToCart} · ${formatRupees(unit * qty)}`}
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-5">
        {item.image_url && (
          <img
            src={item.image_url}
            alt=""
            width={480}
            height={270}
            className="aspect-video w-full rounded-2xl bg-surface-2 object-cover shadow-card"
          />
        )}
        <div className="flex items-start gap-3 rounded-2xl bg-primary-soft/70 p-3">
          <span className="mt-1">
            <VegMark veg={item.is_veg} />
          </span>
          <div>
            <p className="text-xl font-extrabold text-accent-text">{formatRupees(item.price)}</p>
            {item.description && <p className="text-base text-muted">{item.description}</p>}
          </div>
        </div>
        {groups.map((g) => {
          const single = g.max_select === 1;
          const invalid = showErrors && bad.includes(g.id);
          return (
            <fieldset key={g.id} className="flex flex-col gap-2">
              <legend className="mb-1 flex w-full flex-col">
                <span className="text-base font-extrabold text-ink">{g.name}</span>
                <span className={`text-sm ${invalid ? 'font-bold text-danger' : 'text-muted'}`}>
                  {groupHint(g.min_select, g.max_select)}
                </span>
              </legend>
              {g.options.map((o) => {
                const on = chosen.has(o.id);
                return (
                  <label
                    key={o.id}
                    className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 transition ${
                      on
                        ? 'border-accent-ui bg-primary-soft shadow-[0_8px_18px_-12px_rgb(255_159_10/0.9)]'
                        : 'border-line bg-surface'
                    } ${o.is_available ? '' : 'cursor-not-allowed opacity-50'}`}
                  >
                    <input
                      type={single ? 'radio' : 'checkbox'}
                      name={g.id}
                      checked={on}
                      disabled={!o.is_available}
                      onChange={() => setChosen((c) => toggleOption(g, c, o.id))}
                      className="h-5 w-5 accent-[var(--accent-ui)]"
                    />
                    <span className="flex-1 text-base">{o.name}</span>
                    <span className="text-sm font-bold text-ink-2">
                      {o.is_available
                        ? o.price > 0
                          ? `+${formatRupees(o.price)}`
                          : ''
                        : t.unavailable}
                    </span>
                  </label>
                );
              })}
            </fieldset>
          );
        })}
        {showErrors && bad.length > 0 && (
          <p role="alert" className="text-sm font-bold text-danger">
            {t.pickRequired}
          </p>
        )}
      </div>
    </Modal>
  );
}
