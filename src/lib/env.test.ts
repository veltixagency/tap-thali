import { describe, expect, it } from 'vitest';
import { assertNotServiceRoleKey, parsePublicEnv } from './env';

const fakeJwt = (payload: object) => `xx.${btoa(JSON.stringify(payload)).replace(/=+$/, '')}.yy`;

describe('public env guard', () => {
  it('accepts a normal anon key', () => {
    const env = parsePublicEnv({
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: fakeJwt({ role: 'anon' }),
    });
    expect(env.VITE_SUPABASE_URL).toBe('http://127.0.0.1:54321');
  });

  it('refuses a service_role key pasted as the anon key', () => {
    expect(() => assertNotServiceRoleKey(fakeJwt({ role: 'service_role' }))).toThrow(
      /service_role/,
    );
  });

  it('refuses a VITE_ variable that looks like a secret', () => {
    expect(() =>
      parsePublicEnv({
        VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
        VITE_SUPABASE_ANON_KEY: fakeJwt({ role: 'anon' }),
        VITE_SUPABASE_SERVICE_ROLE_KEY: 'abc',
      }),
    ).toThrow(/secret/);
  });

  it('refuses missing values', () => {
    expect(() => parsePublicEnv({})).toThrow(/Missing or invalid/);
  });
});
