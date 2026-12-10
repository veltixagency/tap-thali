/**
 * Only public values are allowed here. Anything read in the browser is visible to everyone,
 * so secrets (service role key, Turnstile secret) must never be added to this file.
 */
// Hand-written checks (no zod here) keep the first page small for customers' phones.
export interface PublicEnv {
  VITE_SUPABASE_URL: string;
  VITE_SUPABASE_ANON_KEY: string;
  VITE_TURNSTILE_SITE_KEY: string;
  VITE_VAPID_PUBLIC_KEY: string;
}

function isHttpUrl(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

const FORBIDDEN = /service[_-]?role|secret/i;

export function parsePublicEnv(raw: Record<string, unknown>): PublicEnv {
  for (const [key, value] of Object.entries(raw)) {
    if (key.startsWith('VITE_') && FORBIDDEN.test(key)) {
      throw new Error(
        `Refusing to start: ${key} looks like a secret and must not be a VITE_ variable.`,
      );
    }
    if (typeof value === 'string' && value.includes('"role":"service_role"')) {
      throw new Error('Refusing to start: a service role key was found in public env.');
    }
  }
  const url = raw.VITE_SUPABASE_URL;
  const key = raw.VITE_SUPABASE_ANON_KEY;
  if (!isHttpUrl(url) || typeof key !== 'string' || key.length < 20) {
    throw new Error('Missing or invalid public env. Copy .env.example to .env and fill it in.');
  }
  assertNotServiceRoleKey(key);
  const turnstile =
    typeof raw.VITE_TURNSTILE_SITE_KEY === 'string' ? raw.VITE_TURNSTILE_SITE_KEY : '';
  const vapid = typeof raw.VITE_VAPID_PUBLIC_KEY === 'string' ? raw.VITE_VAPID_PUBLIC_KEY : '';
  return {
    VITE_SUPABASE_URL: url,
    VITE_SUPABASE_ANON_KEY: key,
    VITE_TURNSTILE_SITE_KEY: turnstile,
    VITE_VAPID_PUBLIC_KEY: vapid,
  };
}

/** A Supabase key is a JWT; refuse to run if someone pasted the service_role key by mistake. */
export function assertNotServiceRoleKey(key: string): void {
  const payload = key.split('.')[1];
  if (!payload) return;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')));
    if (json?.role === 'service_role') {
      throw new Error('Refusing to start: VITE_SUPABASE_ANON_KEY is a service_role key.');
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith('Refusing')) throw e;
  }
}
