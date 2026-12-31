import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { featureOn } from '../lib/features';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { ACCEPTED_TYPES, compressImage } from '../lib/image';
import { t } from '../lib/strings';
import { fieldErrors, isGoogleReviewUrl, settingsSchema } from '../lib/validation';
import { useAuth } from '../lib/auth';
import {
  Button,
  IconMoon,
  IconPin,
  IconStar,
  IconStore,
  IconSun,
  IconWallet,
  IconWifi,
  Input,
  PageHeader,
  Toggle,
  useToast,
} from '../ui';
import { useOwner } from './OwnerLayout';
import { BlockedSection } from './BlockedSection';
import { GstCard } from './GstCard';
import { AlertSoundCard, SecurityCard, SettingsCard } from './SettingsBits';
import { KotCard } from './KotCard';
import { StaffSection } from './StaffSection';

export function SettingsPage() {
  const { restaurant, setRestaurant, isOwner, dark, setDark } = useOwner();
  const toast = useToast();
  const { session } = useAuth();
  const [form, setForm] = useState({
    name: restaurant.name,
    address: restaurant.address ?? '',
    phone: restaurant.phone ?? '',
    gst_registered: restaurant.gst_registered ?? false,
    gstin: restaurant.gstin ?? '',
    upi_id: restaurant.upi_id ?? '',
    upi_payee_name: restaurant.upi_payee_name ?? '',
    tax_percent: String(restaurant.tax_percent),
    strict_mode: restaurant.strict_mode,
    geo_radius_m: String(restaurant.geo_radius_m),
    guest_wifi_name: restaurant.guest_wifi_name ?? '',
    guest_wifi_password: restaurant.guest_wifi_password ?? '',
    google_review_url: restaurant.google_review_url ?? '',
    parcel_pay_mode: restaurant.parcel_pay_mode ?? 'before',
  });
  const [geo, setGeo] = useState<{ lat: number | null; lng: number | null }>({
    lat: restaurant.geo_lat,
    lng: restaurant.geo_lng,
  });
  const [logo, setLogo] = useState<string | null>(restaurant.logo_url);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [locating, setLocating] = useState(false);
  const logoInput = useRef<HTMLInputElement>(null);

  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) =>
    setForm((f) => ({ ...f, [k]: v }));

  async function save(e: FormEvent) {
    e.preventDefault();
    const parsed = settingsSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const updated = await api.updateRestaurant(restaurant.id, {
        ...parsed.data,
        logo_url: logo,
        geo_lat: geo.lat,
        geo_lng: geo.lng,
      });
      setRestaurant(updated);
      initial.current = { form, geo, logo };
      toast.show(t.saved);
    } catch (err) {
      toast.show(friendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  }

  async function onLogo(file: File | undefined) {
    if (!file) return;
    setUploading(true);
    try {
      const blob = await compressImage(file);
      setLogo(await api.uploadMenuImage(restaurant.id, blob, 'logo'));
    } catch (err) {
      const msg =
        err instanceof Error && err.message === 'PHOTO_TYPE'
          ? t.photoWrongType
          : friendlyError(err);
      setErrors((x) => ({ ...x, logo: msg }));
    } finally {
      setUploading(false);
      if (logoInput.current) logoInput.current.value = '';
    }
  }

  function useLocation() {
    if (!navigator.geolocation) return;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeo({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lng: Number(pos.coords.longitude.toFixed(6)),
        });
        setLocating(false);
        toast.show(t.locationSet);
      },
      () => {
        setLocating(false);
        toast.show(t.genericError, 'error');
      },
      { enableHighAccuracy: true, timeout: 15000 },
    );
  }

  const initial = useRef({ form, geo, logo });
  const dirty = JSON.stringify({ form, geo, logo }) !== JSON.stringify(initial.current) && isOwner;

  function discard() {
    setForm(initial.current.form);
    setGeo(initial.current.geo);
    setLogo(initial.current.logo);
    setErrors({});
  }

  const plan = planInfo(restaurant.is_active, restaurant.plan_expires_at);
  // admin feature switches: hide what this restaurant does not have
  const parcelOn = featureOn(restaurant.features, 'parcel');
  const wifiOn = featureOn(restaurant.features, 'wifi');
  const reviewsOn = featureOn(restaurant.features, 'reviews');
  const kotOn = featureOn(restaurant.features, 'kot');
  // Repeat guests only: no payment, GST or ordering settings to show
  const orderingOn = featureOn(restaurant.features, 'ordering');
  const nav = [
    ...(isOwner
      ? [
          { id: 'restaurant', label: t.restaurantSection },
          ...(orderingOn
            ? [
                { id: 'payment', label: t.paymentSection },
                { id: 'gst', label: t.gstSection },
                { id: 'ordering', label: t.orderingSection },
              ]
            : []),
          ...(wifiOn ? [{ id: 'wifi', label: t.wifiSection }] : []),
          ...(reviewsOn ? [{ id: 'reviews', label: t.reviewSection }] : []),
          { id: 'staff', label: t.staffSection },
          ...(orderingOn ? [{ id: 'blocked', label: t.blockedSection }] : []),
        ]
      : []),
    ...(kotOn ? [{ id: 'kot', label: t.kotSection }] : []),
    { id: 'alert', label: t.alertSection },
    { id: 'security', label: t.securitySection },
    { id: 'appearance', label: t.appearanceSection },
  ];

  return (
    <>
      <PageHeader title={t.settingsTitle} />

      {featureOn(restaurant.features, 'coupons') && (
        <Link
          to="/owner/offers"
          className="mb-4 flex items-center gap-3 rounded-3xl border border-line/60 bg-surface p-4 shadow-card md:hidden"
        >
          <span
            aria-hidden
            className="grid size-11 place-items-center rounded-2xl bg-primary-soft text-xl"
          >
            🎉
          </span>
          <span className="flex-1 text-[15px] font-extrabold">{t.offersTitle}</span>
          <span aria-hidden className="text-xl text-muted">
            ›
          </span>
        </Link>
      )}

      {/* ---------- top card: who / which restaurant / plan ---------- */}
      <div className="owner-hero relative mb-5 flex flex-wrap items-center gap-4 overflow-hidden rounded-[1.75rem] p-5 md:p-6">
        <span aria-hidden className="absolute right-5 top-4 grid grid-cols-5 gap-1.5 opacity-50">
          {Array.from({ length: 15 }, (_, i) => (
            <span key={i} className="h-1 w-1 rounded-full bg-white" />
          ))}
        </span>
        {logo ? (
          <img
            src={logo}
            alt=""
            className="h-16 w-16 rounded-2xl object-cover shadow-card ring-4 ring-white/70"
          />
        ) : (
          <span
            aria-hidden
            className="grid h-16 w-16 place-items-center rounded-2xl bg-white text-2xl font-extrabold text-[#1b1b23] shadow-card"
          >
            {restaurant.name.slice(0, 1).toUpperCase()}
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-xl font-extrabold text-[#1b1b23] md:text-2xl">
            {restaurant.name}
          </p>
          <p className="text-sm font-semibold text-[#1b1b23]/70">
            {isOwner ? t.owner : t.staffRole} · {session?.user.email}
          </p>
        </div>
        <span
          className={`rounded-full px-3.5 py-1.5 text-sm font-extrabold ${
            plan.ok ? 'bg-white text-[#1e7a44]' : 'bg-[#a3251d] text-white'
          }`}
        >
          {plan.label}
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-[12.5rem_minmax(0,1fr)]">
        {/* ---------- section menu: pills on phone, list on desktop ---------- */}
        <nav
          aria-label={t.settingsTitle}
          className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 lg:sticky lg:top-6 lg:mx-0 lg:flex-col lg:self-start lg:overflow-visible lg:px-0"
        >
          {nav.map((n) => (
            <a
              key={n.id}
              href={`#${n.id}`}
              onClick={(e) => {
                e.preventDefault();
                document
                  .getElementById(n.id)
                  ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className="no-focus-ring shrink-0 whitespace-nowrap rounded-full bg-surface px-4 py-2.5 text-sm font-bold text-ink-2 shadow-sm ring-1 ring-line/70 hover:text-ink lg:rounded-2xl lg:bg-transparent lg:shadow-none lg:ring-0 lg:hover:bg-surface"
            >
              {n.label}
            </a>
          ))}
        </nav>

        <div className="flex min-w-0 max-w-3xl flex-col gap-5">
          {isOwner && (
            <form id="settings-form" onSubmit={save} className="flex flex-col gap-5" noValidate>
              <SettingsCard
                id="restaurant"
                icon={<IconStore size={22} />}
                title={t.restaurantSection}
                help={t.restaurantHelp}
              >
                <div className="flex flex-col gap-4">
                  <Input
                    label={t.restaurantName}
                    value={form.name}
                    onChange={(e) => set('name', e.target.value)}
                    error={errors.name}
                    maxLength={80}
                  />
                  <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                    <div className="flex items-center gap-3 rounded-2xl bg-surface-2 p-3">
                      {logo ? (
                        <img src={logo} alt="" className="h-14 w-14 rounded-xl object-cover" />
                      ) : (
                        <span
                          aria-hidden
                          className="grid h-14 w-14 place-items-center rounded-xl bg-surface text-xs font-bold text-muted"
                        >
                          {t.logo}
                        </span>
                      )}
                      <Button
                        variant="secondary"
                        loading={uploading}
                        onClick={() => logoInput.current?.click()}
                      >
                        {logo ? t.changePhoto : t.choosePhoto}
                      </Button>
                      <input
                        ref={logoInput}
                        type="file"
                        accept={ACCEPTED_TYPES.join(',')}
                        className="sr-only"
                        tabIndex={-1}
                        aria-label={`${t.logo}: ${t.choosePhoto}`}
                        onChange={(e) => void onLogo(e.target.files?.[0])}
                      />
                    </div>
                    <Input
                      label={t.shopPhone}
                      inputMode="tel"
                      autoComplete="tel"
                      value={form.phone}
                      maxLength={20}
                      onChange={(e) => set('phone', e.target.value)}
                      error={errors.phone}
                    />
                  </div>
                  <Input
                    label={t.shopAddress}
                    help={t.shopAddressHelp}
                    value={form.address}
                    maxLength={200}
                    autoComplete="street-address"
                    onChange={(e) => set('address', e.target.value)}
                    error={errors.address}
                  />
                  {errors.logo && (
                    <p role="alert" className="text-sm font-medium text-danger">
                      {errors.logo}
                    </p>
                  )}
                </div>
              </SettingsCard>

              {orderingOn && (
                <>
                  <SettingsCard
                    id="payment"
                    icon={<IconWallet size={22} />}
                    tone="green"
                    title={t.paymentSection}
                    help={t.paymentHelp}
                  >
                    <div className="flex flex-col gap-4">
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Input
                          label={t.upiId}
                          help={t.upiIdHelp}
                          value={form.upi_id}
                          onChange={(e) => set('upi_id', e.target.value)}
                          error={errors.upi_id}
                          autoCapitalize="none"
                        />
                        <Input
                          label={t.upiPayee}
                          value={form.upi_payee_name}
                          onChange={(e) => set('upi_payee_name', e.target.value)}
                          error={errors.upi_payee_name}
                          maxLength={60}
                        />
                      </div>
                      {parcelOn && (
                        <fieldset className="rounded-2xl bg-surface-2 p-4">
                          <legend className="sr-only">{t.parcelPayTitle}</legend>
                          <p aria-hidden className="mb-3 font-bold">
                            🛍 {t.parcelPayTitle}
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            {(
                              [
                                {
                                  id: 'before',
                                  label: t.parcelPayBefore,
                                  help: t.parcelPayBeforeHelp,
                                },
                                {
                                  id: 'pickup',
                                  label: t.parcelPayPickup,
                                  help: t.parcelPayPickupHelp,
                                },
                              ] as const
                            ).map((o) => (
                              <label
                                key={o.id}
                                className={`flex min-h-11 cursor-pointer gap-3 rounded-2xl border-2 bg-surface p-3 transition ${
                                  form.parcel_pay_mode === o.id
                                    ? 'border-[#6d4aff] shadow-card'
                                    : 'border-transparent'
                                }`}
                              >
                                <input
                                  type="radio"
                                  name="parcel_pay_mode"
                                  value={o.id}
                                  checked={form.parcel_pay_mode === o.id}
                                  onChange={() => set('parcel_pay_mode', o.id)}
                                  className="mt-1 h-5 w-5 shrink-0 accent-[#6d4aff]"
                                />
                                <span>
                                  <span className="block font-extrabold">{o.label}</span>
                                  <span className="block text-sm text-muted">{o.help}</span>
                                </span>
                              </label>
                            ))}
                          </div>
                          {form.parcel_pay_mode !== restaurant.parcel_pay_mode && (
                            <p className="mt-2 text-sm font-semibold text-ink-2">
                              {t.parcelPayChangeNote}
                            </p>
                          )}
                        </fieldset>
                      )}
                    </div>
                  </SettingsCard>

                  <GstCard
                    registered={form.gst_registered}
                    gstin={form.gstin}
                    rate={form.tax_percent}
                    errors={errors}
                    onRegistered={(v) => {
                      set('gst_registered', v);
                      if (v && Number(form.tax_percent) <= 0) set('tax_percent', '5');
                    }}
                    onGstin={(v) => set('gstin', v)}
                    onRate={(v) => set('tax_percent', v)}
                  />

                  <SettingsCard
                    id="ordering"
                    icon={<IconPin size={22} />}
                    tone="blue"
                    title={t.orderingSection}
                    help={t.orderingHelp}
                  >
                    <Toggle
                      label={t.strictMode}
                      description={t.strictModeHelp}
                      checked={form.strict_mode}
                      onChange={(v) => set('strict_mode', v)}
                    />
                    <div className="mt-4 rounded-2xl bg-surface-2 p-4">
                      <h3 className="font-bold">{t.locationSection}</h3>
                      <p className="mb-3 text-sm text-muted">{t.locationHelp}</p>
                      <div className="flex flex-wrap items-end gap-3">
                        <Button variant="secondary" loading={locating} onClick={useLocation}>
                          📍 {t.useMyLocation}
                        </Button>
                        <span className="min-h-11 content-center text-sm font-semibold text-muted">
                          {geo.lat !== null && geo.lng !== null
                            ? `${geo.lat}, ${geo.lng}`
                            : t.locationNotSet}
                        </span>
                        <div className="w-36">
                          <Input
                            label={t.radius}
                            inputMode="numeric"
                            value={form.geo_radius_m}
                            onChange={(e) => set('geo_radius_m', e.target.value)}
                            error={errors.geo_radius_m}
                          />
                        </div>
                      </div>
                    </div>
                  </SettingsCard>
                </>
              )}

              {wifiOn && (
                <SettingsCard
                  id="wifi"
                  icon={<IconWifi size={22} />}
                  tone="violet"
                  title={t.wifiSection}
                  help={t.wifiHelp}
                >
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Input
                      label={t.wifiNameLabel}
                      value={form.guest_wifi_name}
                      maxLength={40}
                      autoComplete="off"
                      onChange={(e) => set('guest_wifi_name', e.target.value)}
                      error={errors.guest_wifi_name}
                    />
                    <Input
                      label={t.wifiPasswordLabel}
                      value={form.guest_wifi_password}
                      maxLength={63}
                      autoComplete="off"
                      onChange={(e) => set('guest_wifi_password', e.target.value)}
                      error={errors.guest_wifi_password}
                    />
                  </div>
                </SettingsCard>
              )}

              {reviewsOn && (
                <SettingsCard
                  id="reviews"
                  icon={<IconStar size={22} />}
                  tone="amber"
                  title={t.reviewSection}
                  help={t.reviewHelp}
                >
                  <div className="flex flex-col gap-3">
                    <Input
                      label={t.googleReviewLabel}
                      help={t.googleReviewHelp}
                      value={form.google_review_url}
                      maxLength={500}
                      inputMode="url"
                      autoCapitalize="none"
                      autoComplete="off"
                      placeholder="https://g.page/r/…/review"
                      onChange={(e) => set('google_review_url', e.target.value)}
                      error={errors.google_review_url}
                    />
                    {isGoogleReviewUrl(form.google_review_url.trim()) && (
                      <a
                        href={form.google_review_url.trim()}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-11 items-center self-start rounded-xl px-1 text-sm font-bold text-accent-text underline underline-offset-4"
                      >
                        {t.googleReviewTest} ↗
                      </a>
                    )}
                  </div>
                </SettingsCard>
              )}
            </form>
          )}

          {isOwner && <StaffSection />}
          {isOwner && orderingOn && <BlockedSection />}

          <KotCard />

          <AlertSoundCard />

          <SecurityCard />

          <SettingsCard
            id="appearance"
            icon={dark ? <IconMoon size={22} /> : <IconSun size={22} />}
            tone="grey"
            title={t.appearanceSection}
          >
            <Toggle label={t.darkMode} checked={dark} onChange={setDark} />
          </SettingsCard>
        </div>
      </div>

      {/* ---------- save bar: only when something changed ---------- */}
      {dirty && (
        <div className="fixed inset-x-3 bottom-[4.75rem] z-30 mx-auto flex max-w-xl items-center gap-3 rounded-2xl bg-[#1b1b23] p-2.5 pl-4 text-white shadow-lg md:bottom-5">
          <p className="flex-1 text-sm font-bold">{t.unsavedChanges}</p>
          <button
            type="button"
            onClick={discard}
            className="min-h-11 rounded-xl px-3 text-sm font-bold text-white/80 hover:text-white"
          >
            {t.discard}
          </button>
          <Button type="submit" form="settings-form" loading={busy}>
            {t.save}
          </Button>
        </div>
      )}
    </>
  );
}

function planInfo(active: boolean, expiresAt: string | null): { ok: boolean; label: string } {
  if (!active) return { ok: false, label: t.planPaused };
  if (!expiresAt) return { ok: true, label: t.planActive };
  const end = new Date(expiresAt);
  if (end.getTime() < Date.now()) return { ok: false, label: t.planEndedShort };
  return {
    ok: true,
    label: `${t.planActiveTill} ${end.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' })}`,
  };
}
