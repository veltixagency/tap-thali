import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { heartbeat, sendOutboxAction } from '../lib/live';
import { ownerOutbox, type OutboxAction } from '../lib/outbox';

export const SYNCED_EVENT = 'to:synced';
/** Fired by the live board when the restaurant's realtime channel says something changed. */
export const LIVE_CHANGED_EVENT = 'to:live-changed';
const HEARTBEAT_MS = 20_000;

/** Current outbox rows (waiting + failed), live. */
export function useOutboxItems(): OutboxAction[] {
  const box = ownerOutbox();
  return useSyncExternalStore(box.subscribe, box.snapshot, box.snapshot);
}

/**
 * Runs in the owner layout on every page:
 *  - heartbeat every 20 s, so customers know the restaurant device is online
 *  - when the internet comes back: heartbeat FIRST (gives waiting orders fresh time),
 *    then send the outbox in order, then tell screens to reload.
 */
export function useOwnerSync(userId: string) {
  const syncNow = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      await heartbeat();
    } catch {
      /* offline or flaky: the outbox flush below stops safely at the first network error */
    }
    await ownerOutbox().flush(userId, sendOutboxAction);
    window.dispatchEvent(new Event(SYNCED_EVENT));
  }, [userId]);

  useEffect(() => {
    void syncNow();
    const timer = window.setInterval(() => void syncNow(), HEARTBEAT_MS);
    const onOnline = () => void syncNow();
    window.addEventListener('online', onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', onOnline);
    };
  }, [syncNow]);

  return syncNow;
}
