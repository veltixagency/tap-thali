import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { go, loginOwner, setup } from './helpers';

/** Kitchen ticket print. The board is served from this file, so each step is easy to control. */
const RID = '10000000-0000-4000-a000-000000000001';
const at = () => new Date().toISOString();
const table = (id: string, number: number, token: number, round = 1) => ({
  id,
  session_id: 's',
  round_no: round,
  table_number: number,
  table_label: null,
  customer_name: 'Riya',
  note: '<b>less</b> spicy',
  decided_at: at(),
  token_no: token,
  items: [
    {
      id: 'i1',
      name: 'Paneer Tikka',
      qty: 2,
      modifiers: [{ name: 'Extra cheese' }],
      line_total: 1,
    },
    { id: 'i2', name: 'पनीर बटर मसाला', qty: 1, modifiers: [], line_total: 1 },
  ],
});

type Extra = { kitchen: unknown[]; kitchen_cancelled: unknown[]; parcels: unknown[] };

async function board(page: Page, opts: { kot?: boolean } = {}) {
  const db = await setup(page, { ready: true });
  if (opts.kot === false)
    db.restaurants.find((r) => r.id === RID)!.features = { kot: false } as never;
  const extra: Extra = { kitchen: [], kitchen_cancelled: [], parcels: [] };
  await page.route('**/rest/v1/rpc/owner_live_board', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: {
        server_time: at(),
        strict_mode: false,
        tables: [],
        pending: [],
        calls: [],
        kitchen: extra.kitchen,
        kitchen_cancelled: extra.kitchen_cancelled,
      },
    });
  });
  await page.route('**/rest/v1/rpc/owner_live_parcels', async (route) => {
    if (route.request().method() === 'OPTIONS') return route.fallback();
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: { has_qr: true, accepting: true, parcels: extra.parcels },
    });
  });
  // Count prints and keep what was on the paper.
  await page.addInitScript(() => {
    const w = window as unknown as { papers: string[] };
    w.papers = [];
    window.print = () => {
      w.papers.push(document.getElementById('kot-print')?.textContent ?? 'NOTHING');
      setTimeout(() => window.dispatchEvent(new Event('afterprint')), 20);
    };
  });
  return { db, extra };
}
const papers = (page: Page) =>
  page.evaluate(() => (window as unknown as { papers: string[] }).papers);
/** The switch sits in the top row; on phones behind "More". */
async function autoPrint(page: Page, look: (sw: Locator) => Promise<unknown>) {
  await expect(page.getByRole('heading', { name: 'Live tables' })).toBeAttached();
  const more = page
    .getByRole('navigation', { name: 'Owner menu' })
    .getByRole('button', { name: 'More' });
  const phone = await more.isVisible();
  if (phone) await more.click();
  await look(page.getByRole('switch', { name: 'Auto print' }));
  if (phone) await page.keyboard.press('Escape');
}
/** Phones show one lane at a time: go to the kitchen. */
async function kitchen(page: Page) {
  await expect(page.getByRole('heading', { name: 'Live tables' })).toBeAttached();
  const tab = page.getByRole('tab', { name: /Cooking/ });
  if (await tab.isVisible()) await tab.click();
}
/** The app reloads the board when the tab comes to the front. */
const refresh = (page: Page) =>
  page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));

test('Print sends a ticket, the second time it is marked REPRINT', async ({ page }) => {
  const { extra } = await board(page);
  extra.kitchen = [table('a', 4, 12)];
  await loginOwner(page);
  await kitchen(page);
  expect(await papers(page)).toHaveLength(0); // auto print is off by default
  await page.getByRole('button', { name: 'Print: T4' }).click();
  await expect(page.getByTestId('kot-status-T4')).toContainText('Sent to printer');
  await page.getByRole('button', { name: 'Reprint: T4' }).click();
  await expect.poll(async () => (await papers(page)).length).toBe(2);
  const [first, second] = await papers(page);
  for (const word of ['Table4', 'G-12', 'Paneer Tikka', '+ Extra cheese', '<b>less</b> spicy'])
    expect(first).toContain(word);
  expect(first).not.toContain('Reprint');
  expect(first).not.toContain('₹');
  expect(second).toContain('Reprint');
});

test('Auto print: new orders once, not the ones already cooking, also after a reload', async ({
  page,
}) => {
  const { extra } = await board(page);
  extra.kitchen = [table('a', 4, 12)];
  await loginOwner(page);
  await kitchen(page);
  await expect(page.getByRole('button', { name: 'Print: T4' })).toBeVisible();
  await autoPrint(page, (sw) => sw.click());
  await refresh(page);
  await page.waitForTimeout(400);
  expect(await papers(page)).toHaveLength(0);

  extra.kitchen = [table('a', 4, 12), table('b', 5, 13), table('c', 4, 14, 2)];
  await refresh(page);
  await expect.poll(async () => (await papers(page)).length).toBe(2);
  const text = (await papers(page)).join('\n');
  expect(text).toContain('G-13');
  expect(text).toContain('Add-on (Round 2)');

  // same orders again: nothing more, also after a reload
  await refresh(page);
  await page.waitForTimeout(400);
  expect(await papers(page)).toHaveLength(2);
  await page.reload();
  await autoPrint(page, (sw) => expect(sw).toHaveAttribute('aria-checked', 'true'));
  await page.waitForTimeout(600);
  expect(await papers(page)).toHaveLength(0);
});

test('Auto print works on other pages, and a cancelled order prints CANCELLED', async ({
  page,
}) => {
  const { extra } = await board(page);
  await loginOwner(page);
  await go(page, 'Settings');
  await page.getByRole('switch', { name: 'Print by itself on Accept' }).click();
  await go(page, 'Live');
  await expect(page.getByRole('heading', { name: 'Live tables' })).toBeVisible();
  await page.waitForTimeout(400);
  extra.kitchen = [table('b', 5, 13)];
  await go(page, 'Tables'); // not the Live page
  await expect.poll(async () => (await papers(page)).length).toBe(1);
  extra.kitchen = [];
  extra.kitchen_cancelled = [
    { ...table('b', 5, 13), at: at(), items: [{ name: 'Paneer Tikka', qty: 2 }] },
  ];
  await go(page, 'Live');
  await expect.poll(async () => (await papers(page)).length).toBe(2);
  expect((await papers(page))[1]).toContain('CANCELLED');
  expect((await papers(page))[1]).toContain('Do not make');
});

test('admin switched it off: no button, no switch, no setting', async ({ page }) => {
  const { extra } = await board(page, { kot: false });
  extra.kitchen = [table('a', 4, 12)];
  await loginOwner(page);
  await kitchen(page);
  await expect(page.getByRole('button', { name: /Served/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Print/ })).toHaveCount(0);
  await autoPrint(page, (sw) => expect(sw).toHaveCount(0));
  await go(page, 'Settings');
  await expect(page.getByRole('heading', { name: 'Order alert sound' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Kitchen printing' })).toHaveCount(0);
});

test('the paper: one page, as wide as the roll, only the ticket on it', async ({ page }, info) => {
  await board(page);
  await loginOwner(page);
  await go(page, 'Settings');
  const card = page.locator('#kot');
  for (const mm of [80, 58]) {
    await card.getByRole('button', { name: `${mm} mm` }).click();
    // Do not finish the print, so the page can be saved exactly as the printer gets it.
    await page.evaluate(() => void (window.print = () => undefined));
    await card.getByRole('button', { name: 'Print test ticket' }).click();
    const pdf = await page.pdf({
      preferCSSPageSize: true,
      printBackground: true,
      path: info.outputPath(`ticket-${mm}.pdf`),
    });
    const text = pdf.toString('latin1');
    expect(text.match(/\/Type\s*\/Page\b(?!s)/g)).toHaveLength(1);
    const box = /\/MediaBox\s*\[\s*0 0 ([\d.]+) ([\d.]+)/.exec(text)!;
    expect(Math.round((Number(box[1]) / 72) * 25.4)).toBe(mm);
    await page.waitForTimeout(4700); // the app goes on by itself when the browser never answers
  }
  const axe = await new AxeBuilder({ page }).include('#kot').analyze();
  expect(axe.violations.map((v) => v.id)).toEqual([]);
  // the settings card fits a small phone
  await page.setViewportSize({ width: 360, height: 780 });
  const box = (await card.boundingBox())!;
  expect(box.x + box.width).toBeLessThanOrEqual(360);
});
