import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const source = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
const scope = 'https://gift.example/projects/our-usual/';
const planId = '9b372ad4-f030-4f5c-8246-c83bfb101335';

function harness(fetcher = async () => { throw Error('offline'); }) {
  const events = {};
  const calls = [];
  const cache = {
    addAll: requests => calls.push(['install', ...requests.map(r => r.url)]),
    match: url => ({ cached: url }),
  };
  const self = {
    registration: {
      scope,
      showNotification: (title, options) => calls.push(['notification', title, options]),
    },
    clients: {
      claim() {},
      matchAll: async () => [],
      openWindow: url => calls.push(['open', url]),
    },
    skipWaiting() {},
    addEventListener: (name, fn) => { events[name] = fn; },
  };
  vm.runInNewContext(source, {
    self, URL, Request, Response, AbortController, setTimeout, clearTimeout,
    caches: { open: async () => cache },
    fetch: fetcher,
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
  const [, ...urls] = worker.calls[0];
  assert.ok(urls.length > 5);
  assert.ok(urls.every(url => url.startsWith(scope)));
  assert.ok(urls.includes(scope + 'index.html'));
});

test('offline deep links serve index and private APIs pass through', async () => {
  const worker = harness();
  const navigate = url => worker.fire('fetch', { request: { method: 'GET', mode: 'navigate', url } });
  assert.equal((await navigate(scope + '?plan=' + planId)).cached, scope + 'index.html');
  assert.equal((await navigate(scope + '?demo=1')).cached, scope + 'index.html');
  assert.equal(navigate('https://db.example/rest/v1/visits'), undefined);
  assert.equal(navigate(scope + 'secret-data.json'), undefined);
  assert.equal(worker.fire('fetch', { request: { method: 'POST', url: scope } }), undefined);
});

test('a broken deployment asset falls back to the installed release and its dependencies', async () => {
  let attempts = 0;
  const worker = harness(async () => { attempts++; return new Response('Missing', { status: 404 }); });
  const asset = file => worker.fire('fetch', { request: { method: 'GET', mode: 'cors', url: scope + file } });
  assert.equal((await asset('app/ui.js')).cached, scope + 'app/ui.js');
  assert.equal((await asset('app/store.js')).cached, scope + 'app/store.js');
  assert.equal(attempts, 1);
});

test('nudges contain approved copy and open the relevant morning', async () => {
  const worker = harness();
  await worker.fire('push', { data: { json: () => ({ kind: 'heading', planId }) } });
  const [, title, options] = worker.calls[0];
  assert.equal(title, 'Our Usual');
  assert.equal(options.body, 'Heading back.');
  assert.equal(options.icon, scope + 'assets/icon-192.png');
  await worker.fire('notificationclick', { notification: { data: options.data, close() {} } });
  assert.deepEqual(worker.calls.at(-1), ['open', scope + '?plan=' + planId]);
});

test('a malformed notification opens the app home', async () => {
  const worker = harness();
  await worker.fire('notificationclick', { notification: { data: { planId: '../elsewhere' }, close() {} } });
  assert.deepEqual(worker.calls.at(-1), ['open', scope]);
});
