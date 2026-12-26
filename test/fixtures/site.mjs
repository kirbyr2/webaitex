// A WebAiTeX server as on the internet: HTTPS on a domain name (as passkeys
// need), with sign-in; and headless Chrome on it. root: its file browser root.
import { spawn, spawnSync, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { findChrome, launchBrowser } from './browser.mjs';
import { ROOT } from './workbench.mjs';

const CLI = path.join(ROOT, 'bin', 'webaitex.js');

export async function startSite() {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-site-')));
  const root = path.join(tmp, 'root');
  fs.mkdirSync(root);
  const fake = (a) => path.join(ROOT, 'test', 'fixtures', `fake-${a}.mjs`);
  // A certificate of its own, the name mapped to this computer.
  const [key, cert] = ['key.pem', 'cert.pem'].map((f) => path.join(tmp, f));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', key, '-out', cert, '-days', '2', '-subj', '/CN=tex.example.test'], { stdio: 'ignore' });
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({ fileBrowserRoot: root, claudePath: fake('claude'), codexPath: fake('codex'), antigravityPath: fake('agy'), sandbox: 'off', tlsCert: cert, tlsKey: key }));
  const env = { ...process.env, WEBAITEX_CONFIG_DIR: tmp, WEBAITEX_MODE: '', CLAUDE_CONFIG_DIR: path.join(tmp, 'claude') };
  const server = spawn(process.execPath, [CLI, 'serve', '--port', '0'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  const base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(out)), 15000);
    const on = (d) => { out += d; const m = /listening on https:\/\/[^\s]+:(\d+)/.exec(out); if (m) { clearTimeout(timer); resolve(`https://tex.example.test:${m[1]}`); } };
    server.stdout.on('data', on); server.stderr.on('data', on);
  });
  const browser = await launchBrowser(findChrome(), { args: ['--ignore-certificate-errors', '--host-resolver-rules=MAP tex.example.test 127.0.0.1'] });
  return {
    tmp, root, base, browser,
    /** Sign in by hand, approved in a terminal on the server. */
    async signIn(page) {
      await page.waitFor(`!!document.querySelector('.copy-command code')`);
      const id = (await page.eval(`document.querySelector('.copy-command code').textContent`)).split(' ').pop();
      const r = spawnSync(process.execPath, [CLI, 'login', id], { input: 'y\n', env, encoding: 'utf8' });
      const code = r.stdout.trim();
      assert.match(code, /^[A-Za-z0-9]{10}$/, r.stderr);
      await page.eval(`document.querySelector('.code-input').focus()`);
      await page.type(code);
      await page.click('.ssh-approval button[type=submit]');
      await page.waitFor(`!document.querySelector('.login')`);
    },
    async close() {
      await browser.close();
      const gone = new Promise((r) => server.once('exit', r)); server.kill('SIGKILL'); await gone;
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
