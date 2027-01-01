// End to end, from the real trigger to what the page shows: a real server
// (local mode) with the fake CLIs (test/fixtures/fake-*.mjs), and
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
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import zlib from 'node:zlib';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome, launchBrowser, pageUrl } from './fixtures/browser.mjs';
import { PNG } from 'pngjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-claude.mjs');
const FAKE_AGY = path.join(ROOT, 'test', 'fixtures', 'fake-agy.mjs');
const FAKE_CODEX = path.join(ROOT, 'test', 'fixtures', 'fake-codex.mjs');
const CHROME = findChrome();
const skip = !CHROME ? 'no Chrome or Chromium on this machine (set CHROME to one)' : !fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ? 'the web app is not built (npm run build)' : false;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-e2e-'));
const repo = path.join(tmp, 'paper');
const cfg = path.join(tmp, 'config');
const scripts = path.join(tmp, 'scripts.json');
const contextFile = path.join(tmp, 'context.json'); // the fake Claude's context usage, while it exists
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
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ claudePath: FAKE, codexPath: FAKE_CODEX, antigravityPath: FAKE_AGY, sandbox: 'off', predictNext: { claude: false, codex: false }, fileBrowserRoot: tmp }));
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', '0'], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, CLAUDE_CONFIG_DIR: path.join(tmp, 'claude'), CODEX_HOME: path.join(tmp, 'codex-home'), FAKE_CODEX_DIR: path.join(tmp, 'codex'), WEBAITEX_MODE: '', FAKE_CLAUDE_LIMITS: scripts, FAKE_CLAUDE_SESSION: 'unique', FAKE_CLAUDE_CONTEXT: contextFile, FAKE_AGY_DIR: path.join(tmp, 'agy'), FAKE_AGY_IMAGES: 'drop' }, stdio: ['ignore', 'pipe', 'pipe'],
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
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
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

const workbench = (file = '') => pageUrl(base, repo, file);
const q = JSON.stringify;
/** Wait until fn() is true (8 s at most). */
const waitUntil = async (fn, ms = 8000) => { const end = Date.now() + ms; while (!fn()) { if (Date.now() > end) assert.fail('timed out'); await new Promise((r) => setTimeout(r, 100)); } };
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
  // The new tab has finished growing in: while it is only a few pixels wide, its middle is its close button.
  await page.waitFor(`!document.getAnimations().some((a) => a.animationName === 'tab-in')`);
  return page;
}
const activeTitle = (page) => page.eval(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent || ''`);
const tabTitles = (page) => page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].map((e) => e.textContent)`);
const badge = (page) => page.eval(`(() => { const b = document.querySelector('.md-tab .changes-btn .badge'); return b ? b.textContent : null; })()`);
/** Type a message into Claude Code's composer and send it. */
async function sendToClaude(page, text) {
  await showClaudePanel(page);
  await page.waitFor('!!document.querySelector(".agent-panel[data-agent=claude] textarea.general-input")');
  await page.eval('document.querySelector(".agent-panel[data-agent=claude] textarea.general-input").focus()');
  await page.type(text);
  await page.click('.agent-panel[data-agent=claude] [data-action=send]');
}
const idle = (page) => page.waitFor('!document.querySelector(".agent-panel .running-line")', 20000);


// After a load the Claude panel may still be restoring: give it a moment before
// toggling it from the activity bar (a click then would close it again).
async function showClaudePanel(page) {
  const sel = '.agent-panel[data-agent=claude]';
  const open = await page.waitFor(`!!document.querySelector('${sel}')`, 2000).then(() => true, () => false);
  if (!open) await page.click('[data-activity=claude]');
  await page.waitFor(`!!document.querySelector('${sel}')`);
}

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

test('every Note keeps its mark in a Markdown preview and the source: the other Notes lighter with their numbers; a click on a number opens that Note (update29)', { skip }, async () => {
  const page = await openPage(['notes.md']);
  await writeNote(page, 'Third paragraph');
  await page.type('First.');
  const first = await page.eval(`document.querySelector('.md-tab .md-marker').dataset.noteId`);
  // A second Note: the first is no longer current but keeps its mark and number.
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`);
  await writeNote(page, 'Fourth paragraph');
  await page.waitFor(`!!document.querySelector('.md-tab .note-mark-other [data-note-id=${q(first)}]')`, 5000);
  const second = await page.waitFor(`(() => { const m = [...document.querySelectorAll('.md-tab .md-marker')].find((x) => x.dataset.noteId !== ${q(first)}); return m ? m.dataset.noteId : null; })()`);
  assert.equal(await page.eval(`document.querySelectorAll('.md-tab .md-preview .md-marker').length`), 2, 'both numbers');
  // The source shows both numbers.
  await page.waitFor(`document.querySelectorAll('.md-tab .cm-note-num').length === 2 || !document.querySelector('.md-tab .md-source')`);
  // The first one's number opens it: now the second is the lighter one.
  await page.eval(`document.querySelector('.md-tab .note-mark-other [data-note-id=${q(first)}]').click()`);
  await page.waitFor(`!!document.querySelector('.md-tab .note-mark-other [data-note-id=${q(second)}]') && !document.querySelector('.md-tab .note-mark-other [data-note-id=${q(first)}]') && !!document.querySelector('.note-popup')`, 5000);
  // Clean up: both Notes go.
  await page.click('[data-activity=codex]');
  for (let i = 0; i < 2; i++) {
    await page.waitFor(`!!document.querySelector('.agent-panel .note-card.card [aria-label="Delete note"]')`, 5000);
    await page.eval(`document.querySelector('.agent-panel .note-card.card [aria-label="Delete note"]').click()`);
    await page.waitFor(`[...document.querySelectorAll('.modal button')].some((b) => /Confirm deletion/.test(b.textContent)) || document.querySelectorAll('.md-tab .md-preview .md-marker').length === ${1 - i}`);
    await page.eval(`(() => { const b = [...document.querySelectorAll('.modal button')].find((x) => /Confirm deletion/.test(x.textContent)); if (b) b.click(); })()`);
    await page.waitFor(`document.querySelectorAll('.md-tab .md-preview .md-marker').length === ${1 - i}`, 5000);
  }
  assert.deepEqual(page.errors, []);
});

test('typing in a Note\'s popup grows only its sidebar card; it stays grown while the focus moves to the card\'s field and goes compact when the focus leaves both (update30)', { skip }, async () => {
  const page = await openPage(['notes.md']);
  await writeNote(page, 'Third paragraph');
  const id = await page.eval(`document.querySelector('.md-tab .md-marker').dataset.noteId`);
  const card = `.agent-panel .note-card.card[data-note-id="${id}"]`;
  await page.waitFor(`!!document.querySelector('.note-popup .note-input')`);
  await page.eval(`document.querySelector('.note-popup .note-input').focus()`);
  await page.waitFor(`document.querySelector('${card}')?.classList.contains('typing')`);
  assert.equal(await page.eval(`document.querySelectorAll('.agent-panel .note-card.card.typing').length`), 1, 'only its card');
  // To the card's own field: no compact moment in between.
  await page.eval(`(() => { window.__compact = false; const c = document.querySelector('${card}'); new MutationObserver(() => { if (!c.classList.contains('typing')) window.__compact = true; }).observe(c, { attributes: true, attributeFilter: ['class'] }); document.querySelector('${card} .note-input').focus(); })()`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await page.eval(`window.__compact`), false, 'stays grown during the switch');
  assert.ok(await page.eval(`document.querySelector('${card}').classList.contains('typing')`));
  // Elsewhere: compact.
  await page.eval(`document.activeElement.blur()`);
  await page.waitFor(`document.querySelector('${card}')?.classList.contains('compact')`);
  assert.deepEqual(page.errors, []);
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
  await showClaudePanel(page);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel[data-agent=claude] [data-item-id]')].filter((e) => /paragraph after/.test(e.textContent)).length >= 2`, 40000); // the history loads late on a busy machine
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
  await showClaudePanel(page);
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
  // The global layout (the home page's) and the test repository's own (update19 §7).
  const put = async (icons) => {
    for (const [url, body] of [['/api/settings', { activityIcons: icons }], ['/api/repo/settings', { repo, set: { activityIcons: icons } }]]) {
      const r = await fetch(`${base}${url}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
      assert.ok(r.ok, `${url} ${r.status}`);
    }
  };
  const sendTo = async (page) => {
    await page.eval(`(() => { const row = document.querySelector('.panel-body.tree .tree-row[data-path="other.md"]'); row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 200 })); })()`);
    const items = await page.waitFor(`(() => { const l = [...document.querySelectorAll('[data-action^="send-to-"]')].map((b) => b.dataset.action); return l.length ? l : null; })()`);
    // Each with its agent's logo, the sidebar's icon.
    const logos = await page.eval(`[...document.querySelectorAll('[data-action^="send-to-"]')].map((b) => { const svg = b.querySelector('svg'); const side = document.querySelector('[data-activity=' + b.dataset.action.slice(8) + '] svg'); return !!svg && !!side && svg.innerHTML === side.innerHTML; })`);
    assert.ok(logos.every(Boolean), `logos ${logos}`);
    await page.key('Escape', 'Escape', 27);
    return items;
  };
  const homeButtons = (page) => page.eval(`[...document.querySelectorAll('.browser-actions [data-agent]')].map((b) => b.dataset.agent)`);
  await put(['files', 'search', 'codex', 'claude', 'terminal', 'git']);
  let page = await openPage([]);
  assert.deepEqual(await sendTo(page), ['send-to-codex', 'send-to-claude']);
  await put(['files', 'claude', 'search', 'codex', 'terminal', 'git']);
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
  await put(['files', 'search', 'codex', 'claude', 'terminal', 'git']);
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
  const page = await newPage(workbench(file), opts);
  await page.waitFor('document.querySelectorAll(".pdf-page.trimmed").length > 2', 20000);
  // Settled: a two-sided PDF opened for the first time is aligned just after it shows (0.3.4).
  let last = null;
  for (let i = 0; i < 15; i++) {
    const now = JSON.stringify(await page.eval(`[...document.querySelectorAll('.pdf-page')].map((e) => e.dataset.box || null)`));
    if (now === last) break;
    last = now;
    await new Promise((r) => setTimeout(r, 400));
  }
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
/** menuItem without scrolling anything into view (clicked where the item is). */
async function menuInPlace(page, action) {
  await pdfToolbar(page);
  if (!(await page.eval(`!!document.querySelector('[data-action=${action}]')`))) await clickInPlace(page, '[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('[data-action=${action}]')`);
  await clickInPlace(page, `[data-action=${action}]`);
}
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
  test(`No trim and back to Trim top and bottom keeps the reading position${phone ? ' (phone)' : ''}`, { skip }, async () => {
    const page = await openPdf('book.pdf', { phone });
    let off = false;
    try {
      await scrollToPage(page, 4);
      const before = await topLine(page);
      assert.ok(before && before.page === '4', `a line of page 4 at the top: ${JSON.stringify(before)}`);
      // (Clicked where they are: page.click scrolls a button into view, which on a phone scrolls the PDF.)
      await menuInPlace(page, 'trim-none');
      off = true;
      await page.waitFor('!document.querySelector(".pdf-page.trimmed")');
      await new Promise((r) => setTimeout(r, 400));
      const untrimmed = await lineAt(page, before);
      // The scale changes (fit width): the line stays within a line of the top.
      assert.ok(Math.abs(untrimmed.d - before.d) < 30, `the same line stays at the top: ${before.d} → ${untrimmed.d}`);
      await menuInPlace(page, 'trim-top-bottom');
      off = false;
      await page.waitFor('document.querySelectorAll(".pdf-page.trimmed").length > 2');
      await new Promise((r) => setTimeout(r, 400));
      const trimmed = await lineAt(page, before);
      assert.ok(Math.abs(trimmed.d - before.d) < 30, `and back: ${before.d} → ${trimmed.d}`);
      assert.deepEqual(page.errors, []);
    } finally {
      await page.key('Escape', 'Escape', 27);
      await resetMargins('book.pdf');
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
  assert.equal(await page.eval('!!document.querySelector(\'.pdf-break[data-break="2"]:not(.open)\')'), false, 'nothing is hidden there now');
  assert.ok(await page.eval('!!document.querySelector(\'.pdf-break.open[data-break="2"]\')'), 'a faint dashed line where it was');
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

test('dragging edges: oneside moves every page, twoside mirrors facing pages; kept after a reload, on another page and after a rebuild; Auto Trim Top and Bottom clears them', { skip }, async (t) => {
  await resetMargins('book.pdf', 'article.pdf');
  t.after(() => resetMargins('book.pdf', 'article.pdf'));
  const page = await openPdf('book.pdf');
  // Two-sided: aligned by itself on first opening (only the excess of the wider side margin goes).
  await page.waitFor(`!!document.querySelector('[data-notice=align]')`, 15000);
  for (let i = 0; i < 50 && !(savedMargins()['book.pdf'] || {}).sides; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(savedMargins()['book.pdf'], { sides: 'align', fixed: [] });
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box.split(',')[2] < 590`);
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
  await page.goto(workbench('book.pdf'));
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]')?.dataset.box === ${q(Object.values(after[2]).slice(0, 4).join(','))}`, 20000);
  // A rebuild (a new version of the file): the same margins.
  const loads = () => page.eval(`performance.getEntriesByType('resource').filter((e) => /\\/api\\/raw\\?.*book\\.pdf/.test(e.name)).map((e) => e.name)`);
  const before = await loads();
  const t0 = new Date(Date.now() + 5000);
  fs.utimesSync(path.join(repo, 'book.pdf'), t0, t0);
  await page.waitFor(`performance.getEntriesByType('resource').filter((e) => /\\/api\\/raw\\?.*book\\.pdf/.test(e.name)).some((e) => !${q(before)}.includes(e.name))`, 20000);
  await new Promise((res) => setTimeout(res, 1500));
  assert.equal((await boxes(page))[2], Object.values(after[2]).slice(0, 4).join(','));
  // Auto Trim Top and Bottom: the full width, the edges set by hand gone (also on the other page); no Reset Margins.
  await menuItem(page, 'trim-top-bottom');
  await page.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box.split(',')[2] >= 594.5`);
  await new Promise((res) => setTimeout(res, 300));
  assert.deepEqual(savedMargins()['book.pdf'], { sides: 'whole', fixed: [] });
  await pdfToolbar(page);
  // (The Trim buttons leave the menu open.)
  if (!(await page.eval('!!document.querySelector("[data-action=trim-none]")'))) await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor('!!document.querySelector("[data-action=trim-none]")');
  assert.deepEqual(await page.eval('[...document.querySelectorAll("[data-action=trim-margins], [data-action^=trim-], [data-action=reset-margins]")].map((e) => [e.dataset.action, e.dataset.lit || null])'),
    [['trim-top-bottom', 'true'], ['trim-all-sides', null], ['trim-none', null]], 'no switch; three buttons, Top and bottom lit');
  await page.key('Escape', 'Escape', 27);
  await other.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box.split(',')[2] >= 594.5`);

  // Oneside (after Auto Trim All Sides): page 2's left edge moves every page's.
  const art = await openPdf('article.pdf');
  await menuItem(art, 'trim-all-sides');
  await art.waitFor(`document.querySelector('.pdf-page[data-page="1"]').dataset.box.split(',')[0] > 50`);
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
  assert.deepEqual(savedMargins()['article.pdf'], { sides: 'auto', fixed: [] }, 'snapped back: no adjustment');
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

test('fit width with trimmed pages: a page that shows more (a wide figure, a page left whole) has the same scale, is wider and stays centred like the others', { skip }, async (t) => {
  t.after(() => resetMargins('mixed.pdf'));
  const page = await openPdf('mixed.pdf');
  await menuItem(page, 'trim-all-sides');
  await page.waitFor(`document.querySelector('.pdf-page[data-page="4"]').dataset.box.split(',')[0] > 50`);
  await new Promise((r) => setTimeout(r, 500));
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
  await resetMargins('book.pdf');
  await fetch(`${base}/api/pdf/margins`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, path: 'book.pdf', margins: { sides: 'auto', fixed: [] } }) });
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
  await scrollToPage(page, 2, 0.3);
  const rr = await pageRect(page, 2);
  const line1 = await topLine(page);
  const y = Math.round(Math.max(rr.top, 0) + Math.min(rr.bottom - Math.max(rr.top, 0), 400) / 2); // within page 2, on screen
  await page.touchDrag(rr.right - 3, y, rr.right + 27, y, { hold: 700 });
  // (Auto Trim All Sides: the right edge is trimmed, so it can move outwards.)
  await page.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box !== ${q(Object.values(auto[1]).slice(0, 4).join(','))}`);
  await new Promise((res) => setTimeout(res, 400));
  const line2 = await lineAt(page, line1);
  assert.ok(Math.abs(line2.d - line1.d) < 60, `it did not scroll: ${line1.d} → ${line2.d}`);
  await new Promise((res) => setTimeout(res, 300));
  assert.ok(savedMargins()['book.pdf'].fixed.length);
  await menuItem(page, 'trim-all-sides');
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
  // Both read before the delete (a tab never shown may not have loaded its text yet on a busy machine).
  const showTab = (name) => clickEl(page, `[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes(${q(name)}))`);
  await showTab('gone-a.md');
  await page.waitFor(`[...document.querySelectorAll('.md-doc p')].some((p) => p.textContent.includes('Alpha text.'))`);
  await showTab('gone-b.md');
  await page.waitFor(`[...document.querySelectorAll('.md-doc p')].some((p) => p.textContent.includes('Beta text.'))`);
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

/** The state of the agent panel's Send. */
const sendStates = (page) => page.eval(`({
  panel: (document.querySelector('.agent-panel[data-agent=claude] [data-action=send]') || {}).dataset?.sendState || null,
})`);

test('a failed item left in the queue, nothing running: the panel says Queue', { skip }, async () => {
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
  // Clean up: the failed item leaves the queue; Send again.
  for (const c of await queues()) for (const it of c.items) if (it.text === 'A lost draft.') await post('/api/agents/queue', { action: 'remove', agent: 'claude', repo, key: c.key, id: it.id });
  await page.waitFor(`(document.querySelector('.agent-panel[data-agent=claude] [data-action=send]') || {}).dataset?.sendState === 'send'`, 5000);
  assert.deepEqual(page.errors, []);
});

// ---------------------------------------------------------------------------
// update11: the hold line, a server update, Restore in the deleted bar, batch
// deletes and Recently Deleted.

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
  // Its back arrow (not ×, 0.4.0 §9): still limited, nothing waits.
  const back = await page.eval(`(() => { const b = document.querySelector(${q(`${panelSel} [data-queue-id] [data-action=unqueue]`)}); return { paths: [...b.querySelectorAll('svg path')].map((p) => p.getAttribute('d')), label: b.getAttribute('aria-label') }; })()`);
  assert.notDeepEqual(back.paths, ['M6 6l12 12M18 6L6 18'], 'not the close icon');
  assert.deepEqual(back.paths, ['M9 10 4 15l5 5', 'M4 15h10a6 6 0 0 0 0-12h-4'], 'the back arrow');
  assert.equal(back.label, 'Back to the composer for editing');
  await page.click(`${panelSel} [data-queue-id] [data-action=unqueue]`);
  await page.waitFor(`(() => { const h = document.querySelector(${q(`${panelSel} [data-hold]`)}); return h && h.dataset.hold === 'limited'; })()`, 5000);
  line = await holdLine(page);
  assert.match(line.text, /Usage limit reached · resets at/);
  assert.ok(!line.force && !line.notices, 'no Force send now, no notice switches');
  assert.ok(await page.eval(`document.querySelector(${q(`${panelSel} [data-hold]`)}).classList.contains('limited')`), 'muted');
  // The message came back to the composer: Send at.
  await page.waitFor(`document.querySelector(${q(`${panelSel} [data-action=send]`)}).dataset.sendState === 'held'`);
  assert.match(await page.eval(`document.querySelector(${q(`${panelSel} textarea.general-input`)}).value`), /Held by the limit\./, 'back in the composer');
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
  const url = pageUrl(`http://127.0.0.1:${port}`, repo);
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

test('deleting a project configuration file explains it first; a folder holding one too; ordinary files go at once (update29)', { skip }, async () => {
  fs.mkdirSync(path.join(repo, 'cfgdel'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'cfgdel', '.latexmkrc'), "$pdf_mode = 1;\n");
  fs.writeFileSync(path.join(repo, 'cfgdel', 'notes.md'), '# n\n');
  fs.writeFileSync(path.join(repo, 'cfgplain.md'), '# plain\n');
  const page = await openPage([]);
  const menuDelete = async (p) => {
    await page.waitFor(`!!document.querySelector('.panel-body.tree .tree-row[data-path=${JSON.stringify(p)}]')`, 8000);
    await page.click(`.panel-body.tree .tree-row[data-path=${JSON.stringify(p)}]`, { button: 'right' });
    await page.waitFor(`!!document.querySelector('.context-menu [data-action=delete]')`);
    await page.click('.context-menu [data-action=delete]');
  };
  // A folder holding a .latexmkrc: the confirmation lists it with what it does. Cancel deletes nothing.
  await menuDelete('cfgdel');
  await page.waitFor(`!!document.querySelector('[data-config-delete]')`, 8000);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-config-delete] li')].map((l) => [l.dataset.configKind, l.querySelector('code').textContent])`), [['latexmkrc', 'cfgdel/.latexmkrc']]);
  assert.match(await page.eval(`document.querySelector('[data-config-delete]').textContent`), /build settings/);
  assert.match(await page.eval(`document.querySelector('[data-config-others]').textContent`), /1 other item/);
  await clickEl(page, `[...document.querySelectorAll('.modal-actions .btn')].find((b) => b.textContent === 'Cancel')`);
  await page.waitFor(`!document.querySelector('[data-config-delete]')`);
  assert.ok(fs.existsSync(path.join(repo, 'cfgdel', '.latexmkrc')));
  // Confirmed: to the trash, with Undo.
  await menuDelete('cfgdel');
  await page.waitFor(`!!document.querySelector('[data-config-delete]')`, 8000);
  await page.click('.modal-actions [data-choice=ok]');
  await waitUntil(() => !fs.existsSync(path.join(repo, 'cfgdel')));
  // An ordinary file: no confirmation, as before.
  await menuDelete('cfgplain.md');
  await waitUntil(() => !fs.existsSync(path.join(repo, 'cfgplain.md')));
  assert.equal(await page.eval(`!!document.querySelector('[data-config-delete]')`), false);
  assert.deepEqual(page.errors, []);
  await page.close();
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
  // The PDF is there in full: deleted while it is loading, pdf.js reports the part it can't get.
  const drawn = async () => { await page.waitFor(`[...document.querySelectorAll('.pdf-page canvas')].some((c) => c.width > 0 && c.getBoundingClientRect().height > 0)`); await new Promise((r) => setTimeout(r, 500)); };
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
  await drawn();
  fs.rmSync(path.join(repo, 'r-git.pdf'));
  await page.waitFor(`(document.querySelector('[data-deleted-bar]') || {}).dataset?.restore === 'git'`, 8000);
  assert.equal((await bar()).label, 'Restore from Git');
  await page.click('[data-deleted-bar] [data-action=restore-deleted]');
  await page.waitFor(`!document.querySelector('[data-deleted-bar]')`, 8000);
  assert.ok(fs.readFileSync(path.join(repo, 'r-git.pdf')).equals(fs.readFileSync(path.join(TRIM, 'article.pdf'))));
  // Case 5, none: an untracked PDF deleted outside WebAiTeX: only Close.
  await page.click(`.panel-body.tree .tree-row[data-path="r-none.pdf"]`);
  await page.waitFor(`[...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.getAttribute('aria-selected') === 'true' && e.textContent.includes('r-none.pdf'))`);
  await drawn();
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
    if (u.pathname === '/api/auth') return json({ mode: 'authenticated', authenticated: false, version: '9.9.9', desktopVersion: '9.9.9', host: 'webaitex.test', passkeyHandoff: true });
    if (u.pathname === '/api/session/visit' && method === 'POST') return json(verify ? { authenticated: false, verify: { channels: [] } } : { authenticated: false });
    if (u.pathname === '/api/passkey/status') return json({ available: true });
    if (u.pathname.startsWith('/api/')) return json({});
    const rel = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
    const file = path.join(ROOT, 'dist', rel);
    if (!file.startsWith(path.join(ROOT, 'dist')) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return { status: 404, body: '' };
    return { status: 200, headers: { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' }, body: fs.readFileSync(file) };
  };
}
// The desktop app's bridge: every other call is a no-op.
const DESKTOP_BRIDGE = `(() => {
  const stub = function () { return stub; };
  const base = { browserPasskeyStart: async () => ({ code: 'K7-42' }), browserPasskeyCancel: () => {}, onBrowserPasskey: () => () => {} };
  window.webaitexDesktop = new Proxy(base, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k !== 'then' && k !== 'toJSON' ? stub : undefined) });
})();`;

test('sign-in: the desktop app with the browser hand-off shows only "Use a passkey in your browser" (primary), on the normal and the verify page; a browser shows "Sign in with a passkey"', { skip }, async () => {
  const passkeys = (p) => p.eval(`(() => {
    const b = document.querySelector('[data-action=browser-passkey]'); const i = document.querySelector('[data-action=passkey-sign-in]');
    return { browser: b ? b.classList.contains('primary') : null, inPage: i ? i.classList.contains('primary') : null };
  })()`);
  for (const verify of [false, true]) {
    // The desktop app with the hand-off.
    const app = await newPage('https://webaitex.test/', { init: DESKTOP_BRIDGE, intercept: signInSite({ verify }) });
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

// ---------------------------------------------------------------------------
// PDF Notes quote the TeX source; the handles choose what is sent.

const NOTE_PAPER = String.raw`\documentclass{article}
\begin{document}
Alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike
november oscar papa quebec romeo sierra tango uniform victor whiskey xray
yankee zulu.

The harmonic measure $\omega(z)$ of the domain is studied by \textbf{Carleson}
and others in many settings over the years.

\begin{equation}
  \int_0^1 f(x)\,dx = F(1) - F(0)
\end{equation}

Closing paragraph with ordinary words only.
\end{document}
`;
const post = (p, body) => fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
/** Build a paper (once) and wait for its PDF. */
async function buildPaper(root, tex) {
  const file = path.join(repo, root);
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === tex && fs.existsSync(file.replace(/\.tex$/, '.pdf'))) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, tex);
  await post('/api/paper/open', { repo, file: root });
  await post('/api/paper/build', { repo, root });
  const deadline = Date.now() + 60000;
  for (;;) {
    const st = await (await fetch(`${base}/api/paper/status?repo=${encodeURIComponent(repo)}&root=${encodeURIComponent(root)}`)).json();
    if (st.status.pdf && st.status.state !== 'building' && fs.existsSync(file.replace(/\.tex$/, '.pdf'))) break;
    if (Date.now() > deadline) assert.fail(`no PDF: ${JSON.stringify(st.status)}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}
/** Client rectangle of the characters [from, to) of the text-layer span that contains `word` (page 1). */
const wordsRect = (page, word, from, to) => page.waitFor(`(() => {
  const s = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].find((x) => x.textContent.includes(${q(word)}));
  if (!s || !s.firstChild) return null;
  const t = s.firstChild.nodeValue; const a = t.indexOf(${q(from)}); const b = t.indexOf(${q(to)}) + ${q(to)}.length;
  if (a < 0 || b < a) return null;
  const r = document.createRange(); r.setStart(s.firstChild, a); r.setEnd(s.firstChild, b);
  const x = r.getBoundingClientRect(); return { left: x.left, right: x.right, top: x.top, bottom: x.bottom };
})()`);
const savedNotes = async () => {
  const w = (await (await fetch(`${base}/api/repo/workspace?repo=${encodeURIComponent(repo)}`)).json()).workspace.draftStore;
  return Object.values((w && w.elements) || {}).filter((e) => e && e.type === 'note');
};
const popupQuote = (page) => page.eval(`(() => { const q = document.querySelector('.note-popup .source-quote'); return q ? q.textContent : null; })()`);
const popupLoc = (page) => page.eval(`(document.querySelector('.note-popup .note-head-loc') || {}).textContent || ''`);
/** Open the paper in PDF view with the text tool (or rect) ready. */
async function openNotePaper(tool = 'text') {
  await buildPaper('notepaper/paper.tex', NOTE_PAPER);
  const page = await newPage(workbench('notepaper/paper.pdf'));
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => s.textContent.includes('charlie'))`, 20000);
  await pdfToolbar(page);
  await page.click(`[data-pdf-toolbar] [data-tool=${tool}]`);
  return page;
}
/** Select "from … to" in the line holding `word` with the text tool. */
async function textNote(page, word, from, to, { quote = true } = {}) {
  // The text layer lines up with the page (after a resize it is laid out again): the word's start hits its span.
  await page.waitFor(`(() => {
    const s = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].find((x) => x.textContent.includes(${q(word)}));
    if (!s || !s.firstChild) return false;
    const t = s.firstChild.nodeValue; const a = t.indexOf(${q(from)}); if (a < 0) return false;
    const r = document.createRange(); r.setStart(s.firstChild, a); r.setEnd(s.firstChild, a + 1);
    const b = r.getBoundingClientRect(); const el = document.elementFromPoint(b.left + 1, (b.top + b.bottom) / 2);
    return !!el && (el === s || s.contains(el));
  })()`, 15000);
  const r = await wordsRect(page, word, from, to);
  const y = (r.top + r.bottom) / 2;
  await page.drag(r.left + 1, y, r.right - 1, y);
  await page.waitFor(quote ? `!!document.querySelector('.note-popup .source-quote')` : `!!document.querySelector('.note-popup')`, 15000);
}
async function sendPreviewText(page) {
  await showClaudePanel(page);
  await page.click('.agent-panel[data-agent=claude] .split-btn .arrow');
  await page.waitFor(`[...document.querySelectorAll('.send-menu .pop-item')].some((b) => /Preview & edit message/.test(b.textContent))`);
  await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => /Preview & edit message/.test(b.textContent)).click()`);
  await page.waitFor(`!!document.querySelector('.preview-dialog')`);
  await page.eval(`[...document.querySelectorAll('.preview-dialog [role=tab]')].find((b) => /Send preview/.test(b.textContent)).click()`);
  const text = await page.waitFor(`(() => { const p = document.querySelector('.send-preview'); return p && p.textContent; })()`);
  const source = await page.eval(`[...document.querySelectorAll('.send-preview blockquote.source-q')].map((b) => ({ text: b.textContent, font: getComputedStyle(b).fontFamily }))`);
  const links = await page.eval(`[...document.querySelectorAll('.send-preview a.file-ref')].map((a) => a.dataset.fileRef)`);
  await page.eval(`[...document.querySelectorAll('.preview-dialog button')].find((b) => b.textContent === 'Close').click()`);
  return { text, source, links };
}
const paperSkip = skip || (!LATEXMK && 'latexmk is not installed');

test('PDF Notes quote the TeX source: a text Note shows exactly the selected words, a rectangle only the words inside it, a display whole; a standalone PDF keeps its text', { skip: paperSkip }, async () => {
  const page = await openNotePaper('text');
  await textNote(page, 'charlie', 'charlie', 'echo');
  assert.equal(await popupQuote(page), 'charlie delta echo');
  assert.equal(await popupLoc(page), '• Line 3');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.note-popup .source-quote')).fontFamily.includes('monospace')`), true, 'monospace');
  const prev = await sendPreviewText(page);
  assert.deepEqual(prev.links, ['notepaper/paper.tex:3']);
  assert.deepEqual(prev.source.map((x) => x.text), ['charlie delta echo']);
  assert.match(prev.source[0].font, /mono/);
  await page.key('Escape', 'Escape', 27);
  // A rectangle across part of a paragraph: the source of the words inside it, not the whole line.
  await page.click('[data-pdf-toolbar] [data-tool=rect]');
  const r = await wordsRect(page, 'harmonic', 'harmonic', 'measure');
  await page.drag(r.left - 1, r.top - 1, r.right + 1, r.bottom + 1);
  await page.waitFor(`(document.querySelector('.note-popup .source-quote') || {}).textContent === 'harmonic measure'`, 15000);
  await page.key('Escape', 'Escape', 27);
  // A rectangle on the display: the whole display (a tool does one action).
  await page.click('[data-pdf-toolbar] [data-tool=rect]');
  const eq = await page.waitFor(`(() => { const s = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].filter((x) => /F|dx|=/.test(x.textContent) && x.getBoundingClientRect().top > ${r.bottom} + 20); if (!s.length) return null; const rs = s.map((x) => x.getBoundingClientRect()); return { left: Math.min(...rs.map((x) => x.left)), right: Math.max(...rs.map((x) => x.right)), top: Math.min(...rs.map((x) => x.top)), bottom: Math.max(...rs.map((x) => x.bottom)) }; })()`);
  // update28: the box covers the whole formula (not its number) to quote it whole as Code.
  // Every piece of the formula's line (the limits of the integral too), but not its number.
  const whole = await page.eval(`(() => { const mid = (${eq.top} + ${eq.bottom}) / 2; const s = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].filter((x) => { const r = x.getBoundingClientRect(); return x.textContent.trim() && Math.abs((r.top + r.bottom) / 2 - mid) < 18; }); s.sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left); const last = s[s.length - 1]; const prev = s.length > 1 ? Math.max(...s.slice(0, -1).map((x) => x.getBoundingClientRect().right)) : 0; if (/^\\(\\d+\\)$/.test(last.textContent.trim()) && last.getBoundingClientRect().left - prev > 20) s.pop(); const rs = s.map((x) => x.getBoundingClientRect()); return { left: Math.min(...rs.map((x) => x.left)), right: Math.max(...rs.map((x) => x.right)), top: Math.min(...rs.map((x) => x.top)), bottom: Math.max(...rs.map((x) => x.bottom)) }; })()`);
  await page.drag(whole.left - 3, whole.top - 3, whole.right + 3, whole.bottom + 3);
  await page.waitFor(`/^\\\\begin\\{equation\\}[\\s\\S]*\\\\end\\{equation\\}$/.test((document.querySelector('.note-popup .source-quote') || {}).textContent || '')`, 15000);
  await page.key('Escape', 'Escape', 27);
  // A box over part of it (its left end, cutting the integral's limits apart from the rest): the PDF text by default.
  await page.click('[data-pdf-toolbar] [data-tool=rect]');
  await page.drag(eq.left + 2, eq.top - 2, eq.left + 40, eq.bottom + 2);
  await page.waitFor(`!!document.querySelector('.note-popup [data-quote-as]') && document.querySelector('.note-popup [data-quote-as=code]')?.getAttribute('aria-checked') !== 'true' && !document.querySelector('.note-popup .source-quote') && !/Looking up/.test(document.querySelector('.note-popup').textContent)`, 15000);
  await page.key('Escape', 'Escape', 27);
  await page.click('[data-pdf-toolbar] [data-tool=normal]');
  assert.deepEqual(page.errors, []);
  // A standalone PDF: the PDF text, no handles.
  const pdf = await openPdf('book.pdf');
  await scrollToPage(pdf, 2, 0);
  const line = await spanRect(pdf, '/^\\w+ \\w+ \\w+ \\w+ \\w+/', 2);
  await pdfToolbar(pdf);
  await pdf.click('[data-pdf-toolbar] [data-tool=text]');
  await pdf.drag(line.left + 1, (line.top + line.bottom) / 2, line.left + 80, (line.top + line.bottom) / 2);
  await pdf.waitFor(`!!document.querySelector('.note-popup .note-quote')`);
  assert.equal(await pdf.eval(`!!document.querySelector('.note-popup .source-quote, .note-popup .quote-handle')`), false, 'no handles on PDF text');
  assert.ok(/\w/.test(await pdf.eval(`document.querySelector('.note-popup .note-quote').textContent`)));
  await pdf.click('[data-pdf-toolbar] [data-tool=normal]');
  assert.deepEqual(pdf.errors, []);
});

const WORD_KEY = process.platform === 'darwin' ? 1 : 2;
const handleRect = (page, which) => page.eval(`(() => { const h = document.querySelector('.note-popup .quote-handle.${which}'); if (!h) return null; const r = h.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, top: r.top, bottom: r.bottom }; })()`);
/** Client point of the character `at` of the popup quotation's text (offset in its textContent). */
const quoteCharPoint = (page, sub, after = false) => page.eval(`(() => {
  const box = document.querySelector('.note-popup .source-quote'); const want = box.textContent.indexOf(${q(sub)}) + (${after} ? ${q(sub)}.length : 0);
  const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); let total = 0;
  for (let n = w.nextNode(); n; n = w.nextNode()) { const l = n.nodeValue.length; if (want <= total + l && (want < total + l || ${after})) { const r = document.createRange(); const o = want - total; r.setStart(n, Math.max(0, o - (${after} ? 1 : 0))); r.setEnd(n, Math.max(1, o + (${after} ? 0 : 1))); const b = r.getBoundingClientRect(); return { x: ${after} ? b.right - 1 : b.left + 1, y: b.top + b.height / 2 }; } total += l; }
  return null; })()`);
const sentPart = (page) => page.eval(`[...document.querySelectorAll('.note-popup .source-quote .quote-part.sent')].map((e) => e.textContent).join('')`);

test('the handles: a tooltip on hover; dragging inward sends less (the rest greys, the location follows), ⟲ Reset; arrows; pressing shows the context and dragging into it sends more; kept after a reload and in a second window; copying changes nothing', { skip: paperSkip }, async () => {
  const page = await openNotePaper('text');
  await textNote(page, 'november', 'november', 'tango');
  assert.equal(await popupQuote(page), 'november oscar papa quebec romeo sierra tango');
  // Hover: the hint.
  const s0 = await handleRect(page, 'start');
  await page.mouseTo(s0.x, s0.y);
  await page.waitFor(`[...document.querySelectorAll('.quote-tip')].some((x) => x.textContent === 'Drag to choose what is sent')`, 3000);
  // Drag the start handle inward to "quebec".
  await page.mouseDown(s0.x, s0.y);
  await page.mouseMove(s0.x + 4, s0.y);
  assert.ok(await page.eval(`!!document.querySelector('.note-popup .source-quote.pressed')`), 'pressing shows the context');
  assert.match(await popupQuote(page), /Alpha bravo/, 'the line before shows');
  const target = await quoteCharPoint(page, 'quebec');
  await page.mouseMove(target.x, target.y);
  await page.mouseUp(target.x, target.y);
  await page.waitFor(`!document.querySelector('.note-popup .source-quote.pressed')`);
  assert.equal(await sentPart(page), 'quebec romeo sierra tango');
  assert.equal(await page.eval(`[...document.querySelectorAll('.note-popup .quote-part.excluded')].map((e) => e.textContent).join('|')`), 'november oscar papa ');
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.note-popup .quote-part.excluded')).color !== getComputedStyle(document.querySelector('.note-popup .quote-part.sent')).color`), true, 'the excluded part is grey');
  assert.equal(await popupLoc(page), '• Line 4');
  assert.ok(await page.eval(`!!document.querySelector('.note-popup .reset-range')`), '⟲ Reset shows');
  // Ctrl (macOS: Option) + arrow keys move a focused handle by one word.
  await page.eval(`document.querySelector('.note-popup .quote-handle.end').focus()`);
  assert.ok(await page.eval(`!!document.querySelector('.note-popup .source-quote.pressed')`), 'focus shows the context');
  await page.key('ArrowLeft', 'ArrowLeft', 37, WORD_KEY);
  assert.equal(await sentPart(page), 'quebec romeo sierra');
  await page.key('ArrowRight', 'ArrowRight', 39, WORD_KEY);
  await page.key('ArrowRight', 'ArrowRight', 39, WORD_KEY);
  assert.equal(await sentPart(page), 'quebec romeo sierra tango uniform', 'past the original edge');
  await page.eval(`document.activeElement.blur()`);
  await page.waitFor(`!document.querySelector('.note-popup .source-quote.pressed')`);
  // Reset.
  await page.click('.note-popup .reset-range');
  await page.waitFor(`!document.querySelector('.note-popup .reset-range')`);
  assert.equal(await sentPart(page), 'november oscar papa quebec romeo sierra tango');
  // Press the start handle and drag outward into the context (the line before).
  const s1 = await handleRect(page, 'start');
  await page.mouseDown(s1.x, s1.y);
  await page.mouseMove(s1.x + 2, s1.y);
  const out = await quoteCharPoint(page, 'mike');
  await page.mouseMove(out.x, out.y);
  await page.mouseUp(out.x, out.y);
  await page.waitFor(`!document.querySelector('.note-popup .source-quote.pressed')`);
  assert.equal(await sentPart(page), 'mike\nnovember oscar papa quebec romeo sierra tango');
  assert.equal(await popupLoc(page), '• Lines 3–4');
  // Copying a selection in the quotation changes nothing.
  const deadline = Date.now() + 5000;
  while (!(await savedNotes()).some((n) => n.texRange) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
  const before = JSON.stringify((await savedNotes()).map((n) => n.texRange));
  await page.eval(`(() => { const s = document.querySelector('.note-popup .quote-part.sent'); const r = document.createRange(); r.selectNodeContents(s); getSelection().removeAllRanges(); getSelection().addRange(r); document.execCommand('copy'); getSelection().removeAllRanges(); })()`);
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(JSON.stringify((await savedNotes()).map((n) => n.texRange)), before);
  // The range is kept: a second window and a reload.
  const other = await newPage(workbench());
  await other.waitFor('!!document.querySelector("[data-activity=claude]")');
  if (!(await other.eval('!!document.querySelector(".agent-panel[data-agent=claude]")'))) await other.click('[data-activity=claude]');
  await other.waitFor(`[...document.querySelectorAll('.agent-panel .note-card')].some((c) => c.textContent.includes('mike'))`, 10000);
  assert.match(await other.eval(`document.querySelector('.agent-panel .note-card').textContent`), /Lines 3–4/);
  await other.close();
  // The context is the snapshot: the file changes while no page is open (an open one's Notes follow), the box does not.
  const texFile = path.join(repo, 'notepaper', 'paper.tex');
  await page.goto('about:blank');
  fs.writeFileSync(texFile, NOTE_PAPER.replace('Alpha bravo', 'Changed words'));
  await new Promise((r) => setTimeout(r, 1000));
  await page.goto(workbench('notepaper/paper.pdf'));
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => s.textContent.includes('charlie'))`, 20000);
  await showClaudePanel(page);
  await page.waitFor(`!!document.querySelector('.agent-panel .note-card')`);
  if (await page.eval(`document.querySelector('.agent-panel .note-card').classList.contains('collapsed')`)) await page.click('.agent-panel .note-card');
  await page.waitFor(`!!document.querySelector('.agent-panel .note-card .note-preview-text')`);
  assert.equal(await page.eval(`document.querySelector('.agent-panel .note-card .note-preview-text').textContent`), 'mike\nnovember oscar papa quebec romeo sierra tango', 'after a reload');
  // The card's Locate opens the popup, where the handles are (its preview is only for reading and selecting, update24).
  await page.click('.agent-panel .note-card [data-action=locate-note]');
  await page.waitFor(`!!document.querySelector('.note-popup .source-quote .quote-handle.start')`, 10000);
  await page.eval(`document.querySelector('.note-popup .quote-handle.start').focus()`);
  assert.match(await page.eval(`document.querySelector('.note-popup .source-quote').textContent`), /Alpha bravo/, 'the context comes from the snapshot');
  await page.eval(`document.activeElement.blur()`);
  fs.writeFileSync(texFile, NOTE_PAPER);
  assert.deepEqual(page.errors, []);
});

// 0.4.0 §7: a code Note's quote is edited in place; §8: a Note popup has no send buttons.
const MOD = process.platform === 'darwin' ? 4 : 2;
const quoteEditorText = (page) => page.eval(`(() => { const c = document.querySelector('.note-popup .quote-editor .cm-content'); return c ? c.textContent : null; })()`);
const texHas = (text) => `[...document.querySelectorAll('.tex-pane .cm-line')].some((l) => l.textContent.includes(${q(text)}))`;
/** Client point of the start of `word` in the TeX editor's line holding it. */
const texWordPoint = (page, word) => page.waitFor(`(() => {
  const l = [...document.querySelectorAll('.tex-pane .cm-line')].find((x) => x.textContent.includes(${q(word)}));
  if (!l) return null;
  const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.nodeValue.indexOf(${q(word)}); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 }; } }
  return null; })()`);
/** Write a paper's source and wait for the PDF built from it (the old PDF removed first). */
async function restorePaper(root, tex) {
  const file = path.join(repo, root);
  fs.writeFileSync(file, tex);
  fs.rmSync(file.replace(/\.tex$/, '.pdf'), { force: true });
  await post('/api/paper/build', { repo, root });
  const deadline = Date.now() + 60000;
  for (;;) {
    const st = await (await fetch(`${base}/api/paper/status?repo=${encodeURIComponent(repo)}&root=${encodeURIComponent(root)}`)).json();
    if (st.status.pdf && st.status.state !== 'building' && fs.existsSync(file.replace(/\.tex$/, '.pdf'))) break;
    if (Date.now() > deadline) assert.fail(`no PDF: ${JSON.stringify(st.status)}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}
const fileHas = async (file, re, ms = 8000) => {
  const deadline = Date.now() + ms;
  while (!re.test(fs.readFileSync(file, 'utf8'))) {
    if (Date.now() > deadline) assert.fail(`${re} not in ${file}`);
    await new Promise((r) => setTimeout(r, 150));
  }
};

test('a code Note\'s quote is edited in place (0.4.0 §7): the pencil; the TeX tab shows the word at once and the other way round; Cmd/Ctrl+Z restores both; Esc is read-only again; no "Edit code here"', { skip: paperSkip }, async () => {
  const texFile = path.join(repo, 'notepaper', 'paper.tex');
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await openNotePaper('text');
  await textNote(page, 'charlie', 'charlie', 'echo');
  assert.equal(await page.eval(`[...document.querySelectorAll('.note-popup button')].some((b) => /Edit code here/.test(b.textContent))`), false, 'no "Edit code here"');
  // The TeX tab beside the PDF.
  await page.click('[data-pdf-toolbar] [data-view=split]');
  await page.waitFor(texHas('Alpha bravo'), 15000);
  await page.waitFor(`!!document.querySelector('.note-popup [data-action=edit-code]:not([disabled])')`, 15000);
  // The pencil: right of the line link, the quick hint "Edit code".
  assert.equal(await page.eval(`document.querySelector('.note-popup [data-action=edit-code]').dataset.hint`), 'Edit code');
  assert.ok(await page.eval(`document.querySelector('.note-popup [data-action=edit-code]').getBoundingClientRect().left >= document.querySelector('.note-popup .note-head-loc').getBoundingClientRect().right - 1`), 'right of the line link');
  // The popup settles first (on a busy machine it may still be placing itself beside the selection).
  await page.waitFor(`(() => { const r = document.querySelector('.note-popup [data-action=edit-code]').getBoundingClientRect(); const k = r.left + ',' + r.top; const same = window.__pencilAt === k; window.__pencilAt = k; return same; })()`);
  await new Promise((r) => setTimeout(r, 150));
  await page.click('.note-popup [data-action=edit-code]');
  await page.waitFor(`document.activeElement === document.querySelector('.note-popup .quote-editor .cm-content')`, 10000);
  assert.equal(await quoteEditorText(page), 'charlie delta echo');
  // Typed at the start of the quote: it belongs to the quote, and the TeX tab shows it at once.
  await page.type('Zulu ');
  await page.waitFor(texHas('bravo Zulu charlie delta'), 3000);
  assert.equal(await quoteEditorText(page), 'Zulu charlie delta echo');
  await fileHas(texFile, /bravo Zulu charlie/);
  // Cmd/Ctrl+Z here restores both.
  await page.key('z', 'KeyZ', 90, MOD);
  await page.waitFor(`!(${texHas('Zulu')})`, 5000);
  assert.equal(await quoteEditorText(page), 'charlie delta echo');
  // Typing in the TeX tab: the quote follows at once.
  const at = await texWordPoint(page, 'delta echo');
  await page.clickAt(at.x, at.y);
  await page.type('big ');
  await page.waitFor(`(document.querySelector('.note-popup .quote-editor .cm-content') || {}).textContent === 'charlie big delta echo'`, 5000);
  // Esc: read-only again (the popup stays), showing what is sent.
  await page.click('.note-popup .quote-editor .cm-content');
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup .quote-editor') && !!document.querySelector('.note-popup .source-quote')`, 5000);
  assert.equal(await sentPart(page), 'charlie big delta echo');
  // A right-click on a word of the quote: editing, with the caret on that word.
  const w = await quoteCharPoint(page, 'delta');
  await page.clickAt(w.x, w.y, { button: 'right' });
  await page.waitFor(`document.activeElement === document.querySelector('.note-popup .quote-editor .cm-content')`, 5000);
  await page.type('X');
  await page.waitFor(texHas('charlie big Xdelta echo'), 3000);
  await page.key('Escape', 'Escape', 27);
  await page.key('Escape', 'Escape', 27);
  await restorePaper('notepaper/paper.tex', NOTE_PAPER);
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

test('a Note popup\'s only send control is its send icon (update25); Shift+Enter is a new line, Enter submits the whole draft of the prompt box once, the last words included; Esc hides it (update24)', { skip: paperSkip }, async () => {
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  fs.writeFileSync(scripts, JSON.stringify([{ blocks: [{ type: 'text', text: 'Answered.' }] }]));
  const page = await openNotePaper('text');
  await textNote(page, 'charlie', 'charlie', 'echo');
  assert.equal(await page.eval(`!!document.querySelector('.note-popup .note-actions, .note-popup [data-action=btw], .note-popup .send-btn')`), false);
  assert.equal(await page.eval(`document.querySelectorAll('.note-popup .note-input-box [data-action=note-send]').length`), 1);
  // Esc hides the popup; the Note stays.
  await page.click('.note-popup .note-input');
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`, 3000);
  await page.eval(`document.querySelector('.pdf-marker').click()`);
  await page.waitFor(`!!document.querySelector('.note-popup .note-input')`, 5000);
  // The recipient: the focused agent (update25), the fake Claude Code.
  await page.click('[data-activity=claude]');
  await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).dataset?.agent === 'claude'`, 5000);
  await page.click('.note-popup .note-input');
  await page.type('first');
  await page.keyDown('Enter', 'Enter', 13, { text: '\r', modifiers: 8 });
  await page.keyUp('Enter', 'Enter', 13, { modifiers: 8 });
  // The last words, and Enter at once.
  await page.type('second words');
  await page.keyDown('Enter', 'Enter', 13, { text: '\r' });
  await page.keyUp('Enter', 'Enter', 13);
  await showClaudePanel(page);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel .msg.user')].some((m) => m.textContent.includes('second words'))`, 15000);
  // The reply ends the turn; the history then replaces the live view (a moment with neither on a busy machine).
  await page.waitFor(`[...document.querySelectorAll('.agent-panel .msg')].some((m) => m.textContent.includes('Answered.'))`, 20000);
  await idle(page);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel .msg.user')].some((m) => m.textContent.includes('second words'))`, 10000);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await page.eval(`[...document.querySelectorAll('.agent-panel .msg.user')].filter((m) => m.textContent.includes('second words')).length`), 1, 'submitted once');
  assert.ok(await page.eval(`[...document.querySelectorAll('.agent-panel .msg.user')].some((m) => m.textContent.includes('first') && m.textContent.includes('charlie'))`), 'the Note with its quote');
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

const LONG_PAPER = String.raw`\documentclass{article}
\begin{document}
${Array.from({ length: 14 }, (_, i) => `Filler${i + 1} words come here to make a long paragraph of ordinary text before the end.`).join('\n')}
Target sentence ends the paragraph right here.

\end{document}
`;
test('the quote box shows what is sent from its top when the popup opens, with many excluded lines before it (0.4.0 §7)', { skip: paperSkip }, async () => {
  await buildPaper('longpaper/paper.tex', LONG_PAPER);
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await newPage(workbench('longpaper/paper.tex'));
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => s.textContent.includes('Target'))`, 20000);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=rect]');
  // A rectangle around the whole paragraph.
  const box = await page.eval(`(() => { const s = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].filter((x) => /Filler|Target|paragraph|here/.test(x.textContent)); const rs = s.map((x) => x.getBoundingClientRect()); return { left: Math.min(...rs.map((r) => r.left)), right: Math.max(...rs.map((r) => r.right)), top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)) }; })()`);
  await page.drag(box.left - 2, box.top - 2, box.right + 2, box.bottom + 2, 10);
  await page.waitFor(`/Target sentence/.test((document.querySelector('.note-popup .source-quote') || {}).textContent || '')`, 20000);
  // Send only the last words: the start handle moves right, word by word, past all the filler lines.
  await page.eval(`document.querySelector('.note-popup .quote-handle.start').focus()`);
  for (let i = 0; i < 400 && !/^Target/.test(await sentPart(page)); i += 1) await page.key('ArrowRight', 'ArrowRight', 39, WORD_KEY);
  assert.match(await sentPart(page), /^Target sentence/);
  await page.eval(`document.activeElement.blur()`);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`);
  // Opened again (its mark): the first sent character is in sight, at most one excluded line above it.
  await page.click('.pdf-marker[data-note-id]');
  await page.waitFor(`!!document.querySelector('.note-popup .source-quote .quote-part.sent')`, 10000);
  await new Promise((r) => setTimeout(r, 300));
  const v = await page.eval(`(() => {
    const b = document.querySelector('.note-popup .source-quote'); const bb = b.getBoundingClientRect();
    const s = b.querySelector('.quote-part.sent'); const r = document.createRange(); r.setStart(s.firstChild.firstChild || s.firstChild, 0); r.setEnd(s.firstChild.firstChild || s.firstChild, 1);
    const c = r.getBoundingClientRect(); const line = parseFloat(getComputedStyle(b).lineHeight);
    return { top: c.top, bottom: c.bottom, boxTop: bb.top, boxBottom: bb.bottom, line, scrolled: b.scrollTop, atEnd: b.scrollTop >= b.scrollHeight - b.clientHeight - 1, tall: b.scrollHeight > b.clientHeight };
  })()`);
  assert.ok(v.tall, 'the excluded lines make the box scroll');
  assert.ok(v.top >= v.boxTop - 1 && v.bottom <= v.boxBottom + 1, `the first sent character is visible: ${JSON.stringify(v)}`);
  // From the top, one excluded line above at most, unless the box is scrolled to its end (what is sent ends the paragraph here).
  assert.ok(v.top - v.boxTop <= 2 * v.line + 10 || v.atEnd, `near the top, or the box at its end: ${JSON.stringify(v)}`);
  assert.ok(v.scrolled > 0, 'scrolled past the excluded lines');
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

test('after a rectangle Note\'s code is edited and the paper rebuilt, its box is gone and it sends Code with the new text; PDF and Screenshot say "The PDF was rebuilt" (0.4.0 §7)', { skip: paperSkip }, async () => {
  const texFile = path.join(repo, 'notepaper', 'paper.tex');
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await openNotePaper('rect');
  const r = await wordsRect(page, 'harmonic', 'harmonic', 'measure');
  await page.drag(r.left - 1, r.top - 1, r.right + 1, r.bottom + 1);
  await page.waitFor(`(document.querySelector('.note-popup .source-quote') || {}).textContent === 'harmonic measure'`, 15000);
  assert.equal(await page.eval(`document.querySelectorAll('.pdf-note-anchor.rect').length`), 1);
  await page.waitFor(`!!document.querySelector('.note-popup [data-action=edit-code]:not([disabled])')`, 10000);
  await page.click('.note-popup [data-action=edit-code]');
  await page.waitFor(`document.activeElement === document.querySelector('.note-popup .quote-editor .cm-content')`, 10000);
  await page.type('big ');
  await fileHas(texFile, /The big harmonic measure/);
  await page.key('Escape', 'Escape', 27);
  // The rebuild (automatic build): the box goes, no mark; the Note sends Code.
  const v0 = (await (await fetch(`${base}/api/paper/status?repo=${encodeURIComponent(repo)}&root=notepaper%2Fpaper.tex`)).json()).status.version;
  await post('/api/paper/build', { repo, root: 'notepaper/paper.tex' });
  const deadline = Date.now() + 60000;
  for (;;) {
    const st = (await (await fetch(`${base}/api/paper/status?repo=${encodeURIComponent(repo)}&root=notepaper%2Fpaper.tex`)).json()).status;
    if (st.pdf && st.state !== 'building' && st.version !== v0) break;
    if (Date.now() > deadline) assert.fail('no rebuild');
    await new Promise((x) => setTimeout(x, 300));
  }
  await page.waitFor(`!document.querySelector('.pdf-note-anchor.rect') && !document.querySelector('.pdf-marker[data-note-id]')`, 15000);
  if (!(await page.eval(`!!document.querySelector('.note-popup')`))) {
    await showClaudePanel(page);
    await page.waitFor(`!!document.querySelector('.agent-panel .note-card')`);
    if (await page.eval(`document.querySelector('.agent-panel .note-card').classList.contains('collapsed')`)) await page.click('.agent-panel .note-card');
    await page.click('.agent-panel .note-card .note-preview-text');
  }
  await page.waitFor(`(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).ariaChecked === 'true'`, 10000);
  assert.equal(await sentPart(page), 'big harmonic measure');
  const others = await page.eval(`[...document.querySelectorAll('.note-popup .quote-as [data-quote-as=pdf], .note-popup .quote-as [data-quote-as=screenshot]')].map((b) => ({ disabled: b.disabled, title: b.title }))`);
  assert.deepEqual(others, [{ disabled: true, title: 'The PDF was rebuilt' }, { disabled: true, title: 'The PDF was rebuilt' }]);
  await page.key('Escape', 'Escape', 27);
  await restorePaper('notepaper/paper.tex', NOTE_PAPER);
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

test('the empty conversation shows its settings in the input\'s placeholder, not as a card; they go with the first character and the first message', { skip }, async () => {
  const page = await openPage([]);
  await showClaudePanel(page);
  await page.click('.agent-panel[data-agent=claude] [aria-label="Start a new conversation"]');
  const hint = await page.waitFor(`(() => { const h = document.querySelector('.agent-panel[data-agent=claude] [data-input-hint]'); return h && !h.classList.contains('hidden') && h.textContent; })()`);
  assert.match(hint, /Message Claude…/);
  assert.match(hint, /Web tools: (on|off)/);
  assert.match(hint, /These settings apply to this conversation only\./);
  assert.ok(!/This conversation.s settings/.test(hint));
  assert.equal(await page.eval(`!!document.querySelector('.settings-notice, [data-settings-notice]')`), false, 'no card in the transcript');
  const ta = '.agent-panel[data-agent=claude] textarea.general-input';
  assert.equal(await page.eval(`document.getElementById(document.querySelector(${q(ta)}).getAttribute('aria-describedby')).textContent.includes('These settings')`), true, 'the input\'s description');
  const lines = await page.eval(`(() => { const h = document.querySelector('.agent-panel[data-agent=claude] .settings-hint-line'); return { first: parseFloat(getComputedStyle(document.querySelector('.input-hint-first')).fontSize), line: parseFloat(getComputedStyle(h).fontSize) }; })()`);
  assert.ok(lines.line < lines.first, 'smaller');
  const h0 = await page.eval(`document.querySelector(${q(ta)}).offsetHeight`);
  await page.eval(`document.querySelector(${q(ta)}).focus()`);
  await page.type('x');
  await page.waitFor(`document.querySelector('.agent-panel[data-agent=claude] [data-input-hint]').classList.contains('hidden')`);
  assert.equal(await page.eval(`document.querySelector(${q(ta)}).offsetHeight`), h0, 'the input keeps its height');
  await page.key('Backspace', 'Backspace', 8);
  await page.waitFor(`!document.querySelector('.agent-panel[data-agent=claude] [data-input-hint]').classList.contains('hidden')`);
  // A change made with the model button shows at once.
  const effort0 = await page.eval(`document.querySelector('.agent-panel[data-agent=claude] .settings-hint-line').textContent`);
  await page.click('.agent-panel[data-agent=claude] .composer-row .shield-btn');
  await page.waitFor(`!!document.querySelector('.perm-pop [aria-checked=false]:not([disabled])')`);
  await page.eval(`document.querySelector('.perm-pop [aria-checked=false]:not([disabled])').click()`);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`document.querySelector('.agent-panel[data-agent=claude] .settings-hint-line').textContent !== ${q(effort0)}`, 5000);
  // The first message: gone.
  await sendToClaude(page, 'hello there');
  await page.waitFor(`!document.querySelector('.agent-panel[data-agent=claude] [data-input-hint]')`);
  await idle(page);
  assert.deepEqual(page.errors, []);
});

test('Space + left-drag on the PDF from a field: the rectangle Note is created and the field keeps its text and selection (also with key repeats); Space alone types; Undo brings no spaces back', { skip: paperSkip }, async () => {
  const page = await openNotePaper('normal');
  await showClaudePanel(page);
  const ta = '.agent-panel[data-agent=claude] textarea.general-input';
  await page.waitFor(`!!document.querySelector(${q(ta)})`);
  await page.eval(`document.querySelector(${q(ta)}).focus()`);
  await page.type('abc def');
  await page.eval(`document.querySelector(${q(ta)}).setSelectionRange(3, 3)`);
  // Space alone types a space.
  await page.keyDown(' ', 'Space', 32, { text: ' ' });
  await page.keyUp(' ', 'Space', 32);
  assert.equal(await page.eval(`document.querySelector(${q(ta)}).value`), 'abc  def');
  await page.key('Backspace', 'Backspace', 8);
  // Each rectangle elsewhere (a press on an existing one would adjust it).
  const places = [['yankee', 'yankee', 'zulu'], ['november', 'november', 'oscar'], ['romeo', 'romeo', 'tango'], ['Alpha', 'Alpha', 'bravo']];
  const gesture = async (repeats) => {
    const r = await wordsRect(page, ...places.shift());
    await page.keyDown(' ', 'Space', 32, { text: ' ' });
    for (let i = 0; i < repeats; i++) await page.keyDown(' ', 'Space', 32, { text: ' ', repeat: true });
    await page.mouseDown(r.left - 2, r.top - 2);
    for (let i = 0; i < repeats; i++) await page.keyDown(' ', 'Space', 32, { text: ' ', repeat: true });
    await page.mouseMove(r.left + 20, r.top + 4);
    await page.mouseMove(r.right + 2, r.bottom + 2);
    await page.mouseUp(r.right + 2, r.bottom + 2);
    await page.keyUp(' ', 'Space', 32);
  };
  const rects = async () => (await savedNotes()).filter((n) => n.kind === 'rect').length;
  const notes0 = await rects();
  const created = async (n) => { const end = Date.now() + 10000; while ((await rects()) <= n) { if (Date.now() > end) assert.fail(`no rectangle Note ${n + 1}`); await new Promise((r) => setTimeout(r, 200)); } };
  await gesture(0);
  await created(notes0);
  assert.equal(await page.eval(`document.querySelector(${q(ta)}).value`), 'abc def', 'no stray space');
  await page.key('Escape', 'Escape', 27);
  // A long hold that repeats.
  await page.eval(`(() => { const t = document.querySelector(${q(ta)}); t.focus(); t.setSelectionRange(4, 7); })()`);
  await gesture(6);
  await created(notes0 + 1);
  assert.deepEqual(await page.eval(`(() => { const t = document.querySelector(${q(ta)}); return [t.value, t.selectionStart, t.selectionEnd]; })()`), ['abc def', 4, 7], 'text and selection as before');
  await page.key('Escape', 'Escape', 27);
  await page.eval(`document.querySelector(${q(ta)}).focus()`);
  await page.key('z', 'KeyZ', 90, process.platform === 'darwin' ? 4 : 2);
  assert.ok(!/ {2}|^ | $/.test(await page.eval(`document.querySelector(${q(ta)}).value`)), 'Undo brings back no spaces');
  // A Note's comment.
  await page.eval(`document.querySelector('.agent-panel .note-card') && document.querySelector('.agent-panel .note-card').click()`);
  const ni = await page.waitFor(`(() => { const x = document.querySelector('.agent-panel .note-card .note-input'); return x ? '.agent-panel .note-card .note-input' : null; })()`);
  await page.eval(`document.querySelector(${q(ni)}).focus()`);
  await page.type('why');
  await gesture(2);
  await created(notes0 + 2);
  assert.equal(await page.eval(`[...document.querySelectorAll('.agent-panel .note-card .note-input')].some((x) => x.value === 'why')`), true, 'the comment keeps its text');
  await page.key('Escape', 'Escape', 27);
  // The source editor (Split view).
  await page.click('[data-pdf-toolbar] [data-view=split]');
  await page.waitFor(`[...document.querySelectorAll('.cm-line')].some((l) => l.textContent.includes('Closing paragraph'))`);
  const line = await page.eval(`(() => { const l = [...document.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('Closing paragraph')); const r = l.getBoundingClientRect(); return { x: r.left + 4, y: r.top + r.height / 2 }; })()`);
  await page.clickAt(line.x, line.y);
  await page.key('Home', 'Home', 36);
  const doc0 = fs.readFileSync(path.join(repo, 'notepaper', 'paper.tex'), 'utf8');
  const lineText = () => page.eval(`[...document.querySelectorAll('.cm-line')].find((x) => x.textContent.includes('paragraph with ordinary')).textContent`);
  await pdfToolbar(page);
  await gesture(3);
  await created(notes0 + 3);
  assert.equal(await lineText(), 'Closing paragraph with ordinary words only.', 'the source line is as before');
  await page.key('Escape', 'Escape', 27);
  await page.clickAt(line.x, line.y);
  await page.key('z', 'KeyZ', 90, process.platform === 'darwin' ? 4 : 2);
  assert.ok(!/^ /.test(await lineText()), 'Undo brings back no spaces');
  fs.writeFileSync(path.join(repo, 'notepaper', 'paper.tex'), doc0);
  assert.deepEqual(page.errors, []);
});

// ---------------------------------------------------------------------------
// update13 Part 4, update15 §1: a PDF that PDF.js can't open says so and offers
// Delete PDF and a prompt to copy for the agent.

const DAMAGED_PAPER = '\\documentclass{article}\\begin{document}Damaged paper test, page one.\\end{document}\n';
async function buildDamagedPaper() {
  const root = 'dmg/main.tex';
  fs.mkdirSync(path.join(repo, 'dmg'), { recursive: true });
  if (!fs.existsSync(path.join(repo, root))) fs.writeFileSync(path.join(repo, root), DAMAGED_PAPER);
  const post = (url, body) => fetch(`${base}${url}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  await post('/api/paper/open', { repo, file: root });
  await post('/api/paper/build', { repo, root, force: true });
  const deadline = Date.now() + 60000;
  for (;;) {
    const st = await (await fetch(`${base}/api/paper/status?repo=${encodeURIComponent(repo)}&root=${root}`)).json();
    if (st.status.pdf && st.status.state !== 'building' && st.status.ok) return st.status;
    if (Date.now() > deadline) assert.fail(`no PDF: ${JSON.stringify(st.status)}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}
const GARBAGE = '%PDF-1.7\n1 0 obj << /Type /Catalog /Pages 2 0 R >>\nendobj\n%% cut off by a second writer';

test('a damaged compiled PDF: after one retry the message with Delete PDF and Copy a prompt for the agent; Delete PDF deletes it and builds, and the PDF opens; briefly damaged opens without it', { skip: skip || (!LATEXMK && 'latexmk is not installed') }, async () => {
  const st = await buildDamagedPaper();
  const pdf = path.join(repo, 'dmg', 'main.pdf');
  assert.equal(st.pdfRel, 'dmg/main.pdf');
  assert.ok(fs.existsSync(path.join(repo, 'dmg', 'main.log')), 'built beside the main file');
  assert.ok(!fs.existsSync(path.join(repo, '.webaitex-local', 'build')));
  const good = fs.readFileSync(pdf);
  // Damaged and left so: a retry, then the message.
  fs.writeFileSync(pdf, GARBAGE);
  const page = await newPage(workbench('dmg/main.tex'));
  await page.waitFor('!!document.querySelector("[data-pdf-damaged]")', 20000);
  const msg = await page.eval(`document.querySelector('[data-pdf-damaged]').textContent`);
  assert.match(msg, /The PDF is damaged, maybe because two builds wrote it at the same time\./);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-pdf-damaged] button')].map((b) => b.textContent)`), ['Delete PDF', 'Copy a prompt for the agent']);
  // The prompt for the agent.
  await page.eval(`(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__copied.push(t); } } }); })()`);
  await page.eval(`[...document.querySelectorAll('[data-pdf-damaged] button')].find((b) => b.textContent === 'Copy a prompt for the agent').click()`);
  await page.waitFor('window.__copied.length === 1');
  assert.equal(await page.eval('window.__copied[0]'), "WebAiTeX builds this paper by itself after your changes. Don't build it yourself from now on, even if the project's instructions allow it.");
  // Delete PDF: the PDF and its SyncTeX go, a build follows; the PDF opens and the message goes.
  const deleted = new Promise((resolve) => { const w = fs.watch(path.join(repo, 'dmg'), () => { if (!fs.existsSync(pdf)) { w.close(); resolve(true); } }); });
  await page.eval(`[...document.querySelectorAll('[data-pdf-damaged] button')].find((b) => b.textContent === 'Delete PDF').click()`);
  assert.equal(await deleted, true, 'the damaged PDF was deleted');
  await page.waitFor('!document.querySelector("[data-pdf-damaged]") && document.querySelectorAll(".pdf-page canvas, .pdf-page .textLayer span").length > 0', 60000);
  assert.ok(fs.readFileSync(pdf, 'latin1').trimEnd().endsWith('%%EOF'));
  await page.close();
  // Damaged only briefly: fixed while the viewer waits, it opens without the message.
  fs.writeFileSync(pdf, GARBAGE);
  const page2 = await newPage(workbench('dmg/main.tex'));
  await page2.waitFor('!!document.querySelector("[data-pdf-waiting]")', 20000);
  fs.writeFileSync(pdf, good);
  await page2.waitFor('!document.querySelector("[data-pdf-waiting]") && document.querySelectorAll(".pdf-page .textLayer span").length > 0', 20000);
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(await page2.eval('!!document.querySelector("[data-pdf-damaged]")'), false);
  assert.deepEqual(page.errors, []);
  assert.deepEqual(page2.errors, []);
});

test('a damaged standalone PDF shows the error only, with no Delete PDF', { skip }, async () => {
  fs.writeFileSync(path.join(repo, 'broken.pdf'), GARBAGE);
  const page = await newPage(workbench('broken.pdf'));
  await page.waitFor('!!document.querySelector(".pdf-error")', 20000);
  await new Promise((r) => setTimeout(r, 3500));
  assert.equal(await page.eval('!!document.querySelector("[data-pdf-damaged]")'), false);
  assert.equal(await page.eval(`[...document.querySelectorAll('.pdf-error button')].length`), 0);
});

// ---------------------------------------------------------------------------
// update14: Settings → Agents → Codex → Defaults: the Model dropdown. It used to
// be placed against the sidebar (which clips it) and never showed. The model
// list is stubbed (Codex signed in, two models, loaded after a delay).

function codexCapsStub(real) {
  const models = [
    { id: 'stub-sol', model: 'stub-sol', displayName: 'Stub-Sol', description: 'the default', efforts: ['low', 'high'], speeds: [], isDefault: true },
    { id: 'stub-astra', model: 'stub-astra', displayName: 'Stub-Astra', description: 'another', efforts: ['low'], speeds: [] },
  ];
  const caps = { ...real.capabilities, codex: { ...(real.capabilities.codex || {}), models, nativeDefaults: { model: 'stub-sol', modelName: 'Stub-Sol' } } };
  const auth = { ...real.auth, codex: { signedIn: true, signInCommand: 'codex login', detail: '' } };
  const json = (o) => ({ status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) });
  return async (url, method) => {
    const u = new URL(url);
    if (u.pathname === '/api/agents/capabilities' && method === 'GET') return json({ ...real, capabilities: caps, auth });
    if (u.pathname === '/api/agents/refresh-models' && method === 'POST') { await new Promise((r) => setTimeout(r, 1500)); return json({ capabilities: caps }); }
    return null;
  };
}

test('Settings → Codex → Defaults → Model: one click opens a visible menu (also at the bottom of a short window), usable while models load; the choice and Use CLI default stay selected after leaving the page', { skip }, async () => {
  const real = await (await fetch(`${base}/api/agents/capabilities`)).json();
  const before = (await (await fetch(`${base}/api/settings`)).json()).settings.agentDefaults;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    for (const height of [900, 520]) {
      const page = await newPage(workbench(), { intercept: codexCapsStub(real), height });
      await page.waitFor('!!document.querySelector("[data-activity=files]")');
      const openCodex = async () => {
        for (let i = 0; i < 4; i++) { if (!(await page.eval(`(() => { const b = document.querySelector('.settings-back'); if (b) b.click(); return !!b; })()`))) break; await sleep(100); }
        await page.eval(`(() => { const b = document.querySelector('[data-activity="files"]'); if (b && document.querySelector('.settings-panel')) b.click(); })()`);
        await sleep(200);
        await page.eval(`document.querySelector('[data-activity="settings"], [aria-label="Settings"]').click()`);
        await page.click('.settings-cat[data-page="agents"]');
        await page.waitFor(`[...document.querySelectorAll('.settings-panel button')].some((b) => /Codex/.test(b.textContent))`);
        await page.eval(`[...document.querySelectorAll('.settings-panel button')].find((b) => /Codex/.test(b.textContent)).click()`);
        await page.waitFor('!!document.querySelector(".model-picker-btn")');
      };
      const menu = () => page.eval(`(() => { const l = document.querySelector('.model-picker-list'); if (!l) return null; const r = l.getBoundingClientRect(); const opts = [...l.querySelectorAll('[role=option]')];
        const shown = opts.filter((o) => { const q = o.getBoundingClientRect(); const h = document.elementFromPoint(q.left + 8, q.top + q.height / 2); return h && o.contains(h); }).map((o) => o.dataset.model || 'default');
        const b = document.querySelector('.model-picker-btn').getBoundingClientRect();
        const attached = Math.abs(r.top - b.bottom - 4) < 2 || Math.abs(b.top - r.bottom - 4) < 2;
        const sidebar = document.querySelector('.sidebar');
        return { top: r.top, bottom: r.bottom, shown, loading: !!l.querySelector('.menu-label'), up: l.classList.contains('up'), attached, sidebarScroll: sidebar ? sidebar.scrollTop : 0 }; })()`);
      const clickOption = async (model) => {
        const at = await page.eval(`(() => { const o = document.querySelector('.model-picker-list [role=option]${model ? `[data-model="${model}"]` : ':not([data-model])'}'); const r = o.getBoundingClientRect(); return { x: r.left + 10, y: r.top + r.height / 2 }; })()`);
        await page.clickAt(at.x, at.y);
      };
      await openCodex();
      // In the short window: the button at the bottom edge of the scrolling settings page.
      if (height < 900) await page.eval(`(() => { const sc = document.querySelector('.model-picker-btn').closest('.panel-body'); const b = document.querySelector('.model-picker-btn'); sc.scrollTop += b.getBoundingClientRect().bottom - sc.getBoundingClientRect().bottom + 2; })()`);
      const btn = await page.eval(`(() => { const r = document.querySelector('.model-picker-btn').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      await page.clickAt(btn.x, btn.y);
      const loading = await menu();
      assert.ok(loading && loading.loading, `${height}: the menu is open and loading: ${JSON.stringify(loading)}`);
      assert.ok(loading.shown.includes('default'), `${height}: Use CLI default is visible while loading: ${JSON.stringify(loading)}`);
      await page.waitFor(`!!document.querySelector('.model-picker-list [data-model="stub-astra"]')`);
      await sleep(100);
      const loaded = await menu();
      assert.deepEqual(loaded.shown, ['default', 'stub-sol', 'stub-astra'], `${height}: every option is visible: ${JSON.stringify(loaded)}`);
      assert.ok(loaded.top >= 0 && loaded.bottom <= height, `${height}: inside the window: ${JSON.stringify(loaded)}`);
      assert.ok(loading.attached && loaded.attached, `${height}: the menu hangs from its button: ${JSON.stringify({ loading, loaded })}`);
      assert.equal(loaded.sidebarScroll, 0, 'the sidebar itself never scrolls');
      // A model: picked, then still selected after leaving and reopening the page.
      await clickOption('stub-astra');
      await page.waitFor(`!document.querySelector('.model-picker-list') && document.querySelector('.model-picker-btn').dataset.saved === 'stub-astra'`);
      await openCodex();
      assert.match(await page.eval(`document.querySelector('.model-picker-btn').textContent`), /Stub-Astra/);
      // Use CLI default: the same (the button scrolled into view, as before).
      await page.eval(`document.querySelector('.model-picker-btn').scrollIntoView({ block: 'nearest' })`);
      const b2 = await page.eval(`(() => { const r = document.querySelector('.model-picker-btn').getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      await page.clickAt(b2.x, b2.y);
      assert.ok((await menu()).shown.includes('default'));
      await clickOption(null);
      await page.waitFor(`!document.querySelector('.model-picker-list') && document.querySelector('.model-picker-btn').dataset.saved === ''`);
      await openCodex();
      assert.match(await page.eval(`document.querySelector('.model-picker-btn').textContent`), /Use CLI default \(Stub-Sol\)/);
      assert.deepEqual(page.errors, []);
      await page.close();
    }
  } finally {
    await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ agentDefaults: before }) });
  }
});

// update14: a custom display name and icon per harness (appearance only).
/** A filled w × h PNG (a model icon to upload through the API). */
function pngIcon(w, h, rgba = [200, 30, 30, 255]) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: w }, () => Buffer.from(rgba))]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array.from({ length: h }, () => row)))), chunk('IEND', Buffer.alloc(0))]);
}
/** Upload a PNG through the API; its icon name. */
const uploadIcon = async (buf) => (await (await fetch(`${base}/api/icons`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', Origin: base }, body: buf })).json()).name;
/** A Settings → Agents row, in order: its icons ('harness' | 'model:<svg length>' | 'model:<uploaded icon name>') and texts; its status. */
const agentRow = (page, a) => page.eval(`(() => {
  const row = document.querySelector('.settings-cat.agent-entry[data-agent=${a}]'); const label = row.querySelector('[data-agent-label]');
  const parts = [...label.children].map((e) => e.dataset.icon === 'harness' ? 'harness:' + e.innerHTML.length : e.dataset.icon === 'model' ? (e.dataset.uploadedIcon ? 'model:' + e.dataset.uploadedIcon : 'model:' + e.innerHTML.length) : e.textContent);
  return { parts, text: label.textContent, status: row.querySelector('.status-pill').textContent };
})()`);
/** Open Settings → Agents (the list). */
async function openAgentList(page) {
  for (let i = 0; i < 4; i++) { if (!(await page.eval(`(() => { const b = document.querySelector('.settings-back'); if (b) b.click(); return !!b; })()`))) break; await new Promise((r) => setTimeout(r, 100)); }
  await page.eval(`(() => { if (!document.querySelector('.settings-cat[data-page="agents"]')) document.querySelector('button.act.settings').click(); })()`);
  await page.waitFor(`!!document.querySelector('.settings-cat[data-page="agents"]')`);
  await page.eval(`document.querySelector('.settings-cat[data-page="agents"]').click()`);
  await page.waitFor('!!document.querySelector(".settings-cat.agent-entry[data-agent=claude] .status-pill")');
  await page.waitFor(`![...document.querySelectorAll('.agent-entry .status-pill')].some((p) => p.textContent === '…')`, 30000);
}

test('Settings → Agents shows "harness + model" with an icon each; everywhere else the model\'s name; Customize: the list, the sidebar, the panel; off restores the native look and keeps the values', { skip }, async () => {
  const setAppearance = (v) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ agentAppearance: v }) });
  const PANDA = await uploadIcon(pngIcon(64, 64, [20, 20, 20, 255]));
  try {
    await setAppearance({ codex: { enabled: false, name: '', icon: '' }, claude: { enabled: false, name: '', icon: '' } });
    const page = await openPage([]);
    await openAgentList(page);
    // Without customizing: (Codex) Codex + (OpenAI) GPT, (Claude Code) Claude Code + (Claude) Claude; the two icons differ.
    const codex = await agentRow(page, 'codex');
    const claude = await agentRow(page, 'claude');
    assert.deepEqual([codex.parts[1], codex.parts[2], codex.parts[4]], ['Codex', '+', 'GPT']);
    assert.deepEqual([claude.parts[1], claude.parts[2], claude.parts[4]], ['Claude Code', '+', 'Claude']);
    for (const r of [codex, claude]) {
      assert.match(r.parts[0], /^harness:/);
      assert.match(r.parts[3], /^model:\d+$/);
      assert.notEqual(r.parts[0].slice(8), r.parts[3].slice(6), 'the harness and model icons differ');
      assert.match(r.status, /^(Signed in|Not signed in)$/);
    }
    // The sidebar, the panel title and input: the model's name.
    assert.equal(await page.eval(`document.querySelector('[data-activity=codex]').title`), 'GPT');
    assert.equal(await page.eval(`document.querySelector('[data-activity=claude]').title`), 'Claude');
    // Customized: Qwen and an uploaded icon for Codex: the native harness icon, "Codex", "+", the uploaded icon, "Qwen".
    assert.ok((await setAppearance({ codex: { enabled: true, name: 'Qwen', icon: PANDA } })).ok);
    await page.waitFor(`(document.querySelector('.settings-cat.agent-entry[data-agent=codex] [data-part=model]') || {}).textContent === 'Qwen'`);
    let r = await agentRow(page, 'codex');
    assert.deepEqual([r.parts[0], ...r.parts.slice(1)], [codex.parts[0], 'Codex', '+', `model:${PANDA}`, 'Qwen']);
    assert.match(r.status, /^(Signed in|Not signed in)$/);
    // A name only: the native model icon and "Qwen"; an icon only: the uploaded icon and "GPT".
    await setAppearance({ codex: { enabled: true, name: 'Qwen', icon: '' } });
    await page.waitFor(`!document.querySelector('.settings-cat.agent-entry[data-agent=codex] [data-uploaded-icon]')`);
    r = await agentRow(page, 'codex');
    assert.deepEqual(r.parts.slice(3), [codex.parts[3], 'Qwen']);
    await setAppearance({ codex: { enabled: true, name: '', icon: PANDA } });
    await page.waitFor(`(document.querySelector('.settings-cat.agent-entry[data-agent=codex] [data-part=model]') || {}).textContent === 'GPT'`);
    r = await agentRow(page, 'codex');
    assert.deepEqual(r.parts.slice(3), [`model:${PANDA}`, 'GPT']);
    await setAppearance({ codex: { enabled: false } });

    // Claude, through the form: DeepSeek and an uploaded SVG.
    await page.click('.settings-cat.agent-entry[data-agent=claude]');
    await page.waitFor('!!document.querySelector("#agent-appearance input[type=checkbox]") && !!document.querySelector("#sign-in")', 30000);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.settings-panel section[id]')].map((s) => s.id).filter((id) => ['sign-in', 'agent-appearance', 'agent-defaults'].includes(id))`), ['sign-in', 'agent-appearance', 'agent-defaults']);
    assert.equal(await page.eval(`document.querySelector('#agent-appearance input[type=checkbox]').checked`), false);
    assert.equal(await page.eval(`!!document.querySelector('[data-setting=agent-name]')`), false);
    await page.click('#agent-appearance input[type=checkbox]');
    await page.waitFor('!!document.querySelector("[data-setting=agent-name]")');
    const type = (sel, v) => page.eval(`(() => { const el = document.querySelector(${q(sel)}); el.focus(); el.value = ${q(v)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.blur(); return true; })()`);
    await type('[data-setting=agent-name]', 'DeepSeek');
    const saved = async () => (await (await fetch(`${base}/api/settings`)).json()).settings.agentAppearance.claude;
    const svg = path.join(tmp, 'whale.svg');
    fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="5" fill="#1e5ac8"/></svg>');
    await page.chooseFile([svg], () => page.click('[data-setting=agent-icon] [data-action=upload-icon]'));
    for (let i = 0; i < 50 && !(await saved()).icon; i++) await new Promise((r) => setTimeout(r, 100));
    const WHALE_SVG = (await saved()).icon;
    assert.deepEqual(await saved(), { enabled: true, name: 'DeepSeek', icon: WHALE_SVG });
    assert.match(WHALE_SVG, /^[0-9a-f]{20}\.png$/);
    // Not an image: refused with a message, nothing saved.
    const txt = path.join(tmp, 'not-an-image.txt');
    fs.writeFileSync(txt, 'hello');
    await page.chooseFile([txt], () => page.click('[data-setting=agent-icon] [data-action=upload-icon]'));
    await page.waitFor(`/SVG, PNG, JPEG or WebP/.test((document.querySelector('#agent-appearance [role=alert]') || {}).textContent || '')`);
    assert.equal((await saved()).icon, WHALE_SVG);
    // The list.
    await page.click('.settings-back');
    await page.waitFor(`(document.querySelector('.settings-cat.agent-entry[data-agent=claude] [data-part=model]') || {}).textContent === 'DeepSeek'`);
    assert.deepEqual((await agentRow(page, 'claude')).parts.slice(1), ['Claude Code', '+', `model:${WHALE_SVG}`, 'DeepSeek']);
    assert.deepEqual((await agentRow(page, 'codex')).parts.slice(1), ['Codex', '+', codex.parts[3], 'GPT']);
    // The sidebar: the uploaded icon, and the name in its tooltip.
    assert.equal(await page.eval(`document.querySelector('[data-activity=claude] [data-uploaded-icon]').dataset.uploadedIcon`), WHALE_SVG);
    assert.equal(await page.eval(`document.querySelector('[data-activity=claude]').title`), 'DeepSeek');
    assert.equal(await page.eval(`!!document.querySelector('[data-activity=codex] [data-uploaded-icon]')`), false);
    // The panel: the name in the input; the model field shows the model, not the name.
    await page.click('[data-activity=claude]');
    await page.waitFor(`[...document.querySelectorAll('.agent-panel[data-agent=claude] textarea, .agent-panel[data-agent=claude] [contenteditable]')].some((e) => /Message DeepSeek/.test(e.getAttribute('aria-label') || ''))`);
    assert.doesNotMatch(await page.eval(`(document.querySelector('.agent-panel[data-agent=claude] .model-btn') || {}).textContent || ''`), /DeepSeek/);
    // The phone: the drawer's tabs and the top bar's agent button.
    const phone = await newPage(workbench(), { phone: true });
    await phone.waitFor('!!document.querySelector("[data-action=open-agent]")');
    const top = await phone.eval(`[...document.querySelectorAll('[data-action=open-agent]')].map((b) => b.title)`);
    assert.ok(top.every((x) => ['DeepSeek', 'GPT'].includes(x)), top.join());
    await phone.click('[data-action=open-agent]');
    await phone.waitFor('!!document.querySelector("[data-pane=claude]")');
    assert.deepEqual(await phone.eval(`['codex', 'claude'].map((a) => (document.querySelector('[data-pane=' + a + ']') || {}).textContent || null)`), ['GPT', 'DeepSeek']);
    await phone.close();
    opened.splice(opened.indexOf(phone), 1);
    // Off: native everywhere, the values kept.
    assert.ok((await setAppearance({ claude: { enabled: false } })).ok);
    await page.mouseTo(700, 600); // a hovered icon's title is in its tooltip
    await page.waitFor(`!document.querySelector('[data-activity=claude] [data-uploaded-icon]') && document.querySelector('[data-activity=claude]').title === 'Claude'`);
    assert.deepEqual(await saved(), { enabled: false, name: 'DeepSeek', icon: WHALE_SVG });
    assert.deepEqual(page.errors, []);
  } finally {
    await setAppearance({ codex: { enabled: false, name: '', icon: '' }, claude: { enabled: false, name: '', icon: '' } });
  }
});

// ---------------------------------------------------------------------------
// update15 §2: in the phone layout, a space typed into the empty input accepts
// the suggested next message; the desktop layout is unchanged. The suggestion
// is stubbed through the workspace (as if saved after a reply).

const SUGGESTED = 'Check the proof of Lemma 2 again';
const SUGGEST_TA = '.agent-panel[data-agent=claude] textarea.general-input';
// The conversation the Claude panel shows: new, or one an earlier test left open.
let shownClaudeKeys = ['claude:new'];
async function suggestionPage({ phone, suggest = true }) {
  const at = Date.now();
  const stub = suggest ? Object.fromEntries([...shownClaudeKeys, 'codex:new'].map((k) => [k, { text: SUGGESTED, handled: false, at }])) : {};
  const r = await fetch(`${base}/api/repo/workspace/patch`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, patch: { suggestions: stub, draftStore: null, activity: 'claude' } }) });
  assert.ok(r.ok);
  const page = await newPage(workbench(), phone ? { phone: true } : undefined);
  if (phone) {
    await page.waitFor('!!document.querySelector("[data-action=open-agent]")');
    await page.click('[data-action=open-agent]');
    if (!(await page.eval('!!document.querySelector(".agent-panel[data-agent=claude]")'))) await page.click('[data-pane=claude]');
  } else {
    await page.waitFor('!!document.querySelector("[data-activity=claude]")');
    await showClaudePanel(page);
  }
  await page.waitFor(`!!document.querySelector(${q(SUGGEST_TA)})`);
  const shown = await page.eval(`(() => { const id = document.querySelector('.agent-panel[data-agent=claude]').dataset.sessionId; return 'claude:' + (id || 'new'); })()`);
  if (suggest && !shownClaudeKeys.includes(shown)) {
    // Stub the suggestion for that conversation too, and open the page again.
    shownClaudeKeys = [...shownClaudeKeys, shown];
    await closeSuggestionPage(page);
    return suggestionPage({ phone, suggest });
  }
  if (suggest) await page.waitFor('!!document.querySelector(".agent-panel[data-agent=claude] .suggestion-key")');
  await page.eval(`document.querySelector(${q(SUGGEST_TA)}).focus()`);
  return page;
}
const taValue = (page) => page.eval(`document.querySelector(${q(SUGGEST_TA)}).value`);
const suggestionShown = (page) => page.eval('!!document.querySelector(".agent-panel[data-agent=claude] .suggestion-key")');
async function closeSuggestionPage(page) {
  await page.close();
  opened.splice(opened.indexOf(page), 1);
  await new Promise((r) => setTimeout(r, 600));
}

test('phone layout: a space in the empty input accepts the suggestion, with no space; the hint says Space', { skip }, async () => {
  const page = await suggestionPage({ phone: true });
  assert.equal(await page.eval('window.innerWidth <= 760'), true);
  assert.equal(await page.eval('document.querySelector(".agent-panel[data-agent=claude] .suggestion-key").textContent'), 'Space');
  // (A quick hint's text, for assistive technology; none is shown for touch.)
  assert.equal(await page.eval('document.querySelector(".agent-panel[data-agent=claude] .suggestion-key").getAttribute("aria-description")'), 'Type a space or tap to accept');
  assert.equal(await page.eval(`document.querySelector(${q(SUGGEST_TA)}).getAttribute('aria-label')`), `Message Claude. Suggested: ${SUGGESTED}. Type a space to accept.`);
  await page.type(' ');
  await page.waitFor(`document.querySelector(${q(SUGGEST_TA)}).value === ${q(SUGGESTED)}`);
  assert.equal(await taValue(page), SUGGESTED);
  assert.deepEqual(await page.eval(`(() => { const el = document.querySelector(${q(SUGGEST_TA)}); return [el.selectionStart, el.selectionEnd]; })()`), [SUGGESTED.length, SUGGESTED.length]);
  assert.deepEqual(page.errors, []);
});

// iOS Safari's keyboard: the window keeps its size and only the visual viewport is smaller (and may be moved down).
const FAKE_VV = `(() => {
  const vv = new EventTarget(); const st = { height: null, top: 0 };
  Object.defineProperties(vv, { height: { get: () => st.height ?? innerHeight }, offsetTop: { get: () => st.top }, width: { get: () => innerWidth }, offsetLeft: { get: () => 0 }, scale: { get: () => 1 } });
  Object.defineProperty(window, 'visualViewport', { get: () => vv });
  window.__vv = (height, top = 0, tell = true) => { st.height = height; st.top = top; if (tell) vv.dispatchEvent(new Event('resize')); };
})()`;

test('phone: the interface is laid out to the visible height (update37): the field and its Send row stay above a keyboard and its candidate bar, a finger moves the interface while typing, and closing puts everything back', { skip }, async () => {
  const page = await newPage(workbench(), { phone: true, init: FAKE_VV });
  await page.waitFor('!!document.querySelector("[data-action=open-agent]")');
  await page.click('[data-action=open-agent]');
  await page.waitFor('!!document.querySelector(".m-drawer .agent-panel")');
  if (!(await page.eval('!!document.querySelector(".agent-panel[data-agent=claude]")'))) await page.click('[data-pane=claude]');
  await page.waitFor(`!!document.querySelector(${q(SUGGEST_TA)})`);
  const boxesOf = () => page.eval(`(() => { const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom) }; }; return { drawer: r('.m-drawer'), field: r(${q(SUGGEST_TA)}), row: r('.agent-panel[data-agent=claude] .composer-row') }; })()`);
  const settled = () => page.eval('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
  const before = await boxesOf();
  await page.eval(`document.querySelector(${q(SUGGEST_TA)}).focus()`);
  // The keyboard, its candidate bar, another input method, the page moved by Safari; landscape.
  const fits = async (height, top, what) => {
    const b = await boxesOf();
    assert.equal(b.drawer.top, top, what); assert.equal(b.drawer.bottom, top + height, what);
    assert.ok(b.field.top >= top && b.field.bottom - b.field.top >= 40, `${what}: ${JSON.stringify(b)}`);
    assert.ok(b.field.bottom <= b.row.top + 1 && b.row.bottom <= top + height, `${what}: ${JSON.stringify(b)}`);
  };
  for (const [h, top] of [[720, 0], [508, 0], [464, 0], [420, 60], [300, 0], [250, 0]]) {
    await page.eval(`window.__vv(${h}, ${top})`); await settled();
    await fits(h, top, `${h} at ${top}`);
  }
  // A long draft.
  await page.type(Array.from({ length: 12 }, (_, i) => `line ${i}`).join(' and more words '));
  await page.eval('window.__vv(400, 0)'); await settled();
  await fits(400, 0, 'a long draft');
  // A report that comes without an event is noticed too.
  await page.eval(`(() => { const f = document.querySelector(${q(SUGGEST_TA)}); f.blur(); window.__vv(844, 0); window.__vv(430, 0, false); f.focus(); })()`);
  await page.waitFor(`Math.round(document.querySelector('.m-drawer').getBoundingClientRect().bottom) === 430`, 3000);
  // The report is late: a drag on the composer's row moves the whole interface, up and down.
  await page.eval('window.__vv(844, 0)'); await settled();
  const full = await boxesOf();
  await page.touchDrag(150, full.row.top - 3, 150, full.row.top - 253);
  const up = await boxesOf();
  assert.ok(up.row.bottom < full.row.bottom - 200 && up.drawer.top < -200, JSON.stringify(up));
  await page.touchDrag(150, up.row.bottom + 5, 150, up.row.bottom + 105); // below the row: the long draft itself scrolls
  assert.ok((await boxesOf()).row.top > up.row.top + 60);
  // Typing ends: back in its place, and a drag moves nothing.
  await page.eval('document.activeElement.blur()');
  await page.waitFor(`document.querySelector('.m-drawer').getBoundingClientRect().top === 0`, 2000);
  await page.touchDrag(150, full.row.top - 3, 150, full.row.top - 253);
  const end = await boxesOf();
  assert.deepEqual(end.drawer, before.drawer);
  assert.equal(end.row.bottom, before.row.bottom);
  assert.equal(await page.eval(`[document.scrollingElement, document.body, ...document.querySelectorAll('#app, .mobile-app, .m-drawer, .m-drawer-body')].every((e) => e.scrollTop === 0)`), true);
  assert.deepEqual(page.errors, []);
});

// update37: photos from the library or the camera; pasting an image alone still attaches it.
test('phone: an image button in the composer and a Note\'s question field: several photos become attachments, a HEIC goes to the server\'s converter, a pasted image too; none on the desktop (update37)', { skip }, async () => {
  const page = await openPdf('book.pdf', { phone: true });
  // (Only a HEIC's header: that the server's converter gets it is what counts here; test/heic.test.js converts.)
  const heic = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypheic'), Buffer.alloc(64, 7)]).toString('base64');
  const pick = (scope, names) => page.eval(`(async () => {
    const input = document.querySelector(${q(scope)} + ' [data-image-picker]');
    let opened = 0; input.click = () => { opened += 1; };
    document.querySelector(${q(scope)} + ' [data-action=attach-images]').click();
    const c = document.createElement('canvas'); c.width = 8; c.height = 8; c.getContext('2d').fillRect(0, 0, 8, 8);
    const png = await new Promise((r) => c.toBlob(r, 'image/png'));
    const heic = Uint8Array.from(atob('${heic}'), (x) => x.charCodeAt(0));
    const d = new DataTransfer();
    for (const n of ${JSON.stringify(names)}) d.items.add(/heic$/i.test(n) ? new File([heic], n, { type: 'image/heic' }) : new File([png], n, { type: 'image/png' }));
    input.files = d.files; input.dispatchEvent(new Event('change', { bubbles: true }));
    return [opened, input.accept, input.multiple];
  })()`);
  const paste = (field) => page.eval(`(async () => {
    const c = document.createElement('canvas'); c.width = 8; c.height = 8;
    const png = await new Promise((r) => c.toBlob(r, 'image/png'));
    const d = new DataTransfer(); d.items.add(new File([png], 'image.png', { type: 'image/png' }));
    document.querySelector(${q(field)}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: d }));
  })()`);
  const chips = (scope, n) => page.waitFor(`document.querySelectorAll(${q(`${scope} .attach-chips img`)}).length === ${n} && [...document.querySelectorAll(${q(`${scope} .attach-chips img`)})].every((i) => i.complete && i.naturalWidth > 0)`, 20000);
  // A Note's question field.
  await page.eval(`document.querySelector('.m-rect').click()`);
  await page.waitFor(`document.querySelector('.m-rect').classList.contains('active')`);
  const pane = await page.eval(`(({ left, top }) => ({ left, top }))(document.querySelector('.pdf-scroll').getBoundingClientRect())`);
  await page.touchDrag(pane.left + 80, pane.top + 120, pane.left + 240, pane.top + 200);
  await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
  assert.deepEqual(await pick('.note-popup', ['a.png', 'b.png', 'IMG_1.HEIC']), [1, 'image/*', true]);
  // The damaged HEIC says why in its place, and goes with × (test/imageupload.test.js: progress).
  await page.waitFor(`/converted/.test(document.querySelector('.note-popup [data-phase=failed]')?.textContent || '')`, 20000);
  await page.eval(`document.querySelector('.note-popup [data-phase=failed] [data-action=cancel-upload]').click()`);
  await chips('.note-popup', 2);
  await paste('.note-popup textarea');
  await chips('.note-popup', 3);
  const box = await page.eval(`(() => { const r = (s) => document.querySelector('.note-popup ' + s).getBoundingClientRect(); const [a, b, c] = [r('.note-image'), r('.note-send'), r('.note-input-box')]; return [a.right <= b.left + 1, b.right <= c.right, a.width >= 30]; })()`);
  assert.deepEqual(box, [true, true, true]);
  // The composer.
  await page.eval(`document.querySelector('.m-drawer-btn').click()`);
  await page.waitFor(`!!document.querySelector('.m-panes [data-pane=claude]')`);
  await page.eval(`document.querySelector('.m-panes [data-pane=claude]').click()`);
  await page.waitFor(`!!document.querySelector('.composer-row [data-action=attach-images]')`);
  assert.deepEqual(await pick('.composer-row', ['c.png', 'd.png']), [1, 'image/*', true]);
  await chips('.general', 2);
  await paste('.general textarea');
  await chips('.general', 3);
  const row = await page.eval(`(() => { const b = document.querySelector('.composer-row [data-action=attach-images]').getBoundingClientRect(); const s = document.querySelector('.composer-row [data-action=send]').getBoundingClientRect(); return [b.width > 20, b.right <= innerWidth, s.right <= innerWidth]; })()`);
  assert.deepEqual(row, [true, true, true]);
  assert.deepEqual(page.errors, []);
  const desk = await openPage(['notes.md']);
  await showClaudePanel(desk);
  await desk.waitFor(`!!document.querySelector('.composer-row [data-action=send]')`);
  assert.equal(await desk.eval(`document.querySelectorAll('[data-action=attach-images], [data-image-picker]').length`), 0);
});

test('phone: a Note\'s question field low on the page stays visible above the keyboard (update37)', { skip }, async () => {
  const page = await openPdf('book.pdf', { phone: true, init: FAKE_VV });
  await page.eval(`document.querySelector('.m-rect').click()`);
  await page.waitFor(`document.querySelector('.m-rect').classList.contains('active')`);
  const pane = await page.eval(`(({ left, right, bottom }) => ({ left, right, bottom }))(document.querySelector('.pdf-scroll').getBoundingClientRect())`);
  // (The drag inside page 2, wherever an earlier test left the book.)
  await page.eval(`(() => { const s = document.querySelector('.pdf-scroll'); s.scrollTop += document.querySelector('.pdf-page[data-page="2"]').getBoundingClientRect().top - ${pane.bottom - 300}; })()`);
  await new Promise((r) => setTimeout(r, 500));
  await page.touchDrag(pane.left + 80, pane.bottom - 260, pane.left + 240, pane.bottom - 180);
  await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
  await page.eval(`document.querySelector('.note-popup textarea').focus()`);
  for (const h of [508, 420, 330]) {
    await page.eval(`window.__vv(${h}, 0)`);
    await page.waitFor(`(() => { const b = document.querySelector('.note-popup textarea').getBoundingClientRect(); const s = document.querySelector('.note-popup .note-send').getBoundingClientRect(); return b.top >= 0 && b.bottom <= ${h} && s.bottom <= ${h} && b.height > 20; })()`, 3000).catch(async (e) => { throw new Error(`${h}: ${await page.eval(`JSON.stringify([document.querySelector('.note-popup textarea').getBoundingClientRect(), document.querySelector('.pdf-scroll').getBoundingClientRect()])`)} ${e.message}`); });
  }
  await page.eval('document.activeElement.blur(); window.__vv(844, 0)');
  await page.waitFor(`Math.round(document.querySelector('.mobile-app').getBoundingClientRect().height) === 844`, 2000);
  assert.deepEqual(page.errors, []);
});

test('phone layout: a space while composing does not accept', { skip }, async () => {
  const page = await suggestionPage({ phone: true });
  await page.eval(`document.querySelector(${q(SUGGEST_TA)}).dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true, data: '' }))`);
  await page.type(' ');
  await page.eval(`document.querySelector(${q(SUGGEST_TA)}).dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: ' ' }))`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await taValue(page), ' ');
  assert.deepEqual(page.errors, []);
});

test('phone layout: a space after text, or with no suggestion, is just a space', { skip }, async () => {
  let page = await suggestionPage({ phone: true });
  await page.type('a');
  await page.type(' ');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await taValue(page), 'a ');
  await closeSuggestionPage(page);
  page = await suggestionPage({ phone: true, suggest: false });
  assert.equal(await suggestionShown(page), false);
  await page.type(' ');
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await taValue(page), ' ');
  assert.deepEqual(page.errors, []);
});

test('desktop layout: a space dismisses the suggestion and stays; Tab still accepts', { skip }, async () => {
  let page = await suggestionPage({ phone: false });
  assert.equal(await page.eval('window.innerWidth > 760'), true);
  assert.equal(await page.eval('document.querySelector(".agent-panel[data-agent=claude] .suggestion-key").textContent'), 'Tab');
  await page.type(' ');
  await page.waitFor(`!document.querySelector(".agent-panel[data-agent=claude] .suggestion-key")`);
  assert.equal(await taValue(page), ' ');
  await closeSuggestionPage(page);
  page = await suggestionPage({ phone: false });
  await page.key('Tab', 'Tab', 9);
  await page.waitFor(`document.querySelector(${q(SUGGEST_TA)}).value === ${q(SUGGESTED)}`);
  assert.deepEqual(page.errors, []);
});

// ---------------------------------------------------------------------------
// One folder or two (§3): the desktop bridge says whether the app and the
// server share the files (This computer) or not (Another server).

const bridgeWithFiles = (files) => `(() => {
  const stub = function () { return stub; };
  const base = { files: ${JSON.stringify(files)}, projectsReady: () => {}, setRecent: () => {}, onMenu: () => () => {}, onOpenRequest: () => () => {}, localRoot: async () => ({ localRoot: null }) };
  window.webaitexDesktop = new Proxy(base, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k !== 'then' && k !== 'toJSON' ? stub : undefined) });
})();`;

test('the desktop app has the repository browser for every server, with Folders | Projects and the recent panel: This computer too', { skip }, async () => {
  for (const files of ['same', 'server']) {
    const page = await newPage(`${base}/`, { init: bridgeWithFiles(files) });
    await page.waitFor('!!document.querySelector(".home-browser .hb-row")');
    assert.deepEqual(await page.eval(`['.home-browser [data-browser-view=folders]', '.home-browser [data-browser-view=projects]', '.recent-panel .dir-tree'].map((s) => document.querySelectorAll(s).length)`), [1, 1, 1], files);
    assert.deepEqual(page.errors, [], files);
    await page.close();
    opened.splice(opened.indexOf(page), 1);
  }
});

// ---------------------------------------------------------------------------
// A Note's three choices (§7): Code, PDF, Screenshot.

const CITE_PAPER = String.raw`\documentclass{article}
\begin{document}
Results of \cite{ahl} show the bound holds everywhere in the disc.

Another paragraph follows here with ordinary words.
\begin{thebibliography}{9}
\bibitem{ahl} L. Ahlfors, Conformal invariants.
\end{thebibliography}
\end{document}
`;
/**
 * The cite paper in PDF view with the text tool; the source lookup (POST
 * /api/paper/reverse) waits while hold() is on, or fails with fail().
 */
async function openCitePaper() {
  await buildPaper('citepaper/paper.tex', CITE_PAPER);
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const lookup = { held: false, failing: false, waiters: [] };
  lookup.hold = () => { lookup.held = true; };
  lookup.release = () => { lookup.held = false; for (const w of lookup.waiters.splice(0)) w(); };
  const intercept = async (url, method) => {
    if (!url.includes('/api/paper/reverse') || method !== 'POST') return null;
    if (lookup.failing) return { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ found: false, reason: 'no SyncTeX match' }) };
    if (lookup.held) await new Promise((r) => lookup.waiters.push(r));
    return null;
  };
  const page = await newPage(workbench('citepaper/paper.tex'), { intercept });
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => s.textContent.includes('Results'))`, 20000);
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 0`); // (another test may have left it elsewhere)
  await pdfToolbar(page);
  return { page, lookup };
}
const quoteAsState = (page) => page.eval(`(() => {
  const g = document.querySelector('.note-popup .quote-as'); if (!g) return null;
  const o = {}; for (const b of g.querySelectorAll('[role=radio]')) o[b.dataset.quoteAs] = { on: b.getAttribute('aria-checked') === 'true', disabled: b.disabled, title: b.title };
  return o; })()`);
/** Select "from … to" (by default "Results … show") with the text tool. */
async function citeNote(page, word = 'Results', from = 'Results', to = 'show') {
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  const r = await wordsRect(page, word, from, to);
  const y = (r.top + r.bottom) / 2;
  await page.drag(r.left + 1, y, r.right - 1, y);
  await page.waitFor(`!!document.querySelector('.note-popup .quote-as')`, 15000);
}
/** The saved Note that satisfies pred, once the workspace is saved. */
async function savedNote(pred, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    const n = (await savedNotes()).find(pred);
    if (n) return n;
    if (Date.now() > end) assert.fail('the Note was not saved');
    await new Promise((r) => setTimeout(r, 200));
  }
}
const popupText = (page) => page.eval(`(document.querySelector('.note-popup .note-quote, .note-popup .source-quote') || {}).textContent || null`);

test('Code, PDF, Screenshot on a paper: PDF during the lookup, Code once the source is found; what each sends; a kept PDF; a failed lookup; a box with no text', { skip: paperSkip }, async () => {
  const { page, lookup } = await openCitePaper();
  // During the lookup: PDF, Code disabled with "Looking up the TeX source…".
  lookup.hold();
  await citeNote(page);
  let st = await quoteAsState(page);
  assert.deepEqual([st.pdf.on, st.code.on, st.code.disabled, st.code.title, st.screenshot.disabled], [true, false, true, 'Looking up the TeX source…', false]);
  assert.match(await popupText(page), /^“Results of \[1\] show”$/);
  assert.equal(await page.eval(`!!document.querySelector('.note-popup .quote-handle, .note-popup .reset-range')`), false, 'no handles or Reset for PDF');
  // Found: Code is chosen by itself and the source shows, with its handles.
  lookup.release();
  await page.waitFor(`(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).ariaChecked === 'true'`, 15000);
  assert.equal(await popupQuote(page), 'Results of \\cite{ahl} show');
  assert.ok(await page.eval(`!!document.querySelector('.note-popup .quote-handle.start')`));
  // Code sends \cite{…}; PDF sends [1] with file:lines; Screenshot the image.
  let prev = await sendPreviewText(page);
  assert.deepEqual(prev.source.map((x) => x.text), ['Results of \\cite{ahl} show']);
  assert.deepEqual(prev.links, ['citepaper/paper.tex:3']);
  await page.click('.note-popup [data-quote-as=pdf]');
  assert.match(await popupText(page), /^“Results of \[1\] show”$/);
  prev = await sendPreviewText(page);
  assert.deepEqual(prev.source, [], 'no source block');
  assert.deepEqual(prev.links, ['citepaper/paper.tex:3']);
  assert.match(prev.text, /Results of \[1\] show/);
  await page.click('.note-popup [data-quote-as=screenshot]');
  await page.waitFor(`!!document.querySelector('.note-popup img.note-shot')`, 10000);
  const saved = await savedNote((n) => n.quoteAs === 'screenshot' && n.capture && n.capture.uuid);
  assert.equal(saved.quote, 'Results of [1] show');
  prev = await sendPreviewText(page);
  assert.doesNotMatch(prev.text, /Results of/);
  await page.key('Escape', 'Escape', 27);

  // PDF chosen before the lookup ends stays on PDF.
  lookup.hold();
  await citeNote(page, 'bound', 'bound', 'everywhere');
  await page.click('.note-popup [data-quote-as=pdf]');
  lookup.release();
  await page.waitFor(`!(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).disabled`, 15000);
  await new Promise((r) => setTimeout(r, 400));
  st = await quoteAsState(page);
  assert.deepEqual([st.pdf.on, st.code.on, st.code.disabled], [true, false, false]);
  await page.key('Escape', 'Escape', 27);

  // A failed lookup: stays on PDF, Code disabled with the reason.
  lookup.failing = true;
  await citeNote(page, 'Another', 'Another', 'follows');
  await page.waitFor(`/no SyncTeX match/.test((document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).title || '')`, 15000);
  st = await quoteAsState(page);
  assert.deepEqual([st.pdf.on, st.code.disabled], [true, true]);
  await page.key('Escape', 'Escape', 27);
  lookup.failing = false;

  // A rectangle with no text: Screenshot, PDF disabled.
  await scrollToPage(page, 1, 0.6);
  await page.click('[data-pdf-toolbar] [data-tool=rect]');
  const pr = await pageRect(page, 1);
  await page.drag(pr.left + pr.width * 0.4, pr.top + pr.height * 0.72, pr.left + pr.width * 0.6, pr.top + pr.height * 0.8);
  await page.waitFor(`!!document.querySelector('.note-popup .quote-as')`, 15000);
  st = await quoteAsState(page);
  assert.deepEqual([st.screenshot.on, st.pdf.disabled, st.pdf.title], [true, true, 'No extractable text in the selection']);
  assert.equal(await page.eval(`!!document.querySelector('.note-popup .quote-handle, .note-popup .reset-range')`), false, 'no handles for Screenshot');
  await page.waitFor(`!!document.querySelector('.note-popup img.note-shot')`, 10000);
  const box = await savedNote((n) => n.kind === 'rect' && n.capture && n.capture.uuid);
  assert.equal(box.quoteAs, undefined, 'the default is not stored');
  await page.key('Escape', 'Escape', 27);
  await page.click('[data-pdf-toolbar] [data-tool=normal]');
  assert.deepEqual(page.errors, []);
});

test('the message preview keeps a TeX quotation as source when the paper\'s macros arrive while it is open', { skip: paperSkip }, async () => {
  const { page } = await openCitePaper();
  await page.eval(`(() => { const real = window.fetch; window.fetch = async (u, o) => { const r = await real(u, o); if (/\\/api\\/paper\\/(display|notes)/.test(String(u))) { window.__held = (window.__held || 0) + 1; while (!window.__go) await new Promise((f) => setTimeout(f, 50)); } return r; }; })()`);
  await citeNote(page);
  await page.waitFor(`(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).ariaChecked === 'true'`, 15000);
  await showClaudePanel(page);
  await page.click('.agent-panel[data-agent=claude] .split-btn .arrow');
  await page.waitFor(`[...document.querySelectorAll('.send-menu .pop-item')].some((b) => /Preview & edit message/.test(b.textContent))`);
  await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => /Preview & edit message/.test(b.textContent)).click()`);
  await page.waitFor(`!!document.querySelector('.preview-dialog')`);
  await page.eval(`[...document.querySelectorAll('.preview-dialog [role=tab]')].find((b) => /Send preview/.test(b.textContent)).click()`);
  const quotes = () => page.eval(`[...document.querySelectorAll('.send-preview blockquote.source-q')].map((b) => b.textContent)`);
  await page.waitFor(`!!document.querySelector('.send-preview blockquote') && window.__held > 0`, 10000);
  assert.deepEqual(await quotes(), ['Results of \\cite{ahl} show']);
  await page.eval('window.__go = true');
  await new Promise((r) => setTimeout(r, 1500));
  assert.deepEqual(await quotes(), ['Results of \\cite{ahl} show'], 'after the macros');
  assert.deepEqual(page.errors, []);
});

test('Code, PDF, Screenshot on a standalone PDF: no Code; PDF by default, then Screenshot', { skip }, async () => {
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const pdf = await openPdf('book.pdf');
  await scrollToPage(pdf, 2, 0);
  const line = await spanRect(pdf, '/^\\w+ \\w+ \\w+ \\w+ \\w+/', 2);
  await pdfToolbar(pdf);
  await pdf.click('[data-pdf-toolbar] [data-tool=text]');
  await pdf.drag(line.left + 1, (line.top + line.bottom) / 2, line.left + 80, (line.top + line.bottom) / 2);
  await pdf.waitFor(`!!document.querySelector('.note-popup .quote-as')`);
  const st = await quoteAsState(pdf);
  assert.deepEqual(Object.keys(st), ['pdf', 'screenshot']);
  assert.equal(st.pdf.on, true);
  assert.equal(st.pdf.title, 'Send the text as it appears in the PDF');
  assert.equal(st.screenshot.title, 'Send a screenshot of the selection');
  await pdf.click('.note-popup [data-quote-as=screenshot]');
  await pdf.waitFor(`!!document.querySelector('.note-popup img.note-shot')`, 10000);
  await pdf.click('.note-popup [data-quote-as=pdf]');
  await pdf.waitFor(`!document.querySelector('.note-popup img.note-shot')`);
  await pdf.click('[data-pdf-toolbar] [data-tool=normal]');
  assert.deepEqual(pdf.errors, []);
});

// ---------------------------------------------------------------------------
// Pressing a handle (§8): nothing already on screen moves.

/** Positions in the Note around the quotation box: handles, sent words (by text), header buttons, the comment field. */
const quoteSnap = (page, card) => page.eval(`(() => {
  const box = document.querySelector(${q(`${card} .source-quote`)}); const note = box.closest('.note-card');
  const at = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top]; };
  const words = {}; for (const w of box.querySelectorAll('.quote-rows.mid .quote-word')) words[w.textContent] = at(w);
  return { handles: [...box.querySelectorAll('.quote-handle')].map(at), words, head: [...note.querySelectorAll('.note-head button')].map(at), input: at(note.querySelector('.note-input')) };
})()`);
function samePlaces(a, b, what, { handles = true } = {}) {
  const close = (p, r) => Math.abs(p[0] - r[0]) <= 0.5 && Math.abs(p[1] - r[1]) <= 0.5;
  assert.equal(a.handles.length, b.handles.length, `${what}: handles`);
  if (handles) a.handles.forEach((p, i) => assert.ok(close(p, b.handles[i]), `${what}: handle ${i} ${p} → ${b.handles[i]}`));
  for (const [w, p] of Object.entries(a.words)) if (b.words[w]) assert.ok(close(p, b.words[w]), `${what}: "${w}" ${p} → ${b.words[w]}`);
  a.head.forEach((p, i) => assert.ok(close(p, b.head[i]), `${what}: header button ${i}`));
  assert.ok(close(a.input, b.input), `${what}: the comment field`);
}
/** While pressed: the context rows show above and below, the first line's start on its own row ending in "…". */
const pressedRows = (page, card) => page.eval(`(() => {
  const box = document.querySelector(${q(`${card} .source-quote`)}); if (!box.classList.contains('pressed')) return null;
  const before = box.querySelector('.quote-rows.before'); const mid = box.querySelector('.quote-rows.mid'); const after = box.querySelector('.quote-rows.after');
  const lb = box.getBoundingClientRect(); const vis = (e) => { const r = e.getBoundingClientRect(); return r.bottom > lb.top + 1 && r.top < lb.bottom - 1; };
  return { before: before && before.textContent, cut: !!before && before.classList.contains('cut') && getComputedStyle(before, '::after').content, beforeVisible: !!before && vis(before), afterVisible: !!after && vis(after), separate: !!before && before.getBoundingClientRect().bottom <= mid.getBoundingClientRect().top + 0.5, layerTop: lb.top };
})()`);

async function pressChecks(page, card) {
  const s0 = await quoteSnap(page, card);
  assert.deepEqual(Object.keys(s0.words), ['echo', 'foxtrot', 'golf', 'hotel', 'india']);
  // Pointer down, no move.
  const h = await page.eval(`(() => { const r = document.querySelector(${q(`${card} .quote-handle.start`)}).getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2 }; })()`);
  await page.mouseDown(h.x, h.y);
  await page.waitFor(`!!document.querySelector(${q(`${card} .source-quote.pressed`)})`);
  const rows = await pressedRows(page, card);
  assert.ok(rows.before.endsWith('Alpha bravo charlie delta '), rows.before);
  assert.equal(rows.cut, '"…"');
  assert.ok(rows.separate && rows.beforeVisible && rows.afterVisible, JSON.stringify(rows));
  samePlaces(s0, await quoteSnap(page, card), 'pressed');
  // Drag the start handle three words to the left, into the context: what was on screen stays.
  const bravo = await page.eval(`(() => { const box = document.querySelector(${q(`${card} .source-quote .quote-rows.before`)}); const w = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.nodeValue.indexOf('bravo'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); return { x: b.left + 1, y: b.top + b.height / 2 }; } } return null; })()`);
  await page.mouseMove(h.x - 3, h.y);
  await page.mouseMove(bravo.x, bravo.y);
  await page.waitFor(`/bravo/.test([...document.querySelectorAll(${q(`${card} .source-quote .quote-part.sent`)})].map((e) => e.textContent).join(''))`);
  samePlaces(s0, await quoteSnap(page, card), 'dragged', { handles: false });
  assert.ok(Math.abs((await quoteSnap(page, card)).handles[1][1] - s0.handles[1][1]) <= 0.5, 'the other handle stays');
  // Back where it started, released: every position as before.
  await page.mouseMove(h.x, h.y);
  await page.mouseUp(h.x, h.y);
  await page.waitFor(`!document.querySelector(${q(`${card} .source-quote.pressed`)})`);
  await page.waitFor(`!document.querySelector(${q(`${card} .reset-range`)})`);
  samePlaces(s0, await quoteSnap(page, card), 'released');
  // Tab onto the handle: the same.
  await page.eval(`document.querySelector(${q(`${card} .quote-handle.start`)}).focus()`);
  await page.waitFor(`!!document.querySelector(${q(`${card} .source-quote.pressed`)})`);
  assert.ok((await pressedRows(page, card)).beforeVisible);
  samePlaces(s0, await quoteSnap(page, card), 'focused');
  await page.eval('document.activeElement.blur()');
  await page.waitFor(`!document.querySelector(${q(`${card} .source-quote.pressed`)})`);
  samePlaces(s0, await quoteSnap(page, card), 'blurred');
}

test('pressing a handle moves nothing on screen: in a popup, near the top of the window, and with Tab', { skip: paperSkip }, async () => {
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  await resetMargins('notepaper/paper.pdf'); // an earlier test's drag may have moved an edge by hand, hiding the first line
  const page = await openNotePaper('text');
  // The top of the view, whatever an earlier test left: no room for the browser's selection autoscroll
  // (the first line is near the top of the view at full width).
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 0`);
  await new Promise((r) => setTimeout(r, 400));
  await textNote(page, 'echo', 'echo', 'india');
  assert.equal(await popupQuote(page), 'echo foxtrot golf hotel india');
  await pressChecks(page, '.note-popup');
  // The popup at the top of the window: the layer is clamped to the visible area; the quotation still doesn't move.
  await page.eval(`(() => { const sc = document.querySelector('.pdf-scroll'); const p = document.querySelector('.note-popup'); sc.scrollTop += p.getBoundingClientRect().top - sc.getBoundingClientRect().top - 2; })()`);
  await new Promise((r) => setTimeout(r, 300));
  const s0 = await quoteSnap(page, '.note-popup');
  const h = await page.eval(`(() => { const r = document.querySelector('.note-popup .quote-handle.end').getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2 }; })()`);
  await page.mouseDown(h.x, h.y);
  await page.waitFor(`!!document.querySelector('.note-popup .source-quote.pressed')`);
  const rows = await pressedRows(page, '.note-popup');
  const top = await page.eval(`Math.max(0, document.querySelector('.pdf-scroll').getBoundingClientRect().top)`);
  assert.ok(rows.layerTop >= top - 0.5, `clamped: ${rows.layerTop} ≥ ${top}`);
  samePlaces(s0, await quoteSnap(page, '.note-popup'), 'clamped');
  await page.mouseUp(h.x, h.y);
  await page.waitFor(`!document.querySelector('.note-popup .source-quote.pressed')`);
  samePlaces(s0, await quoteSnap(page, '.note-popup'), 'clamped, released');
  await page.key('Escape', 'Escape', 27);
  await page.click('[data-pdf-toolbar] [data-tool=normal]');
  assert.deepEqual(page.errors, []);
});

// ---------------------------------------------------------------------------
// Ctrl+Tab: next / previous document tab in the desktop app (from the prompt box too); nothing in a browser.

test('Ctrl+Tab and Ctrl+Shift+Tab: in the desktop app the document tabs, and the prompt tabs from the prompt box (update29); in a browser nothing', { skip }, async () => {
  fs.writeFileSync(path.join(repo, 'tab-one.md'), '# One\n');
  fs.writeFileSync(path.join(repo, 'tab-two.md'), '# Two\n');
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const TAB = ['Tab', 'Tab', 9];
  const selectedDraft = (page) => page.eval(`(document.querySelector('.draft-tab[aria-selected=true]') || {}).dataset?.pos || null`);
  for (const inDesktop of [true, false]) {
    const page = await openPage(['tab-one.md', 'tab-two.md'], inDesktop ? { init: bridgeWithFiles('same') } : undefined);
    assert.match(await activeTitle(page), /tab-two\.md/);
    // The document tabs (focus in the document area): the next one in the strip (wrapping; an earlier
    // test may have left other tabs open), and back.
    const docTabs = `[...document.querySelectorAll('[role=tab][data-tab-id]')]`;
    const selectedDoc = () => page.eval(`${docTabs}.findIndex((t) => t.getAttribute('aria-selected') === 'true')`);
    const n = await page.eval(`${docTabs}.length`);
    const i0 = await selectedDoc();
    await page.click('[role=tab][data-tab-id][aria-selected=true]');
    await page.key(...TAB, 2);
    if (inDesktop) await page.waitFor(`${docTabs}.findIndex((t) => t.getAttribute('aria-selected') === 'true') === ${(i0 + 1) % n}`);
    else { await new Promise((r) => setTimeout(r, 300)); assert.match(await activeTitle(page), /tab-two\.md/, 'a browser: nothing'); }
    await page.key(...TAB, 2 | 8);
    if (inDesktop) await page.waitFor(`/tab-two\\.md/.test((document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent || '')`);
    await page.key(...TAB, 2 | 8);
    if (inDesktop) await page.waitFor(`${docTabs}.findIndex((t) => t.getAttribute('aria-selected') === 'true') === ${(i0 + n - 1) % n}`);
    await page.key(...TAB, 2);
    if (inDesktop) await page.waitFor(`/tab-two\\.md/.test((document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent || '')`);
    assert.equal(await selectedDoc(), i0);
    // The prompt tabs, with focus in the prompt box: two drafts.
    await showClaudePanel(page);
    await page.waitFor('!!document.querySelector(".draft-plus")');
    if ((await page.eval('document.querySelectorAll(".draft-tab[role=tab]").length')) < 2) {
      // A blank draft is only added next to one with something in it.
      await page.click('.agent-panel[data-agent=claude] textarea');
      await page.type('first draft');
      await new Promise((r) => setTimeout(r, 600));
      await page.eval(`document.querySelector('.draft-plus').click()`);
      // An empty draft goes when left: this one gets text too.
      await page.waitFor('document.querySelectorAll(".draft-tab[role=tab]").length >= 2');
      await page.click('.agent-panel[data-agent=claude] textarea');
      await page.type('second draft');
      await new Promise((r) => setTimeout(r, 600));
    }
    await page.waitFor('document.querySelectorAll(".draft-tab[role=tab]").length >= 2');
    await page.click('.agent-panel[data-agent=claude] textarea');
    const d0 = await selectedDraft(page);
    const i1 = await selectedDoc();
    await page.key(...TAB, 2);
    if (inDesktop) {
      // From a prompt field: the prompt tabs (update29), the document tab stays and a prompt field keeps the focus.
      await page.waitFor(`(document.querySelector('.draft-tab[aria-selected=true]') || {}).dataset?.pos !== ${JSON.stringify(String(d0))}`);
      assert.equal(await selectedDoc(), i1, 'the document tabs stay');
      await page.waitFor(`!!document.activeElement && document.activeElement.matches('.agent-panel[data-agent=claude] .general-input')`);
      await page.key(...TAB, 2 | 8);
      await page.waitFor(`(document.querySelector('.draft-tab[aria-selected=true]') || {}).dataset?.pos === ${JSON.stringify(String(d0))}`);
    } else {
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(await selectedDraft(page), d0, 'a browser: nothing');
      assert.equal(await selectedDoc(), i1, 'a browser: nothing');
    }
    assert.deepEqual(page.errors, []);
    await page.close();
    opened.splice(opened.indexOf(page), 1);
  }
});

// ---------------------------------------------------------------------------
// 0.3.2

/** The text lines of page n as the text layer lays them out: { top, bottom, left, right, text } (client px), top to bottom. */
const pageLines = (page, n) => page.eval(`(() => {
  const spans = [...document.querySelectorAll('.pdf-page[data-page="${n}"] .textLayer span')].filter((s) => s.textContent.trim() && s.getBoundingClientRect().height > 4);
  const rs = spans.map((s) => ({ s, r: s.getBoundingClientRect() })).sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left);
  const lines = [];
  for (const { s, r } of rs) {
    const l = lines.find((x) => Math.abs(x.top - r.top) < 2);
    if (l) { l.parts.push({ left: r.left, text: s.textContent }); l.left = Math.min(l.left, r.left); l.right = Math.max(l.right, r.right); l.bottom = Math.max(l.bottom, r.bottom); }
    else lines.push({ top: r.top, bottom: r.bottom, left: r.left, right: r.right, parts: [{ left: r.left, text: s.textContent }] });
  }
  return lines.map((l) => ({ top: l.top, bottom: l.bottom, left: l.left, right: l.right, text: l.parts.sort((a, b) => a.left - b.left).map((p) => p.text).join(' ') }));
})()`);
const squeeze = (s) => s.replace(/\s+/g, '');
/** A point at x between client heights y0 and y1 that hits no text (the middle of that run): the space between two lines. */
const blankBetween = (page, x, y0, y1, at = 0.5) => page.eval(`(() => {
  const ys = [];
  for (let y = ${y0}; y <= ${y1}; y += 0.25) { const e = document.elementFromPoint(${x}, y); if (e && e.closest('.textLayer') && !e.closest('.textLayer span')) ys.push(y); }
  return ys.length ? { x: ${x}, y: ys[Math.min(ys.length - 1, Math.floor(ys.length * ${at}))] } : null;
})()`);
const selectedText = (page) => page.eval('String(window.getSelection())');

test('PDF selection: a press in the space between lines starts at the next line, a release there ends at the nearest line; a drag from the blank bottom of a page; a drag on text as before', { skip }, async () => {
  const page = await openPdf('article.pdf');
  // Page 2: a full page of lines. A line well inside the view.
  await scrollToPage(page, 2, 0.15);
  await page.waitFor(`document.querySelectorAll('.pdf-page[data-page="2"] .textLayer span').length > 20`);
  const view = await page.eval(`(() => { const r = document.querySelector('.pdf-scroll').getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; })()`);
  const lines = (await pageLines(page, 2)).filter((l) => l.top > view.top + 80 && l.bottom < view.bottom - 80 && l.right - l.left > 300);
  assert.ok(lines.length > 6, `lines in view: ${lines.length}`);
  const [k, k1, k2, k3] = lines;
  // Consecutive lines of one paragraph.
  assert.ok(k1.top - k.bottom < 12 && k2.top - k1.bottom < 12 && k3.top - k2.bottom < 12, 'consecutive lines');
  // Pressed at the left of the space, nearer the next line: its last blank point (the blank run need not be centred).
  const gap = await blankBetween(page, k1.left + 3, k.top + (k.bottom - k.top) / 2, k1.top + (k1.bottom - k1.top) / 2, 1);
  assert.ok(!gap || k1.top - gap.y < gap.y - k.bottom, `nearer the next line: ${JSON.stringify({ gap, k: k.bottom, k1: k1.top })}`);
  assert.ok(gap, 'a point between the lines hits no text');
  const mid3 = { x: (k3.left + k3.right) / 2, y: (k3.top + k3.bottom) / 2 };
  await page.drag(gap.x, gap.y, mid3.x, mid3.y, 12);
  const s1 = squeeze(await selectedText(page));
  assert.ok(s1.startsWith(squeeze(k1.text) + squeeze(k2.text)), `starts at the start of the next line: ${s1.slice(0, 200)}`);
  const tail = s1.slice(squeeze(k1.text).length + squeeze(k2.text).length);
  assert.ok(tail.length > 0 && tail.length < squeeze(k3.text).length && squeeze(k3.text).startsWith(tail), `ends in the middle of the third line: ${JSON.stringify(tail)} of ${JSON.stringify(k3.text)}`);
  assert.equal(await page.eval(`document.querySelectorAll('.textLayer.selecting').length`), 0, 'no selecting class after the release');
  // Released in the space between two lines: the nearest line, not the end of the page.
  const k4 = lines[4];
  const gap34 = await blankBetween(page, (k4.left + k4.right) / 2, (k3.top + k3.bottom) / 2, (k4.top + k4.bottom) / 2);
  await page.eval('getSelection().removeAllRanges()'); // a press on selected text would drag it
  await page.drag(mid3.x, mid3.y, gap34.x, gap34.y, 12);
  const s2 = squeeze(await selectedText(page));
  // (At the pointer's x: some letters of this line, or the rest of it and the next line up to there.)
  const rest = squeeze(k3.text).slice(squeeze(k3.text).indexOf(s2.slice(0, 10)));
  assert.ok(s2.length < 6 ? squeeze(k3.text).includes(s2) : s2.startsWith(rest) && s2.length > rest.length && s2.length < rest.length + squeeze(k4.text).length * 0.75, `released between lines: ${s2.slice(0, 300)}`);
  // A drag starting on text, as before: from the middle of a line to the middle of the one two below.
  await page.eval('getSelection().removeAllRanges()');
  await page.drag((k.left + k.right) / 2, (k.top + k.bottom) / 2, (k2.left + k2.right) / 2, (k2.top + k2.bottom) / 2, 12);
  const s3 = squeeze(await selectedText(page));
  assert.ok(s3.includes(squeeze(k1.text)) && squeeze(k.text).endsWith(s3.slice(0, s3.indexOf(squeeze(k1.text)))) && s3.length < squeeze(k.text).length + squeeze(k1.text).length + squeeze(k2.text).length, `on text: ${s3.slice(0, 300)}`);
  // The last page: a drag up from the blank space below its last line.
  const last = await page.eval('document.querySelectorAll(".pdf-page").length');
  await scrollToPage(page, last, 0);
  await page.waitFor(`document.querySelectorAll('.pdf-page[data-page="${last}"] .textLayer span').length > 3`);
  const pr = await pageRect(page, last);
  const ll = (await pageLines(page, last)).filter((l) => l.right - l.left > 100);
  const body = ll.filter((l) => l.bottom < pr.bottom - 40);
  const end = body[body.length - 1];
  const up = body[body.length - 3];
  const blankY = Math.min(end.bottom + 60, pr.bottom - 20);
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop += ${Math.max(0, blankY - view.bottom + 40)}`);
  await new Promise((r) => setTimeout(r, 300));
  const shift = await page.eval(`document.querySelector('.pdf-page[data-page="${last}"]').getBoundingClientRect().top`) - pr.top;
  assert.ok(await page.eval(`!document.elementFromPoint(${(end.left + end.right) / 2}, ${blankY + shift}).closest('.textLayer span')`), 'the press is below the text');
  await page.eval('getSelection().removeAllRanges()');
  await page.drag((end.left + end.right) / 2, blankY + shift, (up.left + up.right) / 2, (up.top + up.bottom) / 2 + shift, 12);
  const s4 = squeeze(await selectedText(page));
  assert.ok(s4.endsWith(squeeze(end.text)), `ends at the end of the last line: ${s4.slice(-200)}`);
  assert.ok(s4.length < squeeze(up.text).length + squeeze(body[body.length - 2].text).length + squeeze(end.text).length, `starts in the middle of the line dragged to: ${s4.slice(0, 200)}`);
  assert.ok(!s4.includes(squeeze(ll[0].text)), 'not from the top of the page');
  assert.equal(await page.eval(`document.querySelectorAll('.textLayer.selecting').length`), 0);
  assert.deepEqual(page.errors, []);
});

const codeShown = `!!document.querySelector('.split-a:not(.split-prepared) .tex-pane .cm-editor')`;
const codeLine = (page) => page.eval(`(document.querySelector('.split-a:not(.split-prepared) .tex-pane .cm-activeLineGutter') || {}).textContent || null`);
test('Cmd/Ctrl+click on the PDF: the split view before the source lookup returns, then the code at the line; nothing found: back to the PDF view with the message', { skip: paperSkip }, async () => {
  await buildPaper('citepaper/paper.tex', CITE_PAPER);
  const lookup = { held: false, fail: false, waiters: [], requests: 0 };
  const intercept = async (url, method) => {
    if (!url.includes('/api/paper/reverse') || method !== 'POST') return null;
    lookup.requests += 1;
    if (lookup.held) await new Promise((r) => lookup.waiters.push(r));
    if (lookup.fail) return { status: 200, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ found: false, reason: 'No source location at this point' }) };
    return null;
  };
  const page = await newPage(workbench('citepaper/paper.tex'), { intercept });
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => s.textContent.includes('Results'))`, 20000);
  // The code is prepared while the PDF is read, hidden.
  await page.waitFor(`!!document.querySelector('.split-a.split-prepared .cm-editor')`, 15000);
  assert.equal(await page.eval(codeShown), false);
  await scrollToPage(page, 1, 0);
  const r = await wordsRect(page, 'bound', 'bound', 'holds');
  lookup.held = true;
  await page.clickAt(r.left + 2, (r.top + r.bottom) / 2, { modifiers: 2 });
  // The split view while the lookup is still on its way.
  await page.waitFor(codeShown, 5000);
  assert.equal(lookup.waiters.length, 1, 'the lookup has not returned');
  // It returns: the code at the line.
  lookup.held = false; for (const w of lookup.waiters.splice(0)) w();
  await page.waitFor(`(document.querySelector('.split-a:not(.split-prepared) .tex-pane .cm-activeLineGutter') || {}).textContent === '3'`, 10000);

  // Nothing found (after the split view appeared): the PDF view again, with the message.
  await page.click('[data-view=pdf]');
  await page.waitFor(`!${codeShown}`);
  lookup.held = true; lookup.fail = true;
  const n = lookup.requests;
  await page.clickAt(r.left + 2, (r.top + r.bottom) / 2, { modifiers: 2 });
  await page.waitFor(codeShown, 5000);
  assert.equal(lookup.requests, n + 1);
  lookup.held = false; for (const w of lookup.waiters.splice(0)) w();
  await page.waitFor(`!${codeShown} && [...document.querySelectorAll('.toast.error')].some((t) => t.textContent.includes('No source location at this point'))`, 10000);
  // Without a wait, nothing found: no split view at all, the message.
  const shown = await page.eval(`[...document.querySelectorAll('.toast')].map((t) => t.dataset.toastId)`);
  await page.clickAt(r.left + 2, (r.top + r.bottom) / 2, { modifiers: 2 });
  await page.waitFor(`[...document.querySelectorAll('.toast.error')].some((t) => !${q(shown)}.includes(t.dataset.toastId) && t.textContent.includes('No source location at this point'))`, 10000);
  assert.equal(await page.eval(codeShown), false);
  lookup.fail = false;
  assert.deepEqual(page.errors, []);
  await page.close();
});

/** Client rectangle of `text` in the visible code pane's line that contains it. */
const codeRect = (page, text) => page.waitFor(`(() => {
  const line = [...document.querySelectorAll('.split-a:not(.split-prepared) .cm-line')].find((l) => l.textContent.includes(${q(text)}));
  if (!line) return null;
  const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    const i = n.nodeValue.indexOf(${q(text)});
    if (i < 0) continue;
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${q(text)}.length);
    const b = r.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
  }
  return null;
})()`);
const codeSelection = (page) => page.eval(`(() => { const s = window.getSelection(); return s && document.querySelector('.split-a:not(.split-prepared) .cm-content').contains(s.anchorNode) ? s.toString() : null; })()`);
test('after Cmd/Ctrl+click on the PDF, the line jumped to can be drag-selected right away and after the flash; search marks stay; no second jump', { skip: paperSkip }, async () => {
  await buildPaper('citepaper/paper.tex', CITE_PAPER);
  const page = await newPage(workbench('citepaper/paper.tex'));
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => s.textContent.includes('Results'))`, 20000);
  await scrollToPage(page, 1, 0);
  const jump = async () => {
    await scrollToPage(page, 1, 0);
    const r = await wordsRect(page, 'bound', 'bound', 'holds');
    await page.clickAt(r.left + 2, (r.top + r.bottom) / 2, { modifiers: 2 });
    await page.waitFor(`(document.querySelector('.split-a:not(.split-prepared) .tex-pane .cm-activeLineGutter') || {}).textContent === '3'`, 10000);
  };
  const dragOver = async (text) => {
    const a = await codeRect(page, text);
    await page.drag(a.left + 1, (a.top + a.bottom) / 2, a.right - 1, (a.top + a.bottom) / 2);
    await new Promise((res) => setTimeout(res, 100));
    return codeSelection(page);
  };
  const marks = `!!document.querySelector('.split-a:not(.split-prepared) .cm-search-hit, .split-a:not(.split-prepared) .cm-search-current')`;
  await jump();
  // Right away (the line still flashing): a drag selects what it went over.
  assert.equal(await dragOver('Results of'), 'Results of', 'right after the jump');
  // After the flash: again.
  await new Promise((res) => setTimeout(res, 1700));
  assert.equal(await dragOver('the bound holds'), 'the bound holds', 'after the flash');
  // The file changes on disk (reloaded): no second jump (the cursor, put on line 5, stays there).
  const other = await codeRect(page, 'Another');
  await page.clickAt(other.left + 2, (other.top + other.bottom) / 2);
  await page.waitFor(`(document.querySelector('.split-a:not(.split-prepared) .cm-activeLineGutter') || {}).textContent === '5'`);
  const file = path.join(repo, 'citepaper', 'paper.tex');
  fs.writeFileSync(file, `${CITE_PAPER}\n`);
  await page.waitFor(`[...document.querySelectorAll('.split-a:not(.split-prepared) .cm-line')].length > ${CITE_PAPER.split('\n').length}`, 5000);
  await new Promise((res) => setTimeout(res, 800));
  assert.equal(await codeLine(page), '5', 'no jump after a reload');
  fs.writeFileSync(file, CITE_PAPER);
  await new Promise((res) => setTimeout(res, 1000));

  // With search marks ("paragraph", line 5): the flash leaves them, and the search does not take the selection back.
  await page.click('[data-view=pdf]');
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-action=find]');
  await page.waitFor('!!document.querySelector(".findbar .find-input")');
  await page.eval(`document.querySelector('.findbar .find-input').focus()`);
  await page.type('paragraph');
  await page.waitFor(marks.replaceAll(':not(.split-prepared)', '.split-prepared'), 5000);
  await jump();
  assert.ok(await page.eval(marks), 'the search marks stay during the flash');
  assert.equal(await dragOver('Results of'), 'Results of', 'right after the jump, with a search');
  await new Promise((res) => setTimeout(res, 1700));
  assert.ok(await page.eval(marks), 'the search marks stay after the flash');
  assert.equal(await dragOver('the bound holds'), 'the bound holds', 'after the flash, with a search');
  // A file changes in the repository (an agent, a build): the search is run again, and moves nothing.
  fs.writeFileSync(path.join(repo, 'citepaper', 'notes.txt'), `${Date.now()}\n`);
  await new Promise((res) => setTimeout(res, 1500));
  assert.equal(await codeSelection(page), 'the bound holds', 'the search does not take the selection back');
  fs.rmSync(path.join(repo, 'citepaper', 'notes.txt'), { force: true });
  assert.deepEqual(page.errors, []);
  await page.close();
});

const FILLER = (n, from = 1) => Array.from({ length: n }, (_, i) => `Filler paragraph ${i + from} goes on for a while so that its lines break and the page fills up with ordinary words.\n`).join('\n');
const POPUP_PAPER = String.raw`\documentclass{article}
\begin{document}
` + FILLER(12) + String.raw`
\noindent Pivotword alpha bravo charlie\hfill Endword

\noindent Secondword delta echo\hfill Sideword

` + FILLER(24, 13) + String.raw`
\end{document}
`;
/** Client rectangle of `word` in the PDF text layer (any page). */
const pdfWord = (page, word) => page.waitFor(`(() => {
  for (const s of document.querySelectorAll('.textLayer span')) {
    const n = s.firstChild; if (!n || n.nodeType !== 3) continue;
    const i = n.nodeValue.indexOf(${q(word)}); if (i < 0) continue;
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${q(word)}.length);
    const b = r.getBoundingClientRect(); if (!b.width) continue;
    return { left: b.left, right: b.right, top: b.top, bottom: b.bottom };
  }
  return null;
})()`);
/** Scroll the PDF so that `word` is at this fraction of the visible area's height. */
async function wordAt(page, word, frac) {
  const w = await pdfWord(page, word);
  await page.eval(`(() => { const sc = document.querySelector('.pdf-scroll'); const a = sc.getBoundingClientRect(); sc.scrollTop += ${(w.top + w.bottom) / 2} - (a.top + a.height * ${frac}); })()`);
  await new Promise((r) => setTimeout(r, 400));
  return pdfWord(page, word);
}
const rectOf = (page, sel) => page.eval(`(() => { const e = document.querySelector(${q(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, scrollH: e.scrollHeight, clientH: e.clientHeight, side: e.dataset.side, align: e.dataset.align }; })()`);
/** A text Note on `word`, its popup open: { popup, sel (the Note's mark), area }. */
async function wordNote(page, word) {
  if (!(await page.eval(`document.querySelector('[data-pdf-toolbar] [data-tool=text]').classList.contains('on')`))) await clickInPlace(page, '[data-pdf-toolbar] [data-tool=text]');
  const w = await pdfWord(page, word);
  const y = (w.top + w.bottom) / 2;
  await page.drag(w.left + 1, y, w.right - 1, y);
  await page.waitFor(`!!document.querySelector('.note-popup') && getComputedStyle(document.querySelector('.note-popup')).visibility === 'visible'`, 15000);
  return { popup: await rectOf(page, '.note-popup'), sel: await rectOf(page, '.pdf-note-anchor:last-of-type'), area: await rectOf(page, '.pdf-scroll') };
}
/** Click an element where it is (page.click scrolls it to the centre first). */
async function clickInPlace(page, sel) {
  const r = await rectOf(page, sel);
  await page.clickAt((r.left + r.right) / 2, (r.top + r.bottom) / 2);
}
const inside = (r, a) => r.top >= a.top - 0.5 && r.bottom <= a.bottom + 0.5 && r.left >= a.left - 0.5 && r.right <= a.right + 0.5;
const near = (a, b, d = 1.5) => Math.abs(a - b) <= d;

test('Note popups: above a Note in the lower half, below one in the upper half, right-aligned on the right, beside the selection without room; anchored and scrolling inside', { skip: paperSkip }, async () => {
  await buildPaper('popuppaper/paper.tex', POPUP_PAPER);
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  let page = await newPage(workbench('popuppaper/paper.tex'));
  await page.waitFor(`[...document.querySelectorAll('.textLayer span')].some((s) => s.textContent.includes('Pivotword'))`, 20000);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=text]');

  // Lower half: above, wholly inside the document area.
  await wordAt(page, 'Pivotword', 0.8);
  let n = await wordNote(page, 'Pivotword');
  assert.equal(n.popup.side, 'above');
  assert.ok(inside(n.popup, n.area), `inside: ${JSON.stringify(n)}`);
  assert.ok(n.popup.bottom <= n.sel.top - 9, 'above the selection');
  assert.equal(n.popup.align, 'left', 'a Note on the left: left edges');
  assert.ok(near(n.popup.left, n.sel.left), 'left edges line up');
  // Switching Code/PDF and dragging a handle: the bottom edge, the selection and the document stay.
  await page.waitFor(`(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).ariaChecked === 'true'`, 15000);
  const still = async (label) => {
    await new Promise((r) => setTimeout(r, 300));
    const p = await rectOf(page, '.note-popup'); const s = await rectOf(page, '.pdf-note-anchor:last-of-type');
    assert.ok(near(p.bottom, n.popup.bottom) && near(s.top, n.sel.top) && near(s.left, n.sel.left), `${label}: ${JSON.stringify({ p, s, before: n })}`);
    assert.equal(p.side, 'above', label);
  };
  const top0 = await page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
  await clickInPlace(page, '.note-popup [data-quote-as=pdf]');
  await still('PDF');
  await clickInPlace(page, '.note-popup [data-quote-as=code]');
  await page.waitFor(`!!document.querySelector('.note-popup .quote-handle.end')`, 10000);
  await still('Code');
  const h = await rectOf(page, '.note-popup .quote-handle.end');
  await page.drag(h.left + 2, (h.top + h.bottom) / 2, h.left - 40, (h.top + h.bottom) / 2, 10);
  await still('a handle dragged');
  assert.equal(await page.eval(`document.querySelector('.pdf-scroll').scrollTop`), top0, 'the document did not scroll');
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`);

  // Upper half: below.
  await wordAt(page, 'Secondword', 0.2);
  n = await wordNote(page, 'Secondword');
  assert.equal(n.popup.side, 'below');
  assert.ok(n.popup.top >= n.sel.bottom + 9 && inside(n.popup, n.area), JSON.stringify(n));
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`);

  // On the right: right edges line up, inside the visible area.
  await wordAt(page, 'Endword', 0.3);
  n = await wordNote(page, 'Endword');
  assert.equal(n.popup.align, 'right');
  assert.ok(near(n.popup.right, n.sel.right) && inside(n.popup, n.area), JSON.stringify(n));
  await page.key('Escape', 'Escape', 27);
  assert.deepEqual(page.errors, []);
  await page.close();

  // A short window: no room above or below; beside the selection (the wider side), its top level with it; the rest scrolls inside.
  page = await newPage(workbench('popuppaper/paper.tex'), { height: 400 });
  await page.waitFor(`[...document.querySelectorAll('.textLayer span')].some((s) => s.textContent.includes('Sideword'))`, 20000);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  await wordAt(page, 'Sideword', 0.5);
  n = await wordNote(page, 'Sideword');
  assert.ok(n.area.bottom - n.area.top < 2 * 258, `a short area: ${JSON.stringify(n.area)}`);
  assert.equal(n.popup.side, 'left', JSON.stringify(n));
  assert.ok(n.popup.right <= n.sel.left - 9 && near(n.popup.top, n.sel.top, 2) && inside(n.popup, n.area), JSON.stringify(n));
  assert.ok(n.popup.scrollH > n.popup.clientH, 'taller content scrolls inside the popup');
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

test('Note cards: only a preview of what is sent and the prompt; Locate opens the popup on the document, and the preview follows the range and the kind chosen there', { skip: paperSkip }, async () => {
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await openNotePaper('text');
  await textNote(page, 'charlie', 'charlie', 'echo');
  await page.waitFor(`(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).ariaChecked === 'true'`, 15000);
  const sent = await sentPart(page);
  assert.equal(sent, 'charlie delta echo');
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`);
  await showClaudePanel(page);
  const card = '.agent-panel .note-card.card';
  await page.waitFor(`!!document.querySelector(${q(card)})`);
  if (await page.eval(`document.querySelector(${q(card)}).classList.contains('collapsed')`)) await page.click(card);
  const preview = `${card} .note-preview-text`;
  await page.waitFor(`!!document.querySelector(${q(preview)})`);
  // No handles, Reset or context; the title row (with its icon switch since 0.4.1) and the prompt stay.
  assert.deepEqual(await page.eval(`['.quote-handle', '.reset-range', '.source-quote', '.quote-rows'].filter((s) => document.querySelector(${q(card)} + ' ' + s))`), []);
  assert.ok(await page.eval(`!!document.querySelector(${q(`${card} .note-head .note-num`)}) && !!document.querySelector(${q(`${card} .note-input`)})`));
  assert.deepEqual(await page.eval(`(() => { const e = document.querySelector(${q(preview)}); return [e.dataset.kind, e.textContent]; })()`), ['code', sent]);
  // Locate opens the popup on the document (the preview itself is only for reading and selecting, update24).
  await page.click(`${card} [data-action=locate-note]`);
  await page.waitFor(`!!document.querySelector('.note-popup .source-quote .quote-handle.end')`, 10000);
  // A narrower range there: the card follows.
  await page.eval(`document.querySelector('.note-popup .quote-handle.end').focus()`);
  await page.key('ArrowLeft', 'ArrowLeft', 37, WORD_KEY);
  assert.equal(await sentPart(page), 'charlie delta');
  await page.waitFor(`document.querySelector(${q(preview)}).textContent === 'charlie delta'`);
  await page.eval(`document.activeElement.blur()`); // a focused handle shows the context over the popup
  await page.waitFor(`!document.querySelector('.note-popup .source-quote.pressed')`);
  // PDF: the PDF text; Screenshot: a thumbnail.
  await clickInPlace(page, '.note-popup [data-quote-as=pdf]');
  await page.waitFor(`(() => { const e = document.querySelector(${q(preview)}); return !!e && e.dataset.kind === 'text' && e.textContent === 'charlie delta echo'; })()`);
  await clickInPlace(page, '.note-popup [data-quote-as=screenshot]');
  await page.waitFor(`!!document.querySelector(${q(`${card} .note-preview.shot img.note-shot`)})`, 10000);
  await page.key('Escape', 'Escape', 27);
  await page.click('[data-pdf-toolbar] [data-tool=normal]');
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

/** Click the first visible element matching sel, where it is. */
async function clickVisible(page, sel) {
  const r = await page.waitFor(`(() => { const e = [...document.querySelectorAll(${q(sel)})].find((x) => x.offsetParent); if (!e) return null; const b = e.getBoundingClientRect(); return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 }; })()`);
  await page.clickAt(r.x, r.y);
}
const visibleEl = (sel, expr) => `(() => { const e = [...document.querySelectorAll(${q(sel)})].find((x) => x.offsetParent); return e ? ${expr} : null; })()`;

test('Markdown task lists: a click in the preview ticks the box in the file (split and preview), Cmd/Ctrl+Z undoes it; a read-only file\'s boxes cannot be clicked', { skip }, async () => {
  const TASKS = '# Tasks\n\n- [ ] alpha\n- [x] bravo\n\nText after the list.\n';
  const file = path.join(repo, 'tasks.md');
  fs.writeFileSync(file, TASKS);
  const outside = path.join(tmp, 'outside-tasks');
  fs.mkdirSync(outside, { recursive: true });
  fs.writeFileSync(path.join(outside, 'ro.md'), '- [ ] locked\n');
  try { fs.symlinkSync(path.join(outside, 'ro.md'), path.join(repo, 'ro-tasks.md')); } catch { /* there */ }
  const page = await openPage(['tasks.md']);
  const box = (line) => `.md-doc li[data-line="${line}"] > input.md-task`;
  const onDisk = () => fs.readFileSync(file, 'utf8');
  const until = async (cond, label) => { const end = Date.now() + 8000; while (!cond()) { if (Date.now() > end) assert.fail(`${label}: ${JSON.stringify(onDisk())}`); await new Promise((r) => setTimeout(r, 100)); } };
  const UNDO = ['z', 'KeyZ', 90, process.platform === 'darwin' ? 4 : 2];

  // Split: the file and the source beside it.
  await clickVisible(page, '[data-view=split]');
  await page.waitFor(`[...document.querySelectorAll('.md-source .cm-line')].some((l) => l.textContent === '- [ ] alpha')`);
  await page.waitFor(visibleEl(box(3), '!e.disabled'));
  await clickVisible(page, box(3));
  await until(() => onDisk() === TASKS.replace('- [ ] alpha', '- [x] alpha'), 'ticked');
  await page.waitFor(`[...document.querySelectorAll('.md-source .cm-line')].some((l) => l.textContent === '- [x] alpha')`);
  await page.waitFor(visibleEl(box(3), 'e.checked'));
  // Each tick is written before the next click (a click while the previous write is still going is not taken).
  const settle = () => new Promise((r) => setTimeout(r, 600));
  await settle();
  await clickVisible(page, box(3));
  await until(() => onDisk() === TASKS, 'unticked');
  await page.waitFor(visibleEl(box(3), '!e.checked'));
  await settle();
  await clickVisible(page, box(3));
  await until(() => onDisk() === TASKS.replace('- [ ] alpha', '- [x] alpha'), 'ticked again');
  await settle();
  await page.key(...UNDO);
  await until(() => onDisk() === TASKS, 'undone in split');

  // Preview only (no editor): the same, through the file's history.
  await clickVisible(page, '[data-view=preview]');
  await page.waitFor(`!document.querySelector('.md-source .cm-editor')`);
  await page.waitFor(visibleEl(box(4), '!e.disabled && e.checked'));
  await settle();
  const top = await page.eval(visibleEl('.md-scroll', 'e.scrollTop'));
  await clickVisible(page, box(4));
  await until(() => onDisk() === TASKS.replace('- [x] bravo', '- [ ] bravo'), 'unticked in the preview');
  await page.waitFor(visibleEl(box(4), '!e.checked'));
  assert.equal(await page.eval(visibleEl('.md-scroll', 'e.scrollTop')), top, 'the page does not jump');
  await page.key(...UNDO);
  await until(() => onDisk() === TASKS, 'undone in the preview');
  await page.waitFor(visibleEl(box(4), 'e.checked'));
  await clickVisible(page, '[data-view=split]');

  // A read-only file: disabled, "Read-only", a click changes nothing.
  await page.click(`.panel-body.tree .tree-row[data-path="ro-tasks.md"]`);
  await page.waitFor(visibleEl(box(1), 'e.disabled && e.title === "Read-only"'));
  await clickVisible(page, box(1));
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(fs.readFileSync(path.join(outside, 'ro.md'), 'utf8'), '- [ ] locked\n');
  assert.equal(await page.eval(visibleEl(box(1), 'e.checked')), false);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('Settings → This Project: Reset WebAiTeX state for this repository…, with the confirmation; it empties .webaitex-local/ and reopens the repository; the page is not there without a repository', { skip }, async () => {
  const other = path.join(tmp, 'reset-repo');
  fs.mkdirSync(path.join(other, '.webaitex-local'), { recursive: true });
  if (!fs.existsSync(path.join(other, '.git'))) execFileSync('git', ['init', '-q', other]);
  fs.writeFileSync(path.join(other, 'notes.md'), '# Notes\n');
  const marker = path.join(other, '.webaitex-local', 'marker.txt');
  fs.writeFileSync(marker, 'old state\n');
  const openSettings = (p) => p.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); return !!b; })()`);
  let page = await newPage(pageUrl(base, other));
  await page.waitFor('!!document.querySelector("[data-activity=files]")');
  await openSettings(page);
  const btn = '.settings-panel [data-action=reset-repo-state]';
  await page.waitFor(`!!document.querySelector('.settings-reset [data-action=restore-all-settings]')`);
  assert.equal(await page.eval(`!!document.querySelector(${q(btn)})`), false, 'no longer on the first page');
  assert.equal(await page.eval(`document.querySelector('.settings-cat').dataset.page`), 'project', 'the first page');
  await page.click('.settings-cat[data-page=project]');
  await page.waitFor(`!!document.querySelector(${q(btn)})`);
  assert.equal(await page.eval(`document.querySelector(${q(btn)}).title`), 'Empty this repository’s .webaitex-local/: tabs, reading positions, unsent drafts, the trash, its settings, type and tags, review snapshots and build caches');
  await page.click(btn);
  await page.waitFor(`!!document.querySelector('.modal .modal-title') && document.querySelector('.modal .modal-title').textContent.includes('reset-repo')`);
  await page.click('.modal .modal-actions .btn.primary');
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((t) => t.textContent.includes('reset'))`, 10000);
  assert.equal(fs.existsSync(marker), false, 'the old state is gone');
  await page.waitFor('!!document.querySelector("[data-activity=files]")'); // the repository is open again
  assert.deepEqual(page.errors, []);
  await page.close();
  // No repository open: no such page.
  page = await newPage(`${base}/`);
  await new Promise((r) => setTimeout(r, 1000));
  if (await openSettings(page)) {
    await page.waitFor(`!!document.querySelector('.settings-reset')`);
    assert.equal(await page.eval(`!!document.querySelector('.settings-cat[data-page=project]') || !!document.querySelector(${q(btn)})`), false);
  }
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('tab shortcuts: the document pair switches document tabs from the prompt box (text and focus stay), the prompt pair switches prompt tabs from the document area; Settings lists all four, changeable', { skip }, async () => {
  fs.writeFileSync(path.join(repo, 'tab-one.md'), '# One\n');
  fs.writeFileSync(path.join(repo, 'tab-two.md'), '# Two\n');
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await openPage(['tab-one.md', 'tab-two.md']);
  const ALT_SHIFT = 1 | 8;
  const docTabs = `[...document.querySelectorAll('[role=tab][data-tab-id]')]`;
  const selectedDoc = () => page.eval(`${docTabs}.findIndex((t) => t.getAttribute('aria-selected') === 'true')`);
  const selectedDraft = () => page.eval(`(document.querySelector('.draft-tab[aria-selected=true]') || {}).dataset?.pos || null`);
  const n = await page.eval(`${docTabs}.length`);
  await showClaudePanel(page);
  await page.waitFor('!!document.querySelector(".draft-plus")');
  const box = '.agent-panel[data-agent=claude] textarea';
  // Two prompt tabs.
  await page.click(box);
  await page.type('first draft');
  await new Promise((r) => setTimeout(r, 600));
  await page.eval(`document.querySelector('.draft-plus').click()`);
  await page.waitFor('document.querySelectorAll(".draft-tab[role=tab]").length >= 2');
  await page.click(box);
  await page.type('second draft');
  await new Promise((r) => setTimeout(r, 600));
  // Focus in the prompt: Alt+Shift+S → the next document tab; the text, caret and focus stay.
  await page.click(box);
  const before = await page.eval(`(() => { const t = document.querySelector(${q(box)}); return { v: t.value, s: t.selectionStart }; })()`);
  const d0 = await selectedDraft();
  const i0 = await selectedDoc();
  await page.key('S', 'KeyS', 83, ALT_SHIFT);
  await page.waitFor(`${docTabs}.findIndex((t) => t.getAttribute('aria-selected') === 'true') === ${(i0 + 1) % n}`);
  assert.deepEqual(await page.eval(`(() => { const t = document.querySelector(${q(box)}); return { v: t.value, s: t.selectionStart }; })()`), before, 'the prompt text stays');
  assert.ok(await page.eval(`document.activeElement === document.querySelector(${q(box)})`), 'the prompt keeps the focus');
  assert.equal(await selectedDraft(), d0, 'the prompt tabs stay');
  await page.key('A', 'KeyA', 65, ALT_SHIFT);
  await page.waitFor(`${docTabs}.findIndex((t) => t.getAttribute('aria-selected') === 'true') === ${i0}`);
  // Focus in the document area: Alt+Shift+W → the next prompt tab, Alt+Shift+Q back; the document tab stays.
  await page.click('[role=tab][data-tab-id][aria-selected=true]');
  await page.key('W', 'KeyW', 87, ALT_SHIFT);
  await page.waitFor(`(document.querySelector('.draft-tab[aria-selected=true]') || {}).dataset?.pos !== ${q(d0)}`);
  assert.equal(await selectedDoc(), i0, 'the document tabs stay');
  await page.key('Q', 'KeyQ', 81, ALT_SHIFT);
  await page.waitFor(`(document.querySelector('.draft-tab[aria-selected=true]') || {}).dataset?.pos === ${q(d0)}`);
  // Settings → Shortcuts: the four, each changeable.
  await page.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
  const pageId = await page.waitFor(`(() => { const b = [...document.querySelectorAll('.settings-cat')].find((x) => /shortcut/i.test(x.textContent)); return b ? b.dataset.page : null; })()`);
  await page.click(`.settings-cat[data-page=${q(pageId)}]`);
  await page.waitFor(`document.body.textContent.includes('Prompt: Next tab')`);
  const rows = await page.eval(`(() => [...document.querySelectorAll('.shortcut-row[data-action]')].map((r) => ({ id: r.dataset.action, text: r.textContent, edit: !!r.querySelector('button.key-capture') })))()`);
  for (const [id, label, where] of [['prevTab', 'Documents: Previous tab', 'Document tabs, wherever the focus is'], ['nextTab', 'Documents: Next tab', 'Document tabs, wherever the focus is'],
    ['prevPromptTab', 'Prompt: Previous tab', 'The current agent panel’s prompt tabs, wherever the focus is'], ['nextPromptTab', 'Prompt: Next tab', 'The current agent panel’s prompt tabs, wherever the focus is']]) {
    const r = rows.find((x) => x.id === id);
    assert.ok(r, `${id} listed: ${JSON.stringify(rows.map((x) => x.id))}`);
    assert.ok(r.text.includes(label) && r.text.includes(where), `${id}: ${r.text}`);
    assert.ok(r.edit, `${id} changeable`);
  }
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('icons and avatar: a 1000×400 SVG uploaded as Codex\'s icon is stored as a PNG of at most 256×256 and shows in the sidebar, Agents list and the reply mark (also over GPT); Remove brings GPT back; the avatar: default, Delete, Restore default', { skip }, async () => {
  const api = (method, url, body) => fetch(`${base}${url}`, { method, headers: { 'Content-Type': 'application/json', Origin: base }, body: body && JSON.stringify(body) });
  const settings = async () => (await (await fetch(`${base}/api/settings`)).json()).settings;
  const reset = { codex: { enabled: false, name: '', icon: '' }, claude: { enabled: false, name: '', icon: '' } };
  await api('PUT', '/api/settings', { agentAppearance: { ...reset, codex: { enabled: true, name: '', icon: '' } }, userAvatar: 'default' });
  try {
    // A reply recorded with a GPT model name: the GPT mark beside it.
    fs.writeFileSync(scripts, JSON.stringify([{ model: 'gpt-5', blocks: [{ type: 'text', text: 'A reply for the icon test.' }] }]));
    const page = await openPage([]);
    await sendToClaude(page, 'Icon test message');
    await page.waitFor(`[...document.querySelectorAll('.msg.assistant')].some((m) => /A reply for the icon test/.test(m.textContent))`, 20000);
    await idle(page);
    const lastMark = `[...document.querySelectorAll('.msg.assistant')].filter((m) => /A reply for the icon test/.test(m.textContent)).pop().querySelector('.reply-mark')`;
    await page.waitFor(`(() => { const m = ${lastMark}; const i = m && m.querySelector('img'); return i && /openai/.test(i.getAttribute('src')); })()`);
    // The default avatar on the user's message, as an <img> of user-avatar.svg that loaded.
    const userMark = `[...document.querySelectorAll('.msg.user')].filter((m) => /Icon test message/.test(m.textContent)).pop().querySelector('.user-mark')`;
    await page.waitFor(`(() => { const i = (${userMark}).querySelector('img'); return i && i.getAttribute('src') === '/user-avatar.svg' && i.complete && i.naturalWidth > 0; })()`);

    // Settings → Agents → Codex: upload the SVG.
    await openAgentList(page);
    await page.click('.settings-cat.agent-entry[data-agent=codex]');
    await page.waitFor('!!document.querySelector("[data-setting=agent-icon] [data-action=upload-icon]")', 30000);
    assert.match(await page.eval(`document.querySelector('#agent-appearance [data-note=icon-library] a').href`), /^https:\/\/lobehub\.com\/icons/);
    const svg = path.join(tmp, 'wide-logo.svg');
    fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="400"><rect width="1000" height="400" fill="#e0457b"/></svg>');
    await page.chooseFile([svg], () => page.click('[data-setting=agent-icon] [data-action=upload-icon]'));
    let icon = '';
    for (let i = 0; i < 50 && !icon; i++) { icon = (await settings()).agentAppearance.codex.icon; if (!icon) await new Promise((r) => setTimeout(r, 100)); }
    assert.match(icon, /^[0-9a-f]{20}\.png$/);
    // Stored: a PNG of at most 256 × 256 (256 × 256, the logo centred and undistorted: transparent above and below).
    const stored = fs.readFileSync(path.join(cfg, 'icons', icon));
    assert.equal(stored.subarray(1, 4).toString(), 'PNG');
    const [w, h] = [stored.readUInt32BE(16), stored.readUInt32BE(20)];
    assert.ok(w <= 256 && h <= 256, `${w}×${h}`);
    const alpha = await page.eval(`new Promise((resolve) => { const im = new Image(); im.onload = () => { const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const x = c.getContext('2d'); x.drawImage(im, 0, 0); const a = (px, py) => x.getImageData(px, py, 1, 1).data[3]; resolve({ w: im.width, top: a(128, 30), mid: a(128, 128), left: a(2, 128), bottom: a(128, 226) }); }; im.src = '/api/icons?name=${icon}'; })`);
    assert.deepEqual(alpha, { w: 256, top: 0, mid: 255, left: 255, bottom: 0 });
    // Shown: the preview, the sidebar, the Agents list's model half.
    await page.waitFor(`!!document.querySelector('[data-setting=agent-icon] .image-preview [data-uploaded-icon="${icon}"]')`);
    await page.waitFor(`!!document.querySelector('[data-activity=codex] [data-uploaded-icon="${icon}"]')`);
    await page.click('.settings-back');
    await page.waitFor(`!!document.querySelector('.settings-cat.agent-entry[data-agent=codex] [data-icon=model][data-uploaded-icon="${icon}"]')`);
    assert.ok(await page.eval(`document.querySelector('[data-activity=codex] [data-uploaded-icon] img').naturalWidth > 0`), 'the image loads');
    // The reply mark (the test server's agent is the fake Claude Code): the custom icon replaces the GPT mark.
    assert.ok((await api('PUT', '/api/settings', { agentAppearance: { claude: { enabled: true, icon } } })).ok);
    await page.click('[data-activity=claude]');
    await page.waitFor(`!!(${lastMark}).querySelector('[data-uploaded-icon="${icon}"]')`);
    // Remove (Settings → Agents → Codex): GPT's mark comes back.
    await page.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
    await page.waitFor('!!document.querySelector(".settings-back, .settings-cat")');
    await openAgentList(page);
    await page.click('.settings-cat.agent-entry[data-agent=codex]');
    await page.waitFor('!!document.querySelector("[data-setting=agent-icon] [data-action=remove-icon]:not([disabled])")', 30000);
    await page.click('[data-setting=agent-icon] [data-action=remove-icon]');
    await page.waitFor(`!document.querySelector('[data-activity=codex] [data-uploaded-icon]') && !!document.querySelector('[data-activity=codex] svg')`);
    assert.equal((await settings()).agentAppearance.codex.icon, '');
    assert.ok((await api('PUT', '/api/settings', { agentAppearance: { claude: { icon: '' } } })).ok);
    await page.click('[data-activity=claude]');
    await page.waitFor(`(() => { const i = (${lastMark}).querySelector('img'); return i && /openai/.test(i.getAttribute('src')) && !(${lastMark}).querySelector('[data-uploaded-icon]'); })()`);

    // The avatar: Delete leaves no avatar; Restore default brings it back.
    await page.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
    for (let i = 0; i < 4; i++) { if (!(await page.eval(`(() => { const b = document.querySelector('.settings-back'); if (b) b.click(); return !!b; })()`))) break; await new Promise((r) => setTimeout(r, 100)); }
    await page.click('.settings-cat[data-page="ui"]');
    await page.waitFor(`document.querySelector('[data-setting=user-avatar] .image-preview').dataset.preview === 'default'`);
    assert.ok(await page.eval(`document.querySelector('[data-setting=user-avatar] [data-action=restore-avatar]').disabled`));
    await page.click('[data-setting=user-avatar] [data-action=delete-avatar]');
    await page.waitFor(`document.querySelector('[data-setting=user-avatar] .image-preview').dataset.preview === 'none'`);
    assert.equal((await settings()).userAvatar, null);
    await page.click('[data-activity=claude]');
    await page.waitFor(`(() => { const m = ${userMark}; return !m || !m.querySelector('img'); })()`);
    await page.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
    await page.waitFor('!!document.querySelector("[data-setting=user-avatar] [data-action=restore-avatar]")');
    await page.click('[data-setting=user-avatar] [data-action=restore-avatar]');
    await page.waitFor(`document.querySelector('[data-setting=user-avatar] .image-preview').dataset.preview === 'default'`);
    assert.equal((await settings()).userAvatar, 'default');
    await page.click('[data-activity=claude]');
    await page.waitFor(`!!(${userMark}).querySelector('img[src="/user-avatar.svg"]')`);
    // The server refuses what isn't a PNG, and a PNG that is too big.
    const put = (body) => fetch(`${base}/api/icons`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', Origin: base }, body });
    assert.equal((await put(fs.readFileSync(svg))).status, 400);
    assert.equal((await put(pngIcon(300, 300))).status, 400);
    assert.deepEqual(page.errors, []);
    await page.close();
  } finally {
    await api('PUT', '/api/settings', { agentAppearance: reset, userAvatar: 'default' });
    fs.writeFileSync(scripts, '[]');
  }
});

test('code editor: a selection over several lines shows on the caret’s line (the current-line background lets it through)', { skip }, async () => {
  const lines = ['first line of the selection test', 'second line of the selection test', 'third line of the selection test', 'fourth line'];
  fs.writeFileSync(path.join(repo, 'selection.txt'), `${lines.join('\n')}\n`);
  const page = await openPage(['selection.txt']);
  await page.waitFor(`document.querySelectorAll('.cm-content .cm-line').length >= 4`);
  // The middle of a line (CSS pixels): the start of the word at `col`.
  const at = (line, col) => page.eval(`(() => {
    const l = document.querySelectorAll('.cm-content .cm-line')[${line}]; const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT); const n = w.nextNode();
    const r = document.createRange(); r.setStart(n, ${col}); r.setEnd(n, ${col} + 1); const b = r.getBoundingClientRect(); const lb = l.getBoundingClientRect();
    return { x: b.left, y: (lb.top + lb.bottom) / 2, top: lb.top, bottom: lb.bottom, left: lb.left };
  })()`);
  const a = await at(0, 6);
  const b = await at(2, 18);
  await page.drag(a.x, a.y, b.x, b.y);
  assert.equal(await page.eval(`(() => { const s = getSelection(); return String(s); })()`).catch(() => ''), 'line of the selection test\nsecond line of the selection test\nthird line of the ');
  // The selection layer has a rectangle on the last line, ending at the caret.
  const geo = await page.eval(`(() => {
    const c = document.querySelector('.cm-cursorLayer .cm-cursor').getBoundingClientRect();
    const rects = [...document.querySelectorAll('.cm-selectionLayer .cm-selectionBackground')].map((e) => e.getBoundingClientRect()).map((r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom }));
    return { caret: { x: c.left, top: c.top, bottom: c.bottom }, rects };
  })()`);
  const last = geo.rects.find((r) => r.top <= b.y && r.bottom >= b.y);
  assert.ok(last, `a selection rectangle on the last line: ${JSON.stringify(geo)}`);
  assert.ok(Math.abs(last.right - geo.caret.x) <= 2, `it ends at the caret: ${JSON.stringify({ last, caret: geo.caret })}`);
  // The pixel under the selected part of the last line, above the glyphs: the selection's colour, not the current line's.
  const hex = (v) => { const m = v.trim().match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i); return m ? m.slice(1).map((x) => parseInt(x, 16)) : null; };
  const vars = await page.eval(`(() => { const s = getComputedStyle(document.querySelector('.cm-editor')); return { sel: s.getPropertyValue('--cm-selection-focused'), gutter: s.getPropertyValue('--cm-active-line-gutter') }; })()`);
  const sel = hex(vars.sel);
  const oldActive = hex(vars.gutter); // the opaque current-line colour the line used to have
  assert.ok(sel && oldActive, JSON.stringify(vars));
  const px = await page.pixel(last.left + 1, last.top + 1);
  const dist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
  assert.ok(dist(px, sel) < 16, `the selection colour ${sel} shows on the caret's line: got ${px}`);
  assert.ok(dist(px, oldActive) > dist(px, sel), `not the current-line colour ${oldActive}: got ${px}`);
  // The line above (fully selected, not the current line) has the selection's colour.
  const mid = geo.rects.find((r) => r.top < b.top - 4 && r.bottom > b.top - 4 && r.right > last.right + 40);
  assert.ok(mid && dist(await page.pixel(mid.right - 20, b.top - 4), sel) < 6);
});

test('a point Note on the paper PDF: Code is the source line with ▏ where clicked; Screenshot is the line across the column, marked at the click', { skip: paperSkip }, async () => {
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  await resetMargins('notepaper/paper.pdf');
  const page = await openNotePaper('text');
  await scrollToPage(page, 1, 0);
  // A click (no drag) at the start of "delta": an insertion Note.
  const r = await wordsRect(page, 'delta', 'delta', 'delta');
  await page.clickAt(r.left + 1, (r.top + r.bottom) / 2);
  await page.waitFor(`(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).ariaChecked === 'true'`, 15000);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.note-popup .quote-as [data-quote-as]')].map((b) => [b.dataset.quoteAs, b.disabled])`), [['code', false], ['pdf', false], ['screenshot', false]]);
  assert.equal(await page.eval(`document.querySelector('.note-popup .note-quote .point-code').textContent`), 'Alpha bravo charlie ▏delta echo foxtrot golf hotel india juliet kilo lima mike');
  assert.equal(await popupLoc(page), '• Line 3');
  // PDF: the text around the click.
  await clickInPlace(page, '.note-popup [data-quote-as=pdf]');
  await page.waitFor(`/charlie\\s*▏\\s*delta/.test((document.querySelector('.note-popup .note-quote') || {}).textContent || '')`);
  // Screenshot: the line across the column (not a fixed strip), with a bar in the Note's colour at the click.
  await clickInPlace(page, '.note-popup [data-quote-as=screenshot]');
  await page.waitFor(`!!document.querySelector('.note-popup img.note-shot') && document.querySelector('.note-popup img.note-shot').complete && document.querySelector('.note-popup img.note-shot').naturalWidth > 0`, 15000);
  const shot = await page.eval(`(() => {
    const img = document.querySelector('.note-popup img.note-shot');
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data;
    const color = getComputedStyle(document.querySelector('.pdf-note-anchor.caret')).backgroundColor.match(/\\d+/g).map(Number);
    // Columns where most pixels have the Note's colour: the bar.
    const cols = [];
    for (let x = 0; x < c.width; x++) {
      let n = 0;
      for (let y = 0; y < c.height; y++) { const i = (y * c.width + x) * 4; if (Math.abs(d[i] - color[0]) + Math.abs(d[i + 1] - color[1]) + Math.abs(d[i + 2] - color[2]) < 40) n++; }
      if (n >= c.height * 0.5) cols.push(x);
    }
    // Where "delta" starts in the page, as a fraction of the line's column: from the text layer.
    const page = document.querySelector('.pdf-page[data-page="1"]').getBoundingClientRect();
    const a = document.querySelector('.pdf-note-anchor.caret').getBoundingClientRect();
    return { w: c.width, h: c.height, cols, anchorX: (a.left - page.left), pageW: page.width };
  })()`);
  const SCALE = 2.5;
  assert.ok(shot.w / SCALE > 300, `the whole column's width (${shot.w / SCALE}pt), not a 240pt strip`);
  assert.ok(shot.h / SCALE < 30, `one line (${shot.h / SCALE}pt)`);
  assert.ok(shot.cols.length >= 2 && shot.cols.length <= 6, `a thin bar: ${shot.cols}`);
  assert.ok(shot.cols.at(-1) - shot.cols[0] < 8, `one bar: ${shot.cols}`);
  // The bar is where the click was: the Note's point from the region's left edge (the line's, less the 4pt margin).
  let note = null;
  for (const end = Date.now() + 10000; !note && Date.now() < end; await new Promise((res) => setTimeout(res, 200))) note = (await savedNotes()).find((n) => n.kind === 'point' && n.pointLine);
  assert.ok(note.pointLine && note.pointLine.w > 300, JSON.stringify(note.pointLine));
  const expected = (note.point.x - Math.max(0, note.pointLine.x - 4)) * SCALE;
  const bar = (shot.cols[0] + shot.cols.at(-1)) / 2;
  assert.ok(Math.abs(bar - expected) <= 3, `bar at ${bar}px, expected ${expected}px`);
  // The message: the location and the image.
  await page.key('Escape', 'Escape', 27);
  const { text, links } = await sendPreviewText(page);
  assert.deepEqual(links, ['notepaper/paper.tex:3']);
  assert.ok(!/▏/.test(text), 'a screenshot replaces the quotation');
  await page.key('Escape', 'Escape', 27);
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

test('Note cards: two rows as displayed until expanded; Expand / Collapse only when something is cut', { skip: paperSkip }, async () => {
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  await resetMargins('notepaper/paper.pdf');
  const page = await openNotePaper('text');
  await scrollToPage(page, 1, 0);
  // 1: a long paragraph of PDF text (reflowed into one line), sent as PDF text.
  const drag = async (from, to) => {
    const a = await wordsRect(page, from, from, from);
    const b = await wordsRect(page, to, to, to);
    await page.drag(a.left + 1, (a.top + a.bottom) / 2, b.right - 1, (b.top + b.bottom) / 2, 16);
  };
  await drag('Alpha', 'zulu');
  await page.waitFor(`!!document.querySelector('.note-popup [data-quote-as=pdf]:not([disabled])')`, 15000);
  await clickInPlace(page, '.note-popup [data-quote-as=pdf]');
  await page.key('Escape', 'Escape', 27);
  // 2: many source lines, sent as Code (the text tool again: it did its one action).
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  await drag('harmonic', 'Closing');
  await page.waitFor(`(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).ariaChecked === 'true'`, 15000);
  await page.key('Escape', 'Escape', 27);
  // 3: a short quote.
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  await textNote(page, 'ordinary', 'ordinary', 'words');
  await page.waitFor(`(document.querySelector('.note-popup .quote-as [data-quote-as=code]') || {}).ariaChecked === 'true'`, 15000);
  await page.key('Escape', 'Escape', 27);
  await showClaudePanel(page);
  const cards = '.agent-panel .note-card[data-note-id]';
  await page.waitFor(`document.querySelectorAll(${q(cards)}).length === 3`);
  for (let i = 0; i < 3; i++) {
    if (await page.eval(`document.querySelectorAll(${q(cards)})[${i}].classList.contains('collapsed')`)) {
      const r = await page.eval(`(() => { const b = document.querySelectorAll(${q(cards)})[${i}].getBoundingClientRect(); return { x: b.left + 20, y: b.top + 10 }; })()`);
      await page.clickAt(r.x, r.y);
      await page.waitFor(`!document.querySelectorAll(${q(cards)})[${i}].classList.contains('collapsed')`);
      await page.key('Escape', 'Escape', 27); // the click also opened the popup on the document
    }
  }
  const state = (i) => page.eval(`(() => {
    const card = document.querySelectorAll(${q(cards)})[${i}]; const p = card.querySelector('.note-preview-text');
    const cs = getComputedStyle(p); const lh = parseFloat(cs.lineHeight); const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
    return { kind: p.dataset.kind, rows: Math.round((p.clientHeight - pad) / lh), cut: p.scrollHeight > p.clientHeight + 1, scrolls: cs.overflowY === 'auto', more: !!card.querySelector('.note-preview-more'), text: p.textContent };
  })()`);
  await page.waitFor(`document.querySelectorAll(${q(cards)})[2].querySelector('.note-preview-text') !== null`);
  const s0 = await state(0);
  const s1 = await state(1);
  const s2 = await state(2);
  // update24: a block that scrolls with the wheel; no Expand. Compact, two lines tall (update31).
  assert.ok(s0.kind === 'text' && s0.rows <= 2 && s0.scrolls && !s0.more, JSON.stringify(s0));
  assert.ok(!s0.text.includes('\n'), 'a single line of PDF text');
  assert.ok(s1.kind === 'code' && s1.rows === 2 && s1.cut && s1.scrolls && !s1.more, JSON.stringify(s1));
  assert.ok(s1.text.split('\n').length >= 3, 'many source lines');
  assert.deepEqual([s2.kind, s2.more, s2.rows], ['code', false, 1], JSON.stringify(s2));
  // update29: two states by focus. Compact (smaller than 0.4.4) until the question field has the focus;
  // then the normal size and taller, fixed while typing; compact again once the focus leaves the card.
  const sizes = (i) => page.eval(`(() => { const c = document.querySelectorAll(${q(cards)})[${i}]; const f = (s) => parseFloat(getComputedStyle(c.querySelector(s)).fontSize); return { typing: c.classList.contains('typing'), input: f('.note-input'), preview: f('.note-preview-text'), maxH: parseFloat(getComputedStyle(c.querySelector('.note-preview-text')).maxHeight) }; })()`);
  const c0 = await sizes(1);
  assert.deepEqual([c0.typing, c0.input, c0.preview], [false, 12, 11.5], JSON.stringify(c0));
  await page.eval(`document.querySelectorAll(${q(cards)})[1].querySelector('.note-input').focus()`);
  await page.waitFor(`document.querySelectorAll(${q(cards)})[1].classList.contains('typing')`);
  await page.type('why does this hold for every harmonic function on the disc and why is it bounded');
  const c1 = await sizes(1);
  assert.deepEqual([c1.typing, c1.input, c1.preview], [true, 15, 13], JSON.stringify(c1));
  assert.ok(c1.maxH > c0.maxH, 'taller while typing');
  const caret = await page.eval('document.activeElement.selectionStart');
  await page.eval('document.activeElement.blur()');
  await page.waitFor(`!document.querySelectorAll(${q(cards)})[1].classList.contains('typing')`);
  assert.equal((await sizes(1)).input, 12);
  await page.eval(`document.querySelectorAll(${q(cards)})[1].querySelector('.note-input').focus()`);
  assert.equal(await page.eval('document.activeElement.selectionStart'), caret, 'the caret stays where it was');
  await page.eval('document.activeElement.blur()');
  // Clicking the preview does not jump to the document.
  const before = await page.eval(`document.querySelectorAll('.note-popup').length`);
  await page.eval(`document.querySelectorAll(${q(cards)})[1].querySelector('.note-preview-text').click()`);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await page.eval(`document.querySelectorAll('.note-popup').length`), before, 'no popup opened');
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

// 0.3.3 §5: keyboard shortcuts in two sets.
test('Settings → Shortcuts: a browser on Linux edits the Windows and Linux set; the macOS set is left as it is, also by Restore All', { skip }, async () => {
  const settings = async () => (await (await fetch(`${base}/api/settings`)).json()).settings.keyBindings;
  const put = (keyBindings) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ keyBindings }) });
  // A Mac's change first.
  assert.ok((await put({ set: 'mac', id: 'sync', keys: 'Mod+Ctrl+K' })).ok);
  assert.ok((await put({ set: 'other', reset: true })).ok);
  // The earlier shared map is refused.
  assert.equal((await put({ sync: 'Mod+Ctrl+K' })).status, 400);
  const page = await openPage([]);
  await page.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
  const pageId = await page.waitFor(`(() => { const b = [...document.querySelectorAll('.settings-cat')].find((x) => /shortcut/i.test(x.textContent)); return b ? b.dataset.page : null; })()`);
  await page.click(`.settings-cat[data-page=${q(pageId)}]`);
  await page.waitFor(`!!document.querySelector('.shortcut-row[data-action=sync]')`);
  assert.equal(await page.eval(`document.querySelector('[data-note=key-set]').textContent`), 'These shortcuts are for Windows and Linux. macOS has its own.');
  assert.equal(await page.eval(`document.querySelector('[data-action=restore-shortcuts]').textContent`), 'Restore All Windows and Linux Shortcuts');
  const shown = () => page.eval(`document.querySelector('.shortcut-row[data-action=sync] .key-capture kbd').textContent`);
  assert.equal(await shown(), 'Ctrl+Alt+J', 'this platform’s default, not the Mac entry');
  // Record Alt+Shift+K: only this action of this set is saved.
  await page.click('.shortcut-row[data-action=sync] .key-capture');
  await page.key('K', 'KeyK', 75, 1 | 8);
  await page.waitFor(`document.querySelector('.shortcut-row[data-action=sync] .key-capture kbd').textContent === 'Alt+Shift+K'`);
  assert.deepEqual(await settings(), { mac: { sync: 'Mod+Ctrl+K' }, other: { sync: 'Alt+Shift+K' } });
  // Recording the default again removes the entry.
  await page.click('.shortcut-row[data-action=sync] .key-capture');
  await page.key('J', 'KeyJ', 74, 1 | 2);
  await page.waitFor(`document.querySelector('.shortcut-row[data-action=sync] .key-capture kbd').textContent === 'Ctrl+Alt+J'`);
  for (let i = 0; i < 50 && Object.keys((await settings()).other).length; i++) await new Promise((r) => setTimeout(r, 100));
  assert.deepEqual(await settings(), { mac: { sync: 'Mod+Ctrl+K' }, other: {} });
  // None, then Restore All: only this set is cleared.
  await page.click('.shortcut-row[data-action=viewSource] [data-action=key-none]');
  await page.waitFor(`document.querySelector('.shortcut-row[data-action=viewSource] .key-capture kbd').textContent === 'None'`);
  assert.deepEqual(await settings(), { mac: { sync: 'Mod+Ctrl+K' }, other: { viewSource: '' } });
  await page.click('[data-action=restore-shortcuts]');
  await page.waitFor(`!!document.querySelector('.modal .modal-actions .btn.primary')`);
  await page.click('.modal .modal-actions .btn.primary');
  await page.waitFor(`document.querySelector('.shortcut-row[data-action=viewSource] .key-capture kbd').textContent === 'Alt+Shift+X'`);
  assert.deepEqual(await settings(), { mac: { sync: 'Mod+Ctrl+K' }, other: {} });
  assert.ok((await put({ set: 'mac', reset: true })).ok);
  assert.deepEqual(page.errors, []);
  await page.close();
});

// 0.3.4 §1: a Note popup is shown whole, over its selection when it must be.
test('a Note popup sits next to its selection in the PDF view; inside a tall rectangle, above Note marks, in a Markdown preview', { skip: paperSkip }, async () => {
  await buildPaper('popuppaper/paper.tex', POPUP_PAPER);
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await newPage(workbench('popuppaper/paper.tex'), { height: 560 });
  await page.waitFor(`[...document.querySelectorAll('.textLayer span')].some((s) => s.textContent.includes('Pivotword'))`, 20000);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  await wordAt(page, 'Pivotword', 0.85);
  const n = await wordNote(page, 'Pivotword');
  assert.equal(n.popup.side, 'above');
  assert.ok(n.popup.bottom <= n.sel.top - 9 && inside(n.popup, n.area), `next to the selection: ${JSON.stringify(n)}`);
  await page.key('Escape', 'Escape', 27);
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });

  // Markdown preview: a rectangle over most of the view; the popup is inside it, at its bottom, and above its tint.
  fs.writeFileSync(path.join(repo, 'tall-notes.md'), `# Tall\n\n${Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} of a tall Markdown file, long enough to fill the view.`).join('\n\n')}\n`);
  const md = await openPage(['tall-notes.md']);
  await md.waitFor(`!!document.querySelector('.md-doc')`);
  await md.eval(`(() => { for (const x of document.querySelectorAll('[data-md-toolbar]')) x.removeAttribute('data-md-toolbar'); const tb = [...document.querySelectorAll('.toolbar')].find((t) => t.querySelector('[data-tool=rect]')); tb.setAttribute('data-md-toolbar', ''); })()`);
  await md.click('[data-md-toolbar] [data-tool=rect]');
  const a = await rectOf(md, '.md-scroll');
  await md.drag(a.left + 60, a.top + 6, a.right - 60, a.bottom - 6, 12);
  await md.waitFor(`!!document.querySelector('.note-popup') && getComputedStyle(document.querySelector('.note-popup')).visibility === 'visible'`, 15000);
  const p = await rectOf(md, '.note-popup');
  const r = await rectOf(md, '.md-note-rect');
  assert.equal(p.side, 'inside', JSON.stringify({ p, r, a }));
  assert.ok(inside(p, a) && p.bottom <= Math.min(r.bottom, a.bottom) - 7, `inside the selection, at its bottom: ${JSON.stringify({ p, r, a })}`);
  const onTop = await md.eval(`(() => { const p = document.querySelector('.note-popup').getBoundingClientRect(); return [[p.left + 6, p.top + 3], [p.right - 6, p.top + 3], [p.left + 6, p.bottom - 3]].every(([x, y]) => !!document.elementFromPoint(x, y)?.closest('.note-popup')); })()`);
  assert.ok(onTop, 'the popup is above the rectangle’s tint and the marks');
  await md.key('Escape', 'Escape', 27);
  assert.deepEqual(md.errors, []);
  await md.close();
  fs.rmSync(path.join(repo, 'tall-notes.md'), { force: true });
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

// 0.4.0 (update23 §1): a resized popup gives its extra height to the quote box.
test('a resized Note popup gives its extra height to the quote box: 200 px taller, the input at the bottom; one not resized keeps the six-line box (update23 §1)', { skip: paperSkip }, async () => {
  await buildPaper('longpaper/paper.tex', LONG_PAPER);
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await newPage(workbench('longpaper/paper.tex'), { height: 900 });
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => s.textContent.includes('Target'))`, 20000);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=rect]');
  const box = await page.eval(`(() => { const s = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].filter((x) => /Filler|Target|paragraph|here/.test(x.textContent)); const rs = s.map((x) => x.getBoundingClientRect()); return { left: Math.min(...rs.map((r) => r.left)), right: Math.max(...rs.map((r) => r.right)), top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)) }; })()`);
  await page.drag(box.left - 2, box.top - 2, box.right + 2, box.bottom + 2, 10);
  await page.waitFor(`/Target sentence/.test((document.querySelector('.note-popup .source-quote') || {}).textContent || '')`, 20000);
  await new Promise((r) => setTimeout(r, 500));
  // Not resized: the six-line box, its text longer than that.
  const q0 = await page.eval(`(() => { const b = document.querySelector('.note-popup .source-quote'); return { h: b.getBoundingClientRect().height, line: parseFloat(getComputedStyle(b).lineHeight), scrolls: b.scrollHeight > b.clientHeight + 1 }; })()`);
  assert.ok(q0.scrolls, 'the code is longer than the box');
  assert.ok(Math.abs(q0.h - (6 * q0.line + 16)) <= 2, `six lines: ${JSON.stringify(q0)}`);
  // Moved to the top of the view by its header, then the grip 200 px down.
  const area = await rectOf(page, '.pdf-scroll');
  const head = await rectOf(page, '.note-popup .note-head .spacer');
  const hx = (head.left + head.right) / 2, hy = (head.top + head.bottom) / 2;
  await page.drag(hx, hy, hx, hy - (head.top - area.top) + 20, 10);
  await new Promise((r) => setTimeout(r, 300));
  const before = await page.eval(`document.querySelector('.note-popup .source-quote').getBoundingClientRect().height`);
  const g = await rectOf(page, '.note-popup .np-grip');
  await page.drag((g.left + g.right) / 2, (g.top + g.bottom) / 2, (g.left + g.right) / 2, (g.top + g.bottom) / 2 + 200, 10);
  await new Promise((r) => setTimeout(r, 300));
  const after = await page.eval(`(() => { const p = document.querySelector('.note-popup').getBoundingClientRect(); const q = document.querySelector('.note-popup .source-quote').getBoundingClientRect(); const i = document.querySelector('.note-popup .note-input').getBoundingClientRect(); return { quote: q.height, gap: p.bottom - i.bottom }; })()`);
  assert.ok(Math.abs(after.quote - before - 200) <= 4, `the quote box takes the 200 px: ${JSON.stringify({ before, after })}`);
  assert.ok(after.gap < 16, `no blank space under the input: ${JSON.stringify(after)}`);
  await page.key('Escape', 'Escape', 27);
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

// 0.4.0 (update23 §2): a popup over its selection slides off it as the document scrolls.
/** A text Note over a whole line (Pivotword … Endword), its popup open. */
async function lineNote(page) {
  if (!(await page.eval(`document.querySelector('[data-pdf-toolbar] [data-tool=text]').classList.contains('on')`))) await clickInPlace(page, '[data-pdf-toolbar] [data-tool=text]');
  const a = await pdfWord(page, 'Pivotword');
  const b = await pdfWord(page, 'Endword');
  const y = (a.top + a.bottom) / 2;
  await page.drag(a.left + 1, y, b.right - 1, y);
  await page.waitFor(`!!document.querySelector('.note-popup') && getComputedStyle(document.querySelector('.note-popup')).visibility === 'visible'`, 15000);
}
const selAndPopup = (page) => page.eval(`(() => {
  const rs = [...document.querySelectorAll('.pdf-note-anchor')].map((e) => e.getBoundingClientRect());
  const p = document.querySelector('.note-popup').getBoundingClientRect();
  return { sel: { top: Math.min(...rs.map((r) => r.top)), bottom: Math.max(...rs.map((r) => r.bottom)) }, popup: { top: p.top, bottom: p.bottom }, side: document.querySelector('.note-popup').dataset.side };
})()`);
test('a popup that covers its selection slides off it step by step as the PDF scrolls, ends 10 px below it, and does not come back over it; a moved popup stays where it was put (update23 §2)', { skip: paperSkip }, async () => {
  await buildPaper('popuppaper/paper.tex', POPUP_PAPER);
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await newPage(workbench('popuppaper/paper.tex'), { height: 430 });
  await page.waitFor(`[...document.querySelectorAll('.textLayer span')].some((s) => s.textContent.includes('Pivotword'))`, 20000);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  await wordAt(page, 'Pivotword', 0.4);
  await lineNote(page);
  // A taller popup (lines typed in its input): it covers part of its selection.
  await page.click('.note-popup .note-input');
  // Shift+Enter is a new line (Enter sends the draft since 0.4.1).
  for (let i = 0; i < 6; i++) { await page.type(`line ${i}`); await page.keyDown('Enter', 'Enter', 13, { text: '\r', modifiers: 8 }); await page.keyUp('Enter', 'Enter', 13, { modifiers: 8 }); }
  await new Promise((r) => setTimeout(r, 400));
  await page.eval(`document.activeElement.blur()`);
  // Opened again where the room below is 60 px short of its height: it covers the selection.
  const h = await page.eval(`document.querySelector('.note-popup').getBoundingClientRect().height`);
  const area = await rectOf(page, '.pdf-scroll');
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`);
  const s0 = (await page.eval(`(() => { const rs = [...document.querySelectorAll('.pdf-note-anchor')].map((e) => e.getBoundingClientRect()); return Math.max(...rs.map((r) => r.bottom)); })()`));
  const target = area.bottom - 18 - h + 60;
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop += ${s0 - target}`);
  await new Promise((r) => setTimeout(r, 300));
  await clickInPlace(page, '.pdf-marker[data-note-id]');
  await page.waitFor(`!!document.querySelector('.note-popup') && getComputedStyle(document.querySelector('.note-popup')).visibility === 'visible'`, 10000);
  await new Promise((r) => setTimeout(r, 300));
  let m = await selAndPopup(page);
  assert.equal(m.side, 'below', JSON.stringify(m));
  const cover = (x) => Math.max(0, x.sel.bottom - x.popup.top);
  let last = cover(m);
  assert.ok(last > 20, `it covers the selection: ${JSON.stringify(m)}`);
  // Scrolled up step by step: the covered part shrinks each time, then none, 10 px below.
  for (let i = 0; i < 40 && cover(m) > 0; i++) {
    await page.eval(`document.querySelector('.pdf-scroll').scrollTop += 15`);
    await new Promise((r) => setTimeout(r, 80));
    m = await selAndPopup(page);
    assert.ok(cover(m) <= last + 0.5, `never more: ${cover(m)} > ${last}`);
    if (last > 15) assert.ok(cover(m) < last, `shrinks with each step: ${cover(m)} vs ${last}`);
    last = cover(m);
  }
  assert.equal(cover(m), 0);
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop += 15`);
  await new Promise((r) => setTimeout(r, 80));
  m = await selAndPopup(page);
  assert.ok(near(m.popup.top, m.sel.bottom + 10, 1.5), `at its place: ${JSON.stringify(m)}`);
  // Scrolled back down: it goes with the page, not back over the selection.
  for (let i = 0; i < 4; i++) {
    await page.eval(`document.querySelector('.pdf-scroll').scrollTop -= 30`);
    await new Promise((r) => setTimeout(r, 80));
    m = await selAndPopup(page);
    assert.equal(cover(m), 0, `no cover after scrolling back: ${JSON.stringify(m)}`);
  }
  // Moved by its header: it keeps its place relative to the Note while scrolling.
  const head = await rectOf(page, '.note-popup .note-head .spacer');
  const hx = (head.left + head.right) / 2, hy = (head.top + head.bottom) / 2;
  await page.drag(hx, hy, hx + 30, hy - 40, 10);
  await new Promise((r) => setTimeout(r, 200));
  m = await selAndPopup(page);
  const rel = m.popup.top - m.sel.top;
  for (const d of [40, 40, -60]) {
    await page.eval(`document.querySelector('.pdf-scroll').scrollTop += ${d}`);
    await new Promise((r) => setTimeout(r, 80));
    m = await selAndPopup(page);
    assert.ok(near(m.popup.top - m.sel.top, rel, 1), `moved: stays relative to its Note: ${JSON.stringify({ m, rel })}`);
  }
  await page.key('Escape', 'Escape', 27);
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

// 0.3.4 §2: one switch and two one-time Auto Trim commands; two-sided layouts aligned once by themselves.
const hintText = (page) => page.eval(`(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden ? h.innerText : null; })()`);
const putMargins = (file, margins) => fetch(`${base}/api/pdf/margins`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, path: file, margins }) });
test('margins: sides whole at first; Trim all sides narrows the pages, Trim top and bottom restores the width, No trim shows the whole page; blue lines on trimmed sides; a two-sided document aligned once, with Undo', { skip }, async (t) => {
  await resetMargins('article.pdf', 'book.pdf');
  t.after(() => resetMargins('article.pdf', 'book.pdf'));
  // One-sided, first opening (Trim top and bottom): the page on screen is as wide as with No trim.
  const page = await openPdf('article.pdf');
  const w = () => page.eval(`document.querySelector('.pdf-page[data-page="2"]').getBoundingClientRect().width`);
  const wOn = await w();
  await menuItem(page, 'trim-none');
  await page.waitFor('!document.querySelector(".pdf-page.trimmed")');
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(Math.abs((await w()) - wOn) < 1, `the same width: ${wOn} ${await w()}`);
  // Trim all sides after No trim: trimmed at once.
  await page.key('Escape', 'Escape', 27);
  await menuItem(page, 'trim-all-sides');
  await page.waitFor('document.querySelectorAll(".pdf-page.trimmed").length > 2');
  await page.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box.split(',')[0] > 50`);
  assert.deepEqual(savedMargins()['article.pdf'], { sides: 'auto', fixed: [] });
  // A trimmed side: the blue line; scale fit width: the text is larger.
  assert.ok((await page.eval(`getComputedStyle(document.querySelector('.pdf-page[data-page="2"] .pdf-edge.left'), '::after').opacity`)) === '1');
  await menuItem(page, 'trim-top-bottom');
  await page.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box.split(',')[0] === '0'`);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(Math.abs((await w()) - wOn) < 1, 'Auto Trim Top and Bottom: the full width again');
  assert.deepEqual(savedMargins()['article.pdf'], { sides: 'whole', fixed: [] });
  // An untrimmed side shows no line until the pointer comes near it; then its quick hint.
  const op = () => page.eval(`getComputedStyle(document.querySelector('.pdf-page[data-page="2"] .pdf-edge.right'), '::after').opacity`);
  assert.equal(await op(), '0');
  await page.key('Escape', 'Escape', 27);
  await scrollToPage(page, 2, 0.3);
  const r = await pageRect(page, 2);
  await page.mouseTo(r.right - 2, r.top + r.height * 0.6);
  await page.mouseTo(r.right - 1, r.top + r.height * 0.6 + 2);
  await page.waitFor(`getComputedStyle(document.querySelector('.pdf-page[data-page="2"] .pdf-edge.right'), '::after').opacity !== '0'`);
  const tip = await page.waitFor(`(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden && h.innerText; })()`, 2000);
  assert.match(tip, /^Drag: trim the side margins/);
  await page.mouseTo(r.left + r.width / 2, r.top + r.height * 0.6);
  await page.waitFor(`getComputedStyle(document.querySelector('.pdf-page[data-page="2"] .pdf-edge.right'), '::after').opacity === '0'`);
  assert.equal(await hintText(page), null);
  assert.deepEqual(page.errors, []);
  await page.close();

  // Two-sided: aligned by itself on first opening, with a notice that goes by itself; the text columns of facing pages line up.
  const book = await openPdf('book.pdf');
  await book.waitFor(`!!document.querySelector('[data-notice=align]')`, 15000);
  assert.match(await book.eval(`document.querySelector('[data-notice=align]').textContent`), /Two-sided layout detected/);
  await book.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box.split(',')[2] < 590`);
  const columns = () => book.eval(`[1, 2].map((n) => { const s = [...document.querySelectorAll('.pdf-page[data-page="' + (n + 1) + '"] .textLayer span')].filter((x) => x.textContent.trim().length > 20).map((x) => x.getBoundingClientRect().left); return Math.min(...s); })`);
  await scrollToPage(book, 2, 0.3);
  const [c2, c3] = await columns();
  assert.ok(Math.abs(c2 - c3) < 3, `facing pages' text lines up: ${c2} ${c3}`);
  await book.waitFor(`!document.querySelector('[data-notice=align]')`, 8000);
  // Undo (from a fresh notice: reopen with the decision forgotten): the full width, and it doesn't align again.
  await book.close();
  await resetMargins('book.pdf');
  const again = await openPdf('book.pdf');
  await again.waitFor(`!!document.querySelector('[data-notice=align] [data-action=undo-align]')`, 15000);
  // (The browser's "open in the app" banner may lie over it at this window size.)
  await again.eval(`document.querySelector('[data-notice=align] [data-action=undo-align]').click()`);
  await again.waitFor(`!document.querySelector('[data-notice=align]')`);
  await again.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box.split(',')[2] >= 594.5`);
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual(savedMargins()['book.pdf'], { sides: 'whole', fixed: [] });
  await again.goto(workbench('book.pdf'));
  await again.waitFor('document.querySelectorAll(".pdf-page.trimmed").length > 2', 20000);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await again.eval(`!!document.querySelector('[data-notice=align]')`), false, 'not again');
  assert.ok((await boxes(again)).every((b) => !b || parseBox(b).w >= 594.5), 'still the full width');
  // Auto Trim All Sides on the two-sided book: the facing pages' text lines up too.
  await menuItem(again, 'trim-all-sides');
  await again.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box.split(',')[2] < 500`);
  await scrollToPage(again, 2, 0.3);
  const [d2, d3] = await again.eval(`[1, 2].map((n) => { const s = [...document.querySelectorAll('.pdf-page[data-page="' + (n + 1) + '"] .textLayer span')].filter((x) => x.textContent.trim().length > 20).map((x) => x.getBoundingClientRect().left); return Math.min(...s); })`);
  assert.ok(Math.abs(d2 - d3) < 3, `facing pages' text lines up: ${d2} ${d3}`);
  assert.deepEqual(again.errors, []);
});

// 0.3.4 §3: the page break explains itself on hover, like the cursor.
test('page break: a quick hint on hover (the same zone as the ns-resize cursor); a click opens it with a dashed line, "Click: hide them again", a second click closes it; a drag still moves the margin', { skip }, async (t) => {
  await resetMargins('article.pdf');
  t.after(() => resetMargins('article.pdf'));
  const page = await openPdf('article.pdf');
  await scrollToPage(page, 1, 0.6);
  const r = await pageRect(page, 1);
  const x = r.left + r.width / 2;
  // On the page side of the zone (2 px inside page 1), where only the cursor changed before.
  await page.mouseTo(x, r.bottom - 6);
  await page.mouseTo(x, r.bottom - 2);
  const t0 = Date.now();
  const tip = await page.waitFor(`(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden && h.innerText; })()`, 2000);
  assert.ok(Date.now() - t0 < 700, `within half a second: ${Date.now() - t0} ms`);
  assert.ok(await page.eval(`document.querySelector('.pdf-scroll').classList.contains('edge-ns')`), 'the same zone as the cursor');
  assert.equal(tip, 'Margins and page headers are hidden here\nClick: show them here\nDrag up or down: adjust the top and bottom margins (every page)');
  assert.equal(await page.eval(`document.querySelector('.hint-tip b').textContent`), 'Click:');
  assert.equal(await page.eval(`document.querySelector('.pdf-break[data-break="1"]').hasAttribute('title')`), false, 'no native tooltip');
  // Click: open, with a dashed line and its own hint.
  await page.clickAt(x, r.bottom + 6);
  await page.waitFor(`!!document.querySelector('.pdf-break.open[data-break="1"]')`);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.pdf-break.open'), '::after').borderTopStyle`), 'dashed');
  const r2 = await pageRect(page, 1);
  await page.mouseTo(x, r2.bottom + 5);
  await page.mouseTo(x, r2.bottom + 6);
  assert.equal(await page.waitFor(`(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden && h.innerText; })()`, 2000), 'Click: hide them again');
  await page.clickAt(x, r2.bottom + 6);
  await page.waitFor(`!document.querySelector('.pdf-break.open[data-break="1"]') && !!document.querySelector('.pdf-break[data-break="1"]')`);
  // A drag still moves the margin (every page), and its start hides the hint.
  const b0 = (await boxes(page)).map((b) => b && parseBox(b));
  const r3 = await pageRect(page, 1);
  await page.mouseTo(x, r3.bottom - 2);
  await page.waitFor(`(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden; })()`, 2000);
  await page.drag(x, r3.bottom - 2, x, r3.bottom + 28, 10);
  await page.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box !== ${q(Object.values(b0[1]).slice(0, 4).join(','))}`);
  assert.equal(await hintText(page), null, 'gone when the drag started');
  assert.deepEqual(savedMargins()['article.pdf'].fixed, ['b']);
  assert.deepEqual(page.errors, []);
});

test('page break and Note gestures: Space + drag from a break draws only a rectangle; Space pressed during a margin drag puts the margin back and draws from the original press; nothing saved (update29)', { skip }, async (t) => {
  await resetMargins('article.pdf');
  t.after(() => resetMargins('article.pdf'));
  const page = await openPdf('article.pdf');
  await scrollToPage(page, 1, 0.6);
  const rects = async () => (await savedNotes()).filter((n) => n.kind === 'rect').length;
  const created = async (n) => { const end = Date.now() + 10000; while ((await rects()) <= n) { if (Date.now() > end) assert.fail(`no rectangle Note ${n + 1}`); await new Promise((r) => setTimeout(r, 200)); } };
  const box2 = () => page.eval(`document.querySelector('.pdf-page[data-page="2"]').dataset.box`);
  const b0 = await box2();
  const m0 = JSON.stringify(savedMargins()['article.pdf'] || null);
  // Space held, a drag from the break (the top of page 2's first line): a rectangle only.
  let r = await pageRect(page, 1);
  const x = r.left + r.width / 2;
  const n0 = await rects();
  await page.keyDown(' ', 'Space', 32, { text: ' ' });
  await page.mouseDown(x, r.bottom + 14);
  await page.mouseMove(x + 30, r.bottom + 40);
  await page.mouseMove(x + 80, r.bottom + 90);
  await page.mouseUp(x + 80, r.bottom + 90);
  await page.keyUp(' ', 'Space', 32);
  await created(n0);
  assert.equal(await box2(), b0, 'the margins are unchanged');
  await page.key('Escape', 'Escape', 27);
  // A margin drag, then Space: the margin goes back and the rectangle starts at the original press.
  r = await pageRect(page, 1);
  await page.mouseDown(x - 100, r.bottom - 2);
  await page.mouseMove(x - 100, r.bottom + 10);
  await page.mouseMove(x - 100, r.bottom + 30);
  await page.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box !== ${q(b0)}`);
  await page.keyDown(' ', 'Space', 32, { text: ' ' });
  await page.waitFor(`document.querySelector('.pdf-page[data-page="2"]').dataset.box === ${q(b0)}`);
  await page.mouseMove(x - 20, r.bottom + 80);
  await page.mouseUp(x - 20, r.bottom + 80);
  await page.keyUp(' ', 'Space', 32);
  await created(n0 + 1);
  assert.equal(await box2(), b0);
  assert.equal(JSON.stringify(savedMargins()['article.pdf'] || null), m0, 'nothing saved');
  assert.deepEqual(page.errors, []);
});

test('a retried write runs once: the same Idempotency-Key gets the first response, a new key runs again (update29)', { skip }, async () => {
  const put = (key, conflict = 'rename') => fetch(`${base}/api/repo/upload?repo=${encodeURIComponent(repo)}&dir=.&name=retried.txt&conflict=${conflict}`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', Origin: base, 'Idempotency-Key': key }, body: 'same bytes' });
  const key = `retry-${Date.now().toString(36)}`;
  const a = await (await put(key)).json();
  const b = await (await put(key)).json();
  assert.deepEqual(b, a, 'the repeat gets the first response');
  const copies = fs.readdirSync(repo).filter((n) => /^retried( \(\d+\))?\.txt$/.test(n));
  assert.deepEqual(copies, ['retried.txt'], 'one file, no "(1)" copy');
  await put(`${key}-other`);
  assert.equal(fs.readdirSync(repo).filter((n) => /^retried( \(\d+\))?\.txt$/.test(n)).length, 2, 'a new key runs again');
  for (const n of fs.readdirSync(repo).filter((x) => /^retried( \(\d+\))?\.txt$/.test(x))) fs.rmSync(path.join(repo, n));
});

test('a first retry that succeeds is silent and logged once: no notice, one entry for the service log ending "first retry succeeded" (update30)', { skip }, async () => {
  const page = await openPage([]);
  await page.waitFor('!!document.querySelector(".panel-body.tree .tree-row[data-path]")');
  // The next request of the app gets no response once (its first retry gets through); notices and log reports are watched.
  await page.eval(`(() => {
    const real = window.fetch;
    window.__reports = []; window.__failed = null; window.__notices = [];
    window.fetch = (url, opts) => {
      const u = String(url);
      if (u.includes('/api/client-log/retries')) window.__reports.push(JSON.parse(opts.body));
      else if (window.__failed === null && u.startsWith('/api/')) { window.__failed = u; return Promise.reject(new TypeError('Failed to fetch')); }
      return real(url, opts);
    };
    new MutationObserver(() => { for (const t of document.querySelectorAll('.toast')) window.__notices.push(t.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true });
  })()`);
  await page.click('[aria-label="Refresh the file tree"]');
  await page.waitFor(`window.__reports.length > 0`, 8000);
  const entry = await page.eval(`window.__reports[0].entries[0]`);
  assert.deepEqual([entry.status, entry.attempt, entry.outcome, entry.client, entry.path], ['no response', 1, 'first retry succeeded', 'browser', (await page.eval('window.__failed')).split('?')[0]]);
  await new Promise((r) => setTimeout(r, 500));
  assert.ok(!(await page.eval(`window.__notices.some((x) => /retrying/i.test(x))`)), 'no notice');
  // The server writes each entry to the service log.
  const direct = await (await fetch(`${base}/api/client-log/retries`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ entries: [entry] }) })).json();
  assert.deepEqual(direct, { logged: 1 });
  assert.deepEqual(page.errors, []);
});

// update37: the tabs of a strip share its width equally (CSS); titles and history don't matter.
test('equal-width tabs: a draft typed and deleted, a rename and another agent change no width; every strip shares its room, scrolling only below the least width; quick opening and closing leaves nothing behind (update37)', { skip, timeout: 120000 }, async () => {
  const dir = path.join(tmp, 'claude', 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const ids = ['w', 'A conversation with quite a long title'].map((name, k) => {
    const id = `width-${k}-${Date.now().toString(36)}`;
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${JSON.stringify({ type: 'user', message: { role: 'user', content: name }, uuid: `${id}-u0`, parentUuid: null, sessionId: id, cwd: repo, timestamp: new Date().toISOString() })}\n`);
    return id;
  });
  const page = await openPage(['notes.md']);
  await showClaudePanel(page);
  const panel = '.agent-panel[data-agent=claude]';
  const still = () => page.waitFor(`!document.getAnimations().some((a) => /^tab-/.test(a.animationName || '')) && !document.querySelector('.tab-closing')`);
  /** The tabs' widths of a strip, and by how much its content overflows it. */
  const strip = (sel, tab) => page.eval(`(() => { const e = document.querySelector('${sel}'); return { w: [...e.querySelectorAll(':scope > ${tab}')].map((x) => x.getBoundingClientRect().width), over: e.scrollWidth - e.clientWidth, last: e.getBoundingClientRect().right - [...e.children].pop().getBoundingClientRect().right }; })()`);
  const drafts = () => strip(`${panel} .draft-strip`, '.draft-tab');
  const equal = (w, why) => assert.ok(Math.max(...w) - Math.min(...w) < 0.6, `${why}: ${w}`);
  const n0 = (await drafts()).w.length;
  // (An empty draft is used again by ＋: each gets some text.)
  const write = async (text) => { await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`); await page.type(text); };
  for (let i = 0; i < 2; i += 1) { await write(`draft ${i}`); await page.eval(`document.querySelector('${panel} .draft-plus').click()`); await page.waitFor(`document.querySelectorAll('${panel} .draft-strip > .draft-tab[data-draft-id]').length === ${n0 + i + 1}`, 5000); }
  await still();
  const empty = await drafts();
  equal(empty.w, 'empty');
  assert.ok(empty.last < 4, 'the tabs and + fill the strip');
  // Typed, then deleted one by one through the hidden and the visible text.
  await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
  await page.type('A long draft whose title runs far beyond its tab, words and words');
  assert.deepEqual((await drafts()).w, empty.w);
  for (let i = 0; i < 65; i += 1) { await page.key('Backspace', 'Backspace', 8); if (i % 8 === 0 || i > 50) assert.deepEqual((await drafts()).w, empty.w, `after ${i + 1} deleted`); }
  // Conversations: a rename; another agent and back.
  for (const id of ids) {
    if (!await page.eval(`!!document.querySelector('${panel} [data-conv-tab=new][aria-selected=true]')`)) await page.click(`${panel} button[aria-label="Start a new conversation"]`);
    await page.waitFor(`!!document.querySelector('${panel} .sessions-list [data-session=${q(id)}]')`);
    await page.click(`${panel} .sessions-list [data-session=${q(id)}]`);
    await page.waitFor(`!!document.querySelector('${panel} [data-conv-tab=${q(id)}][aria-selected=true]')`);
  }
  await still();
  const convs = () => strip(`${panel} .conv-tabs`, '.conv-tab');
  const before = await convs();
  equal(before.w, 'conversations');
  await page.click(`${panel} [data-conv-tab=${q(ids[0])}] .conv-tab-title`);
  await page.waitFor(`!!document.querySelector('${panel} [data-conv-tab=${q(ids[0])}][aria-selected=true]')`);
  await new Promise((r) => setTimeout(r, 300));
  await page.eval(`document.querySelector('${panel} [data-conv-tab=${q(ids[0])}]').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))`);
  await page.waitFor(`!!document.querySelector('${panel} input.conv-rename, ${panel} .conv-tab input')`, 5000);
  assert.deepEqual((await convs()).w, before.w, 'while renaming');
  await page.type('Renamed to something far longer than it was before');
  await page.key('Enter', 'Enter', 13);
  await page.waitFor(`!document.querySelector('${panel} .conv-rename') && /Renamed/.test(document.querySelector('${panel} [data-conv-tab=${q(ids[0])}]').textContent)`);
  assert.deepEqual((await convs()).w, before.w, 'renamed');
  const draftsNow = (await drafts()).w;
  await page.click('[data-activity=codex]');
  await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=codex] .draft-strip')`);
  await page.click('[data-activity=claude]');
  await page.waitFor(`!!document.querySelector('${panel} .conv-tabs')`);
  await still();
  assert.deepEqual([(await convs()).w, (await drafts()).w], [before.w, draftsNow]);
  // At, just above and just below the least width (60px a draft tab): it scrolls only below; back again, the same widths.
  const count = draftsNow.length;
  const setWidth = (px) => page.eval(`document.querySelector('${panel} .draft-strip').style.width = ${px == null ? "''" : `'${px}px'`}`);
  const rest = await page.eval(`(() => { const e = document.querySelector('${panel} .draft-strip'); const cs = getComputedStyle(e); return parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + ${count} * parseFloat(cs.columnGap) + e.querySelector('.draft-plus-zone').getBoundingClientRect().width; })()`);
  for (const [extra, w, over] of [[30, 60 + 30 / count, 0], [1, 60 + 1 / count, 0], [0, 60, 0], [-1, 60, 1], [-40, 60, 40], [0, 60, 0], [30, 60 + 30 / count, 0]]) {
    await setWidth(rest + 60 * count + extra);
    const s = await drafts();
    equal(s.w, String(extra));
    assert.ok(Math.abs(s.w[0] - w) < 0.1 && Math.abs(s.over - over) <= 1 && (over > 0) === (s.over > 0), `${extra}: ${JSON.stringify(s)}`);
  }
  await setWidth(null);
  assert.deepEqual((await drafts()).w, draftsNow);
  // Files: equal, 260px at most.
  const files = () => strip('.tabbar', '.tab');
  assert.ok((await files()).w.every((x) => x <= 260.5));
  equal((await files()).w, 'files');
  // Opened and closed in quick succession.
  for (let i = 0; i < 4; i += 1) { await write('quick'); await page.eval(`document.querySelector('${panel} .draft-plus').click()`); }
  assert.equal((await drafts()).w.length, count + 4);
  for (let i = 0; i < 4; i += 1) { await page.eval(`document.querySelector('${panel} .draft-tab.active .draft-tab-close').click()`); await new Promise((r) => setTimeout(r, 30)); }
  await still();
  assert.deepEqual((await drafts()).w, draftsNow);
  assert.equal(await page.eval(`[...document.querySelectorAll('.draft-tab, .conv-tab, .tabbar > .tab')].filter((x) => x.getAttribute('style')).length`), 0, 'no inline widths');
  await setWidth(300 + rest); equal((await drafts()).w, 'after a resize'); await setWidth(null);
  assert.deepEqual(page.errors, []);
});

test('Mod+T makes a draft tab and Mod+Shift+T reopens a closed one, wherever the focus is; closing a draft with content asks nothing and offers Reopen; an empty one is not kept (update30)', { skip }, async () => {
  const page = await openPage(['notes.md']);
  await showClaudePanel(page);
  const panel = '.agent-panel[data-agent=claude]';
  const tabs = () => page.eval(`[...document.querySelectorAll('${panel} .draft-tab[data-draft-id]')].map((x) => x.dataset.draftId + (x.classList.contains('active') ? '*' : ''))`);
  const MOD = process.platform === 'darwin' ? 4 : 2;
  const n0 = (await tabs()).length;
  // From the document: a new draft at the end, selected, its prompt focused.
  await page.click('.md-tab .md-doc');
  await page.key('t', 'KeyT', 84, MOD);
  await page.waitFor(`document.querySelectorAll('${panel} .draft-tab[data-draft-id]').length === ${n0 + 1}`);
  const row = await tabs();
  assert.ok(row[row.length - 1].endsWith('*'), `the new tab is last and selected: ${row}`);
  await page.waitFor(`document.activeElement && document.activeElement.matches('${panel} .general-input')`);
  await page.type('A draft to close.');
  const id = row[row.length - 1].slice(0, -1);
  // × closes it at once (no dialog), with a notice offering Reopen (after the tab's opening animation).
  await new Promise((r) => setTimeout(r, 500));
  await page.click(`${panel} .draft-tab[data-draft-id="${id}"] .draft-tab-close`);
  await page.waitFor(`!document.querySelector('${panel} .draft-tab[data-draft-id="${id}"]:not(.tab-closing)') && !!document.querySelector('.toast [data-action=reopen-draft]')`);
  assert.ok(!(await page.eval(`!!document.querySelector('.modal, [role=dialog]:not(.note-popup)')`)), 'nothing asks');
  // Kept with the drafts on the server.
  await new Promise((r) => setTimeout(r, 1500));
  const ws = JSON.parse(fs.readFileSync(path.join(repo, '.webaitex-local', 'workspace.json'), 'utf8'));
  assert.equal(ws.draftStore.closed[0].id, id, 'recently closed, in the draft store');
  // From the file tree: Mod+Shift+T switches to the agent panel and reopens it in its place, its text kept.
  await page.click('[data-activity=files]');
  await page.click('.panel-body.tree');
  await page.key('T', 'KeyT', 84, MOD | 8);
  await page.waitFor(`!!document.querySelector('${panel} .draft-tab[data-draft-id="${id}"].active')`);
  assert.equal(await page.eval(`document.querySelector('${panel} .general-input').value`), 'A draft to close.');
  await page.waitFor(`document.activeElement && document.activeElement.matches('${panel} .general-input')`);
  // Nothing more to reopen; an empty draft closes without a notice and isn't kept.
  await page.key('T', 'KeyT', 84, MOD | 8);
  const before = (await tabs()).length;
  await page.key('t', 'KeyT', 84, MOD);
  await page.waitFor(`document.querySelectorAll('${panel} .draft-tab[data-draft-id]').length === ${before + 1}`);
  await page.eval(`document.querySelectorAll('.toast [data-action=reopen-draft]').forEach((b) => b.closest('.toast').remove())`);
  const empty = (await tabs()).find((x) => x.endsWith('*')).slice(0, -1);
  await new Promise((r) => setTimeout(r, 500));
  await page.click(`${panel} .draft-tab[data-draft-id="${empty}"] .draft-tab-close`);
  await page.waitFor(`!document.querySelector('${panel} .draft-tab[data-draft-id="${empty}"]:not(.tab-closing)')`);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(!(await page.eval(`!!document.querySelector('.toast [data-action=reopen-draft]')`)), 'no notice for an empty draft');
  // Clean up: the draft goes.
  await page.click(`${panel} .draft-tab[data-draft-id="${id}"] .draft-tab-close`);
  assert.deepEqual(page.errors, []);
});

// 0.3.4 §4: quick hints for hidden actions.
test('quick hints: the Build button\'s within half a second, labels bold, no title; straight to Send at once; a press hides it; touch shows nothing; a plain button keeps its title', { skip: paperSkip }, async () => {
  const page = await openNotePaper('normal');
  await showClaudePanel(page);
  await page.waitFor('!!document.querySelector(".agent-panel[data-agent=claude] [data-action=send]")');
  await page.mouseTo(5, 300);
  await new Promise((r) => setTimeout(r, 600));
  const tipNow = `(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden ? h.innerText : null; })()`;
  const center = (sel) => page.eval(`(() => { const r = document.querySelector(${q(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const build = await center('.build-btn');
  assert.equal(await page.eval(`document.querySelector('.build-btn').hasAttribute('title')`), false, 'no native tooltip');
  assert.match(await page.eval(`document.querySelector('.build-btn').getAttribute('aria-description')`), /^Left-click: build this paper/);
  await page.mouseTo(build.x - 3, build.y);
  const t0 = Date.now();
  await page.mouseTo(build.x, build.y);
  const tip = await page.waitFor(tipNow, 2000);
  assert.ok(Date.now() - t0 < 700, `within half a second: ${Date.now() - t0} ms`);
  assert.equal(tip, 'Left-click: build this paper\nRight-click: open the build menu');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.hint-tip b')].map((b) => b.textContent)`), ['Left-click:', 'Right-click:']);
  // Straight to the Send button: its hint at once.
  const send = await center('.agent-panel[data-agent=claude] [data-action=send]');
  await page.mouseTo(send.x, send.y);
  const t1 = Date.now();
  const sendTip = await page.waitFor(`(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden && /open send options/.test(h.innerText) && h.innerText; })()`, 2000);
  assert.ok(Date.now() - t1 < 150, `at once: ${Date.now() - t1} ms`);
  assert.match(sendTip, /^Left-click: .*\nRight-click: open send options$/);
  // A press hides it (and it stays hidden while the pointer stays).
  await page.mouseDown(send.x, send.y, { button: 'right' });
  await page.mouseUp(send.x, send.y, { button: 'right' });
  await page.waitFor(`${tipNow} === null`, 1000);
  await page.key('Escape', 'Escape', 27);
  await new Promise((r) => setTimeout(r, 500));
  // Touch: nothing.
  await page.mouseTo(10, 10);
  await new Promise((r) => setTimeout(r, 500));
  const box = await center('.page-input');
  await page.tap(box.x, box.y);
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(await page.eval(tipNow), null, 'no hint for touch');
  // A plain button keeps its title (the usual tooltip).
  assert.equal(await page.eval(`document.querySelector('[data-action=hide-doc]').getAttribute('title')`), 'Hide document workspace');
  assert.equal(await page.eval(`document.querySelector('[data-action=hide-doc]').hasAttribute('data-hint')`), false);
  assert.deepEqual(page.errors, []);
});

// 0.3.4 §6: a compiled PDF opens as its paper.
test('a reply link to a paper\'s built PDF activates that paper\'s tab in Preview (no second tab); with the paper closed it opens one paper tab; #page=N reaches its page in a plain PDF', { skip: paperSkip }, async () => {
  const page = await openNotePaper('normal');
  const tabs = () => page.eval(`[...document.querySelectorAll('[data-tab-id]')].map((e) => e.querySelector('.tab-title, .tab-name')?.textContent || e.textContent.trim())`);
  const view = () => page.eval(`(document.querySelector('[data-view][aria-selected=true]') || {}).dataset?.view || null`);
  // The paper in Source, then another file in front.
  await page.click('[data-view=tex]');
  await page.waitFor(`document.querySelector('[data-view=tex]').getAttribute('aria-selected') === 'true'`);
  await sendToClaude(page, `See [the PDF](<${repo}/notepaper/paper.pdf#page=1>), [page 3](article.pdf#page=3) and [line 5](notepaper/paper.pdf:5).`);
  // (Its own three links: other tests' messages may be in the same conversation.)
  await page.waitFor(`['article.pdf#page=3', 'notepaper/paper.pdf:5', ${q(`${repo}/notepaper/paper.pdf#page=1`)}].every((r) => document.querySelector('.msg.user .user-md a.file-ref[data-file-ref="' + r + '"]'))`);
  await idle(page);
  // A plain PDF at its page.
  await page.click('.msg.user .user-md a.file-ref[data-file-ref="article.pdf#page=3"]');
  await page.waitFor(`/article\\.pdf/.test((document.querySelector('[data-tab-id][aria-selected=true]') || {}).textContent || '')`);
  await page.waitFor(`document.querySelector('.page-input') && document.querySelector('.page-input').value === '3'`, 15000);
  const before = await tabs();
  // The built PDF: the paper's tab, in Preview; no new tab.
  const link = `${repo}/notepaper/paper.pdf#page=1`;
  await page.click(`.msg.user .user-md a.file-ref[data-file-ref=${q(link)}]`);
  await page.waitFor(`/paper\\.tex/.test((document.querySelector('[data-tab-id][aria-selected=true]') || {}).textContent || '')`);
  await page.waitFor(`document.querySelector('[data-view=pdf]') && document.querySelector('[data-view=pdf]').getAttribute('aria-selected') === 'true'`);
  assert.deepEqual(await tabs(), before, 'no second tab');
  assert.ok(!(await tabs()).some((x) => /paper\.pdf/.test(x)));
  // A line of the PDF: a line of the main file (forward SyncTeX: highlighted in the PDF).
  await page.click('.msg.user .user-md a.file-ref[data-file-ref="notepaper/paper.pdf:5"]');
  await page.waitFor(`!!document.querySelector('.pdf-page[data-page="1"] .pdf-hl-sync')`, 10000);
  assert.deepEqual(await tabs(), before);
  // Closed: the same link opens one paper tab (in Preview).
  // (Other tests may have left other papers named paper.tex open: this one is told by its tab id.)
  const papers = `[...document.querySelectorAll('[data-tab-id]')].filter((e) => /paper\\.tex/.test(e.textContent)).length`;
  const n = await page.eval(papers);
  const closed = await page.eval(`document.querySelector('[data-tab-id][aria-selected=true]').dataset.tabId`);
  await page.eval(`document.querySelector('[data-tab-id][aria-selected=true] .tab-close').click()`);
  await page.waitFor(`!document.querySelector('[data-tab-id=${q(closed)}]')`);
  assert.equal(await page.eval(papers), n - 1);
  await page.click(`.msg.user .user-md a.file-ref[data-file-ref=${q(link)}]`);
  await page.waitFor(`${papers} === ${n}`);
  await page.waitFor(`/paper\\.tex/.test((document.querySelector('[data-tab-id][aria-selected=true]') || {}).textContent || '')`);
  await page.waitFor(`document.querySelector('[data-view=pdf]') && document.querySelector('[data-view=pdf]').getAttribute('aria-selected') === 'true'`);
  assert.ok(!(await tabs()).some((x) => /paper\.pdf/.test(x)), 'not a plain PDF tab');
  assert.equal(await view(), 'pdf');
  assert.deepEqual(page.errors, []);
});

// update37: a Note's formulas and references come from the paper its first line names.
test('a Note from paper A while B is read shows A\'s macro and number, hover and click find A\'s fourth chapter; a plain message is B\'s (update37)', { skip: paperSkip, timeout: 180000 }, async () => {
  const book = (v, four) => ({
    'main.tex': `\\documentclass{book}\n\\newcommand{\\vv}{\\mathrm{${v}}}\n\\begin{document}\n\\include{chapter1}\n\\include{chapter4}\n\\end{document}\n`,
    'chapter1.tex': `\\chapter{One}\nBy \\eqref{eq:key} we have $\\vv$.\n`,
    'chapter4.tex': four,
  });
  const A = book('AAA', '\\setcounter{chapter}{3}\\chapter{Four}\n\\begin{equation} a=1 \\end{equation}\n\\begin{equation} E=mc^2 \\label{eq:key} \\end{equation}\n');
  const B = book('BBB', '\\chapter{Two}\n\\begin{equation} F=ma \\label{eq:key} \\end{equation}\n');
  for (const [d, files] of [['refs-a', A], ['refs-b', B]]) {
    fs.mkdirSync(path.join(repo, d), { recursive: true });
    for (const [f, t] of Object.entries(files)) fs.writeFileSync(path.join(repo, d, f), t.replace('\\documentclass{book}', '\\documentclass{book}\n\\usepackage{amsmath}'));
    execFileSync('latexmk', ['-pdf', '-synctex=1', '-interaction=nonstopmode', 'main.tex'], { cwd: path.join(repo, d), stdio: 'ignore' });
  }
  const page = await openNotePaper('normal');
  const openPaper = async (d) => {
    await sendToClaude(page, `Open [${d}](<${d}/main.pdf#page=1>).`);
    await page.waitFor(`!!document.querySelector('.msg.user a.file-ref[data-file-ref="${d}/main.pdf#page=1"]')`);
    await idle(page);
    await page.eval(`[...document.querySelectorAll('.msg.user a.file-ref[data-file-ref="${d}/main.pdf#page=1"]')].pop().click()`);
    await page.waitFor(`document.querySelector('[data-tab-id][aria-selected=true]')?.title.includes('${d}/') || (document.querySelector('[data-tab-id][aria-selected=true]')?.textContent || '').includes('main')`, 20000);
  };
  await openPaper('refs-b');
  await sendToClaude(page, '[refs-a/chapter1.tex:3](<refs-a/chapter1.tex:3>)\n> By \\eqref{eq:key} we have $\\vv$.\n\nnoteofa\n\n---\n\n[refs-b/chapter1.tex:3](<refs-b/chapter1.tex:3>)\n> By \\eqref{eq:key} we have $\\vv$.\n\nnoteofb\n\n---\n\nplain \\eqref{eq:key} $\\vv$');
  const last = `[...document.querySelectorAll('.msg.user .user-md')].pop()`;
  const refs = `[...${last}.querySelectorAll('a.tex-ref')].map((a) => a.textContent + ' ' + a.dataset.refPaper)`;
  await page.waitFor(`${last}?.textContent.includes('noteofa') && ${refs}.length === 3 && !document.querySelector('.msg.assistant .streaming')`, 20000);
  assert.deepEqual(await page.eval(refs), ['(4.2) refs-a/main.tex', '(2.1) refs-b/main.tex', '(2.1) refs-b/main.tex']);
  assert.deepEqual(await page.eval(`[...${last}.querySelectorAll('.math .katex-html')].map((x) => x.textContent)`), ['AAA', 'BBB', 'BBB']);
  await idle(page);
  const ofA = '.msg.user a.tex-ref[data-ref-paper="refs-a/main.tex"]';
  await page.eval(`document.querySelector(${q(ofA)}).scrollIntoView({ block: 'center' })`);
  await new Promise((r) => setTimeout(r, 300));
  await page.hover(ofA);
  await page.waitFor('!!document.querySelector(".file-ref-preview .frp-body img")', 20000);
  const seen = await page.eval(`fetch('/api/paper/ref-preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo: ${q(repo)}, root: 'refs-a/main.tex', kind: 'ref', key: 'eq:key' }) }).then((r) => r.json())`);
  assert.equal(seen.source.file, 'refs-a/chapter4.tex');
  await page.click(ofA);
  await page.waitFor(`!!document.querySelector('.pdf-page[data-page="${seen.pdf.page}"] .pdf-hl-sync')`, 20000);
  assert.deepEqual(page.errors, []);
});

// update37: source line and PDF page links show the file name; hover and click have the whole target.
test('compact file links: names only, hover with the full path and range, the source editor at the line, the PDF at its page with the paper open or closed, whole links copied (update37)', { skip: paperSkip, timeout: 120000 }, async () => {
  for (const d of ['cl-a', 'cl-b']) { fs.mkdirSync(path.join(repo, d), { recursive: true }); fs.writeFileSync(path.join(repo, d, '!!!引言 x.js'), Array.from({ length: 300 }, (_, i) => `const ${d.replace('-', '')}${i + 1} = 1;`).join('\n')); }
  await buildPaper('clpaper/paper.tex', NOTE_PAPER.replace('\\end{document}', '\\newpage\nSecond page.\n\\end{document}'));
  await post('/api/repo/workspace/patch', { repo, patch: { tabs: [], activeTabId: null } }); // (other tests' papers are paper.tex too)
  const page = await newPage(workbench('clpaper/paper.tex'));
  await page.waitFor(`!!document.querySelector('.pdf-page[data-page="1"] .textLayer span')`, 20000);
  await sendToClaude(page, '[clpaper/paper.tex:5-7](<clpaper/paper.tex:5-7>) · [clpaper/paper.pdf#page=2](<clpaper/paper.pdf#page=2>) [cl-a/!!!引言 x.js:150](<cl-a/!!!引言 x.js:150>) [cl-b/!!!引言 x.js:250](<cl-b/!!!引言 x.js:250>) [in words](<cl-a/!!!引言 x.js:9>)');
  const sel = (t) => `.msg.user .user-md a.file-ref[data-file-ref=${q(t)}]`;
  await page.waitFor(`!!document.querySelector(${q(sel('cl-b/!!!引言 x.js:250'))})`);
  await idle(page);
  assert.equal(await page.eval(`document.querySelector(${q(sel('cl-b/!!!引言 x.js:250'))}).closest('.user-md').innerText.trim()`), 'paper.tex · paper.pdf !!!引言 x.js !!!引言 x.js in words');
  const head = async (t) => {
    await page.eval(`document.querySelector(${q(sel(t))}).scrollIntoView({ block: 'center' })`);
    await page.eval(`document.querySelector(${q(sel(t))}).dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`);
    await page.waitFor(`document.querySelector('.file-ref-preview .frp-head')?.textContent === ${q(t)} && !!document.querySelector('.file-ref-preview .frp-body')`, 15000);
    const r = await page.eval(`(() => { const b = document.querySelector('.file-ref-preview .frp-body'); return b.querySelector('img') ? 'image' : b.textContent.slice(0, 40); })()`);
    await page.eval(`document.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))`);
    return r;
  };
  assert.equal(await head('clpaper/paper.tex:5-7'), 'image');
  assert.equal(await head('clpaper/paper.pdf#page=2'), 'image');
  assert.match(await head('cl-a/!!!引言 x.js:150'), /^const cla150 /);
  assert.match(await head('cl-b/!!!引言 x.js:250'), /^const clb250 /);
  // Copied whole: the message's text as it was sent; one link selected alone too.
  const copy = (el) => page.eval(`(() => { const el = ${el}; const s = getSelection(); s.selectAllChildren(el); let out = null; const d = new DataTransfer(); el.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: d })); out = d.getData('text/plain'); s.removeAllRanges(); return out.trim(); })()`);
  const first = `document.querySelector(${q(sel('clpaper/paper.tex:5-7'))})`;
  assert.equal(await copy(first), '[clpaper/paper.tex:5-7](<clpaper/paper.tex:5-7>)');
  assert.match(await copy(`${first}.closest('p')`), /^\[clpaper\/paper\.tex:5-7\]\(<clpaper\/paper\.tex:5-7>\) · \[clpaper\/paper\.pdf#page=2\]\(<clpaper\/paper\.pdf#page=2>\) \[cl-a\/!!!引言 x\.js:150\]/);
  // The source editor at the line; the PDF at its page: with the paper open, then closed.
  const inSource = `(() => { const s = [...document.querySelectorAll('.cm-scroller')].find((x) => x.getClientRects().length); const r = s && s.getBoundingClientRect(); return !!r && [...document.querySelectorAll('.cm-lineNumbers .cm-gutterElement')].some((l) => { const b = l.getBoundingClientRect(); return l.textContent === '5' && b.height > 0 && b.top >= r.top && b.bottom <= r.bottom; }); })()`;
  const onPage2 = `document.querySelector('.page-input') && document.querySelector('.page-input').value === '2'`;
  for (const state of ['open', 'closed']) {
    const close = async () => { if (state === 'closed') { const id = await page.eval(`(() => { const e = document.querySelector('[data-tab-id][aria-selected=true]'); e.querySelector('.tab-close').click(); return e.dataset.tabId; })()`); await page.waitFor(`!document.querySelector('[role=tab][data-tab-id="${id}"]')`); } };
    await close();
    await page.eval(`document.querySelector(${q(sel('clpaper/paper.tex:5-7'))}).click()`);
    await page.waitFor(inSource, 15000);
    await close();
    await page.eval(`document.querySelector(${q(sel('clpaper/paper.pdf#page=2'))}).click()`);
    await page.waitFor(`/paper\\.tex/.test((document.querySelector('[data-tab-id][aria-selected=true]') || {}).textContent || '')`, 15000);
    await page.waitFor(onPage2, 15000);
  }
  await page.eval(`document.querySelector(${q(sel('cl-b/!!!引言 x.js:250'))}).click()`);
  await page.waitFor(`[...document.querySelectorAll('.cm-line')].some((l) => l.textContent.startsWith('const clb250 ') && l.getBoundingClientRect().height)`);
  assert.deepEqual(page.errors, []);
});

// update19 §1: a PDF link's hover preview renders the page.
test('hovering a reply link to the paper\'s PDF shows the page as an image, never the file\'s bytes', { skip: paperSkip }, async () => {
  const page = await openNotePaper('normal');
  await sendToClaude(page, 'Preview [the PDF](notepaper/paper.pdf#page=1) please.');
  await page.waitFor('!!document.querySelector(".msg.user .user-md a.file-ref[data-file-ref=\\"notepaper/paper.pdf#page=1\\"]")');
  await idle(page);
  // (The chat may render again once the reply is in: hover the link as it is then.)
  const link = '.msg.user .user-md a.file-ref[data-file-ref="notepaper/paper.pdf#page=1"]';
  await page.waitFor(`(() => { const a = document.querySelector(${q(link)}); return !!a && a.getBoundingClientRect().width > 0; })()`);
  await new Promise((r) => setTimeout(r, 300));
  await page.hover(link);
  await page.waitFor('!!document.querySelector(".file-ref-preview .frp-body img")', 20000);
  const text = await page.eval('document.querySelector(".file-ref-preview").innerText');
  assert.doesNotMatch(text, /%PDF|endobj|stream/);
  assert.match(text, /notepaper\/paper\.pdf#page=1/);
  assert.ok(await page.waitFor('(() => { const i = document.querySelector(".file-ref-preview img"); return i.complete && i.naturalWidth > 100; })()'));
  assert.deepEqual(page.errors, []);
});

// update19 §3: one Note's popup resized and moved, for that Note only.
test('a Note popup resized by its grip and moved by its header keeps that size and place when reopened; another Note\'s is placed automatically; header and marker drags never start a move to another prompt tab', { skip: paperSkip }, async () => {
  await buildPaper('popuppaper/paper.tex', POPUP_PAPER);
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await newPage(workbench('popuppaper/paper.tex'));
  await page.waitFor(`[...document.querySelectorAll('.textLayer span')].some((s) => s.textContent.includes('Pivotword'))`, 20000);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  await wordAt(page, 'Pivotword', 0.3);
  const n = await wordNote(page, 'Pivotword');
  const id = await page.eval(`document.querySelector('.note-popup').dataset.notePopup`);
  assert.ok(id);
  // Resize by the grip: wider and taller (from its size at the press: the content may have settled since).
  await new Promise((r) => setTimeout(r, 500));
  const r0 = await rectOf(page, '.note-popup');
  const g = await rectOf(page, '.note-popup .np-grip');
  await page.drag((g.left + g.right) / 2, (g.top + g.bottom) / 2, (g.left + g.right) / 2 + 60, (g.top + g.bottom) / 2 + 50, 10);
  let p = await rectOf(page, '.note-popup');
  assert.ok(near(p.right - p.left, r0.right - r0.left + 60, 2), `width: ${JSON.stringify({ p, r0 })}`);
  assert.ok(near(p.bottom - p.top, r0.bottom - r0.top + 50, 2), `height: ${JSON.stringify({ p, r0 })}`);
  assert.equal(p.side, 'adjusted');
  // Tiny: at least 280 × 160.
  const g2 = await rectOf(page, '.note-popup .np-grip');
  await page.drag(g2.left + 4, g2.top + 4, g2.left - 600, g2.top - 600, 10);
  p = await rectOf(page, '.note-popup');
  assert.ok(near(p.right - p.left, 280, 1) && near(p.bottom - p.top, 160, 1), `minimum: ${JSON.stringify(p)}`);
  const g3 = await rectOf(page, '.note-popup .np-grip');
  await page.drag(g3.left + 4, g3.top + 4, g3.left + 104, g3.top + 84, 10);
  // Move by the header (a press on its empty part), watching that no element drag begins.
  const head = await rectOf(page, '.note-popup .note-head .spacer');
  const hx = (head.left + head.right) / 2, hy = (head.top + head.bottom) / 2;
  const before = await rectOf(page, '.note-popup');
  await page.mouseDown(hx, hy);
  for (let i = 1; i <= 8; i++) await page.mouseMove(hx - 5 * i, hy + 3 * i);
  assert.equal(await page.eval(`!!document.querySelector('.note-card.lifted, .el-ghost, .drag-ghost')`), false, 'no element drag');
  await page.mouseUp(hx - 40, hy + 24);
  p = await rectOf(page, '.note-popup');
  assert.ok(near(p.left, before.left - 40, 2) && near(p.top, before.top + 24, 2), `moved: ${JSON.stringify({ p, before })}`);
  assert.ok(inside(p, n.area), 'inside the document area');
  assert.ok(await page.eval(`!!document.querySelector('.note-popup')`), 'the header click after a move did not hide it');
  const anchor = () => rectOf(page, `.pdf-note-anchor:last-of-type`);
  const a0 = await anchor();
  const rel = { x: p.left - a0.left, y: p.top - a0.top, w: p.right - p.left, h: p.bottom - p.top };
  // Closed and opened again (its marker): the same size and place, relative to the Note.
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`);
  await clickInPlace(page, `.pdf-marker[data-note-id=${q(id)}]`);
  await page.waitFor(`!!document.querySelector('.note-popup.adjusted')`);
  p = await rectOf(page, '.note-popup');
  const a1 = await rectOf(page, `.pdf-note-anchor`);
  assert.ok(near(p.right - p.left, rel.w) && near(p.bottom - p.top, rel.h), 'the same size');
  assert.ok(near(p.left - a1.left, rel.x) && near(p.top - a1.top, rel.y), `the same place: ${JSON.stringify({ p, a1, rel })}`);
  // Scrolling carries it with its Note.
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop += 40`);
  await new Promise((r) => setTimeout(r, 200));
  const p2 = await rectOf(page, '.note-popup');
  assert.ok(near(p2.top, p.top - 40), 'scrolls with its Note');
  // A marker drag toward the prompt box: nothing is lifted, the Note stays in its draft.
  const m = await rectOf(page, `.pdf-marker[data-note-id=${q(id)}]`);
  const box = await rectOf(page, '.agent-panel .draft');
  await page.mouseDown((m.left + m.right) / 2, (m.top + m.bottom) / 2);
  for (let i = 1; i <= 10; i++) await page.mouseMove((m.left + m.right) / 2 + ((box.left + 20 - (m.left + m.right) / 2) * i) / 10, (m.top + m.bottom) / 2 + ((box.top + 10 - (m.top + m.bottom) / 2) * i) / 10);
  assert.equal(await page.eval(`!!document.querySelector('.note-card.lifted')`), false, 'a marker does not drag the Note');
  await page.mouseUp(box.left + 20, box.top + 10);
  assert.equal((await savedNotes()).length >= 1, true);
  // Another Note: placed automatically.
  await page.key('Escape', 'Escape', 27);
  await wordAt(page, 'Secondword', 0.3);
  await wordNote(page, 'Secondword');
  assert.notEqual(await page.eval(`document.querySelector('.note-popup').dataset.side`), 'adjusted');
  assert.equal(await page.eval(`document.querySelector('.note-popup').classList.contains('adjusted')`), false);
  assert.deepEqual(page.errors, []);
});

// update19 §4: hints name the middle click.
test('a document tab\'s hint has Left-click, Right-click and Middle-click lines; a prompt tab\'s too, as a quick hint', { skip }, async () => {
  const page = await openPage(['notes.md']);
  await page.mouseTo(5, 400);
  await new Promise((r) => setTimeout(r, 500));
  const tab = await rectOf(page, '[role=tab][data-tab-id][aria-selected=true] .tab-title');
  await page.mouseTo((tab.left + tab.right) / 2, (tab.top + tab.bottom) / 2);
  const tip = await page.waitFor(`(() => { const h = document.querySelector('.hint-tip'); return h && !h.hidden ? h.innerText : null; })()`, 3000);
  const lines = tip.split('\n');
  assert.deepEqual(lines.slice(-3).map((l) => l.split(':')[0]), ['Left-click', 'Right-click', 'Middle-click'], tip);
  assert.equal(lines[lines.length - 1], 'Middle-click: close this tab');
  const draft = await page.eval(`(() => { const d = document.querySelector('.draft-tab[role=tab]'); return d ? { hint: d.dataset.hint, title: d.getAttribute('title') } : null; })()`);
  if (draft) {
    assert.match(draft.hint, /\nMiddle-click: close this tab$/);
    assert.equal(draft.title, null, 'no native title');
  }
  assert.deepEqual(page.errors, []);
});

// update19 §5: the browser's own scroll bars again.
test('zoomed beyond the pane: no .hscroll, no scroll-bar styling on .pdf-scroll, the viewer does not clip; Shift+wheel moves sideways', { skip }, async (t) => {
  await resetMargins('article.pdf');
  t.after(() => resetMargins('article.pdf'));
  const page = await openPdf('article.pdf');
  const v = await rectOf(page, '.pdf-viewer');
  const x = (v.left + v.right) / 2, y = (v.top + v.bottom) / 2;
  await page.wheel(x, y, 0, -280, 2); // Ctrl+wheel: zoom in
  await page.waitFor(`(() => { const sc = document.querySelector('.pdf-scroll'); return sc.scrollWidth > sc.clientWidth * 1.5; })()`);
  await page.mouseTo(x, v.bottom - 5);
  await new Promise((r) => setTimeout(r, 400));
  const st = await page.eval(`(() => {
    const sc = document.querySelector('.pdf-scroll');
    const cs = getComputedStyle(sc);
    const rules = [];
    for (const sh of document.styleSheets) { let rs; try { rs = sh.cssRules; } catch { continue; } for (const r of rs) if (r.selectorText && /pdf-scroll/.test(r.selectorText) && (/scrollbar/.test(r.selectorText) || /scrollbar/.test(r.cssText))) rules.push(r.cssText); }
    return { hscroll: !!document.querySelector('.hscroll, [data-hscroll]'), width: cs.scrollbarWidth, color: cs.scrollbarColor, rules, overflow: getComputedStyle(sc.closest('.pdf-viewer')).overflow };
  })()`);
  assert.deepEqual(st, { hscroll: false, width: 'auto', color: 'auto', rules: [], overflow: 'visible' });
  const left0 = await page.eval(`document.querySelector('.pdf-scroll').scrollLeft`);
  await page.wheel(x, y, 0, 200, 8); // Shift+wheel
  await page.waitFor(`document.querySelector('.pdf-scroll').scrollLeft !== ${left0}`, 3000);
  assert.deepEqual(page.errors, []);
});

// update19 §6: the page outline from the ⋯ menu; no corner icon.
const OUTLINE_PAPER = String.raw`\documentclass{article}
\usepackage{hyperref}
\begin{document}
\section{Alpha chapter}
First page.
\newpage
\section{Bravo chapter}
Second page.
\newpage
\section{Charlie chapter}
Third page.
\end{document}
`;
test('Document ⋯ → Outline and pages: the menu closes, the chapters show at once and jump; thumbnails as the other view; closed, the reading area is whole; no corner icon or Reader default', { skip: paperSkip }, async () => {
  await buildPaper('outlinepaper/paper.tex', OUTLINE_PAPER);
  const page = await newPage(workbench('outlinepaper/paper.tex'));
  await page.waitFor(`document.querySelectorAll('.pdf-page').length === 3`, 20000);
  await pdfToolbar(page);
  const whole = () => page.eval(`(() => { const a = document.querySelector('.pdf-reading-area').getBoundingClientRect(); const v = document.querySelector('.pdf-reading-area > .pdf-viewer').getBoundingClientRect(); return Math.abs(a.left - v.left) < 1 && Math.abs(a.width - v.width) < 1; })()`);
  assert.equal(await page.eval(`!!document.querySelector('.pdf-reading-area .pdf-nav-toggle, .pdf-reading-area .pdf-nav')`), false, 'no corner icon');
  assert.ok(await whole(), 'no reserved space');
  await menuItem(page, 'page-outline');
  await page.waitFor(`!document.querySelector('[data-action=page-outline]')`);
  await page.waitFor(`document.querySelectorAll('.pdf-nav .outline-item').length === 3`, 10000);
  assert.equal(await page.eval(`document.querySelector('.pdf-nav select').value`), 'outline');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.pdf-nav .outline-item')].map((b) => b.textContent.replace(/^\\d+\\s*/, ''))`), ['Alpha chapter', 'Bravo chapter', 'Charlie chapter']);
  await page.eval(`[...document.querySelectorAll('.pdf-nav .outline-item')][2].click()`);
  await page.waitFor(`document.querySelector('.page-input') && document.querySelector('.page-input').value === '3'`, 10000);
  // Thumbnails.
  await page.eval(`(() => { const s = document.querySelector('.pdf-nav select'); s.value = 'pages'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.waitFor(`document.querySelectorAll('.pdf-nav .pdf-thumb').length === 3`, 10000);
  // Closed: the whole reading area.
  await page.click('.pdf-nav [data-action=close-outline]');
  await page.waitFor(`!document.querySelector('.pdf-nav')`);
  assert.ok(await whole());
  // The Reader defaults switch is gone.
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'web', 'components', 'Settings.jsx'), 'utf8'), /showPdfNav/);
  assert.deepEqual(page.errors, []);
});

// update19 §7, update24: the toolbar icon layout per repository.
test('hiding Codex for repository A (Set for repository) leaves it in repository B and globally; its blue dot follows global again', { skip }, async () => {
  const other = path.join(tmp, 'layout-b');
  fs.mkdirSync(other, { recursive: true });
  if (!fs.existsSync(path.join(other, '.git'))) execFileSync('git', ['init', '-q', other]);
  fs.writeFileSync(path.join(other, 'b.md'), '# B\n');
  const all = ['files', 'search', 'codex', 'claude', 'antigravity', 'terminal', 'git'];
  const api = (url, body) => fetch(`${base}${url}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  await api('/api/settings', { activityIcons: all });
  await api('/api/repo/settings', { repo, unset: ['activityIcons'] });
  const icons = (p) => p.eval(`[...document.querySelectorAll('[data-activity]')].map((e) => e.dataset.activity).filter((a) => a !== 'settings')`);
  const own = () => { try { return JSON.parse(fs.readFileSync(path.join(repo, '.webaitex-local', 'settings.json'), 'utf8')); } catch { return {}; } };
  try {
    let page = await openPage([]);
    assert.ok((await icons(page)).includes('codex'));
    // The toolbar's context menu: Settings → UI in repository mode, at the icon list.
    await page.eval(`document.querySelector('.activity-bar').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 40, clientY: 40 }))`);
    await page.waitFor(`[...document.querySelectorAll('.activity-context button, .activity-context [role=menuitem]')].length > 0`);
    await page.eval(`[...document.querySelectorAll('.activity-context button, .activity-context [role=menuitem]')][0].click()`);
    await page.waitFor(`!!document.querySelector('[data-scope-bar]') && !!document.querySelector('#activity-layout [data-activity-id=codex]')`);
    await page.eval(`(() => {
      const dt = new DataTransfer();
      const chip = document.querySelector('#activity-layout [data-activity-id=codex]');
      chip.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
      const hidden = document.querySelector('#activity-layout [data-area=hidden]');
      hidden.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      hidden.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    })()`);
    await page.waitFor(`!document.querySelector('[data-activity=codex]')`);
    assert.deepEqual(own().activityIcons, all.filter((a) => a !== 'codex'));
    assert.deepEqual((await (await fetch(`${base}/api/settings`)).json()).settings.activityIcons, all, 'the global layout is unchanged');
    // Repository B follows global.
    const b = await newPage(pageUrl(base, other));
    await b.waitFor('!!document.querySelector("[data-activity=files]")');
    assert.ok((await icons(b)).includes('codex'), 'B still has Codex');
    // Back in A: still hidden; its blue dot (↺) follows global again.
    page = await openPage([]);
    assert.ok(!(await icons(page)).includes('codex'), 'A: still hidden');
    await openSettings(page, 'ui');
    await page.waitFor(`!!document.querySelector('[data-mark=global][data-setting-path=activityIcons]')`);
    await page.click('[data-action=set-for-repository]');
    await page.waitFor(`!!document.querySelector('[data-mark=repo][data-setting-path=activityIcons]')`);
    await page.click('[data-mark=repo][data-setting-path=activityIcons]');
    await page.waitFor(`!!document.querySelector('[data-activity=codex]')`);
    assert.equal('activityIcons' in own(), false, 'only that key is deleted');
    assert.deepEqual(page.errors, []);
    assert.deepEqual(b.errors, []);
  } finally {
    await api('/api/settings', { activityIcons: all });
    await api('/api/repo/settings', { repo, unset: ['activityIcons'] });
  }
});

// update20 §3: Outline and pages; a PDF without an outline opens on the thumbnails.
test('Outline and pages: the menu item\'s name; a PDF without an outline opens on the page thumbnails', { skip }, async () => {
  const page = await openPdf('article.pdf');
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('[data-action=page-outline]')`);
  assert.equal(await page.eval(`document.querySelector('[data-action=page-outline]').textContent.trim()`), 'Outline and pages');
  await page.click('[data-action=page-outline]');
  await page.waitFor(`document.querySelectorAll('.pdf-nav .pdf-thumb').length > 1`, 10000);
  assert.equal(await page.eval(`document.querySelector('.pdf-nav select').value`), 'pages');
  // The drop-down still switches to the outline (none here).
  await page.eval(`(() => { const s = document.querySelector('.pdf-nav select'); s.value = 'outline'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.waitFor(`/no outline/.test(document.querySelector('.pdf-nav-list').textContent)`);
  assert.deepEqual(page.errors, []);
});

// 0.4.0 §2: settings in their layers.
const openSettings = async (page, cat) => {
  await page.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
  await page.waitFor(`!!document.querySelector('.settings-cat, .settings-back')`, 10000);
  // Settings opens on the page last shown: back to the list.
  for (let i = 0; i < 3 && !(await page.eval(`!!document.querySelector('.settings-cat')`)); i++) await page.click('.settings-back');
  await page.waitFor(`!!document.querySelector('.settings-cat')`, 5000);
  if (cat) await page.click(`.settings-cat[data-page="${cat}"]`);
};
test('Set for repository (update24): Repository settings… opens LaTeX in repository mode; Build mode set there writes autoBuild even when equal to global; global mode shows ○; ↺ deletes only that key; global-only pages and the home page have no button', { skip: paperSkip }, async (t) => {
  const own = () => { try { return JSON.parse(fs.readFileSync(path.join(repo, '.webaitex-local', 'settings.json'), 'utf8')); } catch { return {}; } };
  const putRepo = (body) => fetch(`${base}/api/repo/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, ...body }) });
  const putGlobal = (body) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  const until = async (fn) => { const d = Date.now() + 5000; while (!fn() && Date.now() < d) await new Promise((r) => setTimeout(r, 100)); return fn(); };
  await putRepo({ unset: ['autoBuild', 'reviewMode', 'readerDefaults.pdfZoom'] });
  await putGlobal({ autoBuild: true });
  t.after(async () => { await putRepo({ unset: ['autoBuild', 'reviewMode', 'readerDefaults.pdfZoom'] }); await putGlobal({ autoBuild: true }); });
  const page = await openNotePaper('normal');
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('[data-action=repo-settings]')`);
  await page.click('[data-action=repo-settings]');
  await page.waitFor(`!!document.querySelector('.settings-panel[data-page=latex] [data-scope-bar]')`, 10000);
  assert.match(await page.eval(`document.querySelector('[data-scope-bar]').textContent`), new RegExp(`Setting for repository ${path.basename(repo)}`));
  // Global-only settings are greyed out and disabled.
  assert.ok(await page.eval(`!!document.querySelector('[data-global-only] fieldset[disabled] #tex-environment, [data-global-only] #tex-environment')`));
  // Build mode: Automatic, equal to the global value, is still written.
  await page.eval(`(() => { const e = document.querySelector('[data-setting=autoBuild]'); e.value = 'manual'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  assert.ok(await until(() => own().autoBuild === false));
  await page.eval(`(() => { const e = document.querySelector('[data-setting=autoBuild]'); e.value = 'auto'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  assert.ok(await until(() => own().autoBuild === true), 'equal to global, still set for the repository');
  await putGlobal({ autoBuild: false });
  assert.equal(own().autoBuild, true, 'stays when global changes');
  await page.waitFor(`document.querySelector('[data-scope-count]').dataset.scopeCount === '1'`);
  // Back to global: the hollow dot, and the button counts the override.
  await page.click('[data-action=back-to-global]');
  await page.waitFor(`!!document.querySelector('[data-mark=global][data-setting-path=autoBuild]')`);
  assert.match(await page.eval(`document.querySelector('[data-action=set-for-repository]').textContent`), /· 1/);
  assert.equal(await page.eval(`document.querySelector('[data-setting=autoBuild]').value`), 'manual', 'the global value in the global mode');
  // Its hollow dot enters repository mode; ↺ follows global, deleting only that key.
  await putRepo({ set: { readerDefaults: { pdfZoom: 'fit-page' } } });
  await page.click('[data-mark=global][data-setting-path=autoBuild]');
  await page.waitFor(`!!document.querySelector('[data-mark=repo][data-setting-path=autoBuild]')`);
  await page.click('[data-mark=repo][data-setting-path=autoBuild]');
  assert.ok(await until(() => !('autoBuild' in own())));
  assert.deepEqual(own().readerDefaults, { pdfZoom: 'fit-page' }, 'the other override stays');
  // Settings home: no This repository or Defaults for new repositories; Agents has no button.
  await openSettings(page);
  const cats = await page.eval(`[...document.querySelectorAll('.settings-cat')].map((c) => c.dataset.page)`);
  assert.deepEqual(cats.filter((c) => c === 'repo' || c === 'repo-defaults'), []);
  await page.click('.settings-cat[data-page="agents"]');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await page.eval(`!!document.querySelector('[data-action=set-for-repository]')`), false);
  assert.deepEqual(page.errors, []);
  await page.close();
  // From the home page: no button.
  const home = await newPage(`${base}/`);
  await home.waitFor('!!document.querySelector("[data-activity=files], [data-activity=settings], [aria-label=Settings]")', 15000);
  await openSettings(home, 'latex');
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(await home.eval(`!!document.querySelector('[data-action=set-for-repository]')`), false);
  assert.deepEqual(home.errors, []);
  await home.close();
});

test('the server\'s language fixed to German: a browser in English shows German; Follow browser again: English (0.4.0 §2)', { skip }, async (t) => {
  const putGlobal = (body) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  t.after(() => putGlobal({ uiLanguage: 'browser' }));
  assert.ok((await putGlobal({ uiLanguage: 'de' })).ok);
  const page = await newPage(workbench(), { languages: ['en-US', 'en'] });
  await page.waitFor(`document.documentElement.lang === 'de'`, 10000);
  await openSettings(page, 'ui');
  await page.waitFor(`!!document.querySelector('[data-setting=uiLanguage]')`);
  assert.equal(await page.eval(`document.querySelector('[data-setting=uiLanguage]').value`), 'de');
  assert.match(await page.eval(`document.querySelector('[data-note=language-device]').textContent`), /English/, 'this device is using English');
  assert.equal(await page.eval(`!!document.querySelector('[data-language-select], .lang-switch')`), false, 'no device language selector');
  await page.eval(`(() => { const e = document.querySelector('[data-setting=uiLanguage]'); e.value = 'browser'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await page.waitFor(`document.documentElement.lang === 'en'`, 10000);
  assert.deepEqual(page.errors, []);
  await page.close();
});

// 0.4.0 §4: Discard review rounds asks first.
test('Discard review rounds…: a confirmation naming 1 pending change; Cancel keeps the round, Discard removes it (0.4.0 §4)', { skip: paperSkip }, async (t) => {
  const putRepo = (body) => fetch(`${base}/api/repo/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ repo, ...body }) });
  t.after(() => putRepo({ unset: ['reviewMode', 'autoBuild'] }));
  await putRepo({ set: { reviewMode: 'review', autoBuild: true } });
  await post('/api/paper/mode', { repo, root: 'notepaper/paper.tex', reviewMode: 'review', autoBuild: true }); // (a page of the test before may just have closed it)
  await post('/api/review/clear-cache', { repo });
  const summary = async () => (await (await fetch(`${base}/api/review/summary?repo=${encodeURIComponent(repo)}`)).json());
  t.after(() => restorePaper('notepaper/paper.tex', NOTE_PAPER));
  const page = await openNotePaper('normal');
  // An agent's edit of the paper: a round with one change to review.
  fs.writeFileSync(scripts, JSON.stringify([{ write: { 'notepaper/paper.tex': NOTE_PAPER.replace('Closing paragraph', 'Final paragraph') }, blocks: [{ type: 'text', text: 'Edited.' }] }]));
  await sendToClaude(page, 'Rename the closing paragraph.');
  await idle(page);
  const deadline = Date.now() + 60000;
  let s1 = await summary();
  while (!(s1.rounds > 0 && s1.pending === 1) && Date.now() < deadline) { await new Promise((r) => setTimeout(r, 300)); s1 = await summary(); }
  assert.ok(s1.rounds > 0 && s1.pending === 1, JSON.stringify(s1));
  const openDiscard = async () => {
    await pdfToolbar(page);
    await page.click('[data-pdf-toolbar] .menu-toggle');
    await page.waitFor(`!!document.querySelector('[data-action=discard-review-rounds]:not([disabled])')`, 10000);
    await page.click('[data-action=discard-review-rounds]');
    await page.waitFor(`!!document.querySelector('.modal [data-choice=ok]')`);
  };
  await openDiscard();
  const text = await page.eval(`document.querySelector('.modal').textContent`);
  assert.match(text, /Discard review rounds\?/);
  assert.match(text, /1 change not yet accepted or rejected/);
  assert.match(text, /cannot be undone/);
  assert.equal(await page.eval(`document.querySelector('.modal [data-choice=ok]').textContent.trim()`), 'Discard');
  assert.ok(await page.eval(`document.querySelector('.modal [data-choice=ok]').classList.contains('danger')`));
  await page.eval(`[...document.querySelectorAll('.modal button')].find((b) => b.textContent.trim() === 'Cancel').click()`);
  await page.waitFor(`!document.querySelector('.modal')`);
  assert.equal((await summary()).rounds, s1.rounds, 'Cancel keeps the round');
  await openDiscard();
  await page.click('.modal [data-choice=ok]');
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('Review rounds discarded'))`, 5000);
  assert.equal((await summary()).rounds, 0, 'Discard removes it');
  // No rounds: the item is disabled.
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('[data-action=discard-review-rounds][disabled]')`, 5000);
  await page.key('Escape', 'Escape', 27);
  assert.deepEqual(page.errors, []);
  await page.close();
});

// 0.4.0 §5: plain menu items start at the text edge, no empty check gap.
test('the ⋯ menu: "Outline and pages" lines up with the Zoom row on the left (within 2 px) (0.4.0 §5)', { skip }, async () => {
  const page = await openPdf('article.pdf');
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('[data-action=page-outline]')`);
  const x = await page.eval(`(() => {
    // Where a row's content starts: its first visible child (an icon, a label or text).
    const textLeft = (el) => { let best = null; for (const n of el.childNodes) { let r = null; if (n.nodeType === 1) r = n.getBoundingClientRect(); else if (n.nodeType === 3 && n.nodeValue.trim()) { const g = document.createRange(); g.selectNodeContents(n); r = g.getBoundingClientRect(); } if (r && r.width) best = best == null ? r.left : Math.min(best, r.left); } return best; };
    const outline = document.querySelector('[data-action=page-outline]');
    const zoom = [...document.querySelectorAll('.menu .menu-row')].find((e) => /Zoom/.test(e.textContent));
    return { outline: textLeft(outline), zoom: zoom && textLeft(zoom), check: !!outline.querySelector('.menu-check') };
  })()`);
  assert.equal(x.check, false, 'no empty check slot');
  assert.ok(x.zoom != null && Math.abs(x.outline - x.zoom) <= 2, JSON.stringify(x));
  await page.key('Escape', 'Escape', 27);
  assert.deepEqual(page.errors, []);
  await page.close();
});

// 0.4.0 §6: no Space paging in a PDF.
test('Space and Shift+Space leave a PDF where it is; holding Space and dragging still draws a rectangle (0.4.0 §6)', { skip }, async () => {
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
  const page = await openPdf('book.pdf');
  await scrollToPage(page, 2, 0);
  await new Promise((r) => setTimeout(r, 400));
  const top = () => page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
  const r = await pageRect(page, 2);
  await page.clickAt(r.left + 30, r.top + 200);
  const t0 = await top();
  await page.key(' ', 'Space', 32);
  await new Promise((x) => setTimeout(x, 400));
  assert.equal(await top(), t0, 'Space');
  await page.key(' ', 'Space', 32, 8);
  await new Promise((x) => setTimeout(x, 400));
  assert.equal(await top(), t0, 'Shift+Space');
  // Space held, a drag: a rectangle Note.
  await page.keyDown(' ', 'Space', 32, { text: ' ' });
  await page.drag(r.left + 60, r.top + 120, r.left + 220, r.top + 220, 8);
  await page.keyUp(' ', 'Space', 32);
  await page.waitFor(`!!document.querySelector('.note-popup')`, 10000);
  assert.equal(await top(), t0, 'still in place');
  await page.key('Escape', 'Escape', 27);
  assert.deepEqual(page.errors, []);
  await page.close();
  await post('/api/repo/workspace/patch', { repo, patch: { draftStore: null } });
});

// update21 §2: no switch; three Trim buttons, the one in use lit.
test('Trim: no Hide margins switch; three buttons with the one in use lit (top and bottom by default); No trim shows the whole page; a dragged edge lights none; the lit button again changes nothing', { skip }, async (t) => {
  await resetMargins('article.pdf');
  t.after(() => resetMargins('article.pdf'));
  const page = await openPdf('article.pdf');
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('.trim-row')`);
  // At fit width (an earlier test may have left this PDF zoomed past the pane, its edges off screen).
  await page.eval(`[...document.querySelectorAll('.menu button')].find((b) => b.textContent.trim() === 'Fit width').click()`);
  await new Promise((res) => setTimeout(res, 400));
  assert.equal(await page.eval(`!!document.querySelector('[data-action=trim-margins]') || /Hide margins/.test(document.querySelector('.menu').textContent)`), false, 'no switch');
  const row = () => page.eval(`(() => { const r = document.querySelector('.trim-row'); return { label: r.querySelector('span').textContent, buttons: [...r.querySelectorAll('button')].map((b) => [b.dataset.action, b.getAttribute('aria-label'), b.dataset.hint, !!b.querySelector('svg'), b.dataset.lit === 'true']) }; })()`);
  const lit = async () => (await row()).buttons.filter((b) => b[4]).map((b) => b[0]);
  assert.deepEqual(await row(), { label: 'Trim', buttons: [
    ['trim-top-bottom', 'Trim top and bottom', 'Trim top and bottom', true, true],
    ['trim-all-sides', 'Trim all sides', 'Trim all sides', true, false],
    ['trim-none', 'No trim', 'No trim', true, false]] });
  const border = (a) => page.eval(`getComputedStyle(document.querySelector('[data-action=${a}]')).borderTopColor`);
  assert.notEqual(await border('trim-top-bottom'), await border('trim-none'), 'the lit one has a blue border');
  const saved = async () => { await new Promise((r) => setTimeout(r, 400)); return savedMargins()['article.pdf'] || null; };
  // No trim: the whole page; lit; the menu stays open.
  await page.click('[data-action=trim-none]');
  await page.waitFor('!document.querySelector(".pdf-page.trimmed")');
  assert.deepEqual(await saved(), { sides: 'none', fixed: [] });
  assert.deepEqual(await lit(), ['trim-none']);
  // Trim top and bottom: only it.
  await page.click('[data-action=trim-top-bottom]');
  await page.waitFor('document.querySelectorAll(".pdf-page.trimmed").length > 2');
  assert.deepEqual(await lit(), ['trim-top-bottom']);
  assert.deepEqual(await saved(), { sides: 'whole', fixed: [] });
  // The lit button again: nothing changes.
  await page.click('[data-action=trim-top-bottom]');
  assert.deepEqual(await saved(), { sides: 'whole', fixed: [] });
  assert.deepEqual(await lit(), ['trim-top-bottom']);
  // An edge dragged by hand: none lit.
  await page.key('Escape', 'Escape', 27);
  await page.waitFor('!document.querySelector(".trim-row")');
  await scrollToPage(page, 2, 0.2);
  // The page's place once the layout has settled (the trim just changed; a loaded machine lays out late).
  let r = await pageRect(page, 2);
  for (let i = 0; i < 30; i++) {
    await new Promise((res) => setTimeout(res, 200));
    const r2 = await pageRect(page, 2);
    if (Math.abs(r2.right - r.right) < 0.5 && Math.abs(r2.top - r.top) < 0.5) break;
    r = r2;
  }
  // Hovered first: the edge shows its handle before the press (a loaded machine is slow to).
  await page.mouseMove(r.right - 2, r.top + r.height / 2, { buttons: 0 });
  await new Promise((res) => setTimeout(res, 400));
  await page.drag(r.right - 2, r.top + r.height / 2, r.right - 42, r.top + r.height / 2, 12);
  for (let i = 0; i < 100 && !((savedMargins()['article.pdf'] || {}).fixed || []).length; i++) await new Promise((res) => setTimeout(res, 100));
  assert.ok(savedMargins()['article.pdf'].fixed.length, 'an edge set by hand');
  await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('.trim-row')`);
  assert.deepEqual(await lit(), []);
  // Trim all sides: the edges set by hand go; lit.
  await page.click('[data-action=trim-all-sides]');
  assert.deepEqual(await saved(), { sides: 'auto', fixed: [] });
  await page.waitFor(`document.querySelector('[data-action=trim-all-sides]').dataset.lit === 'true'`);
  assert.deepEqual(page.errors, []);
});

// 0.4.0 §1: the default trim for new PDFs, only in Settings → Reader defaults, for every repository.
test('Default trim for new PDFs: not in the ⋯ menu; set to No trim in Settings → Reader defaults, a PDF with nothing saved opens whole with No trim lit; a PDF with margins saved keeps them', { skip }, async (t) => {
  const putSettings = (body) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  const start = (await (await fetch(`${base}/api/settings`)).json()).settings.trimDefault;
  await resetMargins('article.pdf', 'book.pdf');
  t.after(async () => { await putSettings({ trimDefault: start }); await resetMargins('article.pdf', 'book.pdf'); });
  await putMargins('book.pdf', { sides: 'auto', fixed: [] });
  // Settings → Reader defaults: the drop-down.
  const s = await newPage(workbench());
  await s.waitFor('!!document.querySelector("[data-activity=files]")');
  await s.eval(`(() => { const b = document.querySelector('[data-activity="settings"], [aria-label="Settings"]'); if (b) b.click(); })()`);
  await s.click('.settings-cat[data-page="ui"]');
  await s.waitFor(`!!document.querySelector('#reader-defaults [data-setting=trimDefault]')`, 15000);
  assert.deepEqual(await s.eval(`[...document.querySelector('#reader-defaults [data-setting=trimDefault]').options].map((o) => [o.value, o.textContent])`),
    [['whole', 'Trim top and bottom'], ['auto', 'Trim all sides'], ['none', 'No trim']]);
  await s.eval(`(() => { const e = document.querySelector('#reader-defaults [data-setting=trimDefault]'); e.value = 'none'; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await s.waitFor(`fetch('/api/settings').then((r) => r.json()).then((j) => j.settings.trimDefault === 'none')`);
  const lit = (page) => page.eval(`[...document.querySelectorAll('.trim-row button')].filter((b) => b.dataset.lit === 'true').map((b) => b.dataset.action)`);
  const openMenu = async (page) => { await pdfToolbar(page); await page.click('[data-pdf-toolbar] .menu-toggle'); await page.waitFor(`!!document.querySelector('.trim-row')`); };
  // Nothing saved: the whole page, No trim lit, nothing saved by opening it (not even the two-sided alignment).
  const art = await newPage(workbench('article.pdf'));
  await art.waitFor('document.querySelectorAll(".pdf-page").length > 2', 20000);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(await art.eval('document.querySelectorAll(".pdf-page.trimmed").length'), 0, 'the whole page');
  await openMenu(art);
  assert.deepEqual(await lit(art), ['trim-none']);
  assert.equal(await art.eval(`!!document.querySelector('[data-action=repo-trim-default]') || /Default trim/.test(document.querySelector('.menu').textContent)`), false, 'not in the menu');
  assert.equal(savedMargins()['article.pdf'], undefined, 'nothing saved');
  assert.deepEqual(art.errors, []);
  const book = await openPdf('book.pdf');
  await book.waitFor(`document.querySelector('.pdf-page[data-page="3"]').dataset.box.split(',')[0] > 20`);
  await openMenu(book);
  assert.deepEqual(await lit(book), ['trim-all-sides'], 'its own margins');
  assert.deepEqual(book.errors, []);
});

// update21 §5: the toolbar collapses Find, the selection tools, Zoom, Changes and the build status, then Undo/Redo and the pager.
test('a narrowing document toolbar puts Find, then the Note selection tools, Zoom, Changes, and last Undo/Redo and the pager into ⋯; widening brings them back in reverse order', { skip: paperSkip }, async () => {
  const page = await openNotePaper('normal');
  await pdfToolbar(page);
  const shown = () => page.eval(`(() => {
    const tb = document.querySelector('[data-pdf-toolbar]');
    const has = (sel) => [...tb.querySelectorAll(sel)].some((e) => !e.closest('.menu'));
    return { level: Number(tb.dataset.level), find: has('[data-action=find]'), tools: has('.tool-group[data-group]'), zoom: has('.zoom-group'), changes: has('.changes-btn'), undo: has('.undo-group'), pager: has('.pager') };
  })()`);
  const full = await shown();
  assert.deepEqual(full, { level: 0, find: true, tools: true, zoom: true, changes: true, undo: true, pager: true });
  const width0 = await page.eval(`document.querySelector('[data-pdf-toolbar]').getBoundingClientRect().width`);
  const groups = ['find', 'tools', 'zoom', 'changes', 'undo', 'pager'];
  const order = (seen, to) => { // the groups in the order they reached `to` (shown or not), those at one width joined
    const out = [];
    for (const s of seen) for (const g of groups) if (s[g] === to && !out.some((o) => o.includes(g))) {
      const same = out.find((o) => o.at === s.w);
      if (same) same.push(g); else out.push(Object.assign([g], { at: s.w }));
    }
    return out.map((o) => [...o].sort().join('+'));
  };
  // Narrower, 8 px at a time.
  const narrowing = [];
  for (let w = Math.floor(width0); w >= 120; w -= 8) {
    await page.eval(`document.querySelector('[data-pdf-toolbar]').style.width = '${w}px'`);
    await new Promise((r) => setTimeout(r, 60));
    narrowing.push({ w, ...(await shown()) });
  }
  const last = narrowing.at(-1);
  assert.equal(last.level, 6, JSON.stringify(last)); // (at the narrowest it takes two rows, update41)
  assert.deepEqual(order(narrowing, false), ['find', 'tools', 'zoom', 'changes', 'pager+undo']);
  // In ⋯ at level 5: Undo/Redo, the pager, the selection tools on one row, Find, Zoom.
  await page.click('[data-pdf-toolbar] .menu-toggle');
  await page.waitFor(`!!document.querySelector('.menu [data-action=undo-edit]')`);
  assert.deepEqual(await page.eval(`(() => { const m = document.querySelector('.menu'); return [!!m.querySelector('.pager-overflow .pager'), m.querySelectorAll('.tools-overflow .tool-group[data-group]').length >= 1, !!m.querySelector('[data-action=find]'), !!m.querySelector('.zoom-overflow .zoom-group'), !!m.querySelector('.zoom-overflow .changes-btn')]; })()`), [true, true, true, true, true]);
  await page.key('Escape', 'Escape', 27);
  // Wider again: the reverse order.
  const widening = [];
  for (let w = 120; w <= Math.ceil(width0); w += 8) {
    await page.eval(`document.querySelector('[data-pdf-toolbar]').style.width = '${w}px'`);
    await new Promise((r) => setTimeout(r, 60));
    widening.push({ w, ...(await shown()) });
  }
  assert.deepEqual(order(widening, true), ['pager+undo', 'changes', 'zoom', 'tools', 'find']);
  await page.eval(`document.querySelector('[data-pdf-toolbar]').style.width = ''`);
  assert.deepEqual(page.errors, []);
});

// update25: rectangle Notes on a Markdown preview have Code, Preview and Screenshot.
const BOX_MD = ['# Box notes', '', 'We need **immediate** action, see the [setup page](docs/setup.md) first.', '', 'A formula $x^2 + y$ and more words.', '', 'Last paragraph of the file.', ''].join('\n');
const BOX_SENT = 'We need **immediate** action, see the [setup page](docs/setup.md) first';
/** The Markdown tab's own toolbar, marked for the clicks below. */
const markMdToolbar = (page) => page.eval(`(() => { for (const x of document.querySelectorAll('[data-md-toolbar]')) x.removeAttribute('data-md-toolbar'); const tb = [...document.querySelectorAll('.md-tab .toolbar')].find((t) => t.querySelector('[data-tool=rect]')); tb.setAttribute('data-md-toolbar', ''); })()`);
/** Draw a box around the preview paragraph holding `text`; its popup opens with the three modes. */
async function mdBox(page, text) {
  await markMdToolbar(page);
  await page.click('[data-md-toolbar] [data-tool=rect]');
  const r = await page.eval(`(() => { const p = [...document.querySelectorAll('.md-tab .md-doc p')].find((x) => x.textContent.includes(${q(text)})); p.scrollIntoView({ block: 'center' }); const b = p.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; })()`);
  const before = (await savedNotes()).length;
  await page.drag(r.l - 6, r.t - 4, r.r + 6, r.b + 4, 10);
  await page.waitFor(`!!document.querySelector('.note-popup .quote-as [data-quote-as]')`, 10000);
  const deadline = Date.now() + 5000;
  while ((await savedNotes()).length <= before && Date.now() < deadline) await new Promise((res) => setTimeout(res, 150));
}
const modeState = (sel) => `(() => { const g = document.querySelector(${q(sel)}); if (!g) return null; const o = {}; for (const b of g.querySelectorAll('[data-quote-as]')) o[b.dataset.quoteAs] = (b.getAttribute('aria-checked') === 'true' ? 'on' : b.disabled ? 'off' : 'ok'); return o; })()`;
/** What the server sends for the active draft (the agent's message), once it satisfies `ok`. */
async function draftMessageNow(ok = () => true) {
  let m = null;
  for (let i = 0; i < 40; i++) {
    const ws = (await (await fetch(`${base}/api/repo/workspace?repo=${encodeURIComponent(repo)}`)).json()).workspace;
    const id = ws.draftStore && ws.draftStore.active;
    if (id) m = await (await fetch(`${base}/api/drafts/message?repo=${encodeURIComponent(repo)}&draftId=${id}`)).json();
    if (m && ok(m)) return m;
    await new Promise((res) => setTimeout(res, 250));
  }
  return m;
}

test('a Markdown box has Code, Preview and Screenshot, one choice in popup and card, the question kept; each sends what it shows (update25)', { skip }, async () => {
  fs.writeFileSync(path.join(repo, 'box.md'), BOX_MD);
  const page = await openPage(['box.md']);
  await page.waitFor(`!!document.querySelector('.md-tab .md-doc .katex')`, 10000);
  await mdBox(page, 'immediate');
  // Code by default: the Markdown source, emphasis and link markup included.
  assert.deepEqual(await page.eval(modeState('.note-popup .quote-as')), { code: 'on', pdf: 'ok', screenshot: 'ok' });
  assert.equal(await sentPart(page), BOX_SENT);
  assert.equal(await popupLoc(page), '• Line 3');
  await page.click('.note-popup .note-input');
  await page.type('Why this?');
  let m = await draftMessageNow((x) => /Why this\?/.test(x.text || ''));
  assert.equal(m.text, `[box.md:3](<box.md:3>)\n> ${BOX_SENT}\n\nWhy this?`);
  // The card shows the same choice.
  if (!(await page.eval('!!document.querySelector(".agent-panel")'))) await page.click('[data-activity=claude]');
  await page.waitFor(`!!document.querySelector('.agent-panel .note-card.card .card-quote-as')`, 5000);
  assert.deepEqual(await page.eval(modeState('.agent-panel .note-card.card .card-quote-as')), { code: 'on', pdf: 'ok', screenshot: 'ok' });
  assert.equal(await page.eval(`document.querySelector('.agent-panel .note-card.card .note-preview-text').textContent`), BOX_SENT);

  // Preview: the visible text; a word rendered from **immediate** copies as "immediate"; one-click copy.
  await page.click('.note-popup [data-quote-as=pdf]');
  await page.waitFor(`(document.querySelector('.note-popup [data-quote-as=pdf]') || {}).ariaChecked === 'true'`);
  assert.equal(await page.eval(`document.querySelector('.note-popup .note-quote').textContent`), '“We need immediate action, see the setup page first.”');
  assert.equal(await page.eval(`document.querySelector('.note-popup .note-input').value`), 'Why this?', 'the question is kept');
  await page.waitFor(`(document.querySelector('.agent-panel .note-card.card [data-quote-as=pdf]') || {}).ariaChecked === 'true'`, 3000);
  assert.equal(await page.eval(`(() => { const w = [...document.querySelectorAll('.note-popup .quote-word')].find((e) => e.textContent === 'immediate'); const r = document.createRange(); r.selectNodeContents(w); getSelection().removeAllRanges(); getSelection().addRange(r); const s = getSelection().toString(); getSelection().removeAllRanges(); return s; })()`), 'immediate');
  await page.eval(`window.__copied = null; navigator.clipboard.writeText = (x) => { window.__copied = x; return Promise.resolve(); }`);
  await page.click('.note-popup [data-action=copy-preview-text]');
  await page.waitFor('window.__copied !== null', 3000);
  assert.equal(await page.eval('window.__copied'), 'We need immediate action, see the setup page first.');
  m = await draftMessageNow((x) => !/\*\*/.test(x.text || ''));
  assert.equal(m.text, '[box.md:3](<box.md:3>)\n> We need immediate action, see the setup page first.\n\nWhy this?');

  // Screenshot: the rendered box, at twice its size on screen.
  await page.click('.note-popup [data-quote-as=screenshot]');
  await page.waitFor(`(() => { const i = document.querySelector('.note-popup .note-shot'); return !!i && i.complete && i.naturalWidth > 0; })()`, 15000);
  const note = await savedNote((n) => n.quoteAs === 'screenshot' && n.capture && n.capture.uuid);
  assert.ok(note, 'the capture is saved with the Note');
  const shot = await page.eval(`(() => { const i = document.querySelector('.note-popup .note-shot'); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const x = c.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, c.width, c.height).data; let dark = 0; let light = 0; for (let k = 0; k < d.length; k += 4) { const v = (d[k] + d[k + 1] + d[k + 2]) / 3; if (v < 110) dark++; else if (v > 200) light++; } return { w: i.naturalWidth, h: i.naturalHeight, dark, light, px: c.width * c.height }; })()`);
  const rect = note.preview.rect;
  assert.ok(Math.abs(shot.w - Math.ceil(rect.w) * 2) <= 2 && Math.abs(shot.h - Math.ceil(rect.h) * 2) <= 2, `the box's size × 2: ${JSON.stringify({ shot, rect })}`);
  assert.ok(shot.dark > 200 && shot.light > shot.px / 2, `the text is drawn on the page's background: ${JSON.stringify(shot)}`);
  await page.waitFor(`!!document.querySelector('.agent-panel .note-card.card .note-shot')`, 5000);
  m = await draftMessageNow((x) => x.imageCount === 1);
  assert.deepEqual([m.text, m.imageCount], ['[box.md:3](<box.md:3>)\n\nWhy this?', 1]);
  assert.equal(await page.eval(`document.querySelector('.note-popup .note-input').value`), 'Why this?');

  // Back to Code: the same Note, the same question.
  await page.click('.note-popup [data-quote-as=code]');
  m = await draftMessageNow((x) => x.imageCount === 0);
  assert.equal(m.text, `[box.md:3](<box.md:3>)\n> ${BOX_SENT}\n\nWhy this?`);
  assert.equal((await savedNotes()).length, 1);

  // A box with a formula: the source with the formula; the screenshot shows it typeset.
  await page.key('Escape', 'Escape', 27);
  await mdBox(page, 'A formula');
  assert.equal(await sentPart(page), 'A formula $x^2 + y$ and more words');
  await page.click('.note-popup [data-quote-as=screenshot]');
  await page.waitFor(`(() => { const i = document.querySelector('.note-popup .note-shot'); return !!i && i.complete && i.naturalWidth > 0; })()`, 15000);
  // Its bounds: the text sits where it sits on screen inside the box (the page's own screenshot).
  const capUrl = await page.eval(`(() => { const i = document.querySelector('.note-popup .note-shot'); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; c.getContext('2d').drawImage(i, 0, 0); return c.toDataURL(); })()`);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup')`, 3000);
  const box = await rectOf(page, '.md-note-rect');
  const screen = PNG.sync.read(await page.screenshot());
  const cap = PNG.sync.read(Buffer.from(capUrl.split(',')[1], 'base64'));
  /** The extent of dark (text) pixels in `png` within [x0, x1) × [y0, y1), divided by `k`. */
  const ink = (png, x0, y0, x1, y1, k) => {
    const e = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
    for (let y = Math.round(y0); y < Math.round(y1); y++) for (let x = Math.round(x0); x < Math.round(x1); x++) {
      const i = (y * png.width + x) * 4;
      if ((png.data[i] + png.data[i + 1] + png.data[i + 2]) / 3 < 90) { e.left = Math.min(e.left, x / k); e.top = Math.min(e.top, y / k); e.right = Math.max(e.right, x / k); e.bottom = Math.max(e.bottom, y / k); }
    }
    return e;
  };
  const inset = 4;
  const onScreen = ink(screen, box.left + inset, box.top + inset, box.right - inset, box.bottom - inset, 1);
  const inShot = ink(cap, inset * 2, inset * 2, cap.width - inset * 2, cap.height - inset * 2, 2);
  // The near edges to 2 px; the far ones also allow 3 % of the text's extent (glyph advances round to whole pixels on a 1× screen, not at 2×).
  const slack = { left: 2, top: 2, right: 2 + 0.03 * (onScreen.right - onScreen.left), bottom: 2 + 0.03 * (onScreen.bottom - onScreen.top) };
  for (const k of ['left', 'top', 'right', 'bottom']) assert.ok(Math.abs((onScreen[k] - (k === 'left' || k === 'right' ? box.left : box.top)) - inShot[k]) <= slack[k], `the screenshot matches the screen (${k}): ${JSON.stringify({ onScreen, inShot, box })}`);
  assert.deepEqual(page.errors, []);
  fs.rmSync(path.join(repo, 'box.md'), { force: true });
});

test('a Markdown box\'s Code: edited in place and undone in the source tab; both handles, struck-through parts, Reset on another Note; saved boxes reopen with their modes; sent (update25)', { skip }, async () => {
  fs.writeFileSync(path.join(repo, 'box.md'), BOX_MD);
  fs.writeFileSync(scripts, JSON.stringify([{ blocks: [{ type: 'text', text: 'Answered.' }] }]));
  const page = await openPage(['box.md']);
  await page.waitFor(`!!document.querySelector('.md-tab .md-doc p')`, 10000);
  // Source and preview side by side.
  await page.eval(`[...document.querySelectorAll('.md-tab button')].find((b) => b.textContent.trim() === 'Split').click()`);
  await page.waitFor(`!!document.querySelector('.md-tab .md-source .cm-content') && !!document.querySelector('.md-tab .md-doc p')`, 10000);
  await mdBox(page, 'immediate');
  assert.equal(await sentPart(page), BOX_SENT);
  const preview = `document.querySelector('.md-tab .md-doc').textContent`;
  const source = `document.querySelector('.md-tab .md-source .cm-content').textContent`;

  // A right-click on a word: editing there; the preview and the source tab change at once.
  const w = await quoteCharPoint(page, 'action');
  await page.clickAt(w.x, w.y, { button: 'right' });
  await page.waitFor(`document.activeElement === document.querySelector('.note-popup .quote-editor .cm-content')`, 5000);
  await page.type('urgent ');
  await page.waitFor(`${preview}.includes('immediate urgent action') && ${source}.includes('**immediate** urgent action')`, 5000);
  // Esc: read-only, sending the edited source.
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.note-popup .quote-editor') && !!document.querySelector('.note-popup .source-quote')`, 5000);
  assert.equal(await sentPart(page), BOX_SENT.replace('action', 'urgent action'));
  // The pencil turns editing on and off.
  await page.click('.note-popup [data-action=edit-code]');
  await page.waitFor(`!!document.querySelector('.note-popup .quote-editor')`, 5000);
  await page.click('.note-popup [data-action=edit-code]');
  await page.waitFor(`!document.querySelector('.note-popup .quote-editor')`, 5000);
  // Undo in the source tab: the source, the preview and the quote all go back.
  await page.click('.md-tab .md-source .cm-content');
  await page.key('z', 'KeyZ', 90, MOD);
  await page.waitFor(`!${preview}.includes('urgent') && !${source}.includes('urgent')`, 5000);
  if (!(await page.eval(`!!document.querySelector('.note-popup')`))) await page.eval(`document.querySelector('.md-tab .md-marker').click()`);
  await page.waitFor(`!!document.querySelector('.note-popup .source-quote')`, 5000);
  assert.equal(await sentPart(page), BOX_SENT);

  // The handles: both outward (into the context), then the start inward; the rest struck through in grey.
  await page.eval(`document.querySelector('.note-popup .quote-handle.end').focus()`);
  await page.key('ArrowRight', 'ArrowRight', 39, WORD_KEY);
  await page.key('ArrowRight', 'ArrowRight', 39, WORD_KEY);
  await page.eval(`document.querySelector('.note-popup .quote-handle.start').focus()`);
  await page.key('ArrowLeft', 'ArrowLeft', 37, WORD_KEY);
  assert.equal(await sentPart(page), `notes\n\n${BOX_SENT}.\n\nA`);
  await page.key('ArrowRight', 'ArrowRight', 39, WORD_KEY);
  await page.key('ArrowRight', 'ArrowRight', 39, WORD_KEY);
  const adjusted = `${BOX_SENT.replace('We ', '')}.\n\nA`;
  assert.equal(await sentPart(page), adjusted);
  await page.eval(`document.activeElement.blur()`);
  await page.waitFor(`!document.querySelector('.note-popup .source-quote.pressed')`);
  const struck = await page.eval(`(() => { const e = [...document.querySelectorAll('.note-popup .quote-part.excluded')]; return { text: e.map((x) => x.textContent).join('|'), line: e.every((x) => getComputedStyle(x).textDecorationLine.includes('line-through')), grey: e.every((x) => getComputedStyle(x).color !== getComputedStyle(document.querySelector('.note-popup .quote-part.sent')).color) }; })()`);
  assert.ok(struck.text.includes('We ') && struck.line && struck.grey, JSON.stringify(struck));
  assert.ok(await page.eval(`!!document.querySelector('.note-popup .reset-range')`), '⟲ Reset shows');
  assert.equal(await popupLoc(page), '• Lines 3–5');
  // The start of what is sent is in sight.
  assert.ok(await page.eval(`(() => { const b = document.querySelector('.note-popup .source-quote').getBoundingClientRect(); const s = document.querySelector('.note-popup .quote-part.sent').getBoundingClientRect(); return s.top >= b.top - 1 && s.top < b.bottom; })()`));
  await savedNote((n) => Array.isArray(n.texRange));

  // Reset on another Note: only that one goes back.
  await page.key('Escape', 'Escape', 27);
  await mdBox(page, 'Last paragraph');
  assert.equal(await sentPart(page), 'Last paragraph of the file');
  await page.eval(`document.querySelector('.note-popup .quote-handle.start').focus()`);
  await page.key('ArrowLeft', 'ArrowLeft', 37, WORD_KEY);
  await page.eval(`document.activeElement.blur()`);
  await page.waitFor(`!document.querySelector('.note-popup .source-quote.pressed')`);
  assert.equal(await sentPart(page), '.\n\nLast paragraph of the file');
  await page.click('.note-popup .reset-range');
  await page.waitFor(`!document.querySelector('.note-popup .reset-range')`);
  assert.equal(await sentPart(page), 'Last paragraph of the file');
  await new Promise((r) => setTimeout(r, 800));
  assert.equal((await savedNotes()).filter((n) => Array.isArray(n.texRange)).length, 1, 'the first Note keeps its range');

  // A box with no text: Screenshot only.
  await page.key('Escape', 'Escape', 27);
  await markMdToolbar(page);
  await page.click('[data-md-toolbar] [data-tool=rect]');
  // Beside the heading's text (clear of the other boxes).
  const last = await page.eval(`(() => { const p = document.querySelector('.md-tab .md-doc h1'); p.scrollIntoView({ block: 'center' }); const r = document.createRange(); r.selectNodeContents(p); const t = r.getBoundingClientRect(); const b = p.getBoundingClientRect(); return { x: t.right + 30, y: b.top + 2, r: b.right - 4, b: b.bottom - 2 }; })()`);
  await page.drag(last.x, last.y, last.r, last.b, 8);
  await page.waitFor(`!!document.querySelector('.note-popup .quote-as [data-quote-as]')`, 10000);
  assert.deepEqual(await page.eval(modeState('.note-popup .quote-as')), { code: 'off', pdf: 'off', screenshot: 'on' });
  await page.waitFor(`(() => { const i = document.querySelector('.note-popup .note-shot'); return !!i && i.complete && i.naturalWidth > 0; })()`, 15000);
  await savedNote((n) => !n.quote && n.capture && n.capture.uuid);

  // Saved: after a reload each box opens with the modes that apply, and the same choice and range.
  await page.goto(workbench());
  await page.waitFor(`!!document.querySelector('.md-tab .md-doc p')`, 15000);
  if (!(await page.eval('!!document.querySelector(".agent-panel")'))) await page.click('[data-activity=claude]');
  await page.waitFor(`document.querySelectorAll('.agent-panel .note-card').length === 3`, 10000);
  const open = async (i) => {
    await page.eval(`document.querySelectorAll('.agent-panel .note-card .note-num')[${i}].click()`);
    await page.waitFor(`(document.querySelector('.note-popup .note-num') || {}).textContent === '${i + 1}'`, 10000);
  };
  await open(0);
  await page.waitFor(`!!document.querySelector('.note-popup .source-quote')`, 5000);
  assert.deepEqual(await page.eval(modeState('.note-popup .quote-as')), { code: 'on', pdf: 'ok', screenshot: 'ok' });
  assert.equal(await sentPart(page), adjusted);
  await open(2);
  assert.deepEqual(await page.eval(modeState('.note-popup .quote-as')), { code: 'off', pdf: 'off', screenshot: 'on' });
  await page.waitFor(`(() => { const i = document.querySelector('.note-popup .note-shot'); return !!i && i.complete && i.naturalWidth > 0; })()`, 15000);

  // Sent: what is between the handles.
  const m = await draftMessageNow();
  assert.equal(m.text, `[box.md:3-5](<box.md:3-5>)\n> ${adjusted.replace(/\n\n/g, '\n>\n> ')}\n\n---\n\n[box.md:7](<box.md:7>)\n> Last paragraph of the file\n\n---\n\n[box.md:1](<box.md:1>)\n\nSee the image.`);
  assert.equal(m.imageCount, 1);
  await page.click('.note-popup .note-input');
  await page.keyDown('Enter', 'Enter', 13, { text: '\r' });
  await page.keyUp('Enter', 'Enter', 13);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel .msg.user')].some((x) => x.textContent.includes('urgent') === false && x.textContent.includes('setup page') && x.textContent.includes('Last paragraph'))`, 15000);
  await idle(page);
  assert.deepEqual(page.errors, []);
  fs.rmSync(path.join(repo, 'box.md'), { force: true });
});

// update25: a document Note's send icon.
const AGENT_LAYOUT = ['files', 'search', 'codex', 'claude', 'antigravity', 'terminal', 'git'];
const putJson = (url, body) => fetch(`${base}${url}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) }).then(async (r) => { const text = await r.text(); assert.ok(r.ok, `${url}: ${r.status} ${text}`); return JSON.parse(text); });
const sendIcon = (page) => page.eval(`(() => { const b = document.querySelector('.note-popup [data-action=note-send]'); if (!b) return null; return { agent: b.dataset.agent || null, state: b.dataset.sendState || null, title: b.title, label: b.getAttribute('aria-label'), disabled: b.disabled, bg: getComputedStyle(b).backgroundColor }; })()`);
/** The colour a CSS variable gives as a background. */
const cssColor = (page, v) => page.eval(`(() => { const d = document.createElement('div'); d.style.background = 'var(${v})'; document.body.appendChild(d); const c = getComputedStyle(d).backgroundColor; d.remove(); return c; })()`);
/** Paste a small PNG into the prompt box's general input (a standalone attachment). */
const pasteImage = (page) => page.eval(`(async () => {
  const c = document.createElement('canvas'); c.width = 8; c.height = 8; c.getContext('2d').fillRect(0, 0, 8, 8);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'dot.png', { type: 'image/png' }));
  const ta = document.querySelector('.agent-panel textarea.general-input');
  ta.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
})()`);

test('a document Note\'s send icon: the recipient\'s colour, name and state at once; the focused agent, else the leftmost shown; like Enter, the whole draft once; one queue entry while busy; usable in a narrow popup (update25)', { skip }, async () => {
  await putJson('/api/settings', { activityIcons: AGENT_LAYOUT, agentAppearance: { claude: { enabled: false }, codex: { enabled: false } } });
  const page = await openPage(['notes.md']);
  await putJson('/api/repo/settings', { repo, unset: ['activityIcons'] });
  const codexFill = await cssColor(page, '--codex-fill');
  const claudeFill = await cssColor(page, '--claude-fill');
  assert.notEqual(codexFill, claudeFill);
  await writeNote(page, 'Second paragraph');
  // A Note started with no agent focused shows the leftmost one: Codex (GPT).
  let icon = await sendIcon(page);
  assert.deepEqual([icon.agent, icon.title, icon.label, icon.bg, icon.disabled], ['codex', 'Send to GPT', 'Send to GPT', codexFill, false]);
  // The focused agent is the recipient, at once; typing in the Note keeps it focused.
  await page.click('[data-activity=claude]');
  await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).dataset?.agent === 'claude'`, 3000);
  icon = await sendIcon(page);
  assert.deepEqual([icon.title, icon.bg], ['Send to Claude', claudeFill]);
  await page.click('.note-popup .note-input');
  await page.type('Note one.');
  assert.ok(await page.eval(`!!document.querySelector('.agent-panel[data-agent=claude]')`), 'Claude stays selected');
  await page.click('[data-activity=codex]');
  await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).dataset?.agent === 'codex'`, 3000);
  await page.click('.note-popup .note-input');
  await page.type(' ');
  assert.ok(await page.eval(`!!document.querySelector('.agent-panel[data-agent=codex]')`), 'Codex stays selected');
  // No agent focused: the leftmost shown in the toolbar, following its order at once; a custom display name.
  await page.click('[data-activity=files]');
  await page.waitFor('!!document.querySelector(".panel-body.tree")');
  assert.equal((await sendIcon(page)).agent, 'codex');
  await putJson('/api/settings', { activityIcons: ['files', 'search', 'claude', 'codex', 'terminal', 'git'] });
  await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).dataset?.agent === 'claude'`, 5000);
  await putJson('/api/settings', { agentAppearance: { claude: { enabled: true, name: 'Helper Bot' } } });
  await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).title === 'Send to Helper Bot'`, 5000);
  assert.equal((await sendIcon(page)).label, 'Send to Helper Bot');
  await putJson('/api/settings', { agentAppearance: { claude: { enabled: false } } });
  // Every agent hidden: off.
  await putJson('/api/settings', { activityIcons: ['files', 'search', 'terminal', 'git'] });
  await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).disabled === true`, 5000);
  await putJson('/api/settings', { activityIcons: ['files', 'search', 'claude', 'codex', 'terminal', 'git'] });
  await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).dataset?.agent === 'claude'`, 5000);

  /** A draft of two Notes, a general prompt and an attachment; the Files panel shown at the end. */
  const compose = async (first) => {
    if (!first) {
      await writeNote(page, 'Second paragraph');
      await page.click('.note-popup .note-input');
      await page.type('Note one.');
    }
    await page.key('Escape', 'Escape', 27);
    await writeNote(page, 'Fourth paragraph');
    await page.click('.note-popup .note-input');
    await page.type('Note two.');
    await page.click('[data-activity=claude]');
    await page.waitFor('!!document.querySelector(".agent-panel[data-agent=claude] textarea.general-input")');
    await page.eval('document.querySelector(".agent-panel[data-agent=claude] textarea.general-input").focus()');
    await page.type('General words.');
    await pasteImage(page);
    const m = await draftMessageNow((x) => x.imageCount === 1 && /General words\./.test(x.text || '') && /Note two\./.test(x.text || ''));
    await page.click('[data-activity=files]');
    await page.waitFor('!!document.querySelector(".panel-body.tree")');
    if (!(await page.eval(`!!document.querySelector('.note-popup')`))) await page.eval(`document.querySelector('.md-tab .md-marker').click()`);
    await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).dataset?.agent === 'claude'`, 5000);
    return m;
  };
  const sentCount = () => page.eval(`[...document.querySelectorAll('.agent-panel[data-agent=claude] .msg.user')].filter((m) => m.textContent.includes('General words.')).length`);
  fs.writeFileSync(scripts, JSON.stringify([{ blocks: [{ type: 'text', text: 'One.' }] }, { blocks: [{ type: 'text', text: 'Two.' }] }]));
  // The icon, with Files shown: the draft goes to Claude (leftmost), whose panel opens.
  const viaIcon = await compose(true);
  assert.match(viaIcon.text, /Second paragraph[\s\S]*Note one\.[\s\S]*Fourth paragraph[\s\S]*Note two\.[\s\S]*General words\./);
  await page.click('.note-popup [data-action=note-send]');
  await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude]')`, 5000);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel .msg.user')].some((m) => m.textContent.includes('General words.') && m.querySelector('img'))`, 15000);
  await idle(page);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel[data-agent=claude] .msg.user')].filter((m) => m.textContent.includes('General words.')).length === 1`, 10000);
  await new Promise((r) => setTimeout(r, 1000));
  assert.equal(await sentCount(), 1, 'submitted once');
  // Enter: the same draft, the same message, once.
  const viaEnter = await compose(false);
  assert.deepEqual([viaEnter.text, viaEnter.imageCount], [viaIcon.text, viaIcon.imageCount]);
  await page.click('.note-popup .note-input');
  await page.keyDown('Enter', 'Enter', 13, { text: '\r' });
  await page.keyUp('Enter', 'Enter', 13);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel[data-agent=claude] .msg.user')].filter((m) => m.textContent.includes('General words.')).length === 2`, 15000);
  await idle(page);
  await new Promise((r) => setTimeout(r, 1000));
  await page.waitFor(`[...document.querySelectorAll('.agent-panel[data-agent=claude] .msg.user')].filter((m) => m.textContent.includes('General words.')).length === 2`, 10000);
  assert.equal(await sentCount(), 2, 'submitted once');

  // A busy recipient: the icon says Queue; a click queues the draft once.
  fs.writeFileSync(scripts, JSON.stringify([{ pause: 20000, blocks: [{ type: 'text', text: 'Still working.' }] }, { blocks: [{ type: 'text', text: 'Done.' }] }]));
  await sendToClaude(page, 'Busy one.');
  await page.waitFor(`!!document.querySelector('.agent-panel .running-line')`, 10000);
  await writeNote(page, 'Third paragraph');
  await page.click('.note-popup .note-input');
  await page.type('Queued note.');
  await page.waitFor(`(document.querySelector('.note-popup [data-action=note-send]') || {}).dataset?.sendState === 'queue'`, 5000);
  icon = await sendIcon(page);
  assert.deepEqual([icon.agent, icon.title], ['claude', 'Queue for Claude']);
  assert.ok(await page.eval(`!!document.querySelector('.agent-panel .running-line')`), 'still working');
  await page.click('.note-popup [data-action=note-send]');
  await page.click('.note-popup [data-action=note-send]').catch(() => {}); // a second click: nothing more to send
  await page.waitFor(`document.querySelectorAll('.agent-panel[data-agent=claude] [data-queue-id]').length === 1`, 5000);
  const queues = (await (await fetch(`${base}/api/agents/queues?repo=${encodeURIComponent(repo)}`)).json()).queues;
  // One queued entry (the queues of other conversations may be there, empty).
  assert.equal(Object.values(queues).flat().flatMap((x) => x.items || []).length, 1, JSON.stringify(queues));
  await page.waitFor('!document.querySelector(".agent-panel .running-line")', 30000);
  await page.waitFor(`[...document.querySelectorAll('.agent-panel .msg.user')].filter((m) => m.textContent.includes('Queued note.')).length === 1`, 20000);
  await idle(page);
  assert.equal(await page.eval(`[...document.querySelectorAll('.agent-panel .msg.user')].filter((m) => m.textContent.includes('Queued note.')).length`), 1);
  assert.deepEqual(page.errors, []);

  // A narrow popup: the icon, the text's last line and the resize grip stay clear of each other and usable.
  const narrow = page;
  await writeNote(narrow, 'Fourth paragraph');
  const grip0 = await rectOf(narrow, '.note-popup .np-grip');
  const p0 = await rectOf(narrow, '.note-popup');
  await narrow.drag((grip0.left + grip0.right) / 2, (grip0.top + grip0.bottom) / 2, (grip0.left + grip0.right) / 2 - (p0.right - p0.left - 300), (grip0.top + grip0.bottom) / 2, 10);
  await narrow.click('.note-popup .note-input');
  for (let i = 1; i <= 12; i++) {
    await narrow.type(`Line ${i} of a long question that wraps in a narrow popup`);
    if (i < 12) { await narrow.keyDown('Enter', 'Enter', 13, { text: '\r', modifiers: 8 }); await narrow.keyUp('Enter', 'Enter', 13, { modifiers: 8 }); }
  }
  const g = await narrow.eval(`(() => {
    const r = (s) => { const e = document.querySelector(s); const b = e.getBoundingClientRect(); return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }; };
    const ta = document.querySelector('.note-popup .note-input');
    const icon = r('.note-popup [data-action=note-send]'); const grip = document.querySelector('.note-popup .np-grip');
    const hit = (b, s) => { const e = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2); return !!e && !!e.closest(s); };
    return { popup: r('.note-popup'), box: r('.note-popup .note-input-box'), input: r('.note-popup .note-input'), icon, grip: grip ? r('.note-popup .np-grip') : null,
      iconHit: hit(icon, '[data-action=note-send]'), gripHit: grip ? hit(r('.note-popup .np-grip'), '.np-grip') : null,
      scrolls: ta.scrollHeight > ta.clientHeight, atEnd: ta.scrollTop + ta.clientHeight >= ta.scrollHeight - 2, caretEnd: ta.selectionStart === ta.value.length };
  })()`);
  const apart = (p, q) => p.right <= q.left || q.right <= p.left || p.bottom <= q.top || q.bottom <= p.top;
  assert.ok(g.popup.right - g.popup.left < 420, `a narrow popup: ${JSON.stringify(g.popup)}`);
  assert.ok(g.icon.left >= g.box.left && g.icon.right <= g.box.right && g.icon.bottom <= g.box.bottom && g.icon.top >= g.box.top, `inside the field: ${JSON.stringify(g)}`);
  assert.ok(g.icon.right > g.box.right - 12 && g.icon.bottom > g.box.bottom - 12, 'in its lower-right corner');
  assert.ok(g.input.right <= g.icon.left + 0.5, 'the text and its scroll bar end left of the icon');
  assert.ok(g.scrolls && g.atEnd && g.caretEnd, `the last line is in view: ${JSON.stringify(g)}`);
  assert.ok(g.iconHit, 'the icon takes clicks');
  if (g.grip) assert.ok(apart(g.icon, g.grip) && g.gripHit, `the grip stays clear: ${JSON.stringify(g)}`);
  assert.deepEqual(narrow.errors, []);
  await putJson('/api/settings', { activityIcons: AGENT_LAYOUT });
});


// ---------------------------------------------------------------------------
// update28

/** The saved Notes, once there are at least n (the workspace saves shortly after a change). */
async function savedNotesSoon(n) {
  const deadline = Date.now() + 8000;
  for (;;) {
    const notes = await savedNotes();
    if (notes.length >= n || Date.now() > deadline) return notes;
    await new Promise((r) => setTimeout(r, 200));
  }
}

test('a long conversation opens at its latest batch; scrolling up loads the earlier one in place; find searches all of it and jumps to a match; Jump to the latest message goes straight back (update28)', { skip }, async () => {
  const id = `long-${Date.now().toString(36)}`;
  const dir = path.join(tmp, 'claude', 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  let parent = null;
  for (let i = 0; i < 150; i++) {
    const uuid = `${id}-u${i}`;
    const timestamp = new Date(Date.now() - (150 - i) * 1000).toISOString();
    const message = i % 2 === 0
      ? { role: 'user', content: `Question ${i} about the topic.` }
      : { id: `msg_${id}_${i}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text: i === 11 ? 'Answer 11 mentions zanzibarite once.' : `Answer ${i} to that.` }] };
    lines.push(JSON.stringify({ type: message.role, message, uuid, parentUuid: parent, sessionId: id, cwd: repo, timestamp }));
    parent = uuid;
  }
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
  // The server: the latest batch with its place in the whole, and search over all of it.
  const latest = await (await fetch(`${base}/api/agents/session?agent=claude&id=${id}&page=latest&limit=40`)).json();
  assert.deepEqual([latest.total, latest.start, latest.end, latest.messages.length, latest.messages[0].seq], [150, 110, 150, 40, 110]);
  const found = await (await fetch(`${base}/api/agents/session/search?agent=claude&id=${id}&q=zanzibarite`)).json();
  assert.deepEqual([found.total, found.matches[0].seq], [1, 11]);

  const page = await openPage([]);
  await showClaudePanel(page);
  // The new conversation's page lists the history (update29).
  await page.click('.agent-panel[data-agent=claude] button[aria-label="Start a new conversation"]');
  await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude] .sessions-list [data-session=${q(id)}]')`);
  await page.click(`.agent-panel[data-agent=claude] .sessions-list [data-session=${q(id)}]`);
  const list = '.agent-panel[data-agent=claude] .messages';
  await page.waitFor(`!!document.querySelector('${list} .msg[data-seq="149"]')`);
  assert.equal(await page.eval(`document.querySelectorAll('${list} .msg[data-seq]').length`), 40, 'only the latest batch is loaded');
  assert.ok(await page.eval(`!!document.querySelector('${list} [data-history-edge=top]')`));
  await page.waitFor(`(() => { const l = document.querySelector('${list}'); return l.scrollHeight - l.scrollTop - l.clientHeight < 40; })()`);
  // Find: a match far above the loaded window; the server searches all of it.
  const box = await page.eval(`(() => { const l = document.querySelector('${list}').getBoundingClientRect(); const m = [...document.querySelectorAll('${list} .msg[data-seq]')].reverse().find((x) => { const r = x.getBoundingClientRect(); return r.top > l.top && r.bottom < l.bottom; }); const r = m.getBoundingClientRect(); return { x: r.left + 5, y: r.bottom - 5 }; })()`);
  await page.clickAt(box.x, box.y);
  await page.key('f', 'KeyF', 70, process.platform === 'darwin' ? 4 : 2);
  await page.waitFor(`document.activeElement === document.querySelector('.chat-find input')`);
  await page.type('zanzibarite');
  const count = await page.waitFor(`(() => { const c = document.querySelector('[data-find-count]').textContent; return c === '1 / 1' ? c : null; })()`).catch(async () => page.eval(`document.querySelector('[data-find-count]').textContent + ' | ' + document.querySelector('.chat-find input').value`));
  assert.equal(count, '1 / 1');
  await page.waitFor(`!!document.querySelector('${list} .msg[data-seq="11"]')`);
  assert.ok(await page.eval(`!document.querySelector('${list} .msg[data-seq="149"]') && !!document.querySelector('${list} [data-history-edge=bottom]')`), 'the newer messages are left unloaded after the jump');
  assert.ok(await page.eval(`document.querySelectorAll('${list} .msg[data-seq]').length < 20`), 'only a few messages around the match');
  // Jump to the latest message: the latest batch at once, the pages between skipped. Neither Find nor scrolling opens the navigation rail (update44).
  await page.key('Escape', 'Escape', 27);
  await page.click('.agent-panel[data-agent=claude] [data-chat-arrow=down]');
  await page.waitFor(`!!document.querySelector('${list} .msg[data-seq="149"]') && !document.querySelector('${list} [data-history-edge=bottom]')`);
  assert.equal(await page.eval(`document.querySelector('[data-action=chat-rail-toggle]').getAttribute('aria-expanded')`), 'false');
  assert.ok(!(await page.eval(`!!document.querySelector('${list} .msg[data-seq="11"]')`)), 'the pages between are skipped');
  assert.equal(await page.eval(`document.querySelectorAll('${list} .msg[data-seq]').length`), 40);
  await page.waitFor(`(() => { const l = document.querySelector('${list}'); return l.scrollHeight - l.scrollTop - l.clientHeight < 40; })()`);
  // The reader scrolls up with the wheel: no rail comes; near the top the batch before arrives
  // above, and what was being read stays in place.
  const lr = await page.eval(`(() => { const r = document.querySelector('${list}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await page.wheel(lr.x, lr.y, 0, -150);
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(await page.eval(`(() => { const l = document.querySelector('${list}'); return l.scrollHeight - l.scrollTop - l.clientHeight < 2 * l.clientHeight; })()`));
  for (let i = 0; i < 60 && !(await page.eval(`document.querySelector('${list}').scrollTop < 250 || !!document.querySelector('${list} .msg[data-seq="70"]')`)); i++) { await page.wheel(lr.x, lr.y, 0, -150); await new Promise((r) => setTimeout(r, 120)); }
  await page.waitFor(`!!document.querySelector('${list} .msg[data-seq="70"]')`);
  await new Promise((r) => setTimeout(r, 300));
  await page.waitFor(`!document.querySelector('${list} [data-history-edge=top]')?.textContent.includes('Loading')`);
  const anchorSeq = await page.eval(`(() => { const l = document.querySelector('${list}').getBoundingClientRect(); const m = [...document.querySelectorAll('${list} .msg[data-seq]')].find((x) => x.getBoundingClientRect().bottom > l.top + 1); return +m.dataset.seq; })()`);
  assert.ok(anchorSeq >= 100, `the view stays on what was being read, not at the start of the new batch: ${anchorSeq}`);
  // No estimated heights (update30): the scroll bar covers what is loaded; the rail's index instead, with each
  // turn's message weights (update31), sent only when the page's copy is out of date.
  assert.equal(latest.heights, undefined);
  assert.deepEqual([latest.railTotal, latest.rail.length, latest.rail[0].seq, latest.rail[0].text, latest.rail[0].ws, latest.rail[74].seq], [150, 75, 0, 'Question 0 about the topic.', [1, 1], 148]);
  const again = await (await fetch(`${base}/api/agents/session?agent=claude&id=${id}&page=before&before=110&railHave=150`)).json();
  assert.deepEqual([again.rail, again.railTotal], [undefined, undefined], 'the index is sent only when the page lacks it');
  // Its button expands the rail, just outside the sidebar on the document side.
  const panel = '.agent-panel[data-agent=claude]';
  assert.equal(await page.eval(`!!document.querySelector('[data-chat-rail]')`), false, 'scrolling back opens nothing');
  const geo = () => page.eval(`(() => { const s = document.querySelector('.sidebar').getBoundingClientRect(); const w = document.querySelector('[data-chat-rail]').getBoundingClientRect(); const l = document.querySelector('${list}').getBoundingClientRect(); return { side: s.right, left: w.left, right: w.right, top: w.top, listTop: l.top, h: w.height, listH: l.height }; })()`);
  await page.click('[data-action=chat-rail-toggle]');
  await page.waitFor(`document.querySelector('[data-chat-rail]')?.dataset.chatRail === 'expanded' && !!document.querySelector('.nav-rail-mark')`);
  const g1 = await geo();
  assert.ok(g1.left >= g1.side + 2 && g1.left < g1.side + 12, `right of the sidebar, clear of its resize handle: ${JSON.stringify(g1)}`);
  assert.equal(await page.eval(`document.querySelector('[data-action=chat-rail-toggle]').getAttribute('aria-expanded')`), 'true');
  await page.waitFor(`!!document.querySelector('[data-rail-pos]')`);
  const marks = await page.eval(`document.querySelectorAll('.nav-rail-mark').length`);
  assert.ok(marks > 0 && marks <= 75, `marks: ${marks}`);
  // Dense marks (less than 8 px per prompt) bring the step arrows; otherwise none.
  const trackH = await page.eval(`document.querySelector('.nav-rail').getBoundingClientRect().height`);
  const hasSteps = await page.eval(`!!document.querySelector('[data-rail-step]')`);
  assert.equal(hasSteps, (g1.h - 36) / 75 < 8, `steps ${hasSteps} for a track of ${trackH}`);
  // Hover the top: the first prompt previews over the document area; a click loads only the batch around it.
  const rr = await page.eval(`(() => { const r = document.querySelector('.nav-rail').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height }; })()`);
  // As high as the document beside it (update41), below its toolbar.
  const reach = await page.eval(`(() => { const w = document.querySelector('[data-chat-rail]').getBoundingClientRect(); const l = document.querySelector('${list}').getBoundingClientRect(); const d = document.querySelector('.doc-area .code-editor, .doc-area .pdf-viewer, .doc-area .md-scroll, .doc-area .doc-empty').getBoundingClientRect(); return { top: w.top - Math.max(l.top, d.top), bottom: d.bottom - w.bottom, below: w.bottom - l.bottom }; })()`);
  assert.ok(Math.abs(reach.top - 6) < 1.5 && Math.abs(reach.bottom - 6) < 1.5, `top to bottom: ${JSON.stringify(reach)}`);
  await page.mouseTo(rr.x, rr.top + 1);
  await page.waitFor(`/Question 0 about the topic/.test(document.querySelector('.nav-rail-preview')?.textContent || '')`);
  assert.match(await page.eval(`document.querySelector('.nav-rail-preview').textContent`), /Prompt 1 of 75/);
  assert.ok(await page.eval(`document.querySelector('.nav-rail-preview').getBoundingClientRect().left >= document.querySelector('[data-chat-rail]').getBoundingClientRect().right`), 'the preview opens toward the document');
  await page.clickAt(rr.x, rr.top + 1);
  await page.waitFor(`!!document.querySelector('${list} .msg[data-seq="0"]')`);
  assert.ok(await page.eval(`!document.querySelector('${list} .msg[data-seq="60"]') && !document.querySelector('${list} .msg[data-seq="149"]')`), 'only the batch near the beginning');
  await page.waitFor(`document.querySelector('[data-rail-pos]')?.dataset.railPos === '0'`);
  // Esc is left alone: the rail stays.
  await page.mouseTo(rr.x - 200, rr.top + rr.h / 2);
  await page.key('Escape', 'Escape', 27);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await page.eval(`document.querySelector('[data-chat-rail]')?.dataset.chatRail`), 'expanded');
  // Press and drag: the chat follows the turn under the pointer; an unloaded one loads after a rest; no text selected.
  // Only hovering: the single preview, no column of prompts.
  assert.equal(await page.eval(`document.querySelector('[data-rail-column]')`), null, 'hovering: no column');
  await page.mouseDown(rr.x, rr.top + 1);
  // A press alone (update33): the column at once, the pressed prompt highlighted, no single preview.
  await page.waitFor(`document.querySelector('[data-rail-column] .nav-rail-line.on')?.dataset.railLine === '0'`);
  assert.equal(await page.eval(`document.querySelector('.nav-rail-preview')`), null, 'no single preview while pressing');
  await page.mouseMove(rr.x, rr.top + 6);
  await page.mouseMove(rr.x + 40, rr.top + rr.h * 0.6); // off the rail: still captured
  // While dragging (update33): every prompt (some, when dense) beside its mark, the one under the pointer highlighted; no single preview.
  await page.waitFor(`!!document.querySelector('[data-rail-column] .nav-rail-line.on')`);
  const target = await page.eval(`+document.querySelector('[data-rail-column] .nav-rail-line.on').dataset.railLine`);
  assert.equal(await page.eval(`document.querySelector('.nav-rail-preview')`), null, 'no single preview while dragging');
  const col = await page.eval(`(() => { const c = document.querySelector('[data-rail-column]').getBoundingClientRect(); const w = document.querySelector('[data-chat-rail]').getBoundingClientRect(); const ls = [...document.querySelectorAll('.nav-rail-line')].map((l) => l.getBoundingClientRect()); return { gap: c.left - w.right, width: c.width, n: ls.length, overlap: ls.some((r, k) => k > 0 && r.top < ls[k - 1].bottom - 0.5), text: document.querySelector('.nav-rail-line.on').textContent }; })()`);
  assert.ok(col.gap >= 0 && col.gap < 12 && col.width <= 220, `right of the rail: ${JSON.stringify(col)}`);
  assert.ok(!col.overlap && col.n > 5 && col.n < 75, `some lines, none overlapping: ${JSON.stringify(col)}`);
  assert.equal(col.text, `Question ${target * 2} about the topic.`);
  await page.waitFor(`!!document.querySelector('${list} .msg[data-seq="${target * 2}"]')`);
  await page.waitFor(`document.querySelector('[data-rail-pos]')?.dataset.railPos === '${target}'`);
  await page.mouseUp(rr.x + 40, rr.top + rr.h * 0.6);
  await page.waitFor(`!document.querySelector('[data-rail-column]')`);
  assert.equal(await page.eval(`String(getSelection())`), '', 'no text selected');
  assert.ok(target > 20 && target < 60, `a turn in the middle: ${target}`);
  if (hasSteps) {
    // The down arrow: the next prompt, highlighted.
    await page.click('[data-rail-step=down]');
    await page.waitFor(`document.querySelector('[data-rail-pos]')?.dataset.railPos === '${target + 1}' && !!document.querySelector('${list} .msg.flash[data-seq="${(target + 1) * 2}"]')`);
    assert.equal(await page.eval(`document.querySelector('[data-rail-step=up]').disabled`), false);
  }
  // Collapse: only the button remains.
  await page.click('[data-action=chat-rail-toggle]');
  await page.waitFor(`!document.querySelector('[data-chat-rail]') && document.querySelector('[data-action=chat-rail-toggle]').getAttribute('aria-expanded') === 'false'`);
  // Expanded away from the end, it stays at the end.
  await page.click('[data-action=chat-rail-toggle]');
  await page.waitFor(`!!document.querySelector('[data-chat-rail]')`);
  await page.click(`${panel} [data-chat-arrow=down]`);
  await page.waitFor(`(() => { const l = document.querySelector('${list}'); return l.scrollHeight - l.scrollTop - l.clientHeight < 40; })()`);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(await page.eval(`!!document.querySelector('[data-chat-rail]')`), true);
  assert.deepEqual(page.errors, []);
});

test('the navigation rail: scrolling back never brings it (update44); evenly spaced marks, the position moving within a long turn\'s slot (update33); left of a sidebar on the right; inside the chat with the document hidden, the drag column on the document side; not with the sidebar auto-hidden (update31)', { skip }, async () => {
  const dir = path.join(tmp, 'claude', 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const write = (id, n, long) => {
    const lines = [];
    let parent = null;
    for (let i = 0; i < n; i++) {
      const uuid = `${id}-u${i}`;
      const timestamp = new Date(Date.now() - (n - i) * 1000).toISOString();
      const text = i === long ? Array.from({ length: 400 }, (_, k) => `Line ${k} of the long answer, long enough to wrap a little in the sidebar.`).join('\n\n') : `Answer ${i} to that.`;
      const message = i % 2 === 0 ? { role: 'user', content: `Question ${i} about the topic.` } : { id: `msg_${id}_${i}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text }] };
      lines.push(JSON.stringify({ type: message.role, message, uuid, parentUuid: parent, sessionId: id, cwd: repo, timestamp }));
      parent = uuid;
    }
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
  };
  const short = `rail-short-${Date.now().toString(36)}`;
  const longId = `rail-long-${Date.now().toString(36)}`;
  write(short, 8, 3);
  write(longId, 12, 3);
  fs.writeFileSync(path.join(repo, 'rail-doc.md'), '# Rail\n');
  const api = (body) => fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  const page = await openPage(['rail-doc.md']);
  await showClaudePanel(page);
  const panel = '.agent-panel[data-agent=claude]';
  const list = `${panel} .messages`;
  const open = async (id) => {
    await page.click(`${panel} button[aria-label="Start a new conversation"]`);
    await page.waitFor(`!!document.querySelector('${panel} .sessions-list [data-session=${q(id)}]')`);
    await page.click(`${panel} .sessions-list [data-session=${q(id)}]`);
    await page.waitFor(`(() => { const l = document.querySelector('${list}'); return !!l && !!l.querySelector('.msg[data-seq]') && l.scrollHeight - l.scrollTop - l.clientHeight < 40; })()`);
  };
  const up = async (screens) => {
    const lr = await page.eval(`(() => { const r = document.querySelector('${list}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    for (let i = 0; i < 80 && (await page.eval(`(() => { const l = document.querySelector('${list}'); return l.scrollTop > 0 && l.scrollHeight - l.scrollTop - l.clientHeight < ${screens} * l.clientHeight; })()`)); i++) { await page.wheel(lr.x, lr.y, 0, -200); await new Promise((r) => setTimeout(r, 60)); }
    await new Promise((r) => setTimeout(r, 200));
  };
  // Scrolling back doesn't bring it; its button is there from two prompts on.
  await open(short);
  await up(3);
  assert.ok(await page.eval(`document.querySelector('${list}').scrollHeight - document.querySelector('${list}').scrollTop - document.querySelector('${list}').clientHeight > 2 * document.querySelector('${list}').clientHeight`), 'scrolled two screens up');
  assert.equal(await page.eval(`document.querySelector('[data-chat-rail]')`), null, 'no rail by scrolling');
  assert.equal(await page.eval(`document.querySelectorAll('[data-action=chat-rail-toggle]').length`), 1);
  // 12 messages, one very long reply.
  await open(longId);
  await up(2.5);
  assert.equal(await page.eval(`document.querySelector('[data-chat-rail]')`), null, 'nor here');
  await page.click('[data-action=chat-rail-toggle]');
  await page.waitFor(`document.querySelector('[data-chat-rail]')?.dataset.toward === 'right'`);
  await page.waitFor(`!!document.querySelector('.nav-rail-mark')`);
  const rr = await page.eval(`(() => { const r = document.querySelector('.nav-rail').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height }; })()`);
  // Evenly spaced (update33), the long turn no longer taking more.
  const ys = await page.eval(`[...document.querySelectorAll('.nav-rail-mark')].map((m) => parseFloat(m.style.top))`);
  assert.equal(ys.length, 6);
  assert.ok(ys.every((y, k) => k < 2 || Math.abs((y - ys[k - 1]) - (ys[1] - ys[0])) < 0.01), `even: ${ys}`);
  for (const k of [0, 1, 4]) {
    await page.mouseTo(rr.x, rr.top + (rr.h * (k + 0.5)) / 6);
    await page.waitFor(`new RegExp('Prompt ${k + 1} of 6').test(document.querySelector('.nav-rail-preview')?.textContent || '')`);
  }
  assert.equal(await page.eval(`!!document.querySelector('[data-rail-step]')`), false, 'no step arrows when marks are not dense');
  // Reading down the long reply: the position line moves within its stretch.
  await page.clickAt(rr.x, rr.top + (rr.h * 1.5) / 6);
  await page.waitFor(`document.querySelector('[data-rail-pos]')?.dataset.railPos === '1'`);
  const y0 = await page.eval(`parseFloat(document.querySelector('[data-rail-pos]').style.top)`);
  await page.eval(`document.querySelector('${list}').scrollTop += 3000`);
  await page.waitFor(`parseFloat(document.querySelector('[data-rail-pos]').style.top) > ${y0} + 5`);
  assert.ok(await page.eval(`parseFloat(document.querySelector('[data-rail-pos]').style.top) <= ${ys[2]}`), 'within its slot');
  const drag = async (x, y0, y1) => { await page.mouseDown(x, y0); await page.mouseMove(x, y0 + 6); await page.mouseMove(x, y1); await page.waitFor(`!!document.querySelector('[data-rail-column] .nav-rail-line.on')`); };
  const release = async (x, y) => { await page.mouseUp(x, y); await page.waitFor(`!document.querySelector('[data-rail-column]')`); };
  // The sidebar on the right: the rail left of it, the preview to the left.
  await page.mouseTo(rr.x + 300, rr.top + 50);
  assert.ok((await api({ swapPanels: true })).ok);
  await page.waitFor(`!!document.querySelector('.workbench.swapped')`);
  await page.waitFor(`document.querySelector('[data-chat-rail]')?.dataset.toward === 'left'`);
  assert.ok(await page.eval(`document.querySelector('[data-chat-rail]').getBoundingClientRect().right <= document.querySelector('.sidebar').getBoundingClientRect().left - 2`));
  const sr = await page.eval(`(() => { const r = document.querySelector('.nav-rail').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 20 }; })()`);
  await page.mouseTo(sr.x, sr.y);
  await page.waitFor(`!!document.querySelector('.nav-rail-preview')`);
  assert.ok(await page.eval(`document.querySelector('.nav-rail-preview').getBoundingClientRect().right <= document.querySelector('[data-chat-rail]').getBoundingClientRect().left`), 'the preview opens toward the document');
  // The drag column: left of the rail, its right edge against it, the text right-aligned.
  await drag(sr.x, sr.y, sr.y + 120);
  assert.ok(await page.eval(`(() => { const c = document.querySelector('[data-rail-column]'); const r = c.getBoundingClientRect(); const w = document.querySelector('[data-chat-rail]').getBoundingClientRect(); return r.right <= w.left && w.left - r.right < 12 && getComputedStyle(c.querySelector('.nav-rail-line')).textAlign === 'right'; })()`), 'left of the rail, right-aligned');
  assert.equal(await page.eval(`document.querySelectorAll('.nav-rail-line').length`), 6, 'every prompt when they fit');
  await release(sr.x, sr.y + 120);
  await page.mouseTo(sr.x - 300, sr.y);
  assert.ok((await api({ swapPanels: false })).ok);
  await page.waitFor(`!document.querySelector('.workbench.swapped') && document.querySelector('[data-chat-rail]')?.dataset.toward === 'right'`);
  // The document area hidden: inside the chat at its right edge, the preview to the left.
  await page.click('[data-action=hide-doc]');
  await page.waitFor(`!!document.querySelector('.workbench.doc-hidden') && document.querySelector('[data-chat-rail]')?.dataset.toward === 'left'`);
  assert.ok(await page.eval(`(() => { const w = document.querySelector('[data-chat-rail]').getBoundingClientRect(); const l = document.querySelector('${list}').getBoundingClientRect(); return w.left > l.left && w.right <= l.right && w.bottom <= l.bottom; })()`), 'inside the chat, above the prompt box');
  // The drag column opens to the left over the chat, only while dragging.
  const hr = await page.eval(`(() => { const r = document.querySelector('.nav-rail').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 20 }; })()`);
  await drag(hr.x, hr.y, hr.y + 100);
  assert.ok(await page.eval(`(() => { const r = document.querySelector('[data-rail-column]').getBoundingClientRect(); const w = document.querySelector('[data-chat-rail]').getBoundingClientRect(); return r.right <= w.left && r.left >= 0; })()`), 'to the left, inside the window');
  await release(hr.x, hr.y + 100);
  await page.click('[data-action=show-doc]');
  await page.waitFor(`!document.querySelector('.workbench.doc-hidden')`);
  // The sidebar auto-hidden: no rail.
  await page.click('[data-action=sidebar-pin]');
  await page.waitFor(`!!document.querySelector('.workbench.sidebar-auto')`);
  await page.mouseTo(700, 300);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  await page.eval(`document.querySelector('[data-action=sidebar-pin]').click()`);
  await page.waitFor(`!document.querySelector('.workbench.sidebar-auto') && !!document.querySelector('[data-chat-rail]')`);
  assert.deepEqual(page.errors, []);
  await page.close();
  opened.splice(opened.indexOf(page), 1);
});

test('conversation tabs are the agent panel\'s top row: ＋ opens a New conversation tab listing the history; a conversation opened there takes that tab; the conversation tab shortcuts switch them; closing every tab leaves New conversation (update29)', { skip }, async () => {
  const dir = path.join(tmp, 'claude', 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const ids = [];
  for (const name of ['Alpha', 'Beta']) {
    const id = `tabs-${name.toLowerCase()}-${Date.now().toString(36)}`;
    ids.push(id);
    const lines = [0, 1].map((i) => JSON.stringify({ type: i ? 'assistant' : 'user', message: i ? { id: `msg_${id}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text: `${name} answer.` }] } : { role: 'user', content: `${name} conversation question.` }, uuid: `${id}-u${i}`, parentUuid: i ? `${id}-u0` : null, sessionId: id, cwd: repo, timestamp: new Date(Date.now() - (2 - i) * 1000).toISOString() }));
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
  }
  const page = await openPage([]);
  const panel = '.agent-panel[data-agent=claude]';
  const tabs = () => page.eval(`[...document.querySelectorAll('${panel} .conv-tabs > [data-conv-tab]:not(.tab-closing)')].map((x) => x.dataset.convTab + (x.getAttribute('aria-selected') === 'true' ? '*' : ''))`);
  await showClaudePanel(page);
  await page.click(`${panel} button[aria-label="Start a new conversation"]`);
  await page.waitFor(`!!document.querySelector('${panel} [data-conv-tab=new][aria-selected=true]')`);
  assert.equal(await page.eval(`document.querySelectorAll('${panel} .agent-head').length`), 1, 'one row at the top');
  assert.ok(await page.eval(`!document.querySelector('${panel} .agent-icon') && !document.querySelector('${panel} .session-btn')`), 'no agent icon and no picker');
  // The history on the new conversation's page: the scope switch, Hidden, Refresh and every conversation.
  await page.waitFor(`!!document.querySelector('${panel} .sessions-list [data-session=${q(ids[0])}]') && !!document.querySelector('${panel} .sessions-list [data-session=${q(ids[1])}]')`);
  assert.ok(await page.eval(`!!document.querySelector('${panel} .recent-convs .history-scope .hidden-view') && !!document.querySelector('${panel} .recent-convs [aria-label="Refresh the list"]')`));
  // Opened there, a conversation takes the New conversation tab.
  await page.click(`${panel} .sessions-list [data-session=${q(ids[0])}]`);
  await page.waitFor(`!!document.querySelector('${panel} [data-conv-tab=${q(ids[0])}][aria-selected=true]') && !document.querySelector('${panel} [data-conv-tab=new]')`);
  await page.click(`${panel} button[aria-label="Start a new conversation"]`);
  await page.waitFor(`!!document.querySelector('${panel} [data-conv-tab=new][aria-selected=true]')`);
  await page.waitFor(`!!document.querySelector('${panel} .sessions-list [data-session=${q(ids[1])}]')`);
  await page.click(`${panel} .sessions-list [data-session=${q(ids[1])}]`);
  await page.waitFor(`!!document.querySelector('${panel} [data-conv-tab=${q(ids[1])}][aria-selected=true]') && !document.querySelector('${panel} [data-conv-tab=new]')`);
  const row = await tabs();
  assert.deepEqual(row.slice(-2), [ids[0], `${ids[1]}*`]);
  // Conversations: Previous / Next tab, wherever the focus is, wrapping around.
  const prev = process.platform === 'darwin' ? ['A', 'KeyA', 65, 4 | 2 | 1] : ['!', 'Digit1', 49, 1 | 8];
  const next = process.platform === 'darwin' ? ['S', 'KeyS', 83, 4 | 2 | 1] : ['@', 'Digit2', 50, 1 | 8];
  await page.key(...prev);
  await page.waitFor(`!!document.querySelector('${panel} [data-conv-tab=${q(ids[0])}][aria-selected=true]')`);
  await page.key(...next);
  await page.waitFor(`!!document.querySelector('${panel} [data-conv-tab=${q(ids[1])}][aria-selected=true]')`);
  await page.key(...next);
  await page.waitFor(`(() => { const t = [...document.querySelectorAll('${panel} .conv-tabs > [data-conv-tab]')]; return t[0] && t[0].getAttribute('aria-selected') === 'true'; })()`);
  // Closing every tab leaves one New conversation tab, which can't be closed.
  for (let i = 0; i < 40 && await page.eval(`!!document.querySelector('${panel} .conv-tabs > [data-conv-tab]:not([data-conv-tab=new]):not(.tab-closing) .conv-tab-close')`); i++) {
    await page.eval(`document.querySelector('${panel} .conv-tabs > [data-conv-tab]:not([data-conv-tab=new]):not(.tab-closing) .conv-tab-close').click()`);
    await new Promise((r) => setTimeout(r, 60));
  }
  await page.waitFor(`(() => { const t = [...document.querySelectorAll('${panel} .conv-tabs > [data-conv-tab]:not(.tab-closing)')]; return t.length === 1 && t[0].dataset.convTab === 'new' && !t[0].querySelector('.conv-tab-close'); })()`);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('context reminder: Compact conversation… in the Send menu and the draft tab menu opens the reminder\'s panel at any time; Remind me at X% sets this conversation\'s threshold; Compact now runs /compact and ends the rule (update28, update34)', { skip }, async () => {
  const setUsed = (used) => fs.writeFileSync(contextFile, JSON.stringify({ used, max: 100000 }));
  setUsed(20000);
  fs.writeFileSync(scripts, JSON.stringify([1, 2, 3, 4, 5, 6].map((i) => ({ blocks: [{ type: 'text', text: `Reply ${i}.` }] }))));
  const panel = '.agent-panel[data-agent=claude]';
  const reminder = `${panel} [data-context-reminder]`;
  let page;
  let n = 0;
  const turn = async () => { n += 1; await sendToClaude(page, `Message ${n} in a long conversation.`); await page.waitFor(`[...document.querySelectorAll('${panel} .msg')].some((m) => m.textContent.includes('Reply ${n}.'))`, 20000); await idle(page); };
  const sendMenu = async () => {
    await page.eval(`document.querySelector('${panel} .split-btn .arrow').click()`);
    await page.waitFor(`!!document.querySelector('.send-menu [data-action=compact-conversation]')`);
    return page.eval(`document.querySelector('.send-menu [data-action=compact-conversation]').textContent`);
  };
  const setAt = (v) => page.eval(`(() => { const i = document.querySelector('${reminder} [data-remind-at]'); i.value = ${q(String(v))}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  const atValue = () => page.eval(`document.querySelector('${reminder} [data-remind-at]').value`);
  try {
    page = await openPage([]);
    await showClaudePanel(page);
    await page.click(`${panel} button[aria-label="Start a new conversation"]`);
    await page.waitFor(`!document.querySelector('${panel} .messages .msg')`);
    // A new conversation: no entry.
    await page.eval(`document.querySelector('${panel} .split-btn .arrow').click()`);
    await page.waitFor(`!!document.querySelector('.send-menu .pop-item')`);
    assert.equal(await page.eval(`!!document.querySelector('.send-menu [data-action=compact-conversation]')`), false);
    await page.key('Escape', 'Escape', 27);
    await turn();
    // 20%: no reminder by itself; the Send menu's entry shows the usage and opens the panel, with Close.
    assert.equal(await page.eval(`!!document.querySelector('${reminder}')`), false);
    assert.match(await sendMenu(), /\(20% used\)/);
    await page.eval(`document.querySelector('.send-menu [data-action=compact-conversation]').click()`);
    await page.waitFor(`document.querySelector('${reminder}')?.dataset.contextReminder === 'menu'`);
    assert.match(await page.eval(`document.querySelector('${reminder}').textContent`), /20%.*80%/);
    assert.equal(await atValue(), '80', 'the Settings threshold');
    assert.equal(await page.eval(`!!document.querySelector('${reminder} [data-action=remind-later], ${reminder} [data-remind-count]')`), false, 'no Remind me after N more messages');
    // Close: nothing changes.
    await page.click(`${reminder} [data-action=close-context-panel]`);
    await page.waitFor(`!document.querySelector('${reminder}')`);
    // The draft tab's context menu lists the same entry.
    await page.eval(`document.querySelector('${panel} .draft-tab[role=tab]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }))`);
    await page.waitFor(`[...document.querySelectorAll('.context-menu button, .context-menu [role=menuitem]')].some((b) => b.textContent.includes('Compact conversation… (20% used)'))`);
    await page.key('Escape', 'Escape', 27);
    // Remind me at refuses a value at or below the usage; 30% sets this conversation's threshold.
    await sendMenu();
    await page.eval(`document.querySelector('.send-menu [data-action=compact-conversation]').click()`);
    await page.waitFor(`!!document.querySelector('${reminder} [data-remind-at]')`);
    await setAt(20);
    await page.waitFor(`document.querySelector('${reminder} [data-action=remind-at]').disabled`);
    await setAt(30);
    await page.waitFor(`!document.querySelector('${reminder} [data-action=remind-at]').disabled`);
    await page.click(`${reminder} [data-action=remind-at]`);
    await page.waitFor(`!document.querySelector('${reminder}')`);
    // Past 30%: it appears by itself, without Close, naming 30%; its default is back to the Settings threshold.
    setUsed(35000);
    await turn();
    await page.waitFor(`document.querySelector('${reminder}')?.dataset.contextReminder === 'due'`);
    assert.match(await page.eval(`document.querySelector('${reminder}').textContent`), /35%.*reminder above 30%/);
    assert.equal(await page.eval(`!!document.querySelector('${reminder} [data-action=close-context-panel]')`), false);
    assert.equal(await atValue(), '80');
    // Compact now: the agent's own compaction; usage drops, the reminder goes and the rule ends.
    await page.waitFor(`!!document.querySelector('${reminder} [data-action=compact-now]:not([disabled])')`);
    await page.click(`${reminder} [data-action=compact-now]`);
    await page.waitFor(`!document.querySelector('${reminder}')`, 20000);
    assert.equal(JSON.parse(fs.readFileSync(contextFile, 'utf8')).used, 10000);
    // The automatic reminder at 83% (Settings 80%): Remind me at defaults to 88%, and hides it until then.
    setUsed(83000);
    await turn();
    await page.waitFor(`document.querySelector('${reminder}')?.dataset.contextReminder === 'due'`);
    assert.match(await page.eval(`document.querySelector('${reminder}').textContent`), /83%.*reminder above 80%/);
    assert.equal(await atValue(), '88');
    await page.click(`${reminder} [data-action=remind-at]`);
    await page.waitFor(`!document.querySelector('${reminder}')`);
    setUsed(86000);
    await turn();
    assert.equal(await page.eval(`!!document.querySelector('${reminder}')`), false, 'below 88%');
    setUsed(89000);
    await turn();
    await page.waitFor(`document.querySelector('${reminder}')?.dataset.contextReminder === 'due'`);
    assert.match(await page.eval(`document.querySelector('${reminder}').textContent`), /89%.*reminder above 88%/);
    // 99% or more: only Compact now.
    setUsed(99500);
    await turn();
    await page.waitFor(`document.querySelector('${reminder} [data-action=remind-at]')?.disabled === true`);
    // A threshold above 100 is refused.
    const put = await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ contextReminder: { claude: 101 } }) });
    assert.equal(put.status, 400, 'only 1–100');
    assert.deepEqual(page.errors, []);
  } finally {
    fs.rmSync(contextFile, { force: true });
  }
});

test('Settings → Agents: Type in the Terminal types a missing CLI\'s install command at the prompt without running it; Enter runs it (update34)', { skip }, async () => {
  // The server reports Antigravity as not installed, with a harmless command in place of its installer
  // (from the page's first request on: an answer to an earlier one may come last).
  const page = await openPage([], { init: `(() => {
    const real = window.fetch;
    window.fetch = async (url, init) => {
      const r = await real(url, init);
      if (!String(url).includes('/api/agents/capabilities')) return r;
      const j = await r.json();
      j.auth.antigravity = { ...j.auth.antigravity, installed: false, signedIn: false, install: { command: 'echo typed-$((40+2))', sudo: false, terminal: true } };
      return new Response(JSON.stringify(j), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
  })()` });
  await openAgentList(page);
  await page.eval(`document.querySelector('.settings-cat.agent-entry[data-agent=antigravity]').click()`);
  await page.waitFor(`!!document.querySelector('[data-installed=false] [data-action=install-cli]')`);
  assert.match(await page.eval(`document.querySelector('[data-action=install-cli]').textContent`), /Type in the Terminal/);
  assert.match(await page.eval(`document.querySelector('[data-installed=false]').textContent`), /runs when you press Enter/);
  // Before the Terminal has ever been opened: typed once the shell is ready.
  await page.eval(`document.querySelector('[data-action=install-cli]').click()`);
  const rows = `(document.querySelector('.terminal-panel .xterm-rows') || {}).textContent || ''`;
  await page.waitFor(`(${rows}).includes('echo typed-$((40+2))')`, 15000);
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(await page.eval(`(${rows}).includes('typed-42')`), false, 'not run');
  // Enter runs it.
  await page.eval(`document.querySelector('.terminal-panel .xterm-helper-textarea').focus()`);
  await page.key('Enter', 'Enter', 13);
  await page.waitFor(`(${rows}).includes('typed-42')`, 10000);
  assert.deepEqual(page.errors, []);
  await page.close();
});

test('a selected box Note on a PDF resizes from its edge and corner with the pointer tool: the same Note, no extra one (update28)', { skip }, async () => {
  const page = await openPdf('book.pdf');
  await scrollToPage(page, 2, 0);
  const target = await spanRect(page, '/^\\w+ \\w+ \\w+ \\w+ \\w+/', 2);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=rect]');
  await page.drag(target.left - 2, target.top - 2, target.left + 80, target.bottom + 2);
  await page.waitFor('!!document.querySelector(".pdf-note-anchor.rect")');
  const first = await savedNotesSoon(1);
  const count = first.length;
  const firstRect = JSON.stringify((first.find((x) => x.kind === 'rect') || {}).rect);
  await page.key('Escape', 'Escape', 27);
  await page.click('[data-pdf-toolbar] [data-tool=normal]');
  const box = () => page.eval(`(() => { const r = document.querySelector('.pdf-note-anchor.rect').getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; })()`);
  const a = await box();
  // The right edge, then the bottom-right corner.
  await page.drag(a.right - 1, (a.top + a.bottom) / 2, a.right + 60, (a.top + a.bottom) / 2);
  await page.waitFor(`document.querySelector('.pdf-note-anchor.rect').getBoundingClientRect().right > ${a.right + 40}`);
  const b = await box();
  await page.drag(b.right - 1, b.bottom - 1, b.right + 20, b.bottom + 15);
  await page.waitFor(`document.querySelector('.pdf-note-anchor.rect').getBoundingClientRect().bottom > ${b.bottom + 8}`);
  assert.equal(await page.eval('document.querySelectorAll(".pdf-note-anchor.rect").length'), 1);
  // The saved Note follows the new area (its width grew by the drag).
  const deadline = Date.now() + 8000;
  let notes = await savedNotes();
  while (Date.now() < deadline && !notes.some((x) => x.kind === 'rect' && x.rect && x.rect.h > 0 && JSON.stringify(x.rect) !== firstRect)) { await new Promise((r) => setTimeout(r, 200)); notes = await savedNotes(); }
  assert.equal(notes.length, count, 'no extra Note');
  assert.ok(notes.some((x) => x.kind === 'rect' && JSON.stringify(x.rect) !== firstRect), 'the saved Note has the new area');
  assert.deepEqual(page.errors, []);
});

test('Beamer: Notes use only PDF and Screenshot; Code is grayed out with its reason, and the message gives the page and the frame\'s lines (update29)', { skip: paperSkip }, async () => {
  const BEAMER = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}{Slide title words}
  \begin{itemize}
    \item The first bullet talks about apples and plums.
    \item The second bullet says that pears grow slowly in winter.
  \end{itemize}
\end{frame}
\end{document}
`;
  await buildPaper('beamerdeck/deck.tex', BEAMER);
  const page = await newPage(workbench('beamerdeck/deck.tex'));
  await page.waitFor(`[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].some((s) => s.textContent.includes('pears'))`, 20000);
  await pdfToolbar(page);
  await page.click('[data-pdf-toolbar] [data-tool=text]');
  await textNote(page, 'pears', 'pears', 'slowly', { quote: false });
  // PDF by default; Code grayed out, saying why; no "only located the slide".
  await page.waitFor(`document.querySelector('.note-popup [data-quote-as=pdf]')?.getAttribute('aria-checked') === 'true'`, 15000);
  await page.waitFor(`document.querySelector('.note-popup [data-quote-as=code]')?.title === "Code mode isn't supported for Beamer"`, 15000);
  assert.equal(await page.eval(`document.querySelector('.note-popup [data-quote-as=code]').disabled`), true);
  assert.ok(!/only located the slide/.test(await page.eval('document.body.textContent')));
  // The Note keeps the page and the frame's lines (\begin{frame} to \end{frame}) for the message.
  const deadline = Date.now() + 10000;
  let n = null;
  while (Date.now() < deadline && !(n && n.frame)) { n = (await savedNotes()).find((x) => x.beamer); if (!(n && n.frame)) await new Promise((r) => setTimeout(r, 200)); }
  assert.deepEqual([n.beamer, n.frame && n.frame.startLine, n.frame && n.frame.endLine, n.texSource], [true, 3, 8, null]);
  assert.deepEqual(page.errors, []);
});

test('macOS full screen shows no page title bar: the workspace takes its room, the top edge brings nothing down; leaving full screen restores it (update31)', { skip }, async () => {
  const init = `window.__fs = true; window.webaitexDesktop = new Proxy({
    version: '0.4.7', titleBar: 'darwin',
    titleInfo: async () => ({ appName: 'WebAiTeX', repo: 'paper', fullScreen: window.__fs, server: { id: 'a', display: 'vps.example.org', kind: 'remote', run: false, phase: null }, servers: [{ id: 'a', display: 'vps.example.org', current: true }] }),
    onTitleChanged: (fn) => { window.__titleChanged = fn; return () => {}; },
  }, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : typeof k === 'string' ? () => Promise.resolve(null) : undefined) });`;
  const page = await newPage(workbench(), { init });
  await page.waitFor('document.body.classList.contains("titlebar-fullscreen")');
  assert.equal(await page.eval(`Math.round(document.querySelector('#app').getBoundingClientRect().top)`), 0, 'the workspace takes the room');
  assert.equal(await page.eval(`document.querySelector('.app-titlebar')`), null, 'no page title bar');
  await page.mouseMove(400, 1);
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await page.eval(`document.querySelector('.app-titlebar')`), null, 'the top edge brings nothing down');
  await page.mouseMove(400, 300);
  // Leaving full screen: the bar is back and stays.
  await page.eval(`window.__fs = false; window.__titleChanged()`);
  await page.waitFor(`!document.body.classList.contains('titlebar-fullscreen') && !!document.querySelector('.app-titlebar [data-action=titlebar-servers]')`);
  assert.ok(await page.eval(`document.querySelector('#app').getBoundingClientRect().top >= document.querySelector('.app-titlebar').getBoundingClientRect().bottom - 1`));
  assert.deepEqual(page.errors, []);
});

test('desktop title bar (a stand-in for the app\'s bridge): the server with its status dot and tooltip, the place, the server menu with Manage Servers…, Reload entire page (update28)', { skip }, async () => {
  // Every other bridge call does nothing (subscriptions return their unsubscribe).
  const init = `window.__calls = []; window.webaitexDesktop = new Proxy({
    version: '0.4.4', titleBar: 'darwin',
    titleInfo: async () => ({ appName: 'WebAiTeX', repo: 'paper', server: { id: 'a', display: 'vps.example.org', kind: 'remote', run: false, phase: null },
      servers: [{ id: 'a', display: 'vps.example.org', current: true }, { id: 'b', display: 'This computer', current: false }] }),
    onTitleChanged: () => () => {},
    switchServer: (id) => { window.__calls.push(['switch', id]); },
    manageServers: () => { window.__calls.push(['manage']); },
  }, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : typeof k === 'string' ? () => Promise.resolve(null) : undefined) });`;
  const page = await newPage(workbench(), { init });
  await page.waitFor('!!document.querySelector(".app-titlebar [data-action=titlebar-servers]")');
  assert.ok(await page.eval(`document.body.classList.contains('has-titlebar') && document.body.classList.contains('titlebar-darwin')`));
  await page.waitFor(`/^vps\\.example\\.org▾.*paper/.test(document.querySelector('.app-titlebar').textContent)`);
  // Connected over the live connection: a green dot; the tooltip says so.
  await page.waitFor(`document.querySelector('.app-titlebar [data-dot]').dataset.dot === 'green'`);
  await page.hover('.app-titlebar [data-action=titlebar-servers]');
  await page.waitFor(`/Connected/.test((document.querySelector('[data-titlebar-tip]') || {}).textContent || '')`);
  // The menu: the servers with a check on the current one, then Manage Servers….
  await page.click('.app-titlebar [data-action=titlebar-servers]');
  await page.waitFor('!!document.querySelector("[data-titlebar-menu]")');
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-titlebar-menu] [data-server-id]')].map((b) => [b.dataset.serverId, b.getAttribute('aria-checked')])`), [['a', 'true'], ['b', 'false']]);
  await page.click('[data-titlebar-menu] [data-server-id=b]');
  await page.click('.app-titlebar [data-action=titlebar-servers]');
  await page.click('[data-titlebar-menu] [data-action=manage-servers]');
  assert.deepEqual(await page.eval('window.__calls'), [['switch', 'b'], ['manage']]);
  assert.equal(await page.eval(`document.querySelector('.app-titlebar [data-action=titlebar-reload]').getAttribute('aria-label')`), 'Reload entire page');
  assert.deepEqual(page.errors, []);
});

test('Antigravity, the third agent (update33): its panel sends through agy acp, its approval card offers the CLI\'s options, the reply streams in; its gradient on the send button and the running dot, violet where a gradient would smudge; the conversation continues after a reload', { skip }, async () => {
  // Every icon shown (earlier tests leave layouts of their own).
  const putJson = (url, body) => fetch(`${base}${url}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  await putJson('/api/settings', { activityIcons: AGENT_LAYOUT });
  await putJson('/api/repo/settings', { repo, unset: ['activityIcons'] });
  const page = await openPage(['notes.md']);
  const panel = '.agent-panel[data-agent=antigravity]';
  await page.click('[data-activity=antigravity]');
  await page.waitFor(`!!document.querySelector('${panel} textarea.general-input')`);
  // The gradient (update36): one calm blue → violet across the whole split button, painted on it; the halves
  // are clear (no border colour of their own), the arrow keeps its divider; the small marks keep the three colours.
  const look = await page.eval(`(() => { const sb = getComputedStyle(document.querySelector('${panel} .split-btn')); const b = getComputedStyle(document.querySelector('${panel} .split-btn .btn.primary.main')); const a = getComputedStyle(document.querySelector('${panel} .split-btn .btn.primary.arrow')); return { bg: sb.backgroundImage, main: b.backgroundImage + ' ' + b.backgroundColor, arrow: a.backgroundImage + ' ' + a.backgroundColor, border: b.borderTopColor, divider: a.borderLeftColor }; })()`);
  assert.equal(look.bg, 'linear-gradient(90deg, rgb(42, 107, 232), rgb(123, 79, 214))');
  assert.equal(look.main, 'none rgba(0, 0, 0, 0)');
  assert.equal(look.arrow, 'none rgba(0, 0, 0, 0)');
  assert.equal(look.border, 'rgba(0, 0, 0, 0)');
  assert.notEqual(look.divider, 'rgba(0, 0, 0, 0)', 'the divider line stays');
  // No colour jump at the seam: the pixels just left and right of the divider are nearly the same, also with one half hovered.
  const seamColours = async () => {
    const r = await page.eval(`(() => { const a = document.querySelector('${panel} .split-btn .arrow').getBoundingClientRect(); return { x: a.left, y: a.top + a.height / 2 }; })()`);
    return [await page.pixel(r.x - 2, r.y), await page.pixel(r.x + 2, r.y)];
  };
  const near = ([p, q2], tol) => p.every((v, i) => Math.abs(v - q2[i]) <= tol);
  const [left, right] = await seamColours();
  assert.ok(near([left, right], 12), `seam: ${left} | ${right}`);
  assert.ok(right[2] > right[0] + 60, `blue-violet, no red: ${right}`);
  const dark = await page.eval(`(() => { const r = document.documentElement; const was = r.dataset.scheme; r.dataset.scheme = 'dark'; const cs = getComputedStyle(r); const v = ['--agy-fill', '--agy-btn', '--agy-arrow', '--agy'].map((k) => cs.getPropertyValue(k).trim()).join(' | '); r.dataset.scheme = was; return v; })()`);
  assert.equal(dark, 'linear-gradient(90deg, #306fe9, #865dd9, #cb4a45) | linear-gradient(90deg, #306fe9, #865dd9) | linear-gradient(135deg, #306fe9, #865dd9) | #a98bf2', 'brighter in the dark theme');
  assert.equal(await page.eval(`getComputedStyle(document.documentElement).getPropertyValue('--agy-arrow').trim()`), 'linear-gradient(135deg, #2a6be8, #7b4fd6)', 'the scroll arrow matches');
  assert.match(await page.eval(`(() => { const r = document.documentElement; const cs = getComputedStyle(r); return cs.getPropertyValue('--agy-fill'); })()`), /#c8403a/, 'the run dot and the effort slider keep the red');
  // A tool request: the card shows Allow / Always allow / Deny; Deny, and the reply comes.
  await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
  await page.type('tools: run');
  await page.click(`${panel} [data-action=send]`);
  await page.waitFor(`!!document.querySelector('${panel} [data-running]')`);
  assert.match(await page.eval(`getComputedStyle(document.querySelector('${panel} [data-running]')).backgroundImage`), /linear-gradient/);
  await page.waitFor(`!!document.querySelector('${panel} [data-option=deny]')`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${panel} [data-option]')].map((b) => b.dataset.option)`), ['allow', 'always', 'deny']);
  await page.click(`${panel} [data-option=deny]`);
  await page.waitFor(`/Antigravity reply to: tools: run/.test(document.querySelector('${panel} .messages')?.textContent || '')`);
  await idle(page);
  // No pencil edit, Retry or Branch (ACP has no rewind or branch); the model popover's effort name is violet.
  assert.equal(await page.eval(`document.querySelectorAll('${panel} [data-action=edit-message], ${panel} [data-action=retry], ${panel} [data-action=branch]').length`), 0);
  await page.click(`${panel} .model-btn`);
  await page.waitFor(`!!document.querySelector('.model-pop.agent-antigravity .effort-name')`);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('.model-pop.agent-antigravity .effort-name')).color`), 'rgb(123, 79, 214)');
  await page.key('Escape', 'Escape', 27);
  // Reload: the same conversation, from Antigravity's own history, continues.
  await page.goto(workbench());
  await page.waitFor(`!!document.querySelector('${panel} .messages')`, 15000);
  await page.waitFor(`/Antigravity reply to: tools: run/.test(document.querySelector('${panel} .messages')?.textContent || '')`, 15000);
  await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
  await page.type('And a follow-up');
  await page.click(`${panel} [data-action=send]`);
  await page.waitFor(`/Antigravity reply to: And a follow-up/.test(document.querySelector('${panel} .messages')?.textContent || '')`);
  await idle(page);
  // While it works: Send queues, Steer hands the queued message to the running turn; Stop ends a turn.
  await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
  await page.type('slow please');
  await page.click(`${panel} [data-action=send]`);
  const count = (re) => `((document.querySelector('${panel} .messages')?.textContent || '').match(${re}) || []).length`;
  await page.waitFor(`${count('/\\.2\\.3/g')} === 1`);
  await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
  await page.type('mind the margins');
  await page.click(`${panel} [data-action=send]`);
  await page.waitFor(`!!document.querySelector('${panel} .steer-btn')`);
  await page.click(`${panel} .steer-btn`);
  await page.waitFor(`/\\(steered: mind the margins\\)/.test(document.querySelector('${panel} .messages')?.textContent || '')`, 15000);
  await idle(page);
  await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
  await page.type('slow again');
  await page.click(`${panel} [data-action=send]`);
  await page.waitFor(`${count('/\\.2\\.3/g')} === 2`);
  await page.click(`${panel} [data-action=stop]`);
  await idle(page);
  assert.equal(await page.eval(count('/\\.39/g')), 1, 'the second slow reply stopped before its end');
  const sessions = fs.readdirSync(path.join(tmp, 'agy')).map((f) => JSON.parse(fs.readFileSync(path.join(tmp, 'agy', f), 'utf8'))).filter((x) => x.cwd === repo && x.updates.length);
  assert.equal(sessions.length, 1, 'one conversation, continued');
  assert.deepEqual(page.errors, []);
});

/** Antigravity's panel on a new conversation, in `mode` (a stored permission mode; null: as it is). */
const AGY = '.agent-panel[data-agent=antigravity]';
async function agyPanel(page, mode = null) {
  await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ activityIcons: AGENT_LAYOUT }) });
  await page.waitFor(`!!document.querySelector('[data-activity=antigravity]')`);
  if (!(await page.eval(`!!document.querySelector('${AGY}')`))) await page.click('[data-activity=antigravity]');
  await page.waitFor(`!!document.querySelector('${AGY} textarea.general-input')`);
  if (!(await page.eval(`!!document.querySelector('${AGY} .empty-chat')`))) await page.click(`${AGY} .conv-new`);
  await page.waitFor(`!!document.querySelector('${AGY} .empty-chat')`);
  if (!mode) return;
  await page.click(`${AGY} .shield-btn`);
  await page.waitFor(`!!document.querySelector('.perm-pop.agent-antigravity .perm-list')`);
  await page.eval(`[...document.querySelectorAll('.perm-pop.agent-antigravity .perm-list button')].find((b) => b.textContent.includes(${q(mode)})).click()`);
}
async function agySend(page, text) {
  await page.eval(`document.querySelector('${AGY} textarea.general-input').focus()`);
  await page.type(text);
  await page.click(`${AGY} [data-action=send]`);
}

test('reasoning and automatic answers fold (update37): one Reasoning (N) for the thoughts between tool calls, one line with the count and the mode for the answers; a click opens each', { skip }, async () => {
  const page = await openPage(['notes.md']);
  await agyPanel(page, 'Allow all');
  await agySend(page, 'steps 4');
  await page.waitFor(`/Antigravity reply to: steps 4/.test(document.querySelector('${AGY} .messages')?.textContent || '')`, 15000);
  await idle(page);
  const rows = (sel) => page.eval(`[...document.querySelectorAll('${AGY} ${sel}')].map((d) => [d.open, d.querySelector('summary').textContent, d.querySelectorAll('.md, .auto-note').length])`);
  assert.deepEqual(await rows('details.reasoning'), [[false, 'Reasoning (5)', 5]]);
  assert.deepEqual(await rows('details.auto-notes'), [[false, 'Allowed automatically (4) · Allow all (in sandbox)', 4]]);
  await page.click(`${AGY} details.reasoning summary`);
  assert.match(await page.eval(`document.querySelector('${AGY} details.reasoning').innerText`), /Thought number 1\.\s+Thought number 2\.\s+Thought number 3\./);
  await page.click(`${AGY} details.auto-notes summary`);
  assert.equal(await page.eval(`[...document.querySelectorAll('${AGY} .auto-notes .auto-note')].filter((n) => n.getClientRects().length && n.textContent === 'Allowed automatically: shell command · Allow all (in sandbox)').length`), 4);
  assert.deepEqual(page.errors, []);
});

test('images sent to Antigravity stay (update37): a history that leaves them out shows each on its own message after a reload, also a message of an image alone; a click opens it large', { skip }, async () => {
  const page = await openPage(['notes.md']);
  await agyPanel(page);
  const send = async (words, reply) => {
    await pasteImage(page);
    await page.waitFor(`!!document.querySelector('${AGY} .draft .attach-chip:not([data-upload])')`);
    if (words) { await page.eval(`document.querySelector('${AGY} textarea.general-input').focus()`); await page.type(words); }
    await page.click(`${AGY} [data-action=send]`);
    await page.waitFor(`document.querySelectorAll('${AGY} .msg.assistant .reply-tools').length === ${reply}`, 15000);
    await idle(page);
  };
  await send('', 1);
  await send('with words', 2);
  await page.goto(workbench());
  await page.waitFor(`document.querySelectorAll('${AGY} .msg.user').length === 2`, 15000);
  const imgs = `[...document.querySelectorAll('${AGY} .msg')].map((m) => m.classList.contains('user') ? [m.classList.contains('image-only'), [...m.querySelectorAll('.msg-images img')].map((i) => i.naturalWidth)] : 'reply')`;
  await page.waitFor(`JSON.stringify(${imgs}) === ${q(JSON.stringify([[true, [8]], 'reply', [false, [8]], 'reply']))}`, 10000);
  await page.click(`${AGY} .msg.user.image-only .msg-images img`);
  await page.waitFor(`!!document.querySelector('.lightbox img')`);
  assert.deepEqual(page.errors, []);
});

test('Antigravity\'s file links open (update37): file:// addresses, relative and absolute paths, at the line, also after the conversation is read again; another host\'s, a file outside and a missing file say so', { skip }, async () => {
  fs.mkdirSync(path.join(repo, 'code'), { recursive: true });
  fs.writeFileSync(path.join(repo, 'code', 'long name.js'), Array.from({ length: 300 }, (_, i) => `const line${i + 1} = ${i + 1};`).join('\n'));
  const page = await openPage(['notes.md']);
  await agyPanel(page);
  await agySend(page, `[uri.js](file://${repo}/code/long%20name.js#L140-L144) [rel](<code/long name.js:60>) [abs](<${repo}/code/long name.js#L230>) [host](file://elsewhere.example/a.js) [outside](file:///etc/hostname) [gone](file://${repo}/code/gone.js)`);
  const reply = `${AGY} .msg.assistant a.file-ref`;
  await page.waitFor(`document.querySelectorAll('${reply}').length === 6`, 15000);
  await idle(page);
  const link = (label) => page.eval(`[...document.querySelectorAll('${reply}')].find((a) => a.textContent === ${q(label)}).click()`);
  const at = (n) => page.waitFor(`(() => { const s = [...document.querySelectorAll('.cm-scroller')].find((x) => x.getClientRects().length && x.textContent.includes('const line')); const r = s && s.getBoundingClientRect(); return !!r && [...document.querySelectorAll('.cm-line')].some((l) => { const b = l.getBoundingClientRect(); return l.textContent.startsWith('const line${n} ') && b.top >= r.top && b.bottom <= r.bottom; }); })()`, 8000);
  await link('uri.js'); await at(140);
  assert.match(await activeTitle(page), /long name\.js/);
  await link('rel'); await at(60);
  await page.goto(workbench());
  await page.waitFor(`document.querySelectorAll('${reply}').length === 6`, 15000);
  await link('abs'); await at(230);
  const says = async (label, re) => { await link(label); await page.waitFor(`[...document.querySelectorAll('.toast')].some((x) => ${re}.test(x.textContent))`, 5000); };
  const open = await tabTitles(page); // (tabs of earlier tests stay)
  await says('host', '/can’t be opened here: file:\\/\\/elsewhere/');
  await says('outside', '/etc\\/hostname is not a file of this repository/');
  await says('gone', '/code\\/gone\\.js does not exist/');
  assert.deepEqual(await tabTitles(page), open, 'no tab for any of them');
  assert.deepEqual(page.errors, []);
});

test('Russian in a narrow window (update33): a browser in ru-RU gets Russian; buttons, tabs and settings labels show their whole text', { skip }, async () => {
  const page = await openPage(['notes.md'], { languages: ['ru-RU', 'ru'], width: 900, height: 760 });
  await page.waitFor(`document.documentElement.lang === 'ru'`, 10000);
  // A control whose text is cut without an ellipsis of its own, or that runs out of its box.
  const clipped = () => page.eval(`(() => {
    const out = [];
    for (const el of document.querySelectorAll('button, [role=tab], label, .settings-nav a, .settings-nav button, h2, h3')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
      const cs = getComputedStyle(el);
      if (cs.textOverflow === 'ellipsis' || el.closest('[style*="ellipsis"], .tab, [role=tablist]')) continue;
      if (el.scrollWidth > el.clientWidth + 1 && cs.overflowX !== 'visible') out.push((el.textContent || '').trim().slice(0, 60));
      if (r.right > innerWidth + 1) out.push('off screen: ' + (el.textContent || '').trim().slice(0, 60));
    }
    return out;
  })()`);
  assert.deepEqual(await clipped(), [], 'workbench');
  await page.click('[data-activity=claude]');
  await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude] textarea.general-input')`);
  assert.deepEqual(await clipped(), [], 'agent panel');
  await page.click('.act.settings'); // its label is Russian here
  await page.waitFor('!!document.querySelector(".settings-cat")');
  assert.deepEqual(await clipped(), [], 'settings');
  for (const section of ['ui', 'shortcuts', 'agents', 'latex', 'login', 'notifications', 'about']) {
    await page.click(`.settings-cat[data-page="${section}"]`);
    await page.waitFor('!!document.querySelector(".settings-back")');
    await new Promise((r) => setTimeout(r, 300));
    assert.deepEqual(await clipped(), [], `settings ${section}`);
    await page.click('.settings-back');
    await page.waitFor('!!document.querySelector(".settings-cat")');
  }
  assert.deepEqual(page.errors, []);
});

test('the chat\'s own tool (update36): one icon after the model selector; Text Note quotes a dragged passage and marks a clicked point, then Pointer again; Rectangle Note pinned by right-click quotes a formula\'s TeX and stays; links still open; the document\'s tool is separate; the hints say so; a narrow running row cuts only the model text', { skip }, async () => {
  const panel = '.agent-panel[data-agent=claude]';
  fs.writeFileSync(scripts, JSON.stringify([
    { blocks: [{ type: 'text', text: 'Alpha bravo charlie delta echo foxtrot golf hotel.\n\nThe square $x^2+1$ is positive, see [other.md](other.md) for more.' }] },
    { pause: 2500, blocks: [{ type: 'text', text: 'Working slowly.' }] },
  ]));
  const page = await openPage(['notes.md']);
  await showClaudePanel(page);
  await page.click(`${panel} button[aria-label="Start a new conversation"]`);
  await sendToClaude(page, 'Say the alphabet.');
  await page.waitFor(`[...document.querySelectorAll('${panel} [data-reply-ref]')].some((e) => e.textContent.includes('foxtrot'))`, 20000);
  await idle(page);
  const btn = `${panel} .composer-row [data-action=chat-tool]`;
  // One small Pointer icon right after the model selector; the Send menu has no tools.
  assert.equal(await page.eval(`document.querySelector('${panel} .composer-row .model-picker').nextElementSibling.classList.contains('chat-tool')`), true);
  assert.equal(await page.eval(`document.querySelector('${btn}').dataset.tool`), 'normal');
  await page.eval(`document.querySelector('${panel} .split-btn .arrow').click()`);
  await page.waitFor(`!!document.querySelector('.send-menu .pop-item')`);
  assert.equal(await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].some((b) => /Pointer|Text Note|Rectangle Note/.test(b.textContent))`), false);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.send-menu')`);
  const openMenu = async () => { await page.click(btn); await page.waitFor(`document.querySelectorAll('.chat-tool-menu .tb-btn[data-tool]').length === 3`); };
  await openMenu();
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.chat-tool-menu .tb-btn[data-tool]')].map((b) => [b.dataset.tool, b.getAttribute('aria-pressed')])`), [['normal', 'true'], ['text', 'false'], ['rect', 'false']]);
  // The hints: the chat's tools act on the replies and are separate; the document's act on the document area only.
  for (const id of ['normal', 'text', 'rect']) assert.match(await page.eval(`document.querySelector('.chat-tool-menu .tb-btn[data-tool=${id}]').dataset.hint`), /\(chat\).*Separate from the document area’s tools\./);
  assert.match(await page.eval(`document.querySelector('${btn}').dataset.hint`), /Pointer \(chat\).*Separate from the document area’s tools/);
  // Text Note.
  await page.click('.chat-tool-menu .tb-btn[data-tool=text]');
  await page.waitFor(`document.querySelector('${btn}').dataset.tool === 'text' && !document.querySelector('.chat-tool-menu')`);
  assert.equal(await page.eval(`getComputedStyle(document.querySelector('${panel} [data-reply-ref]')).cursor`), 'text', await page.eval(`[...document.querySelectorAll('.messages')].map((e) => e.className).join('/') + ' ' + document.querySelector('${panel} [data-reply-ref]').closest('.messages').className`));
  const docTool = () => page.eval(`(document.querySelector('.tool-group [data-tool][aria-pressed=true]') || {}).dataset?.tool || null`);
  assert.equal(await docTool(), 'normal', 'the document keeps Pointer');
  assert.match(await page.eval(`document.querySelector('.tool-group [data-tool=text]').dataset.hint`), /Acts on the document area only; the chat has its own tools\./);
  // Where words are in the first reply paragraph.
  const wordBox = (word) => page.eval(`(() => {
    const blocks = [...document.querySelectorAll('${panel} [data-reply-ref]')];
    for (const b of blocks) {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const i = n.nodeValue.indexOf(${q(word)});
        if (i < 0) continue;
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${word.length});
        const c = r.getBoundingClientRect();
        return { l: c.left, r: c.right, t: c.top, b: c.bottom, y: (c.top + c.bottom) / 2 };
      }
    }
    return null;
  })()`);
  const markers = () => page.eval(`document.querySelectorAll('${panel} .reply-marker').length`);
  const cards = () => page.eval(`[...document.querySelectorAll('${panel} .note-card')].map((c) => c.textContent)`);
  let a = await wordBox('bravo');
  let b = await wordBox('delta');
  await page.drag(a.l + 1, a.y, b.r - 1, b.y);
  await page.waitFor(`document.querySelectorAll('${panel} .reply-marker').length === 1`);
  assert.ok((await cards()).some((c) => c.includes('bravo charlie delta')), JSON.stringify(await cards()));
  await page.waitFor(`document.querySelector('${btn}').dataset.tool === 'normal'`);
  // Text Note again: a click on plain text marks a point.
  await openMenu();
  await page.click('.chat-tool-menu .tb-btn[data-tool=text]');
  await page.waitFor(`document.querySelector('${btn}').dataset.tool === 'text'`);
  a = await wordBox('golf');
  await page.clickAt(a.l + 2, a.y);
  await page.waitFor(`document.querySelectorAll('${panel} .reply-marker').length === 2`);
  await page.waitFor(`document.querySelector('${btn}').dataset.tool === 'normal'`);
  // Right-click Rectangle Note: pinned, the icon shows the pin.
  await openMenu();
  await page.eval(`document.querySelector('.chat-tool-menu .tb-btn[data-tool=rect]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
  await page.waitFor(`document.querySelector('${btn}').dataset.tool === 'rect' && document.querySelector('${btn}').dataset.pinned === 'true' && !!document.querySelector('${btn} .chat-tool-pin')`);
  assert.equal(await docTool(), 'normal');
  // A box around the formula quotes its TeX source; the pinned tool stays.
  const f = await page.eval(`(() => { const e = [...document.querySelectorAll('${panel} [data-reply-ref] [data-tex]')].find((x) => x.dataset.tex.includes('x^2')); const c = e.getBoundingClientRect(); return { l: c.left, r: c.right, t: c.top, b: c.bottom }; })()`);
  await page.drag(f.l - 3, f.t - 3, f.r + 3, f.b + 3);
  await page.waitFor(`document.querySelectorAll('${panel} .reply-marker').length === 3`);
  assert.ok((await cards()).some((c) => c.includes('x^2+1')), JSON.stringify(await cards()));
  assert.equal(await page.eval(`document.querySelector('${btn}').dataset.tool`), 'rect');
  // A link in the reply still opens on a click.
  await page.click(`${panel} [data-reply-ref] a.file-ref[data-file-ref="other.md"]`);
  await page.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('other.md')`);
  assert.equal(await markers(), 3, 'no Note from the link click');
  // The document's tool changes without touching the chat's.
  await page.click('.tool-group [data-tool=text]');
  await page.waitFor(`(document.querySelector('.tool-group [data-tool][aria-pressed=true]') || {}).dataset?.tool === 'text'`);
  assert.equal(await page.eval(`document.querySelector('${btn}').dataset.tool`), 'rect');
  // While a reply runs in a narrow sidebar: the model text is cut with an ellipsis; the tool, Stop and Queue are whole.
  await page.eval(`document.querySelector('aside.sidebar').style.width = '300px'`);
  await sendToClaude(page, 'Work slowly.');
  await page.waitFor(`!!document.querySelector('${panel} [data-action=stop]')`);
  await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
  await page.type('Next');
  await page.waitFor(`/Queue/.test(document.querySelector('${panel} [data-action=send]').textContent)`);
  const row = await page.eval(`(() => {
    const whole = (el) => !!el && el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().width > 4;
    const m = document.querySelector('${panel} .model-btn .ellipsis');
    const rowEl = document.querySelector('${panel} .composer-row');
    const top = (el) => el.getBoundingClientRect().top;
    return { cut: m.scrollWidth > m.clientWidth, ellipsis: getComputedStyle(m).textOverflow, tool: whole(document.querySelector('${btn}')), stop: whole(document.querySelector('${panel} [data-action=stop]')), send: whole(document.querySelector('${panel} [data-action=send]')),
      oneLine: [document.querySelector('${btn}'), document.querySelector('${panel} [data-action=stop]'), document.querySelector('${panel} [data-action=send]')].every((e) => Math.abs(top(e) - top(document.querySelector('${panel} .model-btn'))) < 8), rowRight: rowEl.getBoundingClientRect().right };
  })()`);
  assert.deepEqual({ cut: row.cut, ellipsis: row.ellipsis, tool: row.tool, stop: row.stop, send: row.send }, { cut: true, ellipsis: 'ellipsis', tool: true, stop: true, send: true }, JSON.stringify(row));
  await page.eval(`(() => { const i = document.querySelector('${panel} textarea.general-input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await idle(page);
  assert.deepEqual(page.errors, []);
});

test('the chat tool picker (update37): open, a row of three square buttons like the document’s; click opens and stays, a tool click selects and closes, the icon, a click outside and Esc close; press-drag-release selects, on a pin toggles it, elsewhere changes nothing', { skip }, async () => {
  const panel = '.agent-panel[data-agent=claude]';
  const page = await openPage(['notes.md']);
  await showClaudePanel(page);
  const btn = `${panel} .composer-row [data-action=chat-tool]`;
  const rowOpen = `document.querySelectorAll('.chat-tool-menu .tb-btn[data-tool]').length === 3`;
  const tool = () => page.eval(`document.querySelector('${btn}').dataset.tool`);
  const center = (sel) => page.eval(`(() => { const r = document.querySelector(${q(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  // A new conversation, starting from Pointer, pinned (an earlier test may have left another tool).
  await page.click(`${panel} button[aria-label="Start a new conversation"]`);
  await page.click(btn);
  await page.waitFor(rowOpen);
  if ((await page.eval(`document.querySelector('.chat-tool-menu [data-pin-tool=normal]').getAttribute('aria-pressed')`)) !== 'true') await page.click('.chat-tool-menu [data-pin-tool=normal]');
  await page.waitFor(`document.querySelector('.chat-tool-menu [data-pin-tool=normal]').getAttribute('aria-pressed') === 'true'`);
  await page.click('.chat-tool-menu .tb-btn[data-tool=normal]');
  await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  // Click: opens and stays open; the row is the document's square buttons, the current one pressed.
  await page.click(btn);
  await page.waitFor(rowOpen);
  const looks = await page.eval(`(() => {
    const doc = document.querySelector('.tool-group .tb-btn[data-tool=text]').getBoundingClientRect();
    const chat = [...document.querySelectorAll('.chat-tool-menu .tb-btn[data-tool]')].map((b) => b.getBoundingClientRect());
    const tops = chat.map((r) => Math.round(r.top));
    return { same: chat.every((r) => Math.abs(r.width - doc.width) < 1 && Math.abs(r.height - doc.height) < 1), oneRow: new Set(tops).size === 1, pressed: [...document.querySelectorAll('.chat-tool-menu .tb-btn[data-tool]')].map((b) => b.getAttribute('aria-pressed')), wraps: document.querySelectorAll('.chat-tool-menu .tool-wrap > .tool-pin').length };
  })()`);
  assert.deepEqual(looks, { same: true, oneRow: true, pressed: ['true', 'false', 'false'], wraps: 3 });
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await page.eval(rowOpen), true, 'a click leaves it open');
  // The icon again closes it; so do a click outside and Esc.
  await page.click(btn);
  await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  await page.click(btn);
  await page.waitFor(rowOpen);
  await page.clickAt(5, 300);
  await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  await page.click(btn);
  await page.waitFor(rowOpen);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  assert.equal(await tool(), 'normal');
  // A tool click selects and closes.
  await page.click(btn);
  await page.waitFor(rowOpen);
  await page.click('.chat-tool-menu .tb-btn[data-tool=text]');
  await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  assert.equal(await tool(), 'text');
  // Press, drag, release: the row opens at the press, the button under the pointer is highlighted, the release selects it.
  const icon = await center(btn);
  await page.mouseDown(icon.x, icon.y);
  await page.waitFor(rowOpen);
  const rect = await center('.chat-tool-menu .tb-btn[data-tool=rect]');
  await page.mouseMove((icon.x + rect.x) / 2, (icon.y + rect.y) / 2);
  await page.mouseMove(rect.x, rect.y);
  await page.waitFor(`document.querySelector('.chat-tool-menu .tb-btn[data-tool=rect]').classList.contains('drag-over')`);
  await page.mouseUp(rect.x, rect.y);
  await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  assert.equal(await tool(), 'rect');
  assert.equal(await page.eval(`document.querySelector('${btn}').dataset.pinned || null`), null);
  // Onto a pin: toggles it. Pointer is pinned by default: released on its pin, it is unpinned and Rectangle Note stays in use.
  const pinState = async () => { await page.click(btn); await page.waitFor(rowOpen); const v = await page.eval(`document.querySelector('.chat-tool-menu [data-pin-tool=normal]').getAttribute('aria-pressed')`); await page.key('Escape', 'Escape', 27); await page.waitFor(`!document.querySelector('.chat-tool-menu')`); return v; };
  assert.equal(await pinState(), 'true', 'Pointer is pinned by default');
  const dragToPin = async () => {
    await page.mouseDown(icon.x, icon.y);
    await page.waitFor(rowOpen);
    const normal = await center('.chat-tool-menu .tb-btn[data-tool=normal]');
    await page.mouseMove(normal.x, normal.y);
    // Over a button its pin shows, in the corner, as on the document's.
    await page.waitFor(`!!document.querySelector('.chat-tool-menu .tool-wrap.hot [data-pin-tool=normal]') && document.querySelector('.chat-tool-menu [data-pin-tool=normal]').getBoundingClientRect().width > 0`);
    const pin = await center('.chat-tool-menu [data-pin-tool=normal]');
    await page.mouseMove(pin.x, pin.y);
    await page.waitFor(`document.querySelector('.chat-tool-menu [data-pin-tool=normal]').classList.contains('drag-over')`);
    await page.mouseUp(pin.x, pin.y);
    await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  };
  await dragToPin();
  assert.equal(await tool(), 'rect');
  assert.equal(await pinState(), 'false', 'unpinned');
  // Again: pinned, and Pointer is selected with it (as the pin's click does).
  await dragToPin();
  assert.equal(await pinState(), 'true');
  assert.equal(await tool(), 'normal');
  await page.click(btn);
  await page.waitFor(rowOpen);
  await page.click('.chat-tool-menu .tb-btn[data-tool=rect]');
  await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  // Released anywhere else: closed, no change.
  await page.mouseDown(icon.x, icon.y);
  await page.waitFor(rowOpen);
  await page.mouseMove(icon.x - 60, icon.y - 140);
  await page.mouseUp(icon.x - 60, icon.y - 140);
  await page.waitFor(`!document.querySelector('.chat-tool-menu')`);
  assert.equal(await tool(), 'rect');
  assert.deepEqual(page.errors, []);
});

test('Antigravity replies stay after each turn (update36): three messages, every earlier reply still there when each ends and after a reload; history search finds the last one', { skip }, async () => {
  const page = await openPage(['notes.md']);
  const panel = '.agent-panel[data-agent=antigravity]';
  if (!(await page.eval(`!!document.querySelector('${panel}')`))) await page.click('[data-activity=antigravity]');
  await page.waitFor(`!!document.querySelector('${panel} textarea.general-input')`);
  await page.click(`${panel} button[aria-label="Start a new conversation"]`);
  await page.waitFor(`!document.querySelector('${panel} .messages .msg')`);
  const words = ['Kestrel first', 'Heron second', 'Plover third'];
  const shown = (w) => `(document.querySelector('${panel} .messages')?.textContent || '').includes('Antigravity reply to: ${w}')`;
  for (const [i, w] of words.entries()) {
    await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
    await page.type(w);
    await page.click(`${panel} [data-action=send]`);
    await page.waitFor(shown(w), 15000);
    await page.waitFor(`!document.querySelector('${panel} .running-line')`, 20000);
    // The chat reloads its latest messages when the turn ends: give it time to replace the live view.
    await new Promise((r) => setTimeout(r, 1500));
    for (const e of words.slice(0, i + 1)) assert.ok(await page.eval(shown(e)), `after turn ${i + 1}: ${e}`);
  }
  await page.goto(workbench());
  await page.waitFor(`!!document.querySelector('${panel} .messages')`, 15000);
  await page.waitFor(words.map(shown).join(' && '), 15000);
  const id = await page.eval(`document.querySelector('${panel} [data-conv-tab][aria-selected=true]')?.dataset.convTab`);
  const r = await (await fetch(`${base}/api/agents/session/search?agent=antigravity&id=${encodeURIComponent(id)}&q=${encodeURIComponent('Plover third')}`)).json();
  // A match in the last reply (the latest message of the conversation).
  const last = Math.max(...r.matches.map((m) => m.seq));
  assert.ok(r.matches.some((m) => m.seq === last && /^agy-a/.test(m.id)), JSON.stringify(r).slice(0, 300));
  assert.deepEqual(page.errors, []);
});

test('links in the chat (update36): Option-drag across a file link selects and opens nothing; Option-click opens nothing; a drag inside a link selects and opens nothing; a plain click opens it', { skip }, async () => {
  const panel = '.agent-panel[data-agent=claude]';
  fs.writeFileSync(scripts, JSON.stringify([{ blocks: [{ type: 'text', text: 'Before the link, see [third.md](third.md) here, after the link.' }] }]));
  const page = await openPage(['notes.md']);
  await showClaudePanel(page);
  await page.click(`${panel} button[aria-label="Start a new conversation"]`);
  await sendToClaude(page, 'Point at a file.');
  const link = `${panel} [data-reply-ref] a.file-ref[data-file-ref="third.md"]`;
  await page.waitFor(`!!document.querySelector('${link}')`, 20000);
  await idle(page);
  await new Promise((r) => setTimeout(r, 1500)); // the chat replaces its live view with the history once the turn ends
  const box = await page.eval(`(() => { const r = document.querySelector('${link}').getBoundingClientRect(); return { l: r.left, r: r.right, y: (r.top + r.bottom) / 2 }; })()`);
  const selected = () => page.eval('String(window.getSelection())');
  // (Its tab may be there from an earlier test: opened, it is the active one.)
  const opened = async () => (await activeTitle(page)).includes('third.md');
  const pause = () => new Promise((r) => setTimeout(r, 700));
  // Option-drag from the text before the link to the text after it.
  await page.drag(box.l - 30, box.y, box.r + 25, box.y, 8, { modifiers: 1 });
  await pause();
  assert.match(await selected(), /third\.md/);
  assert.equal(await opened(), false, 'Option-drag opens nothing');
  // Option-click on the link.
  await page.clickAt((box.l + box.r) / 2, box.y, { modifiers: 1 });
  await pause();
  assert.equal(await opened(), false, 'Option-click opens nothing');
  // A drag that starts and ends inside the link.
  await page.drag(box.l + 2, box.y, box.r - 2, box.y);
  await pause();
  assert.ok((await selected()).length >= 3, `selected: ${await selected()}`);
  assert.equal(await opened(), false, 'a drag inside the link opens nothing');
  // A plain click opens it.
  await page.clickAt((box.l + box.r) / 2, box.y);
  await page.waitFor(`(document.querySelector('[role=tab][data-tab-id][aria-selected=true]') || {}).textContent?.includes('third.md')`);
  assert.deepEqual(page.errors, []);
});

test('a draft sent directly or by steering leaves the saved drafts on the server (update36): the project opened again before the page could release it shows no sent Note', { skip }, async () => {
  const { randomUUID } = await import('node:crypto');
  const put = (p, body) => fetch(`${base}${p}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  // A page took the draft out of its strip to send it (its Note and prompt are saved), then went away.
  const sending = (text) => {
    const d = randomUUID(); const empty = randomUUID(); const note = randomUUID(); const prompt = randomUUID();
    return { d, store: { v: 2, order: [empty], active: empty, drafts: { [d]: { members: [{ uuid: note, type: 'note' }, { uuid: prompt, type: 'prompt' }] }, [empty]: { members: [] } },
      elements: { [note]: { type: 'note', id: note, doc: 'md:notes.md', kind: 'text', quote: 'Second paragraph', comment: 'Why?', num: 1 }, [prompt]: { type: 'prompt', text } } } };
  };
  const reopened = async () => (await (await post('/api/repo/open', { repo })).json()).workspace.draftStore;
  const comesBack = (store, d) => !!store && !!store.drafts[d] && store.order.includes(d);
  // Sent directly.
  fs.writeFileSync(scripts, JSON.stringify([{ pause: 4000, blocks: [{ type: 'text', text: 'Slow answer.' }, { type: 'text', text: 'Still going.' }] }, { blocks: [{ type: 'text', text: 'Steered.' }] }]));
  const a = sending('Direct send with a Note.');
  assert.ok((await put('/api/repo/workspace', { repo, workspace: { draftStore: a.store } })).ok);
  const r = await post('/api/agents/send', { repo, agent: 'claude', draftId: a.d, settings: {} });
  assert.ok(r.ok, `send: ${r.status} ${await r.clone().text()}`);
  // The running reply's conversation id (known once Claude Code starts).
  let sessionId = (await r.json()).sessionId;
  for (let i = 0; i < 50 && !sessionId; i++) {
    const run = (await (await fetch(`${base}/api/agents/running?repo=${encodeURIComponent(repo)}`)).json()).running.find((x) => x.agent === 'claude' && x.sessionId);
    if (run) sessionId = run.sessionId; else await new Promise((res) => setTimeout(res, 100));
  }
  assert.ok(sessionId, 'the conversation id');
  const s1 = await reopened();
  assert.equal(comesBack(s1, a.d), false, 'the sent draft stays out of the composer');
  // A stale page saving its old store cannot bring it back either.
  await put('/api/repo/workspace', { repo, workspace: { draftStore: a.store } });
  assert.equal(comesBack(await reopened(), a.d), false, 'nor after a stale save');
  // Steered into the running reply.
  const b = sending('A steering message with a Note.');
  await put('/api/repo/workspace', { repo, workspace: { draftStore: b.store } });
  const st = await post('/api/agents/steer', { repo, agent: 'claude', sessionId, draftId: b.d, clientId: 'steer-1' });
  assert.ok(st.ok, `steer: ${st.status} ${await st.clone().text()}`);
  assert.equal(comesBack(await reopened(), b.d), false, 'the steered draft stays out of the composer');
  await new Promise((res) => setTimeout(res, 8000)); // the turn ends before the next test
});
