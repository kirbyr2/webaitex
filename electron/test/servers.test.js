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
  createServerList, displayAddress, serverLabel, kindOf, isThisComputer, partitionOf, originOf, effectiveLocalRoot, THIS_COMPUTER, DEFAULT_CHECKOUT,
} = require('../src/shared/servers');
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

test('addresses as the app shows them: a kind icon, no protocol, no default port', () => {
  assert.equal(displayAddress({ protocol: 'https', host: 'tex.example.org', port: 443 }), 'tex.example.org');
  assert.equal(displayAddress({ protocol: 'http', host: '127.0.0.1', port: 9328 }), '127.0.0.1:9328');
  assert.equal(displayAddress({ protocol: 'http', host: '::1', port: 80 }), '[::1]');
  assert.equal(serverLabel({ address: { protocol: 'http', host: 'localhost', port: 9328 } }), '🖥 localhost:9328');
  assert.equal(serverLabel({ address: { protocol: 'https', host: 'tex.example.org', port: 8443 } }), '🌐 tex.example.org:8443');
  for (const h of ['localhost', '127.0.0.1', '::1', '[::1]', 'LOCALHOST']) assert.ok(isThisComputer(h), h);
  for (const h of ['192.168.1.5', 'mac.local', 'tex.example.org', '127.0.0.2']) assert.ok(!isThisComputer(h), h);
  assert.equal(kindOf(THIS_COMPUTER), 'local');
  assert.equal(partitionOf('abcd'), 'persist:server-abcd');
  assert.equal(originOf({ protocol: 'https', host: 'tex.example.org', port: 443 }), 'https://tex.example.org');
  assert.equal(DEFAULT_CHECKOUT, '~/.local/share/webaitex');
});

test('the list: the first server becomes the default, duplicates are refused, records follow the id', () => {
  const file = tmpFile();
  let changes = 0;
  let n = 0;
  const list = createServerList(file, { onChange: () => { changes += 1; }, newId: () => `id-${++n}` });
  assert.deepEqual(list.list(), []);
  assert.equal(list.defaultId, null);
  const a = list.add({ address: { protocol: 'http', host: '127.0.0.1', port: 9328 }, run: true, checkout: '~/w' });
  assert.ok(a.ok);
  assert.equal(list.defaultId, 'id-1');
  const b = list.add({ address: { protocol: 'https', host: 'tex.example.org', port: 443 }, run: true, checkout: '/x' });
  assert.deepEqual([b.server.run, b.server.checkout], [false, null], 'Run with the app only for this computer');
  assert.equal(list.defaultId, 'id-1', 'still the first');
  // The same host and port again (any case): refused, naming it.
  const dup = list.add({ address: { protocol: 'https', host: 'TEX.example.org', port: 443 } });
  assert.deepEqual([dup.ok, dup.field, dup.error, dup.vars], [false, 'host', 'serverDuplicate', { address: 'TEX.example.org' }]);
  assert.equal(list.add({ address: { protocol: 'http', host: '', port: 1 } }).ok, false);
  // Editing the address keeps the server's records.
  list.update('id-2', { localRoot: '/Users/mei/Sync', ignoredRequired: '0.2.9' });
  const moved = list.update('id-2', { address: { protocol: 'https', host: 'tex2.example.org', port: 443 } });
  assert.deepEqual([moved.server.id, moved.server.localRoot, moved.server.ignoredRequired], ['id-2', '/Users/mei/Sync', '0.2.9']);
  assert.equal(list.update('id-2', { address: { protocol: 'http', host: 'localhost', port: 9328 } }).ok, true, 'localhost ≠ 127.0.0.1 as saved addresses');
  assert.equal(list.update('id-2', { address: { protocol: 'http', host: '127.0.0.1', port: 9328 } }).error, 'serverDuplicate');
  assert.equal(list.byAddress({ host: 'LOCALHOST', port: 9328 }).id, 'id-2');
  // Reorder, default, remove.
  list.reorder(['id-2', 'nope']);
  assert.deepEqual(list.list().map((s) => s.id), ['id-2', 'id-1']);
  list.setDefault('id-2');
  assert.equal(list.setDefault('nope').ok, false);
  list.remove('id-2');
  assert.equal(list.defaultId, null, 'removing the default leaves none');
  list.setDefault(null);
  assert.ok(changes >= 8);
  // Saved and read back; private to the user.
  const again = createServerList(file);
  assert.deepEqual(again.list().map((s) => s.id), ['id-1']);
  assert.equal(again.get('id-1').checkout, '~/w');
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  // A damaged file: an empty list, not a crash; bad entries are dropped.
  fs.writeFileSync(file, '{"servers":[{"id":"x"},{"id":"good-1","address":{"protocol":"https","host":"a.example","port":443}}],"defaultId":"x"}');
  const read = createServerList(file);
  assert.deepEqual([read.list().map((s) => s.id), read.defaultId], [['good-1'], null]);
  fs.writeFileSync(file, 'nope');
  assert.deepEqual(createServerList(file).list(), []);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('the local root: the server\'s own setting, else the server root when that folder is here', () => {
  const exists = (p) => p === '/home/mei/papers';
  assert.equal(effectiveLocalRoot({ localRoot: '/Sync', serverRoot: '/home/mei/papers' }, { exists, platform: 'linux' }), '/Sync');
  assert.equal(effectiveLocalRoot({ localRoot: null, serverRoot: '/home/mei/papers' }, { exists, platform: 'darwin' }), '/home/mei/papers');
  assert.equal(effectiveLocalRoot({ localRoot: null, serverRoot: '/srv/papers' }, { exists, platform: 'linux' }), null);
  assert.equal(effectiveLocalRoot({ localRoot: null, serverRoot: '/home/mei/papers' }, { exists: () => true, platform: 'win32' }), null, 'a WSL path is not a Windows folder');
  assert.equal(effectiveLocalRoot(null), null);
});

test('Set Up a Server: the prompts name INSTALL_AGENT.md\'s case; the guides quote them word for word', () => {
  for (const k of ['local', 'vps']) assert.ok(PROMPTS[k].includes(INSTALL_AGENT_URL), k);
  assert.match(PROMPTS.local, /a server for the desktop app, on this computer/);
  assert.match(PROMPTS.vps, /a server for the desktop app, on a VPS/);
  assert.deepEqual(STARTS.local, { address: { protocol: 'http', host: '127.0.0.1', port: 9328 }, run: true });
  assert.deepEqual(STARTS.remote.address, { protocol: 'https', host: '', port: 443 });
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
