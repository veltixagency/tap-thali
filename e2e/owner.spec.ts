import { expect, test } from '@playwright/test';
import { ADMIN, go, login, loginOwner, OWNER, OWNER2, setup, STAFF, TINY_PNG } from './helpers';

test.describe('sign in', () => {
  test('wrong password shows a friendly error', async ({ page }) => {
    await setup(page);
    await login(page, OWNER, 'wrongpass99');
    await expect(page.getByText('Email or password is wrong.')).toBeVisible();
    // eye button shows / hides the password
    const field = page.getByLabel('Password', { exact: true });
    await expect(field).toHaveAttribute('type', 'password');
    await page.getByRole('button', { name: 'Show password' }).click();
    await expect(field).toHaveAttribute('type', 'text');
    await page.getByRole('button', { name: 'Hide password' }).click();
    await expect(field).toHaveAttribute('type', 'password');
  });

  test('first login forces a new password', async ({ page }) => {
    const db = await setup(page);
    await login(page, OWNER);
    await expect(page.getByRole('heading', { name: 'Set your own password' })).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill('short');
    await page.getByLabel('Confirm new password').fill('short');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Use at least 10 characters.')).toBeVisible();
    await page.getByLabel('New password', { exact: true }).fill('NewSecret2026');
    await page.getByLabel('Confirm new password').fill('NewSecret2027');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('The two passwords do not match.')).toBeVisible();
    await page.getByLabel('Confirm new password').fill('NewSecret2026');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { name: 'Live tables' })).toBeVisible();
    expect(db.users.find((u) => u.email === OWNER)?.password).toBe('NewSecret2026');
    expect(
      db.staff.find((s) => s.role === 'owner' && s.restaurant_id.toString().endsWith('1'))
        ?.must_change_password,
    ).toBe(false);
  });

  test('signed-out visitor cannot open owner pages', async ({ page }) => {
    await setup(page);
    await page.goto('/owner/menu');
    await expect(page).toHaveURL(/\/login$/);
  });
});

test.describe('menu', () => {
  test('owner adds a category, an item with photo and add-ons, marks it out of stock, deletes and undoes', async ({
    page,
  }) => {
    const db = await setup(page, { ready: true });
    await loginOwner(page);
    await go(page, 'Menu');
    await expect(page.getByRole('heading', { name: 'Starters' })).toBeVisible();

    // category
    await page.getByRole('button', { name: '+ Add category' }).first().click();
    const dialog = page.getByRole('dialog', { name: 'Add category' });
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByText('Please enter a name.')).toBeVisible();
    await dialog.getByLabel('Category name').fill('Drinks');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('heading', { name: 'Drinks' })).toBeVisible();

    // item
    const drinks = page.locator('section', { has: page.getByRole('heading', { name: 'Drinks' }) });
    await drinks.getByRole('button', { name: 'Add item' }).click();
    const editor = page.getByRole('dialog', { name: 'Add item' });
    await editor.getByLabel('Item name').fill('Sweet Lassi');
    await editor.getByLabel('Price (₹)').fill('-5');
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(editor.getByText('Enter a price between 0 and 1,00,000.')).toBeVisible();
    await editor.getByLabel('Price (₹)').fill('60');
    await editor
      .locator('input[type=file]')
      .setInputFiles({ name: 'lassi.png', mimeType: 'image/png', buffer: TINY_PNG });
    await expect(editor.getByRole('button', { name: 'Change photo' })).toBeVisible();
    await expect(editor.getByLabel('Category')).toHaveValue(/.+/);
    expect(db.uploads[0]).toMatch(
      /^10000000-0000-4000-a000-000000000001\/sweet-lassi-[0-9a-f]{8}\.webp$/,
    );
    await editor.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByRole('dialog', { name: 'Edit item' })).toBeVisible();

    // add-on group + option
    const itemDialog = page.getByRole('dialog', { name: 'Edit item' });
    await itemDialog.getByLabel('Group name').fill('Size');
    await itemDialog.getByLabel('Minimum to pick').fill('1');
    await itemDialog.getByLabel('Maximum to pick').fill('1');
    await itemDialog.getByRole('button', { name: '+ Add group' }).click();
    const size = itemDialog.getByRole('region', { name: 'Size' });
    await expect(size.getByText('Required · 1')).toBeVisible();
    await size.getByLabel('Option name').fill('Large glass');
    await size.getByLabel('Extra price (₹)').fill('20');
    await size.getByRole('button', { name: '+ Add option' }).click();
    await expect(size.getByText('Large glass')).toBeVisible();
    await itemDialog.getByRole('button', { name: 'Close' }).first().click();

    await expect(drinks.getByText('Sweet Lassi')).toBeVisible();
    await expect(drinks.getByText('₹60')).toBeVisible();

    // out of stock
    await drinks.getByRole('switch', { name: 'Available: Sweet Lassi' }).click();
    await expect(drinks.getByRole('switch', { name: 'Available: Sweet Lassi' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    await expect(drinks.getByText('₹60 · Out of stock')).toBeVisible();

    // delete + undo
    await drinks.getByRole('button', { name: 'Edit: Sweet Lassi' }).click();
    await page
      .getByRole('dialog', { name: 'Edit item' })
      .getByRole('button', { name: 'Delete', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: /Delete: Sweet Lassi/ })
      .getByRole('button', { name: 'Delete' })
      .click();
    await expect(drinks.getByText('Sweet Lassi')).toHaveCount(0);
    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(drinks.getByText('Sweet Lassi')).toBeVisible();
  });

  test('round + button adds an item into the chosen category; chips filter the menu', async ({
    page,
  }) => {
    await setup(page, { ready: true });
    await loginOwner(page);
    await go(page, 'Menu');
    await page.getByRole('button', { name: 'Add item' }).first().click();
    const editor = page.getByRole('dialog', { name: 'Add item' });
    await editor.getByLabel('Item name').fill('Gulab Jamun');
    await editor.getByLabel('Category').selectOption({ label: 'Mains' });
    await editor.getByLabel('Price (₹)').fill('90');
    await editor.getByRole('button', { name: 'Save' }).click();
    await page
      .getByRole('dialog', { name: 'Edit item' })
      .getByRole('button', { name: 'Close' })
      .first()
      .click();
    const mains = page.locator('section', { has: page.getByRole('heading', { name: 'Mains' }) });
    await expect(mains.getByText('Gulab Jamun')).toBeVisible();
    await expect(mains.getByText('#Mains').first()).toBeVisible();

    const chips = page.getByRole('group', { name: 'Filter by category' });
    await chips.getByRole('button', { name: /^Starters/ }).click();
    await expect(chips.getByRole('button', { name: /^Starters/ })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByRole('heading', { name: 'Mains' })).toHaveCount(0);
    await expect(page.getByText('Paneer Tikka')).toBeVisible();
    await chips.getByRole('button', { name: /^All/ }).click();
    await expect(page.getByRole('heading', { name: 'Mains' })).toBeVisible();
  });

  test('owner of another restaurant sees only their own menu', async ({ page }) => {
    await setup(page);
    await login(page, OWNER2);
    await go(page, 'Menu');
    await expect(page.getByText('Masala Chai')).toBeVisible();
    await expect(page.getByText('Paneer Tikka')).toHaveCount(0);
  });

  test('staff sees the menu but cannot edit it', async ({ page }) => {
    await setup(page);
    await login(page, STAFF);
    await go(page, 'Menu');
    await expect(page.getByText('Paneer Tikka')).toBeVisible();
    await expect(page.getByRole('button', { name: /Add category/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Edit/ })).toHaveCount(0);
  });
});

test.describe('tables and QR', () => {
  test('owner sets 10 tables, regenerates a QR and prints 2 pages', async ({ page }) => {
    const db = await setup(page, { ready: true });
    await loginOwner(page);
    await go(page, 'Tables');
    await expect(page.getByText('Table 6', { exact: true })).toBeVisible();
    await page.getByLabel('Number of tables').fill('10');
    await page.getByRole('button', { name: 'Update tables' }).click();
    await expect(page.getByText('Table 10', { exact: true })).toBeVisible();

    const before = db.tables.find(
      (x) => x.number === 3 && String(x.restaurant_id).endsWith('1'),
    )?.qr_token;
    await page.getByRole('button', { name: 'New QR: Table 3' }).click();
    await page
      .getByRole('dialog', { name: 'Make a new QR for this table?' })
      .getByRole('button', { name: 'New QR' })
      .click();
    await expect(page.getByText('New QR ready. Print it.')).toBeVisible();
    const after = db.tables.find(
      (x) => x.number === 3 && String(x.restaurant_id).endsWith('1'),
    )?.qr_token;
    expect(after).not.toBe(before);

    await page.getByRole('link', { name: /Print QR sheet/ }).click();
    await expect(page.getByRole('region', { name: 'Page 1' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Page 2' })).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Page 2' }).getByText('Table 10', { exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('img', { name: 'QR Table 10' })).toBeVisible();
  });

  test('staff cannot regenerate QR codes', async ({ page }) => {
    await setup(page);
    await login(page, STAFF);
    await go(page, 'Tables');
    await expect(page.getByText('Table 1', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /New QR/ })).toHaveCount(0);
    await expect(page.getByLabel('Number of tables')).toHaveCount(0);
  });
});

test.describe('settings', () => {
  test('owner edits payment settings with validation and adds a waiter', async ({ page }) => {
    const db = await setup(page, { ready: true });
    await loginOwner(page);
    await go(page, 'Settings');
    await page.getByLabel('UPI ID').fill('not a upi id');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Enter a valid UPI ID like name@bank.')).toBeVisible();
    await page.getByLabel('UPI ID').fill('spicegarden@okaxis');
    await page.getByLabel('Tax % on bill').fill('5');
    await page.getByRole('switch', { name: 'Strict mode' }).click();
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Saved').first()).toBeVisible();
    const r1 = db.restaurants.find((r) => r.slug === 'spice-garden')!;
    expect(r1.upi_id).toBe('spicegarden@okaxis');
    expect(r1.strict_mode).toBe(true);

    await page.getByRole('button', { name: '+ Add staff' }).click();
    const add = page.getByRole('dialog', { name: 'Add staff' });
    await add.getByLabel('Name').fill('Raju');
    await add.getByLabel('Email').fill('raju@spicegarden.test');
    await add.getByRole('button', { name: 'Add staff' }).click();
    const created = page.getByRole('dialog', { name: 'Staff login created' });
    await expect(created.getByText('Temp4Pass7Abc')).toBeVisible();
    await created.getByRole('button', { name: 'Close' }).click();
    await page.getByRole('switch', { name: 'Can give discounts (Raju)' }).click();
    await expect(page.getByRole('switch', { name: 'Can give discounts (Raju)' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    expect(db.staff.find((s) => s.display_name === 'Raju')?.can_discount).toBe(true);
  });

  test('dark mode is remembered', async ({ page }) => {
    await setup(page, { ready: true });
    await loginOwner(page);
    await go(page, 'Settings');
    await page.getByRole('switch', { name: 'Dark mode' }).click();
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator('html')).toHaveClass(/dark/);
  });
});

test.describe('platform admin', () => {
  test('admin creates a restaurant and suspends another', async ({ page }) => {
    await setup(page);
    await login(page, ADMIN);
    await expect(page.getByRole('heading', { name: 'Restaurants' })).toBeVisible();
    await page.getByRole('button', { name: '+ Add restaurant' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add restaurant' });
    await dialog.getByLabel('Restaurant name').fill('Dosa House');
    await dialog.getByLabel('Short name for links').fill('spice-garden');
    await dialog.getByLabel('Owner email').fill('owner@dosa.test');
    await dialog.getByRole('button', { name: 'Add restaurant' }).click();
    await expect(dialog.getByText('This short name is already taken.')).toBeVisible();
    await dialog.getByLabel('Short name for links').fill('dosa-house');
    await dialog.getByRole('button', { name: 'Add restaurant' }).click();
    await expect(
      page.getByRole('dialog', { name: 'Restaurant created' }).getByText('Temp4Owner9Xyz'),
    ).toBeVisible();
    await page
      .getByRole('dialog', { name: 'Restaurant created' })
      .getByRole('button', { name: 'Close' })
      .click();
    await expect(page.getByText('Dosa House')).toBeVisible();

    await page.getByRole('button', { name: 'Suspend: Chai Point Corner' }).click();
    await expect(page.getByRole('button', { name: 'Activate: Chai Point Corner' })).toBeVisible();
  });

  test('an owner cannot open the admin page', async ({ page }) => {
    await setup(page);
    await login(page, OWNER2);
    await page.goto('/admin');
    await expect(page.getByText('Only the platform admin can open this page.')).toBeVisible();
  });
});
