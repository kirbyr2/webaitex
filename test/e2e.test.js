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
import { test, before, after, afterEach } from 'node:test';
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

// Each test's pages close after it, and its drafts (Notes, composer text) are cleared.
const opened = [];
async function newPage(url, opts) {
  const page = await browser.newPage(url, opts);
  opened.push(page);
  return page;
}
afterEach(async () => {
  if (skip) return;
  for (const p of opened.splice(0)) await p.close();
  // A closing page saves its workspace as it goes: clear the drafts after those saves.
  const saved = async () => (await (await fetch(`${base}/api/repo/workspace?repo=${encodeURIComponent(repo)}`)).json()).workspace.draftStore;
  for (let i = 0; i < 10; i++) {
    await new Promise((r) => setTimeout(r, 300));
    const r = await fetch(`${base}/api/repo/workspace/patch`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, patch: { draftStore: null } }) });
    assert.ok(r.ok, `clearing the drafts: ${r.status}`);
    await new Promise((r) => setTimeout(r, 300));
    if ((await saved()) == null) return;
  }
  assert.fail('the drafts did not stay cleared');
});

const workbench = () => `${base}/?repo=${encodeURIComponent(repo)}`;
const q = JSON.stringify;
/** Open a page on the repository with these files open (the last one active). */
async function openPage(files, opts) {
  const page = await newPage(workbench(), opts);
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
  await b.waitFor(`(() => { const t = document.querySelector('[role=tab][data-tab-id][aria-selected=true]'); return t && t.textContent.includes('notes.md') && !!document.querySelector('.md-tab .changes-btn'); })()`);
  assert.equal(await badge(b), null);
  for (const p of [a, b, c]) assert.deepEqual(p.errors, []);
});

test('two pages: a reload still shows a document (tabs, active tab and split are saved together)', { skip }, async () => {
  // Pages share the repository's saved workspace but each changes its own tabs.
  // Page b closes a tab; page a then selects that tab. Saved separately, the
  // active tab (a's) would name a tab missing from the tabs (b's): a reload
  // showed no document.
  const saved = async () => (await (await fetch(`${base}/api/repo/workspace?repo=${encodeURIComponent(repo)}`)).json()).workspace;
  const settle = () => new Promise((r) => setTimeout(r, 1200)); // the workspace saves 0.5 s after a change
  const a = await openPage(['other.md', 'notes.md']);
  await settle();
  const b = await openPage(['notes.md']); // restores other.md and notes.md
  await b.click(`[role=tab][data-tab-id]:not([aria-selected=true]) .tab-close`);
  await b.waitFor(`document.querySelectorAll('[role=tab][data-tab-id]').length === 1`);
  await settle();
  await a.click('[role=tab][data-tab-id]:not([aria-selected=true])');
  await a.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('other.md')`);
  await settle();
  const ws = await saved();
  assert.ok(ws.tabs.some((t) => t.id === ws.activeTabId), `the saved active tab ${ws.activeTabId} is one of the saved tabs ${ws.tabs.map((t) => t.id)}`);
  const c = await newPage(workbench());
  await c.waitFor(`!!document.querySelector('[role=tab][data-tab-id][aria-selected=true]') && !!document.querySelector('[data-tab-pane]')`);
  for (const p of [a, b, c]) assert.deepEqual(p.errors, []);
});

/** Write a Text Note over a preview paragraph of the active Markdown tab; its editor opens. */
async function writeNote(page, paragraph) {
  await page.click('.md-tab [data-tool="text"]');
  await page.waitFor(`[...document.querySelectorAll('.md-tab .md-doc p')].some((x) => x.textContent.includes(${q(paragraph)}))`);
  const r = await page.eval(`(() => { const p = [...document.querySelectorAll('.md-tab .md-doc p')].find((x) => x.textContent.includes(${q(paragraph)})); p.scrollIntoView({ block: 'center' }); const range = document.createRange(); range.selectNodeContents(p); const b = range.getBoundingClientRect(); return { x1: b.left + 2, y: b.top + b.height / 2, x2: b.right - 2 }; })()`);
  await page.drag(r.x1, r.y, r.x2, r.y);
  await page.waitFor(`!!document.querySelector('.note-card.popup') && !!document.querySelector('.md-tab .md-marker')`, 5000);
}

test('Note mode in a Markdown tab: a right-click on a file opens its menu at once and Send to Claude works', { skip }, async () => {
  const page = await openPage(['notes.md']);
  const menuFor = async (file) => {
    await page.click(`.panel-body.tree .tree-row[data-path=${q(file)}]`, { button: 'right' });
    await page.waitFor(`!!document.querySelector('.context-menu [data-action="send-to-claude"]')`, 3000);
  };
  // Before Note mode.
  await menuFor('other.md');
  await page.key('Escape');
  await page.waitFor(`!document.querySelector('.context-menu')`);
  // Write a Note (its editor stays open).
  await writeNote(page, 'Third paragraph');
  // A Note tool shows the main agent's panel; back to the file tree, Note mode still on.
  await page.click('[data-activity=files]');
  await page.waitFor('!!document.querySelector(".panel-body.tree .tree-row[data-path]")');
  assert.ok(await page.eval(`!!document.querySelector('.note-card.popup')`), 'the Note stays open');
  await menuFor('third.md');
  await page.click('.context-menu [data-action="send-to-claude"]');
  await page.waitFor(`(() => { const ta = document.querySelector('.agent-panel[data-agent=claude] textarea.general-input'); return ta && ta.value.includes('third.md'); })()`);
  assert.equal(await page.eval(`document.querySelectorAll('.tree-row.picked').length`), 0, 'nothing picked');
  assert.deepEqual(page.errors, []);
});

test('a Note deleted from the agent panel leaves the document at once, on every open page', { skip }, async () => {
  const a = await openPage(['notes.md']);
  const b = await openPage(['notes.md']);
  await writeNote(a, 'Fourth paragraph');
  await a.type('Check this.');
  // The other page gets the Note at once: in its agent panel, and in the document once shown there.
  await b.click('[data-activity=codex]');
  await b.waitFor(`!!document.querySelector('.agent-panel .note-card.card .note-num')`, 8000);
  await b.click('.agent-panel .note-card.card .note-num');
  await b.waitFor(`!!document.querySelector('.md-tab .md-marker')`);
  // As reported: the Note open, the file tree's menu, then back to the agent panel.
  await a.click('[data-activity=files]');
  await a.waitFor('!!document.querySelector(".panel-body.tree .tree-row[data-path]")');
  await a.click('.panel-body.tree .tree-row[data-path="third.md"]', { button: 'right' });
  await a.waitFor(`!!document.querySelector('.context-menu')`, 3000);
  await a.key('Escape');
  await a.click('[data-activity=codex]');
  await a.click('.agent-panel .note-card.card [aria-label="Delete note"]');
  await a.waitFor(`[...document.querySelectorAll('.modal button')].some((b) => /Confirm deletion/.test(b.textContent))`);
  await a.eval(`[...document.querySelectorAll('.modal button')].find((b) => /Confirm deletion/.test(b.textContent)).click()`);
  for (const p of [a, b]) {
    await p.waitFor(`!document.querySelector('.md-tab .md-marker') && !document.querySelector('.note-card.popup') && !document.querySelector('.agent-panel .note-card.card')`, 5000);
  }
  for (const p of [a, b]) assert.deepEqual(p.errors, []);
});

test('picking files: Cmd/Ctrl+click and Shift+click pick, Ctrl+click on the Mac never does; Esc, a plain click or a right-click elsewhere clears', { skip }, async () => {
  const picked = (page) => page.eval(`[...document.querySelectorAll('.tree-row.picked')].map((r) => r.dataset.path).sort()`);
  const row = (f) => `.panel-body.tree .tree-row[data-path=${q(f)}]`;
  const CTRL = 2; const META = 4; const SHIFT = 8;
  // macOS.
  const mac = await openPage([], { platform: 'mac' });
  assert.equal(await mac.eval('navigator.platform'), 'MacIntel');
  await mac.click(row('other.md'), { modifiers: CTRL });
  await mac.click(row('third.md'), { modifiers: CTRL });
  assert.deepEqual(await picked(mac), [], 'Ctrl+click on the Mac picks nothing');
  await mac.click(row('other.md'), { modifiers: META });
  await mac.click(row('third.md'), { modifiers: META });
  await mac.waitFor(`document.querySelectorAll('.tree-row.picked').length === 2`);
  assert.deepEqual(await picked(mac), ['other.md', 'third.md']);
  await mac.key('Escape');
  await mac.waitFor(`document.querySelectorAll('.tree-row.picked').length === 0`);
  await mac.click(row('fifth.md'), { modifiers: META });
  await mac.click(row('fourth.md'), { modifiers: SHIFT });
  await mac.waitFor(`document.querySelectorAll('.tree-row.picked').length >= 2`);
  // A right-click on a row that is not picked clears the pick and acts on that row.
  await mac.click(row('notes.md'), { button: 'right' });
  await mac.waitFor(`!!document.querySelector('.context-menu')`);
  assert.equal(await mac.eval(`document.querySelector('.context-menu').getAttribute('aria-label')`), 'notes.md');
  assert.deepEqual(await picked(mac), []);
  await mac.key('Escape');
  // A plain click clears it too.
  await mac.click(row('other.md'), { modifiers: META });
  await mac.waitFor(`document.querySelectorAll('.tree-row.picked').length >= 1`);
  await mac.click(row('third.md'));
  await mac.waitFor(`document.querySelectorAll('.tree-row.picked').length === 0`);
  // Elsewhere Ctrl+click picks.
  const pc = await openPage([]);
  await pc.click(row('other.md'), { modifiers: CTRL });
  await pc.click(row('third.md'), { modifiers: CTRL });
  await pc.waitFor(`document.querySelectorAll('.tree-row.picked').length >= 2`);
  assert.ok((await picked(pc)).includes('third.md'));
  for (const p of [mac, pc]) assert.deepEqual(p.errors, []);
});

test("Claude's text after thinking appears once while it works, its streaming ends, and the live ids are the history's", { skip }, async () => {
  const page = await openPage(['notes.md']);
  fs.writeFileSync(scripts, JSON.stringify([{ pause: 1600, blocks: [
    { type: 'thinking', thinking: 'Let me think.' },
    { type: 'text', text: 'First paragraph after thinking.' },
    { type: 'tool_use', name: 'Read', input: { file_path: 'notes.md' } },
    { type: 'text', text: 'Second paragraph after the tool.' },
  ] }]));
  await sendToClaude(page, 'Think, then answer.');
  const items = (p) => p.eval(`[...document.querySelectorAll('.agent-panel[data-agent=claude] [data-item-id]')].filter((e) => /paragraph after/.test(e.textContent)).map((e) => ({ id: e.dataset.itemId, text: e.textContent.trim(), streaming: !!e.querySelector('.streaming') }))`);
  // While running: the first paragraph once, finished (no cursor), before the turn ends.
  await page.waitFor(`!!document.querySelector('.agent-panel .running-line') && [...document.querySelectorAll('.agent-panel[data-agent=claude] [data-item-id]')].some((e) => e.textContent.includes('First paragraph after thinking') && !e.querySelector('.streaming'))`, 10000);
  let live = await items(page);
  assert.equal(live.filter((x) => x.text.includes('First paragraph')).length, 1, JSON.stringify(live));
  assert.ok(await page.eval(`!!document.querySelector('.agent-panel .running-line')`), 'still working');
  await idle(page);
  live = await items(page);
  assert.deepEqual(live.map((x) => x.text), ['First paragraph after thinking.', 'Second paragraph after the tool.']);
  assert.ok(live.every((x) => !x.streaming));
  // The ids the live stream gave are the ones the history gives (a reload loads it).
  assert.match(live[0].id, /:1$/, 'the text after thinking is block 1 of the message');
  assert.match(live[1].id, /:3$/);
  await page.goto(workbench());
  await page.waitFor('!!document.querySelector("[data-activity=claude]")');
  if (!(await page.eval('!!document.querySelector(".agent-panel[data-agent=claude]")'))) await page.click('[data-activity=claude]');
  await page.waitFor(`[...document.querySelectorAll('.agent-panel[data-agent=claude] [data-item-id]')].filter((e) => /paragraph after/.test(e.textContent)).length >= 2`);
  const history = await items(page);
  assert.deepEqual(history.map((x) => x.id), live.map((x) => x.id));
  assert.deepEqual(page.errors, []);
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
    const p = await newPage(`${base}/`);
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
