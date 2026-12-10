import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN, login, loginOwner, OWNER, setup } from './helpers';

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
