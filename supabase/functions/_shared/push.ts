// Pure logic for the push-new-order Edge Function (unit-tested with Vitest).
import { z } from 'zod';

/** What a Supabase Database Webhook sends for INSERT on public.orders (only fields we use). */
export const OrderInsertWebhook = z.object({
  type: z.literal('INSERT'),
  table: z.literal('orders'),
  schema: z.literal('public'),
  record: z.object({
    id: z.uuid(),
    restaurant_id: z.uuid(),
    session_id: z.uuid(),
    round_no: z.number().int().min(1),
    status: z.string(),
  }),
});
export type OrderInsertWebhook = z.infer<typeof OrderInsertWebhook>;

/**
 * Notification text. Deliberately has NO customer name, note or prices:
 * lock screens are visible to anyone standing near the phone.
 */
export function pushMessage(tableNumber: number, roundNo: number, itemCount: number) {
  return {
    title: `New order · Table ${tableNumber}`,
    body: `Round ${roundNo} · ${itemCount} ${itemCount === 1 ? 'item' : 'items'}. Tap to accept.`,
    url: '/owner',
  };
}

/** Constant-time compare for the webhook secret. */
export function safeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Push services answer 404/410 when a subscription is dead: delete it. */
export function isGoneStatus(status: number | undefined): boolean {
  return status === 404 || status === 410;
}
