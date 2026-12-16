import { useRef, useState, type FormEvent } from 'react';
import {
  cleanCode,
  couponStatus,
  fetchCoupons,
  offerValueText,
  previewDiscount,
  randomCode,
  saveCoupon,
  setCouponActive,
  setCouponOnce,
  type Coupon,
  type CouponInput,
  type CouponStatus,
} from '../lib/coupons';
import { friendlyError } from '../lib/errors';
import { featureOn } from '../lib/features';
import { formatRupees } from '../lib/format';
import { t } from '../lib/strings';
import { useAsync } from '../lib/useAsync';
import { Button, ErrorState, Input, SkeletonList, Toggle, useToast } from '../ui';
import { useOwner } from './OwnerLayout';

const EMOJIS = ['🪔', '🎉', '💝', '🎄', '🌙', '🎂', '🏏', '🌸'];

const STATUS_LOOK: Record<CouponStatus, { label: string; cls: string }> = {
  live: { label: t.offerLive, cls: 'bg-success-soft text-success' },
  scheduled: { label: t.offerScheduled, cls: 'bg-[#e5efff] text-[#1c64b5]' },
  ended: { label: t.offerEnded, cls: 'bg-surface-2 text-muted' },
  off: { label: t.offerOff, cls: 'bg-danger-soft text-danger' },
};

type Filter = 'all' | CouponStatus;

/** ISO → value for <input type="datetime-local"> in the phone's own time. */
function toLocal(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function fromLocal(v: string): string {
  return new Date(v).toISOString();
}
function niceDate(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function blank(): CouponInput {
  const start = new Date();
  const end = new Date(Date.now() + 3 * 24 * 3600 * 1000);
  end.setHours(23, 59, 0, 0);
  return {
    id: null,
    name: '',
    emoji: '🎉',
    code: randomCode(),
    kind: 'percent',
    value: 10,
    max_discount: 100,
    min_bill: 299,
    scope: 'both',
    starts_at: start.toISOString(),
    ends_at: end.toISOString(),
    max_uses: null,
    per_device: 1,
    show_code: true,
    is_active: true,
  };
}

/** Owner → Offers: festival coupons (list + one form). */
export function CouponsPage() {
  const { restaurant, isOwner } = useOwner();
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(
    () => fetchCoupons(restaurant.id),
    [restaurant.id],
  );
  const [filter, setFilter] = useState<Filter>('all');
  const [form, setForm] = useState<CouponInput | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const formRef = useRef<HTMLElement>(null);

  if (!featureOn(restaurant.features, 'coupons')) {
    return <ErrorState message={friendlyError('FEATURE_OFF')} />;
  }
  if (loading && !data) return <SkeletonList rows={3} />;
  if (error || !data) return <ErrorState onRetry={() => void reload()} />;

  const list = data;
  const count = (s: CouponStatus) => list.filter((c) => couponStatus(c) === s).length;
  const shown = list.filter((c) => filter === 'all' || couponStatus(c) === filter);
  const filters: [Filter, string, number][] = [
    ['all', t.offersFilterAll, list.length],
    ['live', t.offersFilterLive, count('live')],
    ['scheduled', t.offersFilterScheduled, count('scheduled')],
    ['off', t.offersFilterOff, count('off')],
    ['ended', t.offersFilterEnded, count('ended')],
  ];

  function open(c: CouponInput) {
    setForm(c);
    requestAnimationFrame(() =>
      formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    );
  }

  async function toggleOnce(c: Coupon) {
    const on = c.per_device === 0;
    setBusy(c.id);
    try {
      await setCouponOnce(c.id, on);
      toast.show(on ? t.offerOnceOn : t.offerOnceOff);
      await reload();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  async function toggle(c: Coupon) {
    setBusy(c.id);
    try {
      await setCouponActive(c.id, !c.is_active);
      toast.show(c.is_active ? t.offerTurnedOff : t.offerTurnedOn);
      await reload();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <section className="owner-hero relative mb-4 flex flex-wrap items-end justify-between gap-4 overflow-hidden rounded-[1.75rem] px-5 py-5 shadow-card md:px-8 md:py-7">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-extrabold text-[#1b1b23] md:text-[2rem]">{t.offersTitle}</h1>
          <p className="mt-1 text-sm font-medium leading-relaxed text-[#1b1b23]/80 md:text-[15px]">
            {t.offersHero}
          </p>
        </div>
        {isOwner && (
          <button
            type="button"
            onClick={() => open(blank())}
            className="inline-flex min-h-12 items-center gap-2 rounded-2xl bg-[#1b1b23] px-5 text-[15px] font-extrabold text-white"
          >
            <span aria-hidden className="text-lg leading-none">
              +
            </span>
            {t.offersNew}
          </button>
        )}
      </section>

      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[999_1_520px] flex-col gap-3">
          <div
            role="group"
            aria-label={t.offersTitle}
            className="flex flex-wrap gap-1 self-start rounded-2xl border border-line/60 bg-surface p-1"
          >
            {filters.map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                onClick={() => setFilter(id)}
                className={`min-h-10 rounded-xl px-3.5 text-sm font-extrabold ${
                  filter === id ? 'bg-[#1b1b23] text-white' : 'text-muted hover:text-ink'
                }`}
              >
                {label} <span className="opacity-60">{n}</span>
              </button>
            ))}
          </div>

          {shown.length === 0 ? (
            <p className="rounded-3xl border border-dashed border-line bg-surface p-8 text-center text-[15px] font-semibold text-muted">
              {t.offersNone}
            </p>
          ) : (
            <ul className="flex flex-col gap-3">
              {shown.map((c) => {
                const st = couponStatus(c);
                const look = STATUS_LOOK[st];
                return (
                  <li
                    key={c.id}
                    className={`flex flex-col gap-3.5 rounded-3xl border-2 bg-surface p-4 shadow-card md:p-5 ${
                      form?.id === c.id ? 'border-primary' : 'border-transparent'
                    } ${st === 'ended' ? 'opacity-75' : ''}`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        aria-hidden
                        className="grid size-12 shrink-0 place-items-center rounded-2xl bg-primary-soft text-2xl"
                      >
                        {c.emoji}
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 className="truncate text-lg font-extrabold">{c.name}</h2>
                        <p className="text-[13px] font-semibold text-muted">
                          {niceDate(c.starts_at)} – {niceDate(c.ends_at)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-extrabold tracking-wide ${look.cls}`}
                      >
                        {look.label}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-xl border-2 border-dashed border-primary bg-primary-soft px-3 py-1.5 text-base font-extrabold tracking-widest text-accent-text">
                        {c.code}
                      </span>
                      <span className="rounded-xl bg-surface-2 px-3 py-1.5 text-sm font-extrabold">
                        {offerValueText(c)}
                      </span>
                      <span className="rounded-xl bg-surface-2 px-3 py-1.5 text-[13px] font-semibold text-muted">
                        {c.min_bill > 0 ? `${t.offerMin} ${formatRupees(c.min_bill)} · ` : ''}
                        {c.scope === 'both'
                          ? t.offerBoth
                          : c.scope === 'table'
                            ? t.offerTableOnly
                            : t.offerParcelOnly}{' '}
                        ·{' '}
                        {c.per_device === 0
                          ? t.offerRepeatShort
                          : c.per_device === 1
                            ? t.offerOnceShort
                            : `${c.per_device}/${t.offerPerPhone.toLowerCase()}`}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line/60 pt-3">
                      <span className="text-[13px] font-semibold text-muted">
                        {t.offerUsed} <b className="text-ink">{c.used}</b> {t.offerTimes} ·{' '}
                        {t.offerGiven} <b className="text-ink">{formatRupees(c.given)}</b>
                      </span>
                      {isOwner && (
                        <div className="flex flex-wrap items-center gap-2">
                          <Button variant="secondary" onClick={() => open({ ...c })}>
                            {t.edit}
                          </Button>
                          {st !== 'ended' && (
                            <div className="w-44 rounded-xl bg-surface-2 px-3">
                              <Toggle
                                label={t.offerOnce}
                                checked={c.per_device > 0}
                                disabled={busy === c.id}
                                onChange={() => void toggleOnce(c)}
                              />
                            </div>
                          )}
                          {st !== 'ended' && (
                            <div className="w-28">
                              <Toggle
                                label={c.is_active ? t.yes : t.no}
                                checked={c.is_active}
                                disabled={busy === c.id}
                                onChange={() => void toggle(c)}
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {isOwner && form && (
          <section
            ref={formRef}
            aria-label={form.id ? t.offersEdit : t.offersNew}
            className="min-w-0 flex-[1_1_360px] scroll-mt-24 rounded-3xl border border-line/60 bg-surface p-4 shadow-card md:p-5"
          >
            <CouponForm
              key={form.id ?? 'new'}
              start={form}
              onCancel={() => setForm(null)}
              onSaved={async () => {
                setForm(null);
                await reload();
              }}
            />
          </section>
        )}
      </div>
    </>
  );
}

function Pills<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: [T, string][];
  label: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="grid gap-1 rounded-2xl bg-surface-2 p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map(([id, text]) => (
        <button
          key={id}
          type="button"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={`min-h-10 rounded-xl px-2 text-[13px] font-extrabold ${
            value === id ? 'bg-surface text-ink shadow-sm' : 'text-muted'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function CouponForm({
  start,
  onCancel,
  onSaved,
}: {
  start: CouponInput;
  onCancel: () => void;
  onSaved: () => Promise<void>;
}) {
  const { restaurant } = useOwner();
  const toast = useToast();
  const [c, setC] = useState<CouponInput>(start);
  const [value, setValue] = useState(String(start.value));
  const [cap, setCap] = useState(start.max_discount === null ? '' : String(start.max_discount));
  const [min, setMin] = useState(String(start.min_bill));
  const [uses, setUses] = useState(start.max_uses === null ? '' : String(start.max_uses));
  const [once, setOnce] = useState(start.per_device > 0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<'on' | 'off' | null>(null);

  const num = (v: string) => (v.trim() === '' ? null : Number(v));
  const draft = {
    ...c,
    value: Number(value) || 0,
    max_discount: c.kind === 'percent' ? num(cap) : null,
    min_bill: Number(min) || 0,
  };
  const example = Math.max(1200, draft.min_bill);
  const saved = previewDiscount(draft, example);

  async function submit(on: boolean, e?: FormEvent) {
    e?.preventDefault();
    setErr(null);
    const v = Number(value);
    if (
      c.name.trim().length < 2 ||
      !/^[A-Z0-9]{4,15}$/.test(c.code) ||
      !(v > 0) ||
      (c.kind === 'percent' && v > 90) ||
      Date.parse(c.ends_at) <= Date.parse(c.starts_at)
    ) {
      setErr(friendlyError('INPUT_INVALID'));
      return;
    }
    setBusy(on ? 'on' : 'off');
    try {
      await saveCoupon(restaurant.id, {
        ...c,
        value: v,
        max_discount: c.kind === 'percent' ? num(cap) : null,
        min_bill: Number(min) || 0,
        max_uses: num(uses),
        per_device: once ? Math.max(1, start.per_device) : 0,
        is_active: on,
      });
      toast.show(t.offerSaved);
      await onSaved();
    } catch (e2) {
      setErr(friendlyError(e2));
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={(e) => void submit(true, e)} className="flex flex-col gap-4" noValidate>
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-extrabold">{c.id ? t.offersEdit : t.offersNew}</h2>
        <button type="button" onClick={onCancel} className="text-sm font-bold text-muted underline">
          {t.cancel}
        </button>
      </div>

      <Input
        label={t.offerName}
        help={t.offerNameHelp}
        value={c.name}
        maxLength={40}
        onChange={(e) => setC({ ...c, name: e.target.value })}
      />

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-bold">{t.offerIcon}</span>
        <div className="flex flex-wrap gap-2">
          {EMOJIS.map((e) => (
            <button
              key={e}
              type="button"
              aria-pressed={c.emoji === e}
              aria-label={e}
              onClick={() => setC({ ...c, emoji: e })}
              className={`grid size-11 place-items-center rounded-xl border-2 text-xl ${
                c.emoji === e ? 'border-primary bg-primary-soft' : 'border-line bg-surface'
              }`}
            >
              {e}
            </button>
          ))}
        </div>
      </div>

      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Input
            label={t.offerCode}
            help={t.offerCodeHelp}
            value={c.code}
            maxLength={15}
            autoCapitalize="characters"
            onChange={(e) => setC({ ...c, code: cleanCode(e.target.value) })}
          />
        </div>
        <Button
          type="button"
          variant="secondary"
          className="mb-6"
          onClick={() => setC({ ...c, code: randomCode(c.name) })}
        >
          {t.offerMakeCode}
        </Button>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-bold">{t.offerDiscount}</span>
        <Pills
          label={t.offerDiscount}
          value={c.kind}
          onChange={(k) => setC({ ...c, kind: k })}
          options={[
            ['percent', t.offerPercent],
            ['flat', t.offerFlat],
          ]}
        />
        <div className="grid grid-cols-2 gap-2">
          <Input
            label={c.kind === 'percent' ? t.offerPercentValue : t.offerFlatValue}
            inputMode="decimal"
            value={value}
            onChange={(e) => setValue(e.target.value.replace(/[^\d.]/g, ''))}
          />
          {c.kind === 'percent' && (
            <Input
              label={t.offerMax}
              help={t.offerMaxHelp}
              inputMode="decimal"
              value={cap}
              onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ''))}
            />
          )}
          <Input
            label={t.offerMin}
            inputMode="decimal"
            value={min}
            onChange={(e) => setMin(e.target.value.replace(/[^\d.]/g, ''))}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <span className="text-sm font-bold">{t.offerWorksFor}</span>
        <Pills
          label={t.offerWorksFor}
          value={c.scope}
          onChange={(s) => setC({ ...c, scope: s })}
          options={[
            ['both', t.offerBoth],
            ['table', t.offerTableOnly],
            ['parcel', t.offerParcelOnly],
          ]}
        />
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Input
          label={t.offerStarts}
          type="datetime-local"
          value={toLocal(c.starts_at)}
          onChange={(e) => e.target.value && setC({ ...c, starts_at: fromLocal(e.target.value) })}
        />
        <Input
          label={t.offerEnds}
          type="datetime-local"
          value={toLocal(c.ends_at)}
          onChange={(e) => e.target.value && setC({ ...c, ends_at: fromLocal(e.target.value) })}
        />
        <Input
          label={t.offerMaxUses}
          help={t.offerMaxUsesHelp}
          inputMode="numeric"
          value={uses}
          onChange={(e) => setUses(e.target.value.replace(/\D/g, ''))}
        />
      </div>

      <Toggle label={t.offerOnce} description={t.offerOnceHelp} checked={once} onChange={setOnce} />

      <Toggle
        label={t.offerShowCode}
        description={t.offerShowCodeHelp}
        checked={c.show_code}
        onChange={(v) => setC({ ...c, show_code: v })}
      />

      <div className="flex flex-col gap-2.5 rounded-2xl bg-[#121223] p-4 text-white">
        <span className="text-xs font-extrabold tracking-widest text-[#ffb27a]">
          {t.offerGuestSees.toUpperCase()}
        </span>
        <div className="flex items-center gap-3 rounded-xl bg-linear-to-r from-[#ff7622] to-[#ffb21e] p-3 text-[#1b1b23]">
          <span aria-hidden className="text-2xl">
            {c.emoji}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[15px] font-extrabold">
              {c.name || t.offerName} · {offerValueText(draft).toUpperCase()}
            </span>
            <span className="block text-xs font-bold">
              {c.show_code ? `${t.offerUseOnBill} ${c.code} ${t.offerOnBill}` : t.offerNoCodeHint}
              {draft.min_bill > 0 ? ` · ${t.offerAbove} ${formatRupees(draft.min_bill)}` : ''}
            </span>
          </span>
        </div>
        <span className="text-xs text-[#b9bccb]">
          {t.offerExample} {formatRupees(example)} → −{formatRupees(saved)} →{' '}
          {formatRupees(example - saved)}
        </span>
      </div>

      {err && (
        <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm font-bold text-danger">
          {err}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="flex-1" loading={busy === 'on'} disabled={busy !== null}>
          {t.offerSaveOn}
        </Button>
        <Button
          type="button"
          variant="secondary"
          loading={busy === 'off'}
          disabled={busy !== null}
          onClick={() => void submit(false)}
        >
          {t.offerSaveDraft}
        </Button>
      </div>
    </form>
  );
}
