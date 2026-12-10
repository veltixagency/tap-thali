import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import { loginSchema } from '../lib/validation';
import { Button, Card, Input, Spinner } from '../ui';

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
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-4 py-10">
      <div className="mb-6 text-center">
        <div
          aria-hidden
          className="mx-auto mb-3 grid h-14 w-14 place-items-center rounded-2xl bg-primary text-2xl font-bold text-on-primary"
        >
          T
        </div>
        <h1 className="text-2xl font-bold">{t.loginTitle}</h1>
        <p className="mt-1 text-muted">{t.loginSubtitle}</p>
      </div>
      <Card>
        <form className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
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
          <Input
            label={t.password}
            type="password"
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
      </Card>
    </main>
  );
}
