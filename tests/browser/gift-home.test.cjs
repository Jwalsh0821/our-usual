const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { chromium, devices, webkit } = require('playwright');

const base = process.env.OUR_USUAL_DEMO_URL || 'http://localhost:4173/our_usual/';
const api = 'https://mock-gift.example.test';
const christmas = '2026-12-25T15:00:00Z';
const account = {
  runner: { user_id: 'giver', role: 'runner', name: 'Alex' },
  writer: { user_id: 'recipient', role: 'writer', name: 'Sam' },
};
const cafes = ['The Paper Cup', 'The Elm Counter', 'The Blue Saucer'].map((name, index) => ({
  id: 'cafe-' + index, name, is_usual: false, is_archived: false, detail: '',
  hours: {}, maps_url: 'https://maps.apple.com/',
}));
const first = { id: 'gift', day: '2026-11-05', cafe_id: cafes[0].id, featured: true };
const later = { id: 'later', day: '2026-12-22', cafe_id: cafes[1].id, featured: false };
const next = { id: 'next', day: '2026-12-27', cafe_id: cafes[2].id };

let browser;
before(async () => {
  browser = process.env.TEST_WEBKIT ? await webkit.launch() : await chromium.launch({ channel: 'chrome' });
});
after(async () => { await browser?.close(); });

function backend() {
  return { opened: false, claims: [], visits: [later, first], plans: [next] };
}

async function phone(t, server, role, time = christmas, route = '') {
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  t.after(() => context.close());
  const member = account[role];
  await context.route('**/*.supabase.co/**', request => request.abort());
  await context.route('**/app/config.js', request => request.fulfill({
    contentType: 'application/javascript',
    body: 'export const config = ' + JSON.stringify({ supabaseUrl: api, supabaseKey: 'mock-key' }),
  }));
  await context.route(api + '/**', request => {
    const path = new URL(request.request().url()).pathname;
    const json = value => request.fulfill({ json: value });
    if (path === '/rest/v1/rpc/gift_login_email') return json(role + '@example.test');
    if (path === '/auth/v1/token') return json({
      user: { id: member.user_id }, access_token: 'fixture-' + role,
      refresh_token: 'fixture-refresh', expires_in: 604800,
    });
    if (path === '/auth/v1/logout') return json({});
    if (path === '/rest/v1/rpc/claim_gift_opening') {
      const id = request.request().postDataJSON().p_visit_id;
      server.claims.push({ role, id });
      const permitted = role === 'writer' && !server.opened && id === first.id;
      if (permitted) server.opened = true;
      return json(permitted);
    }
    const tables = {
      approved_members: Object.values(account), cafes, plans: server.plans,
      visits: server.visits, notes: [], visit_photos: [],
    };
    const table = path.replace('/rest/v1/', '');
    return Object.hasOwn(tables, table) ? json(tables[table]) : request.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(5000);
  await page.clock.setFixedTime(new Date(time));
  await page.goto(base + route);
  await signIn(page);
  return page;
}

async function signIn(page) {
  await page.getByLabel('Gift code', { exact: true }).fill('0123456789ABCDEFGHJK');
  await page.getByRole('button', { name: 'Open our mornings', exact: true }).click();
}

async function checkPlanAndLatest(page) {
  await page.getByRole('heading', { name: 'Our next morning' }).waitFor();
  await page.locator('#shared-plan').getByRole('heading', { name: cafes[2].name }).waitFor();
  assert.match(await page.locator('.date-choice').innerText(), /Dec 27/);
  assert.match(await page.locator('.recent-section .archive-row').first().innerText(), /The Elm Counter/);
}

test('the giver signs in to the next plan and the newest actual visit', async t => {
  const server = backend();
  const page = await phone(t, server, 'runner');
  await checkPlanAndLatest(page);
  assert.equal(await page.locator('.ticket-wrap').count(), 0);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out and clear this device' }).click();
  await signIn(page);
  await checkPlanAndLatest(page);
  assert.equal(await page.locator('.ticket-wrap').count(), 0);
  assert.deepEqual(server.claims, []);
});

test('a completed morning goes into recent history while Home offers the next day', async t => {
  const server = backend();
  server.plans = [];
  server.visits = [{ ...later, day: '2026-12-25' }, first];
  const page = await phone(t, server, 'runner');
  await page.getByRole('button', { name: /Somewhere new/ }).waitFor();
  assert.match(await page.locator('.date-choice').innerText(), /Dec 26/);
  assert.match(await page.locator('.recent-section .archive-row').first().innerText(), /The Elm Counter/);
  assert.equal(await page.locator('.ticket-wrap').count(), 0);
  await page.locator('.date-choice').click();
  await page.getByLabel('New York date').fill('2026-12-25');
  await page.getByRole('button', { name: 'Use this date' }).click();
  await page.locator('.ticket-wrap').getByRole('heading', { name: cafes[1].name }).waitFor();
});

test('the recipient gets ordinary Home before Christmas and the pinned gift once across phones', async t => {
  const server = backend();
  const page = await phone(t, server, 'writer', '2026-12-25T04:59:00Z'); // Still Dec 24 in New York.
  await checkPlanAndLatest(page);
  assert.deepEqual(server.claims, []);
  assert.equal(await page.locator('.ticket-wrap').count(), 0);

  await page.clock.setFixedTime(new Date(christmas));
  await page.reload();
  await page.locator('.ticket-wrap').getByRole('heading', { name: cafes[0].name }).waitFor();
  await checkPlanAndLatest(page);
  assert.deepEqual(server.claims, [{ role: 'writer', id: first.id }]);
  const otherPhone = await phone(t, server, 'writer');
  await checkPlanAndLatest(otherPhone);
  assert.equal(await otherPhone.locator('.ticket-wrap').count(), 0);
  const history = otherPhone.locator('.recent-section .archive-row');
  assert.match(await history.nth(1).innerText(), /The Paper Cup/);
});

test('opening history or a linked plan preserves the gift for the next Home opening', async t => {
  const server = backend();
  const linked = { id: 'linked', day: '2026-12-30', cafe_id: cafes[1].id };
  server.plans = [next, linked];
  const archive = await phone(t, server, 'writer', christmas, '#mornings');
  await archive.getByRole('heading', { name: 'Our mornings.' }).waitFor();
  assert.match(await archive.locator('.history-list .archive-row').first().innerText(), /The Elm Counter/);
  const fromNudge = await phone(t, server, 'writer', christmas, '?plan=' + linked.id);
  await fromNudge.locator('#shared-plan').getByRole('heading', { name: cafes[1].name }).waitFor();
  assert.match(await fromNudge.locator('.date-choice').innerText(), /Dec 30/);
  assert.deepEqual(server.claims, []);
  await fromNudge.goto(base);
  await fromNudge.locator('.ticket-wrap').getByRole('heading', { name: cafes[0].name }).waitFor();
  assert.deepEqual(server.claims, [{ role: 'writer', id: first.id }]);
});
