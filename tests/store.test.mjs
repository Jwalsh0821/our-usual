// Run with node --test tests/store.test.mjs. All records exist only in this process.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const testWindow = () => Object.assign(new EventTarget(), {
  setInterval() {}, matchMedia: () => ({ matches: false }),
});
const fakeWindow = testWindow();
Object.assign(globalThis, {
  localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage(),
  location: new URL('https://example.test/our_usual/'), document: new EventTarget(),
  window: fakeWindow,
});
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, userAgent: 'iPhone', platform: 'iPhone' }, configurable: true,
});

const { store, todayNY, greetingNY, nextMorningNY, openingTime, messagesUrl, shareNudge } = await import('../app/store.js');
await store.init();

// Keep listeners from prior live sessions out of subsequent network simulations.
test.beforeEach(() => {
  globalThis.window = testWindow();
  globalThis.document = new EventTarget();
});

test('weekday hours, unknown hours and New York dates across the spring DST change', () => {
  const cafe = { hours: { mon: '06:45', sat: '13:00' } };
  assert.equal(openingTime(cafe, '2026-03-09'), '6:45 AM');
  assert.equal(openingTime(cafe, '2026-03-07'), '1:00 PM');
  assert.equal(openingTime(cafe, '2026-03-08'), null);
  assert.equal(todayNY(new Date('2026-03-09T03:59:59Z')), '2026-03-08');
  assert.equal(todayNY(new Date('2026-03-09T04:00:00Z')), '2026-03-09');
});

test('the demo recipient sees the pinned gift just once, even after switching people', async () => {
  const pinned = store.state.visits.find(v => v.featured);
  const other = store.state.visits.find(v => !v.featured);
  store.switchRole('runner');
  assert.equal(await store.giftPending(pinned.id), false);
  assert.equal(await store.claimGiftOpening(pinned.id), false);
  store.switchRole('writer');
  assert.equal(await store.giftPending(pinned.id), true);
  assert.equal(await store.giftPending(pinned.id), true);
  assert.equal(await store.claimGiftOpening(other.id), false);
  assert.deepEqual(await Promise.all([store.claimGiftOpening(pinned.id), store.claimGiftOpening(pinned.id)]), [true, false]);
  const { store: reopened } = await import('../app/store.js?demo-gift');
  await reopened.init();
  assert.equal(await reopened.giftPending(pinned.id), false);
  assert.equal(await reopened.claimGiftOpening(pinned.id), false);
});

test('private gift checks the New York date, server receipt and same signed-in account', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-17T04:59:59Z') });
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => {
    Object.assign(config, original);
    navigator.onLine = online;
    localStorage.removeItem(prefix + 'auth');
    localStorage.removeItem(prefix + 'private');
  });
  Object.assign(config, { supabaseUrl: 'https://gift-open.example.test', supabaseKey: 'test-key' });
  const prefix = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const user = { id: 'sample-recipient', role: 'writer' };
  const auth = { userId: user.id, access: 'writer-token', expires: Date.now() / 1000 + 3600 };
  const setAccount = id => localStorage.setItem(prefix + 'auth', JSON.stringify({ ...auth, userId: id }));
  setAccount(user.id);
  const visits = [{ id: 'later', featured: false }, { id: 'first', featured: true }];
  localStorage.setItem(prefix + 'private', JSON.stringify({ user, cafes: [], plans: [], visits }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?private-gift');
  await live.init();
  let response = () => Response.json(true);
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push([new URL(url).pathname, options.headers.Authorization, JSON.parse(options.body).p_visit_id]);
    return response();
  });
  navigator.onLine = true;
  assert.equal(await live.giftPending('first'), false);
  assert.equal(await live.claimGiftOpening('first'), false); // Still Wednesday in New York.
  t.mock.timers.tick(1000);
  assert.equal(await live.claimGiftOpening('later'), false);
  navigator.onLine = false;
  assert.equal(await live.claimGiftOpening('first'), false);
  navigator.onLine = true;
  setAccount('other-account');
  assert.equal(await live.claimGiftOpening('first'), false);
  assert.deepEqual(calls, []);
  setAccount(user.id);
  assert.equal(await live.giftPending('first'), true);
  assert.deepEqual(calls.pop(), ['/rest/v1/rpc/gift_pending', 'Bearer writer-token', 'first']);
  response = () => { throw Error('offline'); };
  assert.equal(await live.claimGiftOpening('first'), false);
  response = () => Response.json(true);
  assert.equal(await live.claimGiftOpening('first'), true);
  response = () => Response.json(false);
  assert.equal(await live.claimGiftOpening('first'), false);
  response = () => { setAccount('other-account'); return Response.json(true); };
  assert.equal(await live.claimGiftOpening('first'), false);
  assert.deepEqual(calls, Array(4).fill(['/rest/v1/rpc/claim_gift_opening', 'Bearer writer-token', 'first']));
});

test('greeting and default planning day follow the New York clock', () => {
  for (const [utc, greeting, nextDay] of [
    ['2026-07-02T06:00:00Z', 'Evening', '2026-07-02'],
    ['2026-07-02T09:00:00Z', 'Morning', '2026-07-02'],
    ['2026-07-02T16:00:00Z', 'Afternoon', '2026-07-03'],
    ['2026-12-31T22:00:00Z', 'Evening', '2027-01-01'],
    ['2027-01-01T03:00:00Z', 'Evening', '2027-01-01'],
  ]) {
    const at = new Date(utc);
    assert.equal(greetingNY(at), greeting);
    assert.equal(nextMorningNY(at), nextDay);
  }
});

test('a café name produces an Apple Maps search; explicit listing links are validated and preserved', async () => {
  const name = 'Fictional Café & #3';
  const id = await store.saveCafe({ name, mapsUrl: ' ', hours: {} });
  const saved = store.state.cafes.find(cafe => cafe.id === id);
  const search = new URL(saved.mapsUrl);
  assert.equal(search.origin, 'https://maps.apple.com');
  assert.equal(search.searchParams.get('q'), name + ', West Village, New York');
  await store.saveCafe({ id, name, mapsUrl: 'https://maps.apple/p/example', hours: {} });
  assert.equal(store.state.cafes.find(cafe => cafe.id === id).mapsUrl, 'https://maps.apple/p/example');
  await assert.rejects(store.saveCafe({ name, mapsUrl: 'https://example.org/cafe' }), /Apple Maps link/);
});

test('a test café can be archived and restored; only the intended unsaved plan can be canceled', async () => {
  const draft = { name: 'Fictional café for undo', draftId: crypto.randomUUID() };
  const id = await store.saveCafe(draft);
  assert.equal(await store.saveCafe(draft), id);
  assert.equal(store.state.cafes.filter(c => c.id === id).length, 1);
  await assert.rejects(store.saveCafe({ ...draft, name: 'Different name' }), /already added/);
  const originalDay = '2099-07-10', movedDay = '2099-07-11';
  const planId = await store.setPlan({ date: originalDay, cafeId: id });
  const past = await store.saveVisit({ date: '1998-03-05', cafeId: id, note: 'Fictional note' });
  await store.setCafeArchived(id, true);
  await store.setCafeArchived(id, true);
  assert.equal(store.state.cafes.find(c => c.id === id).archived, true);
  assert.equal(store.state.visits.find(v => v.id === past).cafeId, id);
  assert.equal(store.state.visits.find(v => v.id === past).notes.writer, 'Fictional note');
  await assert.rejects(store.setPlan({ date: movedDay, cafeId: id }), /archived/);
  await store.setPlan({ id: planId, date: movedDay, cafeId: id, expectedDay: originalDay, expectedCafeId: id });
  await assert.rejects(store.cancelPlan({ id: planId, date: originalDay, cafeId: id }), /plan has changed/);
  const plan = store.state.plans.find(p => p.id === planId);
  await store.cancelPlan(plan);
  await store.cancelPlan(plan);
  assert.ok(!store.state.plans.some(p => p.id === planId));
  assert.equal(store.state.visits.find(v => v.id === past).cafeId, id);
  await store.setCafeArchived(id, false);
  assert.ok(await store.setPlan({ date: movedDay, cafeId: id }));
});

test('planning, saving once, correcting a visit, and keeping separate notes', async () => {
  const date = todayNY();
  const before = store.state.visits.length;
  const cafeId = await store.saveCafe({
    name: 'Fictional café for tests', mapsUrl: 'https://maps.apple/p/example', hours: {},
  });
  const planId = await store.setPlan({ date, cafeId: 'little-linden' });
  store.switchRole('runner');
  await assert.rejects(store.setPlan({ date, cafeId }), /already a plan/);
  const edit = { date, cafeId, id: planId, expectedDay: date, expectedCafeId: 'little-linden' };
  assert.equal(await store.setPlan(edit), planId);
  assert.equal(await store.setPlan(edit), planId);
  await assert.rejects(store.setPlan({ ...edit, cafeId: 'little-linden' }), /plan has changed/);
  const stale = { date, planId, cafeId, expectedDay: date, expectedCafeId: 'little-linden' };
  await assert.rejects(store.saveVisit(stale), /plan has changed/);
  await assert.rejects(store.saveVisit({ ...stale, expectedDay: '1999-02-03', expectedCafeId: cafeId }), /plan has changed/);
  assert.equal(store.state.plans.filter(p => p.date === date).length, 1);
  assert.equal(store.state.visits.length, before);
  assert.deepEqual(store.state.memberNames, { runner: 'Alex', writer: 'Sam' });
  for (const person of ['writer', 'runner']) {
    store.switchRole(person);
    assert.match((await store.nudge(planId, 'meet')).text, /^Meet me back at /);
    assert.match((await store.nudge(planId, 'heading')).text, /^Heading back to /);
    await assert.rejects(store.nudge(planId, 'reading'), /Choose a morning nudge/);
  }
  assert.match((await store.nudge(planId)).text, /^Heading back to /);
  navigator.onLine = false;
  assert.match((await store.nudge(planId)).message, /offline.*Messages/);
  navigator.onLine = true;
  const input = { date, planId, cafeId };
  const visitId = await store.saveVisit({ ...input, note: 'A sample runner line.' });
  store.switchRole('writer');
  assert.equal(await store.saveVisit({ ...input, note: 'A sample writer line.' }), visitId);
  assert.equal(store.state.visits.length, before + 1);
  await store.saveVisit({ id: visitId, date: '2000-01-04', place: 'A fictional Village walk' });
  const visit = store.state.visits.find(v => v.id === visitId);
  assert.equal(visit.cafeId, null);
  assert.equal(visit.date, '2000-01-04');
  assert.deepEqual(visit.notes, { runner: 'A sample runner line.', writer: 'A sample writer line.' });
  await store.saveNote(visitId, '');
  assert.deepEqual(store.state.visits.find(v => v.id === visitId).notes, { runner: 'A sample runner line.' });
  await assert.rejects(store.nudge(planId), /active morning/);
  await assert.rejects(store.setPlan({ date, cafeId }), /saved/);

  navigator.onLine = false;
  fakeWindow.dispatchEvent(new Event('offline'));
  assert.equal(store.state.online, false);
  assert.equal(store.state.visits.length, before + 1);
  await assert.rejects(store.saveNote(visitId, 'offline'), /Connect to the internet/);
});

test('creating an existing morning cannot remove a note or change its gift status', async t => {
  const online = navigator.onLine;
  t.after(() => { navigator.onLine = online; });
  navigator.onLine = true;
  const details = { date: '2001-01-01', cafeId: store.state.cafes[0].id };
  const id = await store.saveVisit({ ...details, note: 'Keep this one.', featured: true });
  const current = () => store.state.visits.find(v => v.id === id);
  assert.equal(await store.saveVisit({ ...details, note: ' ', featured: false }), id);
  assert.equal(current().featured, true);
  assert.equal(current().notes.writer, 'Keep this one.');
  await assert.rejects(store.saveVisit({ ...details, note: 'Conflict' }), /already added a note/);
  assert.equal(await store.saveVisit({ ...details, note: 'Keep this one.' }), id);
  store.switchRole('runner');
  assert.equal(await store.saveVisit({ ...details, note: 'Another perspective.' }), id);
  store.switchRole('writer');
  assert.deepEqual(current().notes, { writer: 'Keep this one.', runner: 'Another perspective.' });
  await store.saveVisit({ id, ...details, note: '', featured: false });
  assert.deepEqual(current().notes, { runner: 'Another perspective.' });
  assert.equal(current().featured, false);
  assert.equal(await store.saveVisit({ ...details, featured: true }), id);
  assert.equal(current().featured, false);
});

test('sharing creates a Messages draft and respects native share-sheet cancellation', async () => {
  const text = 'Meet me back ☕';
  assert.equal(messagesUrl(text), 'sms:&body=' + encodeURIComponent(text));
  let payload;
  navigator.share = async value => { payload = value; };
  assert.equal(await shareNudge(text), 'shared');
  assert.deepEqual(payload, { text });
  navigator.share = async () => { throw new DOMException('Dismissed', 'AbortError'); };
  assert.equal(await shareNudge(text), 'cancelled');
});

test('private names refresh from membership, and each account sends either nudge', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config };
  t.after(() => Object.assign(config, original));
  Object.assign(config, { supabaseUrl: 'https://api.example.test', supabaseKey: 'test-key', vapidPublicKey: 'test-public' });
  const base = new URL('../', import.meta.url).pathname;
  const cacheKey = 'our-usual:' + base + ':' + config.supabaseUrl + ':';
  const useAccount = role => localStorage.setItem(cacheKey + 'auth', JSON.stringify({
    userId: role + '-id', access: role + '-access', expires: Date.now() / 1000 + 300,
  }));
  useAccount('writer');
  localStorage.setItem(cacheKey + 'private', JSON.stringify({
    user: { id: 'writer-id', role: 'writer' }, cafes: [], plans: [], visits: [],
  }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?private-names');
  await live.init();
  assert.equal(live.state.user.role, 'writer');
  assert.deepEqual(live.state.memberNames, {});

  const sent = [];
  let nudgeStatus = 'accepted';
  let membershipReads = 0, interruptWithPoll = false;
  const tables = {
    approved_members: [{ user_id: 'writer-id', role: 'writer', name: 'Sample A' }, { user_id: 'runner-id', role: 'runner', name: 'Sample B' }],
    plans: [{ id: 'current', day: todayNY(), cafe_id: 'example' }],
    cafes: [{ id: 'example', name: 'Sample café' }],
    visits: [{ id: 'past', day: '2000-01-04', place: 'Village walk' }],
    notes: [{ visit_id: 'past', user_id: 'runner-id', body: 'Sample note' }], visit_photos: [],
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/functions/v1/nudge') {
      sent.push([options.headers.Authorization, JSON.parse(options.body)]);
      return Response.json({ status: nudgeStatus });
    }
    const table = pathname.split('/').pop();
    if (table === 'approved_members') {
      membershipReads++;
      assert.ok(searchParams.get('select').split(',').includes('name'));
      if (interruptWithPoll) {
        interruptWithPoll = false;
        window.dispatchEvent(new Event('online'));
      }
    }
    return Response.json(tables[table]);
  });
  navigator.onLine = true;
  for (const person of ['writer', 'runner']) {
    useAccount(person);
    if (person === 'runner') {
      // A second tab signed in while the first tab still displays the writer.
      await assert.rejects(live.saveNote('past', 'Old tab'), /sign-in changed/);
      await assert.rejects(live.nudge('current', 'meet'), /sign-in changed/);
      assert.equal(sent.length, 0);
    }
    const readsBefore = membershipReads;
    interruptWithPoll = true;
    await live.refresh();
    assert.equal(membershipReads, readsBefore + 1);
    assert.equal(live.state.user.role, person);
    assert.deepEqual(live.state.memberNames, { writer: 'Sample A', runner: 'Sample B' });
    assert.deepEqual(live.state.visits[0].notes, { runner: 'Sample note' });
    nudgeStatus = 'accepted';
    for (const kind of ['meet', 'heading']) {
      const [first, duplicate] = await Promise.all([live.nudge('current', kind), live.nudge('current', kind)]);
      assert.equal(first.status, 'sent');
      assert.deepEqual(first, duplicate);
      assert.deepEqual(sent.pop(), ['Bearer ' + person + '-access', { plan_id: 'current', kind }]);
      assert.equal(sent.length, 0);
    }
    nudgeStatus = 'unavailable';
    const unavailable = await live.nudge('current', 'meet');
    const partner = person === 'writer' ? 'Sample B' : 'Sample A';
    assert.equal(unavailable.status, 'unavailable');
    assert.ok(unavailable.message.includes(partner));
    assert.match(unavailable.message, /can’t receive notifications.*Messages/);
    assert.deepEqual(sent.pop(), ['Bearer ' + person + '-access', { plan_id: 'current', kind: 'meet' }]);
  }
  navigator.onLine = false;
  let closed = false;
  navigator.serviceWorker = { getRegistration: async () => ({
    pushManager: { getSubscription: async () => ({ unsubscribe: async () => { throw Error('offline'); } }) },
    getNotifications: async () => [{ close() { closed = true; } }],
  }) };
  t.after(() => { delete navigator.serviceWorker; });
  await live.signOut();
  assert.equal(closed, true);
  assert.deepEqual(live.state.memberNames, {});
  assert.equal(localStorage.getItem(cacheKey + 'private'), null);
});

test('gift codes open an approved session, reject invalid credentials, and stay out of storage', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config };
  const online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://gift.example.test', supabaseKey: 'test-key' });
  navigator.onLine = true;
  const { store: live } = await import('../app/store.js?gift-codes');
  const code = '0123456789ABCDEFGHJK';
  const displayCode = 'oI23-4567 89ab-cdef-ghjk';
  const hash = createHash('sha256').update('our-usual:gift-login:v1:' + code).digest('hex');
  const cacheKey = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const messages = [];
  let available = false, passwordMatches = false, approved = true, connected = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!connected) throw Error('offline');
    const { pathname, search } = new URL(url);
    const body = options.body ? JSON.parse(options.body) : null;
    messages.push({ pathname, search, body });
    switch (pathname) {
      case '/rest/v1/rpc/gift_login_email':
        return Response.json(available ? 'gift-user@example.test' : null);
      case '/auth/v1/token':
        return passwordMatches ? Response.json({
          user: { id: 'sample-member' }, access_token: 'access', refresh_token: 'refresh', expires_in: 3600,
        }) : Response.json({ msg: 'Invalid login credentials' }, { status: 400 });
      case '/rest/v1/approved_members':
        return Response.json(approved ? [{ user_id: 'sample-member', role: 'writer', name: 'Sample' }] : []);
      default:
        return Response.json([]);
    }
  });
  const invalid = { message: 'That gift code didn’t work. Check the letters and numbers and try again.' };
  assert.equal(live.emailCodes, false);
  await assert.rejects(live.signInWithGiftCode('short'), invalid);
  await assert.rejects(live.signInWithGiftCode('U'.repeat(20)), invalid);
  assert.equal(messages.length, 0);
  await assert.rejects(live.signInWithGiftCode(displayCode), invalid);
  assert.deepEqual(messages, [{ pathname: '/rest/v1/rpc/gift_login_email', search: '', body: { p_lookup: hash } }]);
  available = true;
  await assert.rejects(live.signInWithGiftCode(displayCode), invalid);
  assert.deepEqual(messages.at(-1), {
    pathname: '/auth/v1/token', search: '?grant_type=password', body: { email: 'gift-user@example.test', password: code },
  });
  connected = false;
  await assert.rejects(live.signInWithGiftCode(displayCode), /Check your connection/);
  connected = true;
  passwordMatches = true;
  approved = false;
  await assert.rejects(live.signInWithGiftCode(displayCode), /hasn’t been invited/);
  assert.equal(localStorage.getItem(cacheKey + 'auth'), null);
  approved = true;
  await live.signInWithGiftCode(displayCode);
  assert.equal(live.state.user.id, 'sample-member');
  for (const storage of [localStorage, sessionStorage]) {
    const snapshot = JSON.stringify([...storage.values.entries()]);
    for (const value of [code, hash, displayCode, 'gift-user@example.test']) assert.ok(!snapshot.includes(value));
  }
  await live.signOut();
  assert.equal(live.state.user, null);
  assert.equal(localStorage.getItem(cacheKey + 'auth'), null);
  assert.equal(localStorage.getItem(cacheKey + 'private'), null);
});

test('a shared date collision explains how to change the existing plan or visit', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://date-conflict.example.test', supabaseKey: 'test-key' });
  const cacheKey = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const user = { id: 'sample-member', role: 'writer' };
  localStorage.setItem(cacheKey + 'auth', JSON.stringify({ userId: user.id, access: 'test-access', expires: Date.now() / 1000 + 3600 }));
  localStorage.setItem(cacheKey + 'private', JSON.stringify({ user, cafes: [{ id: 'a', name: 'Fictional café' }], plans: [], visits: [] }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?date-conflict');
  await live.init();
  navigator.onLine = true;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(new URL(url).pathname);
    if (url.endsWith('/save_visit_checked')) {
      const body = JSON.parse(options.body);
      assert.equal(body.p_day, '1998-03-05');
      assert.equal(body.p_cafe_id, 'a');
      assert.equal(body.p_expected_day, date);
      assert.equal(body.p_expected_cafe_id, 'original-cafe');
      return Response.json({ code: '22023', message: 'The plan has changed. Reopen it before saving.' }, { status: 400 });
    }
    return Response.json({ code: '23505', message: 'duplicate key value violates unique constraint' }, { status: 409 });
  });
  const date = todayNY();
  await assert.rejects(live.setPlan({ id: 'existing-plan', date, cafeId: 'a', expectedDay: date, expectedCafeId: 'b' }), /already a plan for this date/);
  await assert.rejects(live.saveVisit({ id: 'existing-visit', date, cafeId: 'a' }), /already saved.*Our mornings/);
  await assert.rejects(live.saveVisit({ planId: 'existing-plan', date: '1998-03-05', cafeId: 'a',
    expectedDay: date, expectedCafeId: 'original-cafe' }), /plan has changed/);
  assert.deepEqual(calls, ['/rest/v1/rpc/set_plan_checked', '/rest/v1/rpc/save_visit', '/rest/v1/rpc/save_visit_checked']);
});

test('a retried café draft recovers the original insert after a lost response', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://draft.example.test', supabaseKey: 'test-key' });
  const key = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const user = { id: 'member', role: 'writer' };
  localStorage.setItem(key + 'auth', JSON.stringify({ userId: user.id, access: 'test', expires: Date.now() / 1000 + 3600 }));
  localStorage.setItem(key + 'private', JSON.stringify({ user, cafes: [], plans: [], visits: [] }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?draft-recovery');
  await live.init();
  navigator.onLine = true;
  const draft = { draftId: crypto.randomUUID(), name: 'Fictional branch', hours: { sun: '09:00', tue: '08:00' } };
  let inserted;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname } = new URL(url);
    if (pathname.endsWith('/cafes') && options.method === 'POST') {
      const body = JSON.parse(options.body);
      assert.match(options.headers.Prefer, /resolution=ignore-duplicates/);
      assert.equal(body.id, draft.draftId);
      if (!inserted) {
        inserted = { ...body, is_archived: false };
        throw Error('connection lost after commit');
      }
      return Response.json([]);
    }
    if (pathname.endsWith('/cafes')) return Response.json([inserted]);
    if (pathname.endsWith('/approved_members')) return Response.json([{ user_id: user.id, role: user.role, name: 'Sample' }]);
    return Response.json([]);
  });
  await assert.rejects(live.saveCafe(draft));
  assert.equal(await live.saveCafe(draft), draft.draftId);
  assert.equal(live.state.cafes.length, 1);
  await assert.rejects(live.saveCafe({ ...draft, name: 'Someone else’s edit' }), /already added/);
  assert.equal(inserted.name, draft.name);
});

test('confirmed cleanup survives a failed refresh and offline reopening', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://cleanup.example.test', supabaseKey: 'test-key' });
  const key = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const user = { id: 'sample', role: 'writer' };
  const plan = { id: 'plan', date: todayNY(), cafeId: 'cafe' };
  localStorage.setItem(key + 'auth', JSON.stringify({ userId: user.id, access: 'test', expires: Date.now() / 1000 + 3600 }));
  localStorage.setItem(key + 'private', JSON.stringify({ user, cafes: [{ id: 'cafe' }], plans: [plan], visits: [] }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?cleanup');
  await live.init();
  navigator.onLine = true;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname } = new URL(url);
    if (pathname.startsWith('/rest/v1/rpc/')) {
      calls.push([pathname.split('/').pop(), JSON.parse(options.body)]);
      return new Response(null, { status: 204 });
    }
    throw Error('connection dropped');
  });
  await live.cancelPlan(plan);
  await live.setCafeArchived(plan.cafeId, true);
  assert.deepEqual(calls, [
    ['cancel_plan', { p_id: plan.id, p_day: plan.date, p_cafe_id: plan.cafeId }],
    ['set_cafe_archived', { p_id: plan.cafeId, p_archived: true }],
  ]);
  assert.deepEqual(live.state.plans, []);
  assert.equal(live.state.cafes[0].archived, true);
  navigator.onLine = false;
  const { store: reopened } = await import('../app/store.js?cleanup-reopened');
  await reopened.init();
  assert.deepEqual(reopened.state.plans, []);
  assert.equal(reopened.state.cafes[0].archived, true);
});

test('acknowledged café, plan, visit and note saves survive a dropped list refresh', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://confirmed.example.test', supabaseKey: 'test-key' });
  const key = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const user = { id: 'sample', role: 'writer' }, date = todayNY();
  const earlier = { id: 'earlier', date: '1999-01-01', cafeId: null, place: 'Sample walk',
    planId: null, featured: true, notes: { runner: 'Partner note' } };
  localStorage.setItem(key + 'auth', JSON.stringify({ userId: user.id, access: 'test', expires: Date.now() / 1000 + 3600 }));
  localStorage.setItem(key + 'private', JSON.stringify({ user, cafes: [], plans: [], visits: [earlier] }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?confirmed-writes');
  await live.init();
  navigator.onLine = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/cafes') && options.method === 'POST') {
      return Response.json([{ ...JSON.parse(options.body), id: 'sample-cafe', is_archived: false }]);
    }
    if (path.endsWith('/set_plan')) return Response.json({ id: 'plan', day: date, cafe_id: 'sample-cafe' });
    if (path.endsWith('/save_visit_checked')) {
      const body = JSON.parse(options.body);
      assert.equal(body.p_expected_day, date);
      assert.equal(body.p_expected_cafe_id, 'sample-cafe');
      if (body.p_note !== 'New note') {
        assert.equal(body.p_note, null);
        assert.equal(body.p_featured, null);
      }
      return Response.json({ id: 'visit', day: date, cafe_id: 'sample-cafe',
        place: 'Sample café', plan_id: 'plan', featured: true });
    }
    if (path.endsWith('/save_note')) return new Response(null, { status: 204 });
    throw Error('List refresh cannot connect.');
  });
  const cafeId = await live.saveCafe({ name: 'Sample café' });
  assert.equal(live.state.cafes[0]?.id, cafeId);
  const planId = await live.setPlan({ date, cafeId });
  assert.equal(live.state.plans[0]?.id, planId);
  const visitId = await live.saveVisit({ date, cafeId, planId, featured: true, note: 'New note' });
  assert.equal(await live.saveVisit({ date, cafeId, planId, featured: false, note: '' }), visitId);
  assert.deepEqual(live.state.visits.map(v => [v.id, v.featured]), [[visitId, true], ['earlier', false]]);
  assert.equal(live.state.visits[0].notes.writer, 'New note');
  await live.saveNote('earlier', 'Second note');
  assert.deepEqual(live.state.visits[1].notes, { runner: 'Partner note', writer: 'Second note' });
  navigator.onLine = false;
  const { store: reopened } = await import('../app/store.js?confirmed-writes-offline');
  await reopened.init();
  assert.deepEqual(reopened.state.visits, live.state.visits);
});

test('a full cache never undoes a confirmed save or hides freshly loaded records', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://quota.example.test', supabaseKey: 'test-key' });
  const key = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const user = { id: 'account', role: 'writer' };
  localStorage.setItem(key + 'auth', JSON.stringify({ userId: user.id, access: 'test', expires: Date.now() / 1000 + 3600 }));
  localStorage.setItem(key + 'private', JSON.stringify({ user, cafes: [], plans: [], visits: [{ id: 'v', notes: { writer: 'old' } }] }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?quota');
  await live.init();
  let full = true, serverNote = 'old';
  const put = localStorage.setItem.bind(localStorage);
  t.mock.method(localStorage, 'setItem', (k, v) => {
    if (full && k === key + 'private') throw new DOMException('Full', 'QuotaExceededError');
    put(k, v);
  });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    if (path.endsWith('/save_note')) {
      serverNote = JSON.parse(options.body).p_body;
      return new Response(null, { status: 204 });
    }
    if (path.endsWith('/approved_members')) return Response.json([{ user_id: user.id, role: user.role }]);
    if (path.endsWith('/visits')) return Response.json([{ id: 'v', place: 'Sample café', day: '2001-01-02' }]);
    if (path.endsWith('/notes')) return Response.json([{ visit_id: 'v', user_id: user.id, body: serverNote }]);
    return Response.json([]);
  });
  navigator.onLine = true;
  for (const note of ['first', 'second']) {
    await live.saveNote('v', note);
    assert.equal(serverNote, note);
    assert.equal(live.state.visits[0].notes.writer, note);
    assert.match(live.state.error, /Offline reading is unavailable/);
    assert.equal(localStorage.getItem(key + 'private'), null);
  }
  navigator.onLine = false;
  window.dispatchEvent(new Event('pageshow'));
  assert.equal(live.state.visits[0].notes.writer, 'second');
  navigator.onLine = true;
  serverNote = 'updated elsewhere';
  await live.refresh();
  assert.equal(live.state.visits[0].notes.writer, serverNote);
  full = false;
  await live.refresh();
  assert.equal(live.state.error, '');
  assert.equal(JSON.parse(localStorage.getItem(key + 'private')).visits[0].notes.writer, serverNote);
});

test('sign-out invalidates a delayed sign-in and reports failed private cache cleanup', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; delete globalThis.indexedDB; });
  Object.assign(config, { supabaseUrl: 'https://session.example.test', supabaseKey: 'test-key' });
  const key = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  navigator.onLine = true;
  const { store: live } = await import('../app/store.js?delayed-session');
  await live.init();
  globalThis.indexedDB = { open() { throw Error('Storage unavailable'); } };
  let answer;
  t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { answer = resolve; }));
  const signIn = live.signIn('fixture@example.test', 'fixture');
  await live.signOut();
  assert.match(live.state.error, /clear all offline data/);
  answer(Response.json({ user: { id: 'account' }, access_token: 'fixture', expires_in: 3600 }));
  await assert.rejects(signIn, /sign-in changed/);
  assert.equal(live.state.user, null);
  assert.equal(localStorage.getItem(key + 'auth'), null);
});

test('push needs local consent and a delayed registration cannot outlive offline sign-out', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => {
    Object.assign(config, original); navigator.onLine = online;
    delete navigator.serviceWorker; delete navigator.standalone; delete globalThis.Notification;
    delete globalThis.indexedDB;
  });
  Object.assign(config, { supabaseUrl: 'https://opt-in.example.test', supabaseKey: 'test-key', vapidPublicKey: 'YWJj' });
  const key = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const user = { id: 'account', role: 'writer' };
  localStorage.setItem(key + 'auth', JSON.stringify({ userId: user.id, access: 'test', expires: Date.now() / 1000 + 3600 }));
  localStorage.setItem(key + 'private', JSON.stringify({ user, cafes: [], plans: [], visits: [] }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?delayed-opt-in');
  await live.init();
  navigator.onLine = navigator.standalone = true;
  window.PushManager = {};
  window.Notification = globalThis.Notification = { permission: 'granted', requestPermission: async () => 'granted' };
  const sub = { endpoint: 'https://push.example.test/fixture', toJSON: () => ({}), unsubscribe: async () => false };
  navigator.serviceWorker = { getRegistration: async () => ({ active: {}, pushManager: { getSubscription: async () => sub } }) };
  const started = Promise.withResolvers(), response = Promise.withResolvers(), calls = [];
  let delayed = false;
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(new URL(url).pathname.split('/').pop());
    if (!delayed) return new Response(null, { status: 204 });
    assert.ok(url.endsWith('/register_push'));
    started.resolve();
    return response.promise;
  });
  await assert.rejects(live.enablePush(), /save notification settings/);
  assert.deepEqual(calls, ['register_push', 'unregister_push']);
  assert.equal(localStorage.getItem(key + 'pushOwner'), null);
  assert.equal(live.pushStatus(), 'available');
  const markers = new Map();
  globalThis.indexedDB = { open() {
    const request = { result: {
      close() {},
      transaction() {
        const tx = { objectStore: () => ({
          put: (value, name) => markers.set(name, value),
          delete: name => markers.delete(name),
          clear: () => ({ result: undefined }),
        }) };
        queueMicrotask(() => tx.oncomplete());
        return tx;
      },
    } };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  await live.enablePush();
  assert.equal(live.pushStatus(), 'enabled');
  assert.equal(JSON.parse(localStorage.getItem(key + 'pushOwner')), user.id);
  assert.equal(markers.get('endpoint').byteLength, 32);
  delayed = true;
  const enabling = live.enablePush();
  await started.promise;
  navigator.onLine = false;
  await live.signOut();
  response.resolve(new Response(null, { status: 204 }));
  await assert.rejects(enabling, /sign-in changed/);
  assert.equal(markers.size, 0);
  assert.equal(localStorage.getItem(key + 'pushOwner'), null);
  assert.equal(live.pushStatus(), 'available');
});

test('both members can add a private photo, retry one upload, and remove only their own', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://photos.example.test', supabaseKey: 'public-test' });
  const key = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const member = role => {
    const uid = 'person-' + role;
    localStorage.setItem(key + 'auth', JSON.stringify({ userId: uid, access: uid, expires: Date.now() / 1000 + 3600 }));
    return uid;
  };
  const writer = member('writer'), visitId = crypto.randomUUID();
  const runner = 'person-runner';
  const serverPhotos = new Map(), downloaded = [];
  let loseAcknowledgment = true;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    const userId = options.headers.Authorization?.slice('Bearer '.length);
    if (pathname.startsWith('/storage/')) {
      assert.equal(options.cache, 'no-store');
      assert.ok([writer, runner].includes(userId));
      const path = pathname.split('morning-photos/')[1];
      if (options.method === 'POST') {
        assert.equal(options.headers['Content-Type'], 'image/jpeg');
        assert.equal(options.headers['x-upsert'], 'false');
        assert.ok(path.startsWith(visitId + '/' + userId + '/'));
        if (serverPhotos.has(path)) return Response.json({ error: 'Duplicate' }, { status: 400 });
        serverPhotos.set(path, { blob: options.body, row: {
          id: path.split('/').pop().slice(0, -4), visit_id: visitId, user_id: userId, created_at: new Date().toISOString(),
        } });
        if (loseAcknowledgment) { loseAcknowledgment = false; throw Error('lost response'); }
        return Response.json({ Key: path });
      }
      if (options.method === 'DELETE') {
        const [name] = JSON.parse(options.body).prefixes;
        assert.equal(serverPhotos.get(name).row.user_id, userId);
        serverPhotos.delete(name);
        return Response.json([{ name }]);
      }
      assert.ok(pathname.includes('/authenticated/'));
      downloaded.push([userId, path]);
      return new Response(serverPhotos.get(path).blob);
    }
    if (pathname.endsWith('/approved_members')) return Response.json([
      { user_id: writer, role: 'writer' }, { user_id: runner, role: 'runner' },
    ]);
    if (pathname.endsWith('/visits')) return Response.json([{ id: visitId, day: '2000-01-04', place: 'Fictional café' }]);
    if (pathname.endsWith('/visit_photos')) {
      let items = [...serverPhotos.values()].map(p => p.row);
      for (const field of ['visit_id', 'user_id', 'id']) {
        const filter = searchParams.get(field);
        if (filter) items = items.filter(row => row[field] === filter.slice(3));
      }
      return Response.json(items);
    }
    return Response.json([]);
  });
  navigator.onLine = true;
  const { store: live } = await import('../app/store.js?photos');
  await live.init();
  const id = crypto.randomUUID();
  const bytes = new Blob(['fictional JPEG fixture'], { type: 'image/jpeg' });
  await assert.rejects(live.addPhoto(visitId, new Blob(['svg'], { type: 'image/svg+xml' })), /JPEG/);
  await assert.rejects(live.addPhoto(visitId, bytes, id), /reach/);
  await live.addPhoto(visitId, bytes, id);
  assert.equal(live.state.visits[0].photos.length, 1);
  assert.equal(live.state.visits[0].photos[0].userId, writer);
  member('runner');
  await assert.rejects(live.loadPhoto(visitId, id), /sign-in changed/);
  await live.refresh();
  assert.equal(await (await live.loadPhoto(visitId, id)).text(), await bytes.text());
  assert.equal(downloaded[0][0], runner);
  await assert.rejects(live.removePhoto(visitId, id), /person who added/);
  const ownId = await live.addPhoto(visitId, bytes);
  assert.deepEqual(live.state.visits[0].photos.map(p => p.id), [id, ownId]);
  navigator.onLine = false;
  await assert.rejects(live.removePhoto(visitId, ownId), /Connect/);
  navigator.onLine = true;
  await live.removePhoto(visitId, ownId);
  assert.deepEqual(live.state.visits[0].photos.map(p => p.id), [id]);
  assert.equal(serverPhotos.size, 1);
  assert.ok(!localStorage.getItem(key + 'private').includes('fixture'));
});

test('deleting a demo morning removes its notes and its plans while preserving other visits and cafés', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2028-01-01T15:00:00Z') });
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://delete-demo.example.test', supabaseKey: 'test' });
  navigator.onLine = true;
  const { store: demo } = await import('../app/store.js?delete-demo');
  demo.enterDemo();
  const cafeId = demo.state.cafes[0].id, date = todayNY();
  const linkedId = await demo.setPlan({ date: '2028-01-02', cafeId });
  const atDate = await demo.setPlan({ date, cafeId });
  await assert.rejects(demo.saveVisit({ date, cafeId, planId: linkedId }), /plan has changed/);
  t.mock.timers.tick(86400000);
  const otherVisit = await demo.saveVisit({ date: '1990-03-01', cafeId, planId: atDate });
  await assert.rejects(demo.saveVisit({ id: otherVisit, date, cafeId, planId: linkedId }), /morning has changed/);
  const target = await demo.saveVisit({ date, cafeId, planId: linkedId, note: 'Fictional first note' });
  demo.switchRole('runner');
  await demo.saveNote(target, 'Fictional second note');
  const snapshot = demo.state.visits.find(v => v.id === target);
  assert.equal(Object.keys(snapshot.notes).length, 2);
  await assert.rejects(demo.deleteVisit(target, { ...snapshot, date: '1998-01-01' }), /has changed/);
  await demo.deleteVisit(target, snapshot);
  await demo.deleteVisit(target, snapshot);
  assert.equal(demo.state.visits.some(v => v.id === target), false);
  assert.equal(demo.state.plans.some(p => p.id === linkedId), false);
  assert.ok(demo.state.plans.some(p => p.id === atDate));
  assert.ok(demo.state.visits.some(v => v.id === otherVisit));
  assert.ok(demo.state.cafes.some(c => c.id === cafeId));
});

test('shared visit deletion waits for both authors’ photo cleanup, retries a lost receipt and survives a failed refresh', async t => {
  const { config } = await import('../app/config.js');
  const original = { ...config }, online = navigator.onLine;
  t.after(() => { Object.assign(config, original); navigator.onLine = online; });
  Object.assign(config, { supabaseUrl: 'https://delete-visit.example.test', supabaseKey: 'test-key' });
  const key = 'our-usual:' + new URL('../', import.meta.url).pathname + ':' + config.supabaseUrl + ':';
  const user = { id: 'person-runner', role: 'runner' }, id = crypto.randomUUID();
  const plan = { id: 'linked', date: '2000-01-02' }, other = { id: 'other', date: '2000-01-03' };
  const visit = { id, date: '2000-01-01', place: 'Sample walk', planId: plan.id, featured: true,
    notes: { runner: 'One note', writer: 'Another note' }, photos: [] };
  const sameDay = { id: 'same-day', date: visit.date };
  const account = uid => localStorage.setItem(key + 'auth', JSON.stringify({
    userId: uid, access: uid, expires: Date.now() / 1000 + 3600,
  }));
  account(user.id);
  localStorage.setItem(key + 'private', JSON.stringify({ user, cafes: [], plans: [plan, sameDay, other], visits: [visit] }));
  navigator.onLine = false;
  const { store: live } = await import('../app/store.js?delete-live');
  await live.init();
  await assert.rejects(live.deleteVisit(id, visit), /Connect/);
  navigator.onLine = true;
  account('switched');
  await assert.rejects(live.deleteVisit(id, visit), /sign-in changed/);
  account(user.id);
  let photos = [id + '/person-runner/one.jpg', id + '/person-writer/two.jpg'];
  let storageUnavailable = true, finishCalls = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const path = new URL(url).pathname;
    assert.equal(options.headers.Authorization, 'Bearer ' + user.id);
    if (path.endsWith('/begin_delete_visit')) {
      assert.deepEqual(JSON.parse(options.body), { p_id: id, p_day: visit.date, p_place: visit.place });
      return Response.json(photos);
    }
    if (path === '/storage/v1/object/morning-photos') {
      assert.equal(options.method, 'DELETE');
      assert.deepEqual(JSON.parse(options.body), { prefixes: photos });
      if (storageUnavailable) throw Error('Storage offline');
      photos = [];
      return Response.json([]);
    }
    if (path.endsWith('/finish_delete_visit')) {
      assert.deepEqual(JSON.parse(options.body), { p_id: id });
      assert.deepEqual(photos, []);
      if (++finishCalls === 1) throw Error('Lost response after commit');
      return Response.json([]); // The other device already saw the acknowledged deletion.
    }
    throw Error('List refresh offline');
  });
  await assert.rejects(live.deleteVisit(id, visit), /confirm deletion/);
  assert.equal(finishCalls, 0);
  assert.equal(live.state.visits.length, 1);
  const pending = JSON.parse(localStorage.getItem(key + 'private')).visits[0];
  assert.equal(pending.deleting, true);
  assert.equal(pending.featured, false);
  storageUnavailable = false;
  await assert.rejects(live.deleteVisit(id, visit), /confirm deletion/);
  assert.equal(live.state.visits.length, 1);
  await live.deleteVisit(id, visit);
  navigator.onLine = false;
  const { store: reopened } = await import('../app/store.js?delete-live-offline');
  await reopened.init();
  assert.deepEqual(reopened.state.visits, []);
  assert.deepEqual(reopened.state.plans, [other]);
  assert.equal(localStorage.getItem(key + 'private').includes('Another note'), false);
});
