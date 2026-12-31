import type { FeatureFlags } from './features';

/** Row shapes the app reads. They mirror the tables in supabase/migrations. */

export interface Restaurant {
  id: string;
  name: string;
  slug: string;
  logo_url: string | null;
  brand_color: string;
  upi_id: string | null;
  upi_payee_name: string | null;
  tax_percent: number;
  strict_mode: boolean;
  geo_lat: number | null;
  geo_lng: number | null;
  geo_radius_m: number;
  is_active: boolean;
  plan_expires_at: string | null;
  guest_wifi_name: string | null;
  guest_wifi_password: string | null;
  /** Google Maps review link shown to guests after paying (optional). */
  google_review_url: string | null;
  /** Parcels: 'before' = pay first, then cooking · 'pickup' = pay at the counter when collecting. */
  parcel_pay_mode: 'before' | 'pickup';
  /** Registered: bills are a Tax invoice with GSTIN + CGST/SGST. Not registered: GST must be 0. */
  gst_registered: boolean;
  gstin: string | null;
  /** Printed on every bill. */
  address: string | null;
  phone: string | null;
  /** Feature switches set by the admin. Only switched-off keys are stored; missing = on. */
  features?: FeatureFlags;
  /** Plan set by the admin (Basic / Standard / Premium). */
  plan_id?: PlanId;
  billing_cycle?: BillingCycle;
  /** Paid tables on top of the plan's tables. */
  extra_tables?: number;
  /** Most tables the owner can switch on (plan tables + extra tables). */
  table_limit?: number;
  /** Admin's per-restaurant differences from the plan's features. */
  feature_overrides?: FeatureFlags;
  /** Design of the printed / downloaded table QR cards. Older rows may not have it yet. */
  qr_style?: QrStyle;
  created_at: string;
}

/** 'repeat' = Repeat only: no ordering, just Repeat guests. */
export type PlanId = 'basic' | 'standard' | 'premium' | 'repeat';
export type BillingCycle = 'monthly' | 'yearly';

/** A plan template (admin → Plans & prices). */
export interface Plan {
  id: PlanId;
  name: string;
  sort_order: number;
  price_month: number;
  price_year: number;
  tables_included: number;
  /** Only switched-off keys are stored; missing = on. */
  features: FeatureFlags;
}

/** Prices that are the same for every plan. */
export interface PlanPricing {
  extra_table_month: number;
  extra_table_year: number;
  setup_fee: number;
}

/** Table QR card designs the owner can pick. */
export type QrStyle = 'malachite' | 'saffron' | 'ink';

export interface StaffRow {
  restaurant_id: string;
  user_id: string;
  role: 'owner' | 'staff';
  display_name: string | null;
  can_discount: boolean;
  can_mark_paid: boolean;
  must_change_password: boolean;
}

export interface Category {
  id: string;
  restaurant_id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
}

export interface MenuItem {
  id: string;
  restaurant_id: string;
  category_id: string;
  name: string;
  description: string | null;
  price: number;
  cost_price: number | null;
  image_url: string | null;
  is_veg: boolean;
  is_available: boolean;
  sort_order: number;
}

export interface ModifierGroup {
  id: string;
  restaurant_id: string;
  item_id: string;
  name: string;
  min_select: number;
  max_select: number;
  sort_order: number;
}

export interface ModifierOption {
  id: string;
  restaurant_id: string;
  group_id: string;
  name: string;
  price: number;
  is_available: boolean;
  sort_order: number;
}

export interface DiningTable {
  id: string;
  restaurant_id: string;
  number: number;
  label: string | null;
  qr_token: string;
  is_active: boolean;
  is_open: boolean;
  /** Link of the Repeat guests card (/r/<token>). */
  repeat_token?: string;
  /** Offer QR of this table is switched off. */
  repeat_off?: boolean;
}

export interface MenuData {
  categories: Category[];
  items: MenuItem[];
  groups: ModifierGroup[];
  options: ModifierOption[];
}
