import { t } from '../lib/strings';
import { Button } from '../ui';

/**
 * A new phone scanned a table where someone else's bill is still running.
 * - Same group?  "I'm with them" → menu (orders join that bill).
 * - New guests?  "We just sat down" → calls staff to clear the old bill.
 * - Bill already asked (finishing)? Ask them to wait a minute.
 */
export function TableBusy({
  finishing,
  paidHere = false,
  callOpen,
  calling,
  onJoin,
  onCallStaff,
}: {
  finishing: boolean;
  /** This phone already paid here: it may not join the new guests' bill. */
  paidHere?: boolean;
  callOpen: boolean;
  calling: boolean;
  onJoin: () => void;
  /** Missing when the restaurant switched "Call waiter" off. */
  onCallStaff?: () => void;
}) {
  return (
    <div
      data-testid="table-busy"
      className="guest-up flex flex-col items-center gap-3 rounded-[1.75rem] border border-line/70 bg-surface p-6 text-center shadow-card"
    >
      <span
        aria-hidden
        className="grid h-16 w-16 place-items-center rounded-full bg-[#fff3d6] text-3xl"
      >
        {finishing ? '⏳' : '🍽️'}
      </span>
      <h2 className="text-xl font-extrabold leading-tight">
        {paidHere ? t.paidHereTitle : finishing ? t.busyFinishingTitle : t.busyTitle}
      </h2>
      <p className="text-[15px] text-ink-2">
        {paidHere ? t.paidHereBody : finishing ? t.busyFinishingBody : t.busyBody}
      </p>

      {callOpen ? (
        <p
          role="status"
          className="mt-1 w-full rounded-2xl bg-success-soft p-3 text-[15px] font-bold text-success"
        >
          {t.busyStaffComing}
        </p>
      ) : (
        <div className="mt-2 flex w-full flex-col gap-2">
          {!finishing && !paidHere && (
            <Button block onClick={onJoin}>
              {t.busyJoin}
            </Button>
          )}
          {onCallStaff ? (
            <Button block variant="secondary" loading={calling} onClick={onCallStaff}>
              {finishing || paidHere ? t.busyCallFinishing : t.busyNewGuests}
            </Button>
          ) : (
            <p className="text-sm font-bold text-ink-2">{t.busyAskStaff}</p>
          )}
          {finishing && !paidHere && (
            <button
              type="button"
              onClick={onJoin}
              className="min-h-11 text-sm font-bold text-muted underline underline-offset-4"
            >
              {t.busyJoinFinishing}
            </button>
          )}
        </div>
      )}
      <p className="text-xs text-muted">{t.busyAutoHint}</p>
    </div>
  );
}
