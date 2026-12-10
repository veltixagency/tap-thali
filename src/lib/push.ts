/**
 * Background "New order" notifications for the owner (Web Push).
 * Needs: production build (service worker), VITE_VAPID_PUBLIC_KEY, and the
 * owner allowing notifications. Without any of these the app still works:
 * the live board + sound + screen-awake handle orders while the app is open.
 */
import { parsePublicEnv } from './env';
import { getSupabase } from './supabase';

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window &&
    Boolean(parsePublicEnv(import.meta.env as Record<string, unknown>).VITE_VAPID_PUBLIC_KEY)
  );
}

/** Ask once (from a tap) and save this device's subscription. Returns true when on. */
export async function enablePush(): Promise<boolean> {
  if (!pushSupported()) return false;
  const key = parsePublicEnv(import.meta.env as Record<string, unknown>).VITE_VAPID_PUBLIC_KEY;
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return false;
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(key),
    }));
  const json = sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  const { error } = await getSupabase().rpc('owner_save_push_subscription', {
    p_endpoint: json.endpoint,
    p_p256dh: json.keys?.p256dh,
    p_auth: json.keys?.auth,
  });
  if (error) throw error;
  return true;
}
