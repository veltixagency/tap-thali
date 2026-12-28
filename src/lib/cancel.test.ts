import { describe, expect, it } from 'vitest';
import {
  billOwner,
  CANCEL_REASONS,
  reasonLabel,
  reasonReady,
  reasonText,
  tableToken,
} from './cancel';

describe('cancel reasons', () => {
  it('has the five reasons the database accepts', () => {
    expect(CANCEL_REASONS).toEqual([
      'wrong_item',
      'too_slow',
      'changed_plan',
      'ordered_twice',
      'other',
    ]);
    for (const r of CANCEL_REASONS) expect(reasonLabel(r)).not.toBe('');
  });

  it('needs a reason, and words for "Something else"', () => {
    expect(reasonReady(null, '')).toBe(false);
    expect(reasonReady('too_slow', '')).toBe(true);
    expect(reasonReady('other', '  ab ')).toBe(false);
    expect(reasonReady('other', 'friend ordered')).toBe(true);
  });

  it('shows the guest words for "Something else"', () => {
    expect(reasonText('other', 'friend ordered')).toBe('friend ordered');
    expect(reasonText('too_slow', null)).toBe('Taking too long');
    expect(reasonText(null, null)).toBe('');
  });
});

describe('table token', () => {
  it('is G-n and never T-n (T4 means table 4)', () => {
    expect(tableToken(3)).toBe('G-3');
    expect(tableToken(null)).toBeNull();
    expect(tableToken(0)).toBeNull();
  });
});

describe('whose bill it is', () => {
  const round = (status: string, customer_name: string | null, token_no: number | null) => ({
    status,
    customer_name,
    token_no,
  });
  it('latest name, and the token of every accepted order', () => {
    expect(
      billOwner({
        rounds: [
          round('accepted', 'Riya', 12),
          round('rejected', 'X', null),
          round('accepted', 'Riya S', 19),
        ],
      }),
    ).toEqual({ name: 'Riya S', tokens: ['G-12', 'G-19'] });
  });
  it('old bills without name or token stay empty', () => {
    expect(billOwner({ rounds: [round('accepted', null, null)] })).toEqual({
      name: null,
      tokens: [],
    });
  });
});
