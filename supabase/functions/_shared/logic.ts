// Pure logic for the admin-create-owner Edge Function.
// No Deno or network APIs here, so it is unit-tested with Vitest.
import { z } from 'zod';

export const CreateOwnerInput = z
  .object({
    restaurantName: z.string().trim().min(2).max(80),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$/),
    ownerEmail: z.email().trim().toLowerCase().max(254),
    tableCount: z.number().int().min(1).max(200).default(6),
  })
  .strict();

export type CreateOwnerInput = z.infer<typeof CreateOwnerInput>;

export const CreateStaffInput = z
  .object({
    displayName: z.string().trim().min(1).max(60),
    email: z.email().trim().toLowerCase().max(254),
    canDiscount: z.boolean().default(false),
    canMarkPaid: z.boolean().default(false),
  })
  .strict();

export type CreateStaffInput = z.infer<typeof CreateStaffInput>;

const LETTERS = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
const DIGITS = '23456789';
const ALL = LETTERS + DIGITS;

/**
 * Temporary password: 14 characters, always letters AND digits (matches the
 * Supabase "letters_digits" rule), no look-alike characters (0/O, 1/l/I).
 * Uses crypto.getRandomValues (available in Deno, browsers and Node 20+).
 */
export function generateTempPassword(length = 14): string {
  if (length < 10) throw new Error('password too short');
  const pick = (set: string) => {
    const buf = new Uint32Array(1);
    // rejection sampling avoids modulo bias
    const limit = Math.floor(0x100000000 / set.length) * set.length;
    do crypto.getRandomValues(buf);
    while (buf[0] >= limit);
    return set[buf[0] % set.length];
  };
  const chars = [pick(LETTERS), pick(DIGITS)];
  while (chars.length < length) chars.push(pick(ALL));
  // shuffle (Fisher-Yates) so the letter/digit are not always first
  for (let i = chars.length - 1; i > 0; i--) {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    const j = buf[0] % (i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

/** CORS: only the origins we list are allowed to call the function from a browser. */
export function corsHeaders(origin: string | null, allowedCsv: string): Record<string, string> {
  const allowed = allowedCsv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const ok = origin !== null && allowed.includes(origin);
  return {
    'Access-Control-Allow-Origin': ok ? origin : 'null',
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Max-Age': '600',
    Vary: 'Origin',
  };
}

export function isAllowedOrigin(origin: string | null, allowedCsv: string): boolean {
  return corsHeaders(origin, allowedCsv)['Access-Control-Allow-Origin'] !== 'null';
}

/** Error codes the admin screen understands. Never send raw errors to the browser. */
/** admin-reset-owner: only the restaurant id; the owner's email is looked up on the server. */
export const ResetOwnerInput = z.object({ restaurantId: z.uuid() }).strict();

export type ErrorCode =
  | 'METHOD_NOT_ALLOWED'
  | 'ORIGIN_NOT_ALLOWED'
  | 'AUTH_REQUIRED'
  | 'NOT_ALLOWED'
  | 'INPUT_INVALID'
  | 'EMAIL_IN_USE'
  | 'SLUG_IN_USE'
  | 'OWNER_NOT_FOUND'
  | 'SERVER_ERROR';

export function mapCreateError(message: string | undefined): ErrorCode {
  const m = (message ?? '').toLowerCase();
  if (
    m.includes('already been registered') ||
    m.includes('already registered') ||
    m.includes('email_exists')
  )
    return 'EMAIL_IN_USE';
  if (m.includes('restaurants_slug_key') || (m.includes('duplicate') && m.includes('slug')))
    return 'SLUG_IN_USE';
  return 'SERVER_ERROR';
}
