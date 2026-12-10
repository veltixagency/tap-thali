/**
 * Step 4: a full dinner (open table → 3 rounds → not served → discount → bill →
 * UPI → payment done → table reset → undo), history + CSV, analytics, and every
 * money action done OFFLINE (outbox → sync once).
 */
import { expect, test, type Browser, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { mockSupabase, seedDb, type MockDb } from './mock-supabase';

const TABLE2 = '/t/demo-spice-garden-table-02';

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

async function setOffline(db: MockDb, p: Page, off: boolean) {
  if (off) db.offlinePages.add(p);
  else db.offlinePages.delete(p);
  await p.context().setOffline(off);
}

/** Customer adds dishes (simple ones) and places the order; owner accepts it. */
async function round(p: Page, owner: Page, dishes: string[]) {
  if (await p.getByRole('button', { name: 'Add more' }).last().isVisible()) {
    await p.getByRole('button', { name: 'Add more' }).last().click();
  }
  for (const d of dishes) {
    const stepUp = p.getByRole('button', { name: `Increase ${d} quantity` });
    if (await stepUp.isVisible()) await stepUp.click();
    else await p.getByRole('button', { name: `Add ${d}` }).click();
  }
  await p.getByRole('button', { name: /items? · ₹/ }).click();
  await p
    .getByRole('dialog', { name: 'Your order' })
    .getByRole('button', { name: /Place order/ })
    .click();
  await expect(p.getByTestId('order-status')).toHaveText('Waiting for the restaurant to confirm');
  const popup = owner.getByRole('dialog', { name: /New order · Table 2/ });
  await expect(popup).toBeVisible({ timeout: 4000 });
  await popup.getByRole('button', { name: 'Accept' }).click();
  await expect(p.getByTestId('order-status')).toHaveText('Order accepted, coming soon', {
    timeout: 4000,
  });
}

async function dinnerReady(page: Page, browser: Browser) {
  const db = seedDb();
  db.restaurants[0].strict_mode = true;
  db.staff.forEach((s) => (s.must_change_password = false));
  await mockSupabase(page, db);
  await loginOwner(page);
  // strict mode: staff opens the table first
  await page.getByTestId('table-2').getByRole('button', { name: 'Open table' }).click();
  await expect(page.getByTestId('table-2')).toHaveAttribute('data-state', 'free');
  const { ctx, p } = await newPhone(browser, db);
  await p.goto(TABLE2);
  await round(p, page, ['Paneer Tikka']);
  await round(p, page, ['Butter Naan', 'Butter Naan']);
  await round(p, page, ['Dal Makhani']);
  return { db, ctx, p };
}

test('full dinner: 3 rounds, not served, discount, bill, UPI, payment done, reset, undo', async ({
  page,
  browser,
}) => {
  const { db, ctx, p } = await dinnerReady(page, browser);

  // owner: table detail → naan not served, ₹60 discount
  await page.getByTestId('table-2').click();
  const bill = page.getByRole('dialog', { name: /Table 2 · Bill #1/ });
  await expect(bill.getByText('₹540').first()).toBeVisible(); // 240 + 80 + 220
  await bill
    .locator('li', { hasText: '2 × Butter Naan' })
    .getByRole('button', { name: 'Not served' })
    .click();
  await expect(bill.getByText('₹460').first()).toBeVisible();
  await bill.getByRole('button', { name: 'Discount' }).click();
  await bill.getByLabel('Value').fill('60');
  await bill.getByRole('button', { name: 'Late order' }).click();
  await bill.getByRole('button', { name: 'Save' }).click();
  await expect(bill.getByText('₹420').first()).toBeVisible(); // (460 − 60) + 5% tax = 420

  // customer: sees the same bill, asks for it, gets the exact UPI amount
  await expect(p.getByText('₹420').first()).toBeVisible({ timeout: 4000 });
  await p.getByRole('button', { name: 'Request bill' }).click();
  const upi = p.getByRole('link', { name: /Pay via UPI · ₹420/ });
  await expect(upi).toBeVisible();
  const href = (await upi.getAttribute('href'))!;
  expect(href).toContain('am=420.00');
  expect(decodeURIComponent(href)).toContain('Table 2 - Bill #1');
  await expect(p.getByText('or scan the shop QR at the counter')).toBeVisible();

  // owner: payment done (cash)
  await expect(bill.getByText('Bill asked')).toBeVisible({ timeout: 4000 });
  await bill.getByRole('button', { name: /Payment done · ₹420/ }).click();
  await bill.getByRole('button', { name: 'Cash' }).click();
  await bill.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(bill.getByText('✓ Paid')).toBeVisible();
  await expect(p.getByTestId('order-status')).toHaveText('Paid, thank you!', { timeout: 4000 });
  expect(db.payments).toHaveLength(1);

  // receipt: small text link under "Paid", downloads a PNG of the exact bill
  const [receipt] = await Promise.all([
    p.waitForEvent('download'),
    p.getByRole('button', { name: 'Download receipt' }).click(),
  ]);
  expect(receipt.suggestedFilename()).toBe('receipt-spice-garden-1.png');
  const png = Buffer.concat(await (await receipt.createReadStream()).toArray());
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.length).toBeGreaterThan(20_000);
  await receipt.saveAs('e2e/screenshots/receipt-sample.png');

  // table is reset: closed again (strict) and a new customer sees an empty table
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('table-2')).toHaveAttribute('data-state', 'closed');
  const other = await newPhone(browser, db);
  await other.p.goto(TABLE2);
  await expect(other.p.getByText('Please ask staff to open your table.')).toBeVisible();
  await expect(other.p.getByTestId('order-status')).toHaveCount(0);
  await other.ctx.close();

  // undo within 5 minutes (from History)
  await page.goto('/owner/history');
  await page.getByRole('button', { name: /#1 ·/ }).click();
  const hist = page.getByRole('dialog', { name: /Table 2 · Bill #1/ });
  await hist.getByRole('button', { name: /Undo payment/ }).click();
  await expect(hist.getByText('Bill asked')).toBeVisible({ timeout: 4000 });
  expect(db.table_sessions[0].status).toBe('bill_requested');
  await ctx.close();
});

test('split payment must add up to the total', async ({ page, browser }) => {
  const { db, ctx } = await dinnerReady(page, browser);
  await page.getByTestId('table-2').click();
  const bill = page.getByRole('dialog', { name: /Table 2 · Bill #1/ });
  await bill.getByRole('button', { name: /Payment done · ₹567/ }).click(); // 540 + 27 tax
  await bill.getByRole('button', { name: 'Split' }).click();
  await bill.getByLabel('UPI').fill('500');
  await bill.getByLabel('CASH').fill('60');
  await expect(bill.getByRole('button', { name: 'Confirm payment' })).toBeDisabled();
  await bill.getByLabel('CASH').fill('67');
  await bill.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(bill.getByText('✓ Paid')).toBeVisible();
  expect(db.payments.map((x) => [x.method, x.amount])).toEqual([
    ['upi', 500],
    ['cash', 67],
  ]);
  await ctx.close();
});

test('offline: not served + discount + payment wait for sync, customer sees Paid only after sync', async ({
  page,
  browser,
}) => {
  const { db, ctx, p } = await dinnerReady(page, browser);
  await page.getByTestId('table-2').click();
  const bill = page.getByRole('dialog', { name: /Table 2 · Bill #1/ });
  await expect(bill.getByText('₹540').first()).toBeVisible();

  await setOffline(db, page, true);
  await bill
    .locator('li', { hasText: '2 × Butter Naan' })
    .getByRole('button', { name: 'Not served' })
    .click();
  await bill.getByRole('button', { name: 'Discount' }).click();
  await bill.getByLabel('Value').fill('10');
  await bill.getByRole('button', { name: '% off' }).click();
  await bill.getByRole('button', { name: 'Regular customer' }).click();
  await bill.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByTestId('sync-waiting')).toHaveText('2');
  expect(db.discounts).toHaveLength(0); // nothing reached the server
  await page.keyboard.press('Escape');

  // pay while still offline (the screen still shows the old ₹567 total)
  await page.getByTestId('table-2').click();
  await expect(bill).toBeVisible();
  await bill.getByRole('button', { name: /Payment done/ }).click();
  await bill.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(bill.getByText('Paid — waiting to sync')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('table-2')).toContainText('Paid — waiting to sync');
  await expect(p.getByTestId('order-status')).not.toHaveText('Paid, thank you!');
  expect(db.table_sessions[0].status).toBe('open');

  // back online: not served + discount apply first, then the payment — whose amount was
  // the old total, so the server refuses it and the owner sees it (never a wrong payment)
  await setOffline(db, page, false);
  await expect(page.getByText('Could not sync')).toBeVisible({ timeout: 8000 });
  await expect(page.getByText('Payment must equal the bill total.')).toBeVisible();
  expect(db.discounts).toHaveLength(1);
  expect(db.payments).toHaveLength(0);
  await page.getByRole('button', { name: 'Dismiss' }).click();

  // pay again offline with the fresh total → syncs once
  await page.getByTestId('table-2').click();
  await expect(bill.getByText('₹435').first()).toBeVisible(); // 460 − 10% = 414 + 20.7 tax = 434.7 → 435
  await setOffline(db, page, true);
  await bill.getByRole('button', { name: /Payment done · ₹435/ }).click();
  await bill.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(bill.getByText('Paid — waiting to sync')).toBeVisible();
  await setOffline(db, page, false);
  await expect(p.getByTestId('order-status')).toHaveText('Paid, thank you!', { timeout: 8000 });
  expect(db.payments).toHaveLength(1);
  const paidCalls = db.rpcLog.filter((r) => r.fn === 'owner_mark_paid');
  expect(new Set(paidCalls.map((r) => r.args.p_client_action_id)).size).toBe(2); // 1 refused + 1 good

  // undo offline → syncs
  await expect(bill.getByText('✓ Paid')).toBeVisible({ timeout: 4000 });
  await setOffline(db, page, true);
  await bill.getByRole('button', { name: /Undo payment/ }).click();
  await expect(page.getByTestId('sync-waiting')).toHaveText('1');
  await setOffline(db, page, false);
  await expect(page.getByTestId('sync-waiting')).toHaveCount(0, { timeout: 8000 });
  expect(db.table_sessions[0].status).toBe('bill_requested');
  await ctx.close();
});

test('offline: close as unpaid syncs once', async ({ page, browser }) => {
  const { db, ctx, p } = await dinnerReady(page, browser);
  await page.getByTestId('table-2').click();
  const bill = page.getByRole('dialog', { name: /Table 2 · Bill #1/ });
  await expect(bill.getByText('₹540').first()).toBeVisible();
  await setOffline(db, page, true);
  await bill.getByRole('button', { name: 'Close as unpaid' }).click();
  await bill.getByLabel('Note (required), e.g. customer left').fill('Customer left');
  await bill.getByRole('button', { name: 'Close as unpaid' }).click();
  await expect(page.getByTestId('sync-waiting')).toHaveText('1');
  expect(db.table_sessions[0].status).toBe('open');
  await setOffline(db, page, false);
  await expect(p.getByTestId('order-status')).toHaveText('This bill was closed by the restaurant', {
    timeout: 8000,
  });
  expect(db.table_sessions[0].status).toBe('unpaid_closed');
  await ctx.close();
});

test('history: filter, open a bill, CSV export is formula-safe; analytics shows the sale', async ({
  page,
  browser,
}) => {
  const { db, ctx } = await dinnerReady(page, browser);
  await page.getByTestId('table-2').click();
  const bill = page.getByRole('dialog', { name: /Table 2 · Bill #1/ });
  await bill.getByRole('button', { name: /Payment done/ }).click();
  await bill.getByRole('button', { name: 'Confirm payment' }).click();
  await expect(bill.getByText('✓ Paid')).toBeVisible();
  db.table_sessions[0].close_note = '=HYPERLINK("http://evil")';

  await page.goto('/owner/history');
  await expect(page.getByTestId('history-summary')).toHaveText('1 bills · Total ₹567');
  await page.getByLabel('Table').selectOption('3');
  await expect(page.getByText('No bills in these dates.')).toBeVisible();
  await page.getByLabel('Table').selectOption('');
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Export CSV' }).click(),
  ]);
  const csv = (await (await dl.createReadStream()).toArray()).join('');
  expect(csv).toContain('Bill no,Table,Status');
  expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);

  await page.goto('/owner/analytics');
  await expect(page.getByTestId('kpis')).toContainText('₹567');
  await expect(page.getByRole('region', { name: 'Top 10 dishes (by quantity)' })).toContainText(
    'Butter Naan',
  );
  await ctx.close();
});
