const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createServer } = require('node:http');
const { resolve } = require('node:path');
const { test } = require('node:test');
const { chromium, webkit, devices } = require('playwright');

// Serve a real Pages build from memory. Unlike request interception this also
// controls what the browser downloads for an installing service worker.
function demoFiles() {
  const bytes = execFileSync('python3', ['-B', '-c', [
    'from scripts.pages import inventory',
    'import json, base64',
    'print(json.dumps({k: base64.b64encode(v).decode() for k, v in inventory().items()}))',
  ].join('\n')], {
    cwd: resolve(__dirname, '../..'), env: { PATH: process.env.PATH }, maxBuffer: 8 * 1024 * 1024,
  });
  return new Map(Object.entries(JSON.parse(bytes)).map(([path, data]) => [path, Buffer.from(data, 'base64')]));
}

test('installed shell survives a bad update, opens offline and upgrades after the last tab closes', { timeout: 60000 }, async t => {
  const files = demoFiles();
  const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml',
    png: 'image/png', webp: 'image/webp', ttf: 'font/ttf', webmanifest: 'application/manifest+json' };
  let disconnected = false;
  const server = createServer((req, res) => {
    if (disconnected) return req.socket.destroy();
    const path = req.url.split('?')[0].slice('/our_usual/'.length) || 'index.html';
    if (!req.url.startsWith('/our_usual/') || !files.has(path)) return res.writeHead(404).end();
    const mime = types[path.split('.').pop()] || 'text/plain';
    res.writeHead(200, { 'Content-Type': mime, 'Cache-Control': 'no-store' }).end(files.get(path));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const base = 'http://127.0.0.1:' + server.address().port + '/our_usual/';
  const browser = process.env.TEST_WEBKIT ? await webkit.launch() : await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const context = await browser.newContext(devices['iPhone 13']);
  context.setDefaultTimeout(8000);
  async function open(tab) {
    const page = await context.newPage();
    await page.goto(base + '?demo=1#' + tab);
    await page.locator('#main:not([aria-busy])').waitFor();
    assert.equal(await page.locator('#phone-nav [aria-current="page"]').getAttribute('data-id'), tab);
    return page;
  }
  const first = await open('mornings');
  await first.waitForFunction(async () => Boolean((await navigator.serviceWorker.ready).active));
  await first.reload();
  await first.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

  // A new release announces new gallery bytes, but the server still serves the
  // old gallery. Installation must fail even with a successful HTTP status.
  const hash = value => createHash('sha256').update(value).digest('base64');
  const previous = files.get('app/gallery.js');
  const next = previous + '\ndocument.documentElement.dataset.updated = "yes";';
  const worker = files.get('sw.js').toString().replace(hash(previous), hash(next));
  const stage = (release) => {
    files.set('sw.js', worker.replace(/^const RELEASE = .*?;$/m, "const RELEASE = '" + release + "';"));
    return first.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      await registration.update();
      const installing = registration.installing;
      if (!installing) return registration.waiting ? 'installed' : 'redundant';
      return new Promise(resolve => {
        installing.onstatechange = () => resolve(installing.state);
      });
    });
  };
  assert.equal(await stage('incomplete'), 'redundant');
  disconnected = true;
  // Playwright WebKit can return an internal navigation error in emulated
  // offline mode. Drop all server connections in both engines.
  if (!process.env.TEST_WEBKIT) await context.setOffline(true);
  await first.reload();
  await first.locator('#main:not([aria-busy])').waitFor();
  for (const tab of ['mornings', 'places']) {
    const page = await open(tab);
    assert.equal(await page.evaluate(() => document.documentElement.dataset.updated), undefined);
    await page.close();
  }
  disconnected = false;
  if (!process.env.TEST_WEBKIT) await context.setOffline(false);
  files.set('app/gallery.js', next);
  assert.equal(await stage('complete'), 'installed');
  await first.close();
  disconnected = true;
  if (!process.env.TEST_WEBKIT) await context.setOffline(true);
  const updated = await open('places');
  assert.equal(await updated.evaluate(() => document.documentElement.dataset.updated), 'yes');
});
