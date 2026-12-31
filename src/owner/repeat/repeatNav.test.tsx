import { describe, expect, it } from 'vitest';
import { navFor, redirectFor } from '../OwnerLayout';

const both = { repeat: true };
const only = { ordering: false, repeat: true };
const paths = (f: Parameters<typeof navFor>[0], owner = true) => navFor(f, owner).map((i) => i.to);

describe('what the owner sees for each switch', () => {
  it('ordering without Repeat guests: exactly the old menu bar', () => {
    expect(paths({})).toEqual([
      '/owner',
      '/owner/menu',
      '/owner/tables',
      '/owner/history',
      '/owner/analytics',
      '/owner/offers',
      '/owner/settings',
    ]);
    expect(redirectFor({}, '/owner/menu')).toBeNull();
    expect(redirectFor({}, '/owner/repeat')).toBe('/owner');
    expect(redirectFor(undefined, '/owner')).toBeNull();
  });
  it('both: the old bar plus Repeat', () => {
    expect(paths(both)).toContain('/owner/repeat');
    expect(paths(both)).toHaveLength(8);
    expect(redirectFor(both, '/owner')).toBeNull();
    expect(redirectFor(both, '/owner/repeat/offers')).toBeNull();
  });
  it('Repeat only: no ordering page is left', () => {
    expect(paths(only).every((p) => /repeat|settings/.test(p))).toBe(true);
    for (const p of ['/owner', '/owner/', '/owner/menu', '/owner/tables/print', '/owner/history'])
      expect(redirectFor(only, p)).toBe('/owner/repeat');
    expect(redirectFor(only, '/owner/settings')).toBeNull();
  });
  it('staff see the counter page, not guests or offers', () => {
    expect(paths(only, false)).toEqual(['/owner/repeat', '/owner/settings']);
  });
});
