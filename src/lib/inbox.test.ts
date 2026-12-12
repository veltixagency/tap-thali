import { describe, expect, it } from 'vitest';
import { isLate, sortInbox, waitedMinutes } from './live';

const at = (min: number) => new Date(Date.UTC(2026, 11, 12, 12, min)).toISOString();
const now = Date.UTC(2026, 11, 12, 12, 10);

describe('order inbox', () => {
  it('puts the oldest order first, ties by table then round', () => {
    const list = [
      { id: 'c', placed_at: at(5), table_number: 2, round_no: 1 },
      { id: 'a', placed_at: at(1), table_number: 9, round_no: 1 },
      { id: 'b', placed_at: at(5), table_number: 1, round_no: 2 },
    ];
    expect(sortInbox(list).map((o) => o.id)).toEqual(['a', 'b', 'c']);
    expect(list[0].id).toBe('c'); // does not change the original list
  });

  it('turns red at 3 minutes, never shows negative minutes', () => {
    expect(waitedMinutes(at(8), now)).toBe(2);
    expect(isLate(at(8), now)).toBe(false);
    expect(isLate(at(7), now)).toBe(true);
    expect(waitedMinutes(at(15), now)).toBe(0); // phone clock behind
  });
});
