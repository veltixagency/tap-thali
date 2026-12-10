import { useEffect, useState } from 'react';
import { qrDataUrl } from './qr-utils';

/** QR code image generated in the browser (no external service). */
export function QrImage({ text, size, alt }: { text: string; size: number; alt: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    qrDataUrl(text, Math.max(256, size * 2)).then((url) => alive && setSrc(url));
    return () => {
      alive = false;
    };
  }, [text, size]);
  return src ? (
    <img src={src} alt={alt} width={size} height={size} className="rounded-lg bg-white" />
  ) : (
    <span
      aria-hidden
      className="block animate-pulse rounded-lg bg-surface-2"
      style={{ width: size, height: size }}
    />
  );
}
