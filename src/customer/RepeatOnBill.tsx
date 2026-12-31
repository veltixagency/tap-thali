import { useCallback, useEffect, useState } from 'react';
import type { Bill } from '../lib/customer';
import { friendlyError } from '../lib/errors';
import { formatRupees } from '../lib/format';
import {
  applyReward,
  fetchRepeatBill,
  joinFromBill,
  myData,
  type RepeatBill,
} from '../lib/repeat-guest';
import { r } from '../lib/strings-repeat';
import { ConfirmDialog } from '../ui';
import { CodeBox, JoinForm, JoinIntro, OfferNote, PickReward, StampCard } from './RepeatParts';

/**
 * Repeat guests inside Tap Thali ordering: use a reward on the running bill, or join after
 * paying. A problem here never blocks ordering or paying: the box just stays hidden.
 */
export function RepeatOnBill({
  token,
  bill,
  guestName,
  cafe,
  onChanged,
}: {
  token: string;
  bill: Bill;
  guestName: string;
  cafe: string;
  /** The bill total changed: load the bill again. */
  onChanged: () => void | Promise<void>;
}) {
  const [data, setData] = useState<RepeatBill | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await fetchRepeatBill(token));
    } catch {
      /* keep the last state; ordering goes on */
    }
  }, [token]);

  // again whenever the bill changes (paid, more items, discount)
  useEffect(() => void load(), [load, bill.id, bill.status, bill.grand_total]);
  const waiting = Boolean(data?.visit);
  useEffect(() => {
    if (!waiting) return;
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 5_000);
    return () => window.clearInterval(id);
  }, [waiting, load]);

  if (!data?.on) return null;
  const { card, rules, used } = data;

  async function change(fn: () => Promise<RepeatBill | void>) {
    setBusy(true);
    setError(null);
    try {
      const d = await fn();
      if (d) setData(d);
      else await load();
      await onChanged();
    } catch (e) {
      setError(friendlyError(e));
    } finally {
      setBusy(false);
    }
  }
  const problem = error && (
    <p role="alert" className="text-sm font-bold text-danger">
      {error}
    </p>
  );

  // ---------- after paying ----------
  if (bill.status === 'paid') {
    if (card)
      return (
        <div className="flex flex-col gap-3" data-testid="repeat-paid">
          {rules.stamps_on && <StampCard rules={rules} stamps={card.stamps} />}
          <OfferNote card={card} onBill />
          <div className="flex flex-wrap gap-x-5 px-1.5">
            <TextButton
              disabled={busy}
              onClick={() =>
                void change(
                  async () =>
                    void (await myData(token, card.wants_offers ? 'offers_off' : 'offers_on')),
                )
              }
              label={`${card.wants_offers ? r.stopOffers : r.startOffers} (WhatsApp)`}
            />
            <TextButton disabled={busy} onClick={() => setAsking(true)} label={r.deleteMine} />
          </div>
          {problem}
          <ConfirmDialog
            open={asking}
            danger
            title={r.deleteTitle}
            body={r.deleteBody}
            confirmLabel={r.deleteYes}
            loading={busy}
            onCancel={() => setAsking(false)}
            onConfirm={() =>
              void change(async () => void (await myData(token, 'forget'))).then(() =>
                setAsking(false),
              )
            }
          />
        </div>
      );
    if (data.visit)
      return (
        <div className="flex flex-col gap-2">
          <CodeBox code={data.visit.code} expiresAt={data.visit.expires_at} />
          <p className="px-1.5 text-[15px] text-ink-2">{r.codeWaiting}</p>
        </div>
      );
    if (!data.join_session_id) return null;
    return (
      <section
        data-testid="repeat-join"
        className="guest-up flex flex-col gap-4 rounded-3xl bg-surface p-4 pt-5 shadow-card"
      >
        <div>
          <JoinIntro rules={rules} tag="h2" />
          {rules.stamps_on && <p className="mt-1 text-base text-ink-2">{r.paidJoinBody}</p>}
        </div>
        <JoinForm
          cafe={cafe}
          rules={rules}
          initialName={guestName}
          onJoin={async (j) => setData(await joinFromBill(token, j))}
        />
      </section>
    );
  }

  // ---------- running bill ----------
  if (!card || card.visited_today) return null;
  const box = 'guest-up flex flex-col gap-3 rounded-3xl bg-[#fff1cf] p-4 text-[#1b1b23]';

  if (used) {
    return (
      <section className={box} aria-label={r.nextOffer} data-testid="repeat-used">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[17px] font-extrabold leading-snug">
            {used.kind === 'offer'
              ? used.short
                ? `${r.billShort} ${formatRupees(card.offer?.min_bill ?? 0)}.`
                : `${r.billUsed1} ${card.offer?.pct ?? ''}${r.billUsed2}`
              : `${r.billFreeDone} ${used.reward ?? ''}`}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void change(() => applyReward(token, false, null))}
            className="min-h-11 shrink-0 rounded-xl bg-white px-3.5 text-sm font-extrabold disabled:opacity-50"
          >
            {r.billTakeOff}
          </button>
        </div>
        {problem}
      </section>
    );
  }
  if (card.kind === 'offer' && card.offer) {
    const short = bill.subtotal < card.offer.min_bill;
    return (
      <section className={box} aria-label={r.nextOffer}>
        <button
          type="button"
          disabled={busy || short}
          onClick={() => void change(() => applyReward(token, true, null))}
          className="min-h-13 rounded-2xl bg-[#1b1b23] px-4 py-3.5 text-base font-extrabold text-white disabled:bg-[#d9cba6] disabled:text-[#55452a]"
        >
          {r.billUse} {card.offer.pct}
          {r.billOff}
        </button>
        <p className="text-sm leading-snug text-[#55452a]">
          {short
            ? `${r.billShort} ${formatRupees(card.offer.min_bill)}.`
            : `${r.joinRule2[0].toUpperCase()}${r.joinRule2.slice(1)} ${formatRupees(card.offer.max)} ${r.joinRule3.split(',')[0]}. ${r.billOneDiscount}`}
        </p>
        {problem}
      </section>
    );
  }
  if (card.kind === 'free' || card.kind === 'gift') {
    return (
      <section className={box} aria-label={r.billFree}>
        <h2 className="text-xl font-extrabold">
          {card.kind === 'gift' ? `${card.name}, ${r.birthdayTitle}` : r.billFree}
        </h2>
        <PickReward rewards={rules.rewards} value={pick} onPick={setPick} />
        <button
          type="button"
          disabled={busy || !pick}
          onClick={() => void change(() => applyReward(token, true, pick))}
          className="min-h-13 rounded-2xl bg-[#1b1b23] px-4 py-3.5 text-base font-extrabold text-white disabled:opacity-50"
        >
          {r.billFreeAsk}
        </button>
        {problem}
      </section>
    );
  }
  return null;
}

function TextButton(p: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={p.onClick}
      disabled={p.disabled}
      className="min-h-11 text-sm font-bold text-ink-2 underline underline-offset-4 disabled:opacity-50"
    >
      {p.label}
    </button>
  );
}
