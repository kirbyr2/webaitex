// Smoke test: the desktop entry files load. Each edition's main file is
// loaded through src/main.js (the packaged entry) with a stub `electron`
// module (fixtures/load-main.js), which requires every module of the main
// process: a missing name, a broken import or a syntax error anywhere fails
// here instead of at the user's launch (0.2.10 crashed at start with
// "readCompat is not defined"). It only checks that the code loads and
// registers its startup hooks; it drives no window.
const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

function load(file, env = {}) {
  const r = spawnSync(process.execPath, [path.join(__dirname, 'fixtures', 'load-main.js'), path.join(root, file)], { cwd: root, encoding: 'utf8', env: { ...process.env, ...env }, timeout: 20000 });
  assert.equal(r.status, 0, `${file} failed to load:\n${r.stderr}`);
  return JSON.parse(r.stdout.trim().split('\n').pop());
}

for (const edition of ['local', 'remote']) {
  test(`Electron ${edition === 'local' ? 'Local' : 'Remote'} loads and registers its startup hooks`, () => {
    for (const entry of ['src/main.js', `src/${edition}/main.js`]) {
      const r = load(entry, { WEBAITEX_DESKTOP_EDITION: edition });
      assert.ok(r.whenReady, `${entry}: app.whenReady`);
      for (const ev of ['second-instance', 'window-all-closed', 'open-url', 'open-file']) assert.ok(r.on.includes(ev), `${entry}: app.on('${ev}')`);
      assert.ok(r.ipc.includes('desktop:state'), `${entry}: the page API`);
      if (edition === 'remote') assert.ok(r.ipc.includes('connect:connect'), `${entry}: the connection page`);
      // The page can't change the server (the address bar or File → Change Server Address… does).
      assert.ok(r.ipc.includes('desktop:show-root-dialog') && !r.ipc.includes('desktop:show-server-dialog'), `${entry}: no server dialog for the page`);
    }
  });
}

test('the preload has no server-dialog bridge', () => {
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'src/shared/preload.js'), 'utf8'), /showServerDialog|show-server-dialog/);
});

test('the preload and the connection page parse', () => {
  for (const f of ['src/shared/preload.js', 'src/pages/connect.js']) {
    const r = spawnSync(process.execPath, ['--check', path.join(root, f)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${f}:\n${r.stderr}`);
  }
});
