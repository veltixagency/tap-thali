import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { errorCode, friendlyError } from '../lib/errors';
import { isNetworkError } from '../lib/net';
import { checkIn, joinRepeat, myData, openRepeat, type RepeatOpen } from '../lib/repeat-guest';
import { r } from '../lib/strings-repeat';
import { t } from '../lib/strings';
import { Button, ConfirmDialog, EmptyState, Skeleton } from '../ui';
import { CodeBox, JoinForm, JoinIntro, OfferNote, PickReward, StampCard } from './RepeatParts';

/** While a code waits at the counter the phone asks every few seconds. */
const WAIT_POLL_MS = 4_000;

/**
 * Guest page of the offer QR (/r/<token>): form → counter code → stamp card.
 * Used by restaurants without Tap Thali ordering; with ordering the same QR opens the menu.
 */
export function RepeatPage() {
  const token = useParams().token ?? '';
  const [data, setData] = useState<RepeatOpen | null>(null);
  const [fatal, setFatal] = useState<'invalid' | 'offline' | 'error' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const waited = useRef(false);

  useEffect(() => {
    const html = document.documentElement;
    html.classList.add('theme-guest');
    return () => html.classList.remove('theme-guest');
  }, []);

  const show = useCallback((d: RepeatOpen) => {
    // the code ran out (or staff removed it) before the counter confirmed
    if (waited.current && d.state === 'ok' && !d.visit && !d.card?.visited_today)
      setNote(r.codeEnded);
    waited.current = Boolean(d.visit);
    setData(d);
    setFatal(null);
  }, []);

  const load = useCallback(async () => {
    try {
      show(await openRepeat(token));
    } catch (e) {
      if (errorCode(e) === 'QR_INVALID') setFatal('invalid');
      else setFatal(isNetworkError(e) ? 'offline' : 'error');
    }
  }, [token, show]);

  useEffect(() => void load(), [load]);

  const waiting = Boolean(data?.visit);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = waiting ? window.setInterval(refresh, WAIT_POLL_MS) : undefined;
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [waiting, load]);

  async function act(fn: () => Promise<RepeatOpen | void>) {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const d = await fn();
      if (d) show(d);
      else {
        waited.current = false;
        await load();
      }
      return true;
    } catch (e) {
      setError(friendlyError(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  if (!data || fatal === 'invalid')
    return (
      <Shell>
        {fatal ? (
          <EmptyState
            title={
              fatal === 'invalid'
                ? t.qrInvalidTitle
                : fatal === 'offline'
                  ? t.noInternetTitle
                  : t.genericError
            }
            body={fatal === 'invalid' ? t.qrInvalidBody : undefined}
            action={
              fatal === 'invalid' ? undefined : (
                <Button onClick={() => void load()}>{t.retry}</Button>
              )
            }
          />
        ) : (
          <div role="status" aria-label={t.loading} className="flex flex-col gap-3">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-80 w-full" />
          </div>
        )}
      </Shell>
    );
  if (data.state === 'menu')
    return <Navigate to={`/t/${encodeURIComponent(data.menu_token ?? '')}`} replace />;
  if (data.state === 'off')
    return (
      <Shell>
        <Head name={data.restaurant.name} logo={data.restaurant.logo_url} />
        <EmptyState title={r.offNow} body={r.offNowBody} />
      </Shell>
    );

  const { card, visit, rules } = data;
  const cafe = data.restaurant.name;
  const freeKind = card?.kind === 'free' || card?.kind === 'gift';
  const reward = visit?.reward_id ?? pick;

  return (
    <Shell>
      <Head name={cafe} logo={data.restaurant.logo_url} table={data.table_number} />
      {note && (
        <p role="status" className="rounded-2xl bg-warning-soft p-3 font-bold text-warning">
          {note}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-2xl bg-danger-soft p-3 font-bold text-danger">
          {error}
        </p>
      )}

      {visit && <CodeBox code={visit.code} expiresAt={visit.expires_at} />}

      {!card && visit && <p className="px-1.5 text-base text-ink-2">{r.codeWaiting}</p>}

      {!card && !visit && (
        <section className="guest-up flex flex-col gap-4 rounded-3xl bg-surface p-4 pt-5 shadow-card">
          <JoinIntro rules={rules} />
          <JoinForm
            cafe={cafe}
            rules={rules}
            onJoin={async (j) => {
              setNote(null);
              setError(null);
              show(await joinRepeat(token, j));
            }}
          />
        </section>
      )}

      {card && (
        <>
          {!card.visited_today && (
            <section className="guest-up flex flex-col gap-3.5 rounded-3xl bg-surface p-4 pt-5 shadow-card">
              <h1 className="text-[26px] font-extrabold leading-tight tracking-tight">
                {card.kind === 'free'
                  ? `${card.name}, ${r.freeTitle}`
                  : card.kind === 'gift'
                    ? `${card.name}, ${r.birthdayTitle}`
                    : card.kind === 'offer' && card.offer
                      ? `${r.hello} ${card.name}, ${card.offer.pct}% ${r.offerReady}`
                      : `${r.hello} ${card.name}`}
              </h1>
              {card.kind === 'offer' && card.offer && (
                <p className="text-[15px] leading-snug text-ink-2">
                  {r.joinRule1} ₹{card.offer.min_bill}, {r.joinRule2} ₹{card.offer.max}{' '}
                  {r.joinRule3.split(',')[0]}, {r.offerTill}{' '}
                  {new Date(`${card.offer.until}T00:00:00`).toLocaleDateString('en-IN', {
                    day: 'numeric',
                    month: 'long',
                  })}
                  .
                </p>
              )}
              {freeKind && (
                <PickReward
                  rewards={rules.rewards}
                  value={reward}
                  onPick={(id) => {
                    setPick(id);
                    if (visit) void act(() => checkIn(token, id));
                  }}
                />
              )}
              {!visit && (
                <>
                  <button
                    type="button"
                    disabled={busy || (freeKind && !reward)}
                    onClick={() => void act(() => checkIn(token, freeKind ? reward : null))}
                    className="min-h-14 rounded-2xl bg-[#ffb21e] text-lg font-extrabold text-[#1b1b23] disabled:opacity-50"
                  >
                    {r.imHere}
                  </button>
                  <p className="text-center text-sm text-muted">
                    {freeKind && !reward ? r.pickFree : r.imHereHelp}
                  </p>
                </>
              )}
            </section>
          )}
          {card.visited_today && (
            <h1 className="guest-up rounded-3xl bg-success-soft p-4 text-xl font-extrabold leading-snug text-success">
              {r.todayDone}
            </h1>
          )}
          {rules.stamps_on && <StampCard rules={rules} stamps={card.stamps} />}
          {(card.visited_today || card.kind !== 'offer') && <OfferNote card={card} />}
          <section className="flex flex-col gap-1 rounded-3xl bg-surface p-4 shadow-card">
            <div className="flex items-center justify-between gap-3">
              <span className="font-bold">{card.wants_offers ? r.offersOn : r.offersOff}</span>
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await myData(token, card.wants_offers ? 'offers_off' : 'offers_on');
                  })
                }
                className="min-h-11 rounded-xl bg-surface-2 px-4 font-bold"
              >
                {card.wants_offers ? r.stopOffers : r.startOffers}
              </button>
            </div>
            <LinkButton
              disabled={busy}
              onClick={() => void act(async () => void (await myData(token, 'leave')))}
            >
              {r.notYou}
            </LinkButton>
            <LinkButton disabled={busy} onClick={() => setAsking(true)}>
              {r.deleteMine}
            </LinkButton>
          </section>
        </>
      )}
      {!card && visit && (
        <LinkButton
          disabled={busy}
          onClick={() => void act(async () => void (await myData(token, 'leave')))}
        >
          {r.notYou}
        </LinkButton>
      )}

      <p className="mt-auto pt-2 text-center text-sm text-muted">
        <Link
          to="/privacy"
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {r.privacyLink}
        </Link>
      </p>

      <ConfirmDialog
        open={asking}
        danger
        title={r.deleteTitle}
        body={r.deleteBody}
        confirmLabel={r.deleteYes}
        loading={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() =>
          void act(async () => void (await myData(token, 'forget'))).then((ok) => {
            setAsking(false);
            if (ok) setNote(r.deleted);
          })
        }
      />
    </Shell>
  );
}

function LinkButton({
  children,
  ...rest
}: {
  children: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="min-h-11 self-start text-[15px] font-bold text-ink-2 underline underline-offset-4 disabled:opacity-50"
      {...rest}
    >
      {children}
    </button>
  );
}

function Shell({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-3 px-3 pb-4 pt-3">
      {children}
    </main>
  );
}

function Head({ name, logo, table }: { name: string; logo: string | null; table?: number }) {
  return (
    <header className="flex items-center gap-3 rounded-[26px] bg-[#ffb21e] px-4 py-3.5 text-[#1b1b23]">
      {logo ? (
        <img
          src={logo}
          alt=""
          width={46}
          height={46}
          className="size-[46px] rounded-2xl bg-white object-cover"
        />
      ) : (
        <span
          aria-hidden
          className="grid size-[46px] place-items-center rounded-2xl bg-[#1b1b23] text-xl font-extrabold text-[#ffb21e]"
        >
          {name.slice(0, 1).toUpperCase()}
        </span>
      )}
      <div className="min-w-0">
        <p className="truncate text-[19px] font-extrabold leading-tight">{name}</p>
        {table !== undefined && (
          <p className="mt-0.5 text-sm font-bold">
            {t.table} {table}
          </p>
        )}
      </div>
    </header>
  );
}
