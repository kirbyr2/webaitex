// End to end, from the real trigger to what the page shows: a real server
// (local mode) with the fake Claude Code (test/fixtures/fake-claude.mjs), and
// headless Chrome pages (test/fixtures/browser.mjs, the system's Chrome; the
// tests skip without one).
//   - Markdown changes count: an agent changes two passages of a file, and its
//     tab's changes button shows 2 at once, on every open page; opening the
//     comparison clears it everywhere; an unchanged file shows none.
//   - File links in a sent user message and in Send preview open like those
//     in replies (click, middle click, Ctrl click, hover excerpt).
//   - Agent lists follow the sidebar's order and hiding.
// Run with `npm test`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, launchBrowser } from './fixtures/browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-claude.mjs');
const CHROME = findChrome();
const skip = !CHROME ? 'no Chrome or Chromium on this machine (set CHROME to one)' : !fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ? 'the web app is not built (npm run build)' : false;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-e2e-'));
const repo = path.join(tmp, 'paper');
const cfg = path.join(tmp, 'config');
const scripts = path.join(tmp, 'scripts.json');
let server = null;
let browser = null;
let base = null;

const NOTES = ['# Notes', '', 'First paragraph, unchanged.', '', 'Second paragraph.', '', 'Third paragraph, unchanged.', '', 'Fourth paragraph.', ''].join('\n');
const NOTES_EDITED = ['# Notes', '', 'First paragraph, unchanged.', '', 'Second paragraph, edited by the agent.', '', 'Third paragraph, unchanged.', '', 'Fourth paragraph, also edited.', ''].join('\n');

before(async () => {
  if (skip) return;
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, 'notes.md'), NOTES);
  for (const f of ['other.md', 'third.md', 'fourth.md', 'fifth.md']) fs.writeFileSync(path.join(repo, f), `# ${f}\n\nText of ${f}.\n`);
  fs.mkdirSync(cfg);
  fs.writeFileSync(scripts, '[]');
  fs.mkdirSync(path.join(tmp, 'empty'));
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ claudePath: FAKE, sandbox: 'off', predictNext: { claude: false, codex: false }, fileBrowserRoot: tmp }));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', '0'], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), WEBAITEX_MODE: '', FAKE_CLAUDE_LIMITS: scripts, FAKE_CLAUDE_SESSION: 'unique' }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  server = child;
  base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => { out += d; const m = /listening on (http:\/\/[^\s]+)/.exec(out); if (m) { clearTimeout(timer); resolve(m[1].replace(/\/$/, '')); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
  browser = await launchBrowser(CHROME);
});

after(async () => {
  if (browser) await browser.close();
  if (server) server.kill('SIGKILL');
  fs.rmSync(tmp, { recursive: true, force: true });
});

const workbench = () => `${base}/?repo=${encodeURIComponent(repo)}`;
const q = JSON.stringify;
/** Open a page on the repository with these files open (the last one active). */
async function openPage(files) {
  const page = await browser.newPage(workbench());
  await page.waitFor('!!document.querySelector("[data-activity=files]")');
  if (!(await page.eval('!!document.querySelector(".panel-body.tree")'))) await page.click('[data-activity=files]');
  await page.waitFor('!!document.querySelector(".panel-body.tree .tree-row[data-path]")');
  for (const f of files) {
    await page.click(`.panel-body.tree .tree-row[data-path=${q(f)}]`);
    await page.waitFor(`[...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.getAttribute('aria-selected') === 'true' && e.textContent.includes(${q(f)}))`);
  }
  return page;
}
const activeTitle = (page) => page.eval(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent || ''`);
const tabTitles = (page) => page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].map((e) => e.textContent)`);
const badge = (page) => page.eval(`(() => { const b = document.querySelector('.md-tab .changes-btn .badge'); return b ? b.textContent : null; })()`);
/** Type a message into Claude Code's composer and send it. */
async function sendToClaude(page, text) {
  if (!(await page.eval('!!document.querySelector(".agent-panel[data-agent=claude]")'))) await page.click('[data-activity=claude]');
  await page.waitFor('!!document.querySelector(".agent-panel[data-agent=claude] textarea.general-input")');
  await page.eval('document.querySelector(".agent-panel[data-agent=claude] textarea.general-input").focus()');
  await page.type(text);
  await page.click('.agent-panel[data-agent=claude] [data-action=send]');
}
const idle = (page) => page.waitFor('!document.querySelector(".agent-panel .running-line")', 20000);

test('an agent changes two passages of a Markdown file: its tab shows 2 at once on every page; opening the comparison clears it everywhere', { skip }, async () => {
  const a = await openPage(['other.md', 'notes.md']);
  const b = await openPage(['notes.md']);
  assert.equal(await badge(a), null, 'no count before any round');
  // The trigger: the agent's turn edits notes.md.
  fs.writeFileSync(scripts, JSON.stringify([{ write: { 'notes.md': NOTES_EDITED } }]));
  await sendToClaude(a, 'Edit the notes, please.');
  await idle(a);
  // Without a reload, on both pages.
  assert.equal(await a.waitFor(`(() => { const b = document.querySelector('.md-tab .changes-btn .badge'); return b && b.textContent; })()`), '2');
  assert.equal(await b.waitFor(`(() => { const b = document.querySelector('.md-tab .changes-btn .badge'); return b && b.textContent; })()`), '2');
  assert.equal(await a.eval(`document.querySelector('.md-tab .changes-btn .badge').getAttribute('aria-label')`), '2 changes to review');
  // A page opened later gets it from the server.
  const c = await openPage(['notes.md']);
  assert.equal(await c.waitFor(`(() => { const b = document.querySelector('.md-tab .changes-btn .badge'); return b && b.textContent; })()`), '2');
  // A file the round didn't change shows none.
  await a.click('[role=tab][data-tab-id]:not([aria-selected=true])');
  await a.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('other.md')`);
  assert.equal(await badge(a), null);
  // Back to notes.md: opening its comparison clears the count here and on the other pages.
  await a.click('[role=tab][data-tab-id]:not([aria-selected=true])');
  await a.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('notes.md')`);
  assert.equal(await badge(a), '2');
  await a.click('.md-tab .changes-btn');
  await a.waitFor('!!document.querySelector(".md-changes .md-change")');
  assert.equal(await a.eval('document.querySelectorAll(".md-changes .md-change").length'), 2);
  await a.waitFor(`!document.querySelector('.md-tab .changes-btn .badge')`);
  await b.waitFor(`!document.querySelector('.md-tab .changes-btn .badge')`);
  await c.waitFor(`!document.querySelector('.md-tab .changes-btn .badge')`);
  // A reload still has it cleared (the server keeps "seen").
  await b.goto(workbench());
  await b.waitFor('!!document.querySelector(".md-tab .changes-btn")');
  assert.equal(await badge(b), null);
  for (const p of [a, b, c]) assert.deepEqual(p.errors, []);
});

test('paper review rounds do not feed the Markdown count', { skip }, () => {
  const src = fs.readFileSync(path.join(ROOT, 'web', 'components', 'MarkdownTab.jsx'), 'utf8');
  assert.doesNotMatch(src, /s\.reviews|latestRound/);
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'web', 'reviews.js'), 'utf8'), /latestRound/);
});

test('file links in a sent user message open on click, middle click and Ctrl click, show the excerpt, and resolve in the working directory', { skip }, async () => {
  const page = await openPage(['notes.md']);
  await sendToClaude(page, 'Read [other.md](other.md), [third.md](third.md) and [fourth.md](fourth.md).');
  await page.waitFor('document.querySelectorAll(".msg.user .user-md a.file-ref").length === 3');
  await idle(page);
  assert.equal(await page.eval(`document.querySelector('.msg.user .user-md').dataset.chatCwd`), repo);
  // Click: opens and focuses.
  await page.click('.msg.user .user-md a.file-ref[data-file-ref="other.md"]');
  await page.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('other.md')`);
  // Middle click: opens in the background (the active tab stays).
  await page.click('.msg.user .user-md a.file-ref[data-file-ref="third.md"]', { button: 'middle' });
  await page.waitFor(`[...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.textContent.includes('third.md'))`);
  assert.match(await activeTitle(page), /other\.md/);
  // Ctrl click (Cmd on macOS): in the background too.
  await page.click('.msg.user .user-md a.file-ref[data-file-ref="fourth.md"]', { modifiers: process.platform === 'darwin' ? 4 : 2 });
  await page.waitFor(`[...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.textContent.includes('fourth.md'))`);
  assert.match(await activeTitle(page), /other\.md/);
  // Hover: the excerpt.
  await page.hover('.msg.user .user-md a.file-ref[data-file-ref="third.md"]');
  await page.waitFor('!!document.querySelector(".file-ref-preview")');
  assert.ok((await tabTitles(page)).length >= 4);
  assert.deepEqual(page.errors, []);
});

test('a file link in Send preview opens the file and closes the preview', { skip }, async () => {
  const page = await openPage(['notes.md']);
  if (!(await page.eval('!!document.querySelector(".agent-panel[data-agent=claude]")'))) await page.click('[data-activity=claude]');
  await page.waitFor('!!document.querySelector(".agent-panel[data-agent=claude] textarea.general-input")');
  await page.eval('document.querySelector(".agent-panel[data-agent=claude] textarea.general-input").focus()');
  await page.type('See [fifth.md](fifth.md).');
  await page.click('.agent-panel[data-agent=claude] .split-btn .arrow');
  await page.waitFor(`[...document.querySelectorAll('.send-menu .pop-item')].some((b) => b.textContent.includes('Preview & edit message'))`);
  await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => b.textContent.includes('Preview & edit message')).click()`);
  await page.waitFor('!!document.querySelector(".preview-dialog")');
  await page.eval(`[...document.querySelectorAll('.preview-views button')].find((b) => b.textContent.includes('Send preview')).click()`);
  await page.waitFor('!!document.querySelector(".send-preview a.file-ref")');
  await page.click('.send-preview a.file-ref[data-file-ref="fifth.md"]');
  await page.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('fifth.md')`);
  await page.waitFor('!document.querySelector(".preview-dialog")');
  assert.deepEqual(page.errors, []);
});

test('Send to and the folder buttons follow the sidebar order; a hidden agent is left out there but stays in Settings', { skip }, async () => {
  const put = (icons) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ activityIcons: icons }) }).then((r) => { assert.ok(r.ok, `settings ${r.status}`); });
  const sendTo = async (page) => {
    await page.eval(`(() => { const row = document.querySelector('.panel-body.tree .tree-row[data-path="other.md"]'); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 200 })); })()`);
    const items = await page.waitFor(`(() => { const l = [...document.querySelectorAll('[data-action^="send-to-"]')].map((b) => b.dataset.action); return l.length ? l : null; })()`);
    // Each with its agent's logo, the sidebar's icon.
    const logos = await page.eval(`[...document.querySelectorAll('[data-action^="send-to-"]')].map((b) => { const svg = b.querySelector('svg'); const side = document.querySelector('[data-activity=' + b.dataset.action.slice(8) + '] svg'); return !!svg && !!side && svg.innerHTML === side.innerHTML; })`);
    assert.ok(logos.every(Boolean), `logos ${logos}`);
    await page.key('Escape');
    return items;
  };
  const homeButtons = (page) => page.eval(`[...document.querySelectorAll('.browser-actions [data-agent]')].map((b) => b.dataset.agent)`);
  await put(['files', 'search', 'diagnostics', 'codex', 'claude', 'terminal', 'git']);
  let page = await openPage([]);
  assert.deepEqual(await sendTo(page), ['send-to-codex', 'send-to-claude']);
  await put(['files', 'claude', 'search', 'diagnostics', 'codex', 'terminal', 'git']);
  page = await openPage([]);
  assert.deepEqual(await sendTo(page), ['send-to-claude', 'send-to-codex']);
  // Claude hidden: left out of Send to; Settings still lists both agents.
  await put(['files', 'search', 'codex', 'terminal', 'git']);
  page = await openPage([]);
  assert.deepEqual(await sendTo(page), ['send-to-codex']);
  await page.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
  await page.eval(`(() => { const b = document.querySelector('.settings-cat[data-page="agents"]'); if (b) b.click(); })()`);
  await page.waitFor(`document.body.textContent.includes('Claude Code') && document.body.textContent.includes('Codex')`);
  // The buttons of an empty folder (no repository open) follow the same order.
  const emptyFolder = async () => {
    const p = await browser.newPage(`${base}/`);
    await p.click(`.hb-row[data-path=${q(path.join(tmp, 'empty'))}] .hb-name-btn, [data-path=${q(path.join(tmp, 'empty'))}] .hb-name-btn`);
    await p.waitFor(`document.querySelectorAll('.browser-actions [data-agent]').length > 0`);
    return p;
  };
  await put(['files', 'claude', 'codex', 'terminal']);
  assert.deepEqual(await homeButtons(await emptyFolder()), ['claude', 'codex']);
  await put(['files', 'codex', 'claude', 'terminal']);
  assert.deepEqual(await homeButtons(await emptyFolder()), ['codex', 'claude']);
  await put(['files', 'codex', 'terminal']);
  assert.deepEqual(await homeButtons(await emptyFolder()), ['codex']);
  await put(['files', 'search', 'diagnostics', 'codex', 'claude', 'terminal', 'git']);
});

test('switches are the accent blue, 2 × 1.1429 em with a 12/14 em knob, no taller than their label and centered on its first line', { skip }, async () => {
  const page = await openPage([]);
  await page.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
  await page.click('.settings-cat[data-page="ui"]');
  await page.waitFor(`!!document.querySelector('.check > input[type=checkbox][role=switch]')`);
  const m = await page.eval(`(() => {
    const out = [];
    for (const sw of document.querySelectorAll('.check > input[type=checkbox][role=switch], .switch-item > input[type=checkbox][role=switch]')) {
      const r = sw.getBoundingClientRect();
      if (!r.width) continue;
      const cs = getComputedStyle(sw);
      const label = sw.parentElement;
      const walk = document.createTreeWalker(label, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP) });
      const node = walk.nextNode();
      if (!node) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const first = range.getClientRects()[0];
      const before = getComputedStyle(sw, '::before');
      const on = sw.checked ? cs.backgroundColor : null;
      const probe = document.createElement('div');
      probe.style.background = 'var(--accent-fill)';
      document.body.appendChild(probe);
      const accent = getComputedStyle(probe).backgroundColor;
      probe.style.background = 'var(--switch-on)';
      const switchOn = getComputedStyle(probe).backgroundColor;
      probe.remove();
      out.push({ w: r.width, h: r.height, font: parseFloat(cs.fontSize), knob: parseFloat(before.width), inset: parseFloat(before.left), lineH: first.height, mid: r.top + r.height / 2, lineMid: first.top + first.height / 2, on, accent, switchOn });
    }
    return out;
  })()`);
  assert.ok(m.length > 0, 'a visible switch in Settings');
  for (const s of m) {
    assert.ok(Math.abs(s.w - 2 * s.font) < 0.6 && Math.abs(s.h - 1.1429 * s.font) < 0.6, `size ${s.w}×${s.h} at ${s.font}px`);
    assert.ok(Math.abs(s.knob - 0.8571 * s.font) < 0.6 && Math.abs(s.inset - 0.1429 * s.font) < 0.6, `knob ${s.knob} inset ${s.inset}`);
    assert.ok(s.h <= s.lineH + 0.5, `switch ${s.h}px taller than its label line ${s.lineH}px`);
    assert.ok(Math.abs(s.mid - s.lineMid) <= 1.5, `centered on the first line: ${s.mid} vs ${s.lineMid}`);
    assert.equal(s.switchOn, s.accent);
    if (s.on) assert.equal(s.on, s.accent);
  }
  assert.ok(m.some((s) => s.on), 'a switch that is on');
  if (m[0].font === 14) assert.deepEqual([m[0].w, m[0].h], [28, 16]);
  assert.deepEqual(page.errors, []);
});
