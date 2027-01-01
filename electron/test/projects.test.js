// Opening folders, entries and links in the main process (shared/projects.js),
// with a fake Electron, a server of each kind and several windows: every open
// is resolved by a server (POST /api/desktop/resolve), in the order focused
// window → other windows by last use → the default server. This computer sees
// folders by their native path; Another server only entries, through its
// local root, and sends folders to its repository browser.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { translate } = require('../src/shared/i18n');
const { setupProjects, resolveWith } = require('../src/shared/projects');

function fakeElectron() {
  const handlers = {};
  const app = Object.assign(new EventEmitter(), { isPackaged: false, getName: () => 'WebAiTeX', whenReady: () => new Promise(() => {}), isReady: () => true });
  const dialogs = [];
  const boxes = [];
  const clip = [];
  const dialog = {
    showOpenDialog: async (_w, o) => { dialogs.push(o); return dialog.next || { canceled: true, filePaths: [] }; },
    showMessageBox: async (_w, o) => { boxes.push(o); return { response: 1 }; },
  };
  const BrowserWindow = { fromWebContents: (wc) => wc.owner };
  const Notification = { isSupported: () => false };
  return { electron: { app, ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; } }, dialog, BrowserWindow, Notification, clipboard: { writeText: (x) => clip.push(x) } }, handlers, app, dialogs, dialog, boxes, clip };
}

/**
 * servers: { id: { kind, origin, root (the server root), localRoot, signedIn, sees(path) → server path | null } }.
 * The fake server answers like server/desktopresolve.js for the kind it is told.
 */
function fakeShell(servers, { defaultId = null } = {}) {
  const data = {};
  const list = [];
  const asked = [];
  let n = 0;
  let clock = 0;
  const fetchFor = (id) => async (url, init) => {
    const sv = servers[id];
    assert.equal(new URL(url).pathname, '/api/desktop/resolve');
    assert.equal(init.method, 'POST');
    const req = JSON.parse(init.body);
    asked.push([id, req]);
    if (!sv.signedIn) return { ok: false, status: 401, json: async () => ({ error: 'sign in' }) };
    assert.equal(req.kind, sv.kind, 'the app tells the server its kind');
    let body;
    if (req.kind === 'remote' && !req.isEntry) body = { ok: false, reason: 'repository-browser', message: 'browser', root: sv.root };
    else if (req.kind === 'remote' && !req.rel) body = { ok: false, reason: 'no-local-root', message: 'no local root', root: sv.root };
    else {
      const p = sv.sees(req.kind === 'remote' ? req.rel : req.native);
      body = !p ? { ok: false, reason: 'not-found', message: 'not found', root: sv.root }
        : req.isEntry && JSON.parse(req.entry || '{}').projects ? { ok: true, kind: 'filter', path: p }
          : req.isEntry ? { ok: true, kind: 'entry', repo: path.dirname(p), open: JSON.parse(req.entry || '{}').open || null }
          : { ok: true, kind: 'folder', path: p };
    }
    return { ok: true, status: 200, json: async () => body };
  };
  const shell = {
    store: { get: (k) => data[k], set: (k, v) => { data[k] = v; } },
    t: (k, v) => translate('en', k, v),
    entries: () => list,
    entryOf: (win) => list.find((e) => e.win === win) || null,
    lastEntry: () => list.slice().sort((a, b) => b.lastUsed - a.lastUsed)[0] || null,
    showEntry: (e) => { clock += 1; e.lastUsed = clock; },
    newWindow: ({ serverId }) => {
      n += 1;
      const sent = [];
      const origin = servers[serverId].origin;
      const win = { id: n, isDestroyed: () => false };
      const contents = { owner: win, mainFrame: { url: `${origin}/` }, isDestroyed: () => false, getURL: () => `${origin}/`, send: (_ch, msg) => sent.push(msg) };
      const e = { id: n, win, serverId, repo: null, lastUsed: (clock += 1), sent, ev: { sender: contents, senderFrame: contents.mainFrame } };
      list.push(e);
      return e;
    },
    fromApp: (ev) => list.some((e) => e.ev.sender === ev.sender && ev.senderFrame === ev.sender.mainFrame && ev.senderFrame.url.startsWith(servers[e.serverId].origin)),
    isServerUrl: (e, url) => url.startsWith(`${servers[e.serverId].origin}/`),
    server: (id) => { const u = new URL(servers[id].origin); return { id, address: { protocol: u.protocol.slice(0, -1), host: u.hostname, port: Number(u.port) || 443 } }; },
    defaultId: () => defaultId,
    kind: (id) => servers[id].kind,
    localRoot: (id) => (servers[id].kind === 'local' ? servers[id].root : servers[id].localRoot),
    serverRoot: (id) => servers[id].root,
    display: (id) => `server ${id}`,
    fetchFor,
    baseUrl: (id) => `${servers[id].origin}/`,
    ensure: async () => {},
    rebuildMenu: () => { data.rebuilt = (data.rebuilt || 0) + 1; },
    showRoot: (id) => { data.rootFor = id; },
  };
  return { shell, data, list, asked };
}
const flushed = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 5; i++) await flushed(); };

test('resolveWith: the answer, sign-in and unreachable', async () => {
  const ok = await resolveWith(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, kind: 'folder', path: '/x' }) }), 'https://a.example/', { native: '/x' });
  assert.deepEqual(ok, { ok: true, kind: 'folder', path: '/x' });
  assert.equal((await resolveWith(async () => ({ ok: false, status: 401, json: async () => ({}) }), 'https://a.example/', {})).reason, 'sign-in');
  assert.equal((await resolveWith(async () => { throw new Error('ECONNREFUSED'); }, 'https://a.example/', {})).reason, 'unreachable');
  assert.equal((await resolveWith(async () => ({ ok: false, status: 500, json: async () => { throw new Error('html'); } }), 'https://a.example/', {})).reason, 'unreachable');
});

/** A tree: this computer's own papers (This computer's root) and a synced copy of the VPS's root. */
function makeTree() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-open-')));
  const sync = path.join(tmp, 'Sync');
  const own = path.join(tmp, 'Own');
  for (const d of ['Math/Algebra', 'Topology']) fs.mkdirSync(path.join(sync, d), { recursive: true });
  fs.mkdirSync(path.join(own, 'Thesis'), { recursive: true });
  fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'parent.webaitex'), '{"repository":"..","open":"Algebra/main.tex"}');
  fs.writeFileSync(path.join(tmp, 'notes.txt'), 'x');
  const servers = {
    // This computer: sees its own folders by their native path.
    h: { kind: 'local', origin: 'http://127.0.0.1:9328', root: own, localRoot: null, signedIn: true, sees: (native) => (native && (native.startsWith(`${own}${path.sep}`) || native === own) ? native : null) },
    // Another server (a VPS): the same tree as Sync, under /srv/papers.
    v: { kind: 'remote', origin: 'https://tex.example.org', root: '/srv/papers', localRoot: sync, signedIn: true, sees: (rel) => `/srv/papers/${rel === '.' ? '' : rel}`.replace(/\/$/, '') },
  };
  return { tmp, sync, own, servers };
}

test('This computer opens folders by their native path; Another server sends a folder to its repository browser and resolves entries through its local root', async () => {
  const { tmp, sync, own, servers } = makeTree();
  try {
    const f = fakeElectron();
    const s = fakeShell(servers, { defaultId: 'v' });
    const p = setupProjects(f.electron, s.shell);

    // No window yet: the default server (Another server) is asked, and says to use the repository browser.
    await p.openNative([path.join(sync, 'Math', 'Algebra')]);
    assert.equal(s.list.length, 0);
    assert.deepEqual(s.asked[0], ['v', { native: path.join(sync, 'Math', 'Algebra'), rel: 'Math/Algebra', isEntry: false, entry: null, kind: 'remote' }]);
    assert.match(f.boxes.at(-1).detail, new RegExp(translate('en', 'openRepositoryBrowser').slice(0, 30)));

    // An entry: through the local root, with its content; the server's window opens it.
    await p.openNative([path.join(sync, 'Math', 'Algebra', 'parent.webaitex')]);
    const wv = s.list[0];
    assert.equal(wv.serverId, 'v');
    assert.deepEqual(s.asked.at(-1)[1], { native: path.join(sync, 'Math', 'Algebra', 'parent.webaitex'), rel: 'Math/Algebra/parent.webaitex', isEntry: true, entry: '{"repository":"..","open":"Algebra/main.tex"}', kind: 'remote' });
    assert.equal(wv.sent.length, 0, 'waits for the page');
    const foreign = { sender: wv.ev.sender, senderFrame: { url: 'https://evil.example/' } };
    assert.throws(() => f.handlers['desktop:projects-ready'](foreign), /not allowed/);
    await f.handlers['desktop:projects-ready'](wv.ev);
    await settle();
    assert.deepEqual(wv.sent.map((m) => m.request), [{ kind: 'target', repo: '/srv/papers/Math/Algebra', file: 'Algebra/main.tex' }]);

    // Something that is not a folder or entry, or is gone: explained without asking a server.
    const before = s.asked.length;
    await p.openNative([path.join(tmp, 'notes.txt')]);
    await p.openNative([path.join(tmp, 'gone')]);
    assert.equal(s.asked.length, before);

    // A window on This computer, focused: asked first, with the native path only.
    const wh = s.shell.newWindow({ serverId: 'h' });
    await f.handlers['desktop:projects-ready'](wh.ev);
    await p.openNative([path.join(own, 'Thesis')]);
    await settle();
    assert.deepEqual(s.asked.at(-1), ['h', { native: path.join(own, 'Thesis'), rel: null, isEntry: false, entry: null, kind: 'local' }]);
    assert.deepEqual(wh.sent.at(-1).request, { kind: 'folder', path: path.join(own, 'Thesis') });
    // A dropped folder of the synced copy: This computer doesn't have it, Another server sends it to its browser.
    await f.handlers['desktop:open-native'](wh.ev, [path.join(sync, 'Topology')]);
    await settle();
    assert.deepEqual(s.asked.slice(-2).map((a) => a[0]), ['h', 'v']);
    const box = f.boxes.at(-1);
    assert.equal(box.title, translate('en', 'openFailedTitle'));
    assert.match(box.detail, /server v/);
    assert.match(box.detail, /server h/);
    assert.match(box.detail, new RegExp(translate('en', 'openRepositoryBrowser').slice(0, 30)));
    // An entry outside Another server's local root: the links error.
    fs.writeFileSync(path.join(tmp, 'stray.webaitex'), '{"repository":"."}');
    await p.openNative([path.join(tmp, 'stray.webaitex')]);
    assert.match(f.boxes.at(-1).detail, new RegExp(translate('en', 'openNoLocalRoot').slice(0, 30)));

    // A filter of the Projects view shares the extension (update46): it opens its table, on the server that has it.
    const filter = '{"projects":{"match":"all","filters":[["tags","contains","exercise"]]}}';
    fs.writeFileSync(path.join(own, 'exercises.webaitex'), filter);
    fs.writeFileSync(path.join(sync, 'Math', 'recent.webaitex'), filter);
    await p.openNative([path.join(own, 'exercises.webaitex')]);
    await settle();
    assert.equal(s.asked.at(-1)[1].entry, filter);
    assert.deepEqual(wh.sent.at(-1).request, { kind: 'filter', path: path.join(own, 'exercises.webaitex') });
    await p.openNative([path.join(sync, 'Math', 'recent.webaitex')]);
    await settle();
    assert.deepEqual(wv.sent.at(-1).request, { kind: 'filter', path: '/srv/papers/Math/recent.webaitex' });

    // Links: a target in a window of its server, relative to the server root.
    p.openTarget('v', { repo: 'Math/Algebra', file: 'main.tex' });
    assert.deepEqual(wv.sent.at(-1).request, { kind: 'target', repo: 'Math/Algebra', file: 'main.tex', place: null });
    p.openTarget('v', { repo: 'Math/Algebra', file: 'main.tex', place: { line: 12 } });
    assert.deepEqual(wv.sent.at(-1).request.place, { line: 12 }, 'a direct link to a line');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Another server without a local root: an entry gets the links error', async () => {
  const { tmp, sync, servers } = makeTree();
  try {
    servers.v.localRoot = null;
    const f = fakeElectron();
    const s = fakeShell({ v: servers.v }, { defaultId: 'v' });
    const p = setupProjects(f.electron, s.shell);
    await p.openNative([path.join(sync, 'Math', 'Algebra', 'parent.webaitex')]);
    assert.equal(s.asked.at(-1)[1].rel, null);
    assert.match(f.boxes.at(-1).detail, new RegExp(translate('en', 'openNoLocalRoot').slice(0, 30)));
    assert.match(f.boxes.at(-1).detail, new RegExp(`${translate('en', 'openLocalRoot', { path: translate('en', 'rootNotSet') })}`));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the File menu follows the kind: native dialogs on This computer; the repository browser on Another server, whose entries still use a dialog', async () => {
  const { tmp, sync, own, servers } = makeTree();
  try {
    const f = fakeElectron();
    const s = fakeShell(servers, { defaultId: 'v' });
    const p = setupProjects(f.electron, s.shell);
    const wv = s.shell.newWindow({ serverId: 'v' });
    await f.handlers['desktop:projects-ready'](wv.ev);
    // Another server: Open Repository or Folder… and New… show its repository browser, no dialog.
    await p.menuActions.openFolder();
    await p.menuActions.newRepo();
    await settle();
    assert.equal(f.dialogs.length, 0);
    assert.deepEqual(wv.sent.map((m) => [m.type, m.action]), [['menu', 'browse'], ['menu', 'browse']]);
    // Open Project Entry…: a native dialog, then the local root.
    f.dialog.next = { canceled: false, filePaths: [path.join(sync, 'Math', 'Algebra', 'parent.webaitex')] };
    await p.menuActions.openEntry();
    await settle();
    assert.equal(f.dialogs.length, 1);
    assert.deepEqual(f.dialogs[0].filters[0].extensions, ['webaitex']);
    assert.deepEqual(wv.sent.at(-1).request, { kind: 'target', repo: '/srv/papers/Math/Algebra', file: 'Algebra/main.tex' });

    // This computer: native dialogs, starting at the server root.
    const wh = s.shell.newWindow({ serverId: 'h' });
    await f.handlers['desktop:projects-ready'](wh.ev);
    f.dialog.next = { canceled: false, filePaths: [path.join(own, 'Thesis')] };
    await p.menuActions.openFolder();
    await settle();
    assert.equal(f.dialogs.at(-1).defaultPath, own);
    assert.deepEqual(f.dialogs.at(-1).properties, ['openDirectory', 'createDirectory']);
    assert.deepEqual(wh.sent.at(-1).request, { kind: 'folder', path: path.join(own, 'Thesis') });
    f.dialog.next = { canceled: false, filePaths: [path.join(own, 'Thesis')] };
    await p.menuActions.newRepo();
    assert.deepEqual([wh.sent.at(-1).action, wh.sent.at(-1).path], ['new-repo', path.join(own, 'Thesis')]);
    f.dialog.next = null;
    const count = s.list.map((e) => e.sent.length);
    await p.menuActions.openFolder();
    assert.deepEqual(s.list.map((e) => e.sent.length), count, 'a cancelled dialog opens nothing');

    // Copy WebAiTeX Link on This computer: relative to its server root (the same folder).
    fs.mkdirSync(path.join(own, 'Thesis', '.git'));
    fs.writeFileSync(path.join(own, 'Thesis', 'main.tex'), 'x');
    assert.equal(p.copyLinkFromArgv(['/opt/w/webaitex-desktop', '--copy-webaitex-link', path.join(own, 'Thesis', 'main.tex')], tmp), true);
    assert.match(f.clip.at(-1), /^webaitex:\/\/127\.0\.0\.1:9328\/open\?/);
    assert.match(f.clip.at(-1), /repo=Thesis/);
    // On Another server: relative to its local root.
    s.shell.showEntry(wv);
    fs.mkdirSync(path.join(sync, 'Math', 'Algebra', '.git'));
    fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'main (v2).tex'), 'x');
    p.copyLinkFromArgv(['x', '--copy-webaitex-link', path.join(sync, 'Math', 'Algebra', 'main (v2).tex')], tmp);
    assert.match(f.clip.at(-1), /^webaitex:\/\/tex\.example\.org(:443)?\/open\?/);
    assert.match(f.clip.at(-1), /repo=Math%2FAlgebra|repo=Math\/Algebra/);
    assert.match(f.clip.at(-1), /main%20%28v2%29\.tex/);
    const clips = f.clip.length;
    p.copyLinkFromArgv(['x', '--copy-webaitex-link', path.join(tmp, 'notes.txt')], tmp);
    await flushed();
    assert.equal(f.clip.length, clips);
    assert.equal(f.boxes.at(-1).title, translate('en', 'copyLinkOutsideTitle'));
    assert.equal(p.copyLinkFromArgv(['x', '/a/b'], tmp), false);

    // Open Recent: each server's own list (from its window's page), server paths only.
    const filter = path.join(own, 'exercises.webaitex');
    await f.handlers['desktop:set-recent'](wh.ev, [path.join(own, 'Thesis'), 'relative', 7], [filter, 'relative']);
    s.shell.showEntry(wh);
    assert.deepEqual(p.menuProjects().recent, [{ path: path.join(own, 'Thesis'), label: 'Thesis' }]);
    assert.deepEqual(p.menuProjects().filters, [{ path: filter, label: 'exercises.webaitex' }], 'the filters of the Projects view, a list of their own (update46)');
    s.shell.showEntry(wv);
    assert.deepEqual(p.menuProjects().recent, [], 'the other server\'s window: its own list');
    s.shell.showEntry(wh);
    p.menuActions.clearRecent();
    assert.deepEqual([p.menuProjects().recent, p.menuProjects().filters], [[], []]);
    assert.equal(wh.sent.at(-1).action, 'clear-recent');
    // A hundred filters or repositories: ten of each.
    const many = Array.from({ length: 100 }, (_, i) => `/r/p${i}`);
    await f.handlers['desktop:set-recent'](wh.ev, many, many);
    assert.deepEqual([p.menuProjects().recent.length, p.menuProjects().filters.length], [10, 10]);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('Change on the Server…: a window on that server opens Settings at the Root field once it is ready (signed in)', async () => {
  const { tmp, servers } = makeTree();
  try {
    const f = fakeElectron();
    const s = fakeShell(servers, { defaultId: 'h' });
    const p = setupProjects(f.electron, s.shell);
    // No window on it: a new one, and the request waits for its page (sign-in first).
    p.openRootSetting('v');
    assert.equal(s.list.length, 1);
    const wv = s.list[0];
    assert.equal(wv.serverId, 'v');
    assert.equal(wv.sent.length, 0);
    await f.handlers['desktop:projects-ready'](wv.ev);
    await settle();
    assert.deepEqual(wv.sent, [{ type: 'menu', action: 'root-setting' }]);
    // A window on it: that one, no new window.
    p.openRootSetting('v');
    assert.equal(s.list.length, 1);
    assert.equal(wv.sent.length, 2);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the default server without a sign-in: a new window resolves the folder after signing in', async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-open-')));
  try {
    const servers = { h: { kind: 'local', origin: 'http://127.0.0.1:9328', root: tmp, localRoot: null, signedIn: false, sees: (n) => n } };
    fs.mkdirSync(path.join(tmp, 'A'));
    const f = fakeElectron();
    const s = fakeShell(servers, { defaultId: 'h' });
    const p = setupProjects(f.electron, s.shell);
    await p.openNative([path.join(tmp, 'A')]);
    assert.equal(s.list.length, 1);
    await f.handlers['desktop:projects-ready'](s.list[0].ev);
    await settle();
    assert.deepEqual(s.list[0].sent[0].request, { kind: 'resolve', native: path.join(tmp, 'A'), rel: null, isEntry: false, entry: null });
    // No servers at all: says so.
    const f2 = fakeElectron();
    const p2 = setupProjects(f2.electron, fakeShell({}, { defaultId: null }).shell);
    await p2.openNative([tmp]);
    assert.match(f2.boxes[0].detail, new RegExp(translate('en', 'openNoServer').slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
