import { describe, expect, it } from 'vitest';
import { featureOn } from './features';

describe('featureOn', () => {
  it('missing or old data means on', () => {
    expect(featureOn(undefined, 'parcel')).toBe(true);
    expect(featureOn({}, 'wifi')).toBe(true);
  });
  it('only an explicit false switches off', () => {
    expect(featureOn({ parcel: false }, 'parcel')).toBe(false);
    expect(featureOn({ parcel: false }, 'reviews')).toBe(true);
  });
});
