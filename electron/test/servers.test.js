// The saved servers (servers.json), how they are shown, the setup prompts,
// the app's identity and config directory, and the Windows Start menu
// shortcut.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  createServerList, displayAddress, serverLabel, kindOf, partitionOf, originOf, linkRoot, DEFAULT_CHECKOUT,
} = require('../src/shared/servers');
const { DEFAULT_PORTS, normalizeConnection } = require('../src/shared/connection');
const { PROMPTS, STARTS, INSTALL_AGENT_URL } = require('../src/shared/prompts');
const { shortcutPath, shortcutPlan, ensureShortcut } = require('../src/shared/winshortcut');
const { desktopConfigDir } = require('../src/shared/paths');
const identity = require('../src/shared/identity');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-servers-')), 'servers.json');

test('the app: one name, one bundle ID (the Windows AUMID too), one config directory', () => {
  assert.equal(identity.APP_NAME, 'WebAiTeX');
  assert.equal(identity.BUNDLE_ID, 'io.github.kirbyr2.webaitex');
  assert.equal(identity.AUMID, identity.BUNDLE_ID);
  assert.equal(identity.EXECUTABLE, 'webaitex-desktop');
  assert.equal(desktopConfigDir({ XDG_CONFIG_HOME: '/home/u/.config' }, 'linux'), '/home/u/.config/webaitex-desktop');
  assert.equal(desktopConfigDir({ APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, 'win32'), 'C:\\Users\\u\\AppData\\Roaming\\webaitex-desktop');
  assert.equal(desktopConfigDir({ WEBAITEX_DESKTOP_CONFIG_DIR: '/tmp/x' }, 'darwin'), '/tmp/x');
  assert.equal(desktopConfigDir({}, 'darwin'), path.join(os.homedir(), '.config', 'webaitex-desktop'));
});

test('addresses as the app shows them: a kind icon (from the mode, not the address), no protocol, no default port of the protocol', () => {
  assert.equal(displayAddress({ protocol: 'https', host: 'tex.example.org', port: 443 }), 'tex.example.org');
  assert.equal(displayAddress({ protocol: 'https', host: 'tex.example.org', port: 8443 }), 'tex.example.org:8443');
  assert.equal(displayAddress({ protocol: 'http', host: '127.0.0.1', port: 9328 }), '127.0.0.1:9328', '9328 is no default: only the protocol\'s port is');
  assert.equal(displayAddress({ protocol: 'http', host: '::1', port: 80 }), '[::1]');
  assert.equal(serverLabel({ run: true, address: { protocol: 'http', host: 'localhost', port: 9328 } }), '🖥 localhost:9328');
  assert.equal(serverLabel({ mode: 'auth', address: { protocol: 'http', host: '127.0.0.1', port: 9328 } }), '🌐 127.0.0.1:9328', 'a tunnel to a VPS is 127.0.0.1 too');
  assert.equal(serverLabel({ address: { protocol: 'https', host: 'tex.example.org', port: 8443 } }), '🌐 tex.example.org:8443');
  // The kind: run with the app, or the mode the server reported last; never the address, never a saved kind.
  assert.equal(kindOf({ run: true }), 'local');
  assert.equal(kindOf({ mode: 'local' }), 'local');
  assert.equal(kindOf({ mode: 'auth', address: { host: '127.0.0.1' } }), 'remote');
  assert.equal(kindOf({ kind: 'local' }), 'remote', 'a kind saved by an older version is not read');
  assert.equal(kindOf({ address: { host: 'localhost' } }), 'remote', 'never connected: Another server');
  assert.equal(partitionOf('abcd'), 'persist:server-abcd');
  assert.equal(originOf({ protocol: 'https', host: 'tex.example.org', port: 443 }), 'https://tex.example.org');
  assert.equal(DEFAULT_CHECKOUT, '~/.local/share/webaitex');
  // The default ports, written once; an empty port is the protocol's default whatever the kind.
  assert.deepEqual(DEFAULT_PORTS, { http: 80, https: 443, local: 9328 });
  assert.equal(normalizeConnection({ protocol: 'https', host: 'a.example', port: '' }).connection.port, 443);
  assert.equal(normalizeConnection({ protocol: 'http', host: 'a.example', port: '' }).connection.port, 80);
  assert.equal(normalizeConnection({ protocol: 'http', host: '127.0.0.1', port: '' }).connection.port, 80);
});

test('the list: the kind follows the reported mode; the first server becomes the default, duplicates are refused, records follow the id', () => {
  const file = tmpFile();
  let changes = 0;
  let n = 0;
  const list = createServerList(file, { onChange: () => { changes += 1; }, newId: () => `id-${++n}` });
  assert.deepEqual(list.list(), []);
  assert.equal(list.defaultId, null);
  // This computer's entry: run with the app, so This computer from the start; a local root is kept but unused.
  const a = list.add({ kind: 'remote', address: { protocol: 'http', host: '127.0.0.1', port: '9328' }, run: true, checkout: '~/w' });
  assert.ok(a.ok);
  assert.deepEqual([a.server.kind, a.server.mode, a.server.address.port, a.server.run, a.server.checkout], ['local', 'local', 9328, true, '~/w'], 'a kind passed in is ignored');
  assert.equal(list.defaultId, 'id-1');
  // A server never connected: Another server, whatever the address.
  const b = list.add({ address: { protocol: 'http', host: '127.0.0.1', port: 8080 }, checkout: '/x' });
  assert.deepEqual([b.server.kind, b.server.mode, b.server.run, b.server.checkout], ['remote', null, false, null]);
  assert.equal(list.defaultId, 'id-1', 'still the first');
  // It reports local mode: This computer; then authenticated mode: Another server again.
  assert.deepEqual(list.setMode('id-2', 'local'), { changed: true, kindChanged: true });
  assert.equal(list.get('id-2').kind, 'local');
  assert.deepEqual(list.setMode('id-2', 'local'), { changed: false, kindChanged: false });
  assert.deepEqual(list.setMode('id-2', 'auth'), { changed: true, kindChanged: true });
  assert.equal(list.get('id-2').kind, 'remote');
  assert.deepEqual(list.setMode('id-1', 'auth'), { changed: false, kindChanged: false }, 'a server run with the app stays This computer');
  assert.equal(list.setMode('id-2', 'weird').changed, false);
  // Empty ports are stored as the protocol's default: 443 for https, 80 for http; and are duplicates of the typed default.
  const c = list.add({ address: { protocol: 'https', host: 'tex.example.org', port: '' } });
  assert.equal(c.server.address.port, 443);
  const d = list.add({ address: { protocol: 'http', host: 'plain.example.org', port: '' } });
  assert.equal(d.server.address.port, 80);
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual(raw.servers.map((s) => [s.mode, s.address.port]), [['local', 9328], ['auth', 8080], [null, 443], [null, 80]]);
  // The same host and port again (any case, empty port or typed): refused, naming it.
  const dup = list.add({ address: { protocol: 'https', host: 'TEX.example.org', port: 443 } });
  assert.deepEqual([dup.ok, dup.field, dup.error, dup.vars], [false, 'host', 'serverDuplicate', { address: 'TEX.example.org' }]);
  assert.equal(list.add({ address: { protocol: 'https', host: 'tex.example.org', port: '' } }).error, 'serverDuplicate');
  assert.equal(list.add({ address: { protocol: 'http', host: '', port: 1 } }).ok, false);
  list.remove('id-4');
  // Editing the address keeps the server's records, and forgets the mode it reported.
  list.setMode('id-3', 'auth');
  list.update('id-3', { localRoot: '/Users/mei/Sync', ignoredRequired: '0.2.9' });
  assert.equal(list.get('id-3').mode, 'auth', 'other edits keep the mode');
  const moved = list.update('id-3', { address: { protocol: 'https', host: 'tex2.example.org', port: '' }, mode: 'local', kind: 'local' });
  assert.deepEqual([moved.server.id, moved.server.localRoot, moved.server.ignoredRequired, moved.server.address.port, moved.server.mode, moved.server.kind], ['id-3', '/Users/mei/Sync', '0.2.9', 443, null, 'remote']);
  // Turning Run with the app off: the kind comes from the next connection.
  const off = list.update('id-1', { run: false });
  assert.deepEqual([off.server.kind, off.server.run, off.server.checkout, off.server.mode], ['remote', false, null, null]);
  const on = list.update('id-1', { run: true, checkout: '~/w' });
  assert.deepEqual([on.server.kind, on.server.run], ['local', true]);
  assert.equal(list.update('id-3', { address: { protocol: 'http', host: '127.0.0.1', port: 9328 } }).error, 'serverDuplicate');
  assert.equal(list.byAddress({ host: '127.0.0.1', port: 9328 }).id, 'id-1');
  // Reorder, default, remove.
  list.reorder(['id-3', 'nope']);
  assert.deepEqual(list.list().map((s) => s.id), ['id-3', 'id-1', 'id-2']);
  list.setDefault('id-3');
  assert.equal(list.setDefault('nope').ok, false);
  list.remove('id-3');
  assert.equal(list.defaultId, null, 'removing the default leaves none');
  list.setDefault(null);
  assert.ok(changes >= 8);
  // Saved and read back; private to the user.
  const again = createServerList(file);
  assert.deepEqual(again.list().map((s) => s.id), ['id-1', 'id-2']);
  assert.equal(again.get('id-1').kind, 'local');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // A damaged file: an empty list, not a crash; bad entries are dropped; a saved kind is not read.
  fs.writeFileSync(file, '{"servers":[{"id":"x"},{"id":"oldkind","kind":"local","address":{"protocol":"https","host":"b.example","port":443}},{"id":"good-1","kind":"remote","address":{"protocol":"https","host":"a.example","port":443}}],"defaultId":"x"}');
  const read = createServerList(file);
  assert.deepEqual([read.list().map((s) => [s.id, s.kind]), read.defaultId], [[['oldkind', 'remote'], ['good-1', 'remote']], null]);
  fs.writeFileSync(file, 'nope');
  assert.deepEqual(createServerList(file).list(), []);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('the folder here for links: This computer\'s server root; Another server\'s local root, with no default', () => {
  assert.equal(linkRoot({ run: true, localRoot: null, serverRoot: '/home/mei/papers' }, { platform: 'darwin' }), '/home/mei/papers');
  assert.equal(linkRoot({ mode: 'local', serverRoot: '/mnt/d/Papers' }, { platform: 'win32' }), 'D:\\Papers', 'a server in WSL: its /mnt/<drive> root');
  assert.equal(linkRoot({ run: true, serverRoot: '/home/mei/papers' }, { platform: 'win32' }), null);
  assert.equal(linkRoot({ mode: 'auth', localRoot: '/Sync', serverRoot: '/home/mei/papers' }, { platform: 'linux' }), '/Sync');
  assert.equal(linkRoot({ mode: 'auth', localRoot: null, serverRoot: '/home/mei/papers' }, { platform: 'linux' }), null, 'no default, even when that folder exists here');
  assert.equal(linkRoot(null), null);
});

test('Set Up a Server: the prompts name INSTALL_AGENT.md\'s case; the guides quote them word for word', () => {
  for (const k of ['local', 'vps']) assert.ok(PROMPTS[k].includes(INSTALL_AGENT_URL), k);
  assert.match(PROMPTS.local, /a server for the desktop app, on this computer/);
  assert.match(PROMPTS.vps, /a server for the desktop app, on a VPS/);
  // The local prompt makes the agent check Node.js and Git first (macOS: xcode-select).
  assert.match(PROMPTS.local, /`node --version` and `git --version`/);
  assert.match(PROMPTS.local, /xcode-select --install/);
  // Add Server's two entries only fill in the form: no kind; This computer runs with the app at 127.0.0.1:9328.
  assert.deepEqual(STARTS.local, { address: { protocol: 'http', host: '127.0.0.1', port: '9328' }, run: true });
  assert.deepEqual(STARTS.remote, { address: { protocol: 'https', host: '', port: '' }, run: false });
  // Services have only authenticated mode: the scripts refuse --local and --auth.
  const root = path.join(__dirname, '..', '..');
  const { spawnSync } = require('node:child_process');
  for (const [script, args] of [['install.sh', ['--service', '--local']], ['install.sh', ['--service', '--auth']], ['service.sh', ['install', '--local']], ['service.sh', ['install', '--auth']]]) {
    if (process.platform === 'win32') break;
    const r = spawnSync('bash', [path.join(root, 'scripts', script), ...args], { encoding: 'utf8', env: { ...process.env, WEBAITEX_SERVICE_NAME: 'webaitex-test-none' } });
    assert.notEqual(r.status, 0, `${script} ${args.join(' ')}`);
    assert.match(r.stderr, /unknown option/, `${script} ${args.join(' ')}`);
  }
  const agent = fs.readFileSync(path.join(__dirname, '..', '..', 'INSTALL_AGENT.md'), 'utf8');
  assert.match(agent, /a server for the desktop app/i);
  for (const lang of ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de']) {
    const doc = fs.readFileSync(path.join(__dirname, '..', '..', 'docs', 'install', `${lang}.md`), 'utf8');
    for (const k of ['local', 'vps']) assert.ok(doc.includes(PROMPTS[k]), `${lang}: ${k}`);
  }
});

test('Windows: the Start menu shortcut carries the AUMID, and is repaired when missing or wrong', () => {
  const appData = 'C:\\Users\\mei\\AppData\\Roaming';
  assert.equal(shortcutPath(appData), 'C:\\Users\\mei\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs\\WebAiTeX.lnk');
  assert.equal(shortcutPlan(null), 'create');
  assert.equal(shortcutPlan({ appUserModelId: 'io.github.kirbyr2.webaitex', target: 'D:\\elsewhere.exe' }), 'ok');
  assert.equal(shortcutPlan({ appUserModelId: 'electron.app.WebAiTeX' }), 'replace');
  const written = [];
  const fake = (existing) => ({
    readShortcutLink: () => { if (!existing) throw new Error('missing'); return existing; },
    writeShortcutLink: (file, op, o) => { written.push([file, op, o]); return true; },
  });
  const exe = 'C:\\Users\\mei\\AppData\\Local\\Programs\\WebAiTeX\\webaitex-desktop.exe';
  assert.equal(ensureShortcut({ electronShell: fake(null), appData, exe }), 'create');
  assert.deepEqual([written[0][1], written[0][2].appUserModelId, written[0][2].target], ['create', 'io.github.kirbyr2.webaitex', exe]);
  assert.equal(ensureShortcut({ electronShell: fake({ appUserModelId: 'io.github.kirbyr2.webaitex' }), appData, exe }), 'ok');
  assert.equal(written.length, 1, 'a correct one is left alone');
  assert.equal(ensureShortcut({ electronShell: fake({ appUserModelId: 'x' }), appData, exe }), 'replace');
  assert.equal(written[1][1], 'replace');
});
