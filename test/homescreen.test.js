// Add to Home Screen after a sign-in by hand on a phone (update38 §17).
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { skip, sleep, ROOT } from './fixtures/workbench.mjs';
import { launchBrowser, findChrome } from './fixtures/browser.mjs';
import { phoneBrowser } from '../web/homescreen.js';

const UA = {
  safari: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  chrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15',
};

test('the browsers whose steps are known; tablets, computers and apps\' own web views get none', () => {
  assert.equal(phoneBrowser(UA.safari), 'ios-safari');
  assert.equal(phoneBrowser(UA.chrome), 'android-chrome');
  assert.equal(phoneBrowser(UA.safari.replace('Version/18.5', 'CriOS/140.0.1')), 'ios-chrome');
  assert.equal(phoneBrowser(UA.safari.replace('Version/18.5', 'FxiOS/140.0')), null);
  assert.equal(phoneBrowser(UA.safari.replace(' Version/18.5', '').replace(' Safari/604.1', '')), null);
  assert.equal(phoneBrowser('Mozilla/5.0 (Android 15; Mobile; rv:140.0) Gecko/140.0 Firefox/140.0'), 'android-firefox');
  assert.equal(phoneBrowser(UA.chrome.replace('Chrome/', 'SamsungBrowser/28.0 Chrome/')), 'android-samsung');
  assert.equal(phoneBrowser(`${UA.chrome} EdgA/140.0.0.0`), 'android');
  assert.equal(phoneBrowser(UA.chrome.replace('; K)', '; K; wv)')), null);
  assert.equal(phoneBrowser(UA.chrome.replace(' Mobile', '')), null);
  assert.equal(phoneBrowser(UA.mac), null);
});

const CLI = path.join(ROOT, 'bin', 'webaitex.js');
let tmp; let server; let base; let browser;
before(async () => {
  if (skip) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-home-'));
  const root = path.join(tmp, 'root');
  fs.mkdirSync(root);
  const fake = (a) => path.join(ROOT, 'test', 'fixtures', `fake-${a}.mjs`);
  // HTTPS on a domain name, as passkeys need: a certificate of its own, the name mapped to this computer.
  const [key, cert] = ['key.pem', 'cert.pem'].map((f) => path.join(tmp, f));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=tex.example.test'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ fileBrowserRoot: root, claudePath: fake('claude'), codexPath: fake('codex'), antigravityPath: fake('agy'), sandbox: 'off', tlsCert: cert, tlsKey: key }));
  server = spawn(process.execPath, [CLI, 'serve', '--port', '0'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: tmp, WEBAITEX_MODE: '', CLAUDE_CONFIG_DIR: path.join(tmp, 'claude') }, stdio: ['ignore', 'pipe', 'pipe'] });
  base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(out)), 15000);
    const on = (d) => { out += d; const m = /listening on https:\/\/[^\s]+:(\d+)/.exec(out); if (m) { clearTimeout(timer); resolve(`https://tex.example.test:${m[1]}`); } };
    server.stdout.on('data', on); server.stderr.on('data', on);
  });
  browser = await launchBrowser(findChrome(), { args: ['--ignore-certificate-errors', '--host-resolver-rules=MAP tex.example.test 127.0.0.1'] });
});
after(async () => {
  if (browser) await browser.close();
  if (server) { const gone = new Promise((r) => server.once('exit', r)); server.kill('SIGKILL'); await gone; }
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const json = (body) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const SHOWN = 'data-home-screen';
const offer = (page) => page.eval(`document.querySelector('[${SHOWN}]')?.getAttribute('${SHOWN}') || null`);
/** A device: its own browser storage; what the server owes at each sign-in is set by the test. */
async function device({ ua = UA.safari, phone = true, init = '' } = {}) {
  const context = await browser.newContext();
  const due = { reminder: false, notices: [] };
  const page = await browser.newPage(base, {
    phone, context,
    init: `Object.defineProperty(navigator, 'userAgent', { get: () => ${JSON.stringify(ua)} }); ${init}`,
    intercept: async (url) => {
      if (/\/api\/passkeys\/reminder/.test(url)) { const show = due.reminder; due.reminder = false; return json({ show }); }
      if (/\/api\/updates\/notices/.test(url)) { const notices = due.notices; due.notices = []; return json({ notices }); }
      if (/cloudflare/.test(url)) return json({});
      return null;
    },
  });
  page.due = due;
  return page;
}
async function signIn(page) {
  await page.waitFor(`!!document.querySelector('.login-command code')`);
  const id = (await page.eval(`document.querySelector('.login-command code').textContent`)).split(' ').pop();
  const r = spawnSync(process.execPath, [CLI, 'login', id], { input: 'y\n', env: { ...process.env, WEBAITEX_CONFIG_DIR: tmp }, encoding: 'utf8' });
  const code = r.stdout.trim();
  assert.match(code, /^[A-Za-z0-9]{10}$/, r.stderr);
  await page.eval(`document.querySelector('.code-input').focus()`);
  await page.type(code);
  await page.click('.ssh-approval button[type=submit]');
  await page.waitFor(`!document.querySelector('.login')`);
}
const signOut = async (page) => { await page.eval(`fetch('/api/logout', { method: 'POST' })`); await page.eval('location.reload()'); };

test('iPhone Safari: the steps once, after the first sign-in by hand; not on a reload, nor after signing in again', { skip }, async () => {
  const page = await device();
  await signIn(page);
  await page.waitFor(`!!document.querySelector('[${SHOWN}]')`);
  assert.equal(await offer(page), 'ios-safari');
  const text = await page.eval(`document.querySelector('[${SHOWN}]').textContent`);
  assert.match(text, /Tap Share.*Add to Home Screen.*Tap “Add”.*Open as Web App.*leave it on/s);
  if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/home-screen.png`, await page.screenshot());
  assert.ok(await page.eval(`(() => { const r = document.querySelector('[data-action=home-screen-close]').getBoundingClientRect(); return r.height >= 44 && r.bottom <= innerHeight && r.right <= innerWidth; })()`));
  await page.click('[data-action=home-screen-close]');
  await page.waitFor(`!document.querySelector('[${SHOWN}]')`);
  await page.eval('location.reload()');
  await sleep(2500);
  assert.equal(await offer(page), null, 'a reload');
  await signOut(page);
  await signIn(page);
  await sleep(2000);
  assert.equal(await offer(page), null, 'signed in again');
  // The manifest: an app of its own, its icons there.
  const m = await page.eval(`fetch(document.querySelector('link[rel=manifest]').href).then(async (r) => ({ type: r.headers.get('content-type'), body: await r.json() }))`);
  assert.match(m.type, /manifest\+json/);
  assert.equal(m.body.display, 'standalone'); assert.equal(m.body.start_url, '/');
  for (const src of [...m.body.icons.map((i) => i.src), '/app-icons/apple-touch-180.png']) assert.equal(await page.eval(`(async () => { const i = new Image(); i.src = ${JSON.stringify(src)}; await i.decode(); return i.naturalWidth === ${src.includes('192') ? 192 : src.includes('180') ? 180 : 512}; })()`), true, src);
  assert.deepEqual(page.errors.filter((e) => !/40[13]|cloudflare/i.test(String(e))), []);
  await page.close();
});

test('the passkey reminder, then the update notices, one at a time; Add to Home Screen waits for the next sign-in', { skip }, async () => {
  const page = await device({ ua: UA.chrome });
  page.due.reminder = true; page.due.notices = [{ type: 'webaitex', latest: '9.9.9', running: '0.0.1', url: 'https://example.invalid' }];
  await signIn(page);
  const seen = () => page.eval(`[document.querySelector('[data-passkey-reminder]') && 'reminder', document.querySelector('[data-update-notices]') && 'notices', document.querySelector('[${SHOWN}]') && 'home'].filter(Boolean)`);
  const until = (what) => page.waitFor(`!!document.querySelector('${what}')`);
  await until('[data-passkey-reminder]'); await sleep(2000);
  assert.deepEqual(await seen(), ['reminder']);
  await page.click('[data-action=passkey-reminder-later]');
  await until('[data-update-notices]'); await sleep(300);
  assert.deepEqual(await seen(), ['notices']);
  await page.eval(`[...document.querySelectorAll('[data-update-notices] button')].at(-1).click()`);
  await sleep(1500);
  assert.deepEqual(await seen(), []);
  await signOut(page);
  await signIn(page);
  await until(`[${SHOWN}]`);
  assert.equal(await offer(page), 'android-chrome');
  await page.close();
});

test('Android: the browser\'s install prompt opens on Install only; installed closes it; the app itself, plain HTTP and computers get no offer', { skip }, async () => {
  const page = await device({ ua: UA.chrome });
  await signIn(page);
  await page.waitFor(`!!document.querySelector('[${SHOWN}]')`);
  await page.eval(`(() => { const e = new Event('beforeinstallprompt', { cancelable: true }); window.__prompted = 0; e.prompt = async () => { window.__prompted += 1; }; e.userChoice = Promise.resolve({ outcome: 'accepted' }); window.dispatchEvent(e); window.__held = e.defaultPrevented; })()`);
  await page.waitFor(`document.querySelector('[${SHOWN}]')?.getAttribute('${SHOWN}') === 'install'`);
  assert.deepEqual(await page.eval('[window.__held, window.__prompted]'), [true, 0]);
  await page.click('[data-action=home-screen-install]');
  await page.waitFor(`!document.querySelector('[${SHOWN}]')`);
  assert.equal(await page.eval('window.__prompted'), 1);
  await page.close();

  const other = await device({ ua: UA.chrome });
  await signIn(other);
  await other.waitFor(`!!document.querySelector('[${SHOWN}]')`);
  await other.eval(`window.dispatchEvent(new Event('appinstalled'))`);
  await other.waitFor(`!document.querySelector('[${SHOWN}]')`);
  await other.close();

  for (const [what, opts] of [['the app from the Home Screen', { init: `Object.defineProperty(navigator, 'standalone', { get: () => true });` }], ['the app on Android', { ua: UA.chrome, init: `const mm = window.matchMedia.bind(window); window.matchMedia = (q) => (q.includes('standalone') ? { matches: true, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} } : mm(q));` }], ['plain HTTP', { init: `Object.defineProperty(window, 'isSecureContext', { get: () => false });` }], ['a computer', { ua: UA.mac, phone: false }]]) {
    const p = await device(opts);
    await signIn(p);
    await sleep(1800);
    assert.equal(await offer(p), null, what);
    assert.equal(await p.eval(`!!document.querySelector('link[rel=manifest]')`), what !== 'a computer');
    await p.close();
  }
});
