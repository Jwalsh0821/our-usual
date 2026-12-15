import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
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
  const policy = (await readFile(join(output, 'index.html'), 'utf8')).match(/Content-Security-Policy" content="([^"]+)/)[1];
  assert.match(policy, /connect-src 'self' https:\/\/example\.supabase\.co;/);
  assert.match(policy, /form-action 'none';/);
  assert.match(policy, /script-src 'self';/);
  assert.doesNotMatch(policy, /unsafe-|\*/);
  const artwork = await readFile(join(output, 'assets/icon-180.png'));
  const revision = createHash('sha256').update(artwork).digest('hex').slice(0, 12);
  const touchIcon = `assets/icon-180-${revision}.png`;
  const html = await readFile(join(output, 'index.html'), 'utf8');
  assert.ok(html.includes(`rel="apple-touch-icon" sizes="180x180" href="./${touchIcon}"`));
  assert.deepEqual(await readFile(join(output, touchIcon)), artwork);
  const worker = await readFile(join(output, 'sw.js'), 'utf8');
  const paths = JSON.parse(worker.match(/^const SHELL_FILES = (.*);$/m)[1]);
  const integrity = JSON.parse(worker.match(/^const INTEGRITY = (.*);$/m)[1]);
  assert.ok(paths.includes('./' + touchIcon));
  assert.ok(paths.includes('./app/push-consent.js'));
  assert.deepEqual(Object.keys(integrity), paths);
  for (const path of paths) {
    const contents = await readFile(join(output, path));
    assert.equal(integrity[path], 'sha256-' + createHash('sha256').update(contents).digest('base64'));
  }
});


test('a stray photo or script is excluded and a symlink in the public inventory stops deployment', () => {
  const result = spawnSync('python3', ['-B', '-c', `
import shutil, sys, tempfile
from pathlib import Path
sys.path.insert(0, str(Path(sys.argv[1]).parent))
import pages
with tempfile.TemporaryDirectory() as folder:
    tmp = Path(folder).resolve()
    for name in pages.PUBLIC:
        (tmp/name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(pages.ROOT/name, tmp/name)
    pages.ROOT = tmp
    for file in ['assets/sample.jpeg', 'app/unrelated.js', 'assets/private.png']:
        (tmp/file).write_text('fixture')
        assert file not in pages.inventory()
    (tmp/'assets/icon.svg').unlink()
    (tmp/'assets/icon.svg').symlink_to(tmp/'assets/private.png')
    try: pages.inventory()
    except ValueError: pass
    else: raise AssertionError('packaged a symlink')
`, script], {encoding: 'utf8', env: {PATH:process.env.PATH}});
  assert.equal(result.status, 0, result.stderr);
});
