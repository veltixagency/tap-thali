import { useState, type FormEvent } from 'react';
import { featureOn } from '../lib/features';
import { Link } from 'react-router-dom';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { tableUrl } from '../lib/format';
import { t } from '../lib/strings';
import type { DiningTable } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { tableCountSchema } from '../lib/validation';
import { whatsAppLink } from '../lib/plans';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  Input,
  Modal,
  PageHeader,
  SkeletonList,
  useToast,
  IconDownload,
  IconPrint,
  IconRefresh,
} from '../ui';
import { useOwner } from './OwnerLayout';
import { ParcelQrCard } from './ParcelQrCard';
import { QrImage } from './qr';
import { QrStylePicker } from './QrCard';
import { downloadQrCard, tableCardInput } from './qr-card-input';

export function TablesPage() {
  const { restaurant, isOwner } = useOwner();
  const toast = useToast();
  const {
    data: tables,
    error,
    loading,
    reload,
  } = useAsync(() => api.fetchTables(restaurant.id), [restaurant.id]);
  const activeCount = tables?.filter((x) => x.is_active).length ?? 0;
  const [count, setCount] = useState<string | null>(null);
  const [countError, setCountError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [regen, setRegen] = useState<DiningTable | null>(null);
  const [renaming, setRenaming] = useState<DiningTable | null>(null);

  if (loading && !tables) return <SkeletonList rows={4} />;
  if (error || !tables) return <ErrorState onRetry={() => void reload()} />;

  const origin = window.location.origin;
  const limit = restaurant.table_limit ?? 200;
  const atLimit = activeCount >= limit;
  const askLink = whatsAppLink(
    `${t.tablesAskMessage} ${restaurant.name} (/${restaurant.slug}). ${activeCount} ${t.tablesLimitOf} ${limit} ${t.tablesUsed}.`,
  );

  async function applyCount(e: FormEvent) {
    e.preventDefault();
    const parsed = tableCountSchema.safeParse(count ?? activeCount);
    if (!parsed.success) {
      setCountError(`1 – ${limit}`);
      return;
    }
    if (parsed.data > limit) {
      setCountError(`${t.tablesLimitOf} ${limit}: ${t.tablesLimitReached}`);
      return;
    }
    setCountError(null);
    setBusy(true);
    try {
      await api.setTableCount(restaurant.id, parsed.data);
      toast.show(t.saved);
      setCount(null);
      await reload();
    } catch (err) {
      setCountError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function download(table: DiningTable) {
    await downloadQrCard(
      tableCardInput(restaurant, table, origin),
      `${restaurant.slug}-table-${table.number}.png`,
    );
  }

  return (
    <>
      <PageHeader
        title={t.tablesTitle}
        subtitle={t.tablesSubtitle}
        actions={
          <Link
            to="/owner/tables/print"
            className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-primary px-5 text-[15px] font-bold uppercase tracking-wide text-on-primary hover:bg-primary-hover"
          >
            <IconPrint size={20} /> {t.printQr}
          </Link>
        }
      />

      {isOwner && featureOn(restaurant.features, 'parcel') && (
        <ParcelQrCard restaurantName={restaurant.name} slug={restaurant.slug} />
      )}

      {isOwner && <QrStylePicker sample={tables.find((x) => x.is_active) ?? tables[0]} />}

      {isOwner && (
        <Card className="mb-4">
          <form onSubmit={applyCount} className="flex flex-wrap items-end gap-3" noValidate>
            <div className="w-40">
              <Input
                label={t.tableCount}
                inputMode="numeric"
                value={count ?? String(activeCount)}
                onChange={(e) => setCount(e.target.value)}
                error={countError}
              />
            </div>
            <Button type="submit" loading={busy}>
              {t.setTables}
            </Button>
            <p className="basis-full text-sm text-muted">{t.tableCountHelp}</p>
          </form>
          <div className="mt-4 flex flex-col gap-2 border-t border-line pt-4">
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-bold">
                {activeCount} {t.tablesLimitOf} {limit} {t.tablesUsed}
              </span>
              <span className="text-xs font-bold text-muted">{t.planTableLimit}</span>
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-surface-2"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={limit}
              aria-valuenow={activeCount}
              aria-label={t.planTableLimit}
            >
              <div
                className={`h-full rounded-full ${atLimit ? 'bg-[#E5A100]' : 'bg-primary'}`}
                style={{
                  width: `${Math.min(100, Math.round((activeCount / Math.max(1, limit)) * 100))}%`,
                }}
              />
            </div>
            {atLimit && <p className="text-sm text-muted">{t.tablesLimitReached}</p>}
            <a
              href={askLink}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-surface-2 px-4 text-sm font-bold hover:opacity-80"
            >
              {t.tablesAskMore}
            </a>
          </div>
        </Card>
      )}

      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tables.map((table) => (
          <Card as="li" key={table.id} className={table.is_active ? '' : 'opacity-60'}>
            <div className="flex gap-3">
              <QrImage
                text={tableUrl(origin, table.qr_token)}
                size={96}
                alt={`QR ${t.table} ${table.number}`}
              />
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <p className="text-lg font-bold">
                  {t.table} {table.number}
                </p>
                {table.label && <p className="truncate text-sm text-muted">{table.label}</p>}
                <div>
                  <Badge tone={table.is_active ? 'success' : 'neutral'}>
                    {table.is_active ? t.active : t.inactive}
                  </Badge>
                </div>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                variant="secondary"
                onClick={() => void download(table)}
                aria-label={`${t.downloadQr}: ${t.table} ${table.number}`}
                icon={<IconDownload size={18} />}
              >
                {t.downloadQr}
              </Button>
              {isOwner && (
                <>
                  <Button
                    variant="secondary"
                    onClick={() => setRenaming(table)}
                    aria-label={`${t.edit}: ${t.table} ${table.number}`}
                  >
                    {t.edit}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => setRegen(table)}
                    aria-label={`${t.regenerateQr}: ${t.table} ${table.number}`}
                    icon={<IconRefresh size={18} />}
                  >
                    {t.regenerateQr}
                  </Button>
                </>
              )}
            </div>
          </Card>
        ))}
      </ul>

      <ConfirmDialog
        open={regen !== null}
        title={t.regenerateTitle}
        body={t.regenerateBody}
        confirmLabel={t.regenerateQr}
        danger
        loading={busy}
        onCancel={() => setRegen(null)}
        onConfirm={async () => {
          if (!regen) return;
          setBusy(true);
          try {
            await api.regenerateQr(regen.id);
            toast.show(t.regenerated);
            setRegen(null);
            await reload();
          } catch (err) {
            toast.show(friendlyError(err), 'error');
          } finally {
            setBusy(false);
          }
        }}
      />

      {renaming && (
        <TableEditor table={renaming} onClose={() => setRenaming(null)} onSaved={reload} />
      )}
    </>
  );
}

function TableEditor({
  table,
  onClose,
  onSaved,
}: {
  table: DiningTable;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const toast = useToast();
  const [label, setLabel] = useState(table.label ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const clean = label.trim();
    if (clean.length > 40) {
      setError(t.tableLabelHelp);
      return;
    }
    setBusy(true);
    try {
      await api.updateTable(table.id, { label: clean === '' ? null : clean });
      toast.show(t.saved);
      await onSaved();
      onClose();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={`${t.table} ${table.number}`}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Input
          label={t.tableLabel}
          help={t.tableLabelHelp}
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          error={error}
          maxLength={40}
        />
        <Button type="submit" block loading={busy}>
          {t.save}
        </Button>
      </form>
    </Modal>
  );
}
