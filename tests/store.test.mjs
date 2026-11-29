// Run with node --test tests/store.test.mjs. All records exist only in this process.
import { test } from 'node:test';
import assert from 'node:assert/strict';

class MemoryStorage {
  constructor() { this.values = new Map(); }
  getItem(key) { return this.values.get(key) ?? null; }
  setItem(key, value) { this.values.set(key, String(value)); }
  removeItem(key) { this.values.delete(key); }
}

const fakeWindow = new EventTarget();
fakeWindow.setInterval = () => {};
fakeWindow.matchMedia = () => ({ matches: false });
Object.assign(globalThis, {
  localStorage: new MemoryStorage(), sessionStorage: new MemoryStorage(),
  location: new URL('https://example.test/our_usual/'), document: new EventTarget(),
  window: fakeWindow,
});
Object.defineProperty(globalThis, 'navigator', {
  value: { onLine: true, userAgent: 'iPhone', platform: 'iPhone' }, configurable: true,
});

const { store, todayNY, openingTime, messagesUrl, shareNudge } = await import('../app/store.js');
await store.init();

test('weekday hours, unknown hours and New York dates across the spring DST change', () => {
  const cafe = { hours: { mon: '06:45', sat: '13:00' } };
  assert.equal(openingTime(cafe, '2026-03-09'), '6:45 AM');
  assert.equal(openingTime(cafe, '2026-03-07'), '1:00 PM');
  assert.equal(openingTime(cafe, '2026-03-08'), null);
  assert.equal(todayNY(new Date('2026-03-09T03:59:59Z')), '2026-03-08');
  assert.equal(todayNY(new Date('2026-03-09T04:00:00Z')), '2026-03-09');
});

test('planning, saving once, correcting a visit, and keeping separate notes', async () => {
  const date = todayNY();
  const before = store.state.visits.length;
  const cafeId = await store.saveCafe({
    name: 'Fictional café for tests', mapsUrl: 'https://maps.apple/p/example', hours: {},
  });
  const planId = await store.setPlan({ date, cafeId: 'little-linden' });
  store.switchRole('runner');
  assert.equal(await store.setPlan({ date, cafeId }), planId);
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
  let membershipReads = 0, interruptWithPoll = false;
  const tables = {
    approved_members: [{ user_id: 'writer-id', role: 'writer', name: 'Sample A' }, { user_id: 'runner-id', role: 'runner', name: 'Sample B' }],
    plans: [{ id: 'current', day: todayNY(), cafe_id: 'example' }],
    cafes: [{ id: 'example', name: 'Sample café' }],
    visits: [{ id: 'past', day: '2000-01-04', place: 'Village walk' }],
    notes: [{ visit_id: 'past', user_id: 'runner-id', body: 'Sample note' }],
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === '/functions/v1/nudge') {
      sent.push([options.headers.Authorization, JSON.parse(options.body)]);
      return Response.json({ status: 'accepted' });
    }
    const table = pathname.split('/').pop();
    if (table === 'approved_members') {
      membershipReads++;
      assert.ok(searchParams.get('select').split(',').includes('name'));
      if (interruptWithPoll) {
        interruptWithPoll = false;
        fakeWindow.dispatchEvent(new Event('online'));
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
    for (const kind of ['meet', 'heading']) {
      const [first, duplicate] = await Promise.all([live.nudge('current', kind), live.nudge('current', kind)]);
      assert.equal(first.status, 'sent');
      assert.deepEqual(first, duplicate);
      assert.deepEqual(sent.pop(), ['Bearer ' + person + '-access', { plan_id: 'current', kind }]);
      assert.equal(sent.length, 0);
    }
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
