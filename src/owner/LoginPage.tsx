import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import { loginSchema } from '../lib/validation';
import { Button, Input, PasswordInput, Spinner } from '../ui';
import { AuthShell } from './AuthShell';

export function LoginPage() {
  const { status, staff, isAdmin, signIn, signedOutForIdle } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (status === 'loading') {
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner />
      </main>
    );
  }
  if (status === 'ready' && staff) return <Navigate to="/owner" replace />;
  if (status === 'ready' && isAdmin) return <Navigate to="/admin" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const parsed = loginSchema.safeParse({ email, password });
    if (!parsed.success) {
      setError(t.wrongLogin);
      return;
    }
    setBusy(true);
    try {
      await signIn(parsed.data.email, parsed.data.password);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const signedInWithoutAccess = status === 'ready' && !staff && !isAdmin;

  return (
    <AuthShell title={t.loginTitle} subtitle={t.loginSubtitle}>
      <form className="flex flex-col gap-5" onSubmit={onSubmit} noValidate>
        {signedOutForIdle && (
          <p
            role="status"
            className="rounded-xl bg-info-soft px-3 py-2 text-sm font-medium text-info"
          >
            {t.sessionExpired}
          </p>
        )}
        {signedInWithoutAccess && (
          <p
            role="alert"
            className="rounded-xl bg-warning-soft px-3 py-2 text-sm font-medium text-warning"
          >
            {t.noRestaurantAccess}
          </p>
        )}
        <Input
          label={t.email}
          type="email"
          autoComplete="username"
          inputMode="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <PasswordInput
          label={t.password}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error}
          required
        />
        <Button type="submit" block loading={busy}>
          {t.signIn}
        </Button>
      </form>
    </AuthShell>
  );
}
