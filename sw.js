// The Pages packager stamps the release and its public assets into this worker.
const RELEASE = 'source';
const SHELL_FILES = ['./index.html', './manifest.webmanifest', './app/ui.js', './app/styles.css', './app/store.js', './app/graphics.js', './app/gallery.js', './app/photo.js', './app/visit-sheet.js', './app/photo-cache.js', './app/demo.js', './app/config.js', './app/register-sw.js', './assets/icon-192.png', './assets/icon-512.png', './assets/icon-180.png', './assets/icon.svg'];

const base = self.registration.scope;
const prefix = 'our-usual-shell:' + new URL(base).pathname + ':';
const name = prefix + RELEASE;
const urls = new Set(SHELL_FILES.map(file => new URL(file, base).href));
const home = new URL('index.html', base).href;
let useInstalledShellUntil = 0;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(name);
    await cache.addAll([...urls].map(url => new Request(url, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(prefix) && key !== name).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  url.search = '';
  const navigation = request.mode === 'navigate' && (url.href === base || url.href === home);
  // Only the public app shell belongs in Cache Storage. API requests pass through.
  if (!navigation && !urls.has(request.url)) return;
  event.respondWith((async () => {
    const cached = await caches.open(name).then(cache => cache.match(navigation ? home : request.url)).catch(() => undefined);
    if (cached && !navigation && Date.now() < useInstalledShellUntil) return cached;
    const controller = new AbortController();
    // Café Wi-Fi can report online while connection attempts hang. Bound the
    // wait only when a complete, already-installed copy is available.
    const timer = cached ? setTimeout(() => controller.abort(), 2000) : null;
    let response;
    try {
      response = await fetch(request, cached ? { signal: controller.signal } : undefined);
      if (response.ok) {
        if (navigation) useInstalledShellUntil = 0;
        return response;
      }
    } catch {
      // Read the already installed shell when the network is unavailable.
    } finally {
      clearTimeout(timer);
    }
    // Reuse the installed release for its dependent modules, styles and images
    // instead of incurring another network timeout for each of them.
    if (cached) useInstalledShellUntil = Date.now() + 10000;
    return cached || response || Response.error();
  })());
});

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

self.addEventListener('push', event => {
  let payload = {};
  try { payload = event.data?.json() || {}; } catch { /* Unrecognized push opens home. */ }
  const planId = uuid.test(payload.planId) ? payload.planId : '';
  const copy = { meet: 'Meet me back here ☕', heading: 'Heading back.' };
  event.waitUntil(self.registration.showNotification('Our Usual', {
    body: copy[payload.kind] || 'A nudge for your morning.',
    icon: new URL('assets/icon-192.png', base).href,
    tag: planId ? 'our-usual-' + planId + '-' + payload.kind : 'our-usual',
    data: { planId }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const target = new URL(base);
  const planId = event.notification.data?.planId;
  if (uuid.test(planId)) target.searchParams.set('plan', planId);
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const window = windows.find(client => {
      const opened = new URL(client.url);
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
