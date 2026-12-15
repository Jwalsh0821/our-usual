const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { chromium, devices, webkit } = require('playwright');

const base = process.env.OUR_USUAL_DEMO_URL || 'http://localhost:4173/our_usual/';
const api = new URL(base).origin;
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
    body: 'export const config = ' + JSON.stringify({ supabaseUrl: api, supabaseKey: 'mock-key', vapidPublicKey: 'test-only' }),
  }));
  await context.route(url => url.origin === api && /^\/(auth|rest|functions|storage)\//.test(url.pathname), async request => {
    const path = new URL(request.request().url()).pathname;
    const json = value => request.fulfill({ json: value });
    if (path === '/rest/v1/rpc/gift_login_email') return json(role + '@example.test');
    if (path === '/auth/v1/token') return json({
      user: { id: member.user_id }, access_token: 'fixture-' + role,
      refresh_token: 'fixture-refresh', expires_in: 604800,
    });
    if (path === '/auth/v1/logout') return json({});
    if (path.startsWith('/storage/')) {
      server.photoRequest = { path, authorization: request.request().headers().authorization };
      return request.fulfill({ contentType: 'image/jpeg', body: server.jpeg });
    }
    if (path === '/functions/v1/nudge') {
      server.nudgeStarted = true;
      await server.nudgeDelay;
      return json({status:'unavailable'});
    }
    if (path === '/rest/v1/rpc/gift_pending') {
      server.checks = (server.checks || 0) + 1;
      await server.delay;
      const id = request.request().postDataJSON().p_visit_id;
      return json(role === 'writer' && !server.opened && id === first.id);
    }
    if (path === '/rest/v1/rpc/claim_gift_opening') {
      const id = request.request().postDataJSON().p_visit_id;
      server.claims.push({ role, id });
      const permitted = role === 'writer' && !server.opened && id === first.id;
      if (permitted) server.opened = true;
      return json(permitted);
    }
    const tables = {
      approved_members: Object.values(account), cafes, plans: server.plans,
      visits: server.visits, notes: server.notes || [], visit_photos: server.withPhoto ?
        [{ visit_id: later.id, id: 'sample', user_id: 'recipient', created_at: christmas }] : [],
    };
    const table = path.replace('/rest/v1/', '');
    return Object.hasOwn(tables, table) ? json(tables[table]) : request.abort();
  });
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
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

test('the gift code groups while typing, fits when revealed and leaves the greeting visible', async t => {
  const page = await phone(t, backend(), 'runner');
  await checkPlanAndLatest(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out and clear this device' }).click();
  await page.setViewportSize({ width: 320, height: 568 });
  const field = page.getByLabel('Gift code', { exact: true });
  await field.waitFor();
  await field.pressSequentially('0123456789abcdefghjk');
  const printed = '0123-4567-89AB-CDEF-GHJK';
  assert.equal(await field.inputValue(), printed);
  assert.equal(await field.getAttribute('type'), 'password');
  await page.getByRole('button', { name: 'Show code' }).click();
  assert.equal(await field.getAttribute('type'), 'text');
  assert.ok(await field.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  await field.fill('0123 4567-89ab cdef ghjk');
  assert.equal(await field.inputValue(), printed);
  await field.evaluate(el => el.setSelectionRange(6, 7));
  await field.press('x');
  assert.equal(await field.inputValue(), '0123-4X67-89AB-CDEF-GHJK');
  assert.equal(await field.evaluate(el => el.selectionStart), 7);
  await field.press('Backspace');
  await field.press('5');
  assert.equal(await field.inputValue(), printed);
  await page.getByRole('button', { name: 'Hide code' }).click();
  assert.equal(await field.getAttribute('type'), 'password');
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  assert.ok(await page.evaluate(() => window.scrollY > 0));
  await page.getByRole('button', { name: 'Open our mornings', exact: true }).click();
  await checkPlanAndLatest(page);
  assert.equal(await page.evaluate(() => window.scrollY), 0);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '32px';
    window.scrollTo(0, document.documentElement.scrollHeight);
  });
  const row = await page.locator('.recent-section .archive-row').last().boundingBox();
  const nav = await page.locator('#phone-nav').boundingBox();
  assert.ok(row.y + row.height <= nav.y);
});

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

test('the recipient gets ordinary Home before Thursday and the pinned gift once across phones', async t => {
  const server = backend();
  const page = await phone(t, server, 'writer', '2026-12-17T04:59:00Z'); // Still Wednesday in New York.
  await checkPlanAndLatest(page);
  assert.deepEqual(server.claims, []);
  assert.equal(await page.locator('.ticket-wrap').count(), 0);

  await page.clock.setFixedTime(new Date('2026-12-17T05:00:00Z'));
  await page.reload();
  await page.locator('.ticket-wrap').getByRole('heading', { name: cafes[0].name }).waitFor();
  await waitForServer(() => server.opened);
  assert.deepEqual(server.claims, [{ role: 'writer', id: first.id }]);
  assert.equal(await page.locator('#shared-plan').count(), 0);
  await page.getByRole('button', { name: 'See our next morning' }).click();
  await checkPlanAndLatest(page);
  const otherPhone = await phone(t, server, 'writer');
  await checkPlanAndLatest(otherPhone);
  assert.equal(await otherPhone.locator('.ticket-wrap').count(), 0);
  const history = otherPhone.locator('.recent-section .archive-row');
  assert.match(await history.nth(1).innerText(), /The Paper Cup/);
});

test('Thursday evening postcard fits a small screen, then offers both choices for Friday', async t => {
  const server = backend();
  server.plans = [];
  server.visits = [first];
  server.notes = [{ visit_id: first.id, user_id: 'giver', body: 'You found the sunny table. I found my way back.' }];
  const page = await phone(t, server, 'writer', '2026-12-18T01:00:00Z');
  const invitation = page.getByRole('button', { name: 'Pick our next morning' });
  await invitation.waitFor();
  await waitForServer(() => server.opened);
  assert.match(await page.locator('h1').textContent(), /Merry Christmas,\s+Sam\./);
  assert.match(await page.locator('.gift-opening').innerText(), /sunny table/);
  assert.equal(await page.locator('.recent-section, .date-choice, .choice').count(), 0);
  for (const [width, height] of [[320,568], [375,667], [390,731], [390,844]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(async () => { await document.fonts.ready; });
    const cta = await invitation.boundingBox();
    const nav = await page.locator('#phone-nav').boundingBox();
    assert.ok(cta.y + cta.height <= nav.y, 'invitation above bottom tabs at ' + width);
  }
  await invitation.click();
  await page.getByRole('button', { name: 'Change date, Friday, December 18, 2026' }).waitFor();
  assert.equal(await page.locator('.choice').count(), 2);
  await page.getByRole('button', { name: /Somewhere new/ }).click();
  assert.equal(await page.getByLabel('Morning date').inputValue(), '2026-12-18');
  assert.equal(server.plans.length, 0);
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
  await waitForServer(() => server.opened);
  assert.deepEqual(server.claims, [{ role: 'writer', id: first.id }]);
});


async function waitForServer(ready) {
  for (let i = 0; i < 100 && !ready(); i++) await new Promise(resolve => setTimeout(resolve, 25));
  assert.ok(ready());
}

test('leaving during a delayed gift check preserves the first opening', async t => {
  const server = backend();
  let release;
  server.delay = new Promise(resolve => { release = resolve; });
  const page = await phone(t, server, 'writer');
  await waitForServer(() => server.checks === 1);
  assert.equal(await page.locator('.pick-section').count(), 0);
  const replied = page.waitForResponse(response => response.url().endsWith('/gift_pending'));
  await page.getByRole('button', {name:'Settings'}).click();
  release();
  await replied;
  await page.getByRole('button', {name:'Close', exact:true}).click();
  assert.equal(await page.locator('.ticket-wrap').count(), 0);
  assert.deepEqual(server.claims, []);
  await page.reload();
  await page.locator('.ticket-wrap').waitFor();
  await waitForServer(() => server.opened);
  assert.equal(server.claims.length, 1);
});

test('a late nudge result leaves a draft and its original plan intact', async t => {
  const server = backend();
  server.plans = [{...next,day:'2026-12-25'}];
  let release;
  server.nudgeDelay = new Promise(resolve => { release = resolve; });
  const page = await phone(t, server, 'runner');
  await page.getByRole('button',{name:'Heading back'}).click();
  await waitForServer(() => server.nudgeStarted);
  await page.getByRole('button',{name:'Save this morning'}).click();
  const form = page.locator('form[data-form="visit"]');
  const draft = form.locator('textarea');
  await draft.fill('A fictional draft');
  release();
  await page.locator('.sheet-status').filter({hasText:/notifications/}).waitFor();
  assert.equal(await draft.inputValue(), 'A fictional draft');
  assert.equal(await form.getAttribute('data-expected-day'), '2026-12-25');
  assert.equal(await form.getAttribute('data-expected-cafe'), next.cafe_id);
  assert.equal(await form.locator('[name=featured]').count(), 0);
});

test('signing out clears the signed-in view and personal storage even after reloading', async t => {
  const server = backend();
  const page = await phone(t, server, 'runner');
  await checkPlanAndLatest(page);
  await page.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('button', { name: 'Sign out and clear this device' }).click();
  const check = async () => {
    await page.getByLabel('Gift code',{exact:true}).waitFor();
    assert.doesNotMatch(await page.locator('body').textContent(),/Alex|Sam|The Paper Cup|The Elm Counter|The Blue Saucer/);
    assert.deepEqual(await page.evaluate(() => Object.keys(localStorage).filter(k => /:(auth|private|pushOwner)$/.test(k))), []);
  };
  await check();
  await page.reload();
  await check();
});

test('Somewhere new offers saved choices first. Only Settings offers recovery of removed cafés', async t => {
  const context = await browser.newContext({ ...devices['iPhone 13'], serviceWorkers: 'block' });
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  await page.clock.setFixedTime(new Date('2026-12-17T13:00:00Z'));
  await page.goto(base+'?demo=1');
  const tap = action => page.locator('[data-action="'+action+'"]:visible').first().click();
  const dialog = page.getByRole('dialog');
  await tap('from-postcard');
  await page.locator('[data-action=pick][data-id=new]').click();
  assert.equal(await dialog.locator('input[name=cafeId]').count(), 2);
  assert.equal(await dialog.locator('input:checked').count(), 0);
  assert.match(await dialog.innerText(),/7:30 AM/);
  await dialog.locator('input[name=date]').fill('2026-12-19');
  assert.match(await dialog.innerText(),/8:30 AM/);
  await tap('add-from-picker');
  await tap('back-to-picker');
  assert.equal(await dialog.locator('input[name=date]').inputValue(),'2026-12-19');
  await tap('close');
  await page.locator('#phone-nav [data-id=places]').click();
  await page.locator('[data-action=cafe][data-id="little-linden"]').click();
  await tap('remove-cafe');
  await dialog.locator('button[type=submit]').click();
  await dialog.waitFor({state:'hidden'});
  assert.doesNotMatch(await page.locator('main').textContent(),/Little Linden|Removed places|Restore a café/);
  await page.locator('#phone-nav [data-id=today]').click();
  await page.locator('[data-action=pick][data-id=new]').click();
  assert.doesNotMatch(await dialog.innerText(),/Little Linden/);
  assert.equal(await dialog.locator('input:checked').count(), 0);
  await tap('close');
  await page.locator('#phone-nav [data-id=mornings]').click();
  await page.locator('.history-list').getByText('Little Linden').first().waitFor();
  await tap('settings');
  await dialog.getByText('Restore a café').click();
  await dialog.getByRole('button',{name:/Little Linden/}).click();
  await tap('restore-cafe');
  await page.locator('[data-action=cafe][data-id="little-linden"]').waitFor();
});


test('a private thumbnail needs authentication, works offline, then disappears on sign-out', async t => {
  const server = backend();
  server.withPhoto = true;
  const page = await phone(t, server, 'runner');
  await checkPlanAndLatest(page);
  await page.locator('#phone-nav [data-id=mornings]').click();
  await page.locator('.archive-photo svg').waitFor();
  assert.equal(server.photoRequest, undefined);
  await page.locator('#phone-nav [data-id=today]').click();
  server.jpeg = Buffer.from(await page.evaluate(() =>
    document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]), 'base64');
  const open = () => page.locator('.recent-section .archive-row').first().click();
  const thumb = page.locator('.gallery-tile img');
  const count = () => page.evaluate(async origin => {
    const key = 'our-usual:' + location.pathname + ':' + origin + ':photos';
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(key);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction('private').objectStore('private').count();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  }, api);
  const close = () => page.getByRole('button', {name:'Close',exact:true}).click();
  await open();
  await thumb.waitFor();
  assert.deepEqual(server.photoRequest, {
    path: '/storage/v1/object/authenticated/morning-photos/later/recipient/sample.jpg',
    authorization: 'Bearer fixture-runner',
  });
  assert.equal(await count(), 1);
  await close();
  await page.context().setOffline(true);
  await page.getByText(/Offline reading/).waitFor();
  await open();
  await thumb.waitFor();
  assert.match(await thumb.getAttribute('src'), /^data:image\/jpeg/);
  await close();
  await page.locator('#phone-nav [data-id=mornings]').click();
  await page.locator('.archive-photo canvas').waitFor();
  await page.getByRole('button', {name:'Settings'}).click();
  await page.getByRole('button', {name:'Sign out and clear this device'}).click();
  await page.getByLabel('Gift code', {exact:true}).waitFor();
  await page.getByText('Signed out on this device.', {exact:true}).waitFor();
  assert.equal(await count(), 0);
  assert.equal(await page.locator('.archive-photo').count(), 0);
  assert.equal(await page.locator('[src^="blob:"],[src^="data:image/jpeg"]').count(), 0);
  assert.doesNotMatch(await page.locator('body').textContent(),/Alex|Sam|The Elm Counter/);
});

async function watchPlanSaves(page, server) {
  const calls = [];
  await page.route(url => url.origin === api && /^\/rest\/v1\/rpc\/set_plan(_checked)?$/.test(url.pathname), async route => {
    const body = route.request().postDataJSON();
    calls.push({ method: new URL(route.request().url()).pathname.split('/').pop(), body });
    await server.planDelay;
    const saved = { id: body.p_id || 'fresh', day: body.p_day, cafe_id: body.p_cafe_id };
    server.plans = [...server.plans.filter(p => p.id !== saved.id), saved];
    return route.fulfill({ json: saved });
  });
  return calls;
}

test('Places names the café being replaced, rechecks a concurrent change, and follows a moved plan', async t => {
  const server = backend();
  const page = await phone(t, server, 'runner');
  const saves = await watchPlanSaves(page, server);
  const sync = () => page.evaluate(async () => (await import('./app/store.js')).store.refresh());
  const button = name => page.getByRole('button', { name, exact: true });
  await checkPlanAndLatest(page);
  await page.locator('#phone-nav [data-id=places]').click();
  await page.locator('[data-action=cafe][data-id=cafe-0]').click();
  await button('Plan a morning here').click();
  await button('Save our plan').waitFor();
  await page.getByLabel('Morning date').fill(next.day);
  await button('Replace The Blue Saucer').waitFor();
  server.plans = [{ ...next, cafe_id: cafes[1].id }];
  await sync();
  await button('Replace The Blue Saucer').click();
  await page.getByRole('alert').filter({ hasText: 'Our plan changed' }).waitFor();
  assert.deepEqual(saves, []);
  await button('Replace The Elm Counter').click();
  await page.locator('#shared-plan').getByRole('heading', { name: cafes[0].name }).waitFor();
  assert.deepEqual(saves, [{ method: 'set_plan_checked', body: {
    p_id: next.id, p_day: next.day, p_cafe_id: cafes[0].id,
    p_expected_day: next.day, p_expected_cafe_id: cafes[1].id,
  } }]);
  server.plans = [{ ...next, id: 'earlier', day: '2026-12-26' }, { ...server.plans[0], day: '2026-12-28' }];
  await sync();
  await button('Change date, Monday, December 28, 2026').waitFor();
  await page.locator('#shared-plan').getByRole('heading', { name: cafes[0].name }).waitFor();
  await page.locator('#phone-nav [data-id=today]').click();
  await button('Change date, Saturday, December 26, 2026').waitFor();
  await page.getByText('Other planned mornings', { exact: true }).click();
  await page.locator('[data-action=view-plan][data-id=next]').click();
  server.plans[1].day = '2026-12-29';
  await sync();
  await button('Change date, Tuesday, December 29, 2026').waitFor();
  await page.clock.setFixedTime(new Date('2026-12-30T14:00:00Z'));
  await page.evaluate(() => window.dispatchEvent(new Event('pageshow')));
  await button('Change date, Wednesday, December 30, 2026').waitFor();
});

test('closing a delayed plan save and writing a note keeps the new draft open', async t => {
  const server = backend();
  const page = await phone(t, server, 'runner');
  const saves = await watchPlanSaves(page, server);
  let release;
  server.planDelay = new Promise(resolve => { release = resolve; });
  await checkPlanAndLatest(page);
  await page.getByRole('button', { name: 'Change plan' }).click();
  await page.getByRole('radio', { name: /The Paper Cup/ }).check();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await waitForServer(() => saves.length === 1);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.locator('.recent-section .archive-row').first().click();
  await page.getByRole('button', { name: 'Add a note' }).click();
  const draft = page.locator('[data-form=note] textarea');
  await draft.fill('A fictional draft');
  const finished = page.waitForResponse(response => new URL(response.url()).pathname === '/rest/v1/visit_photos');
  release();
  await finished;
  await page.locator('#shared-plan h3').filter({ hasText: cafes[0].name }).waitFor();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await draft.inputValue(), 'A fictional draft');
});
