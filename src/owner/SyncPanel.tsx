import { ownerOutbox } from '../lib/outbox';
import { t } from '../lib/strings';
import { Badge, Button } from '../ui';
import { useOutboxItems } from './useSync';

/** Shown on every owner page: actions waiting for internet, and actions the server refused. */
export function SyncPanel() {
  const outbox = useOutboxItems();
  const waiting = outbox.filter((a) => a.status === 'waiting');
  const failed = outbox.filter((a) => a.status === 'failed');
  if (waiting.length === 0 && failed.length === 0) return null;
  return (
    <div className="mb-3 flex flex-col gap-2">
      {waiting.length > 0 && (
        <details className="rounded-2xl bg-warning-soft p-3" open={waiting.length <= 2}>
          <summary className="cursor-pointer text-[15px] font-bold text-warning" role="status">
            <span data-testid="sync-waiting">{waiting.length}</span> {t.syncWaitingCount}
          </summary>
          <ul className="mt-2 flex flex-col gap-1">
            {waiting.map((a) => (
              <li key={a.id} className="flex items-center gap-2 text-sm">
                <Badge tone="warning">{t.waitingToSync}</Badge>
                {a.label}
              </li>
            ))}
          </ul>
        </details>
      )}
      {failed.length > 0 && (
        <div className="rounded-2xl border-2 border-danger bg-surface p-3">
          <p className="text-[15px] font-extrabold text-danger" role="alert">
            {t.couldNotSync}
          </p>
          <p className="text-sm text-muted">{t.couldNotSyncBody}</p>
          <ul className="mt-2 flex flex-col gap-2">
            {failed.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">
                  <strong>{a.label}</strong> — {a.error}
                </span>
                <Button variant="secondary" onClick={() => void ownerOutbox().dismiss(a.id)}>
                  {t.dismiss}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
