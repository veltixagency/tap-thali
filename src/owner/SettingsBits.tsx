import { useState, type FormEvent, type ReactNode } from 'react';
import { useAuth } from '../lib/auth';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import { getSupabase } from '../lib/supabase';
import { fieldErrors, passwordSchema } from '../lib/validation';
import { Button, IconLock, IconLogout, PasswordInput, useToast } from '../ui';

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
