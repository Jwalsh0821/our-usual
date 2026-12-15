const assert = require('node:assert/strict');
const { before, after, test } = require('node:test');
const { chromium, webkit, devices } = require('playwright');

const base = process.env.OUR_USUAL_DEMO_URL || 'http://localhost:4173/our_usual/';
const note = 'The fictional little café had a paper menu beside the window. '.repeat(8);
let browser;
before(async () => { browser = process.env.TEST_WEBKIT ? await webkit.launch() : await chromium.launch({ channel: 'chrome' }); });
after(async () => { await browser?.close(); });

async function swipe(page, x, y, deltaY) {
  // Chromium can drive native touch; WebKit drives the same handle with a pointer.
  if (browser.browserType().name() === 'chromium') {
    const session = await page.context().newCDPSession(page);
    try {
      for (let i = 0; i <= 8; i++) {
        await session.send('Input.dispatchTouchEvent', {
          type: i === 0 ? 'touchStart' : 'touchMove',
          touchPoints: [{ x, y: y + deltaY * i / 8 }],
        });
      }
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    } finally { await session.detach(); }
  } else {
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + deltaY, { steps: 8 });
    await page.mouse.up();
  }
}

for (const viewport of [{ width: 320, height: 568 }, { width: 390, height: 844 }]) {
  test('expand and collapse a saved morning at ' + viewport.width + 'px', async t => {
    const context = await browser.newContext({ ...devices['iPhone 13'], viewport, serviceWorkers: 'block' });
    t.after(() => context.close());
    const page = await context.newPage();
    const visit = { id: 'sample', place: 'Fictional Paper Café', date: '2026-11-05', notes: { runner: note, writer: note } };
    await context.route('**/*.supabase.co/**', route => route.abort());
    await page.route('**/app/demo.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'export function initialDemo() {return ' + JSON.stringify({ plans: [], cafes: [], visits: [visit] }) + ';}',
    }));
    await page.goto(base + '?demo=1#mornings');
    const open = page.locator('[data-action="visit"][data-id="sample"]');
    const sheet = page.locator('#sheet');
    const toggle = sheet.locator('.visit-grip');
    const button = name => sheet.getByRole('button', { name, exact: true });
    await open.click();
    await button('Expand morning').waitFor();
    // The entrance animation temporarily transforms even the 44px hit area.
    await sheet.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    assert.equal(await toggle.innerText(), '');
    assert.ok((await toggle.boundingBox()).height >= 44);
    const compact = await sheet.boundingBox();
    assert.ok(compact.height < viewport.height * 0.8);
    async function dragHandle(deltaY) {
      const box = await toggle.boundingBox();
      await swipe(page, box.x + box.width / 2, box.y + box.height / 2, deltaY);
    }
    async function full() {
      await button('Collapse morning').waitFor();
      assert.equal(await toggle.innerText(), '');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
      const box = await sheet.boundingBox();
      assert.ok(Math.abs(box.height - viewport.height) <= 2);
    }
    await dragHandle(-110);
    await full();
    await dragHandle(90);
    await button('Expand morning').waitFor();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await full();
    assert.equal(await toggle.evaluate(el => el === document.activeElement), true);
    await page.keyboard.press('Space');
    await button('Expand morning').waitFor();
    await toggle.tap();
    await full();

    // Back restores the morning, including how it was opened and which control led here.
    for (const label of ['Edit your note', 'Add photos', 'Edit morning']) {
      await button(label).click();
      if (label === 'Edit your note') await sheet.locator('textarea').fill('An unsaved fictional note.');
      const back = button('Back to morning');
      assert.ok((await back.boundingBox()).width >= 44);
      if (label === 'Add photos') await page.keyboard.press('Escape');
      else { await back.focus(); await page.keyboard.press('Enter'); }
      await full();
      assert.ok(await button(label).evaluate(el => el === document.activeElement));
    }

    const image = Buffer.from(await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 65;
      canvas.height = 110;
      return canvas.toDataURL().split(',')[1];
    }), 'base64');
    for (let i = 0; i < 2; i++) {
      await button('Add photos').click();
      assert.equal(await toggle.count(), 0);
      await sheet.getByLabel('Choose photos').setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: image });
      await button('Save photo').click();
      await button(`Open photo ${i + 1} of ${i + 1}`).waitFor();
      await full();
    }
    const firstPhoto = button('Open photo 1 of 2');
    await button('Open photo 2 of 2').click();
    const viewer = page.locator('#photo-viewer');
    await viewer.getByRole('button', { name: 'Previous photo' }).click();
    await viewer.getByRole('button', { name: 'Back to morning' }).click();
    await full();
    assert.ok(await firstPhoto.evaluate(el => el === document.activeElement));
    await button('Edit your note').scrollIntoViewIfNeeded();
    assert.ok(await sheet.evaluate(el => el.scrollTop > 0 && el.scrollWidth === el.clientWidth));
    const gripBox = await toggle.boundingBox();
    assert.ok(gripBox.y >= 0 && gripBox.y < 12);
    await button('Edit your note').click();
    assert.equal(await sheet.locator('textarea').inputValue(), note);
    await sheet.locator('textarea').fill('A second fictional note.');
    await button('Save note').click();
    await full();
    await toggle.tap();
    await button('Edit your note').scrollIntoViewIfNeeded();
    assert.ok(await sheet.evaluate(el => el.scrollTop > 0 && el.scrollWidth === el.clientWidth));
    await button('Close').click();
    await sheet.waitFor({ state: 'hidden' });
    await open.click();
    await button('Expand morning').waitFor();
    await page.keyboard.press('Escape');
    await sheet.waitFor({ state: 'hidden' });
    await page.waitForFunction(() => document.activeElement?.matches('[data-action="visit"][data-id="sample"]'));
  });
}
