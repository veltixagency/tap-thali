// Edge Function: owner-create-staff
// Only a restaurant OWNER may call it. Creates a waiter/staff login with a
// temporary password and links it to the caller's own restaurant.
// The restaurant is taken from the caller's account, never from the request.
import { createClient } from '@supabase/supabase-js';
import {
  CreateStaffInput,
  corsHeaders,
  generateTempPassword,
  isAllowedOrigin,
  mapCreateError,
  type ErrorCode,
} from '../_shared/logic.ts';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const ALLOWED_ORIGINS = Deno.env.get('ALLOWED_ORIGINS') ?? 'http://localhost:5173';

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('origin');
  const cors = corsHeaders(origin, ALLOWED_ORIGINS);
  const reply = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  const fail = (status: number, code: ErrorCode) => reply(status, { error: code });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED');
  if (origin && !isAllowedOrigin(origin, ALLOWED_ORIGINS)) return fail(403, 'ORIGIN_NOT_ALLOWED');

  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return fail(401, 'AUTH_REQUIRED');
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user || userData.user.is_anonymous) return fail(401, 'AUTH_REQUIRED');

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  // Which restaurant does this OWNER own? (null for staff, customers, strangers)
  const { data: restaurantId } = await admin.rpc('owner_restaurant_of', {
    p_user_id: userData.user.id,
  });
  if (!restaurantId) return fail(403, 'NOT_ALLOWED');

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'INPUT_INVALID');
  }
  const parsed = CreateStaffInput.safeParse(body);
  if (!parsed.success) return fail(400, 'INPUT_INVALID');
  const input = parsed.data;

    // Put this email on the guest list so the signup lock lets it in.
  const { error: allowError } = await admin.rpc('allow_signup', { p_email: input.email });
  if (allowError) return fail(500, 'SERVER_ERROR');
  
  const tempPassword = generateTempPassword();
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: input.email,
    password: tempPassword,
    email_confirm: true,
  });
  if (createError || !created.user) {
    const code = mapCreateError(createError?.message);
    return fail(code === 'EMAIL_IN_USE' ? 409 : 500, code);
  }

  const { error: rpcError } = await admin.rpc('owner_add_staff_member', {
    p_restaurant_id: restaurantId,
    p_user_id: created.user.id,
    p_display_name: input.displayName,
    p_can_discount: input.canDiscount,
    p_can_mark_paid: input.canMarkPaid,
  });
  if (rpcError) {
    await admin.auth.admin.deleteUser(created.user.id);
    return fail(500, 'SERVER_ERROR');
  }

  return reply(200, { userId: created.user.id, email: input.email, tempPassword });
});
