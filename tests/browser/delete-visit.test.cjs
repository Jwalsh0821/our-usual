const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium, webkit, devices } = require('playwright');

test('either person can keep or delete a saved morning from its edit screen', async t => {
  const browser = process.env.TEST_WEBKIT ? await webkit.launch() : await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  await context.route('**/*.supabase.co/**', route => route.abort());
  const base = process.env.OUR_USUAL_DEMO_URL || 'http://localhost:4173/our_usual/';
  const phone = await context.newPage();
  const partner = await context.newPage();
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  const memory = page => page.locator('[data-action="visit"][data-id="linden-morning"]');
  await Promise.all([phone, partner].map(page => page.goto(base + '?demo=1#mornings')));
  await button(partner, 'Settings').click();
  await button(partner, 'Alex').click();
  await button(partner, 'Close').click();
  await memory(partner).click();
  await memory(phone).click();

  const confirm = async (date = 'November 14, 2026') => {
    await button(phone, 'Edit morning').click();
    await button(phone, 'Delete morning').click();
    const dialog = phone.getByRole('dialog');
    await dialog.getByRole('heading', { name: 'Delete this morning?' }).waitFor();
    assert.match(await dialog.innerText(), /Little Linden/);
    assert.ok((await dialog.innerText()).includes(date));
  };
  await confirm();
  await button(phone, 'Back to morning').click();
  await partner.getByRole('dialog').getByRole('heading', { name: 'Little Linden' }).waitFor();
  await confirm();
  await button(partner, 'Edit morning').click();
  await partner.getByRole('dialog').getByLabel('Date', { exact: true }).fill('2026-11-13');
  await button(partner, 'Save morning').click();
  await partner.getByRole('dialog').getByText(/November 13, 2026/).waitFor();
  await button(phone, 'Delete morning').click();
  await phone.getByRole('dialog').locator('.form-error').filter({ hasText: /changed/i }).waitFor();
  await button(phone, 'Back to morning').click();
  await confirm('November 13, 2026');
  await context.setOffline(true);
  await button(phone, 'Delete morning').click();
  await phone.getByRole('dialog').locator('.form-error').filter({ hasText: /connect/i }).waitFor();
  await context.setOffline(false);
  await button(phone, 'Delete morning').click();
  await phone.getByText('Morning deleted.', { exact: true }).waitFor();
  for (const page of [phone, partner]) {
    await page.getByRole('dialog').waitFor({ state: 'hidden' });
    await memory(page).waitFor({ state: 'detached' });
    await page.locator('[data-action="visit"][data-id="marlow-morning"]').waitFor();
    await page.reload();
    await page.getByRole('heading', { name: 'Our mornings.' }).waitFor();
    assert.equal(await memory(page).count(), 0);
  }
});
