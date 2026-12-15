import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { setPushConsent } from '../app/push-consent.js';

const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
const scope = new URL(new URL('../', import.meta.url).pathname, 'https://gift.example').href;
const planId = '9b372ad4-f030-4f5c-8246-c83bfb101335';
const device = { endpoint: 'https://push.example/fictional' };

function harness(overrides = {}) {
  const events = {};
  const calls = [];
  const cache = {
    addAll: requests => calls.push(['install', ...requests]),
    match: url => ({ cached: url }),
    ...overrides.cache,
  };
  const self = {
    registration: {
      scope,
      pushManager: { getSubscription: async () => overrides.subscription || device },
      showNotification: (title, options) => calls.push(['notification', title, options]),
    },
    clients: {
      matchAll: async () => overrides.windows || [],
      openWindow: url => calls.push(['open', url]),
    },
    addEventListener: (name, fn) => { events[name] = fn; },
  };
  vm.runInNewContext(overrides.source || source, {
    self, URL, Request, Response, TextEncoder, crypto, indexedDB: globalThis.indexedDB,
    caches: {
      open: async () => cache,
      keys: async () => overrides.keys || [],
      delete: key => calls.push(['delete', key]),
    },
    fetch: request => { calls.push(['network', request]); return new Response('fresh'); },
  });
  return {
    calls,
    fire(type, properties = {}) {
      let promise;
      const accept = value => { promise = value; };
      events[type]({ ...properties, waitUntil: accept, respondWith: accept });
      return promise;
    },
  };
}

test('install caches only public shell URLs within the repository', async () => {
  const worker = harness();
  await worker.fire('install');
  const [, ...requests] = worker.calls[0];
  const urls = requests.map(r => r.url);
  assert.ok(urls.length > 5);
  assert.ok(urls.every(url => url.startsWith(scope)));
  assert.ok(urls.includes(scope + 'index.html'));
  assert.ok(urls.includes(scope + 'app/push-consent.js'));
  assert.ok(requests.every(r => r.credentials === 'omit' && r.redirect === 'error'));
});

test('offline deep links serve index and private APIs pass through', async () => {
  const worker = harness();
  const navigate = url => worker.fire('fetch', { request: { method: 'GET', mode: 'navigate', url } });
  assert.equal((await navigate(scope + '?plan=' + planId)).cached, scope + 'index.html');
  assert.equal((await navigate(scope + '?demo=1')).cached, scope + 'index.html');
  assert.equal((await navigate(scope + '?demo=1#mornings')).cached, scope + 'index.html');
  assert.equal((await navigate(scope + 'index.html#places')).cached, scope + 'index.html');
  assert.equal(navigate('https://db.example/rest/v1/visits'), undefined);
  assert.equal(navigate(scope + 'secret-data.json'), undefined);
  assert.equal(navigate(scope + 'private/photo.jpg'), undefined);
  assert.equal(navigate('https://db.example/storage/v1/object/authenticated/photos/id.jpg'), undefined);
  assert.equal(worker.fire('fetch', { request: { method: 'POST', url: scope } }), undefined);
});

test('installed UI never mixes releases if a newer server disappears between imports', async () => {
  const worker = harness();
  const asset = file => worker.fire('fetch', { request: { method: 'GET', mode: 'cors', url: scope + file } });
  assert.equal((await asset('app/ui.js')).cached, scope + 'app/ui.js');
  assert.equal((await asset('app/store.js')).cached, scope + 'app/store.js');
  assert.equal((await asset('app/gallery.js')).cached, scope + 'app/gallery.js');
  assert.deepEqual(worker.calls, []);
});

test('failed integrity check keeps previous shell, cleanup waits until activation and respects scope', async () => {
  const prefix = 'our-usual-shell:' + new URL(scope).pathname + ':';
  const hash = 'sha256-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';
  const stamped = source.replace('const INTEGRITY = {};', 'const INTEGRITY = {"./index.html":"' + hash + '"};');
  const failed = harness({
    source: stamped,
    cache: { addAll: async requests => {
      assert.equal(requests.find(r => r.url === scope + 'index.html').integrity, hash);
      throw Error('Mismatched asset');
    } },
  });
  await assert.rejects(failed.fire('install'), /Mismatched asset/);
  assert.deepEqual(failed.calls, []);
  const worker = harness({ keys: [prefix + 'old', prefix + 'source', 'our-usual-shell:/another-app/:old'] });
  await worker.fire('activate');
  assert.deepEqual(worker.calls, [['delete', prefix + 'old']]);
  const missing = harness({ source: stamped, cache: { match: () => undefined } });
  await missing.fire('fetch', { request: { method: 'GET', mode: 'navigate', url: scope + '?plan=' + planId } });
  const [, recovery] = missing.calls[0];
  assert.equal(recovery.url, scope + 'index.html');
  assert.equal(recovery.integrity, hash);
});

function consentStorage(t) {
  const records = new Map();
  const database = {
    close() {},
    transaction(store) {
      assert.equal(store, 'consent');
      const tx = { objectStore: () => ({
        put: (value, key) => records.set(key, value),
        get: key => ({ result: records.get(key) }),
        delete: key => records.delete(key),
      }) };
      queueMicrotask(() => tx.oncomplete());
      return tx;
    },
  };
  globalThis.indexedDB = { open(name) {
    assert.equal(name, 'our-usual-push:' + new URL(scope).pathname);
    const request = { result: database };
    queueMicrotask(() => request.onsuccess());
    return request;
  } };
  t.after(() => { delete globalThis.indexedDB; });
  return records;
}

test('nudges contain approved copy and open the relevant morning', async t => {
  const records = consentStorage(t);
  assert.equal(await setPushConsent(device), true);
  assert.equal(records.get('endpoint').byteLength, 32);
  const worker = harness();
  await worker.fire('push', { data: { json: () => ({ kind: 'heading', planId }) } });
  const [, title, options] = worker.calls[0];
  assert.equal(title, 'Our Usual');
  assert.equal(options.body, 'Heading back.');
  assert.equal(options.icon, scope + 'assets/icon-192.png');
  await worker.fire('notificationclick', { notification: { data: options.data, close() {} } });
  assert.deepEqual(worker.calls.at(-1), ['open', scope + '?plan=' + planId]);
});

test('offline sign-out disallows pushes from a surviving subscription even if opt-in was in flight', async t => {
  const records = consentStorage(t);
  const worker = harness();
  const push = { data: { json: () => ({ kind: 'heading', planId }) } };
  await worker.fire('push', push);
  assert.deepEqual(worker.calls, []);
  await Promise.all([setPushConsent(device), setPushConsent(null)]);
  assert.equal(records.size, 0);
  await worker.fire('push', push);
  assert.deepEqual(worker.calls, []);
  assert.equal(await setPushConsent(device, () => false), false);
  assert.equal(records.size, 0);
  await setPushConsent({ endpoint: device.endpoint + '-new' });
  await worker.fire('push', push);
  assert.deepEqual(worker.calls, []);
  await worker.fire('notificationclick', { notification: { data: { planId }, close() {} } });
  assert.deepEqual(worker.calls, [['open', scope]]);
});

test('notification opens an existing private tab on a fragment without replacing the demo', async t => {
  consentStorage(t);
  await setPushConsent(device);
  let focused = '';
  const windows = ['?demo=1#places', '#mornings'].map(suffix => ({
    url: scope + suffix,
    navigate: target => ({ focus() { focused = [suffix, target]; } }),
  }));
  const worker = harness({ windows });
  await worker.fire('notificationclick', { notification: { data: { planId }, close() {} } });
  assert.deepEqual(focused, ['#mornings', scope + '?plan=' + planId]);
});

test('a malformed notification opens the app home', async () => {
  const worker = harness();
  await worker.fire('notificationclick', { notification: { data: { planId: '../elsewhere' }, close() {} } });
  assert.deepEqual(worker.calls.at(-1), ['open', scope]);
});
