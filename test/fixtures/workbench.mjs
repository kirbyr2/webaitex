// A WebAiTeX server (local mode, fake agents) with a repository, and headless
// Chrome pages on it, for test files that go from a real trigger to what the
// page shows. Each file starts its own: startWorkbench() in before(), and
// close() in after().
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, launchBrowser, pageUrl } from './browser.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHROME = findChrome();
export const skip = !CHROME ? 'no Chrome or Chromium on this machine (set CHROME to one)' : !fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ? 'the web app is not built (npm run build)' : false;
const LATEXMK = (() => { try { execFileSync('latexmk', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();
/** For tests that build papers. */
export const paperSkip = skip || (!LATEXMK && 'latexmk is not installed');
export const q = JSON.stringify;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** files: { path: text or Buffer }; config: more of config.json; env: more of the server's environment; chrome: more of Chrome's arguments. */
export async function startWorkbench({ files = {}, config = {}, env = {}, chrome = [] } = {}) {
  const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-wb-')));
  const repo = path.join(tmp, 'project');
  const scripts = path.join(tmp, 'scripts.json');
  const cfg = path.join(tmp, 'config');
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const write = (rel, text) => { const f = path.join(repo, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
  const read = (rel) => fs.readFileSync(path.join(repo, rel), 'utf8');
  for (const [rel, text] of Object.entries(files)) write(rel, text);
  fs.mkdirSync(cfg);
  fs.writeFileSync(scripts, '[]');
  const fixture = (f) => path.join(ROOT, 'test', 'fixtures', f);
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ claudePath: fixture('fake-claude.mjs'), codexPath: fixture('fake-codex.mjs'), antigravityPath: fixture('fake-agy.mjs'), sandbox: 'off', predictNext: { claude: false, codex: false }, fileBrowserRoot: tmp, ...config }));
  let server = null;
  let base = null;
  const start = async (port = 0) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', String(port)], {
      env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), WEBAITEX_MODE: '', FAKE_CLAUDE_LIMITS: scripts, FAKE_CLAUDE_SESSION: 'unique', FAKE_CLAUDE_LOG: path.join(tmp, 'claude.log'), FAKE_AGY_DIR: path.join(tmp, 'agy'), FAKE_AGY_LOG: path.join(tmp, 'agy.log'), FAKE_AGY_LIMITS: path.join(tmp, 'agy-script.json'), FAKE_CODEX_DIR: path.join(tmp, 'codex'), FAKE_CODEX_LOG: path.join(tmp, 'codex.log'), FAKE_CODEX_SCRIPT: path.join(tmp, 'codex-script.json'), CODEX_HOME: path.join(tmp, 'codex-home'), ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    server = child;
    base = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
      const onData = (d) => { out += d; if (process.env.WB_LOG) process.stderr.write(d); const m = /listening on (http:\/\/[^\s]+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); } };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
    });
  };
  const stop = async () => { const c = server; if (!c) return; server = null; const gone = new Promise((r) => c.once('exit', r)); c.kill('SIGKILL'); await gone; };
  await start();
  const browser = await launchBrowser(CHROME, { args: chrome });
  const pages = [];
  const tunnels = [];

  const send = (method) => async (url, body) => {
    const r = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
    const text = await r.text();
    assert.ok(r.ok, `${url}: ${r.status} ${text}`);
    return text ? JSON.parse(text) : null;
  };
  const get = async (url, params = {}) => {
    const r = await fetch(`${base}${url}?${new URLSearchParams(params)}`);
    const text = await r.text();
    assert.ok(r.ok, `${url}: ${r.status} ${text}`);
    return JSON.parse(text);
  };
  const wb = {
    tmp, repo, cfg, browser, pages, write, read, get, post: send('POST'), put: send('PUT'),
    get base() { return base; },
    url: (file = null, from = base) => pageUrl(from, repo, file),
    /** The fake Claude Code's next turns (see fake-claude.mjs). */
    script: (...turns) => fs.writeFileSync(scripts, JSON.stringify(turns)),
    /**
     * Another way to the server, which a test can cut: { base (for open's
     * base), cut(): every connection breaks and none is made, mend(), hold():
     * nothing comes through the connections there are, as for a device asleep,
     * release(): all of it does }.
     */
    async tunnel() {
      const open = new Set(); let whole = true;
      const s = net.createServer((a) => {
        if (!whole) { a.destroy(); return; }
        const b = net.connect(Number(new URL(base).port), '127.0.0.1');
        for (const [x, y] of [[a, b], [b, a]]) { open.add(x); x.pipe(y); x.on('error', () => {}); x.on('close', () => { open.delete(x); y.destroy(); }); }
      });
      await new Promise((r) => s.listen(0, '127.0.0.1', r));
      tunnels.push(() => { for (const x of open) x.destroy(); s.close(); });
      return { base: `http://127.0.0.1:${s.address().port}`, cut() { whole = false; for (const x of open) x.resetAndDestroy(); }, mend() { whole = true; }, hold() { for (const x of open) x.pause(); }, release() { for (const x of open) x.resume(); } };
    },
    async restart() { const { port } = new URL(base); await stop(); await start(Number(port)); },
    /** A page on the repository, a file open in it. */
    async open(file = null, opts = {}) {
      const page = await browser.newPage(wb.url(file, opts.base), opts);
      pages.push(page);
      page.testid = pages.length;
      if (opts.phone) await page.waitFor('!!document.querySelector(".m-workbench")');
      else await page.waitFor('!!document.querySelector("[data-activity=files]")');
      if (file) await page.waitFor(`(document.querySelector('.m-title') || document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes(${q(file.split('/').pop())})`);
      return page;
    },
    /** Switch to an open document's tab. */
    async tab(page, name) {
      await page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes(${q(name)})).click()`);
      await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]')?.textContent.includes(${q(name)})`);
    },
    /** Open a file from the tree, or by its link when the tree has no row for it. */
    async file(page, rel) {
      await page.click('[data-activity=files]');
      await page.waitFor(`!!document.querySelector('.panel-body.tree .tree-row[data-path=${q(rel)}]')`);
      await page.click(`.panel-body.tree .tree-row[data-path=${q(rel)}]`);
      await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]')?.textContent.includes(${q(rel.split('/').pop())})`);
      await page.waitFor(`!document.getAnimations().some((a) => a.animationName === 'tab-in')`);
    },
    async claude(page) {
      if (!(await page.eval(`!!document.querySelector('.agent-panel[data-agent=claude]')`))) await page.click('[data-activity=claude]');
      await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude] textarea.general-input')`);
    },
    /** Send Claude Code (the fake) a message from the page. */
    async ask(page, text) {
      await wb.claude(page);
      await page.eval(`document.querySelector('.agent-panel[data-agent=claude] textarea.general-input').focus()`);
      await page.type(text);
      await page.click('.agent-panel[data-agent=claude] [data-action=send]');
    },
    idle: (page, ms = 30000) => page.waitFor(`!document.querySelector('.agent-panel .running-line')`, ms),
    status: async (root) => (await get('/api/paper/status', { repo, root })).status,
    /** Wait until fn() (may be async) is truthy; its value. */
    async until(fn, ms = 20000, what = 'condition') {
      const end = Date.now() + ms;
      for (;;) {
        const v = await fn();
        if (v) return v;
        if (Date.now() > end) assert.fail(`timed out waiting for ${what}`);
        await sleep(100);
      }
    },
    /** Open a paper on the server and build it: its PDF is there. */
    async build(root) {
      await wb.post('/api/paper/open', { repo, file: root });
      await wb.post('/api/paper/build', { repo, root });
      return wb.until(async () => { const s = await wb.status(root); return s.state !== 'building' && !s.pending && s.finishedAt && s; }, 60000, `${root} to build`);
    },
    /** Close every page and forget the saved tabs, drafts and conversations. */
    async reset() {
      for (const p of pages.splice(0)) await p.close();
      await sleep(400);
      await wb.post('/api/repo/workspace/patch', { repo, patch: { draftStore: null, tabs: [], activeTabId: null, docSplit: null, conversations: null, activity: 'files' } });
    },
    async close() {
      for (const f of tunnels) f();
      await browser.close();
      await stop();
      // (A program just stopped may still write, or one just starting make its folder anew while this one goes.)
      for (let i = 0; ; i += 1) {
        try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); break; } catch (e) { if (i === 10) throw e; await sleep(200); }
      }
    },
  };
  return wb;
}
