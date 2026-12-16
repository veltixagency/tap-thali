import { FunctionsHttpError } from '@supabase/supabase-js';
import type { FeatureKey } from './features';
import { isNetworkError, readJson, writeJson } from './net';
import { getSupabase } from './supabase';
import { slugify } from './validation';
import type {
  BillingCycle,
  Category,
  DiningTable,
  MenuData,
  MenuItem,
  ModifierGroup,
  ModifierOption,
  Plan,
  PlanId,
  PlanPricing,
  Restaurant,
  StaffRow,
} from './types';

/**
 * Every database call the owner/admin app makes lives in this file.
 * The restaurant id always comes from the signed-in user's staff row, never from the URL,
 * and RLS in the database checks it again.
 */

interface PgResult<T> {
  data: T | null;
  error: { message: string; code?: string } | null;
}

function must<T>(res: PgResult<T>): T {
  if (res.error) throw res.error;
  return res.data as T;
}

const db = () => getSupabase();

// ---------------- restaurant ----------------
export async function fetchRestaurant(id: string): Promise<Restaurant> {
  return must(await db().from('restaurants').select('*').eq('id', id).single());
}

export type RestaurantPatch = Partial<
  Pick<
    Restaurant,
    | 'name'
    | 'logo_url'
    | 'upi_id'
    | 'upi_payee_name'
    | 'tax_percent'
    | 'strict_mode'
    | 'geo_lat'
    | 'geo_lng'
    | 'geo_radius_m'
    | 'guest_wifi_name'
    | 'guest_wifi_password'
    | 'google_review_url'
    | 'parcel_pay_mode'
    | 'gst_registered'
    | 'gstin'
    | 'address'
    | 'phone'
    | 'qr_style'
  >
>;

export async function updateRestaurant(id: string, patch: RestaurantPatch): Promise<Restaurant> {
  return must(await db().from('restaurants').update(patch).eq('id', id).select('*').single());
}

// ---------------- menu ----------------
export async function fetchMenu(restaurantId: string): Promise<MenuData> {
  const [categories, items, groups, options] = await Promise.all([
    db()
      .from('categories')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .is('deleted_at', null)
      .order('sort_order')
      .order('name'),
    db()
      .from('menu_items')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .is('deleted_at', null)
      .order('sort_order')
      .order('name'),
    db()
      .from('modifier_groups')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .is('deleted_at', null)
      .order('sort_order'),
    db()
      .from('modifier_options')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .is('deleted_at', null)
      .order('sort_order'),
  ]);
  const key = `to.ownerMenu.${restaurantId}`;
  try {
    const menu: MenuData = {
      categories: must(categories) as Category[],
      items: must(items) as MenuItem[],
      groups: must(groups) as ModifierGroup[],
      options: must(options) as ModifierOption[],
    };
    writeJson(key, menu);
    return menu;
  } catch (e) {
    // offline: show the last saved menu (editing is locked until the internet is back)
    const cached = readJson<MenuData>(key);
    if (cached && isNetworkError(e)) return cached;
    throw e;
  }
}

export async function createCategory(
  restaurantId: string,
  name: string,
  sortOrder: number,
): Promise<Category> {
  return must(
    await db()
      .from('categories')
      .insert({ restaurant_id: restaurantId, name, sort_order: sortOrder })
      .select('*')
      .single(),
  );
}

export async function updateCategory(
  id: string,
  patch: Partial<Pick<Category, 'name' | 'sort_order' | 'is_active'>> & {
    deleted_at?: string | null;
  },
): Promise<void> {
  must(await db().from('categories').update(patch).eq('id', id));
}

export type ItemInput = Pick<
  MenuItem,
  'name' | 'description' | 'price' | 'cost_price' | 'is_veg' | 'is_available'
> & {
  image_url?: string | null;
};

export async function createItem(
  restaurantId: string,
  categoryId: string,
  input: ItemInput,
  sortOrder: number,
): Promise<MenuItem> {
  return must(
    await db()
      .from('menu_items')
      .insert({
        ...input,
        restaurant_id: restaurantId,
        category_id: categoryId,
        sort_order: sortOrder,
      })
      .select('*')
      .single(),
  );
}

export async function updateItem(
  id: string,
  patch: Partial<
    ItemInput & { sort_order: number; category_id: string; deleted_at: string | null }
  >,
): Promise<MenuItem> {
  return must(await db().from('menu_items').update(patch).eq('id', id).select('*').single());
}

export async function createGroup(
  restaurantId: string,
  itemId: string,
  g: Pick<ModifierGroup, 'name' | 'min_select' | 'max_select'>,
  sortOrder: number,
): Promise<ModifierGroup> {
  return must(
    await db()
      .from('modifier_groups')
      .insert({ ...g, restaurant_id: restaurantId, item_id: itemId, sort_order: sortOrder })
      .select('*')
      .single(),
  );
}

export async function updateGroup(
  id: string,
  patch: Partial<Pick<ModifierGroup, 'name' | 'min_select' | 'max_select'>> & {
    deleted_at?: string | null;
  },
): Promise<void> {
  must(await db().from('modifier_groups').update(patch).eq('id', id));
}

export async function createOption(
  restaurantId: string,
  groupId: string,
  o: Pick<ModifierOption, 'name' | 'price'>,
  sortOrder: number,
): Promise<ModifierOption> {
  return must(
    await db()
      .from('modifier_options')
      .insert({ ...o, restaurant_id: restaurantId, group_id: groupId, sort_order: sortOrder })
      .select('*')
      .single(),
  );
}

export async function updateOption(
  id: string,
  patch: Partial<Pick<ModifierOption, 'name' | 'price' | 'is_available'>> & {
    deleted_at?: string | null;
  },
): Promise<void> {
  must(await db().from('modifier_options').update(patch).eq('id', id));
}

/** Uploads an already-compressed WebP into "<restaurant id>/<name>-<random>.webp". */
export async function uploadMenuImage(
  restaurantId: string,
  blob: Blob,
  baseName: string,
): Promise<string> {
  const rand = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
  const path = `${restaurantId}/${slugify(baseName)}-${rand}.webp`;
  const bucket = db().storage.from('menu-images');
  const { error } = await bucket.upload(path, blob, { contentType: 'image/webp', upsert: false });
  if (error) throw error;
  return bucket.getPublicUrl(path).data.publicUrl;
}

// ---------------- tables ----------------
export async function fetchTables(restaurantId: string): Promise<DiningTable[]> {
  return must(
    await db().from('tables').select('*').eq('restaurant_id', restaurantId).order('number'),
  );
}

export async function setTableCount(restaurantId: string, count: number): Promise<void> {
  must(await db().rpc('owner_set_table_count', { p_restaurant_id: restaurantId, p_count: count }));
}

export async function updateTable(
  id: string,
  patch: Partial<Pick<DiningTable, 'label' | 'is_active'>>,
): Promise<void> {
  must(await db().from('tables').update(patch).eq('id', id));
}

export async function regenerateQr(tableId: string): Promise<string> {
  const data = must(await db().rpc('owner_regenerate_qr', { p_table_id: tableId })) as {
    qr_token: string;
  };
  return data.qr_token;
}

// ---------------- staff ----------------
export async function fetchStaff(restaurantId: string): Promise<StaffRow[]> {
  return must(
    await db()
      .from('staff')
      .select('*')
      .eq('restaurant_id', restaurantId)
      .order('role')
      .order('display_name'),
  );
}

/** Edge Functions return {error: CODE}; turn that into a normal thrown error. */
async function invoke<T>(name: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await db().functions.invoke(name, { body });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const payload = await error.context.json().catch(() => null);
      throw { error: payload?.error ?? 'SERVER_ERROR' };
    }
    throw { error: 'SERVER_ERROR' };
  }
  return data as T;
}

export interface CreatedLogin {
  email: string;
  tempPassword: string;
}

export function createStaff(input: {
  displayName: string;
  email: string;
  canDiscount: boolean;
  canMarkPaid: boolean;
}): Promise<CreatedLogin & { userId: string }> {
  return invoke('owner-create-staff', input);
}

export async function updateStaff(
  userId: string,
  name: string,
  canDiscount: boolean,
  canMarkPaid: boolean,
) {
  must(
    await db().rpc('owner_update_staff', {
      p_user_id: userId,
      p_display_name: name,
      p_can_discount: canDiscount,
      p_can_mark_paid: canMarkPaid,
    }),
  );
}

export async function removeStaff(userId: string) {
  must(await db().rpc('owner_remove_staff', { p_user_id: userId }));
}

// ---------------- platform admin ----------------
export async function fetchPlans(): Promise<Plan[]> {
  return must(await db().from('plans').select('*').order('sort_order'));
}

export async function fetchPlanPricing(): Promise<PlanPricing> {
  return must(await db().from('plan_pricing').select('*').single());
}

/** Admin: plan, billing and extra tables for one restaurant. New tables are made at once. */
export async function adminSetPlan(
  id: string,
  planId: PlanId,
  cycle: BillingCycle,
  extraTables: number,
): Promise<Restaurant> {
  return must(
    await db().rpc('admin_set_plan', {
      p_restaurant_id: id,
      p_plan_id: planId,
      p_billing_cycle: cycle,
      p_extra_tables: extraTables,
    }),
  ) as Restaurant;
}

/** Admin: payment received → one more month (or year) from today or the current end date. */
export async function adminRenewPlan(id: string): Promise<{ plan_expires_at: string }> {
  return must(await db().rpc('admin_renew_plan', { p_restaurant_id: id })) as {
    plan_expires_at: string;
  };
}

/** Admin: edit a plan template. Restaurants on it follow at once. */
export async function adminSavePlan(plan: Plan): Promise<void> {
  must(
    await db().rpc('admin_save_plan', {
      p_plan_id: plan.id,
      p_price_month: plan.price_month,
      p_price_year: plan.price_year,
      p_tables_included: plan.tables_included,
      p_features: plan.features,
    }),
  );
}

export async function adminSavePlanPricing(p: PlanPricing): Promise<void> {
  must(
    await db().rpc('admin_save_plan_pricing', {
      p_extra_table_month: p.extra_table_month,
      p_extra_table_year: p.extra_table_year,
      p_setup_fee: p.setup_fee,
    }),
  );
}

export async function fetchAllRestaurants(): Promise<Restaurant[]> {
  return must(await db().from('restaurants').select('*').order('created_at', { ascending: false }));
}

export function createRestaurant(input: {
  restaurantName: string;
  slug: string;
  ownerEmail: string;
  tableCount: number;
}): Promise<CreatedLogin & { restaurantId: string; ownerEmail: string }> {
  return invoke('admin-create-owner', input);
}

export async function setRestaurantStatus(
  id: string,
  isActive: boolean,
  planExpiresAt: string | null,
) {
  must(
    await db().rpc('admin_set_restaurant_status', {
      p_restaurant_id: id,
      p_is_active: isActive,
      p_plan_expires_at: planExpiresAt,
    }),
  );
}

/** Admin: switch one feature on/off for one restaurant. Returns all four switches. */
export async function setRestaurantFeature(
  id: string,
  key: FeatureKey,
  on: boolean,
): Promise<Record<FeatureKey, boolean>> {
  return must(
    await db().rpc('admin_set_feature', { p_restaurant_id: id, p_key: key, p_on: on }),
  ) as Record<FeatureKey, boolean>;
}

/**
 * Admin: give a restaurant owner a NEW temporary password (no email needed).
 * The server finds the owner's email itself; the owner must choose a new
 * password at next login.
 */
export function resetOwnerPassword(
  restaurantId: string,
): Promise<{ ownerEmail: string; tempPassword: string }> {
  return invoke('admin-reset-owner', { restaurantId });
}

/** Kitchen board: a table round was served (it leaves the Preparing column). */
export async function markServed(orderId: string) {
  return must(await db().rpc('owner_mark_served', { p_order_id: orderId }));
}

// ---------------- shop + table switches ----------------
/** One tap: stop (false) or start (true) new orders for the whole shop. */
export async function setAcceptingOrders(open: boolean) {
  return must(await db().rpc('owner_set_accepting', { p_open: open }));
}

/** One tap: stop (false) or start (true) new PARCEL QR orders. Tables are not touched. */
export async function setParcelAccepting(open: boolean) {
  return must(await db().rpc('owner_set_parcel_accepting', { p_open: open }));
}

/** Switch ordering off/on for some tables, or for all tables when ids is null. */
export async function setTablesOrdering(ids: string[] | null, off: boolean) {
  return must(await db().rpc('owner_set_tables_ordering', { p_table_ids: ids, p_off: off }));
}

// ---------------- blocked phones ----------------
export interface BlockedPhone {
  device_user_id: string;
  reason: string | null;
  created_at: string;
  /** Last table this phone ordered from (helps the owner recognise it). */
  table_number: number | null;
}

export async function fetchBlockedPhones(restaurantId: string): Promise<BlockedPhone[]> {
  const rows = must(
    await db()
      .from('blocked_devices')
      .select('device_user_id, reason, created_at')
      .eq('restaurant_id', restaurantId)
      .order('created_at', { ascending: false }),
  ) as Omit<BlockedPhone, 'table_number'>[];
  if (rows.length === 0) return [];
  // Which table each phone last ordered from (three plain lookups, no joins).
  const orders = must(
    await db()
      .from('orders')
      .select('device_user_id, session_id')
      .eq('restaurant_id', restaurantId)
      .in(
        'device_user_id',
        rows.map((r) => r.device_user_id),
      )
      .order('placed_at', { ascending: false })
      .limit(200),
  ) as { device_user_id: string; session_id: string }[];
  const lastSession = new Map<string, string>();
  for (const o of orders)
    if (!lastSession.has(o.device_user_id)) lastSession.set(o.device_user_id, o.session_id);
  const sessionIds = [...new Set(lastSession.values())];
  const sessions = sessionIds.length
    ? (must(await db().from('table_sessions').select('id, table_id').in('id', sessionIds)) as {
        id: string;
        table_id: string;
      }[])
    : [];
  const tableIds = [...new Set(sessions.map((x) => x.table_id))];
  const tables = tableIds.length
    ? (must(await db().from('tables').select('id, number').in('id', tableIds)) as {
        id: string;
        number: number;
      }[])
    : [];
  return rows.map((r) => {
    const sess = sessions.find((x) => x.id === lastSession.get(r.device_user_id));
    return { ...r, table_number: tables.find((tb) => tb.id === sess?.table_id)?.number ?? null };
  });
}

export async function unblockPhone(restaurantId: string, deviceUserId: string) {
  return must(
    await db().rpc('owner_unblock_device', {
      p_restaurant_id: restaurantId,
      p_device_user_id: deviceUserId,
    }),
  );
}
