// The Pages packager stamps the release and its public assets into this worker.
const RELEASE = 'source';
const SHELL_FILES = ['./index.html', './manifest.webmanifest', './app/ui.js', './app/styles.css', './app/store.js', './app/graphics.js', './app/gallery.js', './app/photo.js', './app/visit-sheet.js', './app/photo-cache.js', './app/push-consent.js', './app/demo.js', './app/config.js', './app/register-sw.js', './assets/icon-192.png', './assets/icon-512.png', './assets/icon-180.png', './assets/icon.svg', './assets/bear-postmark.svg', './assets/village-cafe.webp', './assets/fonts/baskervville-italic.ttf', './assets/fonts/baskervville-medium.ttf', './assets/fonts/dm-sans-semibold.ttf', './assets/fonts/dm-sans.ttf'];
const INTEGRITY = {};

const base = self.registration.scope;
const prefix = 'our-usual-shell:' + new URL(base).pathname + ':';
const name = prefix + RELEASE;
const urls = new Map(SHELL_FILES.map(file => [new URL(file, base).href, INTEGRITY[file] || '']));
const home = new URL('index.html', base).href;
function assetRequest(url) {
  return new Request(url, {
    integrity: urls.get(url), cache: 'reload', mode: 'same-origin', redirect: 'error', credentials: 'omit',
  });
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    // The browser keeps serving the previous shell if any asset fails. Let
    // existing tabs close naturally so a new worker never takes over mid-import.
    await cache.addAll([...urls.keys()].map(assetRequest));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== name).map(key => caches.delete(key)));
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.hash = '';
  if (request.mode === 'navigate') url.search = '';
  const navigation = request.mode === 'navigate' && (url.href === base || url.href === home);
  const asset = navigation ? home : url.href;
  // Only the public app shell belongs in Cache Storage. API requests pass through.
  if (!urls.has(asset)) return;
  event.respondWith((async () => {
    const cached = await caches.open(name).then(cache => cache.match(asset)).catch(() => undefined);
    // A missing cache entry can only be recovered from this exact release.
    return cached || fetch(assetRequest(asset));
  })());
});

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Browser unsubscription can fail while offline. A surviving endpoint alone
// is not authorization to display the next nudge. See app/push-consent.js.
async function canNotify() {
  let db;
  try {
    const subscription = await self.registration.pushManager.getSubscription();
    if (!subscription?.endpoint) return false;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint));
    const name = 'our-usual-push:' + new URL(base).pathname;
    db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('consent');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const saved = await new Promise((resolve, reject) => {
      const transaction = db.transaction('consent');
      const request = transaction.objectStore('consent').get('endpoint');
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error);
    });
    const expected = new Uint8Array(saved);
    return expected.length === digest.byteLength &&
      new Uint8Array(digest).every((byte, i) => byte === expected[i]);
  } catch {
    return false;
  } finally {
    db?.close();
  }
}

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { /* Unrecognized push opens home. */ }
  const planId = uuid.test(payload.planId) ? payload.planId : '';
  const copy = { meet: 'Meet me back here ☕', heading: 'Heading back.' };
  event.waitUntil((async () => {
    if (!await canNotify()) return;
    await self.registration.showNotification('Our Usual', {
      body: copy[payload.kind] || 'A nudge for your morning.',
      icon: new URL('assets/icon-192.png', base).href,
      tag: planId ? 'our-usual-' + planId + '-' + payload.kind : 'our-usual',
      data: { planId }
    });
  })());
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(base);
  const planId = event.notification.data?.planId;
  event.waitUntil((async () => {
    if (uuid.test(planId) && await canNotify()) target.searchParams.set('plan', planId);
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const window = windows.find(client => {
      const opened = new URL(client.url);
      if (opened.searchParams.has('demo')) return false;
      opened.search = ''; opened.hash = '';
      return opened.href === base || opened.href === home;
    });
    if (window) {
      try {
        const next = await window.navigate(target.href);
        if (next) return next.focus();
      } catch { /* A home screen web app can reopen in a fresh window. */ }
    }
    return self.clients.openWindow(target.href);
  })());
});
