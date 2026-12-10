import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import * as api from '../lib/api';
import { useAuth } from '../lib/auth';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import type { Restaurant } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { fieldErrors, restaurantSchema } from '../lib/validation';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  IconLogout,
  Input,
  Modal,
  OfflineBanner,
  PageHeader,
  SkeletonList,
  Spinner,
  useToast,
} from '../ui';

export function AdminPage() {
  const { status, isAdmin, signOut } = useAuth();
  if (status === 'loading')
    return (
      <main className="grid min-h-dvh place-items-center">
        <Spinner />
      </main>
    );
  if (status === 'signedOut') return <Navigate to="/login" replace />;
  if (!isAdmin)
    return (
      <main className="mx-auto max-w-md p-6">
        <ErrorState message={t.notAdmin} />
      </main>
    );
  return (
    <>
      <OfflineBanner />
      <header className="flex items-center justify-between bg-navy px-4 py-3 text-on-navy">
        <p className="font-extrabold">
          {t.appName} <span className="font-medium text-white/80">· Admin</span>
        </p>
        <button
          type="button"
          onClick={() => void signOut()}
          className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white/10 px-4 text-sm font-bold hover:bg-white/20"
        >
          <IconLogout size={18} />
          {t.signOut}
        </button>
      </header>
      <main className="mx-auto max-w-4xl px-4 py-5">
        <RestaurantList />
      </main>
    </>
  );
}

function planState(r: Restaurant): { tone: 'success' | 'danger' | 'neutral'; text: string } {
  if (!r.is_active) return { tone: 'danger', text: t.statusSuspended };
  if (r.plan_expires_at && new Date(r.plan_expires_at) < new Date())
    return { tone: 'danger', text: t.planExpired };
  return { tone: 'success', text: t.statusActive };
}

function RestaurantList() {
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(api.fetchAllRestaurants, []);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<{ ownerEmail: string; tempPassword: string } | null>(null);
  const [resetFor, setResetFor] = useState<Restaurant | null>(null);

  async function act(fn: () => Promise<unknown>) {
    try {
      await fn();
      toast.show(t.saved);
      await reload();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
  }

  return (
    <>
      <PageHeader
        title={t.adminTitle}
        subtitle={t.adminSubtitle}
        actions={<Button onClick={() => setAdding(true)}>+ {t.addRestaurant}</Button>}
      />
      {loading && !data ? (
        <SkeletonList />
      ) : error || !data ? (
        <ErrorState onRetry={() => void reload()} />
      ) : data.length === 0 ? (
        <EmptyState title={t.noRestaurants} />
      ) : (
        <ul className="flex flex-col gap-3">
          {data.map((r) => {
            const state = planState(r);
            return (
              <Card as="li" key={r.id}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-lg font-bold">{r.name}</p>
                    <p className="text-sm text-muted">/{r.slug}</p>
                  </div>
                  <Badge tone={state.tone}>{state.text}</Badge>
                </div>
                <div className="mt-3 flex flex-wrap items-end gap-3">
                  <div className="w-48">
                    <Input
                      label={t.planUntil}
                      type="date"
                      defaultValue={r.plan_expires_at ? r.plan_expires_at.slice(0, 10) : ''}
                      help={r.plan_expires_at ? undefined : t.planNoLimit}
                      onBlur={(e) => {
                        const v = e.target.value;
                        const iso = v ? new Date(`${v}T23:59:59+05:30`).toISOString() : null;
                        if ((r.plan_expires_at?.slice(0, 10) ?? '') !== v)
                          void act(() => api.setRestaurantStatus(r.id, r.is_active, iso));
                      }}
                    />
                  </div>
                  <Button
                    variant={r.is_active ? 'secondary' : 'primary'}
                    onClick={() =>
                      void act(() => api.setRestaurantStatus(r.id, !r.is_active, r.plan_expires_at))
                    }
                    aria-label={`${r.is_active ? t.suspend : t.activate}: ${r.name}`}
                  >
                    {r.is_active ? t.suspend : t.activate}
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => setResetFor(r)}
                    aria-label={`${t.sendReset}: ${r.name}`}
                  >
                    {t.sendReset}
                  </Button>
                </div>
              </Card>
            );
          })}
        </ul>
      )}

      {adding && (
        <AddRestaurantModal
          onClose={() => setAdding(false)}
          onCreated={async (login) => {
            setAdding(false);
            setCreated(login);
            await reload();
          }}
        />
      )}

      <Modal
        open={created !== null}
        onClose={() => setCreated(null)}
        title={t.restaurantCreatedTitle}
      >
        <dl className="flex flex-col gap-2">
          <div>
            <dt className="text-sm text-muted">{t.ownerEmail}</dt>
            <dd className="font-semibold">{created?.ownerEmail}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted">{t.password}</dt>
            <dd className="select-all rounded-lg bg-surface-2 px-3 py-2 font-mono text-lg font-bold tracking-wider">
              {created?.tempPassword}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-sm text-muted">{t.tempPasswordNote}</p>
      </Modal>

      {resetFor && <ResetModal restaurant={resetFor} onClose={() => setResetFor(null)} />}
    </>
  );
}

function AddRestaurantModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (login: { ownerEmail: string; tempPassword: string }) => Promise<void>;
}) {
  const [form, setForm] = useState({
    restaurantName: '',
    slug: '',
    ownerEmail: '',
    tableCount: '6',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = restaurantSchema.safeParse(form);
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const res = await api.createRestaurant(parsed.data);
      await onCreated(res);
    } catch (err) {
      const msg = friendlyError(err);
      setErrors(
        (err as { error?: string })?.error === 'SLUG_IN_USE' ? { slug: msg } : { ownerEmail: msg },
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t.addRestaurant}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Input
          label={t.restaurantName}
          value={form.restaurantName}
          onChange={(e) => set('restaurantName', e.target.value)}
          error={errors.restaurantName}
        />
        <Input
          label={t.slug}
          help={t.slugHelp}
          value={form.slug}
          onChange={(e) => set('slug', e.target.value)}
          error={errors.slug}
          autoCapitalize="none"
        />
        <Input
          label={t.ownerEmail}
          type="email"
          value={form.ownerEmail}
          onChange={(e) => set('ownerEmail', e.target.value)}
          error={errors.ownerEmail}
          autoCapitalize="none"
        />
        <Input
          label={t.tablesToCreate}
          inputMode="numeric"
          value={form.tableCount}
          onChange={(e) => set('tableCount', e.target.value)}
          error={errors.tableCount}
        />
        <Button type="submit" block loading={busy}>
          {t.addRestaurant}
        </Button>
      </form>
    </Modal>
  );
}

function ResetModal({ restaurant, onClose }: { restaurant: Restaurant; onClose: () => void }) {
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title={`${t.sendReset}: ${restaurant.name}`}>
      <form
        className="flex flex-col gap-4"
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
            setError(t.wrongLogin);
            return;
          }
          setBusy(true);
          try {
            await api.sendPasswordReset(email.trim().toLowerCase());
            toast.show(t.resetSent);
            onClose();
          } catch (err) {
            setError(friendlyError(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Input
          label={t.ownerEmail}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={error}
          autoCapitalize="none"
        />
        <Button type="submit" block loading={busy}>
          {t.sendReset}
        </Button>
      </form>
    </Modal>
  );
}
