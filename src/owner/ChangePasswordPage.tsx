import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import { fieldErrors, passwordSchema } from '../lib/validation';
import { Button, Card, Input, useToast } from '../ui';

/** Shown on first login (forced) and from Settings → Change password. */
export function ChangePasswordPage({ forced = false }: { forced?: boolean }) {
  const { changePassword, signOut, staff } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const parsed = passwordSchema.safeParse({ password, confirm });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      await changePassword(parsed.data.password);
      toast.show(t.passwordChanged);
      navigate(staff ? '/owner' : '/admin', { replace: true });
    } catch (err) {
      setErrors({ password: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <Card>
        <h1 className="text-xl font-bold">{t.changePasswordTitle}</h1>
        {forced && <p className="mt-1 text-base text-muted">{t.changePasswordBody}</p>}
        <form className="mt-4 flex flex-col gap-4" onSubmit={onSubmit} noValidate>
          <Input
            label={t.newPassword}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            help={t.passwordRule}
            error={errors.password}
          />
          <Input
            label={t.confirmPassword}
            type="password"
            autoComplete="new-password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            error={errors.confirm}
          />
          <Button type="submit" block loading={busy}>
            {t.save}
          </Button>
          {forced ? (
            <Button variant="ghost" block onClick={() => void signOut()}>
              {t.signOut}
            </Button>
          ) : (
            <Button variant="ghost" block onClick={() => navigate(-1)}>
              {t.cancel}
            </Button>
          )}
        </form>
      </Card>
    </main>
  );
}
