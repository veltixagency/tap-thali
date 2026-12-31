import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import * as api from '../../lib/api';
import { friendlyError } from '../../lib/errors';
import { featureOn } from '../../lib/features';
import { ACCEPTED_TYPES, compressImage } from '../../lib/image';
import {
  changeTable,
  repeatUrl,
  saveSettings,
  type CardStyle,
  type CardTone,
  type RepeatSetup,
} from '../../lib/repeat';
import { r } from '../../lib/strings-repeat';
import { t } from '../../lib/strings';
import type { DiningTable, Restaurant } from '../../lib/types';
import { useAsync } from '../../lib/useAsync';
import { tableCountSchema } from '../../lib/validation';
import {
  Button,
  ConfirmDialog,
  ErrorState,
  IconDownload,
  IconPrint,
  Input,
  PageHeader,
  SkeletonList,
  Toggle,
  useToast,
} from '../../ui';
import { useOwner } from '../OwnerLayout';
import { chunk } from '../qr-utils';
import {
  CARD_STYLES,
  CARD_TONES,
  REPEAT_CARD_H,
  REPEAT_CARD_W,
  repeatCardUrl,
  TONES,
  type RepeatCardInput,
} from './cards';
import { Panel, useRepeat } from './RepeatLayout';

const STYLE_NAME: Record<CardStyle, string> = {
  offer: r.styleOffer,
  stamp: r.styleStamp,
  thali: r.styleThali,
};
const TONE_NAME: Record<CardTone, string> = {
  tomato: r.toneTomato,
  wine: r.toneWine,
  emerald: r.toneEmerald,
};

export function cardInput(
  restaurant: Pick<Restaurant, 'name' | 'logo_url'>,
  setup: RepeatSetup,
  table: Pick<DiningTable, 'number' | 'repeat_token'>,
  origin: string,
  look: { style?: CardStyle; tone?: CardTone } = {},
): RepeatCardInput {
  const s = setup.settings;
  return {
    style: look.style ?? s.card_style,
    tone: look.tone ?? s.card_tone,
    url: repeatUrl(origin, table.repeat_token ?? ''),
    cafe: restaurant.name,
    logoUrl: restaurant.logo_url,
    table: table.number,
    offer: s.offer_on ? { pct: s.offer_pct, minBill: s.offer_min_bill, max: s.offer_max } : null,
    visits: s.stamps_on && setup.rewards.some((w) => w.is_active) ? s.visits_needed : null,
  };
}

function CardImage({
  input,
  scale = 2,
  alt,
  className = 'w-full',
}: {
  input: RepeatCardInput;
  scale?: number;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const key = JSON.stringify(input);
  useEffect(() => {
    let alive = true;
    void repeatCardUrl(JSON.parse(key) as RepeatCardInput, scale).then((u) => alive && setSrc(u));
    return () => {
      alive = false;
    };
  }, [key, scale]);
  const style = { aspectRatio: `${REPEAT_CARD_W} / ${REPEAT_CARD_H}` };
  return src ? (
    <img src={src} alt={alt} style={style} className={`block ${className}`} />
  ) : (
    <span
      aria-hidden
      style={style}
      className={`block animate-pulse rounded-lg bg-surface-2 ${className}`}
    />
  );
}

/** Pick a design, then download or print. The design picked here is the one that prints. */
export function RepeatCardsPage() {
  const { restaurant, setRestaurant } = useOwner();
  const { setup, setSetup } = useRepeat();
  const toast = useToast();
  const { data, setData, error, reload } = useAsync(
    () => api.fetchTables(restaurant.id),
    [restaurant.id],
  );
  const [busy, setBusy] = useState(false);
  const [renew, setRenew] = useState<DiningTable | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const origin = window.location.origin;

  async function run(fn: () => Promise<void>, done: string | null = t.saved) {
    setBusy(true);
    try {
      await fn();
      if (done) toast.show(done);
    } catch (e) {
      toast.show(
        e instanceof Error && e.message === 'PHOTO_TYPE' ? t.photoWrongType : friendlyError(e),
        'error',
      );
    } finally {
      setBusy(false);
    }
  }
  const look = (patch: { card_style?: CardStyle; card_tone?: CardTone }) =>
    void run(async () => setSetup(await saveSettings(patch)));

  if (error) return <ErrorState onRetry={() => void reload()} />;
  if (!data) return <SkeletonList rows={3} />;
  const tables = data.filter((x) => x.is_active);
  const sample = tables[0] ?? { number: 1, repeat_token: 'preview' };
  const s = setup.settings;

  return (
    <>
      <PageHeader
        title={r.cardsTitle}
        actions={
          tables.length > 0 && (
            <Link
              to="/owner/repeat/cards/print"
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-primary px-5 text-[15px] font-bold text-on-primary hover:bg-primary-hover"
            >
              <IconPrint size={20} /> {r.printAll}
            </Link>
          )
        }
      />
      {featureOn(restaurant.features, 'ordering') && (
        <p className="mb-4 rounded-2xl bg-lv-mint p-3.5 text-base text-lv-ink">{r.bothNote}</p>
      )}
      <Panel title={r.cardsTitle} help={r.cardsHelp}>
        <div
          role="radiogroup"
          aria-label={r.cardsTitle}
          className="grid max-w-3xl grid-cols-3 gap-2 sm:gap-4"
        >
          {CARD_STYLES.map((style) => {
            const on = style === s.card_style;
            return (
              <button
                key={style}
                type="button"
                role="radio"
                aria-checked={on}
                aria-label={STYLE_NAME[style]}
                disabled={busy}
                onClick={() => !on && look({ card_style: style })}
                className={`flex min-w-0 flex-col items-center gap-2 rounded-2xl border-[3px] p-1.5 sm:p-2.5 ${
                  on ? 'border-lv-on bg-lv-mint' : 'border-transparent bg-surface-2'
                }`}
              >
                <CardImage input={cardInput(restaurant, setup, sample, origin, { style })} alt="" />
                <span className="text-[15px] font-bold text-ink">{STYLE_NAME[style]}</span>
                {on && <span className="text-sm font-bold text-ink">{r.inUse}</span>}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          {s.card_style === 'offer' && (
            <div role="radiogroup" aria-label={r.colour} className="flex flex-wrap gap-2">
              {CARD_TONES.map((tone) => (
                <button
                  key={tone}
                  type="button"
                  role="radio"
                  aria-checked={tone === s.card_tone}
                  disabled={busy}
                  onClick={() => tone !== s.card_tone && look({ card_tone: tone })}
                  className={`inline-flex min-h-11 items-center gap-2 rounded-full border-2 pl-1.5 pr-3.5 font-bold text-ink ${
                    tone === s.card_tone ? 'border-lv-on' : 'border-line'
                  }`}
                >
                  <span
                    aria-hidden
                    className="size-7 rounded-full"
                    style={{ background: TONES[tone][0] }}
                  />
                  {TONE_NAME[tone]}
                </button>
              ))}
            </div>
          )}
          <Button variant="secondary" loading={busy} onClick={() => file.current?.click()}>
            {restaurant.logo_url ? r.changeLogo : r.addLogo}
          </Button>
          <input
            ref={file}
            type="file"
            accept={ACCEPTED_TYPES.join(',')}
            className="sr-only"
            tabIndex={-1}
            aria-label={r.changeLogo}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f)
                void run(async () => {
                  const url = await api.uploadMenuImage(
                    restaurant.id,
                    await compressImage(f),
                    'logo',
                  );
                  setRestaurant(await api.updateRestaurant(restaurant.id, { logo_url: url }));
                });
            }}
          />
        </div>
        <p className="text-[15px] leading-snug text-lv-muted">
          {r.reprint} {r.testScan}
        </p>
      </Panel>

      {!featureOn(restaurant.features, 'ordering') && (
        <TableCount key={tables.length} now={tables.length} onSaved={reload} />
      )}
      <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((table) => (
          <li key={table.id} className="flex flex-col gap-2 rounded-3xl bg-surface p-4 shadow-card">
            <Toggle
              label={`${t.table} ${table.number}`}
              description={table.label ?? undefined}
              checked={!table.repeat_off}
              disabled={busy}
              onChange={(v) =>
                void run(async () => {
                  await changeTable(table.id, { off: !v });
                  setData(data.map((x) => (x.id === table.id ? { ...x, repeat_off: !v } : x)));
                })
              }
            />
            <div className="flex flex-wrap items-center gap-x-4">
              <Button
                variant="secondary"
                icon={<IconDownload size={18} />}
                aria-label={`${t.downloadQr}: ${t.table} ${table.number}`}
                onClick={() =>
                  void run(async () => {
                    const a = document.createElement('a');
                    a.href = await repeatCardUrl(cardInput(restaurant, setup, table, origin), 4);
                    a.download = `${restaurant.slug}-table-${table.number}-card.png`;
                    a.click();
                  }, null)
                }
              >
                {t.downloadQr}
              </Button>
              <button
                type="button"
                disabled={busy}
                aria-label={`${r.newLink}: ${t.table} ${table.number}`}
                onClick={() => setRenew(table)}
                className="min-h-11 font-bold text-lv-ink underline underline-offset-4"
              >
                {r.newLink}
              </button>
            </div>
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={renew !== null}
        danger
        title={r.newLinkTitle}
        body={r.newLinkBody}
        confirmLabel={r.newLink}
        loading={busy}
        onCancel={() => setRenew(null)}
        onConfirm={() =>
          renew &&
          void run(async () => {
            await changeTable(renew.id, { newLink: true });
            setRenew(null);
            await reload();
          })
        }
      />
    </>
  );
}

/** Without ordering there is no Tables page, so the number of tables is set here. */
function TableCount({ now, onSaved }: { now: number; onSaved: () => Promise<void> }) {
  const { restaurant } = useOwner();
  const toast = useToast();
  const limit = restaurant.table_limit ?? 200;
  const [count, setCount] = useState(String(now));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    const n = tableCountSchema.safeParse(count);
    if (!n.success || n.data > limit) return setError(`1 – ${limit}`);
    setError(null);
    setBusy(true);
    try {
      await api.setTableCount(restaurant.id, n.data);
      toast.show(t.saved);
      await onSaved();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(e) => void save(e)} noValidate className="mt-6 flex items-end gap-3">
      <div className="w-40">
        <Input
          label={t.tableCount}
          inputMode="numeric"
          value={count}
          maxLength={3}
          className="bg-surface!"
          onChange={(e) => setCount(e.target.value)}
          error={error}
        />
      </div>
      <Button type="submit" variant="secondary" loading={busy} disabled={count === String(now)}>
        {t.save}
      </Button>
    </form>
  );
}

/** A4, 4 cards (A6 each) per page. "Save as PDF" in the print window works too. */
export function RepeatPrintPage() {
  const { restaurant } = useOwner();
  const { setup } = useRepeat();
  const { data, error, reload } = useAsync(() => api.fetchTables(restaurant.id), [restaurant.id]);
  if (error) return <ErrorState onRetry={() => void reload()} />;
  if (!data) return <SkeletonList rows={3} />;
  const pages = chunk(
    data.filter((x) => x.is_active && !x.repeat_off),
    4,
  );
  return (
    <div>
      <div className="no-print mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">{r.printAll}</h1>
          <p className="text-lv-muted">{r.printHelp}</p>
        </div>
        <div className="flex gap-2">
          <Link
            to="/owner/repeat/cards"
            className="inline-flex min-h-12 items-center rounded-xl bg-surface-2 px-5 font-bold"
          >
            {t.back}
          </Link>
          <Button onClick={() => window.print()} icon={<IconPrint size={20} />}>
            {t.printNow}
          </Button>
        </div>
      </div>
      <div
        className="overflow-x-auto pb-2 print:overflow-visible"
        role="region"
        aria-label={r.printAll}
        tabIndex={0}
      >
        {pages.map((page, i) => (
          <section
            key={i}
            aria-label={`Page ${i + 1}`}
            className="mx-auto mb-6 grid h-[297mm] w-[210mm] shrink-0 grid-cols-2 grid-rows-2 place-items-center bg-white p-[10mm] shadow-card [break-after:page] last:[break-after:auto] print:mb-0 print:h-[274mm] print:w-[190mm] print:p-0 print:shadow-none"
          >
            {page.map((table) => (
              <CardImage
                key={table.id}
                input={cardInput(restaurant, setup, table, window.location.origin)}
                scale={3}
                alt={`QR ${t.table} ${table.number}`}
                className="w-[93mm] outline outline-1 outline-dashed outline-neutral-300"
              />
            ))}
          </section>
        ))}
      </div>
    </div>
  );
}
