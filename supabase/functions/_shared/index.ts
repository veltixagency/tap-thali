// Edge Function: admin-reset-owner
// Only a platform admin may call it. Gives the restaurant's owner a NEW temporary
// password (no email needed), and makes the owner choose their own at next login.
// The owner's email is looked up here from the restaurant, so the admin can never
// type a wrong one. The service_role key never leaves this server.
import { createClient } from '@supabase/supabase-js';
import {
  ResetOwnerInput,
  corsHeaders,
  generateTempPassword,
  isAllowedOrigin,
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

  // 1. Who is calling?
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return fail(401, 'AUTH_REQUIRED');
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user || userData.user.is_anonymous) return fail(401, 'AUTH_REQUIRED');

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  // 2. Platform admins only.
  const { data: adminRow } = await admin
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (!adminRow) return fail(403, 'NOT_ALLOWED');

  // 3. Input: just the restaurant.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'INPUT_INVALID');
  }
  const parsed = ResetOwnerInput.safeParse(body);
  if (!parsed.success) return fail(400, 'INPUT_INVALID');

  // 4. Find this restaurant's owner.
  const { data: ownerRow } = await admin
    .from('staff')
    .select('user_id')
    .eq('restaurant_id', parsed.data.restaurantId)
    .eq('role', 'owner')
    .maybeSingle();
  if (!ownerRow) return fail(404, 'OWNER_NOT_FOUND');
  if (ownerRow.user_id === userData.user.id) return fail(400, 'INPUT_INVALID'); // use Settings for yourself

  const { data: ownerUser, error: getError } = await admin.auth.admin.getUserById(ownerRow.user_id);
  if (getError || !ownerUser.user?.email) return fail(404, 'OWNER_NOT_FOUND');

  // 5. New temporary password + "must change at next login".
  const tempPassword = generateTempPassword();
  const { error: updateError } = await admin.auth.admin.updateUserById(ownerRow.user_id, {
    password: tempPassword,
  });
  if (updateError) return fail(500, 'SERVER_ERROR');
  await admin.from('staff').update({ must_change_password: true }).eq('user_id', ownerRow.user_id);
  // Any phone still logged in as the owner is sent to "choose a new password" by the app.

  return reply(200, { ownerEmail: ownerUser.user.email, tempPassword });
});
