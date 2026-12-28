import { useEffect, useRef } from 'react';
import { featureOn } from '../lib/features';
import type { PaperMm } from '../lib/kot';
import { t } from '../lib/strings';
import { Button, IconPrint, Toggle } from '../ui';
import { sampleTicket, useKot } from './kot';
import { ticketNode } from './kotPrint';
import { useOwner } from './OwnerLayout';
import { SettingsCard } from './SettingsBits';

/** Settings → Kitchen printing. Saved on this device only: the one with the printer. */
export function KotCard() {
  const { restaurant } = useOwner();
  const { enabled, settings, change, test } = useKot();
  if (!enabled) return null;
  const parcelOn = featureOn(restaurant.features, 'parcel');

  return (
    <SettingsCard
      id="kot"
      icon={<IconPrint size={22} />}
      tone="blue"
      title={t.kotSection}
      help={t.kotSectionHelp}
    >
      <div className="grid grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_auto]">
        <div className="flex min-w-0 flex-col gap-4">
          <Toggle
            label={t.kotAuto}
            description={t.kotAutoHelp}
            checked={settings.auto}
            onChange={(v) => change({ auto: v })}
          />
          {settings.auto && (
            <div className="flex flex-col gap-1 rounded-2xl bg-surface-2 px-4 py-2">
              <Toggle
                label={t.kotTables}
                checked={settings.table}
                onChange={(v) => change({ table: v })}
              />
              {parcelOn && (
                <Toggle
                  label={t.kotParcels}
                  description={t.kotParcelsHelp}
                  checked={settings.parcel}
                  onChange={(v) => change({ parcel: v })}
                />
              )}
            </div>
          )}
          <div className="flex flex-wrap gap-5">
            <Choice
              label={t.kotPaper}
              value={settings.paper}
              options={[
                { id: 80 as PaperMm, label: '80 mm' },
                { id: 58 as PaperMm, label: '58 mm' },
              ]}
              onChange={(paper) => change({ paper })}
            />
            <Choice
              label={t.kotCopies}
              value={settings.copies}
              options={[
                { id: 1 as 1 | 2, label: '1' },
                { id: 2 as 1 | 2, label: '2' },
              ]}
              onChange={(copies) => change({ copies })}
            />
          </div>
          <Button icon={<IconPrint size={18} />} onClick={test}>
            {t.kotTest}
          </Button>
          <p className="text-sm text-muted">{t.kotTestHelp}</p>
        </div>
        <Preview paper={settings.paper} />
      </div>
    </SettingsCard>
  );
}

function Choice<T extends number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <span className="text-sm font-bold">{label}</span>
      <div role="group" aria-label={label} className="inline-flex rounded-2xl bg-surface-2 p-1">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={o.id === value}
            onClick={() => onChange(o.id)}
            className={`min-h-11 min-w-14 rounded-xl px-4 text-sm font-bold ${
              o.id === value ? 'bg-surface shadow-sm' : 'text-muted'
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The same ticket that goes to the printer. */
function Preview({ paper }: { paper: PaperMm }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.replaceChildren(ticketNode(sampleTicket(), false, paper));
  }, [paper]);
  return (
    <div className="flex min-w-0 overflow-x-auto rounded-2xl bg-[#dcdde4] p-2 sm:p-4">
      <div
        ref={box}
        role="img"
        aria-label={t.kotPreview}
        data-testid="kot-preview"
        className="mx-auto shrink-0 self-start bg-white p-2 shadow-card"
      />
    </div>
  );
}
