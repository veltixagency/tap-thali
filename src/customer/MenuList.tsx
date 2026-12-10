import { useMemo, useState } from 'react';
import type { CartLine, CustomerCategory, CustomerMenuItem } from '../lib/cart';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { IconDish, Stepper, VegMark } from '../ui';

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
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <label className="sr-only" htmlFor="menu-search">
          {t.searchMenu}
        </label>
        <input
          id="menu-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t.searchMenu}
          className="min-h-11 min-w-0 flex-1 rounded-[10px] border-2 border-transparent bg-surface-2 px-3 text-base text-ink placeholder:text-muted focus:border-accent-ui focus:outline-none"
        />
        <button
          type="button"
          aria-pressed={vegOnly}
          onClick={() => setVegOnly((v) => !v)}
          className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-[10px] border-2 px-3 text-sm font-bold ${
            vegOnly
              ? 'border-success bg-success-soft text-success'
              : 'border-line bg-surface text-ink'
          }`}
        >
          <VegMark veg />
          {t.vegOnly}
        </button>
      </div>

      {sections.length > 1 && (
        <nav
          aria-label={t.menuSections}
          className="sticky top-0 z-20 -mx-3 overflow-x-auto bg-bg/95 px-3 py-1.5 backdrop-blur"
        >
          <ul className="flex gap-2">
            {sections.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => jump(c.id)}
                  className="min-h-10 whitespace-nowrap rounded-full bg-accent px-4 text-sm font-bold text-on-accent"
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
          <ul className="flex flex-col gap-2">
            {c.items.map((item) => {
              const lines = cart.filter((l) => l.itemId === item.id);
              const simple = item.groups.every((g) => g.options.length === 0);
              const simpleLine = simple ? lines[0] : undefined;
              return (
                <li
                  key={item.id}
                  className={`flex gap-3 rounded-2xl bg-surface p-2.5 shadow-card ${item.is_available ? '' : 'opacity-60'}`}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <div className="flex items-center gap-2">
                      <VegMark veg={item.is_veg} />
                      <h3 className="text-base font-bold leading-snug">{item.name}</h3>
                    </div>
                    <p className="text-[15px] font-bold text-ink-2">{formatRupees(item.price)}</p>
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
                  <div className="flex w-[7.5rem] shrink-0 flex-col items-center">
                    <div className="grid h-[72px] w-full place-items-center overflow-hidden rounded-xl bg-surface-2 text-muted">
                      {item.image_url ? (
                        <img
                          src={item.image_url}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          width={120}
                          height={72}
                          className="h-[72px] w-full object-cover"
                        />
                      ) : (
                        <IconDish size={26} />
                      )}
                    </div>
                    {canOrder && item.is_available ? (
                      <div className="-mt-3 flex justify-center">
                        {simpleLine ? (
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
                            className="min-h-11 w-[5.5rem] rounded-xl bg-primary text-sm font-extrabold uppercase tracking-wide text-on-primary shadow-card"
                          >
                            {t.addToCart}
                            {lines.length > 0 && ` (${lines.reduce((s, l) => s + l.qty, 0)})`}
                          </button>
                        )}
                      </div>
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
