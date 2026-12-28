/**
 * Own bill per guest, live sold out, "Order again" after paying, and the new live board:
 * two friends on two phones at one table, and the owner on a computer or a phone.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { mockSupabase, seedDb, type MockDb } from './mock-supabase';

const T4 = '/t/demo-spice-garden-table-04';
const SHOTS = 'e2e/screenshots/live';

async function start(page: Page) {
  const db = seedDb();
  db.staff.forEach((s) => (s.must_change_password = false));
  await mockSupabase(page, db);
  await loginOwner(page);
  return db;
}
async function guest(browser: Browser, db: MockDb) {
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    baseURL: 'http://localhost:4173',
  });
  const p = await ctx.newPage();
  await mockSupabase(p, db);
  await p.goto(T4);
  return p;
}
async function order(p: Page, dish: string, name: string) {
  await p.getByRole('button', { name: `Add ${dish}` }).click();
  await p.getByRole('button', { name: /items? · ₹/ }).click();
  const sheet = p.getByRole('dialog', { name: 'Your order' });
  await sheet.getByLabel('Your name (required)').fill(name);
  await sheet.getByRole('button', { name: /Place order/ }).click();
  await expect(p.getByTestId('order-status')).toHaveText('Waiting for the restaurant to confirm');
}
/** Phones show one lane at a time. */
async function lane(page: Page, name: 'New' | 'Cooking' | 'Counter' | 'Tables') {
  await expect(page.getByRole('heading', { name: 'Live tables' })).toBeAttached();
  const tab = page.getByRole('tab', { name: new RegExp(name) });
  if (await tab.isVisible()) await tab.click();
}
async function openTable4(page: Page) {
  await lane(page, 'Tables');
  await page.getByRole('button', { name: /^Table 4:/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Table 4' });
  await expect(sheet).toBeVisible();
  return sheet;
}
async function noSerious(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(
    r.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(' | ')}`),
  ).toEqual([]);
}

test('a name is required before an order goes out', async ({ page, browser }) => {
  const db = await start(page);
  const p = await guest(browser, db);
  await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
  await p.getByRole('button', { name: /1 item/ }).click();
  const sheet = p.getByRole('dialog', { name: 'Your order' });
  await sheet.getByRole('button', { name: /Place order/ }).click();
  await expect(sheet.getByText('Please write your name.')).toBeVisible();
  expect(db.orders).toHaveLength(0);
});

test('two friends, two bills: accept, pay one, order again, pay together', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000);
  const db = await start(page);
  const riya = await guest(browser, db);
  const sneha = await guest(browser, db);
  await order(riya, 'Paneer Tikka', 'Riya');
  await order(sneha, 'Butter Naan', 'Sneha');

  // both requests reach the owner, each with its guest's name
  await lane(page, 'New');
  await page.getByRole('button', { name: 'Accept: Table 4, Riya' }).click();
  await page.getByRole('button', { name: 'Accept: Table 4, Sneha' }).click();
  await expect(riya.getByTestId('my-token')).toContainText('G-1');
  await expect(riya.getByTestId('my-token')).toContainText('Riya, Table 4');
  await expect(sneha.getByTestId('my-token')).toContainText('G-2');
  await expect(riya.getByTestId('bill-owner')).toHaveText(/Riya\s*Table 4\s*G-1/);
  await expect(riya.getByText('Butter Naan')).toHaveCount(0); // not the friend's food
  expect(db.table_sessions).toHaveLength(2);

  await lane(page, 'Cooking');
  await expect(page.getByTestId('cook-4')).toHaveCount(2);
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-cooking.png` });
  await noSerious(page);

  // Riya pays her own bill
  let sheet = await openTable4(page);
  await expect(sheet.getByTestId('bill-1')).toContainText('Riya');
  await expect(sheet.getByTestId('bill-2')).toContainText('Sneha');
  await page.screenshot({ path: `${SHOTS}/${info.project.name}-table.png` });
  await noSerious(page);
  await sheet
    .getByTestId('bill-1')
    .getByRole('button', { name: /Take payment/ })
    .click();
  await sheet.getByRole('button', { name: 'Cash' }).click();
  await sheet.getByRole('button', { name: /Confirm payment/ }).click();
  await expect(sheet.getByRole('region', { name: 'Paid, bill closed' })).toContainText('Riya');
  await expect(sheet.getByTestId('bill-2')).toBeVisible(); // Sneha goes on
  await page.keyboard.press('Escape');

  // right after paying: only "Call waiter"; after a refresh: "Order again" too
  await expect(riya.getByTestId('order-status')).toHaveText('Paid, thank you!');
  const barAt = riya.getByTestId('paid-bar');
  await expect(barAt.getByRole('button', { name: 'Call waiter' })).toBeVisible();
  await expect(barAt.getByRole('button', { name: 'Order again' })).toHaveCount(0);
  await riya.screenshot({ path: `${SHOTS}/guest-paid.png` });
  await riya.reload();
  await expect(riya.getByTestId('order-status')).toHaveText('Paid, thank you!');
  await expect(barAt.getByRole('button', { name: 'Call waiter' })).toBeVisible();
  await riya.screenshot({ path: `${SHOTS}/guest-paid-refresh.png` });
  await barAt.getByRole('button', { name: 'Order again' }).click();

  // a new order: new bill, new token
  await order(riya, 'Butter Naan', 'Riya');
  await lane(page, 'New');
  await page.getByRole('button', { name: 'Accept: Table 4, Riya' }).click();
  await expect(riya.getByTestId('my-token')).toContainText('G-3');
  expect(db.table_sessions).toHaveLength(3);
  expect(db.table_sessions.filter((s) => s.status === 'paid')).toHaveLength(1);

  // the friends pay the two running bills together: each stays its own receipt
  sheet = await openTable4(page);
  await sheet.getByRole('button', { name: /Pay 2 bills together/ }).click();
  await sheet.getByRole('button', { name: 'Cash' }).click();
  await sheet.getByRole('button', { name: /Confirm payment/ }).click();
  await expect.poll(() => db.table_sessions.filter((s) => s.status === 'paid').length).toBe(3);
  expect(db.payments).toHaveLength(3);
  await expect(sneha.getByTestId('order-status')).toHaveText('Paid, thank you!');
});

test('sold out on the owner side shows on an open guest page, without a refresh', async ({
  page,
  browser,
}) => {
  const db = await start(page);
  const p = await guest(browser, db);
  await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
  await p.getByRole('button', { name: 'Add Butter Naan' }).click();
  await expect(p.getByRole('button', { name: /2 items/ })).toBeVisible();
  await page.goto('/owner/menu');
  await page.getByRole('switch', { name: 'Available: Paneer Tikka' }).click();
  await expect(p.getByTestId('sold-out-note')).toContainText('Paneer Tikka just sold out', {
    timeout: 4000, // the live ping, not the 15 second check
  });
  await expect(p.getByText('Sold out', { exact: true })).toBeVisible();
  await expect(p.getByRole('button', { name: /1 item/ })).toBeVisible();
  await expect(p.getByRole('button', { name: 'Add Paneer Tikka' })).toHaveCount(0);
  await p.screenshot({ path: `${SHOTS}/guest-sold-out.png` });

  // the owner switches this one table off: the guest page follows
  await page.goto('/owner');
  await lane(page, 'Tables');
  await page.getByRole('switch', { name: 'Take orders on table 4' }).click();
  await expect(p.getByText(/Ordering is off at this table/)).toBeVisible({ timeout: 4000 });
  await expect(p.getByRole('button', { name: /1 item/ })).toHaveCount(0);
});

test('the menu bar at the bottom reaches every page; More on phones', async ({ page }, info) => {
  await start(page);
  const nav = page.getByRole('navigation', { name: 'Owner menu' });
  await nav.getByRole('link', { name: 'Menu' }).click();
  await expect(page).toHaveURL(/owner\/menu/);
  if (info.project.name === 'phone') {
    await nav.getByRole('button', { name: 'More' }).click();
    const more = page.getByRole('dialog', { name: 'More' });
    await expect(more.getByRole('switch', { name: 'Order sound' })).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/phone-more.png` });
    await noSerious(page);
    await more.getByRole('link', { name: 'Settings' }).click();
    await expect(more).toHaveCount(0);
  } else await nav.getByRole('link', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/owner\/settings/);
  await nav.getByRole('link', { name: 'Live' }).click();
  await expect(page.getByRole('heading', { name: 'Live tables' })).toBeVisible();
  // nothing is wider than the screen
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('money: discount, not served, offline payment, undo, pay at the counter', async ({
  page,
  browser,
}) => {
  test.setTimeout(90_000);
  const db = await start(page);
  const setOffline = async (off: boolean) => {
    if (off) db.offlinePages.add(page);
    else db.offlinePages.delete(page);
    await page.context().setOffline(off);
  };
  const p = await guest(browser, db);
  await p.getByRole('button', { name: 'Add Butter Naan' }).click();
  await order(p, 'Paneer Tikka', 'Dev');
  await lane(page, 'New');
  await page.getByRole('button', { name: 'Accept: Table 4, Dev' }).click();
  await expect(p.getByTestId('my-token')).toContainText('G-1');

  // one dish did not come, 10% off the rest: 240 - 24 = 216, + 5% tax = 226.8 -> 227
  const sheet = await openTable4(page);
  await sheet.getByRole('button', { name: 'Not served', exact: true }).click();
  await sheet
    .getByRole('listitem')
    .filter({ hasText: /^1 × Butter Naan/ })
    .getByRole('button')
    .click();
  await expect.poll(() => db.order_items.filter((i) => i.status !== 'active').length).toBe(1);
  await sheet.getByRole('button', { name: 'Discount' }).click();
  await sheet.getByRole('button', { name: '% off' }).click();
  await sheet.getByLabel('Value').fill('10');
  await sheet.getByRole('button', { name: 'Regular customer' }).click();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(sheet.getByRole('button', { name: /Take payment/ })).toContainText('₹227');

  // the internet drops: the payment waits, the guest is not told "Paid" too early
  await setOffline(true);
  await sheet.getByRole('button', { name: /Take payment/ }).click();
  await sheet.getByRole('button', { name: 'Split' }).click();
  await sheet.getByLabel('UPI').fill('200');
  await sheet.getByLabel('CASH').fill('20');
  await expect(sheet.getByRole('button', { name: /Confirm payment/ })).toBeDisabled();
  await sheet.getByLabel('CASH').fill('27');
  await sheet.getByRole('button', { name: /Confirm payment/ }).click();
  await expect(sheet.getByText(/waiting to sync/i).first()).toBeVisible();
  expect(db.payments).toHaveLength(0);
  await setOffline(false);
  await expect(p.getByTestId('order-status')).toHaveText('Paid, thank you!', { timeout: 10_000 });
  expect(db.payments.map((x) => [x.method, x.amount])).toEqual([
    ['upi', 200],
    ['cash', 27],
  ]);

  // paid by mistake: undo, then the guest pays at the counter
  await sheet.getByRole('region', { name: 'Paid, bill closed' }).getByRole('button').click();
  await page.getByRole('button', { name: /Undo payment/ }).click();
  await expect.poll(() => db.table_sessions[0].status).not.toBe('paid');
  await page.getByRole('button', { name: 'To counter' }).click();
  await expect.poll(() => db.table_sessions[0].status).toBe('at_counter');
  await page.goto('/owner');
  await lane(page, 'Counter');
  await expect(page.getByText('Moved to counter')).toBeVisible();
  await page.getByRole('button', { name: /Take payment/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Take payment/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cash' }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Confirm payment/ })
    .click();
  await expect.poll(() => db.table_sessions[0].status).toBe('paid');
});

test('reject with a reason, and a waiter call, reach the right phone', async ({
  page,
  browser,
}) => {
  const db = await start(page);
  const p = await guest(browser, db);
  const other = await guest(browser, db);
  await order(p, 'Paneer Tikka', 'Riya');
  await order(other, 'Butter Naan', 'Sneha');
  await lane(page, 'New');
  await page.getByRole('button', { name: 'Reject: Table 4, Riya' }).click();
  await page.getByRole('button', { name: 'Kitchen closed' }).click();
  const send = page.getByRole('button', { name: 'Reject order' });
  if (await send.isVisible()) await send.click();
  await expect(p.getByText(/Kitchen closed/)).toBeVisible();
  await expect(other.getByTestId('order-status')).toHaveText(
    'Waiting for the restaurant to confirm',
  );
  await other.getByRole('button', { name: 'Call waiter' }).first().click();
  await other.getByRole('button', { name: 'Send request' }).click();
  await expect(page.getByText('Table 4 is calling')).toBeVisible({ timeout: 4000 });
  await page.getByRole('button', { name: /^Send staff/ }).click();
  await expect(other.getByTestId('call-status')).toContainText('Staff is on the way!', {
    timeout: 8000,
  });
});
