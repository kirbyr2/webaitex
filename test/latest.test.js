// About's latest version on GitHub (0.4.0 §3): the server checks the latest
// Release (here a local stand-in for GitHub) and GET /api/auth, which About
// reads, carries it only when a check succeeded.
import './fixtures/pageaddress.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkLatest, latestFor, compareVersions } from '../server/latest.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'webaitex.js');
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
const cleanup = [];
after(() => { for (const f of cleanup.reverse()) f(); });

/** A stand-in for GitHub's latest-release API: answers with `reply()` and records each request's headers. */
function fakeGitHub(reply) {
  const seen = [];
  const srv = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    const r = reply();
    res.writeHead(r.status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(r.body || {}));
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => { cleanup.push(() => srv.close()); resolve({ url: `http://127.0.0.1:${srv.address().port}/repos/kirbyr2/webaitex/releases/latest`, seen }); }));
}

function startServer(latestUrl) {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-test-'));
  const child = spawn(process.execPath, [CLI, 'serve', '--port', '0'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '', WEBAITEX_LATEST_URL: latestUrl, WEBAITEX_LATEST_CHECK: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
  cleanup.push(() => { child.kill('SIGTERM'); fs.rmSync(cfg, { recursive: true, force: true }); });
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => { out += d; const m = /listening on (http:\/\/[^\s]+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1]); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
}
const auth = async (base) => (await fetch(`${base}/api/auth`)).json();
async function until(fn, ms = 5000) {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v || Date.now() > end) return v; await new Promise((r) => setTimeout(r, 100)); }
}

test('a newer Release on GitHub: About (GET /api/auth) has the latest version, its notes and newer; the request carries no user information', async () => {
  const gh = await fakeGitHub(() => ({ status: 200, body: { tag_name: 'v99.0.0', html_url: 'https://github.com/kirbyr2/webaitex/releases/tag/v99.0.0' } }));
  const base = await startServer(gh.url);
  const a = await until(async () => { const r = await auth(base); return r.latest ? r : null; });
  assert.deepEqual(a.latest, { version: '99.0.0', url: 'https://github.com/kirbyr2/webaitex/releases/tag/v99.0.0', newer: true });
  assert.equal(gh.seen.length, 1, 'once at start (then every 6 hours)');
  const h = gh.seen[0].headers;
  assert.equal(h['user-agent'], 'WebAiTeX');
  assert.equal(h.cookie, undefined);
  assert.equal(h.authorization, undefined);
});

test('no result from GitHub: About has no latest field', async () => {
  const gh = await fakeGitHub(() => ({ status: 404, body: { message: 'Not Found' } }));
  const base = await startServer(gh.url);
  await until(async () => gh.seen.length > 0);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal('latest' in (await auth(base)), false);
});

test('the same or an older version is up to date; a failed check forgets the last result', async () => {
  assert.equal(compareVersions('0.4.0', '0.4.0'), 0);
  assert.equal(compareVersions('0.3.10', '0.4.0'), -1);
  assert.equal(compareVersions('1.0.0', '0.9.9'), 1);
  const ok = (tag) => async () => ({ ok: true, status: 200, json: async () => ({ tag_name: tag, html_url: 'https://example.com/elsewhere' }) });
  await checkLatest({ fetchImpl: ok(`v${VERSION}`) });
  assert.deepEqual(latestFor(VERSION), { version: VERSION, url: `https://github.com/kirbyr2/webaitex/releases/tag/v${VERSION}`, newer: false }, 'a foreign link is not shown');
  await checkLatest({ fetchImpl: ok('v0.0.1') });
  assert.equal(latestFor(VERSION).newer, false);
  await checkLatest({ fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(latestFor(VERSION), null);
  await checkLatest({ fetchImpl: ok('nightly') });
  assert.equal(latestFor(VERSION), null);
});
