import { z } from 'zod';
import { cleanGstin, GSTIN_RE } from './gst';
import { t } from './strings';

/** Form schemas. The database checks the same rules again (never trust only the browser). */

export const passwordSchema = z
  .object({
    password: z
      .string()
      .min(10, t.passwordTooShort)
      .max(72, t.passwordTooShort)
      .refine((v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v), t.passwordNeedsMix),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { message: t.passwordMismatch, path: ['confirm'] });

export const loginSchema = z.object({
  email: z.email(t.wrongLogin).trim().toLowerCase(),
  password: z.string().min(1, t.wrongLogin),
});

const money = z.coerce
  .number({ error: t.priceInvalid })
  .min(0, t.priceInvalid)
  .max(100000, t.priceInvalid)
  .transform((n) => Math.round(n * 100) / 100);

export const categorySchema = z.object({
  name: z.string().trim().min(1, t.nameRequired).max(60),
});

export const itemSchema = z.object({
  name: z.string().trim().min(1, t.nameRequired).max(80),
  description: z
    .string()
    .trim()
    .max(300)
    .transform((v) => (v === '' ? null : v)),
  price: money,
  cost_price: z
    .union([z.literal(''), money])
    .transform((v) => (v === '' ? null : v))
    .nullable(),
  is_veg: z.boolean(),
  is_available: z.boolean(),
});
export type ItemForm = z.input<typeof itemSchema>;

export const groupSchema = z
  .object({
    name: z.string().trim().min(1, t.nameRequired).max(60),
    min_select: z.coerce.number().int().min(0).max(10),
    max_select: z.coerce.number().int().min(1).max(20),
  })
  .refine((g) => g.min_select <= g.max_select, { message: t.minMaxInvalid, path: ['min_select'] });

export const optionSchema = z.object({
  name: z.string().trim().min(1, t.nameRequired).max(60),
  price: money,
});

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

export const settingsSchema = z
  .object({
    name: z.string().trim().min(2, t.nameRequired).max(80),
    address: optionalText(200).refine((v) => v === null || v.length >= 5, t.addressInvalid),
    phone: optionalText(20).refine(
      (v) => v === null || /^\+?[0-9][0-9 -]{6,18}[0-9]$/.test(v),
      t.phoneInvalid,
    ),
    gst_registered: z.boolean().default(false),
    gstin: z
      .string()
      .optional()
      .transform((v) => (v ? cleanGstin(v) : null)),
    upi_id: z
      .string()
      .trim()
      .transform((v) => (v === '' ? null : v))
      .refine(
        (v) => v === null || /^[A-Za-z0-9._-]{2,64}@[A-Za-z0-9.-]{2,64}$/.test(v),
        t.upiInvalid,
      ),
    upi_payee_name: z
      .string()
      .trim()
      .max(60)
      .transform((v) => (v === '' ? null : v)),
    tax_percent: z.coerce
      .number({ error: t.taxInvalid })
      .min(0, t.taxInvalid)
      .max(28, t.taxInvalid),
    strict_mode: z.boolean(),
    geo_radius_m: z.coerce.number().int().min(20).max(5000),
    guest_wifi_name: z
      .string()
      .trim()
      .max(40)
      .optional()
      .transform((v) => (v ? v : null)),
    guest_wifi_password: z
      .string()
      .trim()
      .max(63)
      .optional()
      .transform((v) => (v ? v : null)),
    google_review_url: z
      .string()
      .trim()
      .max(500)
      .optional()
      .transform((v) => (v ? v : null))
      .refine((v) => v === null || isGoogleReviewUrl(v), t.googleReviewInvalid),
    parcel_pay_mode: z.enum(['before', 'pickup']).default('before'),
  })
  .superRefine((v, ctx) => {
    if (!v.gst_registered) return;
    if (!v.gstin) ctx.addIssue({ code: 'custom', path: ['gstin'], message: t.gstinNeeded });
    else if (!GSTIN_RE.test(v.gstin))
      ctx.addIssue({ code: 'custom', path: ['gstin'], message: t.gstinInvalid });
    if (v.tax_percent <= 0)
      ctx.addIssue({ code: 'custom', path: ['tax_percent'], message: t.gstRateNeeded });
  })
  // not registered: no GST, no GSTIN (the database refuses anything else)
  .transform((v) => (v.gst_registered ? v : { ...v, tax_percent: 0, gstin: null }));

/** Same rule as the database: an https link on a Google domain (google.com, maps.app.goo.gl, g.page …). */
export function isGoogleReviewUrl(v: string): boolean {
  return (
    v.length >= 12 &&
    v.length <= 500 &&
    /^https:\/\/([a-z0-9-]+\.)*(google\.[a-z]{2,3}(\.[a-z]{2})?|goo\.gl|g\.page|g\.co)(\/\S*)?$/.test(
      v,
    )
  );
}

export const tableCountSchema = z.coerce.number().int().min(1).max(200);

export const staffSchema = z.object({
  displayName: z.string().trim().min(1, t.nameRequired).max(60),
  email: z.email().trim().toLowerCase(),
  canDiscount: z.boolean(),
  canMarkPaid: z.boolean(),
});

export const restaurantSchema = z.object({
  restaurantName: z.string().trim().min(2, t.nameRequired).max(80),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])?$/, t.slugHelp),
  ownerEmail: z.email().trim().toLowerCase(),
  tableCount: z.coerce.number().int().min(1).max(200),
});

/** First error message per field, for showing under inputs. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '_');
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

/** "Paneer Tikka!" -> "paneer-tikka" (for image file names and slugs). */
export function slugify(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'item'
  );
}
