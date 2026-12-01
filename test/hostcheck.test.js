// Reverse proxies on a non-default port: the 403's reason, the Host value in
// GET /api/auth, and the shared comparison (shared/hostcheck.js).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compareHost } from '../shared/hostcheck.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'webaitex.js');
const cleanup = [];
after(() => { for (const f of cleanup) f(); });

function startServer() {
  const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-test-'));
  const child = spawn(process.execPath, [CLI, 'serve', '--port', '0'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  cleanup.push(() => { child.kill('SIGTERM'); fs.rmSync(cfg, { recursive: true, force: true }); });
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => {
      out += d;
      const m = /listening on (http:\/\/[^\s]+)/.exec(out);
      if (m) { clearTimeout(timer); resolve({ base: m[1], log: () => out }); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
}

/** A request with a chosen Host and Origin (as a reverse proxy would forward them). */
function request(base, method, p, headers, body = null) {
  return new Promise((resolve, reject) => {
    const req = http.request(`${base}${p}`, { method, headers: { 'Content-Type': 'application/json', ...headers } }, (res) => {
      let data = '';
      res.on('data', (d) => { data += d; });
      res.on('end', () => resolve({ status: res.statusCode, json: data ? JSON.parse(data) : null }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

let server;
const srv = async () => (server ||= await startServer());

test('a Host without the port returns 403 host-port-mismatch, logged once per pair', async () => {
  const { base, log } = await srv();
  for (let i = 0; i < 3; i++) {
    const r = await request(base, 'POST', '/api/login/request', { Host: 'tex.example.org', Origin: 'http://tex.example.org:4443' }, '{}');
    assert.equal(r.status, 403);
    assert.deepEqual(r.json, { error: 'Cross-origin request rejected', reason: 'host-port-mismatch', origin: 'http://tex.example.org:4443', host: 'tex.example.org' });
  }
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(log().split('drops the port').length - 1, 1);
});

test('a matching host and port passes', async () => {
  const { base } = await srv();
  const r = await request(base, 'POST', '/api/login/request', { Host: 'tex.example.org:4443', Origin: 'http://tex.example.org:4443' }, '{}');
  assert.equal(r.status, 200);
  // Default ports are the same address written two ways.
  assert.equal(compareHost({ origin: 'https://tex.example.org', host: 'tex.example.org:443' }), null);
  assert.equal(compareHost({ origin: 'https://tex.example.org', host: 'tex.example.org' }), null);
});

test('a different host is still rejected with the generic reason', async () => {
  const { base } = await srv();
  const r = await request(base, 'POST', '/api/login/request', { Host: 'tex.example.org:4443', Origin: 'http://evil.example:4443' }, '{}');
  assert.equal(r.status, 403);
  assert.equal(r.json.error, 'Cross-origin request rejected');
  assert.equal(r.json.reason, 'origin-mismatch');
  assert.equal(compareHost({ origin: 'https://tex.example.org:4443', host: 'tex.example.org:8443' }).reason, 'origin-mismatch');
});

test('GET /api/auth reports the received Host, so the sign-in screen warns first', async () => {
  const { base } = await srv();
  const r = await request(base, 'GET', '/api/auth', { Host: 'tex.example.org' });
  assert.equal(r.status, 200);
  assert.equal(r.json.host, 'tex.example.org');
  // What the page does with it: its own location.host against the received Host.
  const m = compareHost({ origin: 'https://tex.example.org:4443', host: r.json.host });
  assert.equal(m.reason, 'host-port-mismatch');
  assert.equal(m.expected, 'tex.example.org:4443');
});
