'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { parseEntry, pathsFromArgv, openRequest, linkTargetFor, recentLabels, within } = require('../src/shared/opening');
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

test('command-line arguments: folders and entries, without switches or the app directory', () => {
  assert.deepEqual(pathsFromArgv(['/opt/WebAiTeX/webaitex-desktop', '--no-sandbox', '/home/mei/Papers'], { isPackaged: true, cwd: '/', platform: 'linux' }), ['/home/mei/Papers']);
  assert.deepEqual(pathsFromArgv(['electron', '.', 'Algebra.webaitex'], { isPackaged: false, cwd: '/home/mei/Papers', platform: 'linux' }), ['/home/mei/Papers/Algebra.webaitex']);
  assert.deepEqual(pathsFromArgv(['C:\\Users\\mei\\AppData\\Local\\Programs\\WebAiTeX\\webaitex-desktop.exe', 'D:\\Papers\\Math'], { isPackaged: true, cwd: 'C:\\', platform: 'win32' }), ['D:\\Papers\\Math']);
  assert.deepEqual(pathsFromArgv(['/Applications/WebAiTeX.app/Contents/MacOS/WebAiTeX', '-psn_0_12345'], { isPackaged: true, cwd: '/', platform: 'darwin' }), []);
  // Links are not paths; Copy WebAiTeX Link's paths are not opened.
  assert.deepEqual(pathsFromArgv(['/opt/w/webaitex-desktop', 'webaitex://tex.example.org:443/open?repo=a'], { isPackaged: true, cwd: '/', platform: 'linux' }), []);
  assert.deepEqual(pathsFromArgv(['electron', '.', 'webaitex://h:1/open?repo=a'], { isPackaged: false, cwd: '/', platform: 'linux' }), []);
  assert.deepEqual(pathsFromArgv(['/opt/w/webaitex-desktop', '--copy-webaitex-link', '/home/mei/a.tex'], { isPackaged: true, cwd: '/', platform: 'linux' }), []);
});

test('what the app sends a server: its kind, the native path, (Another server) the path relative to its local root, an entry\'s content', () => {
  const mac = '/Users/mei/Papers';
  const win = 'D:\\Papers';
  assert.deepEqual(openRequest({ native: '/Users/mei/Papers/Math/Algebra', kind: 'remote', localRoot: mac, platform: 'darwin' }),
    { native: '/Users/mei/Papers/Math/Algebra', rel: 'Math/Algebra', isEntry: false, entry: null, kind: 'remote' });
  // This computer: the native path only.
  assert.deepEqual(openRequest({ native: '/Users/mei/Papers/Math/Algebra', kind: 'local', localRoot: mac, platform: 'darwin' }),
    { native: '/Users/mei/Papers/Math/Algebra', rel: null, isEntry: false, entry: null, kind: 'local' });
  assert.deepEqual(openRequest({ native: 'D:\\Papers\\Math\\Algebra\\Algebra.webaitex', isEntry: true, entryText: '', kind: 'remote', localRoot: win, platform: 'win32' }),
    { native: 'D:\\Papers\\Math\\Algebra\\Algebra.webaitex', rel: 'Math/Algebra/Algebra.webaitex', isEntry: true, entry: '', kind: 'remote' });
  // The root itself, Windows's case-insensitive paths, spaces.
  assert.equal(openRequest({ native: '/Users/mei/Papers', kind: 'remote', localRoot: mac, platform: 'darwin' }).rel, '.');
  assert.equal(openRequest({ native: 'd:\\papers\\My Notes\\Topology', kind: 'remote', localRoot: win, platform: 'win32' }).rel, 'My Notes/Topology');
  // Outside the local root, or none: only the native path (the server explains).
  assert.equal(openRequest({ native: '/Users/mei/PapersOld/A', kind: 'remote', localRoot: mac, platform: 'darwin' }).rel, null);
  assert.equal(openRequest({ native: '/Users/mei/Papers/A', kind: 'remote', localRoot: null, platform: 'darwin' }).rel, null);
  // An entry too large to send: the server reads its own copy or says so.
  assert.equal(openRequest({ native: '/a/x.webaitex', isEntry: true, entryText: 'x'.repeat(70000), platform: 'linux' }).entry, null);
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
const projectActions = { about: noop, closeWindow: noop, toggleDevTools: noop, help: noop, reportIssue: noop, github: noop, showServerLog: noop, setKeepInBackground: noop,
  newWindow: noop, newWindowOn: noop, switchServer: noop, manageServers: noop, openLink: noop, setLanguage: noop,
  openFolder: noop, openEntry: noop, newRepo: noop, createEntry: noop, openRecent: noop, clearRecent: noop, root: noop, setIntegration: noop };

test('File menu: project actions for every server, Open Recent, translated, no shortcuts', () => {
  const servers = [{ id: 'h', label: '🖥 localhost:9328' }, { id: 'v', label: '🌐 tex.example.org' }];
  for (const platform of ['darwin', 'win32', 'linux']) {
    for (const lang of LANGUAGES) {
      const t = (k, v) => translate(lang, k, v);
      const tpl = buildMenuTemplate({ platform, appName: 'WebAiTeX', t, actions: projectActions, servers, currentServer: 'v', projects: { filters: [{ label: 'exercises.webaitex', path: '/home/mei/exercises.webaitex' }], recent: [{ label: 'R&D', path: '/home/mei/R&D' }], integration: { available: true, installed: true } } });
      const file = tpl[platform === 'darwin' ? 1 : 0].submenu;
      const ids = file.map((i) => i.id).filter(Boolean);
      for (const id of ['new-window', 'new-window-on', 'open-folder', 'open-entry', 'open-recent', 'open-link', 'new-repo', 'create-entry', 'servers', 'root', 'file-manager']) assert.ok(ids.includes(id), `${platform} ${lang} ${id}`);
      const recent = file.find((i) => i.id === 'open-recent').submenu;
      assert.deepEqual(recent.slice(0, 2).map((i) => i.label || i.type), ['exercises.webaitex', 'separator'], 'the filter files before the repositories (update46)');
      assert.equal(recent[2].label, platform === 'darwin' ? 'R&D' : 'R&&D', 'an & in a folder name is not a mnemonic');
      assert.equal(recent.at(-1).id, 'clear-recent');
      assert.equal(file.find((i) => i.id === 'file-manager').checked, true);
      const sv = file.find((i) => i.id === 'servers').submenu;
      assert.deepEqual(sv.filter((i) => i.type === 'checkbox').map((i) => [i.id, i.checked]), [['server-h', false], ['server-v', true]]);
      assert.equal(sv.at(-1).id, 'manage-servers');
      assert.equal(file.find((i) => i.id === 'root').enabled, true);
      for (const i of file.flatMap((x) => [x, ...(x.submenu || [])])) {
        if (i.id && /^(open|new-repo|create|recent|clear|file-manager)/.test(i.id)) assert.ok(!('accelerator' in i));
        if (i.label) assert.ok(!/\{\w+\}/.test(i.label), `${lang}: ${i.label}`);
      }
    }
  }
  const empty = buildMenuTemplate({ platform: 'linux', appName: 'WebAiTeX', t: (k, v) => translate('en', k, v), actions: projectActions, projects: { recent: [] } })[0].submenu;
  const recent = empty.find((i) => i.id === 'open-recent').submenu;
  assert.equal(recent[0].enabled, false);
  assert.equal(recent.find((i) => i.id === 'clear-recent').enabled, false);
  assert.equal(empty.find((i) => i.id === 'root').enabled, false, 'Root… needs a window on a server');
  assert.equal(empty.find((i) => i.id === 'servers').submenu[0].enabled, false, 'no servers yet');
  assert.deepEqual(recentLabels(['/a/x/paper', '/b/y/paper', '/c/notes']), ['paper (x)', 'paper (y)', 'notes']);
});

test('file-manager integration never takes over how folders open', () => {
  const w = windowsPlan({ exe: 'C:\\Users\\mei\\AppData\\Local\\WebAiTeX\\webaitex-desktop.exe', label: 'Open in WebAiTeX', entryLabel: 'WebAiTeX project entry' });
  const keys = w.install.map((a) => a[1]);
  assert.ok(keys.every((k) => k.startsWith('HKCU\\Software\\Classes\\')), 'the current user only');
  assert.ok(!keys.some((k) => /Directory\\shell$/.test(k) || /\\Folder\\/.test(k)), 'no change to the default folder verb');
  assert.ok(w.install.some((a) => a[1].endsWith('Directory\\shell\\WebAiTeX\\command') && a.includes('"C:\\Users\\mei\\AppData\\Local\\WebAiTeX\\webaitex-desktop.exe" "%V"')));
  assert.ok(!w.install.some((a) => a[1] === 'HKCU\\Software\\Classes\\.webaitex' && a.includes('/ve')), '.webaitex gets a default only when it has none (setDefault, checked first)');
  assert.equal(windowsPlan({ exe: 'x', label: 'l', entryLabel: 'e' }).progId, 'WebAiTeX.Entry');
  // Copy WebAiTeX Link on files and folders; webaitex:// only when no program has it, removed only when ours.
  assert.ok(w.install.some((a) => a[1] === 'HKCU\\Software\\Classes\\*\\shell\\WebAiTeXCopyLink\\command' && a.some((x) => /--copy-webaitex-link "%1"$/.test(x))));
  assert.ok(!w.install.some((a) => a[1].startsWith('HKCU\\Software\\Classes\\webaitex')), 'the protocol is written separately, after a check');
  assert.deepEqual(w.protocol.query, ['query', 'HKCU\\Software\\Classes\\webaitex\\shell\\open\\command', '/ve']);
  assert.ok(w.protocol.install.some((a) => a.includes('URL Protocol')));
  assert.ok(w.protocol.install.some((a) => a[1].endsWith('webaitex\\shell\\open\\command') && a.includes('"C:\\Users\\mei\\AppData\\Local\\WebAiTeX\\webaitex-desktop.exe" "%1"')));

  const files = linuxFiles({ exe: '/opt/WebAiTeX App/webaitex-desktop', icon: '/opt/WebAiTeX App/icon.png', label: 'Open in WebAiTeX', entryLabel: 'WebAiTeX project entry' });
  const desktop = files.find((f) => f.file.endsWith('-open.desktop')).text;
  assert.match(desktop, /^MimeType=application\/x-webaitex-entry;x-scheme-handler\/webaitex;$/m, 'no inode/directory: folders keep their default application');
  assert.match(desktop, /^NoDisplay=true$/m);
  assert.match(desktop, /^Exec="\/opt\/WebAiTeX App\/webaitex-desktop" %U$/m);
  assert.ok(files.some((f) => f.file.includes('nautilus/scripts/Copy WebAiTeX Link') && f.text.includes('--copy-webaitex-link')));
  assert.ok(files.some((f) => f.file.endsWith('-copy-link.nemo_action')));
  assert.match(files.find((f) => f.file.includes('kio/servicemenus')).text, /\[Desktop Action copylink\]\nName=Copy WebAiTeX Link\nExec=.*--copy-webaitex-link %F/);
  assert.equal(files.find((f) => f.file.includes('nautilus')).mode, 0o755);
  assert.equal(execWord('/usr/bin/a'), '/usr/bin/a');
  assert.equal(execWord('/x/$y "z"'), '"/x/\\$y \\"z\\""');

  const mac = macWorkflow({ appBundle: '/Applications/WebAiTeX.app', label: 'Open in WebAiTeX', uti: 'io.github.kirbyr2.webaitex.entry' });
  assert.match(mac['Contents/document.wflow'], /open -a &quot;\/Applications\/WebAiTeX\.app&quot; &quot;\$@&quot;/);
  assert.match(mac['Contents/Info.plist'], /<string>Open in WebAiTeX<\/string>/);
  assert.match(mac['Contents/Info.plist'], /com\.apple\.finder/);
  const copy = macWorkflow({ appBundle: '/Applications/WebAiTeX.app', label: 'Copy WebAiTeX Link', uti: '', command: '"/Applications/WebAiTeX.app/Contents/MacOS/WebAiTeX" --copy-webaitex-link "$@"', fileTypes: ['public.item'] });
  assert.match(copy['Contents/document.wflow'], /--copy-webaitex-link &quot;\$@&quot;/);
  assert.match(copy['Contents/Info.plist'], /<string>public\.item<\/string>/);
});

