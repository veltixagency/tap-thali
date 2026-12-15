import { useState } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import type { LiveTable } from '../lib/live';
import { t } from '../lib/strings';
import { Button, Modal, useToast } from '../ui';

/**
 * Ordering switches, opened from the "Shop open / closed" button on the Live page.
 * - Tables: tap a table to switch its ordering off/on, or "Close all" / "Open all".
 * - Parcel orders: one small on/off row for the Parcel QR.
 * Running bills and parcels already ordered can still be paid and finished.
 */
export function ShopSwitchSheet({
  open,
  accepting,
  parcelAccepting,
  hasParcelQr,
  parcelFeature = true,
  tables,
  offTables,
  onClose,
  onChanged,
  onParcelChanged,
}: {
  open: boolean;
  /** Old whole-shop table switch. Turning any table on also turns this back on. */
  accepting: boolean;
  /** Parcel QR ordering on? */
  parcelAccepting: boolean;
  hasParcelQr: boolean;
  /** Admin switch: parcel orders exist for this restaurant. */
  parcelFeature?: boolean;
  tables: LiveTable[];
  offTables: string[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
  onParcelChanged: (open: boolean) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const off = new Set(offTables);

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

  /** Switching a table ON must also lift the old whole-shop switch, or it stays blocked. */
  async function tablesOn(ids: string[] | null) {
    if (!accepting) await api.setAcceptingOrders(true);
    await api.setTablesOrdering(ids, false);
  }

  return (
    <Modal open={open} sheet onClose={onClose} title={t.switchTitle}>
      <div className="flex flex-col gap-3">
        {/* ---------- tables ---------- */}
        <div className="flex flex-col gap-3 rounded-3xl bg-surface-2 p-4">
          <div>
            <p className="text-base font-extrabold">{t.tablesSwitchTitle}</p>
            <p className="text-sm text-muted">{t.tablesSwitchHelp}</p>
          </div>
          <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {tables.map((tb) => {
              // When the old whole-shop switch is off, every table counts as off.
              const isOff = off.has(tb.id) || !accepting;
              return (
                <li key={tb.id}>
                  <button
                    type="button"
                    aria-pressed={!isOff}
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        tb.id,
                        () => (isOff ? tablesOn([tb.id]) : api.setTablesOrdering([tb.id], true)),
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
              onClick={() => void run('allon', () => tablesOn(null), t.allTablesOnToast)}
            >
              {t.openAllTables}
            </Button>
          </div>
        </div>

        {/* ---------- parcel orders: one small on/off row ---------- */}
        {parcelFeature && (
          <div
            data-testid="parcel-switch"
            className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-surface-2 p-4"
          >
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-base font-extrabold">
                <span aria-hidden>🛍</span> {t.laneParcel}
                <span
                  className={`rounded-full px-2 py-0.5 text-[11px] font-extrabold uppercase ${
                    parcelAccepting ? 'bg-[#e3f4ea] text-[#1e7a44]' : 'bg-[#fde8e8] text-[#a3251d]'
                  }`}
                >
                  {parcelAccepting ? t.tableOnShort : t.tableOffShort}
                </span>
              </p>
              {!hasParcelQr && <p className="text-sm text-muted">{t.laneParcelNoQr}</p>}
            </div>
            <Button
              variant="secondary"
              loading={busy === 'parcel'}
              disabled={busy !== null}
              aria-pressed={parcelAccepting}
              onClick={() =>
                void run(
                  'parcel',
                  async () => {
                    await api.setParcelAccepting(!parcelAccepting);
                    onParcelChanged(!parcelAccepting);
                  },
                  parcelAccepting ? t.parcelClosedToast : t.parcelOpenedToast,
                )
              }
            >
              {parcelAccepting ? t.closeParcel : t.openParcel}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
