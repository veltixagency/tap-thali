/**
 * Step 3: customer phone + owner screen at the same time (two browser contexts
 * sharing one fake backend). Covers the full order flow, live updates, attacks
 * that the UI must handle, and the offline behaviour.
 */
import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { loginOwner } from './helpers';
import { mockSupabase, seedDb, type MockDb } from './mock-supabase';

const TABLE1 = '/t/demo-spice-garden-table-01';

async function phone(browser: Browser, db: MockDb): Promise<{ ctx: BrowserContext; p: Page }> {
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

async function ownerReady(page: Page, db: MockDb) {
  db.staff.forEach((s) => (s.must_change_password = false));
  await mockSupabase(page, db);
  await loginOwner(page);
}

/** Network down for the page: browser goes offline AND the fake server drops its requests. */
async function setOffline(db: MockDb, p: Page, off: boolean) {
  if (off) db.offlinePages.add(p);
  else db.offlinePages.delete(p);
  await p.context().setOffline(off);
}

async function orderDosaAndNaan(p: Page, opts: { name?: string; note?: string } = {}) {
  await p.getByRole('button', { name: 'Add Masala Dosa' }).click();
  const sheet = p.getByRole('dialog', { name: 'Masala Dosa' });
  await sheet.getByRole('button', { name: /^Add · ₹150/ }).click();
  await expect(sheet.getByText('Please make a choice in every required group.')).toBeVisible();
  await sheet.getByRole('radio', { name: 'Hot' }).check();
  await sheet.getByRole('checkbox', { name: /Extra butter/ }).check();
  await expect(sheet.getByRole('button', { name: /^Add · ₹170/ })).toBeVisible();
  await sheet.getByRole('button', { name: /^Add · ₹170/ }).click();
  await p.getByRole('button', { name: 'Add Butter Naan' }).click();
  await p.getByRole('button', { name: 'Increase Butter Naan quantity' }).click();
  await expect(p.getByRole('button', { name: /3 items · ₹250/ })).toBeVisible();
  await p.getByRole('button', { name: /3 items · ₹250/ }).click();
  const cart = p.getByRole('dialog', { name: 'Your order' });
  if (opts.name) await cart.getByLabel('Your name (optional)').fill(opts.name);
  if (opts.note) await cart.getByLabel('Note for the kitchen (optional)').fill(opts.note);
  return cart;
}

test.describe('customer ordering + owner live board', () => {
  test('full flow: menu → add-on → order → owner popup → accept → add more → bill', async ({
    page,
    browser,
  }) => {
    const db = seedDb();
    await ownerReady(page, db);
    await page.getByRole('button', { name: 'Start shift' }).click();
    await expect(page.getByText('Shift on')).toBeVisible();

    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await expect(p.getByRole('heading', { name: 'Spice Garden' })).toBeVisible();
    await expect(p.getByText('Table 1')).toBeVisible();

    const xss = '<img src=x onerror=alert(1)><script>alert(1)</script>';
    const cart = await orderDosaAndNaan(p, { name: 'Asha', note: xss });
    await cart.getByRole('button', { name: /Place order · ₹250/ }).click();
    await expect(p.getByTestId('order-status')).toHaveText('Waiting for the restaurant to confirm');

    // owner: popup arrives live (realtime ping, not the 20 s timer)
    const popup = page.getByRole('dialog', { name: 'New order · Table 1' });
    await expect(popup).toBeVisible({ timeout: 4000 });
    await expect(popup.getByText('1 × Masala Dosa')).toBeVisible();
    await expect(popup.getByText('+ Hot, Extra butter')).toBeVisible();
    await expect(popup.getByText('2 × Butter Naan')).toBeVisible();
    // XSS payload is shown as plain text, never run
    await expect(popup.getByTestId('order-note')).toContainText(xss);
    expect(await page.locator('img[src="x"]').count()).toBe(0);
    await popup.getByRole('button', { name: 'Accept' }).click();
    await expect(popup).toBeHidden();

    // customer sees it instantly
    await expect(p.getByTestId('order-status')).toHaveText('Order accepted, coming soon', {
      timeout: 4000,
    });

    // round 2
    await p.getByRole('button', { name: 'Add more' }).last().click();
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item · ₹240/ }).click();
    await p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();
    await expect(p.getByTestId('order-status')).toHaveText('Waiting for the restaurant to confirm');
    const popup2 = page.getByRole('dialog', { name: 'New order · Table 1' });
    await expect(popup2.getByText('Round 2')).toBeVisible({ timeout: 4000 });
    await popup2.getByRole('button', { name: 'Accept' }).click();
    await expect(p.getByTestId('order-status')).toHaveText('Order accepted, coming soon', {
      timeout: 4000,
    });

    // running bill: 170 + 80 + 240 = 490, tax 5% = 24.5, total rounded = 515 (computed by the server)
    await expect(p.getByText('₹490')).toBeVisible();
    await expect(p.getByText('₹24.5')).toBeVisible();
    await expect(p.getByText('₹515')).toBeVisible();
    await expect(page.getByTestId('table-1')).toHaveAttribute('data-state', 'active');

    // the phone never sent a price
    const placed = db.rpcLog.filter((r) => r.fn === 'customer_place_order');
    expect(JSON.stringify(placed.map((r) => r.args.p_items))).not.toMatch(/price|total/);
    await ctx.close();
  });

  test('reject with reason reaches the customer; block phone stops new orders', async ({
    page,
    browser,
  }) => {
    const db = seedDb();
    await ownerReady(page, db);
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    await p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();

    const popup = page.getByRole('dialog', { name: 'New order · Table 1' });
    await popup.getByRole('button', { name: 'Reject' }).click();
    await popup.getByRole('button', { name: 'Item finished' }).click();
    await popup.getByRole('button', { name: 'Reject order' }).click();
    await expect(p.getByTestId('order-status')).toHaveText('Order not accepted', { timeout: 4000 });
    await expect(p.getByText('Item finished').first()).toBeVisible();

    // second order → owner blocks this phone
    await p.getByRole('button', { name: 'Add more' }).last().click();
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    await p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();
    await popup.getByRole('button', { name: 'Block phone' }).click();
    await page
      .getByRole('dialog', { name: 'Block this phone?' })
      .getByRole('button', { name: 'Block phone' })
      .click();
    await expect(p.getByTestId('order-status')).toHaveText('Order not accepted', { timeout: 4000 });

    await p.getByRole('button', { name: 'Add more' }).last().click();
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    const cart = p.getByRole('dialog', { name: 'Your order' });
    await cart.getByRole('button', { name: /Place order/ }).click();
    await expect(p.getByRole('dialog', { name: 'Your order' }).getByRole('alert')).toHaveText(
      'Ordering is not available from this phone.',
    );
    expect(db.orders.filter((o) => o.status === 'pending')).toHaveLength(0);
    await ctx.close();
  });

  test('double tap on Place order creates exactly one order', async ({ browser }) => {
    const db = seedDb();
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    const btn = p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ });
    await btn.dblclick();
    await expect(p.getByTestId('order-status')).toHaveText('Waiting for the restaurant to confirm');
    expect(db.orders).toHaveLength(1);
    await ctx.close();
  });

  test('old / random QR shows a friendly message', async ({ browser }) => {
    const db = seedDb();
    const { ctx, p } = await phone(browser, db);
    await p.goto('/t/this-token-does-not-exist-123');
    await expect(p.getByText('This QR is not valid')).toBeVisible();
    // regenerated QR: the old token stops working
    db.tables[0].qr_token = 'regen-new-token-0000000001';
    await p.goto(TABLE1);
    await expect(p.getByText('This QR is not valid')).toBeVisible();
    await ctx.close();
  });

  test('strict mode: closed table is read-only until staff opens it', async ({ page, browser }) => {
    const db = seedDb();
    db.restaurants[0].strict_mode = true;
    await ownerReady(page, db);
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await expect(p.getByText('Please ask staff to open your table.')).toBeVisible();
    await expect(p.getByRole('button', { name: 'Add Paneer Tikka' })).toHaveCount(0);

    await page.getByTestId('table-1').getByRole('button', { name: 'Open table' }).click();
    await expect(page.getByTestId('table-1')).toHaveAttribute('data-state', 'free');
    await p.reload();
    await expect(p.getByRole('button', { name: 'Add Paneer Tikka' })).toBeVisible();
    await ctx.close();
  });

  test('paused restaurant shows "Ordering is paused"', async ({ browser }) => {
    const db = seedDb();
    db.restaurants[0].is_active = false;
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await expect(p.getByText('Ordering is paused')).toBeVisible();
    await ctx.close();
  });
});

test.describe('offline and weak internet', () => {
  test('customer goes offline then online: status catches up without a refresh', async ({
    page,
    browser,
  }) => {
    const db = seedDb();
    await ownerReady(page, db);
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    await p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();
    await expect(p.getByTestId('order-status')).toHaveText('Waiting for the restaurant to confirm');

    await setOffline(db, p, true);
    await expect(p.getByText('No internet. Your cart is saved.')).toBeVisible();
    await expect(p.getByText('SpiceGarden-Guest')).toBeVisible(); // guest Wi-Fi shown
    await page
      .getByRole('dialog', { name: 'New order · Table 1' })
      .getByRole('button', { name: 'Accept' })
      .click();
    await page.waitForTimeout(500);
    await expect(p.getByTestId('order-status')).toHaveText('Waiting for the restaurant to confirm');

    await setOffline(db, p, false);
    await expect(p.getByTestId('order-status')).toHaveText('Order accepted, coming soon', {
      timeout: 4000,
    });
    await ctx.close();
  });

  test('customer taps Place order while offline → arrives exactly once after reconnect', async ({
    browser,
  }) => {
    const db = seedDb();
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await expect(p.getByRole('heading', { name: 'Spice Garden' })).toBeVisible();
    // make sure the anonymous login exists before the net drops (it happens on page open)
    await expect.poll(() => db.users.filter((u) => u.anonymous).length).toBe(1);

    await setOffline(db, p, true);
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    await p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();
    await expect(p.getByText('Order saved on your phone').first()).toBeVisible();
    expect(db.orders).toHaveLength(0);

    // even a page reload while offline keeps the queued order
    await setOffline(db, p, false);
    await setOffline(db, p, true);
    await p.reload().catch(() => undefined);
    await setOffline(db, p, false);
    await p.goto(TABLE1);
    await expect(p.getByTestId('order-status')).toHaveText(
      'Waiting for the restaurant to confirm',
      {
        timeout: 10_000,
      },
    );
    await p.waitForTimeout(1500);
    expect(db.orders).toHaveLength(1);
    const keys = new Set(
      db.rpcLog.filter((r) => r.fn === 'customer_place_order').map((r) => r.args.p_idempotency_key),
    );
    expect(keys.size).toBe(1); // every retry used the SAME key
    await ctx.close();
  });

  test('owner accepts while offline → "waiting to sync" → reconnect → accepted once', async ({
    page,
    browser,
  }) => {
    const db = seedDb();
    await ownerReady(page, db);
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    await p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();

    const popup = page.getByRole('dialog', { name: 'New order · Table 1' });
    await expect(popup).toBeVisible({ timeout: 4000 });
    await setOffline(db, page, true);
    await popup.getByRole('button', { name: 'Accept' }).click();
    await expect(page.getByTestId('sync-waiting')).toHaveText('1');
    await expect(page.getByText('Waiting to sync').first()).toBeVisible();
    expect(db.orders[0].status).toBe('pending'); // NOT shown as done, not done on server

    await setOffline(db, page, false);
    await expect(page.getByTestId('sync-waiting')).toHaveCount(0, { timeout: 6000 });
    expect(db.orders[0].status).toBe('accepted');
    const decides = db.rpcLog.filter((r) => r.fn === 'owner_decide_order');
    expect(new Set(decides.map((r) => r.args.p_client_action_id)).size).toBe(1);
    await expect(p.getByTestId('order-status')).toHaveText('Order accepted, coming soon', {
      timeout: 4000,
    });
    await ctx.close();
  });

  test('offline action refused by the server goes to "Could not sync" (never silently lost)', async ({
    page,
    browser,
  }) => {
    const db = seedDb();
    await ownerReady(page, db);
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    await p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();
    const popup = page.getByRole('dialog', { name: 'New order · Table 1' });
    await expect(popup).toBeVisible({ timeout: 4000 });

    await setOffline(db, page, true);
    await popup.getByRole('button', { name: 'Accept' }).click();
    await expect(page.getByTestId('sync-waiting')).toHaveText('1');
    // meanwhile the customer cancels the order
    await p.getByRole('button', { name: 'Cancel order' }).click();
    await expect(p.getByTestId('order-status')).toHaveText('Order cancelled', { timeout: 4000 });

    await setOffline(db, page, false);
    await expect(page.getByText('Could not sync')).toBeVisible({ timeout: 6000 });
    await expect(page.getByText('Already done.')).toBeVisible();
    expect(db.orders[0].status).toBe('cancelled');
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await expect(page.getByText('Could not sync')).toHaveCount(0);
    await ctx.close();
  });

  test('owner offline > 60 s: customer sees the banner and the order does not expire', async ({
    browser,
  }) => {
    const db = seedDb();
    db.restaurants[0].owner_seen_at = new Date(Date.now() - 5 * 60_000).toISOString();
    const { ctx, p } = await phone(browser, db);
    await p.goto(TABLE1);
    await p.getByRole('button', { name: 'Add Paneer Tikka' }).click();
    await p.getByRole('button', { name: /1 item/ }).click();
    await p
      .getByRole('dialog', { name: 'Your order' })
      .getByRole('button', { name: /Place order/ })
      .click();
    await expect(
      p.getByText('Restaurant system is offline right now.', { exact: false }),
    ).toBeVisible();

    db.orders[0].expires_at = new Date(Date.now() - 1000).toISOString(); // 10 minutes passed
    await p.reload();
    await expect(p.getByTestId('order-status')).toHaveText('Waiting for the restaurant to confirm');
    expect(db.orders[0].status).toBe('pending');
    await ctx.close();
  });

  test('owner app: menu editing is locked while offline, live board still opens', async ({
    page,
  }) => {
    const db = seedDb();
    await ownerReady(page, db);
    await expect(page.getByTestId('table-1')).toBeVisible();
    const nav = page.getByRole('navigation', { name: 'Owner menu' });
    await nav.getByRole('link', { name: 'Menu' }).click();
    await expect(page.getByRole('button', { name: 'Add category' })).toBeEnabled();
    await nav.getByRole('link', { name: 'Live' }).click();
    await setOffline(db, page, true);
    await nav.getByRole('link', { name: 'Menu' }).click();
    await expect(
      page.getByText('You are offline. Menu, tables and settings', { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add category' })).toBeDisabled();
    await page
      .getByRole('navigation', { name: 'Owner menu' })
      .getByRole('link', { name: 'Live' })
      .click();
    await expect(page.getByTestId('table-1')).toBeVisible();
    await expect(
      page.getByText('Offline: showing the last saved tables.', { exact: false }),
    ).toBeVisible();
    await setOffline(db, page, false);
  });
});
