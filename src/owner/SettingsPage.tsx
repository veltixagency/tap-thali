import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { ACCEPTED_TYPES, compressImage } from '../lib/image';
import { t } from '../lib/strings';
import { fieldErrors, settingsSchema } from '../lib/validation';
import { Button, Card, Input, PageHeader, Toggle, useToast } from '../ui';
import { useOwner } from './OwnerLayout';
import { StaffSection } from './StaffSection';

export function SettingsPage() {
  const { restaurant, setRestaurant, isOwner, dark, setDark } = useOwner();
  const toast = useToast();
  const [form, setForm] = useState({
    name: restaurant.name,
    brand_color: restaurant.brand_color,
    upi_id: restaurant.upi_id ?? '',
    upi_payee_name: restaurant.upi_payee_name ?? '',
    tax_percent: String(restaurant.tax_percent),
    strict_mode: restaurant.strict_mode,
    geo_radius_m: String(restaurant.geo_radius_m),
    guest_wifi_name: restaurant.guest_wifi_name ?? '',
    guest_wifi_password: restaurant.guest_wifi_password ?? '',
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

  return (
    <>
      <PageHeader title={t.settingsTitle} />
      <div className="flex max-w-2xl flex-col gap-4">
        {isOwner && (
          <form onSubmit={save} className="flex flex-col gap-4" noValidate>
            <Card>
              <h2 className="mb-3 text-lg font-bold">{t.restaurantSection}</h2>
              <div className="flex flex-col gap-4">
                <Input
                  label={t.restaurantName}
                  value={form.name}
                  onChange={(e) => set('name', e.target.value)}
                  error={errors.name}
                  maxLength={80}
                />
                <div className="flex items-center gap-4">
                  {logo ? (
                    <img src={logo} alt="" className="h-16 w-16 rounded-2xl object-cover" />
                  ) : (
                    <span
                      aria-hidden
                      className="grid h-16 w-16 place-items-center rounded-2xl bg-surface-2 text-muted"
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
                {errors.logo && (
                  <p role="alert" className="text-sm font-medium text-danger">
                    {errors.logo}
                  </p>
                )}
                <div className="flex items-start gap-3">
                  <input
                    type="color"
                    aria-label={t.brandColor}
                    value={form.brand_color}
                    onChange={(e) => set('brand_color', e.target.value.toUpperCase())}
                    className="mt-[1.875rem] h-11 w-14 shrink-0 cursor-pointer rounded-xl border border-line bg-surface"
                  />
                  <div className="flex-1">
                    <Input
                      label={t.brandColor}
                      help={t.brandColorHelp}
                      value={form.brand_color}
                      onChange={(e) => set('brand_color', e.target.value)}
                      error={errors.brand_color}
                      maxLength={7}
                    />
                  </div>
                </div>
              </div>
            </Card>

            <Card>
              <h2 className="mb-3 text-lg font-bold">{t.paymentSection}</h2>
              <div className="flex flex-col gap-4">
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
                <div className="w-40">
                  <Input
                    label={t.taxPercent}
                    inputMode="decimal"
                    value={form.tax_percent}
                    onChange={(e) => set('tax_percent', e.target.value)}
                    error={errors.tax_percent}
                  />
                </div>
                <p className="-mt-2 text-sm text-muted">{t.taxHelp}</p>
              </div>
            </Card>

            <Card>
              <h2 className="mb-3 text-lg font-bold">{t.orderingSection}</h2>
              <Toggle
                label={t.strictMode}
                description={t.strictModeHelp}
                checked={form.strict_mode}
                onChange={(v) => set('strict_mode', v)}
              />
              <div className="mt-4 border-t border-line pt-4">
                <h3 className="font-semibold">{t.locationSection}</h3>
                <p className="mb-3 text-sm text-muted">{t.locationHelp}</p>
                <div className="flex flex-wrap items-end gap-3">
                  <Button variant="secondary" loading={locating} onClick={useLocation}>
                    📍 {t.useMyLocation}
                  </Button>
                  <span className="text-sm text-muted">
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
            </Card>

            <Card>
              <h2 className="text-lg font-bold">{t.wifiSection}</h2>
              <p className="mb-3 text-sm text-muted">{t.wifiHelp}</p>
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
            </Card>

            <div className="sticky bottom-[4.25rem] z-10 -mx-4 border-t border-line bg-bg/95 px-4 py-3 backdrop-blur md:bottom-0 md:mx-0 md:rounded-2xl md:border md:px-3">
              <Button type="submit" block loading={busy}>
                {t.save}
              </Button>
            </div>
          </form>
        )}

        {isOwner && <StaffSection />}

        <Card>
          <h2 className="mb-3 text-lg font-bold">{t.appearanceSection}</h2>
          <Toggle label={t.darkMode} checked={dark} onChange={setDark} />
        </Card>

        <Card>
          <h2 className="mb-3 text-lg font-bold">{t.accountSection}</h2>
          <Link
            to="/password"
            className="inline-flex min-h-12 items-center rounded-xl bg-surface-2 px-5 font-bold"
          >
            {t.changePassword}
          </Link>
        </Card>
      </div>
    </>
  );
}
