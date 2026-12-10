import { z } from 'zod';

/**
 * Only public values are allowed here. Anything read in the browser is visible to everyone,
 * so secrets (service role key, Turnstile secret) must never be added to this file.
 */
const EnvSchema = z.object({
  VITE_SUPABASE_URL: z.url(),
  VITE_SUPABASE_ANON_KEY: z.string().min(20),
  VITE_TURNSTILE_SITE_KEY: z.string().optional().default(''),
});

export type PublicEnv = z.infer<typeof EnvSchema>;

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
  const parsed = EnvSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error('Missing or invalid public env. Copy .env.example to .env and fill it in.');
  }
  assertNotServiceRoleKey(parsed.data.VITE_SUPABASE_ANON_KEY);
  return parsed.data;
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
