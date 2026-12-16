import { useState, type FormEvent } from 'react';
import {
  applyCoupon,
  cleanCode,
  offerValueText,
  removeCoupon,
  type BillCoupon,
  type Offer,
} from '../lib/coupons';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';

/**
 * Guest: "Have a coupon?" box on the open bill (table) or parcel order.
 * Sends only the code; the database decides the discount and checks it again later.
 * Shown while an offer is running, or while this bill has a coupon / a note about one.
 */
export function CouponBox({
  token,
  kind,
  coupon,
  offers,
  onChanged,
}: {
  token: string;
  kind: 'table' | 'parcel';
  coupon: BillCoupon | null | undefined;
  offers: Offer[];
  onChanged: () => void | Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const applied = coupon?.code ? coupon : null;
  const removedNote = !applied && coupon?.removed ? coupon.removed : null;

  if (!applied && !removedNote && offers.length === 0) return null;

  async function apply(e: FormEvent) {
    e.preventDefault();
    const c = cleanCode(code);
    if (c.length < 4) {
      setError(friendlyError('COUPON_INVALID'));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await applyCoupon(token, c, kind);
      if (!res.ok) setError(friendlyError(res.error));
      else {
        setCode('');
        await onChanged();
      }
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await removeCoupon(token, kind);
      await onChanged();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      aria-label={t.couponHave}
      className={`guest-up flex flex-col gap-2.5 rounded-3xl border-2 bg-surface p-4 shadow-card ${
        applied ? 'border-success/60' : 'border-primary/30'
      }`}
    >
      <p className="flex items-center gap-2 text-[15px] font-extrabold">
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
          className="text-primary"
        >
          <path d="M3 9a2 2 0 0 0 0 6v3h18v-3a2 2 0 0 0 0-6V6H3zM10 9v6M14 9v6" />
        </svg>
        {t.couponHave}
      </p>

      {removedNote && (
        <p role="status" className="rounded-2xl bg-warning-soft p-3 text-sm font-bold text-warning">
          {removedNote === 'OFFER_ENDED' ? t.couponRemoved : friendlyError(removedNote)}
        </p>
      )}

      {applied ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl bg-success-soft px-3 py-2.5">
          <span className="min-w-0">
            <span className="block text-[15px] font-extrabold text-success">
              {applied.code} {t.couponApplied}
            </span>
            <span className="block text-xs font-bold text-success">
              {(applied.discount ?? 0) > 0
                ? `${t.couponYouSave} ${formatRupees(applied.discount ?? 0)} (${offerValueText({
                    kind: applied.kind ?? 'flat',
                    value: Number(applied.value ?? 0),
                    max_discount: applied.max_discount ?? null,
                  })})`
                : `${t.couponNeedMore1} ${formatRupees(applied.short ?? 0)} ${t.couponNeedMore2}`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void remove()}
            disabled={busy}
            className="min-h-10 shrink-0 rounded-xl bg-surface px-3 text-sm font-extrabold text-danger disabled:opacity-50"
          >
            {t.couponRemove}
          </button>
        </div>
      ) : (
        offers.length > 0 && (
          <form onSubmit={(e) => void apply(e)} className="flex gap-2" noValidate>
            <label className="sr-only" htmlFor={`coupon-${kind}`}>
              {t.couponPlaceholder}
            </label>
            <input
              id={`coupon-${kind}`}
              value={code}
              onChange={(e) => setCode(cleanCode(e.target.value))}
              placeholder={t.couponPlaceholder}
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              maxLength={15}
              className={`min-h-12 min-w-0 flex-1 rounded-2xl border-[1.5px] bg-surface px-3.5 text-[17px] font-extrabold tracking-widest uppercase placeholder:font-semibold placeholder:tracking-normal placeholder:normal-case ${
                error ? 'border-danger' : 'border-line'
              }`}
            />
            <button
              type="submit"
              disabled={busy || code.length < 4}
              className="min-h-12 shrink-0 rounded-2xl bg-[#1b1b23] px-5 text-sm font-extrabold text-white disabled:opacity-50"
            >
              {t.couponApply}
            </button>
          </form>
        )
      )}

      {error && (
        <p role="alert" className="text-sm font-bold text-danger">
          {error}
        </p>
      )}
      <p className="text-xs font-semibold text-muted">{t.couponRecheck}</p>
    </section>
  );
}
