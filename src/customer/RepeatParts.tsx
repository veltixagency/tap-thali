import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { dayMonth } from '../lib/repeat';
import {
  cleanPhone,
  isPhone,
  stampSlots,
  type GuestCard,
  type GuestRules,
  type JoinInput,
  type StampSlot,
} from '../lib/repeat-guest';
import { MONTHS, r } from '../lib/strings-repeat';

/* Guest pieces shared by the offer page (/r/…) and the Tap Thali bill (/t/…). */

const ICON: Record<StampSlot['kind'], string> = {
  gift: 'M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-5 0-5-4-2.5-4S12 7 12 7c0 0 0-4 2.5-4S17 7 12 7',
  visit: 'M5 9h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4zM16 10h1.5a2.5 2.5 0 0 1 0 5H16M8 3v2.5M12 3v2.5',
  free: 'M12 3l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1L3.2 9.4l6.1-.8z',
};
const SLOT_NAME = { gift: r.stampGift, visit: r.stampVisit, free: r.stampFree };

export function StampCard({ rules, stamps }: { rules: GuestRules; stamps: number }) {
  const slots = stampSlots(rules, stamps);
  const full = stamps >= rules.visits_needed;
  const extra = rules.gift_stamp ? 1 : 0;
  return (
    <section
      aria-label={r.cardTitle}
      className="flex flex-col gap-3.5 rounded-3xl bg-surface p-4 shadow-card"
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-extrabold">{full ? r.cardFull : r.cardTitle}</h2>
        <span className="font-bold tabular-nums">
          {Math.min(stamps, rules.visits_needed) + extra} {r.of} {rules.visits_needed + extra}
        </span>
      </div>
      <ul className="grid grid-cols-4 gap-2">
        {slots.map((s, i) => {
          const last = s.kind === 'free';
          const on = s.done || (last && full);
          return (
            <li
              key={i}
              aria-label={`${SLOT_NAME[s.kind]}${s.no ? ` ${s.no}` : ''}, ${on ? r.stampDone : r.stampOpen}`}
              className={`flex h-[74px] flex-col items-center justify-center gap-0.5 rounded-2xl border-2 ${
                last
                  ? on
                    ? 'border-[#1e7a44] bg-[#1e7a44] text-white'
                    : 'border-[#1e7a44] text-[#1e7a44]'
                  : on
                    ? 'border-[#ffb21e] bg-[#ffb21e] text-[#1b1b23]'
                    : 'border-dashed border-[#8f909c] text-ink-2'
              }`}
            >
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="h-7 w-7"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={ICON[s.kind]} />
              </svg>
              <span aria-hidden className="text-[13px] font-bold">
                {s.kind === 'visit' ? s.no : SLOT_NAME[s.kind]}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The counter code with its running time. */
export function CodeBox({ code, expiresAt }: { code: string; expiresAt: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 10_000);
    return () => window.clearInterval(id);
  }, []);
  const left = Math.max(1, Math.min(15, Math.ceil((new Date(expiresAt).getTime() - now) / 60_000)));
  return (
    <section
      aria-label={r.showCode}
      className="guest-up flex items-center gap-3.5 rounded-3xl bg-[#1b1b23] p-[18px] text-white"
    >
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-bold leading-snug">{r.showCode}</h2>
        <p className="mt-0.5 text-sm text-[#dcdce3]">
          {r.codeWorks} {left} {r.minutes}
        </p>
      </div>
      <span
        data-testid="counter-code"
        className="whitespace-nowrap text-4xl font-extrabold tracking-wide text-[#ffb21e]"
      >
        {code}
      </span>
    </section>
  );
}

/** "10% off next time" with its dates and conditions. */
export function OfferNote({ card, onBill }: { card: GuestCard; onBill?: boolean }) {
  if (!card.offer) return null;
  const o = card.offer;
  return (
    <section
      aria-label={r.nextOffer}
      className="flex flex-col gap-1 rounded-3xl bg-[#fff1cf] p-4 text-[#1b1b23]"
    >
      <h2 className="text-xl font-extrabold">
        {o.pct}% {r.nextVisitOff}
      </h2>
      <p className="text-[15px] leading-snug text-[#55452a]">
        {r.offerFrom} {dayMonth(o.from)}, {r.offerTill} {dayMonth(o.until)}. {r.joinRule1}{' '}
        {formatRupees(o.min_bill)}, {r.joinRule2} {formatRupees(o.max)} {r.joinRule3.split(',')[0]}.{' '}
        {onBill ? r.offerBill : r.offerScan}
      </p>
    </section>
  );
}

const FIELD =
  'min-h-12 w-full rounded-xl border bg-surface px-3.5 text-base font-semibold text-ink placeholder:font-normal placeholder:text-muted';

/**
 * Name, WhatsApp number, birthday (optional) and two separate ticks: 18+ (needed) and
 * WhatsApp offers (not needed, never ticked for the guest).
 */
export function JoinForm({
  cafe,
  rules,
  initialName = '',
  onJoin,
}: {
  cafe: string;
  rules: GuestRules;
  initialName?: string;
  onJoin: (j: JoinInput) => Promise<void>;
}) {
  const id = useId();
  const [name, setName] = useState(initialName);
  const [phone, setPhone] = useState('');
  const [day, setDay] = useState('');
  const [month, setMonth] = useState('');
  const [adult, setAdult] = useState(false);
  const [wants, setWants] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{
    at: 'name' | 'phone' | 'birthday' | 'adult' | 'all';
    text: string;
  } | null>(null);
  const days =
    month === '' ? 31 : [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][Number(month) - 1];

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const number = cleanPhone(phone);
    if (name.trim().length < 2)
      return setError({ at: 'name', text: friendlyError('NAME_REQUIRED') });
    if (!isPhone(number)) return setError({ at: 'phone', text: friendlyError('PHONE_INVALID') });
    if ((day === '') !== (month === '') || (day !== '' && Number(day) > days))
      return setError({ at: 'birthday', text: friendlyError('BIRTHDAY_INVALID') });
    if (!adult) return setError({ at: 'adult', text: friendlyError('ADULT_ONLY') });
    setError(null);
    setBusy(true);
    try {
      await onJoin({
        name,
        phone: number,
        day: day === '' ? null : Number(day),
        month: month === '' ? null : Number(month),
        wantsOffers: wants,
        adult,
      });
    } catch (err) {
      setError({ at: 'all', text: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }
  const err = (at: string) =>
    error?.at === at && (
      <p role="alert" id={`${id}-${at}-err`} className="text-sm font-bold text-danger">
        {error.text}
      </p>
    );
  const edge = (at: string) => (error?.at === at ? 'border-danger' : 'border-[#8f909c]');

  return (
    <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-n`} className="text-[15px] font-bold">
          {r.name}
        </label>
        <input
          id={`${id}-n`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={40}
          autoComplete="given-name"
          aria-invalid={error?.at === 'name' || undefined}
          className={`${FIELD} ${edge('name')}`}
        />
        {err('name')}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${id}-p`} className="text-[15px] font-bold">
          {r.phone}
        </label>
        <input
          id={`${id}-p`}
          type="tel"
          inputMode="numeric"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          maxLength={16}
          autoComplete="tel-national"
          aria-describedby={`${id}-ph`}
          aria-invalid={error?.at === 'phone' || undefined}
          className={`${FIELD} ${edge('phone')}`}
        />
        <p id={`${id}-ph`} className="text-sm text-muted">
          {r.phoneSame}
        </p>
        {err('phone')}
      </div>
      {rules.stamps_on && (
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-[15px] font-bold">{r.birthday}</legend>
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label={r.day}
              value={day}
              onChange={(e) => setDay(e.target.value)}
              className={`${FIELD} ${edge('birthday')}`}
            >
              <option value="">{r.day}</option>
              {Array.from({ length: days }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i + 1}
                </option>
              ))}
            </select>
            <select
              aria-label={r.month}
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className={`${FIELD} ${edge('birthday')}`}
            >
              <option value="">{r.month}</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>
                  {m}
                </option>
              ))}
            </select>
          </div>
          {err('birthday')}
        </fieldset>
      )}
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px] font-semibold">
        <input
          type="checkbox"
          checked={adult}
          onChange={(e) => setAdult(e.target.checked)}
          className="size-6 shrink-0 accent-[#1e7a44]"
        />
        {r.adult}
      </label>
      {err('adult')}
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-[15px] leading-snug">
        <input
          type="checkbox"
          checked={wants}
          onChange={(e) => setWants(e.target.checked)}
          className="size-6 shrink-0 accent-[#1e7a44]"
        />
        <span>
          {cafe} {r.wants2} <span className="text-muted">{r.optional}.</span>
        </span>
      </label>
      {err('all')}
      <button
        type="submit"
        disabled={busy}
        aria-busy={busy || undefined}
        className="min-h-14 rounded-2xl bg-[#ffb21e] text-lg font-extrabold text-[#1b1b23] disabled:opacity-60"
      >
        {r.startCard}
      </button>
      <p className="text-sm leading-snug text-muted">
        {r.notice1} {cafe}. {r.notice2}{' '}
        <Link
          to="/privacy"
          target="_blank"
          className="inline-block py-1 font-bold text-ink underline underline-offset-4"
        >
          {r.privacyLink}
        </Link>
      </p>
    </form>
  );
}

/** Heading over the form: what the guest gets, with the conditions written out. */
export function JoinIntro({ rules, tag: Tag = 'h1' }: { rules: GuestRules; tag?: 'h1' | 'h2' }) {
  const free = rules.stamps_on ? `${r.joinFree1} ${rules.visits_needed + 1}.` : null;
  return (
    <div className="flex flex-col gap-1.5">
      <Tag className="text-[26px] font-extrabold leading-tight tracking-tight">
        {rules.offer_on ? `${rules.offer_pct}% ${r.nextVisitOff}` : r.joinTitleStamps}
      </Tag>
      {free && <p className="text-base text-ink-2">{free}</p>}
      {rules.offer_on && (
        <p className="text-sm leading-snug text-muted">
          {r.joinRule1} {formatRupees(rules.offer_min_bill)}, {r.joinRule2}{' '}
          {formatRupees(rules.offer_max)} {r.joinRule3} {rules.offer_days} {r.joinRule4}
        </p>
      )}
    </div>
  );
}

export function PickReward({
  rewards,
  value,
  onPick,
}: {
  rewards: GuestRules['rewards'];
  value: string | null;
  onPick: (id: string) => void;
}) {
  return (
    <div role="radiogroup" aria-label={r.pickFree} className="flex flex-col gap-2.5">
      {rewards.map((w) => {
        const on = w.id === value;
        return (
          <button
            key={w.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onPick(w.id)}
            className={`flex min-h-16 items-center gap-3.5 rounded-2xl border-2 px-4 py-2.5 text-left ${
              on ? 'border-[#1e7a44] bg-success-soft' : 'border-line bg-surface'
            }`}
          >
            <span
              aria-hidden
              className={`size-6 shrink-0 rounded-full bg-white ${on ? 'border-[7px] border-[#1e7a44]' : 'border-2 border-[#8f909c]'}`}
            />
            <span className="min-w-0 flex-1 break-words text-lg font-extrabold">{w.name}</span>
            {w.price > 0 && (
              <span className="text-[15px] text-muted line-through">{formatRupees(w.price)}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
