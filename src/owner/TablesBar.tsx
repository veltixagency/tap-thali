import { useState } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import { billsOf, tableState, type LiveCall, type LiveTable } from '../lib/live';
import { t } from '../lib/strings';
import { useToast } from '../ui';
import { Knob } from './OwnerDock';

type Look = 'free' | 'busy' | 'fresh' | 'bill' | 'call' | 'off';
const LOOK: Record<Look, string> = {
  free: 'text-lv-muted',
  busy: 'bg-lv-mint text-lv-ink',
  fresh: 'bg-lv-new text-[#12211b]',
  bill: 'bg-lv-bill text-white',
  call: 'bg-lv-deep text-white',
  off: 'bg-lv-off text-lv-muted',
};
const CALL: Record<LiveCall['kind'], string> = {
  waiter: t.callWaiter,
  water: t.callWater,
  clean: t.callClean,
  cutlery: t.callCutlery,
};

/** What a table tile says: the one thing that matters most right now. */
export function tileFor(
  tb: LiveTable,
  opts: { on: boolean; strict: boolean; call?: LiveCall['kind'] },
): { look: Look; top: string; sub: string; tapOpens: boolean } {
  const bills = billsOf(tb);
  const st = tableState(tb, opts.strict);
  const guests = `${bills.length} ${bills.length === 1 ? t.guestWord : t.guestsWord}`;
  const sum = formatRupees(bills.reduce((s, b) => s + b.grand_total, 0));
  const none = { tapOpens: false };
  if (opts.call) return { look: 'call', top: t.tileCalling, sub: CALL[opts.call], ...none };
  if (st === 'pending') {
    const n = bills.reduce((s, b) => s + b.pending_count, 0);
    return {
      look: 'fresh',
      top: guests,
      sub: `${n} ${n === 1 ? t.tileNewOrder : t.tileNewOrders}`,
      ...none,
    };
  }
  if (st === 'bill') return { look: 'bill', top: t.tileBill, sub: sum, ...none };
  if (st === 'active') return { look: 'busy', top: guests, sub: sum, ...none };
  if (!opts.on) return { look: 'off', top: t.tileClosed, sub: t.tileNoOrders, ...none };
  if (st === 'closed')
    return { look: 'off', top: t.tileClosed, sub: t.tileTapOpen, tapOpens: true };
  return { look: 'free', top: t.tileFree, sub: t.tileOpen, ...none };
}

/** Every table with its own "take orders" switch, plus Open all / Close all. */
export function TablesBar({
  tables,
  offTables,
  accepting,
  strict,
  calling,
  waiting,
  onOpen,
  onSeat,
  onChanged,
  className = '',
}: {
  tables: LiveTable[];
  offTables: string[];
  /** Whole-shop table switch. Turning any table on also turns this back on. */
  accepting: boolean;
  strict: boolean;
  calling: Map<string, LiveCall['kind']>;
  /** Table ids with an action still waiting for internet. */
  waiting: Set<string>;
  onOpen: (tb: LiveTable) => void;
  /** Strict mode: staff open the table for new guests. */
  onSeat: (tb: LiveTable) => void;
  onChanged: () => Promise<void>;
  className?: string;
}) {
  const { busy, setTables } = useTableSwitch(accepting, onChanged);
  const off = new Set(offTables);
  const isOn = (id: string) => accepting && !off.has(id);
  const onCount = tables.filter((x) => isOn(x.id)).length;

  return (
    <section
      aria-label={t.navTables}
      className={`flex-col gap-3 border-b border-lv-line-2 bg-surface px-3 pb-4 pt-3 md:px-6 ${className}`}
    >
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-2">
        <h2 className="hidden text-lg font-extrabold text-lv-ink md:block">{t.navTables}</h2>
        <p className="text-[15px] text-lv-muted">
          {onCount} {t.tablesTaking}, {tables.length - onCount} {t.tablesClosed}
        </p>
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void setTables(null, true, t.allTablesOnToast)}
            className={SMALL}
          >
            {t.openAllTables}
          </button>
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void setTables(null, false, t.allTablesOffToast)}
            className={SMALL}
          >
            {t.closeAllTables}
          </button>
        </div>
      </div>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(12.2rem,1fr))]">
        {tables.map((tb) => {
          const on = isOn(tb.id);
          const tile = tileFor(tb, { on, strict, call: calling.get(tb.id) });
          return (
            <li
              key={tb.id}
              data-testid={`table-${tb.number}`}
              data-state={tableState(tb, strict)}
              className={`flex overflow-hidden rounded-xl border bg-surface ${on ? 'border-lv-line' : 'border-lv-line-2'}`}
            >
              <button
                type="button"
                disabled={waiting.has(tb.id)}
                onClick={() => (tile.tapOpens ? onSeat(tb) : onOpen(tb))}
                aria-label={`${t.table} ${tb.number}: ${tile.top}, ${tile.sub}`}
                className={`flex min-h-[60px] min-w-0 flex-1 items-center gap-2.5 px-3 py-1.5 text-left ${LOOK[tile.look]}`}
              >
                <span className="text-[26px] font-extrabold leading-none tracking-tight">
                  {tb.number}
                </span>
                <span className="min-w-0 text-sm font-semibold leading-tight">
                  {tile.top}
                  <span className="block font-medium">
                    {waiting.has(tb.id) ? t.waitingToSync : tile.sub}
                  </span>
                </span>
              </button>
              <button
                type="button"
                role="switch"
                aria-checked={on}
                aria-label={`${t.takeOrdersOn} ${tb.number}`}
                disabled={busy !== null}
                onClick={() =>
                  void setTables(
                    [tb.id],
                    !on,
                    `${t.table} ${tb.number} · ${on ? t.tableOffToast : t.tableOnToast}`,
                  )
                }
                className="grid w-[58px] shrink-0 place-items-center bg-surface disabled:opacity-60"
              >
                <Knob on={busy === tb.id ? !on : on} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const SMALL =
  'min-h-11 rounded-[10px] border border-lv-line bg-surface px-4 text-[15px] font-semibold text-lv-ink disabled:opacity-60';

/** Switch tables on or off (needs internet). ids = null means every table. */
export function useTableSwitch(accepting: boolean, onChanged: () => Promise<void>) {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const setTables = async (ids: string[] | null, on: boolean, done: string) => {
    setBusy(ids?.[0] ?? 'all');
    try {
      // switching a table ON must also lift the whole-shop switch, or it stays blocked
      if (on && !accepting) await api.setAcceptingOrders(true);
      await api.setTablesOrdering(ids, !on);
      await onChanged();
      toast.show(done);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(null);
    }
  };
  return { busy, setTables };
}
