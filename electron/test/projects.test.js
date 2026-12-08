// Opening folders, entries and links in the main process (shared/projects.js),
// with a fake Electron, several servers and several windows: every open is
// resolved by a server (POST /api/desktop/resolve), in the order focused
// window → other windows by last use → the default server.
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
 * servers: { id: { origin, root (the server root), localRoot, signedIn, sees(native, rel) → server path | null } }.
 * The fake server answers like server/desktopresolve.js: a folder by its path.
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
    const p = sv.sees(req.native, req.rel);
    const body = !p ? { ok: false, reason: 'not-found', message: 'not found', root: sv.root }
      : req.isEntry ? { ok: true, kind: 'entry', repo: path.dirname(p), open: JSON.parse(req.entry || '{}').open || null }
        : { ok: true, kind: 'folder', path: p };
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
    localRoot: (id) => servers[id].localRoot,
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

test('a folder goes to the focused window if its server sees it, else to another server\'s window, else the default server', async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-open-')));
  try {
    const sync = path.join(tmp, 'Sync');
    const own = path.join(tmp, 'Own');
    for (const d of ['Math/Algebra', 'Topology']) fs.mkdirSync(path.join(sync, d), { recursive: true });
    fs.mkdirSync(path.join(own, 'Thesis'), { recursive: true });
    fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'parent.webaitex'), '{"repository":"..","open":"Algebra/main.tex"}');
    fs.writeFileSync(path.join(tmp, 'notes.txt'), 'x');
    const servers = {
      // This computer: sees its own folders by their native path.
      h: { origin: 'http://127.0.0.1:9328', root: own, localRoot: own, signedIn: true, sees: (native) => (native.startsWith(`${own}${path.sep}`) || native === own ? native : null) },
      // The VPS: the same tree as Sync, under /srv/papers.
      v: { origin: 'https://tex.example.org', root: '/srv/papers', localRoot: sync, signedIn: true, sees: (_n, rel) => (rel ? `/srv/papers/${rel === '.' ? '' : rel}`.replace(/\/$/, '') : null) },
    };
    const f = fakeElectron();
    const s = fakeShell(servers, { defaultId: 'v' });
    const p = setupProjects(f.electron, s.shell);

    // No window yet: the default server resolves it, in a new window; the open waits for its page.
    await p.openNative([path.join(sync, 'Math', 'Algebra')]);
    assert.equal(s.list.length, 1);
    const wv = s.list[0];
    assert.equal(wv.serverId, 'v');
    assert.deepEqual(s.asked[0], ['v', { native: path.join(sync, 'Math', 'Algebra'), rel: 'Math/Algebra', isEntry: false, entry: null }]);
    assert.equal(wv.sent.length, 0);
    const foreign = { sender: wv.ev.sender, senderFrame: { url: 'https://evil.example/' } };
    assert.throws(() => f.handlers['desktop:projects-ready'](foreign), /not allowed/);
    await f.handlers['desktop:projects-ready'](wv.ev);
    await settle();
    assert.deepEqual(wv.sent.map((m) => m.request), [{ kind: 'folder', path: '/srv/papers/Math/Algebra' }]);

    // An entry: its content goes along; the server answers with the repository and document.
    await f.handlers['desktop:open-native'](wv.ev, [path.join(sync, 'Math', 'Algebra', 'parent.webaitex')]);
    await settle();
    assert.deepEqual(wv.sent.at(-1).request, { kind: 'target', repo: '/srv/papers/Math/Algebra', file: 'Algebra/main.tex' });
    assert.equal(s.asked.at(-1)[1].entry, '{"repository":"..","open":"Algebra/main.tex"}');

    // Something that is not a folder or entry, or is gone: explained without asking a server.
    const before = s.asked.length;
    await p.openNative([path.join(tmp, 'notes.txt')]);
    await p.openNative([path.join(tmp, 'gone')]);
    assert.equal(s.asked.length, before);
    assert.equal(f.boxes.length, 2);

    // A window on this computer, focused: it is asked first, and gets its own folder.
    const wh = s.shell.newWindow({ serverId: 'h' });
    await f.handlers['desktop:projects-ready'](wh.ev);
    await p.openNative([path.join(own, 'Thesis')]);
    await settle();
    assert.equal(s.asked.at(-1)[0], 'h');
    assert.deepEqual(wh.sent.at(-1).request, { kind: 'folder', path: path.join(own, 'Thesis') });
    // A folder only the VPS has: this computer says no, the VPS's window gets it.
    const n = wv.sent.length;
    await p.openNative([path.join(sync, 'Topology')]);
    await settle();
    assert.deepEqual(s.asked.slice(-2).map((a) => a[0]), ['h', 'v']);
    assert.equal(wv.sent.length, n + 1);
    assert.deepEqual(wv.sent.at(-1).request, { kind: 'folder', path: '/srv/papers/Topology' });

    // Nobody sees it: one error naming the folder and each server's roots.
    await p.openNative([tmp]);
    const box = f.boxes.at(-1);
    assert.equal(box.title, translate('en', 'openFailedTitle'));
    assert.match(box.detail, new RegExp(tmp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
    assert.match(box.detail, /server v/);
    assert.match(box.detail, /server h/);
    assert.match(box.detail, /\/srv\/papers/);

    // A reload: opens wait again.
    p.pageReset(wh.id);
    await p.openNative([path.join(own, 'Thesis')]);
    const k = wh.sent.length;
    await f.handlers['desktop:projects-ready'](wh.ev);
    await settle();
    assert.equal(wh.sent.length, k + 1);

    // Links: a target in a window of its server, relative to the server root.
    p.openTarget('v', { repo: 'Math/Algebra', file: 'main.tex' });
    assert.deepEqual(s.list.find((e) => e.serverId === 'v').sent.at(-1).request, { kind: 'target', repo: 'Math/Algebra', file: 'main.tex' });

    // Copy WebAiTeX Link: relative to the focused server's local root, naming that server.
    s.shell.showEntry(wv);
    fs.mkdirSync(path.join(sync, 'Math', 'Algebra', '.git'));
    fs.writeFileSync(path.join(sync, 'Math', 'Algebra', 'main (v2).tex'), 'x');
    assert.equal(p.copyLinkFromArgv(['/opt/w/webaitex-desktop', '--copy-webaitex-link', path.join(sync, 'Math', 'Algebra', 'main (v2).tex')], tmp), true);
    assert.equal(f.clip.length, 1);
    assert.match(f.clip[0], /^webaitex:\/\/tex\.example\.org(:443)?\/open\?/);
    assert.match(f.clip[0], /repo=Math%2FAlgebra|repo=Math\/Algebra/);
    assert.match(f.clip[0], /main%20%28v2%29\.tex/);
    p.copyLinkFromArgv(['x', '--copy-webaitex-link', path.join(tmp, 'elsewhere.tex')], tmp);
    await flushed();
    assert.equal(f.clip.length, 1);
    assert.equal(f.boxes.at(-1).title, translate('en', 'copyLinkOutsideTitle'));
    assert.equal(p.copyLinkFromArgv(['x', '/a/b'], tmp), false);

    // Open Recent: each server's own list (from its window's page), server paths only.
    await f.handlers['desktop:set-recent'](wv.ev, ['/srv/papers/Math/Algebra', 'relative', 7]);
    assert.deepEqual(p.menuProjects().recent, [{ path: '/srv/papers/Math/Algebra', label: 'Algebra' }]);
    s.shell.showEntry(wh);
    assert.deepEqual(p.menuProjects().recent, [], 'this computer\'s window: its own list');
    s.shell.showEntry(wv);
    p.menuActions.clearRecent();
    assert.deepEqual(p.menuProjects().recent, []);
    assert.equal(wv.sent.at(-1).action, 'clear-recent');
    await assert.rejects(async () => f.handlers['desktop:run'](wv.ev, 'pairing'), /not allowed/);

    // File → New Git Repository: the chosen folder, as the focused window's server sees it.
    f.dialog.next = { canceled: false, filePaths: [path.join(sync, 'Topology')] };
    await p.menuActions.newRepo();
    assert.deepEqual([wv.sent.at(-1).type, wv.sent.at(-1).action, wv.sent.at(-1).path, wv.sent.at(-1).native], ['menu', 'new-repo', '/srv/papers/Topology', path.join(sync, 'Topology')]);
    f.dialog.next = null;
    const count = s.list.map((e) => e.sent.length);
    await p.menuActions.openFolder();
    assert.deepEqual(s.list.map((e) => e.sent.length), count, 'a cancelled dialog opens nothing');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('the default server without a sign-in: a new window resolves the folder after signing in', async () => {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wt-open-')));
  try {
    const servers = { v: { origin: 'https://tex.example.org', root: '/srv/papers', localRoot: tmp, signedIn: false, sees: () => '/srv/papers/A' } };
    fs.mkdirSync(path.join(tmp, 'A'));
    const f = fakeElectron();
    const s = fakeShell(servers, { defaultId: 'v' });
    const p = setupProjects(f.electron, s.shell);
    await p.openNative([path.join(tmp, 'A')]);
    assert.equal(s.list.length, 1);
    await f.handlers['desktop:projects-ready'](s.list[0].ev);
    await settle();
    assert.deepEqual(s.list[0].sent[0].request, { kind: 'resolve', native: path.join(tmp, 'A'), rel: 'A', isEntry: false, entry: null });
    // No servers at all: says so.
    const f2 = fakeElectron();
    const p2 = setupProjects(f2.electron, fakeShell({}, { defaultId: null }).shell);
    await p2.openNative([tmp]);
    assert.match(f2.boxes[0].detail, new RegExp(translate('en', 'openNoServer').slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});
