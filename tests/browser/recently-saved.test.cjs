const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { chromium, devices } = require('playwright');

const base = process.env.OUR_USUAL_DEMO_URL || 'http://localhost:4173/our_usual/';
const today = '2026-12-15';
const unplanned = '2026-12-16';
const planned = '2026-12-17';
const cafe = {
  id: 'frost', name: 'Fictional Frost Café', usual: true, detail: '', hours: {},
  mapsUrl: 'https://maps.apple.com/',
};
let browser;
before(async () => { browser = await chromium.launch({ channel: 'chrome' }); });
after(async () => { await browser?.close(); });

async function openDemo(t, visitDate, plans) {
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  const data = {
    cafes: [cafe], plans,
    visits: [{ id: 'memory', date: visitDate, cafeId: cafe.id, place: cafe.name, featured: true, notes: {} }],
  };
  await page.route('**/app/demo.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: `export function initialDemo() { return ${JSON.stringify(data)}; }`,
  }));
  await page.clock.setFixedTime(new Date(today + 'T15:00:00Z'));
  await page.goto(base + '?demo=1');
  return page;
}

async function selectDate(page, day) {
  await page.locator('.date-choice').click();
  await page.getByLabel('New York date').fill(day);
  await page.getByRole('button', { name: 'Use this date' }).click();
}

async function openAndCloseMemory(page) {
  const recent = page.locator('.recent-section');
  await recent.getByRole('heading', { name: 'Recently saved' }).waitFor();
  await recent.getByRole('button', { name: /Fictional Frost Café/ }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByRole('heading', { name: cafe.name }).waitFor();
  await sheet.getByRole('button', { name: 'Close', exact: true }).click();
}

test('recent history stays available on open, planned, and already-saved dates', async t => {
  const page = await openDemo(t, today, [{ id: 'plan', date: planned, cafeId: cafe.id }]);
  // Start from the returning recipient's Home, after the one-time demo gift.
  await page.getByRole('button', { name: 'Open morning' }).waitFor();
  await page.reload();
  await openAndCloseMemory(page);
  await selectDate(page, unplanned);
  await page.getByRole('heading', { name: 'Choose a café' }).waitFor();
  await openAndCloseMemory(page);
  await selectDate(page, planned);
  await page.getByRole('heading', { name: 'Our next morning' }).waitFor();
  await openAndCloseMemory(page);
  await selectDate(page, today);
  await page.getByRole('heading', { name: 'Our saved morning' }).waitFor();
  assert.equal(await page.locator('.recent-section .archive-row').count(), 0);
  await page.getByRole('button', { name: 'Open morning' }).click();
  await page.getByRole('dialog').getByRole('heading', { name: cafe.name }).waitFor();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await selectDate(page, unplanned);
  await openAndCloseMemory(page);
});

test('a single gift memory appears once on arrival and moves into history when picking a day', async t => {
  const page = await openDemo(t, '2026-12-14', []);
  await page.getByRole('button', { name: 'Open morning' }).waitFor();
  assert.equal(await page.locator('.recent-section .archive-row').count(), 0);
  await page.getByRole('button', { name: 'Pick our next morning' }).click();
  await page.getByRole('button', { name: 'Change date, Wednesday, December 16, 2026' }).waitFor();
  await openAndCloseMemory(page);
});
