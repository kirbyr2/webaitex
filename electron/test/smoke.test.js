// Smoke test: the desktop app's main process loads. src/main.js (the packaged
// entry) is loaded with a stub `electron` module (fixtures/load-main.js),
// which requires every module of the main process: a missing name, a broken
// import or a syntax error anywhere fails here instead of at the user's
// launch (0.2.10 crashed at start with "readCompat is not defined"). It only
// checks that the code loads and registers its startup hooks; it drives no
// window. The GitHub workflow runs it before packaging.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.join(__dirname, '..');

function load(file, env = {}) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'fixtures', 'load-main.js'), path.join(root, file)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 20000 });
  assert.equal(r.status, 0, `${file} failed to load:\n${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

test('the app loads and registers its startup hooks and channels', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-smoke-'));
  try {
    const r = load('src/main.js', { WEBAITEX_DESKTOP_CONFIG_DIR: dir });
    assert.ok(r.whenReady, 'app.whenReady');
    for (const ev of ['second-instance', 'window-all-closed', 'open-url', 'open-file', 'will-quit']) assert.ok(r.on.includes(ev), `app.on('${ev}')`);
    for (const ch of ['desktop:state', 'desktop:show-root-dialog', 'desktop:open-pdf', 'desktop:microphone-open', 'desktop:microphone-close', 'desktop:set-language', 'servers:state', 'servers:add', 'servers:connect', 'servers:check-checkout']) assert.ok(r.ipc.includes(ch), ch);
    // The page can't change the server (the menu and the server list do).
    assert.ok(!r.ipc.includes('desktop:show-server-dialog'));
    // The language goes from the app to the pages, never back.
    assert.ok(!r.ipc.includes('desktop:language'), 'no desktop:language channel');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('the preload has no server-dialog bridge and no language observer', () => {
  const src = fs.readFileSync(path.join(root, 'src/shared/preload.js'), 'utf8');
  assert.doesNotMatch(src, /showServerDialog|show-server-dialog/);
  assert.doesNotMatch(src, /'desktop:language'|MutationObserver/);
});

test('the preload and the server list page parse', () => {
  for (const f of ['src/shared/preload.js', 'src/shared/microphone-preload.js', 'src/pages/servers.js', 'src/pages/microphone.js']) {
    const r = spawnSync(process.execPath, ['--check', path.join(root, f)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${f}:\n${r.stderr}`);
  }
});

test('one app: no trace of the two former app variants in the desktop app or the web app', () => {
  // The word is assembled here so that a plain grep of electron/ and web/ finds nothing either.
  const word = new RegExp(['edi', 'tion'].join(''), 'i');
  const hits = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (['node_modules', 'out', 'build', 'dist', 'test'].includes(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|jsx|mjs|cjs|html|css|json)$/.test(e.name) && !/package-lock/.test(e.name)) {
        fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (word.test(l)) hits.push(`${path.relative(path.join(root, '..'), p)}:${i + 1}: ${l.trim()}`); });
      }
    }
  };
  walk(root);
  walk(path.join(root, '..', 'web'));
  assert.deepEqual(hits, []);
});
