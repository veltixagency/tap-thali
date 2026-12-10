/**
 * Call staff (guest → owner board → "Send staff" → "Done", live on both phones)
 * and the optional rating after a paid bill (guest → owner Analytics).
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { mockSupabase, seedDb, type MockDb } from './mock-supabase';

const TABLE1 = '/t/demo-spice-garden-table-01';

async function newPhone(browser: Browser, db: MockDb) {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 780 },
    isMobile: true,
    hasTouch: true,
    baseURL: 'http://localhost:4173',
  });
  const p = await ctx.newPage();
  await mockSupabase(p, db);
  return { ctx, p };
}

async function noSeriousA11y(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  const bad = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual(
    [],
  );
}

test('guest calls a waiter; staff sends someone and marks it done; both screens update', async ({
  page,
  browser,
}) => {
  const db = seedDb();
  db.staff.forEach((s) => (s.must_change_password = false));
  await mockSupabase(page, db);
  await loginOwner(page);
  await expect(page.getByRole('heading', { name: 'Live tables' })).toBeVisible();

  const { ctx, p } = await newPhone(browser, db);
  await p.goto(TABLE1);
  await expect(p.getByRole('heading', { name: 'Spice Garden' })).toBeVisible();

  // guest: open the sheet, pick Water, add a note, send
  await p.getByRole('button', { name: 'Call waiter' }).click();
  const sheet = p.getByRole('dialog', { name: 'Need something?' });
  await expect(sheet.getByRole('radio', { name: 'Call waiter' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await sheet.getByRole('radio', { name: 'Water' }).click();
  await sheet.getByLabel('Anything else? (optional)').fill('2 glasses, no ice');
  await noSeriousA11y(p);
  await p.screenshot({ path: 'e2e/screenshots/fit/c7-call-sheet.png' });
  await sheet.getByRole('button', { name: 'Send request' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(p.getByTestId('call-status')).toContainText('Request sent. Waiting for staff…');
  await expect(p.getByTestId('call-status')).toContainText('Water · 2 glasses, no ice');
  // a second call while one is open is not possible from the button
  await expect(p.getByRole('button', { name: 'Call waiter' })).toBeDisabled();

  // owner: the call arrives live, with a badge on the table
  const call = page.getByTestId('call-1');
  await expect(call).toBeVisible({ timeout: 4000 });
  await expect(call).toContainText('Table 1 · Water');
  await expect(call).toContainText('“2 glasses, no ice”');
  await expect(page.getByTestId('calling-1')).toBeVisible();
  await noSeriousA11y(page);
  await page.screenshot({ path: 'e2e/screenshots/fit/o2-calls.png' });

  // owner: send staff → guest sees "on the way"
  await page.getByRole('button', { name: 'Send staff: Table 1' }).click();
  await expect(page.getByRole('button', { name: 'Done: Table 1' })).toBeVisible();
  await expect(p.getByTestId('call-status')).toContainText('Staff is on the way!', {
    timeout: 8000,
  });
  await expect(p.getByRole('button', { name: 'Cancel request' })).toHaveCount(0);
  expect(db.service_requests[0].status).toBe('accepted');

  // owner: done → the card leaves the board, guest sees "Done"
  await page.getByRole('button', { name: 'Done: Table 1' }).click();
  await expect(page.getByTestId('call-1')).toHaveCount(0);
  await expect(p.getByTestId('call-status')).toContainText('Done. Enjoy your meal!', {
    timeout: 8000,
  });
  await expect(p.getByRole('button', { name: 'Call waiter' })).toBeEnabled();
  expect(db.service_requests[0].status).toBe('done');
  await ctx.close();
});

test('guest can cancel a call before staff is sent', async ({ page, browser }) => {
  const db = seedDb();
  db.staff.forEach((s) => (s.must_change_password = false));
  await mockSupabase(page, db);
  await loginOwner(page);
  const { ctx, p } = await newPhone(browser, db);
  await p.goto(TABLE1);
  await p.getByRole('button', { name: 'Call waiter' }).click();
  await p
    .getByRole('dialog', { name: 'Need something?' })
    .getByRole('button', { name: 'Send request' })
    .click();
  await expect(page.getByTestId('call-1')).toBeVisible({ timeout: 4000 });
  await p.getByRole('button', { name: 'Cancel request' }).click();
  await expect(p.getByTestId('call-status')).toHaveCount(0);
  await expect(page.getByTestId('call-1')).toHaveCount(0, { timeout: 4000 });
  expect(db.service_requests[0].status).toBe('cancelled');
  await ctx.close();
});

test('after paying, the guest can rate (optional); the owner sees it in Analytics', async ({
  page,
  browser,
}) => {
  const db = seedDb();
  db.staff.forEach((s) => (s.must_change_password = false));
  await mockSupabase(page, db);
  await loginOwner(page);

  const { ctx, p } = await newPhone(browser, db);
  await p.goto(TABLE1);
  await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
  await p.getByRole('button', { name: /1 item/ }).click();
  await p
    .getByRole('dialog', { name: 'Your order' })
    .getByRole('button', { name: /Place order/ })
    .click();
  const popup = page.getByRole('dialog', { name: /New order · Table 1/ });
  await expect(popup).toBeVisible({ timeout: 4000 });
  await popup.getByRole('button', { name: 'Accept' }).click();
  await expect(p.getByTestId('order-status')).toHaveText('Order accepted, coming soon', {
    timeout: 4000,
  });
  // no rating before the bill is paid
  await expect(p.getByRole('region', { name: 'How was your visit?' })).toHaveCount(0);

  await page.getByTestId('table-1').click();
  const bill = page.getByRole('dialog', { name: /Table 1 · Bill #1/ });
  await bill.getByRole('button', { name: /Payment done/ }).click();
  await bill.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(bill.getByText('✓ Paid')).toBeVisible();
  await expect(p.getByTestId('order-status')).toHaveText('Paid, thank you!', { timeout: 4000 });

  // guest: 4 stars + a comment
  const rate = p.getByRole('region', { name: 'How was your visit?' });
  await expect(rate).toBeVisible();
  await rate.getByRole('radio', { name: '4 stars' }).click();
  await expect(rate.getByRole('radio', { name: '4 stars' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await rate.getByLabel('Tell us more (optional)').fill('Lovely paneer, quick service');
  await noSeriousA11y(p);
  await p.screenshot({ path: 'e2e/screenshots/fit/c8-rate.png', fullPage: true });
  await rate.getByRole('button', { name: 'Submit rating' }).click();
  await expect(p.getByText('Thanks for your rating!')).toBeVisible();
  expect(db.ratings).toHaveLength(1);
  expect(db.ratings[0].stars).toBe(4);

  // change it once: still one rating
  await p.getByRole('button', { name: 'Change' }).click();
  await rate.getByRole('radio', { name: '5 stars' }).click();
  await rate.getByRole('button', { name: 'Submit rating' }).click();
  await expect(p.getByText('Thanks for your rating!')).toBeVisible();
  expect(db.ratings).toHaveLength(1);
  expect(db.ratings[0].stars).toBe(5);

  // owner: Analytics shows the rating
  await page.keyboard.press('Escape');
  await page.goto('/owner/analytics');
  const card = page.getByRole('region', { name: 'Guest ratings' });
  await expect(card).toBeVisible();
  await expect(card.getByTestId('rating-average')).toHaveText('5.0', { timeout: 4000 });
  await expect(card).toContainText('Lovely paneer, quick service');
  await noSeriousA11y(page);
  await ctx.close();
});
