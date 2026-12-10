import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, login, loginOwner, OWNER, setup } from './helpers';
import { mockSupabase, seedDb } from './mock-supabase';

/**
 * Every owner/admin screen: zero serious or critical accessibility problems,
 * and a screenshot saved to e2e/screenshots/<project>/ for a human/AI to look at.
 */
async function check(page: Page, name: string, project: string) {
  await page.waitForLoadState('networkidle');
  await page.screenshot({ path: `e2e/screenshots/${project}/${name}.png`, fullPage: true });
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
    [],
  );
}

test('owner screens are accessible', async ({ page }, info) => {
  const p = info.project.name;
  await setup(page);
  await page.goto('/login');
  await check(page, '01-login', p);

  await login(page, OWNER);
  await expect(page.getByRole('heading', { name: 'Set your own password' })).toBeVisible();
  await check(page, '02-forced-password', p);
  await page.getByLabel('New password', { exact: true }).fill('NewSecret2026');
  await page.getByLabel('Confirm new password').fill('NewSecret2026');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('heading', { name: 'Live tables' })).toBeVisible();
  await check(page, '03-live', p);

  await page.goto('/owner/menu');
  await expect(page.getByRole('heading', { name: 'Starters' })).toBeVisible();
  await check(page, '04-menu', p);
  await page.getByRole('button', { name: 'Edit: Paneer Tikka' }).click();
  await expect(page.getByRole('dialog', { name: 'Edit item' })).toBeVisible();
  await check(page, '05-item-editor', p);
  await page.keyboard.press('Escape');

  await page.goto('/owner/tables');
  await expect(page.getByText('Table 1', { exact: true })).toBeVisible();
  await check(page, '06-tables', p);
  await page.goto('/owner/tables/print');
  await expect(page.getByRole('region', { name: 'Page 1' })).toBeVisible();
  await check(page, '07-print', p);

  await page.goto('/owner/settings');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await check(page, '08-settings', p);
  await page.getByRole('switch', { name: 'Dark mode' }).click();
  await check(page, '09-settings-dark', p);
  await page.goto('/owner/menu');
  await expect(page.getByRole('heading', { name: 'Starters' })).toBeVisible();
  await check(page, '10-menu-dark', p);
});

test('admin screen is accessible', async ({ page }, info) => {
  await setup(page);
  await login(page, ADMIN);
  await expect(page.getByRole('heading', { name: 'Restaurants' })).toBeVisible();
  await check(page, '11-admin', info.project.name);
  await page.getByRole('button', { name: '+ Add restaurant' }).click();
  await check(page, '12-admin-add', info.project.name);
});

test('logged-in owner layout on a fresh session', async ({ page }) => {
  await setup(page, { ready: true });
  await loginOwner(page);
  await expect(page.getByRole('navigation', { name: 'Owner menu' })).toBeVisible();
});

test('customer and live-order screens are accessible (360 px phone)', async ({
  page,
  browser,
}, info) => {
  const p = info.project.name;
  const db = seedDb();
  db.staff.forEach((s) => (s.must_change_password = false));
  await mockSupabase(page, db);
  await loginOwner(page);

  const ctx = await browser.newContext({
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
    baseURL: 'http://localhost:4173',
  });
  const phone = await ctx.newPage();
  await mockSupabase(phone, db);

  await phone.goto('/t/demo-spice-garden-table-01');
  await expect(phone.getByRole('heading', { name: 'Spice Garden' })).toBeVisible();
  await check(phone, '13-customer-menu', p);
  await phone.getByRole('button', { name: 'Add Masala Dosa' }).click();
  await phone.getByRole('radio', { name: 'Hot' }).check();
  await check(phone, '14-customer-item-sheet', p);
  await phone.getByRole('button', { name: /^Add · ₹150/ }).click();
  await phone.getByRole('button', { name: 'Add Butter Naan' }).click();
  await check(phone, '15-customer-cart-bar', p);
  await phone.getByRole('button', { name: /2 items/ }).click();
  await phone.getByLabel('Note for the kitchen (optional)').fill('Less spicy please');
  await check(phone, '16-customer-cart', p);
  await phone.getByRole('button', { name: /Place order/ }).click();
  await expect(phone.getByTestId('order-status')).toHaveText(
    'Waiting for the restaurant to confirm',
  );
  await check(phone, '17-customer-waiting', p);

  await expect(page.getByRole('dialog', { name: 'New order · Table 1' })).toBeVisible({
    timeout: 4000,
  });
  await check(page, '18-owner-popup', p);
  await page.getByRole('button', { name: 'Accept' }).click();
  await expect(phone.getByTestId('order-status')).toHaveText('Order accepted, coming soon', {
    timeout: 4000,
  });
  await check(phone, '19-customer-accepted', p);
  await check(page, '20-owner-live-board', p);

  await phone.goto('/t/not-a-real-token-000000000');
  await expect(phone.getByText('This QR is not valid')).toBeVisible();
  await check(phone, '21-customer-qr-invalid', p);

  db.restaurants[1].strict_mode = true;
  await phone.goto('/t/demo-chai-point-table-01');
  await expect(phone.getByText('Please ask staff to open your table.')).toBeVisible();
  await check(phone, '22-customer-table-closed', p);
  await ctx.close();
});
