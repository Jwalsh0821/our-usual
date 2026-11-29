import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/pages.py', import.meta.url));

function build(output, live, config = {}) {
  const args = [script, 'build', '--output', output];
  if (live) args.push('--require-live');
  return spawnSync('python3', args, {
    encoding: 'utf8',
    env: { ...process.env, SUPABASE_URL: '', SUPABASE_PUBLISHABLE_KEY: '', VAPID_PUBLIC_KEY: '', ...config },
  });
}

test('the local demo builds without credentials and a private release requires both public settings', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'our-usual-pages-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const demo = build(join(folder, 'demo'), false);
  assert.equal(demo.status, 0, demo.stderr);
  const output = join(folder, 'gift');
  const url = { SUPABASE_URL: 'https://example.supabase.co' };
  const key = { SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_example' };
  for (const config of [{}, url, key, { ...url, SUPABASE_PUBLISHABLE_KEY: 'sb_secret_example' }]) {
    assert.notEqual(build(output, true, config).status, 0);
  }
  const release = build(output, true, { ...url, ...key });
  assert.equal(release.status, 0, release.stderr);
  assert.deepEqual((await readdir(output)).sort(), ['app', 'assets', 'index.html', 'manifest.webmanifest', 'sw.js']);
  const published = await readFile(join(output, 'app/config.js'), 'utf8');
  assert.match(published, /sb_publishable_example/);
  assert.match(published, /"vapidPublicKey": ""/);
});
