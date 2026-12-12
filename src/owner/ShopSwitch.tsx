import { useState } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import type { LiveTable } from '../lib/live';
import { t } from '../lib/strings';
import { Button, Modal, useToast } from '../ui';

/**
 * Ordering switches, opened from the Live page.
 * - Table orders: one tap stops (or starts) new orders from every table QR.
 * - Parcel orders: one tap stops (or starts) new orders from the Parcel QR.
 *   The two are separate. Running bills / parcels can still be paid and finished.
 * - Tables: tap tables to switch ordering off/on, or "Close all" / "Open all".
 */
export function ShopSwitchSheet({
  open,
  accepting,
  parcelAccepting,
  hasParcelQr,
  tables,
  offTables,
  onClose,
  onChanged,
  onParcelChanged,
}: {
  open: boolean;
  /** Table QR ordering on? */
  accepting: boolean;
  /** Parcel QR ordering on? */
  parcelAccepting: boolean;
  hasParcelQr: boolean;
  tables: LiveTable[];
  offTables: string[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onParcelChanged: (open: boolean) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const off = new Set(offTables);
  const running = tables.filter((x) => x.session).length;

  async function run(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key);
    try {
      await fn();
      await onChanged();
      toast.show(done);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open={open} sheet onClose={onClose} title={t.switchTitle}>
      <div className="flex flex-col gap-4">
        {/* ---------- table orders + parcel orders: one tap each ---------- */}
        <div className="grid gap-3 sm:grid-cols-2">
          <LaneCard
            testId="lane-tables"
            icon="🍽"
            title={t.laneTables}
            on={accepting}
            help={accepting ? t.laneTablesOnHelp : t.laneTablesOffHelp}
            extra={accepting && running > 0 ? `${running} ${t.shopRunningBills}` : null}
            action={accepting ? t.closeTables : t.openTables}
            busy={busy === 'tables'}
            disabled={busy !== null}
            onTap={() =>
              void run(
                'tables',
                () => api.setAcceptingOrders(!accepting),
                accepting ? t.tablesClosedToast : t.tablesOpenedToast,
              )
            }
          />
          <LaneCard
            testId="lane-parcel"
            icon="🛍"
            title={t.laneParcel}
            on={parcelAccepting}
            help={
              !hasParcelQr
                ? t.laneParcelNoQr
                : parcelAccepting
                  ? t.laneParcelOnHelp
                  : t.laneParcelOffHelp
            }
            extra={null}
            action={parcelAccepting ? t.closeParcel : t.openParcel}
            busy={busy === 'parcel'}
            disabled={busy !== null}
            onTap={() =>
              void run(
                'parcel',
                async () => {
                  await api.setParcelAccepting(!parcelAccepting);
                  onParcelChanged(!parcelAccepting);
                },
                parcelAccepting ? t.parcelClosedToast : t.parcelOpenedToast,
              )
            }
          />
        </div>

        {/* ---------- tables ---------- */}
        <div className="flex flex-col gap-3 rounded-3xl bg-surface-2 p-4">
          <div>
            <p className="text-base font-extrabold">{t.tablesSwitchTitle}</p>
            <p className="text-sm text-muted">{t.tablesSwitchHelp}</p>
          </div>
          <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {tables.map((tb) => {
              const isOff = off.has(tb.id);
              return (
                <li key={tb.id}>
                  <button
                    type="button"
                    aria-pressed={!isOff}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        tb.id,
                        () => api.setTablesOrdering([tb.id], !isOff),
                        `${t.table} ${tb.number} · ${isOff ? t.tableOnToast : t.tableOffToast}`,
                      )
                    }
                    className={`flex min-h-16 w-full flex-col items-center justify-center rounded-2xl border-2 text-lg font-extrabold transition disabled:opacity-60 ${
                      isOff
                        ? 'border-[#f2b8b5] bg-[#fff6f5] text-[#a3251d]'
                        : 'border-[#bfe5cd] bg-surface text-[#1e7a44]'
                    }`}
                  >
                    {tb.number}
                    <span className="text-[11px] font-bold uppercase">
                      {busy === tb.id ? '…' : isOff ? t.tableOffShort : t.tableOnShort}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="grid grid-cols-2 gap-2">
            <Button
              variant="secondary"
              loading={busy === 'alloff'}
              disabled={busy !== null}
              onClick={() =>
                void run('alloff', () => api.setTablesOrdering(null, true), t.allTablesOffToast)
              }
            >
              {t.closeAllTables}
            </Button>
            <Button
              variant="secondary"
              loading={busy === 'allon'}
              disabled={busy !== null}
              onClick={() =>
                void run('allon', () => api.setTablesOrdering(null, false), t.allTablesOnToast)
              }
            >
              {t.openAllTables}
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

/** One ordering lane (tables or parcel): status + a single big button. */
function LaneCard({
  testId,
  icon,
  title,
  on,
  help,
  extra,
  action,
  busy,
  disabled,
  onTap,
}: {
  testId: string;
  icon: string;
  title: string;
  on: boolean;
  help: string;
  extra: string | null;
  action: string;
  busy: boolean;
  disabled: boolean;
  onTap: () => void;
}) {
  return (
    <div
      data-testid={testId}
      className={`flex flex-col gap-3 rounded-3xl p-4 ${on ? 'bg-[#e3f4ea]' : 'bg-[#fde8e8]'}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-extrabold uppercase tracking-wide text-ink-2">
            <span aria-hidden>{icon}</span> {title}
          </p>
          <p className={`text-lg font-extrabold ${on ? 'text-[#1e7a44]' : 'text-[#a3251d]'}`}>
            {on ? t.laneOn : t.laneOff}
          </p>
          <p className="mt-0.5 text-sm text-ink-2">{help}</p>
        </div>
        <span
          aria-hidden
          className={`mt-1 h-3.5 w-3.5 shrink-0 rounded-full ${
            on ? 'animate-pulse bg-[#1e7a44]' : 'bg-[#a3251d]'
          }`}
        />
      </div>
      {extra && <p className="rounded-2xl bg-white/70 p-2.5 text-sm font-semibold">{extra}</p>}
      <Button
        block
        variant={on ? 'danger' : 'primary'}
        loading={busy}
        disabled={disabled}
        onClick={onTap}
        aria-pressed={on}
      >
        {action}
      </Button>
    </div>
  );
}
