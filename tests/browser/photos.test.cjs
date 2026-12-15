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
  // Inspect the original object type without bypassing connect-src or
  // allowing fetch() on private photo URLs in the app's network policy.
  await page.addInitScript(() => {
    const create = URL.createObjectURL.bind(URL);
    window.testPhotoTypes = new Map();
    URL.createObjectURL = blob => {
      const url = create(blob);
      window.testPhotoTypes.set(url, blob.type);
      return url;
    };
  });
  // Use only the fictional demo, including when checking a published build.
  await context.route('**/*.supabase.co/**', route => route.abort());
  await page.goto(base + '?demo=1');
  const button = name => page.getByRole('button', { name, exact: true });
  const openMemory = () => page.locator('[data-action="visit"][data-id="marlow-morning"]').first().click();
  const thumbnail = (index, total) => button(`Open photo ${index} of ${total}`);
  const thumbnails = page.getByRole('button', { name: /^Open photo \d+ of \d+$/ });
  const viewer = page.locator('#photo-viewer');
  const viewerImage = viewer.getByRole('img');
  async function checkPhoto(color) {
    const image = await viewerImage.evaluate(async img => {
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 1;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, 1, 1);
      return {
        width: img.naturalWidth, height: img.naturalHeight,
        type: img.src.startsWith('data:') ? img.src.slice(5).split(';')[0] : window.testPhotoTypes.get(img.src),
        rgb: [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3),
      };
    });
    assert.equal(image.width, 1200);
    assert.equal(image.height, 600);
    assert.equal(image.type, 'image/jpeg');
    assert.ok(image.rgb.every((channel, i) => Math.abs(channel - color[i]) <= 3));
  }
  async function as(person) {
    await button('Close').click();
    await button('Settings').click();
    await button(person).click();
    await button('Close').click();
    await openMemory();
  }
  async function upload(color, total) {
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
    const thumb = thumbnail(total, total);
    await thumb.waitFor();
    assert.equal(await thumbnails.count(), total);
    await thumb.scrollIntoViewIfNeeded();
    const preview = thumb.locator('img');
    await preview.waitFor();
    await preview.evaluate(img => img.decode());
  }

  await openMemory();
  assert.equal(await thumbnails.count(), 0);
  await upload('#7b253b', 1);
  await thumbnail(1, 1).click();
  await checkPhoto([123, 37, 59]);
  const bounds = await viewer.boundingBox();
  assert.ok(Math.abs(bounds.height - page.viewportSize().height) < 2 && Math.abs(bounds.width - page.viewportSize().width) < 2);
  assert.equal(await viewerImage.evaluate(img => getComputedStyle(img).objectFit), 'contain');
  await button('Back to morning').click();
  await as('Alex');
  await upload('#8ea086', 2);
  const first = thumbnail(1, 2), second = thumbnail(2, 2);
  await second.click();
  await checkPhoto([142, 160, 134]);
  await button('Previous photo').click();
  await checkPhoto([123, 37, 59]);
  assert.equal(await button('Remove photo').count(), 0);
  await page.keyboard.press('ArrowRight');
  await checkPhoto([142, 160, 134]);
  await page.keyboard.press('ArrowLeft');
  await checkPhoto([123, 37, 59]);
  if (browser.browserType().name() === 'chromium') {
    const touch = await context.newCDPSession(page);
    const rect = await viewerImage.boundingBox();
    const y = rect.y + rect.height / 2;
    const contact = dx => [{ x: rect.x + rect.width / 2 + dx, y }];
    try {
      await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: contact(60) });
      for (const dx of [30, 0, -30, -60]) {
        await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: contact(dx) });
      }
      await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally { await touch.detach(); }
  } else {
    // WebKit's automation driver can tap; dispatch a one-finger drag through its touch listeners.
    await viewer.locator('.viewer-stage').evaluate(stage => {
      const touch = x => ({ identifier: 1, clientX: x, clientY: 300 });
      for (const [type, x] of [['touchstart', 240], ['touchmove', 180], ['touchend', 120]]) {
        const event = new Event(type, { bubbles: true });
        Object.assign(event, { touches: type === 'touchend' ? [] : [touch(x)], changedTouches: [touch(x)] });
        stage.dispatchEvent(event);
      }
    });
  }
  await checkPhoto([142, 160, 134]);
  await page.keyboard.press('Escape');
  assert.ok(await second.evaluate(el => el === document.activeElement));
  await page.reload();
  await openMemory();
  await first.waitFor();
  await context.setOffline(true);
  await second.click();
  await checkPhoto([142, 160, 134]);
  await button('Back to morning').click();
  await button('Add photos').click();
  await page.getByText('Connect to add a photo.', { exact: true }).waitFor();
  await context.setOffline(false);
  await second.click();
  await button('Remove photo').click();
  await viewer.getByRole('button', { name: 'Cancel', exact: true }).click();
  await checkPhoto([142, 160, 134]);
  await button('Remove photo').click();
  await button('Remove photo').click();
  await thumbnail(1, 1).click();
  await checkPhoto([123, 37, 59]);
  assert.equal(await button('Remove photo').count(), 0);
  const photoURLs = await page.locator('dialog img[src^="blob:"]').evaluateAll(images => images.map(img => img.src));
  assert.ok(photoURLs.length);
  await page.evaluate(async () => {
    const { store } = await import('./app/store.js');
    await store.switchRole('writer');
  });
  await viewer.waitFor({ state: 'hidden' });
  await page.locator('#sheet').waitFor({ state: 'hidden' });
  const revoked = await page.evaluate(urls => Promise.all(urls.map(async url => {
    const check = new Image();
    check.src = url;
    try { await check.decode(); return false; } catch { return true; }
  })), photoURLs);
  assert.ok(revoked.every(Boolean));

  await openMemory();
  await thumbnail(1, 1).click();
  await checkPhoto([123, 37, 59]);
  // The uploader removes the last photo from another tab while it is open here.
  const otherPhone = await context.newPage();
  await otherPhone.goto(base + '?demo=1#mornings');
  await otherPhone.locator('.archive-row[data-id="marlow-morning"]').click();
  await otherPhone.getByRole('button', { name: 'Open photo 1 of 1' }).click();
  const remove = otherPhone.locator('#photo-viewer').getByRole('button', { name: 'Remove photo', exact: true });
  await remove.click();
  await remove.click();
  await viewer.waitFor({ state: 'hidden' });
  await button('Add photos').waitFor();
  assert.equal(await thumbnails.count(), 0);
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
  await button('Open photo 3 of 3').waitFor();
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
  await button('Open photo 4 of 4').waitFor();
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
