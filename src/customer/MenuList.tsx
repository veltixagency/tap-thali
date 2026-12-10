import { useEffect, useMemo, useRef, useState } from 'react';
import type { CartLine, CustomerCategory, CustomerMenuItem } from '../lib/cart';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { Stepper, VegMark } from '../ui';
import { CategoryIcon } from '../owner/menuArt';

/** The customer menu: search, veg filter, sticky section chips (follow the scroll) and dish cards. */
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
  const [active, setActive] = useState<string | null>(null);
  const chipsRef = useRef<HTMLUListElement>(null);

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

  // Highlight the chip of the section on screen (scroll spy).
  const ids = sections.map((c) => c.id).join();
  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const els = ids
      .split(',')
      .filter(Boolean)
      .map((id) => document.getElementById(`cat-${id}`))
      .filter((el): el is HTMLElement => el !== null);
    const io = new IntersectionObserver(
      (entries) => {
        const top = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
        if (top) setActive(top.target.id.slice(4));
      },
      { rootMargin: '-72px 0px -60% 0px' },
    );
    els.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [ids]);

  // keep the active chip visible in the chip row
  useEffect(() => {
    if (!active) return;
    const chip = chipsRef.current?.querySelector<HTMLElement>(`[data-chip="${active}"]`);
    chip?.scrollIntoView?.({ behavior: 'smooth', inline: 'center', block: 'nearest' });
  }, [active]);

  const jump = (id: string) => {
    setActive(id);
    document.getElementById(`cat-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const current = active ?? sections[0]?.id ?? null;
  // running index of each section's first dish, for the staggered entrance
  const starts = sections.map((_, i) =>
    sections.slice(0, i).reduce((n, c) => n + c.items.length, 0),
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="guest-up flex items-center gap-2" style={{ animationDelay: '60ms' }}>
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">{t.searchMenu}</span>
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <input
            id="menu-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.searchMenu}
            className="min-h-12 w-full rounded-2xl border border-line bg-surface pl-11 pr-3 text-base text-ink shadow-sm placeholder:text-muted focus:border-accent-ui focus:outline-none"
          />
        </label>
        <button
          type="button"
          aria-pressed={vegOnly}
          onClick={() => setVegOnly((v) => !v)}
          className={`inline-flex min-h-12 shrink-0 items-center gap-2 rounded-2xl border px-3 text-sm font-extrabold shadow-sm transition ${
            vegOnly
              ? 'border-success bg-success-soft text-success'
              : 'border-line bg-surface text-ink'
          }`}
        >
          <span
            aria-hidden
            className={`relative h-5 w-9 rounded-full transition ${vegOnly ? 'bg-success' : 'bg-line'}`}
          >
            <span
              className={`absolute top-0.5 grid h-4 w-4 place-items-center rounded-full bg-white shadow transition-all ${vegOnly ? 'left-[1.125rem]' : 'left-0.5'}`}
            >
              <span className="h-1.5 w-1.5 rounded-full bg-success" />
            </span>
          </span>
          {t.vegOnly}
        </button>
      </div>

      {sections.length > 1 && (
        <nav
          aria-label={t.menuSections}
          className="sticky top-0 z-20 -mx-3 bg-bg/90 px-3 py-2 backdrop-blur-md"
        >
          <ul ref={chipsRef} className="flex gap-2 overflow-x-auto pb-0.5">
            {sections.map((c) => {
              const on = c.id === current;
              return (
                <li key={c.id} data-chip={c.id}>
                  <button
                    type="button"
                    onClick={() => jump(c.id)}
                    aria-current={on ? 'true' : undefined}
                    className={`inline-flex min-h-11 items-center gap-2 whitespace-nowrap rounded-full py-1 pl-1 pr-4 text-sm font-extrabold transition ${
                      on
                        ? 'bg-[#1b1b23] text-white shadow-md'
                        : 'border border-line bg-surface text-ink'
                    }`}
                  >
                    <span
                      aria-hidden
                      className={`grid h-8 w-8 place-items-center rounded-full ${
                        on ? 'bg-[#ffb21e] text-[#1b1b23]' : 'bg-primary-soft text-accent-text'
                      }`}
                    >
                      <CategoryIcon name={c.name} size={18} />
                    </span>
                    {c.name}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      )}

      {sections.length === 0 && (
        <div className="flex flex-col items-center gap-2 rounded-3xl border border-dashed border-line bg-surface p-8 text-center">
          <span aria-hidden className="text-accent-text">
            <CategoryIcon name="" size={40} />
          </span>
          <p className="text-base text-muted">{menu.length === 0 ? t.emptyMenu : t.noMatches}</p>
        </div>
      )}

      {sections.map((c, ci) => (
        <section
          key={c.id}
          id={`cat-${c.id}`}
          className="scroll-mt-20"
          aria-labelledby={`h-${c.id}`}
        >
          <div className="mb-3 mt-2 flex items-center gap-2.5">
            <span
              aria-hidden
              className="grid h-9 w-9 place-items-center rounded-xl bg-linear-to-br from-[#ffc547] to-[#ff9f0a] text-[#1b1b23] shadow-[0_6px_14px_-6px_rgb(255_159_10/0.9)]"
            >
              <CategoryIcon name={c.name} size={20} />
            </span>
            <h2 id={`h-${c.id}`} className="text-xl font-extrabold">
              {c.name}
            </h2>
            <span className="ml-auto rounded-full bg-surface px-2.5 py-0.5 text-xs font-bold text-muted shadow-sm">
              {c.items.length} {t.dishesWord}
            </span>
          </div>
          <ul className="flex flex-col gap-3">
            {c.items.map((item, ii) => {
              const lines = cart.filter((l) => l.itemId === item.id);
              const simple = item.groups.every((g) => g.options.length === 0);
              const simpleLine = simple ? lines[0] : undefined;
              const inCart = lines.reduce((s, l) => s + l.qty, 0);
              const delay = Math.min((starts[ci] + ii) * 45, 360);
              return (
                <li
                  key={item.id}
                  className={`guest-up relative flex gap-3 overflow-hidden rounded-3xl border bg-surface p-3 shadow-card ${
                    inCart > 0 ? 'border-[#ffb21e]' : 'border-line/70'
                  } ${item.is_available ? '' : 'opacity-60 grayscale'}`}
                  style={{ animationDelay: `${delay}ms` }}
                >
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <VegMark veg={item.is_veg} />
                      {!simple && item.is_available && (
                        <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-accent-text">
                          {t.customisable}
                        </span>
                      )}
                    </div>
                    <h3 className="text-[17px] font-extrabold leading-snug">{item.name}</h3>
                    <p className="text-base font-extrabold text-ink-2">
                      {formatRupees(item.price)}
                    </p>
                    {item.description && (
                      <p className="line-clamp-2 text-sm leading-snug text-muted">
                        {item.description}
                      </p>
                    )}
                    {!item.is_available && (
                      <p className="text-sm font-bold text-muted">{t.unavailable}</p>
                    )}
                    {!simple && item.is_available && <p className="sr-only">{t.addOns}</p>}
                  </div>
                  <div className="relative flex w-[7.5rem] shrink-0 flex-col items-center pb-5">
                    {item.image_url ? (
                      <img
                        src={item.image_url}
                        alt=""
                        loading="lazy"
                        decoding="async"
                        width={120}
                        height={112}
                        className="h-28 w-full rounded-2xl bg-surface-2 object-cover shadow-sm"
                      />
                    ) : (
                      <span
                        aria-hidden
                        className={`relative grid h-28 w-full place-items-center overflow-hidden rounded-2xl bg-linear-to-br ${
                          item.is_veg
                            ? 'from-success-soft to-primary-soft text-success'
                            : 'from-[#fde8e8] to-primary-soft text-[#c2382f]'
                        }`}
                      >
                        <span className="absolute -bottom-4 -right-4 h-14 w-14 rounded-full bg-white/50" />
                        <svg
                          viewBox="0 0 20 20"
                          className="absolute left-2 top-2 h-3.5 w-3.5 text-[#ffb21e]"
                          fill="currentColor"
                        >
                          <path d="M10 1l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
                        </svg>
                        <CategoryIcon name={c.name} size={44} />
                      </span>
                    )}
                    {canOrder && item.is_available ? (
                      <div className="absolute bottom-0 left-1/2 -translate-x-1/2">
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
                            className="inline-flex min-h-11 w-[6.25rem] items-center justify-center gap-1 rounded-2xl border-2 border-[#ffb21e] bg-surface text-sm font-extrabold uppercase tracking-wide text-accent-text shadow-[0_8px_18px_-8px_rgb(255_159_10/0.8)] transition active:scale-95"
                          >
                            {t.addToCart}
                            {inCart > 0 ? (
                              <span className="rounded-full bg-[#ffb21e] px-1.5 text-xs text-[#1b1b23]">
                                {inCart}
                              </span>
                            ) : (
                              <span aria-hidden className="text-base leading-none">
                                +
                              </span>
                            )}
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
