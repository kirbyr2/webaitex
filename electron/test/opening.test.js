'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { parseEntry, windowsToWsl, toBackendPath, pathsFromArgv, mappedTarget, recentLabels, within } = require('../src/shared/opening');
const { buildMenuTemplate } = require('../src/shared/menu');
const { LANGUAGES, translate } = require('../src/shared/i18n');
const { windowsPlan, linuxFiles, macWorkflow, execWord } = require('../src/shared/integration');

const ENTRY_CASES = ['', '  \n', '\uFEFF', '{"repository":".","open":"main.tex"}', '{"repository":"..","open":"Algebra/main.tex"}', '{"repository":"..\\\\Math"}',
  '{"open":"main.tex"}', '{"repository":"/abs"}', '{"repository":"C:\\\\x"}', '{"repository":".","open":"/etc/passwd"}', '{"repository":".","open":"."}',
  '{"repository":"a/./b/../c/","open":"x//y.tex"}', 'nope', '[1]', 'null', '{"repository":null,"open":null}', '{"repository":"","open":""}', '{"repository":3}'];

test('entries: the desktop apps follow the server’s rules', async () => {
  const server = await import(path.join(__dirname, '..', '..', 'server', 'entries.js'));
  for (const c of ENTRY_CASES) {
    const a = parseEntry(c);
    const b = server.parseEntry(c);
    assert.deepEqual(a, b.ok ? b : { ok: false, reason: b.reason }, JSON.stringify(c));
  }
});

test('Windows paths for a server inside WSL 2', () => {
  assert.deepEqual(windowsToWsl('\\\\wsl.localhost\\Ubuntu\\home\\mei\\My Papers'), { path: '/home/mei/My Papers', distro: 'Ubuntu' });
  assert.deepEqual(windowsToWsl('\\\\wsl$\\Debian\\srv\\papers\\'), { path: '/srv/papers', distro: 'Debian' });
  assert.deepEqual(windowsToWsl('\\\\wsl.localhost\\Ubuntu'), { path: '/', distro: 'Ubuntu' });
  assert.deepEqual(windowsToWsl('D:\\Papers\\Math'), { path: '/mnt/d/Papers/Math', distro: null });
  assert.deepEqual(windowsToWsl('C:\\'), { path: '/mnt/c', distro: null });
  assert.deepEqual(windowsToWsl('c:/Users/mei'), { path: '/mnt/c/Users/mei', distro: null });
  assert.equal(windowsToWsl('\\\\fileserver\\share\\papers'), null, 'other network shares are not reachable this way');
  assert.equal(windowsToWsl('relative\\path'), null);
  assert.deepEqual(toBackendPath('/Users/mei/Papers/', 'darwin'), { path: '/Users/mei/Papers', distro: null });
  assert.equal(toBackendPath('relative', 'linux'), null);
});

test('command-line arguments: folders and entries, without switches or the app directory', () => {
  assert.deepEqual(pathsFromArgv(['/opt/WebAiTeX/webaitex-desktop', '--no-sandbox', '/home/mei/Papers'], { isPackaged: true, cwd: '/', platform: 'linux' }), ['/home/mei/Papers']);
  assert.deepEqual(pathsFromArgv(['electron', '.', '--edition=local', 'Algebra.webaitex'], { isPackaged: false, cwd: '/home/mei/Papers', platform: 'linux' }), ['/home/mei/Papers/Algebra.webaitex']);
  assert.deepEqual(pathsFromArgv(['C:\\Apps\\webaitex-remote.exe', 'D:\\Papers\\Math'], { isPackaged: true, cwd: 'C:\\', platform: 'win32' }), ['D:\\Papers\\Math']);
  assert.deepEqual(pathsFromArgv(['/Applications/WebAiTeX.app/Contents/MacOS/WebAiTeX', '-psn_0_12345'], { isPackaged: true, cwd: '/', platform: 'darwin' }), []);
});

test('Remote: local folders and entries map to the paired server folder', () => {
  const mac = { localRoot: '/Users/mei/Papers', remoteRoot: '/srv/papers' };
  const win = { localRoot: 'D:\\Papers', remoteRoot: '/srv/papers' };
  // The example: Math/Algebra/Algebra.webaitex (empty) passes Math/Algebra.
  assert.deepEqual(mappedTarget({ target: '/Users/mei/Papers/Math/Algebra/Algebra.webaitex', entry: parseEntry(''), mapping: mac, platform: 'darwin' }),
    { ok: true, rel: 'Math/Algebra', open: null, localRepo: '/Users/mei/Papers/Math/Algebra' });
  assert.deepEqual(mappedTarget({ target: 'D:\\Papers\\Math\\Algebra\\Algebra.webaitex', entry: parseEntry(''), mapping: win, platform: 'win32' }),
    { ok: true, rel: 'Math/Algebra', open: null, localRepo: 'D:\\Papers\\Math\\Algebra' });
  // A parent repository named with .. (within the pairing), and its document.
  const parent = mappedTarget({ target: 'D:\\Papers\\Math\\Algebra\\parent.webaitex', entry: parseEntry('{"repository":"..","open":"Algebra/main.tex"}'), mapping: win, platform: 'win32' });
  assert.deepEqual([parent.rel, parent.open], ['Math', 'Algebra/main.tex']);
  // Folders, the root itself, spaces, and Windows's case-insensitive paths.
  assert.equal(mappedTarget({ target: '/Users/mei/Papers', mapping: mac, platform: 'darwin' }).rel, '.');
  assert.equal(mappedTarget({ target: 'd:\\papers\\My Notes\\Topology', mapping: win, platform: 'win32' }).rel, 'My Notes/Topology');
  // Outside the pairing, no pairing, invalid entries.
  assert.equal(mappedTarget({ target: '/Users/mei/Papers/x.webaitex', entry: parseEntry('{"repository":".."}'), mapping: mac, platform: 'darwin' }).reason, 'outside-mapping');
  assert.equal(mappedTarget({ target: '/Users/mei/PapersOld/A', mapping: mac, platform: 'darwin' }).reason, 'outside-mapping');
  assert.equal(mappedTarget({ target: '/Users/mei/Papers/A', mapping: null, platform: 'darwin' }).reason, 'no-mapping');
  assert.equal(mappedTarget({ target: '/Users/mei/Papers/A/x.webaitex', entry: parseEntry('{"open":"a.tex"}'), mapping: mac, platform: 'darwin' }).reason, 'open-without-repository');
  assert.ok(within('C:\\', 'C:\\x', 'win32'));
  assert.ok(!within('/a/b', '/a/bc', 'linux'));
});

const noop = () => {};
const projectActions = { about: noop, changeServer: noop, closeWindow: noop, toggleDevTools: noop, help: noop, reportIssue: noop, github: noop, showServerLog: noop, setKeepInBackground: noop,
  openFolder: noop, openEntry: noop, newRepo: noop, createEntry: noop, openRecent: noop, clearRecent: noop, pairing: noop, setIntegration: noop };

test('File menu: project actions per edition, Open Recent, translated, no shortcuts', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    for (const lang of LANGUAGES) {
      const t = (k, v) => translate(lang, k, v);
      const local = buildMenuTemplate({ platform, edition: 'local', appName: 'WebAiTeX', t, actions: projectActions, projects: { recent: [{ label: 'R&D', path: '/home/mei/R&D' }], integration: { available: true, installed: true } } });
      const file = local[platform === 'darwin' ? 1 : 0].submenu;
      const ids = file.map((i) => i.id).filter(Boolean);
      for (const id of ['open-folder', 'open-entry', 'open-recent', 'new-repo', 'create-entry', 'file-manager']) assert.ok(ids.includes(id), `${platform} ${lang} ${id}`);
      assert.ok(!ids.includes('pairing'));
      const recent = file.find((i) => i.id === 'open-recent').submenu;
      assert.equal(recent[0].label, platform === 'darwin' ? 'R&D' : 'R&&D', 'an & in a folder name is not a mnemonic');
      assert.equal(recent.at(-1).id, 'clear-recent');
      assert.equal(file.find((i) => i.id === 'file-manager').checked, true);
      for (const i of file.flatMap((x) => [x, ...(x.submenu || [])])) {
        assert.ok(!('accelerator' in i));
        if (i.label) assert.ok(!/\{\w+\}/.test(i.label), `${lang}: ${i.label}`);
      }
      const remote = buildMenuTemplate({ platform, edition: 'remote', appName: 'WebAiTeX Remote', t, actions: projectActions, projects: {} });
      const rids = remote[platform === 'darwin' ? 1 : 0].submenu.map((i) => i.id).filter(Boolean);
      for (const id of ['open-folder', 'open-entry', 'pairing', 'change-server']) assert.ok(rids.includes(id), `${platform} remote ${id}`);
      assert.ok(!rids.includes('open-recent') && !rids.includes('new-repo'));
    }
  }
  const empty = buildMenuTemplate({ platform: 'linux', edition: 'local', appName: 'WebAiTeX', t: (k, v) => translate('en', k, v), actions: projectActions, projects: { recent: [] } })[0].submenu;
  const recent = empty.find((i) => i.id === 'open-recent').submenu;
  assert.equal(recent[0].enabled, false);
  assert.equal(recent.find((i) => i.id === 'clear-recent').enabled, false);
  assert.deepEqual(recentLabels(['/a/x/paper', '/b/y/paper', '/c/notes']), ['paper (x)', 'paper (y)', 'notes']);
});

test('file-manager integration never takes over how folders open', () => {
  const w = windowsPlan({ edition: 'local', exe: 'C:\\Users\\mei\\AppData\\Local\\WebAiTeX\\webaitex-desktop.exe', label: 'Open in WebAiTeX', entryLabel: 'WebAiTeX project entry' });
  const keys = w.install.map((a) => a[1]);
  assert.ok(keys.every((k) => k.startsWith('HKCU\\Software\\Classes\\')), 'the current user only');
  assert.ok(!keys.some((k) => /Directory\\shell$/.test(k) || /\\Folder\\/.test(k)), 'no change to the default folder verb');
  assert.ok(w.install.some((a) => a[1].endsWith('Directory\\shell\\WebAiTeX\\command') && a.includes('"C:\\Users\\mei\\AppData\\Local\\WebAiTeX\\webaitex-desktop.exe" "%V"')));
  assert.ok(!w.install.some((a) => a[1] === 'HKCU\\Software\\Classes\\.webaitex' && a.includes('/ve')), '.webaitex gets a default only when it has none (setDefault, checked first)');
  assert.equal(windowsPlan({ edition: 'remote', exe: 'x', label: 'l', entryLabel: 'e' }).progId, 'WebAiTeXRemote.Entry');

  const files = linuxFiles({ edition: 'remote', exe: '/opt/WebAiTeX Remote/webaitex-remote', icon: '/opt/WebAiTeX Remote/icon.png', label: 'Open in WebAiTeX Remote', entryLabel: 'WebAiTeX project entry' });
  const desktop = files.find((f) => f.file.endsWith('-open.desktop')).text;
  assert.match(desktop, /^MimeType=application\/x-webaitex-entry;$/m, 'no inode/directory: folders keep their default application');
  assert.match(desktop, /^NoDisplay=true$/m);
  assert.match(desktop, /^Exec="\/opt\/WebAiTeX Remote\/webaitex-remote" %F$/m);
  assert.equal(files.find((f) => f.file.includes('nautilus')).mode, 0o755);
  assert.equal(execWord('/usr/bin/a'), '/usr/bin/a');
  assert.equal(execWord('/x/$y "z"'), '"/x/\\$y \\"z\\""');

  const mac = macWorkflow({ appBundle: '/Applications/WebAiTeX Remote.app', label: 'Open in WebAiTeX Remote', uti: 'io.github.kirbyr2.webaitex.entry' });
  assert.match(mac['Contents/document.wflow'], /open -a &quot;\/Applications\/WebAiTeX Remote\.app&quot; &quot;\$@&quot;/);
  assert.match(mac['Contents/Info.plist'], /<string>Open in WebAiTeX Remote<\/string>/);
  assert.match(mac['Contents/Info.plist'], /com\.apple\.finder/);
});

// ---------------------------------------------------------------------------
// The main process, with a fake Electron.

function fakeElectron() {
  const handlers = {};
  const app = Object.assign(new EventEmitter(), { isPackaged: false, getName: () => 'WebAiTeX', whenReady: () => new Promise(() => {}), isReady: () => true });
  const dialogs = [];
  const dialog = { showOpenDialog: async (_w, o) => { dialogs.push(o); return dialog.next || { canceled: true, filePaths: [] }; }, showMessageBox: async () => ({}) };
  return { electron: { app, ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, dialog }, handlers, app, dialogs, dialog };
}
function fakeShell(edition, origin = 'https://tex.example.org') {
  const data = {};
  const sent = [];
  const contents = { mainFrame: { url: `${origin}/` }, isDestroyed: () => false, send: (ch, msg) => sent.push(msg) };
  return {
    shell: {
      edition, store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, t: (k, v) => translate('en', k, v),
      window: null, origin, isAppUrl: (u) => u.startsWith(`${origin}/`), rebuildMenu: () => { data.rebuilt = (data.rebuilt || 0) + 1; }, background: { showWindow() {} },
    },
    data, sent, ev: { sender: contents, senderFrame: contents.mainFrame },
  };
}
const flushed = () => new Promise((r) => setImmediate(r));

test('opens wait for the page, and only the server’s page may ask', async () => {
  const { setupProjects } = require('../src/shared/projects');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-open-')));
  try {
    fs.mkdirSync(path.join(tmp, 'Papers', 'Algebra'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'Papers', 'Algebra', 'Algebra.webaitex'), '');
    fs.writeFileSync(path.join(tmp, 'notes.txt'), 'x');
    const f = fakeElectron();
    const s = fakeShell('local');
    const p = setupProjects(f.electron, s.shell);
    // Opened by the system before the page is ready: kept until it is.
    p.secondInstance(['electron', '.', '--edition=local', path.join(tmp, 'Papers', 'Algebra')], tmp); // run from source
    f.app.emit('open-file', { preventDefault() {} }, path.join(tmp, 'notes.txt'));
    assert.equal(s.sent.length, 0);
    const foreign = { sender: s.ev.sender, senderFrame: { url: 'https://evil.example/' } };
    assert.throws(() => f.handlers['desktop:projects-ready'](foreign), /not allowed/);
    const info = await f.handlers['desktop:projects-ready'](s.ev);
    assert.equal(info.edition, 'local');
    await flushed();
    assert.deepEqual(s.sent.map((m) => m.request.kind), ['folder', 'error']);
    assert.equal(s.sent[0].request.path, path.join(tmp, 'Papers', 'Algebra'));
    assert.equal(s.sent[1].request.reason, 'unsupported');
    // An entry: the server reads it (the same rules as the repository browser's Open).
    await f.handlers['desktop:open-native'](s.ev, [path.join(tmp, 'Papers', 'Algebra', 'Algebra.webaitex')]);
    assert.deepEqual([s.sent[2].request.kind, s.sent[2].request.path], ['entry', path.join(tmp, 'Papers', 'Algebra', 'Algebra.webaitex')]);
    // A reload: opens wait again.
    p.pageReset();
    p.openNative([path.join(tmp, 'gone')]);
    assert.equal(s.sent.length, 3);
    await f.handlers['desktop:projects-ready'](s.ev);
    await flushed();
    assert.equal(s.sent[3].request.reason, 'missing');
    // File menu: cancelled dialogs open nothing; New Git Repository sends the chosen folder.
    await p.menuActions.openFolder();
    assert.equal(s.sent.length, 4);
    f.dialog.next = { canceled: false, filePaths: [path.join(tmp, 'Papers')] };
    await p.menuActions.newRepo();
    assert.deepEqual([s.sent[4].type, s.sent[4].action, s.sent[4].path], ['menu', 'new-repo', path.join(tmp, 'Papers')]);
    assert.ok(f.dialogs.every((d) => d.properties.includes('openDirectory') || d.properties.includes('openFile')));
    // Open Recent from the page's list (server paths only).
    await f.handlers['desktop:set-recent'](s.ev, ['/home/mei/Papers/Algebra', 'relative', 7]);
    assert.deepEqual(p.menuProjects().recent, [{ path: '/home/mei/Papers/Algebra', label: 'Algebra' }]);
    p.menuActions.clearRecent();
    assert.deepEqual(p.menuProjects().recent, []);
    assert.equal(s.sent.at(-1).action, 'clear-recent');
    await assert.rejects(async () => f.handlers['desktop:run'](s.ev, 'pairing'), /not allowed/);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Remote: pairing per server, and opens through it (cold start, sign-in, entries)', async () => {
  const { setupProjects } = require('../src/shared/projects');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-remote-')));
  try {
    const sync = path.join(tmp, 'My Papers');
    fs.mkdirSync(path.join(sync, 'Math', 'Algebra'), { recursive: true });
    fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'Algebra.webaitex'), '');
    fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'parent.webaitex'), '{"repository":"..","open":"Algebra/main.tex"}');
    const f = fakeElectron();
    const s = fakeShell('remote');
    const p = setupProjects(f.electron, s.shell);
    // Launched by double-clicking an entry before connecting and signing in: delivered afterwards.
    p.openNative([path.join(sync, 'Math', 'Algebra', 'Algebra.webaitex')]);
    let m = await f.handlers['desktop:mapping'](s.ev);
    assert.deepEqual(m, { mapping: null, dismissed: false });
    assert.throws(() => f.handlers['desktop:set-mapping'](s.ev, { remoteRoot: 'srv', localRoot: sync }), /invalid/);
    f.handlers['desktop:set-mapping'](s.ev, { remoteRoot: '/srv/papers', localRoot: sync });
    m = await f.handlers['desktop:mapping'](s.ev);
    assert.equal(m.mapping.localRoot, sync);
    await f.handlers['desktop:projects-ready'](s.ev);
    await flushed();
    assert.deepEqual([s.sent[0].request.kind, s.sent[0].request.rel, s.sent[0].request.remoteRoot], ['mapped', 'Math/Algebra', '/srv/papers']);
    await f.handlers['desktop:open-native'](s.ev, [path.join(sync, 'Math', 'Algebra', 'parent.webaitex')]);
    assert.deepEqual([s.sent[1].request.rel, s.sent[1].request.open], ['Math', 'Algebra/main.tex']);
    await f.handlers['desktop:open-native'](s.ev, [tmp]);
    assert.equal(s.sent[2].request.reason, 'outside-mapping');
    // Another server has its own pairing.
    const other = fakeShell('remote', 'https://other.example.org');
    other.data.mappings = s.data.mappings;
    const f2 = fakeElectron();
    setupProjects(f2.electron, other.shell);
    assert.equal((await f2.handlers['desktop:mapping'](other.ev)).mapping, null);
    f.handlers['desktop:dismiss-pairing'](s.ev);
    f.handlers['desktop:remove-mapping'](s.ev);
    m = await f.handlers['desktop:mapping'](s.ev);
    assert.deepEqual(m, { mapping: null, dismissed: true });
    await f.handlers['desktop:open-native'](s.ev, [path.join(sync, 'Math')]);
    assert.equal(s.sent[3].request.reason, 'no-mapping');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
