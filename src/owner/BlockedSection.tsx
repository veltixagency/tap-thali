import { useState } from 'react';
import * as api from '../lib/api';
import { istTime } from '../lib/billing';
import { friendlyError } from '../lib/errors';
import { t } from '../lib/strings';
import { useAsync } from '../lib/useAsync';
import { Button, ConfirmDialog, IconBan, useToast } from '../ui';
import { useOwner } from './OwnerLayout';
import { SettingsCard } from './SettingsBits';

/** Owner only: phones blocked from ordering (fake orders, guest left without paying). */
export function BlockedSection() {
  const { restaurant } = useOwner();
  const toast = useToast();
  const { data, reload } = useAsync(() => api.fetchBlockedPhones(restaurant.id), [restaurant.id]);
  const [picked, setPicked] = useState<api.BlockedPhone | null>(null);
  const list = data ?? [];

  return (
    <SettingsCard
      id="blocked"
      icon={<IconBan size={22} />}
      tone="red"
      title={t.blockedSection}
      help={t.blockedHelp}
    >
      {list.length === 0 ? (
        <p className="rounded-2xl bg-surface-2 p-3 text-sm font-semibold text-muted">
          {t.blockedNone}
        </p>
      ) : (
        <ul className="divide-y divide-line">
          {list.map((b) => (
            <li key={b.device_user_id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="font-semibold">
                  {t.blockedPhone} ···{b.device_user_id.slice(-4)}
                  {b.table_number !== null && ` · ${t.table} ${b.table_number}`}
                </p>
                <p className="truncate text-sm text-muted">
                  {new Date(b.created_at).toLocaleDateString('en-IN', {
                    day: 'numeric',
                    month: 'short',
                    timeZone: 'Asia/Kolkata',
                  })}{' '}
                  {istTime(b.created_at)}
                  {b.reason ? ` · ${b.reason}` : ''}
                </p>
              </div>
              <Button variant="secondary" onClick={() => setPicked(b)}>
                {t.unblock}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {picked && (
        <ConfirmDialog
          open
          title={t.unblockConfirmTitle}
          body={t.unblockConfirmBody}
          confirmLabel={t.unblock}
          onCancel={() => setPicked(null)}
          onConfirm={() => void doUnblock()}
        />
      )}
    </SettingsCard>
  );

  async function doUnblock() {
    if (!picked) return;
    try {
      await api.unblockPhone(restaurant.id, picked.device_user_id);
      toast.show(t.unblocked);
      setPicked(null);
      void reload();
    } catch (e) {
      toast.show(friendlyError(e), 'error');
    }
  }
}
