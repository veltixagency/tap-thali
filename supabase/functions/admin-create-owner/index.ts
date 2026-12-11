// Edge Function: admin-create-owner
// Only a platform admin may call it. Creates the owner's login with a temporary
// password, then the restaurant + owner link + tables in one database call.
// The service_role key is read from the Edge Function environment and never
// leaves this server.
import { createClient } from '@supabase/supabase-js';
import {
  CreateOwnerInput,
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

  // 1. Who is calling? Verify the caller's JWT with Supabase Auth.
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return fail(401, 'AUTH_REQUIRED');
  const userClient = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await userClient.auth.getUser(token);
  if (userError || !userData.user || userData.user.is_anonymous) return fail(401, 'AUTH_REQUIRED');

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });

  // 2. Is the caller a platform admin?
  const { data: adminRow } = await admin
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  if (!adminRow) return fail(403, 'NOT_ALLOWED');

  // 3. Validate input.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, 'INPUT_INVALID');
  }
  const parsed = CreateOwnerInput.safeParse(body);
  if (!parsed.success) return fail(400, 'INPUT_INVALID');
  const input = parsed.data;

    // Put this email on the guest list so the signup lock lets it in.
  const { error: allowError } = await admin.rpc('allow_signup', { p_email: input.ownerEmail });
  if (allowError) return fail(500, 'SERVER_ERROR');
  
  // 4. Create the owner's login.
  const tempPassword = generateTempPassword();
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email: input.ownerEmail,
    password: tempPassword,
    email_confirm: true,
  });
  if (createError || !created.user) {
    const code = mapCreateError(createError?.message);
    return fail(code === 'EMAIL_IN_USE' ? 409 : 500, code);
  }

  // 5. Restaurant + owner + tables (one transaction in the database).
  const { data: result, error: rpcError } = await admin.rpc('admin_create_restaurant', {
    p_name: input.restaurantName,
    p_slug: input.slug,
    p_owner_user_id: created.user.id,
    p_table_count: input.tableCount,
  });
  if (rpcError) {
    // undo step 4 so no orphan login is left behind
    await admin.auth.admin.deleteUser(created.user.id);
    const code = mapCreateError(rpcError.message);
    return fail(code === 'SLUG_IN_USE' ? 409 : 500, code);
  }

  // The temporary password is shown ONCE to the admin, who hands it to the owner.
  // The owner must change it at first login.
  return reply(200, {
    restaurantId: (result as { restaurant_id: string }).restaurant_id,
    ownerEmail: input.ownerEmail,
    tempPassword,
  });
});
