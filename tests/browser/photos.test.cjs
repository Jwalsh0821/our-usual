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
    await button('Add photos').click();
    await page.getByLabel('Choose photos').setInputFiles({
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
  await button('Back to morning').click();
  await page.reload();
  await openMemory();
  await page.getByText('1 of 2', { exact: true }).waitFor();
  await context.setOffline(true);
  await button('Next photo').click();
  await image.waitFor();
  await button('Add photos').click();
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
  await button('Add photos').waitFor();
  assert.equal(await image.count(), 0);
});

test('a batch resumes after a lost response and stops when you leave the picker', async t => {
  const browser = process.env.TEST_WEBKIT ? await webkit.launch() : await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  const page = await context.newPage();
  await context.route('**/*.supabase.co/**', route => route.abort());
  const base = process.env.OUR_USUAL_DEMO_URL || 'http://localhost:4173/our_usual/';
  await page.goto(base + '?demo=1#mornings');
  await page.locator('.archive-row[data-id="marlow-morning"]').click();
  const button = name => page.getByRole('button', { name, exact: true });
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 40;
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const files = [1, 2, 3].map(n => ({
    name: `test-${n}.png`, mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  }));
  async function selectBatch() {
    await button('Add photos').click();
    await page.getByLabel('Choose photos').setInputFiles(files);
    await page.locator('.photo-previews img').nth(2).waitFor();
    await button('Save 3 photos').click();
  }
  await page.evaluate(async () => {
    const { store } = await import('./app/store.js');
    const add = store.addPhoto;
    window.photoAttempts = [];
    store.addPhoto = async (...args) => {
      window.photoAttempts.push(args[2]);
      const result = await add(...args);
      if (window.photoAttempts.length === 2) throw Error('Connection interrupted.');
      return result;
    };
  });
  await selectBatch();
  await page.getByText('Connection interrupted.', { exact: true }).waitFor();
  await page.getByText('1 of 3 confirmed saved. Tap Save to retry.', { exact: true }).waitFor();
  await button('Save 3 photos').click();
  await page.getByText('3 of 3', { exact: true }).waitFor();
  await page.getByText('3 photos saved.', { exact: true }).waitFor();
  const attempts = await page.evaluate(() => window.photoAttempts);
  assert.equal(attempts.length, 4);
  assert.equal(attempts[1], attempts[2]);
  assert.equal(new Set(attempts).size, 3);

  // Pause after the first accepted file; Back must not start the other two.
  await page.evaluate(async () => {
    const { store } = await import('./app/store.js');
    const add = store.addPhoto;
    window.pauseAtAttempt = 5;
    store.addPhoto = async (...args) => {
      const result = await add(...args);
      if (window.photoAttempts.length === window.pauseAtAttempt) {
        await new Promise(resolve => { window.releasePhoto = resolve; });
      }
      return result;
    };
  });
  await selectBatch();
  await page.waitForFunction(() => typeof window.releasePhoto === 'function');
  await button('Back to morning').click();
  await page.evaluate(() => window.releasePhoto());
  await page.getByText('3 of 4', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.photoAttempts.length), 5);

  // A change of signed-in person also stops the batch after the in-flight file.
  await page.evaluate(() => { window.releasePhoto = null; window.pauseAtAttempt = 6; });
  await selectBatch();
  await page.waitForFunction(() => typeof window.releasePhoto === 'function');
  await page.evaluate(async () => {
    const { store } = await import('./app/store.js');
    store.switchRole('runner');
    window.releasePhoto();
  });
  await page.locator('dialog').waitFor({ state: 'hidden' });
  const photoAuthors = await page.evaluate(async () => {
    const { store } = await import('./app/store.js');
    return store.state.visits.find(v => v.id === 'marlow-morning').photos.map(photo => photo.userId);
  });
  assert.deepEqual(photoAuthors, Array(5).fill('demo-writer'));
  assert.equal(await page.evaluate(() => window.photoAttempts.length), 6);
});
