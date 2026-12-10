/**
 * Phone-fit check: every main screen at 360×780 (a cheap Android). Saves a
 * VIEWPORT screenshot (what the person sees without scrolling) to
 * e2e/screenshots/fit/, checks nothing is wider than the screen, and runs axe.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { mockSupabase, seedDb } from './mock-supabase';

test.skip(({ viewport }) => (viewport?.width ?? 0) > 400, 'phone only');

async function fit(page: Page, name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `e2e/screenshots/fit/${name}.png` });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow, `${name} is wider than the phone`).toBeLessThanOrEqual(1);
  const res = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const bad = res.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
    [],
  );
}

test('every screen fits a 360 px phone', async ({ page, browser }) => {
  test.setTimeout(90_000); // 14 screens × axe scan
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
  const p = await ctx.newPage();
  await mockSupabase(p, db);

  await p.goto('/t/demo-spice-garden-table-01');
  await expect(p.getByRole('heading', { name: 'Spice Garden' })).toBeVisible();
  await fit(p, 'c1-menu');
  await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
  await p.getByRole('button', { name: 'Add Butter Naan' }).click();
  await p.getByRole('button', { name: /2 items/ }).click();
  await fit(p, 'c2-cart');
  await p
    .getByRole('dialog', { name: 'Your order' })
    .getByRole('button', { name: /Place order/ })
    .click();
  await expect(p.getByTestId('order-status')).toBeVisible();
  await fit(p, 'c3-waiting');

  const popup = page.getByRole('dialog', { name: 'New order · Table 1' });
  await expect(popup).toBeVisible({ timeout: 4000 });
  await fit(page, 'o1-popup');
  await popup.getByRole('button', { name: 'Accept' }).click();
  await expect(p.getByTestId('order-status')).toHaveText('Order accepted, coming soon', {
    timeout: 4000,
  });
  await fit(p, 'c4-accepted');
  await fit(page, 'o2-live');

  await p.getByRole('button', { name: 'Request bill' }).click();
  await expect(p.getByRole('link', { name: /Pay via UPI/ })).toBeVisible();
  await fit(p, 'c5-bill-requested');

  await page.getByTestId('table-1').click();
  const bill = page.getByRole('dialog', { name: /Table 1 · Bill #1/ });
  await expect(bill.getByText('Bill asked')).toBeVisible({ timeout: 4000 });
  await fit(page, 'o3-bill');
  await bill.getByRole('button', { name: /Payment done/ }).click();
  await fit(page, 'o4-pay');
  await bill.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(p.getByTestId('order-status')).toHaveText('Paid, thank you!', { timeout: 4000 });
  await fit(p, 'c6-paid');
  await page.keyboard.press('Escape');

  for (const [path, name, ready] of [
    ['/owner/history', 'o5-history', '1 bills'],
    ['/owner/analytics', 'o6-analytics', 'Sales'],
    ['/owner/menu', 'o7-menu', 'Starters'],
    ['/owner/tables', 'o8-tables', 'Table 1'],
    ['/owner/settings', 'o9-settings', 'Settings'],
  ] as const) {
    await page.goto(path);
    await expect(page.getByText(ready).first()).toBeVisible();
    await fit(page, name);
  }
  await ctx.close();
});
