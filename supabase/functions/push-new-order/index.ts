// Edge Function: push-new-order
// Called ONLY by a Supabase Database Webhook (INSERT on public.orders), which sends
// the shared secret in the "x-webhook-secret" header. Sends a "New order" Web Push
// to every staff device of that restaurant. Secrets: VAPID_PUBLIC_KEY,
// VAPID_PRIVATE_KEY, VAPID_SUBJECT, PUSH_WEBHOOK_SECRET (set with `supabase secrets set`).
import { createClient } from '@supabase/supabase-js';
import webpush from 'web-push';
import { isGoneStatus, OrderInsertWebhook, pushMessage, safeEqual } from '../_shared/push.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const WEBHOOK_SECRET = Deno.env.get('PUSH_WEBHOOK_SECRET') ?? '';
const VAPID_PUBLIC = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com';

const json = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
  if (!safeEqual(req.headers.get('x-webhook-secret') ?? '', WEBHOOK_SECRET)) {
    return json(401, { error: 'NOT_ALLOWED' });
  }
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return json(500, { error: 'SERVER_ERROR' });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'INPUT_INVALID' });
  }
  const parsed = OrderInsertWebhook.safeParse(body);
  if (!parsed.success) return json(400, { error: 'INPUT_INVALID' });
  const order = parsed.data.record;

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const [{ data: session }, { count }, { data: subs }] = await Promise.all([
    admin
      .from('table_sessions')
      .select('table_id, tables(number)')
      .eq('id', order.session_id)
      .single(),
    admin.from('order_items').select('id', { count: 'exact', head: true }).eq('order_id', order.id),
    admin
      .from('push_subscriptions')
      .select('endpoint, p256dh, auth')
      .eq('restaurant_id', order.restaurant_id),
  ]);
  const tableNumber = (session as { tables?: { number?: number } } | null)?.tables?.number ?? 0;
  const message = JSON.stringify(pushMessage(tableNumber, order.round_no, count ?? 0));

  webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);
  let sent = 0;
  for (const s of subs ?? []) {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        message,
        { TTL: 600, urgency: 'high' },
      );
      sent++;
    } catch (e) {
      if (isGoneStatus((e as { statusCode?: number }).statusCode)) {
        await admin.from('push_subscriptions').delete().eq('endpoint', s.endpoint);
      }
    }
  }
  return json(200, { sent });
});
