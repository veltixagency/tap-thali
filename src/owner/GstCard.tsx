import { GST_RATES, gstState, halfRate, isGstin, previewGst } from '../lib/gst';
import { t } from '../lib/strings';
import { IconWallet, Input, Toggle } from '../ui';
import { SettingsCard } from './SettingsBits';

/**
 * Settings → GST on bill. One switch (registered or not), GSTIN, rate chips and a live
 * preview of what a guest pays for ₹100. Same GST for table and parcel bills.
 */
export function GstCard({
  registered,
  gstin,
  rate,
  errors,
  onRegistered,
  onGstin,
  onRate,
}: {
  registered: boolean;
  gstin: string;
  /** As typed, e.g. "5" */
  rate: string;
  errors: Record<string, string>;
  onRegistered: (v: boolean) => void;
  onGstin: (v: string) => void;
  onRate: (v: string) => void;
}) {
  const n = Number(rate);
  const rateOk = Number.isFinite(n) && n > 0 && n <= 28;
  const isChip = (GST_RATES as readonly number[]).includes(n);
  const state = isGstin(gstin) ? gstState(gstin.replace(/\s+/g, '').toUpperCase()) : null;
  const p = previewGst(100, rateOk ? n : 0);

  return (
    <SettingsCard
      id="gst"
      icon={<IconWallet size={22} />}
      tone="violet"
      title={t.gstSection}
      help={t.gstHelp}
    >
      <div className="flex flex-col gap-4">
        <div className="rounded-2xl bg-[#fff6e0] px-3 py-1">
          <Toggle
            label={t.gstRegistered}
            description={registered ? t.gstRegisteredHelp : t.gstOffNote}
            checked={registered}
            onChange={onRegistered}
          />
        </div>

        {registered && (
          <>
            <div className="flex flex-col gap-1.5">
              <Input
                label={t.gstin}
                help={state ? undefined : t.gstinHelp}
                value={gstin}
                maxLength={20}
                autoCapitalize="characters"
                autoComplete="off"
                spellCheck={false}
                className="font-extrabold uppercase tracking-wider"
                onChange={(e) => onGstin(e.target.value.toUpperCase())}
                error={errors.gstin}
              />
              {state && !errors.gstin && (
                <p className="text-sm font-bold text-[#1e7a44]">
                  ✓ {t.gstinLooksRight} · {state}
                </p>
              )}
            </div>

            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-bold">{t.gstRate}</legend>
              <div className="grid grid-cols-4 gap-2">
                {GST_RATES.map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={n === r}
                    onClick={() => onRate(String(r))}
                    className={`min-h-12 rounded-2xl border-2 text-base font-extrabold transition ${
                      n === r
                        ? 'border-[#1b1b23] bg-[#1b1b23] text-white'
                        : 'border-line bg-surface text-ink hover:border-ink-2'
                    }`}
                  >
                    {r}%
                  </button>
                ))}
                <button
                  type="button"
                  aria-pressed={!isChip}
                  onClick={() => onRate(isChip ? '' : rate)}
                  className={`min-h-12 rounded-2xl border-2 text-base font-extrabold transition ${
                    !isChip
                      ? 'border-[#1b1b23] bg-[#1b1b23] text-white'
                      : 'border-line bg-surface text-ink hover:border-ink-2'
                  }`}
                >
                  {t.gstOther}
                </button>
              </div>
              {!isChip && (
                <div className="w-40">
                  <Input
                    label={t.gstOtherRate}
                    inputMode="decimal"
                    value={rate}
                    onChange={(e) => onRate(e.target.value)}
                  />
                </div>
              )}
              {errors.tax_percent && (
                <p role="alert" className="text-sm font-medium text-danger">
                  {errors.tax_percent}
                </p>
              )}
            </fieldset>

            {rateOk && (
              <div
                data-testid="gst-preview"
                className="flex flex-col gap-1.5 rounded-2xl bg-surface-2 p-4 text-sm tabular-nums"
              >
                <p className="text-xs font-extrabold uppercase tracking-wider text-muted">
                  {t.gstPreviewTitle}
                </p>
                <Line label={`${t.gstPreviewFood} ₹100`} value={inr2(100)} />
                <Line muted label={`${t.cgst} @ ${halfRate(n)}%`} value={inr2(p.cgst)} />
                <Line muted label={`${t.sgst} @ ${halfRate(n)}%`} value={inr2(p.sgst)} />
                <div className="mt-1 border-t border-line pt-1.5">
                  <Line strong label={t.gstGuestPays} value={inr2(p.total)} />
                </div>
              </div>
            )}
            <p className="text-sm text-muted">{t.gstOnTopNote}</p>
          </>
        )}
      </div>
    </SettingsCard>
  );
}

const inr2 = (n: number) => `₹${n.toFixed(2)}`;

function Line({
  label,
  value,
  muted,
  strong,
}: {
  label: string;
  value: string;
  muted?: boolean;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-3 ${muted ? 'text-ink-2' : ''} ${strong ? 'font-extrabold' : ''}`}
    >
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
