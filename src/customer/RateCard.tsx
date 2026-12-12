import { useState } from 'react';
import { friendlyError } from '../lib/errors';
import { rateBill } from '../lib/customer';
import { t } from '../lib/strings';
import { Button, Textarea } from '../ui';

const WORDS = t.rateWords.split('|');

function Star({ filled, size = 34 }: { filled: boolean; size?: number }) {
  return (
    <svg aria-hidden width={size} height={size} viewBox="0 0 24 24">
      <path
        d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"
        fill={filled ? '#ffb21e' : 'transparent'}
        stroke={filled ? '#e59a00' : 'currentColor'}
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Optional 1–5 star rating with a short comment, shown after the bill is paid. */
export function RateCard({
  sessionId,
  save,
  mine,
  onSaved,
}: {
  /** Table bill being rated (uses rateBill). */
  sessionId?: string;
  /** Or any other save call, e.g. a parcel rating. */
  save?: (stars: number, comment: string) => Promise<{ stars: number; comment: string | null }>;
  mine: { stars: number; comment: string | null } | null;
  onSaved: () => void;
}) {
  const [stars, setStars] = useState(mine?.stars ?? 0);
  const [comment, setComment] = useState(mine?.comment ?? '');
  const [editing, setEditing] = useState(!mine);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(mine);

  if (saved && !editing) {
    return (
      <section
        aria-label={t.rateTitle}
        className="guest-up flex items-center gap-3 rounded-3xl border border-[#ffb21e]/50 bg-linear-to-r from-primary-soft to-surface p-4 shadow-card"
      >
        <div className="min-w-0 flex-1">
          <p role="status" className="text-[15px] font-extrabold">
            {t.rateThanks}
          </p>
          <p
            className="mt-1 flex text-muted"
            aria-label={`${saved.stars} ${saved.stars === 1 ? t.rateStar : t.rateStars}`}
          >
            {[1, 2, 3, 4, 5].map((n) => (
              <Star key={n} filled={n <= saved.stars} size={20} />
            ))}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setEditing(true)}
          className="min-h-11 rounded-xl px-3 text-sm font-bold text-accent-text underline underline-offset-4"
        >
          {t.rateChange}
        </button>
      </section>
    );
  }

  const submit = async () => {
    if (!stars) return;
    setBusy(true);
    setError(null);
    try {
      const r = save ? await save(stars, comment) : await rateBill(sessionId ?? '', stars, comment);
      setSaved(r);
      setEditing(false);
      onSaved();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section
      aria-label={t.rateTitle}
      className="guest-up relative overflow-hidden rounded-3xl border border-line/70 bg-surface p-4 shadow-card"
    >
      <span
        aria-hidden
        className="absolute inset-x-0 top-0 h-1.5 bg-linear-to-r from-[#ffc547] via-[#ff9f0a] to-[#f25c54]"
      />
      <h2 className="mt-1 text-lg font-extrabold">{t.rateTitle}</h2>
      <p className="text-sm text-muted">{t.rateSubtitle}</p>
      <div
        role="radiogroup"
        aria-label={t.rateTitle}
        className="mt-3 flex items-center justify-center gap-1 text-line"
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={stars === n}
            aria-label={`${n} ${n === 1 ? t.rateStar : t.rateStars}`}
            onClick={() => setStars(n)}
            className={`grid h-12 w-12 place-items-center rounded-full transition active:scale-90 ${
              n <= stars ? 'guest-pop' : ''
            }`}
          >
            <Star filled={n <= stars} />
          </button>
        ))}
      </div>
      <p className="mt-1 h-5 text-center text-sm font-extrabold text-accent-text" aria-hidden>
        {stars ? WORDS[stars - 1] : ''}
      </p>
      {stars > 0 && (
        <div className="guest-up mt-2 flex flex-col gap-3">
          <Textarea
            label={t.rateCommentLabel}
            value={comment}
            maxLength={300}
            placeholder={t.rateCommentPlaceholder}
            onChange={(e) => setComment(e.target.value)}
          />
          {error && (
            <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm font-bold text-danger">
              {error}
            </p>
          )}
          <Button block loading={busy} onClick={() => void submit()}>
            {t.rateSend}
          </Button>
        </div>
      )}
    </section>
  );
}
