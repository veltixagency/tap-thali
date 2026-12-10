import { useState, type FormEvent } from 'react';
import * as api from '../lib/api';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import type { StaffRow } from '../lib/types';
import { useAsync } from '../lib/useAsync';
import { fieldErrors, staffSchema } from '../lib/validation';
import { Badge, Button, Card, ConfirmDialog, Input, Modal, Toggle, useToast } from '../ui';
import { useOwner } from './OwnerLayout';

export function StaffSection() {
  const { restaurant } = useOwner();
  const toast = useToast();
  const { data, reload, setData } = useAsync(() => api.fetchStaff(restaurant.id), [restaurant.id]);
  const [adding, setAdding] = useState(false);
  const [created, setCreated] = useState<{ email: string; tempPassword: string } | null>(null);
  const [removing, setRemoving] = useState<StaffRow | null>(null);

  async function setPerm(
    row: StaffRow,
    patch: Partial<Pick<StaffRow, 'can_discount' | 'can_mark_paid'>>,
  ) {
    const next = { ...row, ...patch };
    try {
      await api.updateStaff(
        row.user_id,
        next.display_name ?? t.staffRole,
        next.can_discount,
        next.can_mark_paid,
      );
      setData((data ?? []).map((r) => (r.user_id === row.user_id ? next : r)));
      toast.show(t.saved);
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
  }

  return (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-bold">{t.staffSection}</h2>
          <p className="text-sm text-muted">{t.staffHelp}</p>
        </div>
        <Button variant="secondary" onClick={() => setAdding(true)}>
          + {t.addStaff}
        </Button>
      </div>

      <ul className="divide-y divide-line">
        {(data ?? []).map((row) => (
          <li key={row.user_id} className="flex flex-col gap-2 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold">
                  {row.display_name ?? (row.role === 'owner' ? t.owner : t.staffRole)}
                </span>
                <Badge tone={row.role === 'owner' ? 'primary' : 'neutral'}>
                  {row.role === 'owner' ? t.owner : t.staffRole}
                </Badge>
              </div>
              {row.role !== 'owner' && (
                <Button
                  variant="ghost"
                  onClick={() => setRemoving(row)}
                  aria-label={`${t.removeStaff}: ${row.display_name ?? ''}`}
                >
                  {t.removeStaff}
                </Button>
              )}
            </div>
            {row.role !== 'owner' && (
              <div className="flex flex-col gap-1 pl-1">
                <Toggle
                  label={`${t.canDiscount} (${row.display_name ?? ''})`}
                  checked={row.can_discount}
                  onChange={(v) => void setPerm(row, { can_discount: v })}
                />
                <Toggle
                  label={`${t.canMarkPaid} (${row.display_name ?? ''})`}
                  checked={row.can_mark_paid}
                  onChange={(v) => void setPerm(row, { can_mark_paid: v })}
                />
              </div>
            )}
          </li>
        ))}
      </ul>

      {adding && (
        <AddStaffModal
          onClose={() => setAdding(false)}
          onCreated={async (login) => {
            setAdding(false);
            setCreated(login);
            await reload();
          }}
        />
      )}

      <Modal open={created !== null} onClose={() => setCreated(null)} title={t.staffCreatedTitle}>
        <dl className="flex flex-col gap-2 text-base">
          <div>
            <dt className="text-sm text-muted">{t.email}</dt>
            <dd className="font-semibold">{created?.email}</dd>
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

      <ConfirmDialog
        open={removing !== null}
        title={t.removeStaffTitle}
        body={t.removeStaffBody}
        confirmLabel={t.removeStaff}
        danger
        onCancel={() => setRemoving(null)}
        onConfirm={async () => {
          if (!removing) return;
          try {
            await api.removeStaff(removing.user_id);
            setRemoving(null);
            toast.show(t.saved);
            await reload();
          } catch (e) {
            toast.show(friendlyError(e), 'error');
          }
        }}
      />
    </Card>
  );
}

function AddStaffModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (login: { email: string; tempPassword: string }) => Promise<void>;
}) {
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [canDiscount, setCanDiscount] = useState(false);
  const [canMarkPaid, setCanMarkPaid] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const parsed = staffSchema.safeParse({ displayName, email, canDiscount, canMarkPaid });
    if (!parsed.success) {
      setErrors(fieldErrors(parsed.error));
      return;
    }
    setErrors({});
    setBusy(true);
    try {
      const login = await api.createStaff(parsed.data);
      await onCreated(login);
    } catch (err) {
      setErrors({ email: friendlyError(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={t.addStaff}>
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Input
          label={t.staffName}
          value={displayName}
          onChange={(e) => setDisplayName(e.target.value)}
          error={errors.displayName}
          maxLength={60}
        />
        <Input
          label={t.email}
          type="email"
          inputMode="email"
          autoCapitalize="none"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
        />
        <Toggle label={t.canDiscount} checked={canDiscount} onChange={setCanDiscount} />
        <Toggle label={t.canMarkPaid} checked={canMarkPaid} onChange={setCanMarkPaid} />
        <Button type="submit" block loading={busy}>
          {t.addStaff}
        </Button>
      </form>
    </Modal>
  );
}
