const assert = require('node:assert/strict');
const { test } = require('node:test');
const { chromium, webkit, devices } = require('playwright');

test('both people can add photos to one morning and remove their own', async t => {
  const browser = process.env.TEST_WEBKIT
    ? await webkit.launch()
    : await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  const base = process.env.OUR_USUAL_DEMO_URL || 'http://localhost:4173/our_usual/';
  // Use only the fictional demo, including when checking a published build.
  await context.route('**/*.supabase.co/**', route => route.abort());
  await page.goto(base + '?demo=1');
  const button = name => page.getByRole('button', { name, exact: true });
  const openMemory = () => page.locator('[data-action="visit"][data-id="marlow-morning"]').first().click();
  const image = page.locator('.memory-photo img');
  async function as(person) {
    await button('Close').click();
    await button('Settings').click();
    await button(person).click();
    await button('Close').click();
    await openMemory();
  }
  async function upload(color) {
    // Deliberately use a synthetic, oversized PNG rather than a personal photo.
    const base64 = await page.evaluate(fill => {
      const canvas = document.createElement('canvas');
      canvas.width = 1800;
      canvas.height = 900;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png').split(',')[1];
    }, color);
    await button('Add a photo').click();
    await page.getByLabel('Choose a photo').setInputFiles({
      name: 'private-original-name.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64'),
    });
    await button('Save photo').click();
    await image.waitFor();
    await page.waitForFunction(() => document.querySelector('.memory-photo img')?.naturalWidth > 0);
    const properties = await image.evaluate(async img => ({
      width: img.naturalWidth, type: (await (await fetch(img.src)).blob()).type,
    }));
    assert.deepEqual(properties, { width: 1200, type: 'image/jpeg' });
  }

  await openMemory();
  assert.equal(await image.count(), 0);
  await upload('#7b253b');
  await as('Alex');
  await image.waitFor();
  assert.equal(await button('Remove photo').count(), 0);
  await upload('#8ea086');
  await button('Previous photo').click();
  await image.waitFor();
  assert.equal(await button('Remove photo').count(), 0);
  await button('Next photo').click();
  await button('Remove photo').click();
  await button('Keep photo').click();
  await page.reload();
  await openMemory();
  await page.getByText('1 of 2', { exact: true }).waitFor();
  await context.setOffline(true);
  await button('Next photo').click();
  await image.waitFor();
  await button('Add a photo').click();
  await page.getByText('Connect to add a photo.', { exact: true }).waitFor();
  await context.setOffline(false);
  await button('Remove photo').click();
  await button('Remove photo').click();
  await image.waitFor();
  assert.equal(await button('Next photo').count(), 0);
  assert.equal(await button('Remove photo').count(), 0);
  await as('Sam');
  await button('Remove photo').click();
  await button('Remove photo').click();
  await button('Add a photo').waitFor();
  assert.equal(await image.count(), 0);
});
