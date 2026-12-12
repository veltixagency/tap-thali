import { useState } from 'react';
import { t } from '../lib/strings';
import { isGoogleReviewUrl } from '../lib/validation';

/** Opens the shop's Google Maps page in a new tab. Hidden when the owner set no link. */
export function GoogleReviewCard({ url }: { url: string | null | undefined }) {
  if (!url || !isGoogleReviewUrl(url)) return null;
  return (
    <section
      aria-label={t.googleReviewTitle}
      className="guest-up flex flex-col gap-3 rounded-3xl border border-line/70 bg-surface p-4 shadow-card"
    >
      <div className="flex items-center gap-3">
        <GoogleMark />
        <div className="min-w-0">
          <p className="text-[15px] font-extrabold leading-tight">{t.googleReviewTitle}</p>
          <p className="text-sm text-muted">{t.googleReviewBody}</p>
        </div>
      </div>
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        data-testid="google-review"
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-line bg-surface px-4 text-[15px] font-extrabold text-ink transition active:scale-[0.98]"
      >
        <span aria-hidden className="tracking-[0.15em] text-[#ffb21e]">
          ★★★★★
        </span>
        {t.googleReviewButton} ↗
      </a>
    </section>
  );
}

/** Big "Download receipt" card. `download` builds and saves the PNG. */
export function ReceiptCard({ download }: { download: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <section
      aria-label={t.thanksReceiptTitle}
      className="guest-up flex items-center gap-3 rounded-3xl border border-line/70 bg-surface p-4 shadow-card"
    >
      <span
        aria-hidden
        className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#1b1b23] text-xl text-white"
      >
        🧾
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-extrabold leading-tight">{t.thanksReceiptTitle}</p>
        <p className="text-sm text-muted">{failed ? t.receiptFailed : t.thanksReceiptBody}</p>
      </div>
      <button
        type="button"
        disabled={busy}
        data-testid="download-receipt"
        onClick={async () => {
          setBusy(true);
          setFailed(false);
          try {
            await download();
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
        className="min-h-11 shrink-0 rounded-xl bg-[#1b1b23] px-3 text-sm font-extrabold text-white disabled:opacity-70"
      >
        {busy ? t.preparingReceipt : t.downloadReceipt}
      </button>
    </section>
  );
}

function GoogleMark() {
  return (
    <span
      aria-hidden
      className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-[#f1f3f4]"
    >
      <svg width="26" height="26" viewBox="0 0 24 24">
        <path
          fill="#ea4335"
          d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z"
        />
      </svg>
    </span>
  );
}
