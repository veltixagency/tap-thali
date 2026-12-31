import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { friendlyError } from '../../lib/errors';
import { formatRupees } from '../../lib/format';
import {
  confirmVisit,
  fetchMessages,
  guestWhatsApp,
  markGiven,
  messageSent,
  offerDiscount,
  parseAmount,
  rejectVisit,
  undoVisit,
  whyMessage,
  type DueMessage,
  type RepeatToday,
  type WaitingScan,
} from '../../lib/repeat';
import { r } from '../../lib/strings-repeat';
import { Button, ErrorState, PageHeader, SkeletonList, useToast } from '../../ui';
import { useOwner } from '../OwnerLayout';
import { Panel, useRepeatToday } from './RepeatLayout';

/** Counter screen: who scanned (type the bill, Confirm) and which messages to send today. */
export function RepeatTodayPage() {
  const { isOwner } = useOwner();
  const { today, error, load } = useRepeatToday();
  if (!today) return error ? <ErrorState onRetry={() => void load()} /> : <SkeletonList rows={3} />;
  return (
    <>
      <PageHeader
        title={r.tabToday}
        actions={
          <span className="rounded-full bg-lv-mint px-4 py-2 text-base font-bold text-lv-ink">
            {r.confirmedToday} <b className="tabular-nums">{today.confirmed_today}</b>
          </span>
        }
      />
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-4">
          <ToGive list={today.to_give} onDone={load} />
          <Panel title={r.scannedNow}>
            {today.waiting.length === 0 ? (
              <p className="text-base text-lv-muted">{r.noneWaiting}</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {today.waiting.map((w) => (
                  <Scan key={w.id} w={w} onDone={load} />
                ))}
              </ul>
            )}
          </Panel>
          <Recent list={today.recent} onDone={load} />
        </div>
        {isOwner && <Messages />}
      </div>
    </>
  );
}

export function ToGive({ list, onDone }: { list: RepeatToday['to_give']; onDone: () => void }) {
  const toast = useToast();
  if (list.length === 0) return null;
  return (
    <Panel title={r.toGive}>
      <ul className="flex flex-col gap-2.5">
        {list.map((g) => (
          <li
            key={g.session_id}
            className="flex flex-wrap items-center gap-3 rounded-2xl bg-lv-note p-3 pl-4"
          >
            <p className="min-w-0 flex-1 text-base text-lv-ink">
              <b className="block text-lg font-extrabold">{g.reward}</b>
              {r.table} {g.table_number}, {g.name}
            </p>
            <Button
              variant="secondary"
              className="bg-surface"
              onClick={() =>
                void markGiven(g.session_id)
                  .then(onDone)
                  .catch((e) => toast.show(friendlyError(e), 'error'))
              }
            >
              {r.given}
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function whatText(w: WaitingScan): string {
  if (w.kind === 'offer') return `${w.offer_pct}% off`;
  if (w.kind === 'free') return `${r.freeItem} ${w.reward ?? ''}`;
  if (w.kind === 'gift') return `${r.birthdayItem} ${w.reward ?? ''}`;
  return w.kind === 'new' ? r.first : r.stampOnly;
}

function Scan({ w, onDone }: { w: WaitingScan; onDone: () => void }) {
  const toast = useToast();
  const fixed = w.bill_amount !== null; // joined from a paid Tap Thali bill
  const [bill, setBill] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const amount = fixed ? w.bill_amount : parseAmount(bill);
  const off = w.kind === 'offer' && amount ? offerDiscount(amount, w) : 0;
  const tooSmall = w.kind === 'offer' && amount !== null && off === 0;

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    try {
      toast.show(await fn());
      onDone();
    } catch (e) {
      setError(friendlyError(e));
      onDone();
    } finally {
      setBusy(false);
    }
  }
  function confirm(e: FormEvent) {
    e.preventDefault();
    if (!amount) return setError(friendlyError('BILL_NEEDED'));
    void run(async () => {
      const done = await confirmVisit(w.id, fixed ? null : amount);
      return `${w.name}: ${r.takes.toLowerCase()} ${formatRupees(done.to_pay)}${done.reward ? `, ${done.reward} ${r.freeItem.toLowerCase()}` : ''}`;
    });
  }

  return (
    <li className="rounded-2xl border border-lv-line p-3.5">
      <form onSubmit={confirm} noValidate className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <span
            data-testid="scan-code"
            className="whitespace-nowrap rounded-xl bg-lv-deep px-3 py-1.5 text-xl font-extrabold text-white"
          >
            {w.code}
          </span>
          <div className="min-w-0 flex-1">
            <p className="break-words text-lg font-extrabold leading-tight text-lv-ink">
              {whatText(w)}
            </p>
            <p className="text-[15px] text-lv-muted">
              {w.name}
              {w.table_number !== null && `, ${r.table} ${w.table_number}`}, {r.visit} {w.visit_no}
            </p>
          </div>
        </div>
        {w.new_phone && (
          <p className="rounded-xl bg-lv-note px-3 py-2 text-[15px] font-bold text-lv-ink">
            {r.newPhone} {w.name}.
          </p>
        )}
        {w.visited_today ? (
          <p className="font-bold text-lv-late-ink">{r.alreadyToday}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end gap-2.5">
              {fixed ? (
                <p className="min-w-[8rem] flex-1 text-base text-lv-ink">
                  {r.fromBill} <b>{formatRupees(w.bill_amount!)}</b>
                </p>
              ) : (
                <label className="flex min-w-[8rem] flex-1 flex-col gap-1 text-[15px] font-bold text-lv-ink">
                  {r.bill}
                  <input
                    value={bill}
                    onChange={(e) => setBill(e.target.value)}
                    inputMode="decimal"
                    placeholder="₹"
                    maxLength={10}
                    autoComplete="off"
                    aria-invalid={error ? true : undefined}
                    className="min-h-12 w-full rounded-xl border border-lv-muted bg-surface px-3.5 text-lg font-bold tabular-nums text-lv-ink"
                  />
                </label>
              )}
              <Button type="submit" loading={busy}>
                {r.confirm}
              </Button>
            </div>
            {amount !== null && !fixed && (
              <p role="status" className="text-base text-lv-ink">
                {tooSmall ? (
                  <>
                    {r.underMin1} {formatRupees(w.offer_min_bill ?? 0)}, {r.underMin2}{' '}
                    <b>{formatRupees(amount)}</b>
                  </>
                ) : (
                  <>
                    {r.takes} <b className="text-lg">{formatRupees(amount - off)}</b>
                    {off > 0 && `, ${formatRupees(off)} off`}
                  </>
                )}
              </p>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="font-bold text-danger">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await rejectVisit(w.id);
              return r.rejected;
            })
          }
          className="min-h-11 self-start text-[15px] font-bold text-lv-muted underline underline-offset-4"
        >
          {r.notHere}
        </button>
      </form>
    </li>
  );
}

function Recent({ list, onDone }: { list: RepeatToday['recent']; onDone: () => void }) {
  const toast = useToast();
  if (list.length === 0) return null;
  return (
    <Panel title={r.justConfirmed}>
      <ul className="divide-y divide-lv-line-2">
        {list.map((v) => (
          <li key={v.id} className="flex items-center gap-3 py-2">
            <p className="min-w-0 flex-1 text-base text-lv-ink">
              <b>{v.name}</b>, {formatRupees(v.bill_amount - v.discount)}
              {v.reward && `, ${v.reward}`}
            </p>
            <Button
              variant="secondary"
              onClick={() =>
                void undoVisit(v.id)
                  .then(() => {
                    toast.show(r.undone);
                    onDone();
                  })
                  .catch((e) => toast.show(friendlyError(e), 'error'))
              }
            >
              {r.undo}
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Messages() {
  const toast = useToast();
  const [data, setData] = useState<{
    sent_today: number;
    daily_limit: number;
    due: DueMessage[];
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    try {
      setData(await fetchMessages());
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => void load(), [load]);

  const full = !!data && data.sent_today >= data.daily_limit;
  async function sent(m: DueMessage) {
    try {
      await messageSent(m.guest_id, m.kind);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
    await load();
  }
  return (
    <Panel
      title={r.messages}
      help={r.messagesHelp}
      side={
        data && (
          <span className="text-[15px] font-bold tabular-nums text-lv-muted">
            {data.sent_today} {r.messagesSent}
          </span>
        )
      }
    >
      {failed && !data ? (
        <ErrorState onRetry={() => void load()} />
      ) : !data ? (
        <SkeletonList rows={2} />
      ) : data.due.length === 0 ? (
        <p className="text-base text-lv-muted">{r.messagesNone}</p>
      ) : (
        <ul className="divide-y divide-lv-line-2">
          {data.due.map((m) => (
            <li key={m.guest_id} className="flex flex-col gap-2 py-3.5 first:pt-0">
              <div className="flex items-center gap-3">
                <p className="min-w-0 flex-1">
                  <b className="block truncate text-lg font-extrabold text-lv-ink">{m.name}</b>
                  <span className="text-[15px] text-lv-muted">{whyMessage(m)}</span>
                </p>
                <a
                  href={full ? undefined : guestWhatsApp(m.phone, m.text)}
                  aria-disabled={full || undefined}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`${r.send}: ${m.name}`}
                  onClick={() => (full ? undefined : void sent(m))}
                  className={`inline-flex min-h-12 items-center rounded-xl px-6 font-bold ${
                    full ? 'bg-surface-2 text-muted' : 'bg-lv-deep text-white'
                  }`}
                >
                  {r.send}
                </a>
              </div>
              <p className="break-words text-[15px] leading-snug text-lv-ink">{m.text}</p>
            </li>
          ))}
        </ul>
      )}
      {full && (
        <p role="status" className="font-bold text-lv-late-ink">
          {friendlyError('REPEAT_DAILY_LIMIT')}
        </p>
      )}
      <p className="text-[15px] text-lv-muted">{r.stopHelp}</p>
    </Panel>
  );
}
