/**
 * Customer cart maths. Prices here are ONLY a preview for the customer;
 * the database recomputes every price when the order is placed.
 */

export interface MenuOption {
  id: string;
  name: string;
  price: number;
  is_available: boolean;
}
export interface MenuGroup {
  id: string;
  name: string;
  min_select: number;
  max_select: number;
  options: MenuOption[];
}
export interface CustomerMenuItem {
  id: string;
  name: string;
  description: string | null;
  price: number;
  image_url: string | null;
  is_veg: boolean;
  is_available: boolean;
  groups: MenuGroup[];
}
export interface CustomerCategory {
  id: string;
  name: string;
  items: CustomerMenuItem[];
}

export interface CartOption {
  id: string;
  name: string;
  price: number;
}
export interface CartLine {
  key: string; // item id + chosen options, so the same dish with other add-ons is a separate line
  itemId: string;
  name: string;
  isVeg: boolean;
  basePrice: number;
  qty: number;
  options: CartOption[];
}

export const MAX_QTY = 20;
export const MAX_LINES = 30;
export const NAME_MAX = 40;
export const NOTE_MAX = 200;

export function lineKey(itemId: string, optionIds: string[]): string {
  return [itemId, ...[...optionIds].sort()].join('|');
}

export function unitPrice(line: Pick<CartLine, 'basePrice' | 'options'>): number {
  return line.basePrice + line.options.reduce((s, o) => s + o.price, 0);
}

export function lineTotal(line: CartLine): number {
  return Math.round(unitPrice(line) * line.qty * 100) / 100;
}

export function cartTotal(lines: CartLine[]): number {
  return Math.round(lines.reduce((s, l) => s + lineTotal(l), 0) * 100) / 100;
}

export function cartCount(lines: CartLine[]): number {
  return lines.reduce((s, l) => s + l.qty, 0);
}

/** Group rule check for the item sheet. Returns ids of groups that are not satisfied. */
export function invalidGroups(groups: MenuGroup[], chosen: Set<string>): string[] {
  return groups
    .filter((g) => {
      const n = g.options.filter((o) => chosen.has(o.id)).length;
      return n < g.min_select || n > g.max_select;
    })
    .map((g) => g.id);
}

/** Toggle an option while respecting max: single-choice groups behave like radio buttons. */
export function toggleOption(group: MenuGroup, chosen: Set<string>, optionId: string): Set<string> {
  const next = new Set(chosen);
  if (next.has(optionId)) {
    next.delete(optionId);
    return next;
  }
  const inGroup = group.options.filter((o) => next.has(o.id));
  if (group.max_select === 1) inGroup.forEach((o) => next.delete(o.id));
  else if (inGroup.length >= group.max_select) return next;
  next.add(optionId);
  return next;
}

export function addLine(lines: CartLine[], add: CartLine): CartLine[] {
  const existing = lines.find((l) => l.key === add.key);
  if (existing) {
    return lines.map((l) =>
      l.key === add.key ? { ...l, qty: Math.min(MAX_QTY, l.qty + add.qty) } : l,
    );
  }
  if (lines.length >= MAX_LINES) return lines;
  return [...lines, { ...add, qty: Math.min(MAX_QTY, Math.max(1, add.qty)) }];
}

export function setQty(lines: CartLine[], key: string, qty: number): CartLine[] {
  if (qty <= 0) return lines.filter((l) => l.key !== key);
  return lines.map((l) => (l.key === key ? { ...l, qty: Math.min(MAX_QTY, qty) } : l));
}

/** What the phone sends: ids and quantities only. No prices. */
export function toOrderPayload(lines: CartLine[]) {
  return lines.map((l) => ({
    item_id: l.itemId,
    qty: l.qty,
    options: l.options.map((o) => ({ option_id: o.id, qty: 1 })),
  }));
}

/** Dish names in the cart that can no longer be ordered (sold out, removed, or an add-on is gone). */
export function lostDishes(lines: CartLine[], menu: CustomerCategory[]): string[] {
  const kept = new Set(reconcileCart(lines, menu).map((l) => l.key));
  return [...new Set(lines.filter((l) => !kept.has(l.key)).map((l) => l.name))];
}

/**
 * Drop cart lines whose dish or add-on is no longer on the menu (e.g. the owner
 * marked it out of stock since the cart was saved), and refresh preview prices.
 */
export function reconcileCart(lines: CartLine[], menu: CustomerCategory[]): CartLine[] {
  const items = new Map(menu.flatMap((c) => c.items).map((i) => [i.id, i]));
  const out: CartLine[] = [];
  for (const l of lines) {
    const item = items.get(l.itemId);
    if (!item || !item.is_available) continue;
    const opts = new Map(item.groups.flatMap((g) => g.options).map((o) => [o.id, o]));
    if (!l.options.every((o) => opts.get(o.id)?.is_available)) continue;
    out.push({
      ...l,
      name: item.name,
      basePrice: item.price,
      options: l.options.map((o) => ({ ...o, price: opts.get(o.id)!.price })),
    });
  }
  return out;
}
