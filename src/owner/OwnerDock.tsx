import { useEffect, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { fetchLiveParcels } from '../lib/parcel';
import { t } from '../lib/strings';
import { IconLogout, Modal, useToast } from '../ui';
import { useKot } from './kot';
import { useShift } from './shift';

export interface DockItem {
  to: string;
  label: string;
  /** Other name on the phone bar. */
  short?: string;
  icon: ReactNode;
  end?: boolean;
  /** Phones: these sit behind "More". */
  more?: boolean;
  /** Not for staff logins. */
  ownerOnly?: boolean;
}

/**
 * The owner's menu bar: one floating bar at the bottom, on phones and on computers.
 * Phones show three pages and "More"; from 1024 px every page fits in the bar.
 */
export function OwnerDock({
  items,
  parcelFeature,
  onSignOut,
}: {
  items: DockItem[];
  parcelFeature: boolean;
  onSignOut: () => void;
}) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => setOpen(false), [pathname]);
  const main = items.filter((i) => !i.more);
  const extra = items.filter((i) => i.more);
  const inMore = extra.some((i) => pathname.startsWith(i.to));

  return (
    <>
      <nav
        aria-label={t.ownerNav}
        className="no-print fixed inset-x-3 bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-40 mx-auto max-w-md rounded-[24px] bg-lv-deep p-1.5 shadow-[0_12px_30px_rgb(13_61_46_/_0.32)] lg:inset-x-0 lg:w-fit lg:max-w-[calc(100%-2rem)] lg:rounded-[22px]"
      >
        <ul className="grid grid-cols-4 gap-1 lg:flex">
          {main.map((i) => (
            <li key={i.to}>
              <DockLink item={i} />
            </li>
          ))}
          {extra.map((i) => (
            <li key={i.to} className="hidden lg:block">
              <DockLink item={i} />
            </li>
          ))}
          <li className="lg:hidden">
            <button
              type="button"
              aria-haspopup="dialog"
              aria-expanded={open}
              onClick={() => setOpen(true)}
              className={`${LINK} w-full ${inMore ? ON : OFF}`}
            >
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                className="h-[23px] w-[23px]"
                fill="currentColor"
              >
                <circle cx="5" cy="12" r="2" />
                <circle cx="12" cy="12" r="2" />
                <circle cx="19" cy="12" r="2" />
              </svg>
              {t.navMore}
            </button>
          </li>
        </ul>
      </nav>
      {open && (
        <MoreSheet
          items={extra}
          parcelFeature={parcelFeature}
          onSignOut={onSignOut}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

const LINK =
  'flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-[18px] px-1 text-sm font-bold transition-colors lg:min-h-[52px] lg:flex-row lg:gap-2.5 lg:rounded-2xl lg:px-4 lg:text-base xl:px-5';
const ON = 'bg-lv-new text-[#12211b]';
const OFF = 'text-lv-deep-muted hover:bg-white/10';

function DockLink({ item }: { item: DockItem }) {
  return (
    <NavLink
      to={item.to}
      end={item.end}
      aria-label={item.label}
      className={({ isActive }) => `${LINK} ${isActive ? ON : OFF}`}
    >
      {item.icon}
      {item.short ? (
        <>
          <span className="lg:hidden">{item.short}</span>
          <span className="hidden lg:inline">{item.label}</span>
        </>
      ) : (
        <span>{item.label}</span>
      )}
    </NavLink>
  );
}

const TINTS = [
  'bg-[#d7e6f8] text-[#1d4b8f]',
  'bg-[#cdebdc] text-[#0d3d2e]',
  'bg-[#ffe0dc] text-[#a3251b]',
  'bg-[#ffe7b0] text-[#5c3d00]',
];

function MoreSheet({
  items,
  parcelFeature,
  onSignOut,
  onClose,
}: {
  items: DockItem[];
  parcelFeature: boolean;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const { shiftOn, startShift, endShift } = useShift();
  const { enabled: kotOn, settings, change } = useKot();
  const [parcel, setParcel] = useState<boolean | null>(null);

  useEffect(() => {
    if (!parcelFeature) return;
    fetchLiveParcels()
      .then((r) => setParcel(r.has_qr ? (r.accepting ?? true) : null))
      .catch(() => undefined);
  }, [parcelFeature]);

  const flipParcel = async () => {
    const next = !parcel;
    setParcel(next);
    try {
      await api.setParcelAccepting(next);
      toast.show(next ? t.parcelOpenedToast : t.parcelClosedToast);
    } catch (e) {
      setParcel(!next);
      toast.show(friendlyError(e), 'error');
    }
  };

  return (
    <Modal open sheet onClose={onClose} title={t.navMore}>
      <div className="flex flex-col gap-4 pb-2">
        <ul className="grid grid-cols-2 gap-2.5">
          {items.map((i, n) => (
            <li key={i.to}>
              <NavLink
                to={i.to}
                className="flex min-h-[76px] items-center gap-3 rounded-[18px] bg-lv-bg p-3 text-base font-extrabold text-lv-ink"
              >
                <span
                  className={`grid h-11 w-11 shrink-0 place-items-center rounded-[14px] ${TINTS[n % TINTS.length]}`}
                >
                  {i.icon}
                </span>
                <span className="min-w-0 break-words">{i.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
        <div aria-label={t.moreSwitches} role="group" className="divide-y divide-lv-line-2">
          {parcel !== null && (
            <SwitchRow label={t.laneParcel} on={parcel} onFlip={() => void flipParcel()} />
          )}
          {kotOn && (
            <SwitchRow
              label={t.kotAutoShort}
              on={settings.auto}
              onFlip={() => change({ auto: !settings.auto })}
            />
          )}
          <SwitchRow
            label={t.orderSound}
            on={shiftOn}
            onFlip={() => (shiftOn ? endShift() : void startShift())}
          />
        </div>
        <button
          type="button"
          onClick={onSignOut}
          className="inline-flex min-h-12 items-center justify-center gap-2 rounded-2xl border border-lv-line text-base font-bold text-lv-ink"
        >
          <IconLogout size={18} />
          {t.signOut}
        </button>
      </div>
    </Modal>
  );
}

function SwitchRow({ label, on, onFlip }: { label: string; on: boolean; onFlip: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onFlip}
      className="flex min-h-14 w-full items-center justify-between gap-3 px-1 text-left text-base font-bold text-lv-ink"
    >
      {label}
      <Knob on={on} big />
    </button>
  );
}

/** The on/off picture used by every switch on the live board. */
export function Knob({ on, big = false }: { on: boolean; big?: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative block shrink-0 rounded-full transition-colors ${
        big ? 'h-[30px] w-[50px]' : 'h-[25px] w-[42px]'
      } ${on ? 'bg-lv-on' : 'bg-[#84958c]'}`}
    >
      <span
        className={`absolute top-[3px] rounded-full bg-white transition-[left] ${
          big ? 'h-6 w-6' : 'h-[19px] w-[19px]'
        } ${on ? (big ? 'left-[23px]' : 'left-5') : 'left-[3px]'}`}
      />
    </span>
  );
}
