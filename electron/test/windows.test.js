'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createRegistry, chooseWindow, chooseForActivate, placeSaved, offsetFrom, restorePlan, OFFSET } = require('../src/shared/windows');
const { routeLink, sameServerHere } = require('../src/shared/linkroute');
const { parseLink } = require('../src/shared/links');
const { createBrowserPasskey, cookieDetails } = require('../src/shared/browserpasskey');
const { otherEdition } = require('../src/shared/peer');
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

test('placement: restored windows on a visible display, new windows offset', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1080 };
  const second = { x: 1920, y: 0, width: 1280, height: 1024 };
  // Saved on a display that is still there.
  assert.deepEqual(placeSaved({ x: 2000, y: 50, width: 1000, height: 800 }, [primary, second]), { x: 2000, y: 50, width: 1000, height: 800 });
  // The display is gone: centred on the primary one.
  const moved = placeSaved({ x: 2000, y: 50, width: 1000, height: 800 }, [primary]);
  assert.deepEqual(moved, { x: 460, y: 140, width: 1000, height: 800 });
  // Nothing saved: the default size, fitted.
  assert.deepEqual(placeSaved(null, [{ x: 0, y: 0, width: 1280, height: 720 }]), { width: 1280, height: 720 });
  // New Window: offset from the last used one, back to the top left at the edge.
  assert.deepEqual(offsetFrom({ x: 100, y: 100, width: 1000, height: 700 }, primary), { x: 100 + OFFSET, y: 100 + OFFSET, width: 1000, height: 700 });
  assert.deepEqual(offsetFrom({ x: 900, y: 370, width: 1000, height: 700 }, primary), { x: OFFSET, y: OFFSET, width: 1000, height: 700 });
  // Restore: each saved window, two at the same place apart, repositories kept (server paths only).
  const plan = restorePlan([
    { repo: '/p/a', bounds: { x: 10, y: 10, width: 900, height: 700 }, maximized: true },
    { repo: 'relative', bounds: { x: 10, y: 10, width: 900, height: 700 } },
  ], [primary]);
  assert.equal(plan.length, 2);
  assert.deepEqual([plan[0].repo, plan[0].maximized, plan[1].repo], ['/p/a', true, null]);
  assert.notDeepEqual(plan[1].bounds, plan[0].bounds);
  assert.equal(restorePlan(null, [primary]).length, 1);
  assert.equal(restorePlan(Array(30).fill({ bounds: null }), [primary]).length, 12);
});

test('which program opens a link: Local only, Remote only, both, neither, an unknown server', () => {
  const remoteServer = { protocol: 'https', host: 'tex.example.org', port: 443 };
  const localServer = { protocol: 'http', host: '127.0.0.1', port: 9328 };
  const link = (url) => { const p = parseLink(url); assert.ok(p.ok, url); return { server: p.server, repo: p.repo, file: p.file }; };
  const forRemote = link('webaitex://tex.example.org/open?repo=papers%2Falgebra&file=main.tex');
  const forLocal = link('http://localhost:9328/?repo=papers%2Falgebra&file=main.tex');
  const unknown = link('https://other.example.net:8443/?repo=a');
  // Remote only (Local not installed).
  assert.deepEqual(routeLink({ target: forRemote, edition: 'remote', own: remoteServer }), { action: 'open' });
  assert.deepEqual(routeLink({ target: forLocal, edition: 'remote', own: remoteServer }), { action: 'choose', browser: true, connect: true, origin: 'http://localhost:9328' });
  // Local only.
  assert.deepEqual(routeLink({ target: forLocal, edition: 'local', own: localServer }), { action: 'open' }, '127.0.0.1 and localhost are the same server');
  assert.equal(routeLink({ target: forRemote, edition: 'local', own: localServer }).action, 'choose');
  assert.equal(routeLink({ target: forRemote, edition: 'local', own: localServer }).connect, false, 'Local cannot connect to another server');
  // Both installed: the app that received the link hands it to the one that fits.
  assert.deepEqual(routeLink({ target: forRemote, edition: 'local', own: localServer, other: { installed: true, server: remoteServer } }), { action: 'handoff' });
  assert.deepEqual(routeLink({ target: forLocal, edition: 'remote', own: remoteServer, other: { installed: true, server: localServer } }), { action: 'handoff' });
  // Neither fits / an unknown server: Open in browser, and Connect in Remote.
  const r = routeLink({ target: unknown, edition: 'remote', own: remoteServer, other: { installed: true, server: localServer } });
  assert.deepEqual(r, { action: 'choose', browser: true, connect: true, origin: 'https://other.example.net:8443' });
  // Remote not connected yet: never silently opens.
  assert.equal(routeLink({ target: forRemote, edition: 'remote', own: null }).action, 'choose');
  // An expired session is the same server: open (the page signs in first, the open waits).
  assert.equal(routeLink({ target: forRemote, edition: 'remote', own: { ...remoteServer } }).action, 'open');
  assert.ok(!sameServerHere({ protocol: 'http', host: '127.0.0.1', port: 9328 }, { protocol: 'https', host: '127.0.0.1', port: 9328 }));
  assert.ok(!sameServerHere({ protocol: 'http', host: 'a', port: 1 }, { protocol: 'http', host: 'a', port: 2 }));
});

test('the other edition: found by its launcher record, with its server', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-peer-'));
  try {
    const dirs = { local: path.join(tmp, 'local'), remote: path.join(tmp, 'remote') };
    const dirFor = (e) => dirs[e];
    assert.equal(otherEdition('local', { dirFor }), null, 'never ran here');
    fs.mkdirSync(dirs.remote, { recursive: true });
    fs.writeFileSync(path.join(dirs.remote, 'state.json'), JSON.stringify({ launcher: { exe: '/opt/r/webaitex-remote', packaged: true }, connection: { protocol: 'https', host: 'tex.example.org', port: 443 } }));
    assert.equal(otherEdition('local', { dirFor, exists: () => false }), null, 'uninstalled since');
    assert.deepEqual(otherEdition('local', { dirFor, exists: () => true }).server, { protocol: 'https', host: 'tex.example.org', port: 443 });
    fs.mkdirSync(dirs.local, { recursive: true });
    fs.writeFileSync(path.join(dirs.local, 'state.json'), JSON.stringify({ launcher: { exe: '/opt/l/webaitex-desktop', packaged: true } }));
    fs.writeFileSync(path.join(dirs.local, 'desktop.json'), JSON.stringify({ port: 9400 }));
    assert.deepEqual(otherEdition('remote', { dirFor, exists: () => true }).server, { protocol: 'http', host: '127.0.0.1', port: 9400 });
    // Run from source (not packaged): not a launcher to hand links to.
    fs.writeFileSync(path.join(dirs.local, 'state.json'), JSON.stringify({ launcher: { exe: '/usr/bin/electron', packaged: false } }));
    assert.equal(otherEdition('remote', { dirFor, exists: () => true }), null);
    // One configuration folder for both: no other edition.
    assert.equal(otherEdition('remote', { dirFor: () => tmp }), null);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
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
    origin: () => 'https://tex.example.org',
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
