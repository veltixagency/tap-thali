import { useCallback, useEffect, useState } from 'react';
import { fetchOffers, offerValueText, type Offer } from '../lib/coupons';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';

/**
 * Running offers for this QR. Checked every 20 s and whenever the page comes back,
 * so switching an offer on / off reaches guests within seconds. (Money is always
 * re-checked by the database, so a few seconds of delay can never give a wrong discount.)
 */
export function useOffers(token: string, kind: 'table' | 'parcel', enabled = true) {
  const [offers, setOffers] = useState<Offer[]>([]);
  const load = useCallback(async () => {
    try {
      setOffers(await fetchOffers(token, kind));
    } catch {
      // offline or not signed in yet: keep what we have
    }
  }, [token, kind]);
  useEffect(() => {
    if (!enabled || !token) {
      setOffers([]);
      return;
    }
    void load();
    const timer = window.setInterval(() => void load(), 20_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [enabled, token, load]);
  return { offers, reload: load };
}

function endsText(iso: string): string {
  const ms = Date.parse(iso) - Date.now();
  const days = Math.floor(ms / 86_400_000);
  if (days >= 1) return `${t.offerEndsIn} ${days}d`;
  const hours = Math.max(1, Math.floor(ms / 3_600_000));
  return `${t.offerEndsIn} ${hours}h`;
}

export function OfferBanner({ offers }: { offers: Offer[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  if (offers.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      {offers.map((o) => (
        <section
          key={`${o.name}-${o.ends_at}`}
          aria-label={o.name}
          className="guest-up flex flex-col gap-2.5 rounded-3xl bg-linear-to-r from-[#ff7622] to-[#ffb21e] p-3.5 text-[#1b1b23] shadow-[0_14px_28px_-16px_rgb(255_118_34/0.9)]"
        >
          <div className="flex items-center gap-3">
            <span aria-hidden className="text-3xl leading-none">
              {o.emoji}
            </span>
            <div className="min-w-0">
              <p className="text-base font-extrabold leading-tight">
                {o.name} · {offerValueText(o).toUpperCase()}
              </p>
              <p className="text-xs font-bold">
                {o.min_bill > 0 ? `${t.offerAbove} ${formatRupees(o.min_bill)} · ` : ''}
                {endsText(o.ends_at)}
              </p>
            </div>
          </div>
          {o.code ? (
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(o.code ?? '');
                  setCopied(o.code);
                } catch {
                  setCopied(null);
                }
              }}
              className="flex min-h-11 items-center justify-between rounded-xl border-2 border-dashed border-[#1b1b23]/50 bg-white/55 pl-3.5 pr-1.5 text-[17px] font-extrabold tracking-widest"
            >
              {o.code}
              <span className="rounded-lg bg-[#1b1b23] px-2.5 py-1.5 text-xs tracking-normal text-white">
                {copied === o.code ? t.couponCopied : t.couponCopy}
              </span>
            </button>
          ) : (
            <p className="rounded-xl bg-white/55 px-3 py-2 text-sm font-bold">
              {t.offerNoCodeHint}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}
