import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { parsePublicEnv } from './env';
import { offlineAwareFetch } from './net';

let client: SupabaseClient | null = null;

/** Single shared Supabase client. Uses only the public anon key. */
export function getSupabase(): SupabaseClient {
  if (!client) {
    const env = parsePublicEnv(import.meta.env as Record<string, unknown>);
    client = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true },
      global: { fetch: offlineAwareFetch },
    });
  }
  return client;
}
