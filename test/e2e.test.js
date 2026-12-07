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
//   - Trimmed PDF reading (fixtures in test/fixtures/trim/): on by default,
//     toggling keeps the position (desktop and phone), Notes, find and
//     SyncTeX keep page coordinates, the blue lines, dragging edges (oneside,
//     twoside, snapping, inwards past the text), kept after reload, on
//     another page and after a rebuild, Reset Margins, a wider page at fit
//     width (same scale, centred), the phone's tap, long press and swipe, Print.
//   - Settings → Reader defaults: the view new tabs open in.
//   - A deleted file in an open tab and its Restore (unsaved edits, the trash,
//     the text held, Git, or only Close); the trash, batch deletes and
//     Recently Deleted; the Send state, the usage-limit hold line, BTW in
//     Notes; a page noticing a server update.
// Run with `npm test`.
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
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

const TRIM = path.join(ROOT, 'test', 'fixtures', 'trim');
const LATEXMK = (() => { try { execFileSync('latexmk', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();
// A paper with a running head, and two words to find with SyncTeX.
const TRIM_PAPER = String.raw`\documentclass{article}
\usepackage{lipsum}
\makeatletter
\def\ps@trim{\def\@oddhead{\small Trimmed Paper Head\hfil\thepage}\let\@evenhead\@oddhead\def\@oddfoot{}\let\@evenfoot\@oddfoot}
\makeatother
\pagestyle{trim}
\begin{document}
\lipsum[1-6]

Zebracorn sentence for the forward search.

\lipsum[7-9]

Quokkafish sentence for the inverse search.

\lipsum[10-14]
\end{document}
`;

const NOTES = ['# Notes', '', 'First paragraph, unchanged.', '', 'Second paragraph.', '', 'Third paragraph, unchanged.', '', 'Fourth paragraph.', ''].join('\n');
const NOTES_EDITED = ['# Notes', '', 'First paragraph, unchanged.', '', 'Second paragraph, edited by the agent.', '', 'Third paragraph, unchanged.', '', 'Fourth paragraph, also edited.', ''].join('\n');

before(async () => {
  if (skip) return;
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(repo, 'notes.md'), NOTES);
  for (const f of ['other.md', 'third.md', 'fourth.md', 'fifth.md', 'view-a.md', 'view-b.md', 'view-c.md']) fs.writeFileSync(path.join(repo, f), `# ${f}\n\nText of ${f}.\n`);
  for (const f of ['book.pdf', 'article.pdf', 'fancyhdr.pdf', 'mixed.pdf']) fs.copyFileSync(path.join(TRIM, f), path.join(repo, f));
  fs.mkdirSync(path.join(repo, 'trimpaper'));
  fs.writeFileSync(path.join(repo, 'trimpaper', 'paper.tex'), TRIM_PAPER);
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

// ---------------------------------------------------------------------------
// Trimmed PDF reading.

/** Open a PDF from a direct link and wait until it is trimmed. */
async function openPdf(file, opts) {
  const page = await newPage(`${workbench()}&file=${encodeURIComponent(file)}`, opts);
  await page.waitFor('document.querySelectorAll(".pdf-page.trimmed").length > 2', 20000);
  return page;
}
const boxes = (page) => page.eval(`[...document.querySelectorAll('.pdf-page')].map((e) => e.dataset.box || null)`);
const parseBox = (b) => { const [x, y, w, h] = b.split(',').map(Number); return { x, y, w, h }; };
const savedMargins = () => { try { return JSON.parse(fs.readFileSync(path.join(repo, '.webaitex-local', 'pdf-margins.json'), 'utf8')); } catch { return {}; } };
/** A page element's client rectangle. */
const pageRect = (page, n) => page.eval(`(() => { const r = document.querySelector('.pdf-page[data-page="${n}"]').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; })()`);
/** Scroll so that the top of the viewport is at this fraction of page n. */
async function scrollToPage(page, n, frac = 0.4) {
  await page.eval(`(() => { const sc = document.querySelector('.pdf-scroll'); const el = sc.querySelector('.pdf-page[data-page="${n}"]'); sc.scrollTop = el.offsetTop + el.offsetHeight * ${frac}; })()`);
  await new Promise((r) => setTimeout(r, 500));
}
/** The text-layer line nearest below the top of the viewport: { page, i, d (px below the top), text }. */
const topLine = (page) => page.eval(`(() => {
  const sc = document.querySelector('.pdf-scroll'); const top = sc.getBoundingClientRect().top; let best = null;
  for (const s of sc.querySelectorAll('.textLayer span')) {
    const r = s.getBoundingClientRect(); if (s.textContent.trim().length < 8 || r.height < 4) continue;
    const d = r.top - top; if (d >= 0 && (!best || d < best.d)) best = { d, page: s.closest('.pdf-page').dataset.page, i: [...s.parentNode.children].indexOf(s), text: s.textContent };
  }
  return best; })()`);
const lineAt = (page, l) => page.waitFor(`(() => { const sc = document.querySelector('.pdf-scroll'); const s = sc.querySelector('.pdf-page[data-page="${l.page}"] .textLayer')?.children[${l.i}]; return s && s.textContent === ${q(l.text)} && { d: s.getBoundingClientRect().top - sc.getBoundingClientRect().top }; })()`);
/** The client rectangle of the first text-layer span (on page n, or any page) whose text matches. */
const spanRect = (page, re, n = null) => page.waitFor(`(() => { const s = [...document.querySelectorAll('${n ? `.pdf-page[data-page="${n}"] ` : ''}.textLayer span')].find((x) => ${re}.test(x.textContent)); if (!s) return null; const r = s.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, page: s.closest('.pdf-page').dataset.page, text: s.textContent }; })()`);
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
/** Mark the toolbar of the pane that shows the PDF (another pane may show another tab): [data-pdf-toolbar]. */
const pdfToolbar = (page) => page.waitFor(`(() => {
  for (const x of document.querySelectorAll('[data-pdf-toolbar]')) x.removeAttribute('data-pdf-toolbar');
  const t = [...document.querySelectorAll('.toolbar')].find((tb) => { let p = tb.parentElement; while (p && !p.querySelector('.pdf-scroll')) p = p.parentElement; return p && p.querySelectorAll('.toolbar').length === 1; });
  if (t) t.setAttribute('data-pdf-toolbar', ''); return !!t; })()`);
async function menuItem(page, action) {
  await pdfToolbar(page);
  // A checkbox item leaves the menu open.
  if (!(await page.eval(`!!document.querySelector('[data-action=${action}]')`))) await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('[data-action=${action}]')`);
  await page.click(`[data-action=${action}]`);
}

test('trimmed reading is on by default: running heads, page numbers and margins are hidden; Print opens the original PDF', { skip }, async () => {
  const page = await openPdf('book.pdf');
  const b = await boxes(page);
  assert.ok(b[1] && b[2], 'pages 2 and 3 are trimmed');
  // Page 2's running head is outside the part shown; its text is inside.
  const pr = await pageRect(page, 2);
  const head = await spanRect(page, '/CHAPTER 1\\./', 2);
  assert.ok(head.bottom <= pr.top + 1, `the head is hidden: ${JSON.stringify([head, pr])}`);
  const body = await spanRect(page, '/\\w{4,} \\w{4,} \\w{4,}/', 2);
  assert.ok(body.top >= pr.top && body.bottom <= pr.bottom, 'the text is shown');
  assert.ok(await page.eval('document.querySelectorAll(".pdf-break").length >= 2'), 'blue lines at the page breaks');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.pdf-break'), '::after').backgroundColor`), await page.eval(`(() => { const d = document.createElement('div'); d.style.color = 'var(--accent)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; })()`));
  // Print: the original file.
  await page.eval('window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }');
  await page.eval(`document.querySelector('.pdf-scroll').focus()`);
  await page.key('p', 'KeyP', 80, process.platform === 'darwin' ? 4 : 2);
  const opened = await page.waitFor('window.__opened.length && window.__opened[0]');
  assert.match(opened, /\/api\/raw\?.*path=book\.pdf/);
  assert.deepEqual(page.errors, []);
});

for (const phone of [false, true]) {
  test(`switching trimmed reading off and on keeps the reading position${phone ? ' (phone)' : ''}`, { skip }, async () => {
    const page = await openPdf('book.pdf', { phone });
    let off = false;
    try {
      await scrollToPage(page, 4);
      const before = await topLine(page);
      assert.ok(before && before.page === '4', `a line of page 4 at the top: ${JSON.stringify(before)}`);
      await menuItem(page, 'trim-margins');
      off = true;
      await page.waitFor('!document.querySelector(".pdf-page.trimmed")');
      await new Promise((r) => setTimeout(r, 400));
      const untrimmed = await lineAt(page, before);
      // The scale changes (fit width): the line stays within a line of the top.
      assert.ok(Math.abs(untrimmed.d - before.d) < 30, `the same line stays at the top: ${before.d} → ${untrimmed.d}`);
      await menuItem(page, 'trim-margins');
      off = false;
      await page.waitFor('document.querySelectorAll(".pdf-page.trimmed").length > 2');
      await new Promise((r) => setTimeout(r, 400));
      const trimmed = await lineAt(page, before);
      assert.ok(Math.abs(trimmed.d - before.d) < 30, `and back: ${before.d} → ${trimmed.d}`);
      assert.deepEqual(page.errors, []);
    } finally {
      if (off) await menuItem(page, 'trim-margins');
      await page.key('Escape', 'Escape', 27);
    }
  });
}

test('a click on a blue line shows that page break for now; another hides it again', { skip }, async () => {
  const page = await openPdf('book.pdf');
  const [, b2, b3] = (await boxes(page)).map((b) => b && parseBox(b));
  await page.click('.pdf-break[data-break="2"]');
  await page.waitFor(`(() => { const b = document.querySelector('.pdf-page[data-page="3"]').dataset.box; return b && b.split(',')[1] === '0'; })()`);
  const shown2 = parseBox((await boxes(page))[1]);
  assert.ok(shown2.y + shown2.h > b2.y + b2.h + 50, 'page 2 shows its foot');
  assert.equal(await page.eval('!!document.querySelector(\'.pdf-break[data-break="2"]\')'), false, 'nothing is hidden there now');
  // The edge zone at that break hides it again.
  const r = await pageRect(page, 2);
  await page.clickAt(r.left + r.width / 2, r.bottom + 6);
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box === ${q(`${b3.x},${b3.y},${b3.w},${b3.h}`)}`);
  assert.deepEqual(page.errors, []);
});

test('find: a match in the text is highlighted on it; a match in a running head shows its page whole', { skip }, async () => {
  const page = await openPdf('fancyhdr.pdf');
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-action=find]');
  await page.waitFor('!!document.querySelector(".findbar .find-input")');
  const body = await spanRect(page, '/^\\w+ \\w+ \\w+ \\w+/', 2);
  const words = body.text.split(' ').slice(0, 4).join(' ');
  await page.eval(`document.querySelector('.findbar .find-input').focus()`);
  await page.type(words);
  await page.waitFor(`!!document.querySelector('.pdf-page .pdf-hl')`);
  const hits = await page.eval(`[...document.querySelectorAll('.pdf-hl')].map((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, page: e.closest('.pdf-page').dataset.page }; })`);
  const now = await spanRect(page, `/^${words}/`, 2);
  assert.ok(hits.some((h) => overlaps(h, now)), `a highlight on the words: ${JSON.stringify({ hits, now })}`);
  // The running head: its page is shown whole.
  await page.eval(`(() => { const i = document.querySelector('.findbar .find-input'); i.select(); })()`);
  await page.type('Study of Trimmed');
  await page.waitFor(`/(^|\\D)1 \\/ 3$/.test(document.querySelector('.findbar').textContent)`);
  await new Promise((r) => setTimeout(r, 600)); // the search runs 200 ms after the last key
  await page.key('Enter', 'Enter', 13);
  await page.waitFor(`/(^|\\D)2 \\/ 3$/.test(document.querySelector('.findbar').textContent)`);
  // Each match visited (the first, then the next) shows its page whole, with the head.
  await page.waitFor(`[...document.querySelectorAll('.pdf-page')].filter((e) => !e.dataset.box).length === 2`);
  const whole = await page.eval(`[...document.querySelectorAll('.pdf-page')].filter((e) => !e.dataset.box).map((e) => e.dataset.page)`);
  for (const n of whole) {
    const head = await spanRect(page, '/Study of Trimmed/', n);
    const pr = await pageRect(page, n);
    assert.ok(head.top >= pr.top && head.bottom <= pr.bottom, `the head of page ${n} is shown`);
  }
  assert.equal((await boxes(page)).filter(Boolean).length, (await boxes(page)).length - 2, 'the other pages stay trimmed');
  assert.deepEqual(page.errors, []);
});

test('Notes on a trimmed page: a box and a text Note quote what they cover, and their marks sit on it', { skip }, async () => {
  const page = await openPdf('book.pdf');
  await scrollToPage(page, 2, 0);
  const target = await spanRect(page, '/^\\w+ \\w+ \\w+ \\w+ \\w+/', 2);
  // Rectangle Note.
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=rect]');
  await page.drag(target.left - 2, target.top - 2, target.left + 120, target.bottom + 2);
  await page.waitFor('!!document.querySelector(".pdf-note-anchor.rect")');
  const anchor = await page.eval(`(() => { const r = document.querySelector('.pdf-note-anchor.rect').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
  assert.ok(Math.abs(anchor.top - (target.top - 2)) < 3 && Math.abs(anchor.left - (target.left - 2)) < 3, `the box is where it was drawn: ${JSON.stringify([anchor, target])}`);
  const marker = await page.waitFor(`(() => { const m = document.querySelector('.pdf-marker'); return m && m.getBoundingClientRect().top; })()`);
  assert.ok(Math.abs(marker - (target.top - 2)) < 4, `the marker is level with it: ${marker}`);
  const firstWord = target.text.split(' ')[0];
  const quote = async () => JSON.stringify((await (await fetch(`${base}/api/repo/workspace?repo=${encodeURIComponent(repo)}`)).json()).workspace.draftStore || {});
  const deadline = Date.now() + 5000;
  while (!(await quote()).includes(firstWord) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  assert.ok((await quote()).includes(firstWord), 'the quote has the words in the box');
  await page.key('Escape', 'Escape', 27);
  // Text Note: select words with the text tool.
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  await scrollToPage(page, 3, 0);
  const line = await spanRect(page, '/^\\w+ \\w+ \\w+ \\w+ \\w+/', 3);
  await page.drag(line.left + 1, (line.top + line.bottom) / 2, line.left + 80, (line.top + line.bottom) / 2);
  await page.waitFor(`[...document.querySelectorAll('.pdf-note-anchor:not(.rect):not(.caret)')].some((e) => e.closest('.pdf-page').dataset.page === '3')`);
  const hl = await page.eval(`(() => { const r = [...document.querySelectorAll('.pdf-note-anchor:not(.rect):not(.caret)')].find((e) => e.closest('.pdf-page').dataset.page === '3').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
  assert.ok(overlaps(hl, line) && Math.abs(hl.top - line.top) < 4, `the highlight is on the selected words: ${JSON.stringify([hl, line])}`);
  await page.click('[data-pdf-toolbar] [data-tool=normal]');
  assert.deepEqual(page.errors, []);
});

test('SyncTeX both ways on a trimmed paper', { skip: skip || (!LATEXMK && 'latexmk is not installed') }, async () => {
  await fetch(`${base}/api/paper/open`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, file: 'trimpaper/paper.tex' }) });
  await fetch(`${base}/api/paper/build`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, root: 'trimpaper/paper.tex' }) });
  const deadline = Date.now() + 60000;
  for (;;) {
    const st = await (await fetch(`${base}/api/paper/status?repo=${encodeURIComponent(repo)}&root=trimpaper/paper.tex`)).json();
    if (st.status.pdf && st.status.state !== 'building') break;
    if (Date.now() > deadline) assert.fail(`no PDF: ${JSON.stringify(st.status)}`);
    await new Promise((r) => setTimeout(r, 300));
  }
  const page = await openPdf('trimpaper/paper.tex');
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-view=split]');
  await page.waitFor(`[...document.querySelectorAll('.cm-line')].some((l) => l.textContent.includes('Zebracorn'))`);
  // The running head is hidden.
  const pr = await pageRect(page, 2);
  const head = await spanRect(page, '/Trimmed Paper Head/', 2);
  assert.ok(head.bottom <= pr.top + 1, 'the paper\'s head is hidden');
  // Forward: from the source line to the PDF.
  const lineEl = await page.eval(`(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('Zebracorn')); l.scrollIntoView({ block: 'center' }); const r = l.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
  await page.clickAt(lineEl.x, lineEl.y);
  await page.key('j', 'KeyJ', 74, process.platform === 'darwin' ? 6 : 3);
  await page.waitFor('!!document.querySelector(".pdf-hl-sync")');
  const word = await spanRect(page, '/Zebracorn/');
  const sync = await page.eval(`[...document.querySelectorAll('.pdf-hl-sync')].map((e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })`);
  assert.ok(sync.some((r) => overlaps(r, word)), `the PDF highlight is on the line: ${JSON.stringify({ sync, word })}`);
  // Inverse: Cmd/Ctrl+click on the PDF goes to the source line.
  const inv = await page.eval(`(() => { const s = [...document.querySelectorAll('.textLayer span')].find((x) => x.textContent.includes('Quokkafish')); s.scrollIntoView({ block: 'center' }); const r = s.getBoundingClientRect(); return { x: r.left + 10, y: r.top + r.height / 2 }; })()`);
  await new Promise((r) => setTimeout(r, 300));
  await page.clickAt(inv.x, inv.y, { modifiers: process.platform === 'darwin' ? 4 : 2 });
  // SyncTeX names a line next to the paragraph's (here the blank line before
  // it, at any height on its line); a wrong page coordinate would be lines away.
  const at = TRIM_PAPER.split('\n').findIndex((l) => l.includes('Quokkafish')) + 1;
  await page.waitFor(`[${at - 1}, ${at}, ${at + 1}].includes(Number((document.querySelector('.cm-activeLineGutter') || {}).textContent))`);
  assert.deepEqual(page.errors, []);
});

/** Forget the margins adjusted by a test (also when it failed). */
const resetMargins = (...files) => Promise.all(files.map((f) => fetch(`${base}/api/pdf/margins`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, path: f, margins: null }) })));

test('dragging edges: oneside moves every page, twoside mirrors odd and even; kept after a reload, on another page and after a rebuild; Reset Margins', { skip }, async (t) => {
  t.after(() => resetMargins('book.pdf', 'article.pdf'));
  const page = await openPdf('book.pdf');
  const auto = (await boxes(page)).map((b) => b && parseBox(b));
  await scrollToPage(page, 3, 0.2);
  // Twoside: page 3's right edge (outer) 60 px outwards (inwards, a page never
  // gets narrower than its own text: trim.test.js).
  const r = await pageRect(page, 3);
  const scale = r.width / auto[2].w;
  await page.drag(r.right - 2, r.top + r.height / 2, r.right + 58, r.top + r.height / 2, 12);
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box !== ${q(`${auto[2].x},${auto[2].y},${auto[2].w},${auto[2].h}`)}`);
  const after = (await boxes(page)).map((b) => b && parseBox(b));
  assert.ok(Math.abs(after[2].w - (auto[2].w + 60 / scale)) < 3, `page 3 is wider by 60 px: ${auto[2].w} → ${after[2].w}`);
  assert.equal(after[2].x, auto[2].x, 'its inner edge stays');
  assert.equal(after[1].w, after[2].w, 'even pages keep the same size');
  assert.ok(Math.abs(after[1].x - (auto[1].x - 60 / scale)) < 3, 'an even page\'s outer (left) edge mirrors it');
  await new Promise((res) => setTimeout(res, 300));
  assert.ok(savedMargins()['book.pdf'], 'saved for the PDF');
  // Another page, and a reload.
  const other = await openPdf('book.pdf');
  await other.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box === ${q(Object.values(after[2]).slice(0, 4).join(','))}`);
  await page.goto(`${workbench()}&file=book.pdf`);
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]')?.dataset.box === ${q(Object.values(after[2]).slice(0, 4).join(','))}`, 20000);
  // A rebuild (a new version of the file): the same margins.
  const loads = () => page.eval(`performance.getEntriesByType('resource').filter((e) => /\\/api\\/raw\\?.*book\\.pdf/.test(e.name)).map((e) => e.name)`);
  const before = await loads();
  const t0 = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(repo, 'book.pdf'), t0, t0);
  await page.waitFor(`performance.getEntriesByType('resource').filter((e) => /\\/api\\/raw\\?.*book\\.pdf/.test(e.name)).some((e) => !${q(before)}.includes(e.name))`, 20000);
  await new Promise((res) => setTimeout(res, 1500));
  assert.equal((await boxes(page))[2], Object.values(after[2]).slice(0, 4).join(','));
  // A drag that ends within the snap distance of the automatic edge is no adjustment.
  // Reset Margins (only while adjusted).
  await menuItem(page, 'reset-margins');
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box === ${q(`${auto[2].x},${auto[2].y},${auto[2].w},${auto[2].h}`)}`);
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(savedMargins()['book.pdf'], undefined);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor('!!document.querySelector("[data-action=trim-margins]")');
  assert.equal(await page.eval('!!document.querySelector("[data-action=reset-margins]")'), false, 'no Reset Margins without an adjustment');
  await page.key('Escape', 'Escape', 27);
  await other.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box === ${q(`${auto[2].x},${auto[2].y},${auto[2].w},${auto[2].h}`)}`);

  // Oneside: page 2's left edge moves every page's.
  const art = await openPdf('article.pdf');
  const a0 = (await boxes(art)).map((b) => b && parseBox(b));
  await art.eval(`document.querySelector('.pdf-page[data-page="2"]').scrollIntoView({ block: 'center' })`);
  const ar2 = await pageRect(art, 2);
  await art.drag(ar2.left + 2, ar2.top + ar2.height / 2, ar2.left - 38, ar2.top + ar2.height / 2, 10);
  await art.waitFor(`document.querySelector('.pdf-page[data-page="1"]').dataset.box !== ${q(`${a0[0].x},${a0[0].y},${a0[0].w},${a0[0].h}`)}`);
  const a1 = (await boxes(art)).map((b) => b && parseBox(b));
  assert.ok(a1[0].x < a0[0].x - 10, 'page 1 moved too');
  assert.equal(a1[0].x, a1[1].x);
  assert.equal(a1[1].x, a1[2].x);
  // Snapping: back to within a few pixels of the automatic edge is the automatic edge.
  const ar3 = await pageRect(art, 2);
  const s2 = ar3.width / a1[1].w;
  await art.drag(ar3.left + 2, ar3.top + ar3.height / 2, ar3.left + 2 - (a1[1].x - a0[1].x) * s2 + 3, ar3.top + ar3.height / 2, 10);
  await art.waitFor(`document.querySelector('.pdf-page[data-page="1"]').dataset.box === ${q(`${a0[0].x},${a0[0].y},${a0[0].w},${a0[0].h}`)}`);
  await new Promise((res) => setTimeout(res, 300));
  assert.equal(savedMargins()['article.pdf'], undefined, 'snapped back: no adjustment');
  // Inwards past the text: the edge is where it was put, on every page (line
  // numbers, a watermark); the text beyond it is cut.
  const ar4 = await pageRect(art, 2);
  const s4 = ar4.width / a0[1].w;
  await art.drag(ar4.left + 2, ar4.top + ar4.height / 2, ar4.left + 62, ar4.top + ar4.height / 2, 10);
  await art.waitFor(`document.querySelector('.pdf-page[data-page="1"]').dataset.box !== ${q(`${a0[0].x},${a0[0].y},${a0[0].w},${a0[0].h}`)}`);
  await new Promise((res) => setTimeout(res, 300));
  const a2 = (await boxes(art)).map((b) => b && parseBox(b));
  for (const i of [0, 1, 2]) assert.ok(Math.abs(a2[i].x - (a0[i].x + 60 / s4)) < 3, `page ${i + 1} cut by 60 px: ${a0[i].x} → ${a2[i].x}`);
  assert.deepEqual(savedMargins()['article.pdf'].fixed, ['l']);
  const cutText = await art.eval(`(() => { const pg = document.querySelector('.pdf-page[data-page="2"]'); const r = pg.getBoundingClientRect(); return [...pg.querySelectorAll('.textLayer span')].filter((s) => s.textContent.trim() && s.getBoundingClientRect().left < r.left - 5).length; })()`);
  assert.ok(cutText > 5, `lines start left of the page's edge (cut): ${cutText}`);
  assert.deepEqual([...page.errors, ...other.errors, ...art.errors], []);
});

test('fit width with trimmed pages: a page that shows more (a wide figure, a page left whole) has the same scale, is wider and stays centred like the others', { skip }, async () => {
  const page = await openPdf('mixed.pdf');
  const geo = () => page.eval(`(() => { const sc = document.querySelector('.pdf-scroll'); const r = sc.getBoundingClientRect(); const mid = r.left + sc.clientWidth / 2; return { mid, width: sc.clientWidth, scrollable: sc.scrollWidth > sc.clientWidth, pages: [...document.querySelectorAll('.pdf-page')].map((e) => { const b = e.getBoundingClientRect(); const box = e.dataset.box ? e.dataset.box.split(',').map(Number) : null; return { w: b.width, mid: (b.left + b.right) / 2, scale: box ? b.width / box[2] : null }; }) }; })()`);
  const g = await geo();
  // Page 2 shows a wide figure and a margin note; page 3 (rotated) stays whole.
  const [p2, p3, p4] = [g.pages[1], g.pages[2], g.pages[3]];
  assert.ok(Math.abs(p4.w - (g.width - 88)) < 3, `a usual page fits the width: ${p4.w} of ${g.width}`);
  assert.ok(Math.abs(p2.scale - p4.scale) < 0.01, `the same scale: ${p2.scale} ${p4.scale}`);
  assert.ok(p2.w > p4.w + 20, 'the wide page is wider');
  assert.ok(p3.w > p2.w, 'the page left whole is wider still');
  assert.ok(g.scrollable, 'it scrolls sideways');
  for (const [n, p] of [[2, p2], [3, p3], [4, p4]]) assert.ok(Math.abs(p.mid - g.mid) < 2, `page ${n} is centred: ${p.mid} ${g.mid}`);
  assert.deepEqual(page.errors, []);
});

test('phone: a tap on a blue line shows the page break; a long press then a drag adjusts the margins; a swipe scrolls', { skip }, async (t) => {
  t.after(() => resetMargins('book.pdf'));
  const page = await openPdf('book.pdf', { phone: true });
  const auto = (await boxes(page)).map((b) => b && parseBox(b));
  await scrollToPage(page, 2, 0.5);
  // Tap.
  const r2 = await pageRect(page, 2);
  await page.tap(r2.left + r2.width / 2, r2.bottom + 6);
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box.split(',')[1] === '0'`);
  await page.tap(r2.left + r2.width / 2, (await pageRect(page, 2)).bottom + 6);
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box === ${q(Object.values(auto[2]).slice(0, 4).join(','))}`);
  // A swipe on the edge scrolls and changes nothing.
  const r = await pageRect(page, 2);
  const top0 = await page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
  await page.touchDrag(r.right - 3, r.bottom - 60, r.right - 3, r.bottom - 260);
  await page.waitFor(`document.querySelector('.pdf-scroll').scrollTop > ${top0 + 50}`);
  assert.equal((await boxes(page))[1], Object.values(auto[1]).slice(0, 4).join(','));
  // A long press, then a drag: the margins change.
  const rr = await pageRect(page, 2);
  const line1 = await topLine(page);
  const y = Math.max(rr.top, 0) + 120;
  await page.touchDrag(rr.right - 3, y, rr.right + 27, y, { hold: 700 });
  await page.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box !== ${q(Object.values(auto[1]).slice(0, 4).join(','))}`);
  await new Promise((res) => setTimeout(res, 400));
  const line2 = await lineAt(page, line1);
  assert.ok(Math.abs(line2.d - line1.d) < 60, `it did not scroll: ${line1.d} → ${line2.d}`);
  await new Promise((res) => setTimeout(res, 300));
  assert.ok(savedMargins()['book.pdf']);
  await menuItem(page, 'reset-margins');
  await page.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box === ${q(Object.values(auto[1]).slice(0, 4).join(','))}`);
  assert.deepEqual(page.errors, []);
});

test('Settings → Reader defaults: plain opens use the chosen view; a line from a search still opens the source', { skip }, async () => {
  const put = (readerDefaults) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ readerDefaults }) });
  const view = (page) => page.eval(`(document.querySelector('.toolbar [role=tab][aria-selected=true][data-view]') || {}).dataset?.view || null`);
  try {
    assert.ok((await put({ docView: 'source', paperView: 'tex' })).ok);
    const page = await openPage(['view-a.md']);
    assert.equal(await page.waitFor(`(document.querySelector('.toolbar [role=tab][aria-selected=true][data-view]') || {}).dataset?.view`), 'source');
    // The setting changes while the page is open.
    assert.ok((await put({ docView: 'split' })).ok);
    await page.waitFor(`document.querySelector('[data-setting=docView]') || true`);
    await new Promise((r) => setTimeout(r, 300));
    await page.click(`.panel-body.tree .tree-row[data-path=${q('view-b.md')}]`);
    await page.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('view-b.md')`);
    assert.equal(await view(page), 'split');
    assert.ok((await put({ docView: 'preview', paperView: 'pdf' })).ok);
    await new Promise((r) => setTimeout(r, 300));
    // A line (a search result): its source, whatever the setting says.
    await page.click('[data-activity=search]');
    await page.waitFor('!!document.querySelector(".search-box input")');
    await page.eval(`document.querySelector('.search-box input').focus()`);
    await page.type('Text of view-c');
    await page.waitFor(`!!document.querySelector('.search-hit')`);
    await page.click('.search-hit');
    await page.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('view-c.md')`);
    assert.equal(await view(page), 'split', 'a line opens the source beside the preview');
    assert.deepEqual(page.errors, []);
  } finally {
    await put({ docView: 'preview', paperView: 'pdf' });
  }
});

// ---------------------------------------------------------------------------
// A deleted file in an open tab, the trash, and the Send button's state.

const exists = (rel) => fs.existsSync(path.join(repo, rel));
const tabDeleted = (page, name) => page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.textContent.includes(${q(name)}) && !!e.querySelector('.tab-title.deleted'))`);
const barShown = (page) => page.eval(`!!document.querySelector('[data-deleted-bar]')`);
const clickEl = (page, expr) => page.eval(`(() => { const el = ${expr}; if (!el) throw new Error('not found: ' + ${q(expr)}); el.click(); return true; })()`);

test('a file deleted on disk: its tabs (preview and source) show it at once; typing does not recreate it, Restore (the unsaved edits) does; back on disk, the bar goes', { skip }, async () => {
  fs.writeFileSync(path.join(repo, 'gone-a.md'), '# Gone A\n\nAlpha text.\n');
  fs.writeFileSync(path.join(repo, 'gone-b.md'), '# Gone B\n\nBeta text.\n');
  const page = await openPage(['gone-a.md', 'gone-b.md']);
  // gone-b in source, gone-a stays in preview.
  await page.click('[data-view=source]');
  await page.waitFor(`!!document.querySelector('.cm-content')`);
  fs.rmSync(path.join(repo, 'gone-a.md'));
  fs.rmSync(path.join(repo, 'gone-b.md'));
  // Both tabs at once, without switching: struck-through titles, and the bar above the active one.
  await page.waitFor(`[...document.querySelectorAll('[role=tab][data-tab-id] .tab-title.deleted')].length === 2 && !!document.querySelector('[data-deleted-bar]')`, 8000);
  assert.ok(await page.eval(`document.querySelector('.cm-content').textContent.includes('Beta text.')`), 'the content stays readable');
  // The tab holds the text: Restore writes it back (case 3); not used here.
  await page.waitFor(`(document.querySelector('[data-deleted-bar]') || {}).dataset?.restore === 'text'`, 5000);
  // Typing autosaves no more: the file stays deleted, and Restore now writes the unsaved edits (case 1).
  await page.eval(`document.querySelector('.cm-content').focus()`);
  await page.type('Typed after the delete. ');
  await page.waitFor(`document.querySelector('[data-deleted-bar]').dataset.restore === 'save'`, 5000);
  assert.equal(await page.eval(`document.querySelector('[data-deleted-bar] [data-action=restore-deleted]').textContent`), 'Restore');
  await new Promise((r) => setTimeout(r, 2500));
  assert.ok(!exists('gone-b.md'), 'not recreated by the autosave');
  await page.click('[data-deleted-bar] [data-action=restore-deleted]');
  await page.waitFor(`!document.querySelector('[data-deleted-bar]')`, 5000);
  assert.ok(exists('gone-b.md'));
  assert.match(fs.readFileSync(path.join(repo, 'gone-b.md'), 'utf8'), /Typed after the delete\./);
  assert.ok(!(await tabDeleted(page, 'gone-b.md')));
  // gone-a (preview): the bar is there when its tab is shown; written back on disk, the bar goes and the preview reloads.
  await clickEl(page, `[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes('gone-a.md'))`);
  await page.waitFor(`!!document.querySelector('[data-deleted-bar]') && [...document.querySelectorAll('.md-doc p')].some((p) => p.textContent.includes('Alpha text.'))`);
  fs.writeFileSync(path.join(repo, 'gone-a.md'), '# Gone A\n\nAlpha is back.\n');
  await page.waitFor(`!document.querySelector('[data-deleted-bar]') && [...document.querySelectorAll('.md-doc p')].some((p) => p.textContent.includes('Alpha is back.'))`, 8000);
  assert.ok(!(await tabDeleted(page, 'gone-a.md')));
  assert.deepEqual(page.errors, []);
  fs.rmSync(path.join(repo, 'gone-a.md'), { force: true });
  fs.rmSync(path.join(repo, 'gone-b.md'), { force: true });
});

test('a delete followed at once by a recreate (an atomic save) shows no bar', { skip }, async () => {
  fs.writeFileSync(path.join(repo, 'atomic.md'), '# Atomic\n\nFirst version.\n');
  const page = await openPage(['atomic.md']);
  for (let i = 0; i < 3; i++) {
    fs.rmSync(path.join(repo, 'atomic.md'));
    fs.writeFileSync(path.join(repo, 'atomic.md'), `# Atomic\n\nVersion ${i + 2}.\n`);
    await new Promise((r) => setTimeout(r, 300));
  }
  await page.waitFor(`[...document.querySelectorAll('.md-doc p')].some((p) => p.textContent.includes('Version 4.'))`, 8000);
  await new Promise((r) => setTimeout(r, 2000));
  assert.ok(!(await barShown(page)), 'no bar');
  assert.ok(!(await tabDeleted(page, 'atomic.md')));
  assert.deepEqual(page.errors, []);
  fs.rmSync(path.join(repo, 'atomic.md'), { force: true });
});

test('delete in the file tree: no confirmation, Undo brings it back (its tab recovers); Recently Deleted restores and deletes permanently', { skip }, async () => {
  fs.writeFileSync(path.join(repo, 'trash-me.md'), '# Trash me\n\nTo be deleted.\n');
  const page = await openPage(['trash-me.md']);
  const row = `.panel-body.tree .tree-row[data-path="trash-me.md"]`;
  const deleteRow = async () => {
    await page.waitFor(`!!document.querySelector(${q(row)})`);
    await page.click(row, { button: 'right' });
    await page.waitFor(`!!document.querySelector('.context-menu [data-action=delete]')`, 3000);
    await page.click('.context-menu [data-action=delete]');
    await page.waitFor(`!document.querySelector(${q(row)})`, 5000);
    assert.ok(!(await page.eval(`!!document.querySelector('.modal')`)), 'no confirmation');
    assert.ok(!exists('trash-me.md'));
  };
  await deleteRow();
  // Its open tab says so; the toast offers Undo.
  await page.waitFor(`!!document.querySelector('[data-deleted-bar]')`, 5000);
  await page.waitFor(`!!document.querySelector('.toast [data-action=undo-delete]')`);
  await clickEl(page, `[...document.querySelectorAll('.toast [data-action=undo-delete]')].at(-1)`);
  await page.waitFor(`!!document.querySelector(${q(row)}) && !document.querySelector('[data-deleted-bar]')`, 8000);
  assert.equal(fs.readFileSync(path.join(repo, 'trash-me.md'), 'utf8'), '# Trash me\n\nTo be deleted.\n');
  // Recently Deleted: Restore.
  await deleteRow();
  await page.click('[data-action=recently-deleted]');
  await page.waitFor(`!!document.querySelector('.trash-dialog [data-trash-item="trash-me.md"]')`);
  await page.click('.trash-dialog [data-trash-item="trash-me.md"] [data-action=restore]');
  await page.waitFor(`!document.querySelector('.trash-dialog [data-trash-item="trash-me.md"]') && !!document.querySelector(${q(row)})`, 8000);
  assert.ok(exists('trash-me.md'));
  // Delete Permanently (asks first): gone from the list and from the trash folder.
  await clickEl(page, `[...document.querySelectorAll('.trash-dialog .modal-actions .btn.primary')].at(-1)`); // Close
  await page.waitFor(`!document.querySelector('.trash-dialog')`);
  await deleteRow();
  await page.click('[data-action=recently-deleted]');
  await page.waitFor(`!!document.querySelector('.trash-dialog [data-trash-item="trash-me.md"]')`);
  await page.click('.trash-dialog [data-trash-item="trash-me.md"] [data-action=delete-permanently]');
  await page.waitFor(`document.querySelectorAll('.modal').length === 2`);
  await clickEl(page, `[...document.querySelectorAll('.modal-back')].at(-1).querySelector('.modal-actions .btn.primary')`);
  await page.waitFor(`!document.querySelector('.trash-dialog [data-trash-item="trash-me.md"]')`, 5000);
  const trashDir = path.join(repo, '.webaitex-local', 'trash');
  const left = fs.readdirSync(trashDir).filter((id) => /^\d{8}T/.test(id)).filter((id) => JSON.parse(fs.readFileSync(path.join(trashDir, id, 'meta.json'), 'utf8')).path === 'trash-me.md');
  assert.deepEqual(left, []);
  assert.ok(!exists('trash-me.md'));
  assert.deepEqual(page.errors, []);
});

/** The state of the agent panel's Send and of the open Note's Claude Send. */
const sendStates = (page) => page.eval(`({
  panel: (document.querySelector('.agent-panel[data-agent=claude] [data-action=send]') || {}).dataset?.sendState || null,
  note: (document.querySelector('.note-card.popup .note-send [data-agent=claude]') || {}).dataset?.sendState || null,
})`);

test('the Note\'s Send says Queue like the panel while a reply runs, and its message is queued; Send again after the reply', { skip }, async () => {
  const page = await openPage(['notes.md']);
  fs.writeFileSync(scripts, JSON.stringify([{ pause: 12000, blocks: [{ type: 'text', text: 'A slow reply.' }] }]));
  await sendToClaude(page, 'Take your time.');
  await page.waitFor(`!!document.querySelector('.agent-panel .running-line')`);
  await page.click('[data-activity=files]');
  await writeNote(page, 'Second paragraph');
  await page.eval(`document.querySelector('.note-card.popup textarea').focus()`);
  await page.type('Queued from a Note.');
  // Claude's button (the full one, or the small one when Codex leads): Queue, as its panel says.
  await page.waitFor(`(() => { const b = document.querySelector('.note-card.popup .note-send [data-agent=claude]'); return b && b.dataset.sendState === 'queue' && (b.classList.contains('send-icon') ? /^Queue for Claude Code/.test(b.title) && b.classList.contains('queues') : /^Queue/.test(b.textContent)); })()`);
  await page.click('.note-card.popup .note-send [data-agent=claude]');
  // It lands in the queue (shown in the panel), and the panel says Queue too.
  if (!(await page.eval('!!document.querySelector(".agent-panel[data-agent=claude]")'))) await page.click('[data-activity=claude]');
  await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude]')`);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel[data-agent=claude] [data-queue-id]')].some((e) => e.textContent.includes('Queued from a Note.'))`, 4000);
  assert.equal((await sendStates(page)).panel, 'queue');
  // The reply ends, the queued message goes out and is answered: Send again, in the panel and in a new Note.
  await page.waitFor(`![...document.querySelectorAll('.agent-panel[data-agent=claude] [data-queue-id]')].length && !document.querySelector('.agent-panel .running-line')`, 20000);
  await idle(page);
  assert.equal((await sendStates(page)).panel, 'send');
  await page.click('[data-activity=files]');
  await writeNote(page, 'Fourth paragraph');
  assert.equal((await sendStates(page)).note, 'send');
  assert.deepEqual(page.errors, []);
});

test('a failed item left in the queue, nothing running: the panel and a Note say Queue', { skip }, async () => {
  const page = await openPage(['notes.md']);
  fs.writeFileSync(scripts, JSON.stringify([{ pause: 6000, blocks: [{ type: 'text', text: 'Still working.' }] }]));
  await sendToClaude(page, 'Another slow one.');
  await page.waitFor(`!!document.querySelector('.agent-panel .running-line')`);
  // Queue a message whose draft does not exist: when the reply ends, sending it fails and it stays in the queue.
  await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude]').dataset.sessionId`);
  const sessionId = await page.eval(`document.querySelector('.agent-panel[data-agent=claude]').dataset.sessionId`);
  const post = (url, body) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) }).then(async (r) => { const text = await r.text(); assert.ok(r.ok, `${url}: ${r.status} ${text}`); return JSON.parse(text); });
  const queues = async () => (await (await fetch(`${base}/api/agents/queues?repo=${encodeURIComponent(repo)}`)).json()).queues;
  await post('/api/agents/queue', { action: 'add', agent: 'claude', repo, sessionId, draftId: '00000000-0000-4000-8000-000000000000', item: { text: 'A lost draft.' } });
  await idle(page);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel[data-agent=claude] [data-queue-id]')].some((e) => e.textContent.includes('A lost draft.'))`, 8000);
  assert.ok(!(await page.eval(`!!document.querySelector('.agent-panel .running-line')`)), 'nothing running');
  assert.equal((await sendStates(page)).panel, 'queue');
  await page.click('[data-activity=files]');
  await writeNote(page, 'Third paragraph');
  assert.equal((await sendStates(page)).note, 'queue');
  // Clean up: the failed item leaves the queue; Send again.
  for (const c of await queues()) for (const it of c.items) if (it.text === 'A lost draft.') await post('/api/agents/queue', { action: 'remove', agent: 'claude', repo, key: c.key, id: it.id });
  await page.waitFor(`(document.querySelector('.note-card.popup .note-send [data-agent=claude]') || {}).dataset?.sendState === 'send'`, 5000);
  assert.deepEqual(page.errors, []);
});

// ---------------------------------------------------------------------------
// update11: the hold line, a server update, Restore in the deleted bar, batch
// deletes and Recently Deleted, BTW in Notes.

const panelSel = '.agent-panel[data-agent=claude]';
const openClaude = async (page) => {
  if (!(await page.eval(`!!document.querySelector(${q(panelSel)})`))) await page.click('[data-activity=claude]');
  await page.waitFor(`!!document.querySelector(${q(`${panelSel} textarea.general-input`)})`);
};
const holdLine = (page) => page.eval(`(() => { const h = document.querySelector(${q(`${panelSel} [data-hold]`)}); return h ? { kind: h.dataset.hold, text: h.textContent, force: !!h.querySelector('[data-action=force-send]'), notices: !!h.querySelector('[data-action=hold-notices]') } : null; })()`);
const sendButton = (page) => page.eval(`(() => { const b = document.querySelector(${q(`${panelSel} [data-action=send]`)}); return { state: b.dataset.sendState, text: b.textContent }; })()`);

test('the hold line: "1 message sends at" with Force send; after × only "Usage limit reached" and Send at; a new message counts again; gone after the reset', { skip }, async () => {
  const page = await openPage(['notes.md']);
  await openClaude(page);
  // A new conversation, refused by a limit that resets in about 25 s (the hold starts a minute after the reset).
  fs.writeFileSync(scripts, JSON.stringify([{ limit: 'before', resetsAt: Math.floor(Date.now() / 1000) - 35 }]));
  await sendToClaude(page, 'Held by the limit.');
  await page.waitFor(`(() => { const h = document.querySelector(${q(`${panelSel} [data-hold]`)}); return h && h.dataset.hold === 'queued'; })()`, 15000);
  let line = await holdLine(page);
  assert.match(line.text, /1 message sends at/);
  assert.ok(line.force && line.notices, 'Force send now and the notice switches');
  // × on it: still limited, nothing waits.
  await page.click(`${panelSel} [data-queue-id] [data-action=unqueue]`);
  await page.waitFor(`(() => { const h = document.querySelector(${q(`${panelSel} [data-hold]`)}); return h && h.dataset.hold === 'limited'; })()`, 5000);
  line = await holdLine(page);
  assert.match(line.text, /Usage limit reached · resets at/);
  assert.ok(!line.force && !line.notices, 'no Force send now, no notice switches');
  assert.ok(await page.eval(`document.querySelector(${q(`${panelSel} [data-hold]`)}).classList.contains('limited')`), 'muted');
  // The message came back to the composer: Send at.
  await page.waitFor(`document.querySelector(${q(`${panelSel} [data-action=send]`)}).dataset.sendState === 'held'`);
  assert.match((await sendButton(page)).text, /^Send at /);
  // Sending it queues it again, and the line counts it.
  await page.click(`${panelSel} [data-action=send]`);
  await page.waitFor(`(() => { const h = document.querySelector(${q(`${panelSel} [data-hold]`)}); return h && h.dataset.hold === 'queued' && /1 message sends at/.test(h.textContent); })()`, 5000);
  // At the start time the queue goes out and the line disappears.
  await page.waitFor(`!document.querySelector(${q(`${panelSel} [data-hold]`)})`, 45000);
  await idle(page);
  assert.equal((await sendButton(page)).state, 'send');
  assert.deepEqual(page.errors, []);
});

/** A second server on a fixed port (restartable), reporting `version`. */
async function versionServer(port, version, dir) {
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', String(port)], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: dir, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), WEBAITEX_MODE: '', WEBAITEX_TEST_VERSION: version }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => { out += d; if (/listening on/.test(out)) { clearTimeout(timer); resolve(); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
  return child;
}
const freePort = () => new Promise((resolve) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const stopServer = (child) => new Promise((resolve) => { child.once('exit', resolve); child.kill('SIGTERM'); });

test('a server update: a visible page shows "WebAiTeX was updated to X · Reload"; a hidden page reloads by itself, unless an editor has unsaved edits', { skip }, async () => {
  const dir = path.join(tmp, 'config-update');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(cfg, 'config.json'), path.join(dir, 'config.json'));
  const port = await freePort();
  const url = `http://127.0.0.1:${port}/?repo=${encodeURIComponent(repo)}`;
  let srv = await versionServer(port, '9.9.1', dir);
  try {
    const open = async () => {
      const p = await newPage(url);
      await p.waitFor('!!document.querySelector("[data-activity=files]")');
      await p.eval('window.__before = 1');
      return p;
    };
    // Headless Chrome shows only its front page: each page's visibility is set here.
    const setVisibility = (p, state) => p.eval(`Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => ${q(state)} }); Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${state === 'hidden'} }); document.dispatchEvent(new Event('visibilitychange')); true`);
    const hide = (p) => setVisibility(p, 'hidden');
    const visible = await open();
    await setVisibility(visible, 'visible');
    const hidden = await open();
    await hide(hidden);
    // An unsaved editor that can't be saved (its file is deleted): a hidden page keeps it.
    fs.writeFileSync(path.join(repo, 'unsaved-update.md'), '# Unsaved\n');
    const dirty = await newPage(url);
    await dirty.waitFor('!!document.querySelector("[data-activity=files]")');
    if (!(await dirty.eval('!!document.querySelector(".panel-body.tree")'))) await dirty.click('[data-activity=files]');
    await dirty.waitFor('!!document.querySelector(".panel-body.tree .tree-row[data-path=\\"unsaved-update.md\\"]")');
    await dirty.click(`.panel-body.tree .tree-row[data-path="unsaved-update.md"]`);
    await dirty.waitFor(`[...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.getAttribute('aria-selected') === 'true' && e.textContent.includes('unsaved-update.md'))`);
    await dirty.click('[data-view=source]');
    await dirty.waitFor(`!!document.querySelector('.cm-content')`);
    fs.rmSync(path.join(repo, 'unsaved-update.md'));
    await dirty.waitFor(`!!document.querySelector('[data-deleted-bar]')`, 8000);
    await dirty.eval(`document.querySelector('.cm-content').focus()`);
    await dirty.type('kept ');
    await dirty.waitFor(`document.querySelector('[data-deleted-bar]').dataset.restore === 'save'`, 5000);
    await dirty.eval('window.__before = 1');
    await hide(dirty);
    // The server is updated and restarted.
    await stopServer(srv);
    srv = await versionServer(port, '9.9.2', dir);
    // Visible: the bar, until Reload.
    await visible.waitFor(`!!document.querySelector('[data-update-bar="9.9.2"]')`, 20000);
    assert.match(await visible.eval(`document.querySelector('[data-update-bar]').textContent`), /WebAiTeX was updated to 9\.9\.2/);
    assert.equal(await visible.eval('window.__before'), 1, 'not reloaded by itself');
    // Hidden: reloaded by itself (the new page has no marker and no bar).
    await hidden.waitFor(`window.__before === undefined && !!document.querySelector('[data-activity=files]')`, 20000);
    assert.ok(!(await hidden.eval(`!!document.querySelector('[data-update-bar]')`)));
    // Hidden with unsaved edits: kept, with the bar for when it is shown.
    await dirty.waitFor(`!!document.querySelector('[data-update-bar="9.9.2"]')`, 20000);
    assert.equal(await dirty.eval('window.__before'), 1, 'not reloaded: an editor has unsaved edits');
    // Reload on the visible page loads the new one.
    await visible.click('[data-action=reload-update]');
    await visible.waitFor(`window.__before === undefined && !!document.querySelector('[data-activity=files]')`, 20000);
    assert.ok(!(await visible.eval(`!!document.querySelector('[data-update-bar]')`)));
  } finally {
    await stopServer(srv);
  }
});

test('Restore in the deleted bar: the trash item, the text the tab holds, Git (Restore from Git), or only Close', { skip }, async () => {
  const git = (...a) => execFileSync('git', ['-C', repo, '-c', 'user.name=t', '-c', 'user.email=t@example.org', ...a], { stdio: 'pipe' });
  fs.writeFileSync(path.join(repo, 'r-trash.md'), '# From the trash\n');
  fs.writeFileSync(path.join(repo, 'r-git.md'), '# From Git\n\nCommitted text.\n');
  fs.copyFileSync(path.join(TRIM, 'article.pdf'), path.join(repo, 'r-git.pdf'));
  fs.copyFileSync(path.join(TRIM, 'book.pdf'), path.join(repo, 'r-none.pdf'));
  git('add', 'r-git.md', 'r-git.pdf');
  git('commit', '-q', '-m', 'restore fixtures');
  const page = await openPage(['r-trash.md']);
  const bar = () => page.eval(`(() => { const b = document.querySelector('[data-deleted-bar]'); if (!b) return null; const r = b.querySelector('[data-action=restore-deleted]'); return { restore: b.dataset.restore, label: r ? r.textContent : null }; })()`);
  const show = async (f) => {
    await clickEl(page, `[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes(${q(f)}))`);
  };
  // Case 2, the trash: deleted in the file tree (Undo is in the toast; Restore in the bar does the same).
  await page.click(`.panel-body.tree .tree-row[data-path="r-trash.md"]`, { button: 'right' });
  await page.waitFor(`!!document.querySelector('.context-menu [data-action=delete]')`);
  await page.click('.context-menu [data-action=delete]');
  await page.waitFor(`(document.querySelector('[data-deleted-bar]') || {}).dataset?.restore === 'trash'`, 8000);
  assert.equal((await bar()).label, 'Restore');
  await page.click('[data-deleted-bar] [data-action=restore-deleted]');
  await page.waitFor(`!document.querySelector('[data-deleted-bar]')`, 8000);
  assert.equal(fs.readFileSync(path.join(repo, 'r-trash.md'), 'utf8'), '# From the trash\n');
  // Case 3, the text the tab holds (deleted outside WebAiTeX: not in the trash; not in Git).
  fs.rmSync(path.join(repo, 'r-trash.md'));
  await page.waitFor(`(document.querySelector('[data-deleted-bar]') || {}).dataset?.restore === 'text'`, 8000);
  await page.click('[data-deleted-bar] [data-action=restore-deleted]');
  await page.waitFor(`!document.querySelector('[data-deleted-bar]')`, 8000);
  assert.equal(fs.readFileSync(path.join(repo, 'r-trash.md'), 'utf8'), '# From the trash\n');
  // Case 4, Git: a PDF (no text held) tracked at HEAD.
  await page.click(`.panel-body.tree .tree-row[data-path="r-git.pdf"]`);
  await page.waitFor(`[...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.getAttribute('aria-selected') === 'true' && e.textContent.includes('r-git.pdf'))`);
  fs.rmSync(path.join(repo, 'r-git.pdf'));
  await page.waitFor(`(document.querySelector('[data-deleted-bar]') || {}).dataset?.restore === 'git'`, 8000);
  assert.equal((await bar()).label, 'Restore from Git');
  await page.click('[data-deleted-bar] [data-action=restore-deleted]');
  await page.waitFor(`!document.querySelector('[data-deleted-bar]')`, 8000);
  assert.ok(fs.readFileSync(path.join(repo, 'r-git.pdf')).equals(fs.readFileSync(path.join(TRIM, 'article.pdf'))));
  // Case 5, none: an untracked PDF deleted outside WebAiTeX: only Close.
  await page.click(`.panel-body.tree .tree-row[data-path="r-none.pdf"]`);
  await page.waitFor(`[...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.getAttribute('aria-selected') === 'true' && e.textContent.includes('r-none.pdf'))`);
  fs.rmSync(path.join(repo, 'r-none.pdf'));
  await page.waitFor(`(document.querySelector('[data-deleted-bar]') || {}).dataset?.restore === 'none'`, 8000);
  assert.equal((await bar()).label, null, 'no Restore');
  assert.ok(await page.eval(`!!document.querySelector('[data-deleted-bar] [data-action=close-deleted]')`));
  await page.click('[data-deleted-bar] [data-action=close-deleted]');
  await page.waitFor(`![...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.textContent.includes('r-none.pdf'))`);
  await show('r-trash.md');
  assert.deepEqual(page.errors, []);
  for (const f of ['r-trash.md', 'r-git.md', 'r-git.pdf']) fs.rmSync(path.join(repo, f), { force: true });
  git('rm', '-q', '--cached', 'r-git.md', 'r-git.pdf');
  git('commit', '-q', '-m', 'restore fixtures removed');
});

test('batch: three picked files deleted at once (one toast, Undo restores all); Recently Deleted: days left, filter, restore two, delete one permanently', { skip }, async () => {
  const names = ['batch-a.md', 'batch-b.md', 'batch-c.md'];
  for (const n of names) fs.writeFileSync(path.join(repo, n), `# ${n}\n`);
  const page = await openPage([]);
  const row = (f) => `.panel-body.tree .tree-row[data-path=${q(f)}]`;
  for (const n of names) await page.waitFor(`!!document.querySelector(${q(row(n))})`);
  // A plain click selects the first; Ctrl+click picks it with the next ones.
  const pickAll = async () => {
    await page.click(row(names[0]));
    await page.waitFor(`document.querySelectorAll('.tree-row.picked').length === 0`);
    for (const n of names.slice(1)) await page.click(row(n), { modifiers: 2 });
    await page.waitFor(`document.querySelectorAll('.tree-row.picked').length === 3`);
  };
  await pickAll();
  await page.click(row('batch-b.md'), { button: 'right' });
  await page.waitFor(`!!document.querySelector('.context-menu [data-action=delete-picked]')`);
  assert.equal(await page.eval(`document.querySelector('.context-menu [data-action=delete-picked]').textContent.trim()`), 'Delete 3 items');
  const toasts = () => page.eval(`[...document.querySelectorAll('.toast')].filter((t) => t.querySelector('[data-action=undo-delete]')).map((t) => t.querySelector('.toast-text').textContent)`);
  const before = (await toasts()).length;
  await page.click('.context-menu [data-action=delete-picked]');
  await page.waitFor(`${q(names)}.every((n) => !document.querySelector('.panel-body.tree .tree-row[data-path="' + n + '"]'))`, 8000);
  assert.ok(names.every((n) => !exists(n)));
  const after = await toasts();
  assert.equal(after.length, before + 1, 'one toast');
  assert.equal(after.at(-1), 'Deleted 3 items');
  await clickEl(page, `[...document.querySelectorAll('.toast [data-action=undo-delete]')].at(-1)`);
  await page.waitFor(`${q(names)}.every((n) => !!document.querySelector('.panel-body.tree .tree-row[data-path="' + n + '"]'))`, 8000);
  assert.ok(names.every((n) => exists(n)), 'Undo restores all three');
  // The Delete key (Delete here; ⌘⌫ on the Mac) with the tree focused deletes the picked rows too.
  await pickAll();
  await page.eval(`document.querySelector('.panel-body.tree').focus()`);
  await page.key('Delete', 'Delete', 46);
  await page.waitFor(`${q(names)}.every((n) => !document.querySelector('.panel-body.tree .tree-row[data-path="' + n + '"]'))`, 8000);
  // Recently Deleted: days left, who, the filter, then two restored and one deleted permanently.
  await page.click('[data-action=recently-deleted]');
  await page.waitFor(`${q(names)}.every((n) => !!document.querySelector('.trash-dialog [data-trash-item="' + n + '"]'))`);
  const item = (n) => `.trash-dialog [data-trash-item=${q(n)}]`;
  assert.equal(await page.eval(`document.querySelector(${q(`${item('batch-a.md')} [data-days-left]`)}).textContent`), '30 days left');
  assert.equal(await page.eval(`document.querySelector(${q(`${item('batch-a.md')} [data-trash-who]`)}).textContent`), 'Deleted by you');
  await page.eval(`document.querySelector('[data-trash-filter]').focus()`);
  await page.type('batch-c');
  await page.waitFor(`document.querySelectorAll('.trash-dialog [data-trash-item^="batch-"]').length === 1 && !!document.querySelector(${q(item('batch-c.md'))})`);
  await page.eval(`(() => { const f = document.querySelector('[data-trash-filter]'); f.select(); return true; })()`);
  await page.key('Backspace', 'Backspace', 8);
  await page.waitFor(`document.querySelectorAll('.trash-dialog [data-trash-item^="batch-"]').length === 3`);
  await page.click(`${item('batch-a.md')} .trash-check`);
  await page.click(`${item('batch-b.md')} .trash-check`);
  assert.equal(await page.eval(`document.querySelector('[data-action=restore-selected]').textContent`), 'Restore (2)');
  await page.click('[data-action=restore-selected]');
  await page.waitFor(`!document.querySelector(${q(item('batch-a.md'))}) && !document.querySelector(${q(item('batch-b.md'))})`, 8000);
  assert.ok(exists('batch-a.md') && exists('batch-b.md') && !exists('batch-c.md'));
  await page.click(`${item('batch-c.md')} .trash-check`);
  await page.click('[data-action=delete-selected]');
  await page.waitFor(`document.querySelectorAll('.modal').length === 2`);
  await clickEl(page, `[...document.querySelectorAll('.modal-back')].at(-1).querySelector('.modal-actions .btn.primary')`);
  await page.waitFor(`!document.querySelector(${q(item('batch-c.md'))})`, 8000);
  assert.ok(!exists('batch-c.md'));
  assert.deepEqual(page.errors, []);
  for (const n of names) fs.rmSync(path.join(repo, n), { force: true });
});

test('BTW in a Note: left of Queue while Claude replies; it asks with the Note\'s text and the answer shows in the panel; disabled with an image (Text only); none without a reply running', { skip }, async () => {
  const page = await openPage(['notes.md']);
  const noteBtw = () => page.eval(`(() => { const b = document.querySelector('.note-card.popup .note-send [data-action=btw]'); if (!b) return null; const send = document.querySelector('.note-card.popup .note-send [data-agent=claude]'); return { disabled: b.disabled, before: !!(send && (b.compareDocumentPosition(send) & Node.DOCUMENT_POSITION_FOLLOWING)), tip: b.closest('.tip-wrap').dataset.tip || null }; })()`);
  // Claude replies slowly.
  await openClaude(page);
  fs.writeFileSync(scripts, JSON.stringify([{ pause: 16000, blocks: [{ type: 'text', text: 'Working slowly.' }] }]));
  await sendToClaude(page, 'Work slowly.');
  await page.waitFor(`!!document.querySelector('.agent-panel .running-line')`);
  // A Note with text, Claude's panel open (its button leads): BTW left of it, enabled.
  await page.click('[data-activity=files]');
  await writeNote(page, 'Second paragraph');
  await openClaude(page);
  await page.waitFor(`(document.querySelector('.note-card.popup .note-send [data-agent=claude]') || { classList: { contains: () => false } }).classList.contains('send-btn')`);
  await page.eval(`document.querySelector('.note-card.popup textarea').focus()`);
  await page.type('What does this say?');
  await page.waitFor(`!!document.querySelector('.note-card.popup .note-send [data-action=btw]')`, 5000);
  let b = await noteBtw();
  assert.ok(b.before, 'left of the primary button');
  assert.equal(b.disabled, false);
  // With an image in the draft (pasted into the Note): disabled, "Text only".
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  await page.eval(`(() => {
    const bytes = Uint8Array.from(atob(${q(PNG)}), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'dot.png', { type: 'image/png' }));
    document.querySelector('.note-card.popup textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    return true;
  })()`);
  await page.waitFor(`(() => { const b = document.querySelector('.note-card.popup [data-action=btw]'); return b && b.disabled; })()`, 8000);
  assert.equal((await noteBtw()).tip, 'Text only');
  // Without the image again: enabled.
  await page.waitFor(`!!document.querySelector('.note-card.popup .attach-chip .chip-x')`, 5000);
  await clickEl(page, `document.querySelector('.note-card.popup .attach-chip .chip-x')`);
  await page.waitFor(`(() => { const b = document.querySelector('.note-card.popup [data-action=btw]'); return b && !b.disabled; })()`, 8000);
  // BTW: the side question with the Note's text; it shows in the panel.
  await page.click('.note-card.popup [data-action=btw]');
  await openClaude(page);
  await page.waitFor(`[...document.querySelectorAll(${q(`${panelSel} [data-btw]`)})].some((e) => e.textContent.includes('What does this say?'))`, 10000);
  await idle(page);
  // No reply running: no BTW.
  await page.click('[data-activity=files]');
  await writeNote(page, 'Fourth paragraph');
  await openClaude(page);
  await page.eval(`document.querySelector('.note-card.popup textarea').focus()`);
  await page.type('And this?');
  await page.waitFor(`(document.querySelector('.note-card.popup .note-send [data-agent=claude]') || {}).dataset?.sendState === 'send'`, 5000);
  b = await noteBtw();
  assert.equal(b, null);
  assert.deepEqual(page.errors, []);
});

test('BTW in a screenshot Note (a PDF box switched to Use screenshot): disabled, "Text only"', { skip }, async () => {
  const pdf = await openPdf('book.pdf');
  await openClaude(pdf);
  fs.writeFileSync(scripts, JSON.stringify([{ pause: 14000, blocks: [{ type: 'text', text: 'Working slowly.' }] }]));
  await sendToClaude(pdf, 'Work slowly.');
  await pdf.waitFor(`!!document.querySelector('.agent-panel .running-line')`);
  await scrollToPage(pdf, 2, 0);
  const target = await spanRect(pdf, '/^\\w+ \\w+ \\w+ \\w+ \\w+/', 2);
  await pdfToolbar(pdf);
  await pdf.click('[data-pdf-toolbar] [data-tool=rect]');
  await pdf.drag(target.left - 2, target.top - 2, target.left + 120, target.bottom + 2);
  await pdf.waitFor(`!!document.querySelector('.note-card.popup textarea')`, 8000);
  await pdf.eval(`document.querySelector('.note-card.popup textarea').focus()`);
  await pdf.type('About this box?');
  await pdf.waitFor(`(() => { const b = document.querySelector('.note-card.popup [data-action=btw]'); return b && !b.disabled; })()`, 8000);
  await pdf.click('.note-card.popup .use-screenshot');
  await pdf.waitFor(`(() => { const b = document.querySelector('.note-card.popup [data-action=btw]'); return b && b.disabled && b.closest('.tip-wrap').dataset.tip === 'Text only'; })()`, 8000);
  await pdf.click('[data-pdf-toolbar] [data-tool=normal]');
  await idle(pdf);
  assert.deepEqual(pdf.errors, []);
});

// ---------------------------------------------------------------------------
// update12: the sign-in page shows only the passkey that works. The built app
// is served from https://webaitex.test (intercepted) with the sign-in answers
// stubbed; the desktop app's bridge is stood in for by a script.

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.mjs': 'text/javascript' };
function signInSite({ verify }) {
  const json = (o) => ({ status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
  return async (url, method) => {
    const u = new URL(url);
    if (u.origin !== 'https://webaitex.test') return { status: 404, body: '' };
    if (u.pathname === '/api/auth') return json({ mode: 'authenticated', authenticated: false, version: '9.9.9', desktopVersion: '9.9.9', host: 'webaitex.test', language: 'en', passkeyHandoff: true });
    if (u.pathname === '/api/session/visit' && method === 'POST') return json(verify ? { authenticated: false, verify: { channels: [] } } : { authenticated: false });
    if (u.pathname === '/api/passkey/status') return json({ available: true });
    if (u.pathname.startsWith('/api/')) return json({});
    const rel = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
    const file = path.join(ROOT, 'dist', rel);
    if (!file.startsWith(path.join(ROOT, 'dist')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return { status: 404, body: '' };
    return { status: 200, headers: { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }, body: fs.readFileSync(file) };
  };
}
// The desktop bridge of Electron Remote: every other call is a no-op.
const REMOTE_BRIDGE = `(() => {
  const stub = function () { return stub; };
  const base = { edition: 'remote', browserPasskeyStart: async () => ({ code: 'K7-42' }), browserPasskeyCancel: () => {}, onBrowserPasskey: () => () => {} };
  window.webaitexDesktop = new Proxy(base, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k !== 'then' && k !== 'toJSON' ? stub : undefined) });
})();`;

test('sign-in: the desktop app with the browser hand-off shows only "Use a passkey in your browser" (primary), on the normal and the verify page; a browser shows "Sign in with a passkey"', { skip }, async () => {
  const passkeys = (p) => p.eval(`(() => {
    const b = document.querySelector('[data-action=browser-passkey]'); const i = document.querySelector('[data-action=passkey-sign-in]');
    return { browser: b ? b.classList.contains('primary') : null, inPage: i ? i.classList.contains('primary') : null };
  })()`);
  for (const verify of [false, true]) {
    // The desktop app (Electron Remote) with the hand-off.
    const app = await newPage('https://webaitex.test/', { init: REMOTE_BRIDGE, intercept: signInSite({ verify }) });
    await app.waitFor(`!!document.querySelector('[data-action=browser-passkey]')`);
    if (verify) assert.match(await app.eval(`document.querySelector('.login-card').textContent`), /more than 30 days ago/);
    await new Promise((r) => setTimeout(r, 500));
    const a = await passkeys(app);
    assert.equal(a.browser, true, `the browser passkey is the primary button (verify: ${verify})`);
    assert.equal(a.inPage, null, `no in-page passkey (verify: ${verify})`);
    assert.ok(await app.eval(`/one-time code|SSH/i.test(document.querySelector('.login-card').textContent)`), 'the SSH one-time code stays');
    assert.deepEqual(app.errors, []);
    await app.close();
    // A browser: as before.
    const web = await newPage('https://webaitex.test/', { intercept: signInSite({ verify }) });
    await web.waitFor(`!!document.querySelector('[data-action=passkey-sign-in]')`);
    const w = await passkeys(web);
    assert.equal(w.inPage, true, `the in-page passkey shows in a browser (verify: ${verify})`);
    assert.equal(w.browser, null);
    assert.deepEqual(web.errors, []);
    await web.close();
  }
});
