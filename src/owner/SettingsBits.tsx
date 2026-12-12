import { useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../lib/auth';
import {
  ALERT_SOUNDS,
  getAlertSound,
  getAlertVolume,
  playNewOrderSound,
  setAlertSound,
  unlockSound,
  type AlertSound,
  type AlertVolume,
} from '../lib/live';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import { getSupabase } from '../lib/supabase';
import { fieldErrors, passwordSchema } from '../lib/validation';
import { Button, IconBell, IconLock, IconLogout, PasswordInput, useToast } from '../ui';

/** One settings block: coloured icon tile + title + short help, then its content. */
export function SettingsCard({
  id,
  icon,
  tone = 'amber',
  title,
  help,
  action,
  children,
}: {
  id: string;
  icon: ReactNode;
  tone?: 'amber' | 'green' | 'blue' | 'violet' | 'red' | 'grey';
  title: string;
  help?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const tones = {
    amber: 'bg-[#fff3d6] text-[#8a5a00]',
    green: 'bg-[#e3f4ea] text-[#1e7a44]',
    blue: 'bg-[#e4eefb] text-[#1c4f8f]',
    violet: 'bg-[#eeebfd] text-[#4b3fb0]',
    red: 'bg-[#fde8e8] text-[#a3251d]',
    grey: 'bg-surface-2 text-ink-2',
  } as const;
  return (
    <section
      id={id}
      className="scroll-mt-24 rounded-[1.75rem] border border-line/70 bg-surface p-4 shadow-card md:p-6"
    >
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <span
            aria-hidden
            className={`grid h-11 w-11 shrink-0 place-items-center rounded-2xl ${tones[tone]}`}
          >
            {icon}
          </span>
          <div>
            <h2 className="text-lg font-extrabold leading-tight">{title}</h2>
            {help && <p className="mt-0.5 text-sm text-muted">{help}</p>}
          </div>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * Change your own password. Asks for the CURRENT password first, so nobody can
 * change it from a phone or laptop that was simply left logged in.
 * Used in owner Settings and in the admin page.
 */
export function PasswordForm({ onDone, onCancel }: { onDone: () => void; onCancel: () => void }) {
  const { session, changePassword } = useAuth();
  const toast = useToast();
  const email = session?.user.email ?? '';
  const [current, setCurrent] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!current) {
      setErrors({ current: t.currentPasswordNeeded });
      return;
    }
    const parsed = passwordSchema.safeParse({ password, confirm });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    if (current === parsed.data.password) {
      setErrors({ password: t.passwordSameAsOld });
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      // 1. prove it is really you
      const { error } = await getSupabase().auth.signInWithPassword({ email, password: current });
      if (error) {
        setErrors({ current: t.currentPasswordWrong });
        return;
      }
      // 2. set the new one
      await changePassword(parsed.data.password);
      toast.show(t.passwordChanged);
      onDone();
    } catch (err) {
      setErrors({ password: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <PasswordInput
        label={t.currentPassword}
        autoComplete="current-password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        error={errors.current}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <PasswordInput
          label={t.newPassword}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          help={t.passwordRule}
          error={errors.password}
        />
        <PasswordInput
          label={t.confirmPassword}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm}
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel}>
          {t.cancel}
        </Button>
        <Button type="submit" loading={busy}>
          {t.updatePassword}
        </Button>
      </div>
    </form>
  );
}

/** Owner / staff Settings: "Login and password" card. */
export function SecurityCard() {
  const { session, signOut } = useAuth();
  const email = session?.user.email ?? '';
  const [open, setOpen] = useState(false);

  return (
    <SettingsCard
      id="security"
      icon={<IconLock size={22} />}
      tone="violet"
      title={t.securitySection}
      help={t.securityHelp}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-surface-2 p-3.5">
          <div className="min-w-0">
            <p className="text-xs font-bold uppercase tracking-wide text-muted">{t.loginEmail}</p>
            <p className="truncate font-bold">{email}</p>
          </div>
          {!open && (
            <Button icon={<IconLock size={18} />} onClick={() => setOpen(true)}>
              {t.resetPassword}
            </Button>
          )}
        </div>

        {open && (
          <div className="rounded-2xl border-2 border-[#d9d4fb] p-4">
            <PasswordForm onDone={() => setOpen(false)} onCancel={() => setOpen(false)} />
          </div>
        )}

        <button
          type="button"
          onClick={() => void signOut()}
          className="inline-flex min-h-11 items-center gap-2 self-start rounded-xl px-1 text-sm font-bold text-danger"
        >
          <IconLogout size={18} /> {t.signOutThisDevice}
        </button>
      </div>
    </SettingsCard>
  );
}

/** Settings → choose the order alert sound and volume (saved on this device). */
export function AlertSoundCard() {
  const toast = useToast();
  const [sound, setSound] = useState<AlertSound>(getAlertSound);
  const [volume, setVolume] = useState<AlertVolume>(getAlertVolume);
  const names: Record<AlertSound, string> = {
    beep: t.soundBeep,
    bell: t.soundBell,
    chime: t.soundChime,
    alarm: t.soundAlarm,
    soft: t.soundSoft,
  };
  const volumes: { id: AlertVolume; label: string }[] = [
    { id: 'low', label: t.volumeLow },
    { id: 'normal', label: t.volumeNormal },
    { id: 'loud', label: t.volumeLoud },
  ];

  function choose(next: AlertSound, nextVolume: AlertVolume, play: boolean) {
    setSound(next);
    setVolume(nextVolume);
    setAlertSound(next, nextVolume);
    if (play) {
      unlockSound(); // this tap allows sound
      // give the browser a moment to start audio on the very first tap
      window.setTimeout(() => playNewOrderSound(next), 60);
    }
  }

  return (
    <SettingsCard
      id="alert"
      icon={<IconBell size={22} />}
      tone="amber"
      title={t.alertSection}
      help={t.alertHelp}
    >
      <ul className="flex flex-col gap-2" role="radiogroup" aria-label={t.alertSection}>
        {ALERT_SOUNDS.map((id) => {
          const on = id === sound;
          return (
            <li key={id}>
              <div
                className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-3 ${
                  on ? 'border-[#ffb21e] bg-[#fff8e6]' : 'border-transparent bg-surface-2'
                }`}
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => {
                    choose(id, volume, true);
                    toast.show(t.alertSaved);
                  }}
                  className="flex min-h-12 flex-1 items-center gap-3 text-left font-bold"
                >
                  <span
                    aria-hidden
                    className={`grid h-5 w-5 place-items-center rounded-full border-2 ${
                      on ? 'border-[#e8a200]' : 'border-line'
                    }`}
                  >
                    {on && <span className="h-2.5 w-2.5 rounded-full bg-[#e8a200]" />}
                  </span>
                  {names[id]}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    unlockSound();
                    window.setTimeout(() => playNewOrderSound(id), 60);
                  }}
                  aria-label={`${t.alertTest}: ${names[id]}`}
                  className="min-h-10 rounded-xl bg-surface px-3 text-sm font-bold shadow-sm"
                >
                  ▶ {t.alertTest}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <span className="text-sm font-bold">{t.alertVolume}</span>
        <div className="inline-flex rounded-2xl bg-surface-2 p-1">
          {volumes.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={v.id === volume}
              onClick={() => choose(sound, v.id, true)}
              className={`min-h-10 rounded-xl px-4 text-sm font-bold ${
                v.id === volume ? 'bg-surface shadow-sm' : 'text-muted'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>
    </SettingsCard>
  );
}
