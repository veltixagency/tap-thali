import { useState } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import type { LiveTable } from '../lib/live';
import { t } from '../lib/strings';
import { Button, Modal, useToast } from '../ui';

/**
 * Shop switch + table switches, opened from the Live page.
 * - Shop: one tap stops (or starts) ALL new orders. Running bills can still be paid.
 * - Tables: tap tables to switch ordering off/on, or "Close all" / "Open all".
 */
export function ShopSwitchSheet({
  open,
  accepting,
  tables,
  offTables,
  onClose,
  onChanged,
}: {
  open: boolean;
  accepting: boolean;
  tables: LiveTable[];
  offTables: string[];
  onClose: () => void;
  onChanged: () => Promise<void> | void;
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
        {/* ---------- whole shop ---------- */}
        <div
          className={`flex flex-col gap-3 rounded-3xl p-4 ${
            accepting ? 'bg-[#e3f4ea]' : 'bg-[#fde8e8]'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-extrabold uppercase tracking-wide text-ink-2">
                {t.shopSection}
              </p>
              <p
                className={`text-xl font-extrabold ${accepting ? 'text-[#1e7a44]' : 'text-[#a3251d]'}`}
              >
                {accepting ? t.shopOpenNow : t.shopClosedNow}
              </p>
              <p className="mt-0.5 text-sm text-ink-2">
                {accepting ? t.shopOpenHelp : t.shopClosedHelp}
              </p>
            </div>
            <span
              aria-hidden
              className={`mt-1 h-3.5 w-3.5 shrink-0 rounded-full ${
                accepting ? 'animate-pulse bg-[#1e7a44]' : 'bg-[#a3251d]'
              }`}
            />
          </div>
          {!accepting || running === 0 ? null : (
            <p className="rounded-2xl bg-white/70 p-2.5 text-sm font-semibold">
              {running} {t.shopRunningBills}
            </p>
          )}
          <Button
            block
            variant={accepting ? 'danger' : 'primary'}
            loading={busy === 'shop'}
            onClick={() =>
              void run(
                'shop',
                () => api.setAcceptingOrders(!accepting),
                accepting ? t.shopClosedToast : t.shopOpenedToast,
              )
            }
          >
            {accepting ? t.closeShop : t.openShop}
          </Button>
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
