import { describe, expect, it } from 'vitest';
import {
  lostDishes,
  addLine,
  cartCount,
  cartTotal,
  invalidGroups,
  lineKey,
  reconcileCart,
  setQty,
  toggleOption,
  toOrderPayload,
  type CartLine,
  type CustomerCategory,
  type MenuGroup,
} from './cart';

const spice: MenuGroup = {
  id: 'g1',
  name: 'Spice',
  min_select: 1,
  max_select: 1,
  options: [
    { id: 'mild', name: 'Mild', price: 0, is_available: true },
    { id: 'hot', name: 'Hot', price: 0, is_available: true },
  ],
};
const extra: MenuGroup = {
  id: 'g2',
  name: 'Extra',
  min_select: 0,
  max_select: 2,
  options: [
    { id: 'a', name: 'A', price: 10, is_available: true },
    { id: 'b', name: 'B', price: 20, is_available: true },
    { id: 'c', name: 'C', price: 30, is_available: true },
  ],
};
const line = (over: Partial<CartLine> = {}): CartLine => ({
  key: 'i1',
  itemId: 'i1',
  name: 'Dosa',
  isVeg: true,
  basePrice: 150,
  qty: 1,
  options: [],
  ...over,
});

describe('cart maths (preview only; the database recomputes)', () => {
  it('totals include add-ons and quantity', () => {
    const l = line({ qty: 2, options: [{ id: 'b', name: 'B', price: 20 }] });
    expect(cartTotal([l])).toBe(340);
    expect(cartCount([l, line({ key: 'x', qty: 3 })])).toBe(5);
  });

  it('same dish with the same add-ons merges; qty is capped at 20', () => {
    let c = addLine([], line({ qty: 15 }));
    c = addLine(c, line({ qty: 10 }));
    expect(c).toHaveLength(1);
    expect(c[0].qty).toBe(20);
    expect(lineKey('i1', ['b', 'a'])).toBe(lineKey('i1', ['a', 'b']));
  });

  it('qty 0 removes the line', () => {
    expect(setQty([line()], 'i1', 0)).toEqual([]);
  });

  it('single-choice groups behave like radio buttons; max is respected', () => {
    let s = toggleOption(spice, new Set(), 'mild');
    s = toggleOption(spice, s, 'hot');
    expect([...s]).toEqual(['hot']);
    let e = toggleOption(extra, new Set(), 'a');
    e = toggleOption(extra, e, 'b');
    e = toggleOption(extra, e, 'c'); // third one refused (max 2)
    expect([...e].sort()).toEqual(['a', 'b']);
  });

  it('required groups must be filled', () => {
    expect(invalidGroups([spice, extra], new Set())).toEqual(['g1']);
    expect(invalidGroups([spice, extra], new Set(['hot']))).toEqual([]);
  });

  it('the order payload never contains prices', () => {
    const payload = toOrderPayload([line({ options: [{ id: 'a', name: 'A', price: 10 }] })]);
    expect(JSON.stringify(payload)).not.toMatch(/price|total/);
    expect(payload).toEqual([{ item_id: 'i1', qty: 1, options: [{ option_id: 'a', qty: 1 }] }]);
  });

  it('saved cart drops items that went out of stock and refreshes prices', () => {
    const menu: CustomerCategory[] = [
      {
        id: 'c',
        name: 'Mains',
        items: [
          {
            id: 'i1',
            name: 'Dosa',
            description: null,
            price: 160,
            image_url: null,
            is_veg: true,
            is_available: true,
            groups: [extra],
          },
          {
            id: 'i2',
            name: 'Idli',
            description: null,
            price: 60,
            image_url: null,
            is_veg: true,
            is_available: false,
            groups: [],
          },
        ],
      },
    ];
    const out = reconcileCart(
      [line({ options: [{ id: 'a', name: 'A', price: 5 }] }), line({ key: 'i2', itemId: 'i2' })],
      menu,
    );
    expect(out).toHaveLength(1);
    expect(out[0].basePrice).toBe(160);
    expect(out[0].options[0].price).toBe(10);
  });
});

describe('dishes that sold out while in the cart', () => {
  const dish = (id: string, is_available: boolean) => ({
    id,
    name: id,
    description: null,
    price: 10,
    image_url: null,
    is_veg: true,
    is_available,
    groups: [],
  });
  const line = (id: string) => ({
    key: id,
    itemId: id,
    name: id,
    isVeg: true,
    basePrice: 10,
    qty: 1,
    options: [],
  });
  it('names them once, and nothing when all is fine', () => {
    const cart = [line('Tikka'), line('Naan')];
    const menu = (ok: boolean) => [
      { id: 'c', name: 'c', items: [dish('Tikka', ok), dish('Naan', true)] },
    ];
    expect(lostDishes(cart, menu(false))).toEqual(['Tikka']);
    expect(lostDishes(cart, menu(true))).toEqual([]);
  });
});
