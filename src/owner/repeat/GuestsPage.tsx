import { useCallback, useEffect, useRef, useState } from 'react';
import { friendlyError } from '../../lib/errors';
import { formatRupees } from '../../lib/format';
import { exportGuests, fetchGuests, guestAction, todayIst, type GuestRow } from '../../lib/repeat';
import { MONTHS, r } from '../../lib/strings-repeat';
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  IconDownload,
  Input,
  PageHeader,
  SkeletonList,
  useToast,
} from '../../ui';
import { useOwner } from '../OwnerLayout';
import { useRepeat } from './RepeatLayout';
import { saveCsv } from './reportParts';

const birthday = (d: number | null, m: number | null) => (d && m ? `${d} ${MONTHS[m - 1]}` : '');
const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Kolkata',
      })
    : '';

export function RepeatGuestsPage() {
  const { restaurant } = useOwner();
  const { setup } = useRepeat();
  const toast = useToast();
  const [search, setSearch] = useState('');
  const [list, setList] = useState<{ total: number; guests: GuestRow[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState<GuestRow | null>(null);
  const [asking, setAsking] = useState(false);
  const run = useRef(0);

  const load = useCallback(async (q: string, before: GuestRow[] = []) => {
    const id = ++run.current;
    try {
      const d = await fetchGuests(q, before.length);
      if (id !== run.current) return; // a newer search is on its way
      setList({ total: d.total, guests: [...before, ...d.guests] });
      setFailed(false);
    } catch {
      if (id === run.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    const id = window.setTimeout(() => void load(search), search ? 300 : 0);
    return () => window.clearTimeout(id);
  }, [search, load]);

  async function act(g: GuestRow, action: 'stop' | 'forget') {
    setBusy(true);
    try {
      await guestAction(g.id, action);
      setRemoving(null);
      await load(search);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(false);
    }
  }
  async function download() {
    setBusy(true);
    try {
      const rows = await exportGuests();
      saveCsv(
        [
          [r.name, r.phone, r.whyBirthday, r.visitsWord, r.spent, r.lastVisit, 'WhatsApp offers'],
          ...rows.map((g) => [
            g.name,
            g.phone,
            birthday(g.birth_day, g.birth_month),
            g.visits,
            g.spent,
            day(g.last_visit_at),
            g.wants_offers ? 'Yes' : 'No',
          ]),
        ],
        `${restaurant.slug}-guests-${todayIst()}.csv`,
      );
      setAsking(false);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    } finally {
      setBusy(false);
    }
  }
  const s = setup.settings;
  const extra = s.gift_stamp ? 1 : 0;

  return (
    <>
      <PageHeader
        title={r.allGuests}
        subtitle={list ? `${list.total} ${list.total === 1 ? r.guest : r.guests}` : undefined}
        actions={
          <Button
            variant="secondary"
            icon={<IconDownload size={18} />}
            onClick={() => setAsking(true)}
          >
            {r.download}
          </Button>
        }
      />
      <div className="mb-4 max-w-md">
        <Input
          label={r.find}
          type="search"
          value={search}
          maxLength={40}
          autoComplete="off"
          className="bg-surface!"
          onChange={(e) => setSearch(e.target.value)}
        />
      </div>
      {failed ? (
        <ErrorState onRetry={() => void load(search)} />
      ) : !list ? (
        <SkeletonList rows={4} />
      ) : list.guests.length === 0 ? (
        <EmptyState title={search ? r.noMatch : r.noGuests} />
      ) : (
        <>
          <ul className="grid gap-3 md:grid-cols-2">
            {list.guests.map((g) => (
              <li key={g.id} className="flex flex-col gap-2 rounded-3xl bg-surface p-4 shadow-card">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="min-w-0 truncate text-lg font-extrabold text-lv-ink">{g.name}</h2>
                  <span className="shrink-0 text-[15px] tabular-nums text-lv-muted">
                    ••••••• {g.phone_end}
                  </span>
                </div>
                <p className="text-base leading-snug text-lv-ink">
                  <b>{g.visits}</b> {r.visitsWord}, {formatRupees(g.spent)}
                  {s.stamps_on && (
                    <>
                      , {Math.min(g.stamps, s.visits_needed) + extra} {r.of}{' '}
                      {s.visits_needed + extra} {r.stamps.toLowerCase()}
                    </>
                  )}
                </p>
                <p className="text-[15px] leading-snug text-lv-muted">
                  {r.lastVisit} {day(g.last_visit_at)}
                  {g.birth_day &&
                    `. ${r.whyBirthday} ${birthday(g.birth_day, g.birth_month)}`}.{' '}
                  {g.wants_offers ? r.offersYes : r.offersNo}.
                </p>
                <div className="flex flex-wrap gap-x-5">
                  {g.wants_offers && (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`${r.stopOffers}: ${g.name}`}
                      onClick={() => void act(g, 'stop')}
                      className="min-h-11 font-bold text-lv-ink underline underline-offset-4"
                    >
                      {r.stopOffers}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    aria-label={`${r.remove}: ${g.name}`}
                    onClick={() => setRemoving(g)}
                    className="min-h-11 font-bold text-danger underline underline-offset-4"
                  >
                    {r.remove}
                  </button>
                </div>
              </li>
            ))}
          </ul>
          {list.guests.length < list.total && (
            <Button
              variant="secondary"
              block
              className="mt-4"
              onClick={() => void load(search, list.guests)}
            >
              {r.more}
            </Button>
          )}
        </>
      )}
      <ConfirmDialog
        open={removing !== null}
        danger
        title={r.removeTitle}
        body={`${removing?.name ?? ''}: ${r.removeBody}`}
        confirmLabel={r.deleteYes}
        loading={busy}
        onCancel={() => setRemoving(null)}
        onConfirm={() => removing && void act(removing, 'forget')}
      />
      <ConfirmDialog
        open={asking}
        title={r.download}
        body={r.downloadHelp}
        confirmLabel={r.download}
        loading={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => void download()}
      />
    </>
  );
}
