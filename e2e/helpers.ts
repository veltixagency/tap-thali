import { expect, type Page } from '@playwright/test';
import { mockSupabase, seedDb, type MockDb } from './mock-supabase';

export const PASSWORD = 'DemoPass1234';
export const OWNER = 'owner@spicegarden.test';
export const STAFF = 'staff@spicegarden.test';
export const OWNER2 = 'owner@chaipoint.test';
export const ADMIN = 'admin@demo.test';

// 1x1 PNG, used as a "photo" to upload
export const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Fresh fake backend per test. `ready` skips the forced password change for the main owner. */
export async function setup(page: Page, opts: { ready?: boolean } = {}): Promise<MockDb> {
  const db = seedDb();
  if (opts.ready) db.staff.forEach((s) => (s.must_change_password = false));
  await mockSupabase(page, db);
  return db;
}

export async function login(page: Page, email: string, password = PASSWORD) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Log in' }).click();
}

export async function loginOwner(page: Page) {
  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: 'Live tables' })).toBeVisible();
}

/** Navigation: a bar at the bottom. On phones the last pages sit behind "More". */
export async function go(
  page: Page,
  name: 'Live' | 'Menu' | 'Tables' | 'History' | 'Analytics' | 'Settings',
) {
  const nav = page.getByRole('navigation', { name: 'Owner menu' });
  const link = nav.getByRole('link', { name });
  await expect(nav.getByRole('link', { name: 'Live' })).toBeVisible();
  if (await link.isVisible()) return link.click();
  await nav.getByRole('button', { name: 'More' }).click();
  await page.getByRole('dialog', { name: 'More' }).getByRole('link', { name }).click();
}
