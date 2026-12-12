import { useEffect, useState } from 'react';
import { friendlyError } from '../lib/errors';
import { getParcelQr, makeParcelQr, parcelUrl } from '../lib/parcel';
import { t } from '../lib/strings';
import { Button, ConfirmDialog, IconDownload, IconPrint, IconRefresh, useToast } from '../ui';
import { QrImage } from './qr';
import { qrDataUrl } from './qr-utils';

const PURPLE = '#6D4AFF';

/**
 * Tables page → the restaurant's own Parcel QR (one per restaurant).
 * Nothing exists until the owner taps "Generate". The poster looks like the design:
 * purple frame, "🛍 PARCEL", QR, two short lines, restaurant name.
 */
export function ParcelQrCard({ restaurantName, slug }: { restaurantName: string; slug: string }) {
  const toast = useToast();
  const [token, setToken] = useState<string | null | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const url = token ? parcelUrl(window.location.origin, token) : '';

  // opened from the Live page nudge (#parcel-qr): bring this card into view
  useEffect(() => {
    if (window.location.hash === '#parcel-qr') {
      document.getElementById('parcel-qr')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  useEffect(() => {
    getParcelQr()
      .then(setToken)
      .catch(() => setToken(null));
  }, []);

  async function make(regenerate: boolean) {
    setBusy(true);
    try {
      setToken(await makeParcelQr(regenerate));
      toast.show(regenerate ? t.regenerated : t.saved);
      setConfirm(false);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function poster(): Promise<string> {
    return drawPoster(await qrDataUrl(url, 900), restaurantName);
  }

  async function download() {
    const a = document.createElement('a');
    a.href = await poster();
    a.download = `${slug}-parcel-qr.png`;
    a.click();
  }

  async function print() {
    const img = await poster();
    const w = window.open('', '_blank');
    if (!w) return;
    w.document.write(
      `<title>Parcel QR</title><body style="margin:0;display:grid;place-items:center;min-height:100vh"><img src="${img}" style="width:min(100%,560px)" onload="setTimeout(()=>print(),200)"></body>`,
    );
    w.document.close();
  }

  return (
    <section
      id="parcel-qr"
      className="mb-4 scroll-mt-24 rounded-[1.75rem] border-2 border-[#e4ddf9] bg-surface p-4 shadow-card md:p-5"
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-center">
        {/* poster preview */}
        <div
          className="mx-auto flex w-56 shrink-0 flex-col items-center gap-2 rounded-3xl border-4 bg-white p-4 text-center md:mx-0"
          style={{ borderColor: PURPLE }}
        >
          <span className="text-[11px] font-extrabold uppercase tracking-[0.2em] text-[#4b3fb0]">
            {restaurantName}
          </span>
          <span className="text-2xl font-extrabold">🛍 {t.parcelPosterTitle}</span>
          {token ? (
            <QrImage text={url} size={150} alt={t.parcelQrTitle} />
          ) : (
            <span className="grid h-[150px] w-[150px] place-items-center rounded-xl bg-[#f7f5ff] text-4xl text-[#c9bcff]">
              ?
            </span>
          )}
          <span className="text-xs font-bold text-muted">
            {t.parcelPosterLine1}
            <br />
            {t.parcelPosterLine2}
          </span>
        </div>

        <div className="flex flex-1 flex-col gap-3">
          <div>
            <h2 className="text-lg font-extrabold">🛍 {t.parcelQrTitle}</h2>
            <p className="text-sm text-muted">{t.parcelQrHelp}</p>
          </div>
          {token === undefined ? null : token ? (
            <div className="flex flex-wrap gap-2">
              <Button icon={<IconDownload size={18} />} onClick={() => void download()}>
                {t.parcelQrDownload}
              </Button>
              <Button
                variant="secondary"
                icon={<IconPrint size={18} />}
                onClick={() => void print()}
              >
                {t.parcelQrPrint}
              </Button>
              <Button
                variant="ghost"
                icon={<IconRefresh size={18} />}
                onClick={() => setConfirm(true)}
              >
                {t.parcelQrRegenerate}
              </Button>
            </div>
          ) : (
            <Button loading={busy} onClick={() => void make(false)}>
              {t.parcelQrGenerate}
            </Button>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirm}
        title={t.parcelQrRegenerate}
        body={t.parcelQrRegenerateBody}
        confirmLabel={t.regenerateQr}
        danger
        loading={busy}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void make(true)}
      />
    </section>
  );
}

/** Draws the counter poster (A5-like, 1200×1600) as a PNG. */
async function drawPoster(qrSrc: string, restaurant: string): Promise<string> {
  const W = 1200;
  const H = 1600;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const g = c.getContext('2d')!;
  g.fillStyle = PURPLE;
  g.fillRect(0, 0, W, H);
  // white card
  roundRect(g, 60, 60, W - 120, H - 120, 60);
  g.fillStyle = '#ffffff';
  g.fill();
  g.textAlign = 'center';
  g.fillStyle = '#4B3FB0';
  g.font = '800 44px Sen, system-ui, sans-serif';
  g.fillText(restaurant.toUpperCase().slice(0, 34), W / 2, 200);
  g.fillStyle = '#151726';
  g.font = '800 150px Sen, system-ui, sans-serif';
  g.fillText(`🛍 ${t.parcelPosterTitle}`, W / 2, 380);
  const qr = await loadImage(qrSrc);
  const size = 720;
  g.drawImage(qr, (W - size) / 2, 450, size, size);
  g.fillStyle = '#151726';
  g.font = '700 54px Sen, system-ui, sans-serif';
  g.fillText(t.parcelPosterLine1, W / 2, 1290);
  g.fillStyle = '#5B6072';
  g.font = '600 44px Sen, system-ui, sans-serif';
  g.fillText(t.parcelPosterLine2, W / 2, 1365);
  g.fillStyle = '#B9B3D9';
  g.font = '700 30px Sen, system-ui, sans-serif';
  g.fillText('Tap Thali', W / 2, 1470);
  return c.toDataURL('image/png');
}

function roundRect(
  g: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}
