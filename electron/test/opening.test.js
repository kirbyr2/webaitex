'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { parseEntry, windowsToWsl, toBackendPath, pathsFromArgv, localTarget, linkTargetFor, recentLabels, within } = require('../src/shared/opening');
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
    assert.deepEqual(a, b, JSON.stringify(c));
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
  // Links are not paths; Copy WebAiTeX Link's paths are not opened.
  assert.deepEqual(pathsFromArgv(['/opt/w/webaitex-remote', 'webaitex://tex.example.org:443/open?repo=a'], { isPackaged: true, cwd: '/', platform: 'linux' }), []);
  assert.deepEqual(pathsFromArgv(['electron', '.', 'webaitex://h:1/open?repo=a'], { isPackaged: false, cwd: '/', platform: 'linux' }), []);
  assert.deepEqual(pathsFromArgv(['/opt/w/webaitex-remote', '--copy-webaitex-link', '/home/mei/a.tex'], { isPackaged: true, cwd: '/', platform: 'linux' }), []);
});

test('Remote: local folders and entries translate through the local root', () => {
  const mac = '/Users/mei/Papers';
  const win = 'D:\\Papers';
  // The example: Math/Algebra/Algebra.webaitex (empty) names Math/Algebra.
  assert.deepEqual(localTarget({ target: '/Users/mei/Papers/Math/Algebra/Algebra.webaitex', entry: parseEntry(''), localRoot: mac, platform: 'darwin' }),
    { ok: true, rel: 'Math/Algebra', open: null, localRepo: '/Users/mei/Papers/Math/Algebra' });
  assert.deepEqual(localTarget({ target: 'D:\\Papers\\Math\\Algebra\\Algebra.webaitex', entry: parseEntry(''), localRoot: win, platform: 'win32' }),
    { ok: true, rel: 'Math/Algebra', open: null, localRepo: 'D:\\Papers\\Math\\Algebra' });
  // A parent repository named with .. (within the root), and its document.
  const parent = localTarget({ target: 'D:\\Papers\\Math\\Algebra\\parent.webaitex', entry: parseEntry('{"repository":"..","open":"Algebra/main.tex"}'), localRoot: win, platform: 'win32' });
  assert.deepEqual([parent.rel, parent.open], ['Math', 'Algebra/main.tex']);
  // Folders, the root itself, spaces, and Windows's case-insensitive paths.
  assert.equal(localTarget({ target: '/Users/mei/Papers', localRoot: mac, platform: 'darwin' }).rel, '.');
  assert.equal(localTarget({ target: 'd:\\papers\\My Notes\\Topology', localRoot: win, platform: 'win32' }).rel, 'My Notes/Topology');
  // Outside the root, no root, invalid entries.
  assert.equal(localTarget({ target: '/Users/mei/Papers/x.webaitex', entry: parseEntry('{"repository":".."}'), localRoot: mac, platform: 'darwin' }).reason, 'outside-root');
  assert.equal(localTarget({ target: '/Users/mei/PapersOld/A', localRoot: mac, platform: 'darwin' }).reason, 'outside-root');
  assert.equal(localTarget({ target: '/Users/mei/Papers/A', localRoot: null, platform: 'darwin' }).reason, 'no-root');
  assert.equal(localTarget({ target: '/Users/mei/Papers/A/x.webaitex', entry: parseEntry('{"open":"a.tex"}'), localRoot: mac, platform: 'darwin' }).reason, 'open-without-repository');
  // Another local root holding the same tree gives the same relative path.
  assert.equal(localTarget({ target: '/Volumes/Sync/Math/Algebra', localRoot: '/Volumes/Sync', platform: 'darwin' }).rel, 'Math/Algebra');
  assert.ok(within('C:\\', 'C:\\x', 'win32'));
  assert.ok(!within('/a/b', '/a/bc', 'linux'));
});

test('Copy WebAiTeX Link from the file manager: repository and file relative to the root', () => {
  const repos = new Set(['/r/papers/algebra', 'D:\\Sync\\papers\\algebra']);
  const isRepo = (d) => repos.has(d);
  assert.deepEqual(linkTargetFor({ native: '/r/papers/algebra/ch 1/main (v2).tex', isDir: false, root: '/r', isRepo, platform: 'linux' }), { repo: 'papers/algebra', file: 'ch 1/main (v2).tex' });
  assert.deepEqual(linkTargetFor({ native: '/r/papers/algebra', isDir: true, root: '/r', isRepo, platform: 'linux' }), { repo: 'papers/algebra', file: '' });
  // No repository above it: the folder itself.
  assert.deepEqual(linkTargetFor({ native: '/r/notes/x.md', isDir: false, root: '/r', isRepo, platform: 'linux' }), { repo: 'notes', file: 'x.md' });
  assert.deepEqual(linkTargetFor({ native: 'D:\\Sync\\papers\\algebra\\main.tex', isDir: false, root: 'D:\\Sync', isRepo, platform: 'win32' }), { repo: 'papers/algebra', file: 'main.tex' });
  // Outside the root, or no root: no link.
  assert.equal(linkTargetFor({ native: '/home/mei/Downloads/a.tex', isDir: false, root: '/r', isRepo, platform: 'linux' }), null);
  assert.equal(linkTargetFor({ native: '/r/a.tex', isDir: false, root: null, isRepo, platform: 'linux' }), null);
  // A repository above the root is not used.
  assert.deepEqual(linkTargetFor({ native: '/r/papers/algebra/x.tex', isDir: false, root: '/r/papers/algebra', isRepo: (d) => d === '/r/papers', platform: 'linux' }), { repo: '.', file: 'x.tex' });
});

const noop = () => {};
const projectActions = { about: noop, changeServer: noop, closeWindow: noop, toggleDevTools: noop, help: noop, reportIssue: noop, github: noop, showServerLog: noop, setKeepInBackground: noop,
  openFolder: noop, openEntry: noop, newRepo: noop, createEntry: noop, openRecent: noop, clearRecent: noop, root: noop, setIntegration: noop };

test('File menu: project actions per edition, Open Recent, translated, no shortcuts', () => {
  for (const platform of ['darwin', 'win32', 'linux']) {
    for (const lang of LANGUAGES) {
      const t = (k, v) => translate(lang, k, v);
      const local = buildMenuTemplate({ platform, edition: 'local', appName: 'WebAiTeX', t, actions: projectActions, projects: { recent: [{ label: 'R&D', path: '/home/mei/R&D' }], integration: { available: true, installed: true } } });
      const file = local[platform === 'darwin' ? 1 : 0].submenu;
      const ids = file.map((i) => i.id).filter(Boolean);
      for (const id of ['open-folder', 'open-entry', 'open-recent', 'new-repo', 'create-entry', 'file-manager']) assert.ok(ids.includes(id), `${platform} ${lang} ${id}`);
      assert.ok(!ids.includes('root'));
      const recent = file.find((i) => i.id === 'open-recent').submenu;
      assert.equal(recent[0].label, platform === 'darwin' ? 'R&D' : 'R&&D', 'an & in a folder name is not a mnemonic');
      assert.equal(recent.at(-1).id, 'clear-recent');
      assert.equal(file.find((i) => i.id === 'file-manager').checked, true);
      for (const i of file.flatMap((x) => [x, ...(x.submenu || [])])) {
        if (i.id && /^(open|new-repo|create|recent|clear|file-manager)/.test(i.id)) assert.ok(!('accelerator' in i));
        if (i.label) assert.ok(!/\{\w+\}/.test(i.label), `${lang}: ${i.label}`);
      }
      const remote = buildMenuTemplate({ platform, edition: 'remote', appName: 'WebAiTeX Remote', t, actions: projectActions, projects: {} });
      const rids = remote[platform === 'darwin' ? 1 : 0].submenu.map((i) => i.id).filter(Boolean);
      for (const id of ['open-folder', 'open-entry', 'root', 'change-server']) assert.ok(rids.includes(id), `${platform} remote ${id}`);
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
  // Copy WebAiTeX Link on files and folders; webaitex:// only when no program has it, removed only when ours.
  assert.ok(w.install.some((a) => a[1] === 'HKCU\\Software\\Classes\\*\\shell\\WebAiTeXCopyLink\\command' && a.some((x) => /--copy-webaitex-link "%1"$/.test(x))));
  assert.ok(!w.install.some((a) => a[1].startsWith('HKCU\\Software\\Classes\\webaitex')), 'the protocol is written separately, after a check');
  assert.deepEqual(w.protocol.query, ['query', 'HKCU\\Software\\Classes\\webaitex\\shell\\open\\command', '/ve']);
  assert.ok(w.protocol.install.some((a) => a.includes('URL Protocol')));
  assert.ok(w.protocol.install.some((a) => a[1].endsWith('webaitex\\shell\\open\\command') && a.includes('"C:\\Users\\mei\\AppData\\Local\\WebAiTeX\\webaitex-desktop.exe" "%1"')));

  const files = linuxFiles({ edition: 'remote', exe: '/opt/WebAiTeX Remote/webaitex-remote', icon: '/opt/WebAiTeX Remote/icon.png', label: 'Open in WebAiTeX Remote', entryLabel: 'WebAiTeX project entry' });
  const desktop = files.find((f) => f.file.endsWith('-open.desktop')).text;
  assert.match(desktop, /^MimeType=application\/x-webaitex-entry;x-scheme-handler\/webaitex;$/m, 'no inode/directory: folders keep their default application');
  assert.match(desktop, /^NoDisplay=true$/m);
  assert.match(desktop, /^Exec="\/opt\/WebAiTeX Remote\/webaitex-remote" %U$/m);
  assert.ok(files.some((f) => f.file.includes('nautilus/scripts/Copy WebAiTeX Link (Remote)') && f.text.includes('--copy-webaitex-link')));
  assert.ok(files.some((f) => f.file.endsWith('-copy-link.nemo_action')));
  assert.match(files.find((f) => f.file.includes('kio/servicemenus')).text, /\[Desktop Action copylink\]\nName=Copy WebAiTeX Link\nExec=.*--copy-webaitex-link %F/);
  assert.equal(files.find((f) => f.file.includes('nautilus')).mode, 0o755);
  assert.equal(execWord('/usr/bin/a'), '/usr/bin/a');
  assert.equal(execWord('/x/$y "z"'), '"/x/\\$y \\"z\\""');

  const mac = macWorkflow({ appBundle: '/Applications/WebAiTeX Remote.app', label: 'Open in WebAiTeX Remote', uti: 'io.github.kirbyr2.webaitex.entry' });
  assert.match(mac['Contents/document.wflow'], /open -a &quot;\/Applications\/WebAiTeX Remote\.app&quot; &quot;\$@&quot;/);
  assert.match(mac['Contents/Info.plist'], /<string>Open in WebAiTeX Remote<\/string>/);
  assert.match(mac['Contents/Info.plist'], /com\.apple\.finder/);
  const copy = macWorkflow({ appBundle: '/Applications/WebAiTeX Remote.app', label: 'Copy WebAiTeX Link (Remote)', uti: '', command: '"/Applications/WebAiTeX Remote.app/Contents/MacOS/WebAiTeX Remote" --copy-webaitex-link "$@"', fileTypes: ['public.item'] });
  assert.match(copy['Contents/document.wflow'], /--copy-webaitex-link &quot;\$@&quot;/);
  assert.match(copy['Contents/Info.plist'], /<string>public\.item<\/string>/);
});

// ---------------------------------------------------------------------------
// The main process, with a fake Electron and several windows.

function fakeElectron() {
  const handlers = {};
  const app = Object.assign(new EventEmitter(), { isPackaged: false, getName: () => 'WebAiTeX', whenReady: () => new Promise(() => {}), isReady: () => true });
  const dialogs = [];
  const boxes = [];
  const clip = [];
  const dialog = { showOpenDialog: async (_w, o) => { dialogs.push(o); return dialog.next || { canceled: true, filePaths: [] }; }, showMessageBox: async (_w, o) => { boxes.push(o); return { response: 1 }; } };
  const BrowserWindow = { fromWebContents: (wc) => wc.owner };
  const Notification = { isSupported: () => false };
  return { electron: { app, ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, dialog, BrowserWindow, Notification, clipboard: { writeText: (x) => clip.push(x) } }, handlers, app, dialogs, dialog, boxes, clip };
}
function fakeShell(edition, { origin = 'https://tex.example.org', serverRoot = null, localRoot = null } = {}) {
  const data = {};
  const list = [];
  let n = 0;
  let clock = 0;
  const shell = {
    edition, store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } }, t: (k, v) => translate('en', k, v),
    origin, isAppUrl: (u) => u.startsWith(`${origin}/`), rebuildMenu: () => { data.rebuilt = (data.rebuilt || 0) + 1; }, background: {},
    entries: () => list,
    entryOf: (win) => list.find((e) => e.win === win) || null,
    lastEntry: () => list.slice().sort((a, b) => b.lastUsed - a.lastUsed)[0] || null,
    showEntry: (e) => { clock += 1; e.lastUsed = clock; },
    newWindow: () => {
      n += 1;
      const sent = [];
      const win = { id: n, isDestroyed: () => false };
      const contents = { owner: win, mainFrame: { url: `${origin}/` }, isDestroyed: () => false, getURL: () => `${origin}/`, send: (_ch, msg) => sent.push(msg) };
      const e = { id: n, win, repo: null, lastUsed: (clock += 1), sent, ev: { sender: contents, senderFrame: contents.mainFrame } };
      list.push(e);
      return e;
    },
    serverRoot: () => serverRoot,
    localRoot: () => localRoot,
    ownServer: () => ({ protocol: 'https', host: 'tex.example.org', port: 443 }),
    showRootDialog: () => { data.rootDialog = (data.rootDialog || 0) + 1; },
  };
  return { shell, data, list };
}
const flushed = () => new Promise((r) => setImmediate(r));

test('opens wait for the page, go to the right window, and only the server’s page may ask', async () => {
  const { setupProjects } = require('../src/shared/projects');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-open-')));
  try {
    fs.mkdirSync(path.join(tmp, 'Papers', 'Algebra'), { recursive: true });
    fs.mkdirSync(path.join(tmp, 'Papers', 'Topology'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'Papers', 'Algebra', 'Algebra.webaitex'), '');
    fs.writeFileSync(path.join(tmp, 'notes.txt'), 'x');
    const f = fakeElectron();
    const s = fakeShell('local');
    const p = setupProjects(f.electron, s.shell);
    // No window yet: opening a folder makes one, and the open waits for its page.
    p.secondInstance(['electron', '.', '--edition=local', path.join(tmp, 'Papers', 'Algebra')], tmp); // run from source
    assert.equal(s.list.length, 1);
    const w1 = s.list[0];
    f.app.emit('open-file', { preventDefault() {} }, path.join(tmp, 'notes.txt'));
    assert.equal(s.list.length, 1, 'the last used window, not another one');
    assert.equal(w1.sent.length, 0);
    const foreign = { sender: w1.ev.sender, senderFrame: { url: 'https://evil.example/' } };
    assert.throws(() => f.handlers['desktop:projects-ready'](foreign), /not allowed/);
    const info = await f.handlers['desktop:projects-ready'](w1.ev);
    assert.equal(info.edition, 'local');
    await flushed();
    assert.deepEqual(w1.sent.map((m) => m.request.kind), ['folder', 'error']);
    assert.equal(w1.sent[0].request.path, path.join(tmp, 'Papers', 'Algebra'));
    assert.equal(w1.sent[1].request.reason, 'unsupported');
    // An entry: the server reads it (the same rules as the repository browser's Open).
    await f.handlers['desktop:open-native'](w1.ev, [path.join(tmp, 'Papers', 'Algebra', 'Algebra.webaitex')]);
    assert.deepEqual([w1.sent[2].request.kind, w1.sent[2].request.path], ['entry', path.join(tmp, 'Papers', 'Algebra', 'Algebra.webaitex')]);
    // A reload: opens wait again.
    p.pageReset(w1.id);
    p.openNative([path.join(tmp, 'gone')]);
    assert.equal(w1.sent.length, 3);
    await f.handlers['desktop:projects-ready'](w1.ev);
    await flushed();
    assert.equal(w1.sent[3].request.reason, 'missing');

    // Two windows: a project goes to the window that shows it, otherwise to the last used one.
    w1.repo = path.join(tmp, 'Papers', 'Algebra');
    const w2 = s.shell.newWindow();
    await f.handlers['desktop:projects-ready'](w2.ev);
    p.openNative([path.join(tmp, 'Papers', 'Algebra')]);
    assert.equal(w1.sent.at(-1).request.path, path.join(tmp, 'Papers', 'Algebra'));
    assert.equal(w2.sent.length, 0);
    p.openNative([path.join(tmp, 'Papers', 'Topology')]);
    assert.equal(w1.sent.at(-1).request.path, path.join(tmp, 'Papers', 'Topology'), 'shown nowhere: the last used window (w1, which just opened Algebra)');
    assert.equal(w1.sent.length + w2.sent.length, 6);
    // Open projects in a new window: a third window (still the existing one for a shown repository).
    s.data.openInNewWindow = true;
    p.openNative([path.join(tmp, 'Papers', 'Topology')]);
    assert.equal(s.list.length, 3);
    p.openNative([path.join(tmp, 'Papers', 'Algebra')]);
    assert.equal(s.list.length, 3);
    s.data.openInNewWindow = false;
    // A closed window's queue is dropped.
    p.windowClosed(3);
    s.list.pop();

    // File menu (the focused window): cancelled dialogs open nothing; New Git Repository sends the chosen folder.
    const before = s.list.map((e) => e.sent.length);
    await p.menuActions.openFolder();
    assert.deepEqual(s.list.map((e) => e.sent.length), before);
    f.dialog.next = { canceled: false, filePaths: [path.join(tmp, 'Papers')] };
    await p.menuActions.newRepo();
    const last = s.shell.lastEntry();
    assert.deepEqual([last.sent.at(-1).type, last.sent.at(-1).action, last.sent.at(-1).path], ['menu', 'new-repo', path.join(tmp, 'Papers')]);
    assert.ok(f.dialogs.every((d) => d.properties.includes('openDirectory') || d.properties.includes('openFile')));
    // Open Recent from the page's list (server paths only).
    await f.handlers['desktop:set-recent'](w1.ev, ['/home/mei/Papers/Algebra', 'relative', 7]);
    assert.deepEqual(p.menuProjects().recent, [{ path: '/home/mei/Papers/Algebra', label: 'Algebra' }]);
    p.menuActions.clearRecent();
    assert.deepEqual(p.menuProjects().recent, []);
    assert.equal(s.shell.lastEntry().sent.at(-1).action, 'clear-recent');
    await assert.rejects(async () => f.handlers['desktop:run'](w1.ev, 'pairing'), /not allowed/);
    // Links: their target, to the window that shows its repository (absolute or relative to the server root).
    p.openTarget({ repo: path.join(tmp, 'Papers', 'Algebra'), file: 'main.tex' });
    assert.deepEqual(w1.sent.at(-1).request, { kind: 'target', repo: path.join(tmp, 'Papers', 'Algebra'), file: 'main.tex' });
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Remote: the local root, per server, and opens through it (cold start, sign-in, entries, links)', async () => {
  const { setupProjects } = require('../src/shared/projects');
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-remote-')));
  try {
    const sync = path.join(tmp, 'My Papers');
    fs.mkdirSync(path.join(sync, 'Math', 'Algebra', '.git'), { recursive: true });
    fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'Algebra.webaitex'), '');
    fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'main (v2).tex'), 'x');
    fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'parent.webaitex'), '{"repository":"..","open":"Algebra/main.tex"}');
    const f = fakeElectron();
    const s = fakeShell('remote', { serverRoot: '/srv/papers', localRoot: sync });
    const p = setupProjects(f.electron, s.shell);
    // Launched by double-clicking an entry before connecting and signing in: delivered afterwards.
    p.openNative([path.join(sync, 'Math', 'Algebra', 'Algebra.webaitex')]);
    const w = s.list[0];
    assert.equal(w.sent.length, 0);
    await f.handlers['desktop:projects-ready'](w.ev);
    await flushed();
    assert.deepEqual([w.sent[0].request.kind, w.sent[0].request.rel, w.sent[0].request.localRoot], ['relative', 'Math/Algebra', sync]);
    await f.handlers['desktop:open-native'](w.ev, [path.join(sync, 'Math', 'Algebra', 'parent.webaitex')]);
    assert.deepEqual([w.sent[1].request.rel, w.sent[1].request.open], ['Math', 'Algebra/main.tex']);
    await f.handlers['desktop:open-native'](w.ev, [tmp]);
    assert.deepEqual([w.sent[2].request.kind, w.sent[2].request.reason], ['relative-error', 'outside-root']);
    // A folder already shown (relative to the cached server root) goes to its window.
    w.repo = '/srv/papers/Math/Algebra';
    const w2 = s.shell.newWindow();
    await f.handlers['desktop:projects-ready'](w2.ev);
    p.openNative([path.join(sync, 'Math', 'Algebra')]);
    assert.equal(w.sent.at(-1).request.rel, 'Math/Algebra');
    assert.equal(w2.sent.length, 0);
    p.openTarget({ repo: 'Math/Algebra', file: 'main.tex' });
    assert.deepEqual(w.sent.at(-1).request, { kind: 'target', repo: 'Math/Algebra', file: 'main.tex' });
    // Copy WebAiTeX Link from the file manager: relative to the local root, names the server copy.
    assert.equal(p.copyLinkFromArgv(['/opt/w/webaitex-remote', '--copy-webaitex-link', path.join(sync, 'Math', 'Algebra', 'main (v2).tex')], tmp), true);
    assert.equal(f.clip.length, 1);
    assert.match(f.clip[0], /^webaitex:\/\/tex\.example\.org(:443)?\/open\?/);
    assert.match(f.clip[0], /repo=Math%2FAlgebra|repo=Math\/Algebra/);
    assert.match(f.clip[0], /main%20%28v2%29\.tex/);
    // Outside the local root: explained, with Root….
    p.copyLinkFromArgv(['x', '--copy-webaitex-link', path.join(tmp, 'elsewhere.tex')], tmp);
    await flushed();
    assert.equal(f.clip.length, 1);
    assert.equal(f.boxes.at(-1).title, translate('en', 'copyLinkOutsideTitle'));
    assert.equal(p.copyLinkFromArgv(['x', '/a/b'], tmp), false);
    // No local root for this server.
    const f2 = fakeElectron();
    const s2 = fakeShell('remote', { origin: 'https://other.example.org', serverRoot: '/srv', localRoot: null });
    const p2 = setupProjects(f2.electron, s2.shell);
    p2.openNative([path.join(sync, 'Math')]);
    await f2.handlers['desktop:projects-ready'](s2.list[0].ev);
    await flushed();
    assert.equal(s2.list[0].sent[0].request.reason, 'no-root');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
