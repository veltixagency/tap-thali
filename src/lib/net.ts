import { useEffect, useState } from 'react';

/**
 * Network helpers shared by the customer and owner apps.
 *
 * "Network error" = the request never reached the server (no internet, timeout).
 * A server answer with an error code (e.g. ORDER_EXPIRED) is NOT a network error:
 * retrying it would give the same answer, so it must be shown to the person instead.
 */
export function isNetworkError(err: unknown): boolean {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
  const e = err as { message?: string; code?: string; name?: string; status?: number };
  if (e.code && e.code !== '' && e.code !== 'FETCH_ERROR') return false;
  const msg = `${e.name ?? ''} ${e.message ?? ''}`;
  return /failed to fetch|fetch failed|networkerror|network request failed|load failed|internet|timed? ?out|aborted/i.test(
    msg,
  );
}

/** Random id for idempotency keys and offline action ids. */
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** true while the browser says it has a connection. */
export function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Small JSON helpers for localStorage that never throw (private mode, full storage). */
export function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}
export function writeJson(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the app still works, it just won't remember */
  }
}

/**
 * fetch that fails at once when the device knows it is offline, instead of
 * waiting for the built-in GET retries (1 s + 2 s + 4 s). Screens can then show
 * saved data straight away.
 */
export const offlineAwareFetch: typeof fetch = (input, init) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const err = new Error('Network: device is offline');
    err.name = 'AbortError';
    return Promise.reject(err);
  }
  return fetch(input, init);
};
