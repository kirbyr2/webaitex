'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createRegistry, chooseWindow, chooseForActivate, offsetFrom, OFFSET, forgetAppPages } = require('../src/shared/windows');
const { routeLink, sameServerHere, resolveOrder } = require('../src/shared/linkroute');
const { parseLink } = require('../src/shared/links');
const { createBrowserPasskey, cookieDetails } = require('../src/shared/browserpasskey');
const { cleanReport } = require('../src/shared/menu');

test('the registry: last used window, repositories, removal', () => {
  const r = createRegistry();
  assert.equal(r.lastUsed(), null);
  const a = r.add('A');
  const b = r.add('B', { repo: '/p/b' });
  assert.equal(r.lastUsed().id, b);
  r.touch(a);
  assert.equal(r.lastUsed().id, a);
  r.setRepo(a, '/p/a');
  assert.equal(r.byWin('A').repo, '/p/a');
  r.remove(a);
  assert.equal(r.count(), 1);
  assert.equal(r.get(a), null);
  assert.equal(r.lastUsed().id, b);
});

test('routing an open with 0, 1 and several windows', () => {
  // No window: a new one.
  assert.deepEqual(chooseWindow({ windows: [], repo: '/p/a' }), { kind: 'new' });
  assert.deepEqual(chooseWindow({ windows: [], repo: null }), { kind: 'new' });
  // One window: it, whatever it shows; "Open projects in a new window" makes another unless it shows the repository.
  const one = [{ id: 1, repo: '/p/a', lastUsed: 1 }];
  assert.deepEqual(chooseWindow({ windows: one, repo: '/p/b' }), { kind: 'last', id: 1 });
  assert.deepEqual(chooseWindow({ windows: one, repo: '/p/a/' }), { kind: 'existing', id: 1 });
  assert.deepEqual(chooseWindow({ windows: one, repo: '/p/b', newWindow: true }), { kind: 'new' });
  assert.deepEqual(chooseWindow({ windows: one, repo: '/p/a', newWindow: true }), { kind: 'existing', id: 1 });
  // Several: the window showing it (the last used of those), else the last used one.
  const many = [{ id: 1, repo: '/p/a', lastUsed: 3 }, { id: 2, repo: '/p/b', lastUsed: 9 }, { id: 3, repo: '/p/a', lastUsed: 5 }, { id: 4, repo: null, lastUsed: 1 }];
  assert.deepEqual(chooseWindow({ windows: many, repo: '/p/a' }), { kind: 'existing', id: 3 });
  assert.deepEqual(chooseWindow({ windows: many, repo: '/p/c' }), { kind: 'last', id: 2 });
  assert.deepEqual(chooseWindow({ windows: many, repo: null }), { kind: 'last', id: 2 });
  // The app icon: never an additional window.
  assert.deepEqual(chooseForActivate({ windows: many }), { kind: 'last', id: 2 });
  assert.deepEqual(chooseForActivate({ windows: [] }), { kind: 'new' });
});

test('placement: new windows offset from the last used one, back to the top left at the edge', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1080 };
  assert.deepEqual(offsetFrom({ x: 100, y: 100, width: 1000, height: 700 }, primary), { x: 100 + OFFSET, y: 100 + OFFSET, width: 1000, height: 700 });
  assert.deepEqual(offsetFrom({ x: 900, y: 370, width: 1000, height: 700 }, primary), { x: OFFSET, y: OFFSET, width: 1000, height: 700 });
});

test('windows remember their server; moving a window to another server', () => {
  const r = createRegistry();
  const a = r.add('A', { serverId: 's1' });
  const b = r.add('B', { serverId: 's2' });
  assert.equal(r.get(a).serverId, 's1');
  r.setServer(b, 's1');
  assert.deepEqual(r.onServer('s1').map((e) => e.id).sort(), [a, b].sort());
  assert.deepEqual(r.onServer('s2'), []);
});

test('which window opens a link: a window on its server, a new window on a saved server, else Add Server', () => {
  const vps = { id: 'v', address: { protocol: 'https', host: 'tex.example.org', port: 443 } };
  const here = { id: 'h', address: { protocol: 'http', host: '127.0.0.1', port: 9328 } };
  const servers = [vps, here];
  const link = (url) => { const p = parseLink(url); assert.ok(p.ok, url); return { server: p.server, repo: p.repo, file: p.file }; };
  const toVps = link('webaitex://tex.example.org/open?repo=papers%2Falgebra&file=main.tex');
  const toHere = link('http://localhost:9328/#/papers/algebra//main.tex:L12');
  const unknown = link('https://other.example.net:8443/#/a');
  const windows = [{ id: 1, serverId: 'v', lastUsed: 3 }, { id: 2, serverId: 'v', lastUsed: 7 }];
  assert.deepEqual(routeLink({ target: toVps, servers, windows }), { action: 'window', id: 2, serverId: 'v' }, 'the most recently used window on it');
  assert.deepEqual(routeLink({ target: toHere, servers, windows }), { action: 'new', serverId: 'h' }, '127.0.0.1 and localhost are one server');
  assert.deepEqual(routeLink({ target: unknown, servers, windows }), { action: 'unknown', origin: 'https://other.example.net:8443' });
  assert.deepEqual(routeLink({ target: toVps, servers: [], windows: [] }).action, 'unknown', 'no servers yet');
  assert.ok(sameServerHere({ host: 'TEX.example.org', port: 443 }, { host: 'tex.example.org', port: 443 }), 'host in any case');
  assert.ok(sameServerHere({ host: '[::1]', port: 9328 }, { host: 'localhost', port: 9328 }));
  assert.ok(!sameServerHere({ protocol: 'http', host: 'a', port: 1 }, { protocol: 'http', host: 'a', port: 2 }));
});

test('which servers resolve a folder opened from outside: focused, then by last use, then the default', () => {
  const windows = [{ id: 1, serverId: 'a', lastUsed: 1 }, { id: 2, serverId: 'b', lastUsed: 9 }, { id: 3, serverId: 'a', lastUsed: 5 }];
  assert.deepEqual(resolveOrder({ windows, focusedId: 1, defaultId: 'c' }), [{ windowId: 1, serverId: 'a' }, { windowId: 2, serverId: 'b' }, { windowId: null, serverId: 'c' }]);
  assert.deepEqual(resolveOrder({ windows, defaultId: 'a' }), [{ windowId: 2, serverId: 'b' }, { windowId: 3, serverId: 'a' }]);
  assert.deepEqual(resolveOrder({ windows: [], defaultId: null }), []);
});

function fakeServer() {
  const txs = new Map();
  const calls = [];
  let n = 0;
  const reply = (status, body, headers = {}) => ({ ok: status < 400, status, json: async () => body, headers: { get: (k) => headers[k.toLowerCase()] || null } });
  const fetch = async (url, init) => {
    const u = new URL(url);
    const body = JSON.parse(init.body);
    calls.push([u.pathname, body, init.credentials]);
    if (u.pathname === '/api/passkey/handoff') { n += 1; txs.set(`tx${n}`, { challenge: body.challenge, state: 'waiting' }); return reply(200, { id: `tx${n}`, code: 'K7-42', expiresAt: 1 }); }
    const tx = txs.get(body.id);
    if (!tx) return reply(404, { reason: 'gone', error: 'expired' });
    if (u.pathname.endsWith('/cancel')) { txs.delete(body.id); return reply(200, { ok: true }); }
    const s256 = crypto.createHash('sha256').update(body.verifier).digest('base64url');
    if (s256 !== tx.challenge) { txs.delete(body.id); return reply(403, { reason: 'verifier' }); }
    if (tx.state === 'approved') { txs.delete(body.id); return reply(200, { state: 'signed-in' }, { 'set-cookie': 'webaitex_session=abc; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=60' }); }
    return reply(200, { state: 'waiting' });
  };
  return { fetch, txs, calls };
}
function fakeTimers() {
  const q = [];
  return { setTimeout: (fn) => { q.push(fn); return q.length; }, clearTimeout: (id) => { q[id - 1] = null; }, run: async () => { const fns = q.splice(0); for (const f of fns) if (f) await f(); }, pending: () => q.filter(Boolean).length };
}

test('passkey through the browser: transaction, code, polling from the window session, cookie, cancel', async () => {
  const srv = fakeServer();
  const timers = fakeTimers();
  const events = [];
  const opened = [];
  const cookies = [];
  let signed = 0;
  const win = { id: 'w1' };
  const bp = createBrowserPasskey({
    fetchFor: (w) => { assert.equal(w, win, 'the window’s own session'); return srv.fetch; },
    openExternal: (u) => opened.push(u),
    origin: (w) => { assert.equal(w, win); return 'https://tex.example.org'; },
    emit: (_w, e) => events.push(e),
    signedIn: () => { signed += 1; },
    setCookie: async (_w, origin, header) => cookies.push(cookieDetails(origin, header)),
    timers,
  });
  const r = await bp.start(win);
  assert.equal(r.code, 'K7-42');
  assert.deepEqual(events[0], { state: 'waiting', code: 'K7-42' });
  // The browser gets the transaction id only (no verifier, no callback URL).
  assert.deepEqual(opened, ['https://tex.example.org/?passkey-handoff=tx1']);
  const start = srv.calls[0][1];
  assert.equal(start.origin, 'https://tex.example.org');
  assert.ok(!('verifier' in start) && /^[\w-]{43}$/.test(start.challenge));
  assert.ok(srv.calls.every((c) => c[2] === 'include'));
  // Waiting: it keeps polling.
  await timers.run();
  assert.equal(signed, 0);
  assert.equal(timers.pending(), 1);
  // Approved in the browser: the poll sets the cookie in the window's session; all windows reload.
  srv.txs.get('tx1').state = 'approved';
  await timers.run();
  assert.equal(signed, 1);
  assert.deepEqual(events.at(-1), { state: 'signed-in' });
  assert.equal(cookies[0].name, 'webaitex_session');
  assert.equal(cookies[0].httpOnly, true);
  assert.equal(cookies[0].secure, true);
  assert.equal(cookies[0].sameSite, 'lax');
  assert.equal(timers.pending(), 0);
  assert.equal(bp.active, false);
  // Cancel: the server forgets it, no more polls.
  await bp.start(win);
  bp.cancel();
  assert.deepEqual(events.at(-1), { state: 'cancelled' });
  await new Promise((res) => setImmediate(res));
  assert.equal(srv.txs.has('tx2'), false);
  await timers.run();
  assert.equal(signed, 1);
  // Expired at the server: an error, polling stops.
  await bp.start(win);
  srv.txs.delete('tx3');
  await timers.run();
  assert.deepEqual([events.at(-1).state, events.at(-1).reason], ['error', 'gone']);
  assert.equal(timers.pending(), 0);
  // Another server (abandon): dropped quietly.
  await bp.start(win);
  bp.abandon();
  await timers.run();
  assert.equal(bp.active, false);
  // Only over HTTPS.
  const plain = createBrowserPasskey({ fetchFor: () => srv.fetch, openExternal: () => {}, origin: () => 'http://tex.example.org', emit: () => {}, signedIn: () => {}, timers });
  await assert.rejects(plain.start(win), /HTTPS/);
});

test('the page’s menu report is checked before it reaches the menu', () => {
  const r = cleanReport({ enabled: { save: true, evil: true, sync: 'yes' }, bindings: { save: 'Mod+S', x: 'y', find: 'k'.repeat(99) }, repo: { path: '/p/a', name: 'a' }, authenticated: true, serverRoot: 'relative' });
  assert.deepEqual(r.enabled, { save: true });
  assert.deepEqual(r.bindings, { save: 'Mod+S' });
  assert.deepEqual(r.repo, { path: '/p/a', name: 'a', directoryOnly: false });
  assert.equal(r.serverRoot, null);
  assert.equal(cleanReport(null), null);
});

test('Back stops at the first place shown in a window: the app\'s own pages before it leave the history; a reload or another place keeps it (update39)', () => {
  const list = 'file:///app/servers.html';
  const isAppPage = (url) => url === list;
  const history = (entries) => ({ entries, getAllEntries() { return this.entries.map((url) => ({ url })); }, clear() { this.entries = this.entries.slice(-1); } });
  const h = history([list, 'https://tex.example.org/']);
  forgetAppPages(h, isAppPage);
  assert.deepEqual(h.entries, ['https://tex.example.org/']);
  h.entries.push('https://tex.example.org/#/papers/algebra//main.tex', 'https://tex.example.org/#/papers/algebra//b.tex');
  forgetAppPages(h, isAppPage);
  assert.equal(h.entries.length, 3);
});
