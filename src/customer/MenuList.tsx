import { useMemo, useState } from 'react';
import type { CartLine, CustomerCategory, CustomerMenuItem } from '../lib/cart';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { IconDish, Stepper, Toggle, VegMark } from '../ui';

/** The customer menu: search, veg filter, sticky section chips and dish cards. */
export function MenuList({
  menu,
  cart,
  canOrder,
  onOpenItem,
  onQuickAdd,
  onSetQty,
}: {
  menu: CustomerCategory[];
  cart: CartLine[];
  canOrder: boolean;
  onOpenItem: (item: CustomerMenuItem) => void;
  onQuickAdd: (item: CustomerMenuItem) => void;
  onSetQty: (key: string, qty: number) => void;
}) {
  const [query, setQuery] = useState('');
  const [vegOnly, setVegOnly] = useState(false);

  const sections = useMemo(() => {
    const q = query.trim().toLowerCase();
    return menu
      .map((c) => ({
        ...c,
        items: c.items.filter(
          (i) =>
            (!vegOnly || i.is_veg) &&
            (!q ||
              i.name.toLowerCase().includes(q) ||
              (i.description ?? '').toLowerCase().includes(q)),
        ),
      }))
      .filter((c) => c.items.length > 0);
  }, [menu, query, vegOnly]);

  const jump = (id: string) => {
    document.getElementById(`cat-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        <label className="sr-only" htmlFor="menu-search">
          {t.searchMenu}
        </label>
        <input
          id="menu-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.searchMenu}
          className="min-h-12 w-full rounded-[10px] border-2 border-transparent bg-surface-2 px-4 text-base text-ink placeholder:text-muted focus:border-accent-ui focus:outline-none"
        />
        <Toggle label={t.vegOnly} checked={vegOnly} onChange={setVegOnly} />
      </div>

      {sections.length > 1 && (
        <nav
          aria-label={t.menuSections}
          className="sticky top-0 z-20 -mx-4 overflow-x-auto bg-bg/95 px-4 py-2 backdrop-blur"
        >
          <ul className="flex gap-2">
            {sections.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => jump(c.id)}
                  className="min-h-11 whitespace-nowrap rounded-full bg-accent px-4 text-sm font-bold text-on-accent"
                >
                  {c.name}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      )}

      {sections.length === 0 && (
        <p className="rounded-3xl bg-surface-2 p-6 text-center text-base text-muted">
          {menu.length === 0 ? t.emptyMenu : t.noMatches}
        </p>
      )}

      {sections.map((c) => (
        <section
          key={c.id}
          id={`cat-${c.id}`}
          className="scroll-mt-16"
          aria-labelledby={`h-${c.id}`}
        >
          <h2 id={`h-${c.id}`} className="mb-3 text-xl font-extrabold">
            {c.name}
          </h2>
          <ul className="flex flex-col gap-3">
            {c.items.map((item) => {
              const lines = cart.filter((l) => l.itemId === item.id);
              const simple = item.groups.every((g) => g.options.length === 0);
              const simpleLine = simple ? lines[0] : undefined;
              return (
                <li
                  key={item.id}
                  className={`flex gap-3 rounded-3xl bg-surface p-3 shadow-card ${item.is_available ? '' : 'opacity-60'}`}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1 py-1">
                    <div className="flex items-center gap-2">
                      <VegMark veg={item.is_veg} />
                      <h3 className="text-base font-bold leading-snug">{item.name}</h3>
                    </div>
                    <p className="text-base font-bold text-ink-2">{formatRupees(item.price)}</p>
                    {item.description && (
                      <p className="line-clamp-2 text-sm text-muted">{item.description}</p>
                    )}
                    {!item.is_available && (
                      <p className="text-sm font-bold text-muted">{t.unavailable}</p>
                    )}
                    {!simple && item.is_available && (
                      <p className="text-xs font-bold uppercase tracking-wide text-accent-text">
                        {t.addOns}
                      </p>
                    )}
                  </div>
                  <div className="flex w-28 shrink-0 flex-col items-center gap-2">
                    <div className="grid h-24 w-28 place-items-center overflow-hidden rounded-2xl bg-surface-2 text-muted">
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          width={112}
                          height={96}
                          className="h-24 w-28 object-cover"
                        />
                      ) : (
                        <IconDish size={32} />
                      )}
                    </div>
                    {canOrder && item.is_available ? (
                      simpleLine ? (
                        <Stepper
                          value={simpleLine.qty}
                          onChange={(q) => onSetQty(simpleLine.key, q)}
                          min={0}
                          max={20}
                          label={`${item.name} ${t.quantity}`}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => (simple ? onQuickAdd(item) : onOpenItem(item))}
                          aria-label={`${t.addToCart} ${item.name}`}
                          className="min-h-11 w-full rounded-xl bg-primary text-sm font-extrabold uppercase tracking-wide text-on-primary"
                        >
                          {t.addToCart}
                          {lines.length > 0 && ` (${lines.reduce((s, l) => s + l.qty, 0)})`}
                        </button>
                      )
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
