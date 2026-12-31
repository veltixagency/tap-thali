import { useState } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import {
  FEATURE_INFO,
  FEATURE_KEYS,
  featureOn,
  PRODUCT_KEYS,
  type FeatureKey,
} from '../lib/features';
import { r } from '../lib/strings-repeat';
import { t } from '../lib/strings';
import type { Restaurant } from '../lib/types';
import { Modal, Toggle, useToast } from '../ui';

/**
 * Admin → restaurant card → Features. One switch per feature; each tap saves at once
 * and the owner's open screens update within a second (no reload needed).
 */
export function FeaturesModal({
  restaurant,
  onClose,
  onChanged,
}: {
  restaurant: Restaurant;
  onClose: () => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [on, setOn] = useState<Record<FeatureKey, boolean>>(
    () =>
      Object.fromEntries(
        [...PRODUCT_KEYS, ...FEATURE_KEYS].map((k) => [k, featureOn(restaurant.features, k)]),
      ) as Record<FeatureKey, boolean>,
  );
  const [busy, setBusy] = useState<FeatureKey | null>(null);

  async function flip(key: FeatureKey, next: boolean) {
    const before = on;
    setOn({ ...on, [key]: next }); // feels instant; undone if the save fails
    setBusy(key);
    try {
      setOn(await api.setRestaurantFeature(restaurant.id, key, next));
      toast.show(`${FEATURE_INFO[key].label} · ${next ? t.featureOnToast : t.featureOffToast}`);
      onChanged();
    } catch (e) {
      setOn(before);
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  const row = (k: FeatureKey, disabled: boolean) => (
    <li
      key={k}
      className={`rounded-2xl border px-4 py-2 transition ${
        on[k] ? 'border-[#BFE3CB] bg-[#F2FBF5]' : 'border-line bg-surface-2'
      } ${busy === k ? 'opacity-70' : ''}`}
    >
      <Toggle
        label={FEATURE_INFO[k].label}
        description={FEATURE_INFO[k].help}
        checked={on[k]}
        disabled={disabled}
        onChange={(v) => void flip(k, v)}
      />
    </li>
  );

  return (
    <Modal open onClose={onClose} title={`${t.featuresTitle}: ${restaurant.name}`}>
      <div className="flex flex-col gap-3">
        <h3 className="text-lg font-extrabold">{r.productsTitle}</h3>
        <ul className="flex flex-col gap-2">{PRODUCT_KEYS.map((k) => row(k, busy !== null))}</ul>
        <h3 className="mt-2 text-lg font-extrabold">{r.orderingParts}</h3>
        <p className="text-sm text-muted">{on.ordering ? t.featuresHelp : r.needsOrdering}</p>
        <ul className="flex flex-col gap-2" data-testid="features-list">
          {FEATURE_KEYS.map((k) => row(k, busy !== null || !on.ordering))}
        </ul>
      </div>
    </Modal>
  );
}
