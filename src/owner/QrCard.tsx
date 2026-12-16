import { useEffect, useState } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import type { DiningTable, QrStyle } from '../lib/types';
import { Card, useToast } from '../ui';
import { useOwner } from './OwnerLayout';
import { CARD_H, CARD_W, QR_STYLES, qrCardDataUrl, type QrCardInput } from './qr-card';
import { currentQrStyle, tableCardInput } from './qr-card-input';

/** The card as an image. `width` is the shown width in px; height follows the card shape. */
export function QrCardImage({
  input,
  width,
  alt,
  className = '',
  fill = false,
}: {
  input: QrCardInput;
  width?: number | string;
  alt: string;
  className?: string;
  /** Fill the parent box, keeping the card shape (print sheet). */
  fill?: boolean;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const key = JSON.stringify(input);
  useEffect(() => {
    let alive = true;
    void qrCardDataUrl(JSON.parse(key) as QrCardInput, 2).then((url) => alive && setSrc(url));
    return () => {
      alive = false;
    };
  }, [key]);
  const style = fill
    ? { width: '100%', height: '100%', objectFit: 'contain' as const }
    : { width, height: 'auto', aspectRatio: `${CARD_W} / ${CARD_H}` };
  return src ? (
    <img src={src} alt={alt} style={style} className={`block ${className}`} />
  ) : (
    <span
      aria-hidden
      style={style}
      className={`block animate-pulse rounded-xl bg-surface-2 ${className}`}
    />
  );
}

const STYLE_NAME: Record<QrStyle, string> = {
  saffron: t.qrStyleSaffron,
  malachite: t.qrStyleMalachite,
  ink: t.qrStyleInk,
};

/** Owner picks one of the three designs. Saved on the restaurant, so every device uses it. */
export function QrStylePicker({ sample }: { sample: DiningTable | undefined }) {
  const { restaurant, setRestaurant, isOwner } = useOwner();
  const toast = useToast();
  const [saving, setSaving] = useState<QrStyle | null>(null);
  const chosen = currentQrStyle(restaurant);
  const origin = window.location.origin;
  const demo = sample ?? { number: 1, label: null, qr_token: 'preview' };

  async function pick(style: QrStyle) {
    if (!isOwner || style === chosen || saving) return;
    setSaving(style);
    try {
      const updated = await api.updateRestaurant(restaurant.id, { qr_style: style });
      setRestaurant(updated);
      toast.show(t.saved);
    } catch (err) {
      toast.show(friendlyError(err), 'error');
    } finally {
      setSaving(null);
    }
  }

  return (
    <Card className="mb-4">
      <h2 className="text-lg font-bold">{t.qrDesignTitle}</h2>
      <p className="mb-3 text-sm text-muted">{t.qrDesignHelp}</p>
      <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label={t.qrDesignTitle}>
        {QR_STYLES.map((style) => {
          const on = style === chosen;
          return (
            <button
              key={style}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={!isOwner || saving !== null}
              onClick={() => void pick(style)}
              className={`flex min-w-0 flex-col items-center gap-2 rounded-2xl border-2 p-2 text-center transition ${
                on ? 'border-primary bg-primary/10' : 'border-transparent bg-surface-2'
              } ${saving === style ? 'animate-pulse' : ''} disabled:cursor-default`}
            >
              <QrCardImage
                input={tableCardInput(restaurant, demo, origin, style)}
                width="100%"
                alt=""
                className="rounded-lg shadow-card"
              />
              <span className="text-sm font-bold">{STYLE_NAME[style]}</span>
              {on && (
                <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-on-primary">
                  {t.qrStyleInUse}
                </span>
              )}
            </button>
          );
        })}
      </div>
      <p className="mt-3 text-xs text-muted">{t.qrTestTip}</p>
    </Card>
  );
}
