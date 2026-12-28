/**
 * Feature switches per restaurant. Only the platform admin (Veltix) changes them.
 * The database stores only the ones that are OFF ({"parcel": false}); a missing key means ON,
 * so old restaurants keep everything. The database also refuses switched-off guest actions,
 * so hiding here is for a clean screen, not for safety.
 */
import { t } from './strings';

export const FEATURE_KEYS = ['parcel', 'call_waiter', 'wifi', 'reviews', 'coupons', 'kot'] as const;
export type FeatureKey = (typeof FEATURE_KEYS)[number];

/** What the guest phone receives: every key, always true/false. */
export type GuestFeatures = Record<FeatureKey, boolean>;

/** Raw column from restaurants (owner/admin): only switched-off keys are present. */
export type FeatureFlags = Partial<Record<FeatureKey, boolean>>;

/** ON unless explicitly false. Works for both shapes, and for old data without features. */
export function featureOn(
  flags: FeatureFlags | GuestFeatures | null | undefined,
  key: FeatureKey,
): boolean {
  return flags?.[key] !== false;
}

export const FEATURE_INFO: Record<FeatureKey, { label: string; help: string }> = {
  parcel: { label: t.featureParcel, help: t.featureParcelHelp },
  call_waiter: { label: t.featureCallWaiter, help: t.featureCallWaiterHelp },
  wifi: { label: t.featureWifi, help: t.featureWifiHelp },
  reviews: { label: t.featureReviews, help: t.featureReviewsHelp },
  coupons: { label: t.featureCoupons, help: t.featureCouponsHelp },
  kot: { label: t.featureKot, help: t.featureKotHelp },
};
