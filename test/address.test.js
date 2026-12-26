// The page's address, Back and Forward, and switching repositories
// (update39 §11): in a real browser on a real server, computer and phone.
// The addresses themselves are in links.test.js.
import './fixtures/pageaddress.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, paperSkip, sleep, q } from './fixtures/workbench.mjs';
import { startSite } from './fixtures/site.mjs';
import { pageUrl } from './fixtures/browser.mjs';
import { paste, IMAGES } from './fixtures/images.mjs';
import { historyStep } from '../web/places.js';

const LINES = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\n');
const doc = (body) => `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`;
const pages = (n) => Array.from({ length: n }, (_, i) => `${Array.from({ length: 30 }, (_x, k) => `Paragraph ${k + 1} on a page of its own, the one with the number ${i + 1}.`).join('\n\n')}\\newpage`).join('\n');
const FILES = {
  'a.md': '# A\n\nSome words.\n', 'b.txt': LINES, 'c.py': LINES.replace(/line/g, '# l'), 'notes/a:L12': 'a name like a line\n',
  'one.tex': doc(`One\n\\input{shared}\n${pages(5)}`), 'two.tex': doc('Two\n\\input{shared}'), 'shared.tex': 'Shared by both.\n',
  'main.tex': doc('The first one.'), '.gitignore': 'build/\n',
};

let wb = null;
let other = null; // a second repository, which has a main.tex too
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: FILES });
  other = path.join(wb.tmp, 'more', 'the other');
  fs.mkdirSync(other, { recursive: true });
  execFileSync('git', ['init', '-q', other]);
  fs.writeFileSync(path.join(other, 'main.tex'), doc('The other one.'));
  fs.writeFileSync(path.join(other, 'z.md'), '# Z\n\nOf the other repository.\n');
});
after(async () => { if (wb) await wb.close(); });
afterEach(async (t) => {
  if (!wb) return;
  if (process.env.SHOTS && !t.passed) for (const [i, p] of wb.pages.entries()) fs.writeFileSync(`${process.env.SHOTS}/failed-${t.name.slice(0, 14).replace(/\W/g, '')}-${i}.png`, await p.screenshot().catch(() => ''));
  await wb.reset();
  await wb.post('/api/repo/workspace/patch', { repo: other, patch: { draftStore: null, tabs: [], activeTabId: null, docSplit: null, conversations: null, activity: 'files' } });
  for (const [f, text] of Object.entries(FILES)) wb.write(f, text);
  wb.script();
});

// In every page: how often it loaded, its live connections, and answers that can be held back.
const INIT = `
  window.vis = (s) => [...document.querySelectorAll(s)].find((x) => x.offsetParent) || null;
  if (window === top) sessionStorage.loads = Number(sessionStorage.loads || 0) + 1;
  window.sockets = 0;
  window.WebSocket = class extends WebSocket { constructor(...a) { super(...a); if (/\\/ws$/.test(String(a[0]))) window.sockets += 1; } };
  window.hold = null; // { url, body, release }: the answer to such a request waits for release()
  const real = window.fetch;
  window.fetch = async (u, o) => {
    const r = await real(u, o);
    const h = window.hold;
    if (h && String(u).includes(h.url) && String((o && o.body) || '').includes(h.body || '')) { window.hold = null; await new Promise((go) => { h.release = go; window.held = h; }); }
    return r;
  };`;
const open = (file, opts = {}) => wb.open(file, { ...opts, init: `${INIT}${opts.init || ''}` });
/** Whether the page is still the one that was opened, on its one connection. */
const unbroken = async (page) => assert.deepEqual(await page.eval('[Number(sessionStorage.loads), window.sockets]'), [1, 1], 'no reload, one WebSocket');

const TAB = `document.querySelector('[role=tab][data-tab-id][aria-selected=true]')`;
const shown = (page) => page.eval(`(${TAB} || document.querySelector('.m-title') || {}).textContent || null`);
const isShown = (page, name) => page.waitFor(`((${TAB} || document.querySelector('.m-title') || {}).textContent || '').includes(${q(name)})`);
const address = async (page) => decodeURIComponent(await page.eval('location.hash')).replace(/^#\/project(\/\/)?/, '$1');
const at = (page, hash) => page.waitFor(`decodeURIComponent(location.hash) === ${q(hash)}`);
const inProject = (page, file) => at(page, `#/project${file ? `//${file}` : ''}`);
const length = (page) => page.eval('history.length');
const go = (page, dir) => page.eval(`history.${dir}()`);
/** Type another address over the page's own: only what follows # differs. */
const type = (page, hash) => page.eval(`void (location.hash = ${q(hash)})`);
const line = (page) => page.eval(`Number(vis('.cm-activeLineGutter')?.textContent || 0)`);
const isLine = (page, n) => page.waitFor(`Number(vis('.cm-activeLineGutter')?.textContent) === ${n}`);
const top = (page) => page.eval(`vis('.cm-scroller').scrollTop`);
const closeTab = (page, name) => page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes(${q(name)})).dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }))`);
const tabNames = (page) => page.eval(`[...document.querySelectorAll('[role=tab][data-tab-id]')].map((e) => e.textContent.trim())`);
const toasts = (page) => page.eval(`[...document.querySelectorAll('.toast')].map((e) => e.textContent).join(' | ')`);
const clean = (page) => assert.deepEqual(page.errors, []);

test('which change of what is shown is a place of its own', () => {
  const P = (x) => ({ repo: '/r', tab: 't1', type: 'text', path: 'a', file: 'a', ...x });
  const paper = (x) => P({ tab: 'p', type: 'paper', path: 'm.tex', src: 'm.tex', kind: 'pdf', file: 'm.pdf', ...x });
  const steps = [
    [null, P(), 'replace'], [P(), P(), 'none'],
    [P(), P({ tab: 't2', path: 'b', file: 'b' }), 'push'], [P(), { repo: '/q' }, 'push'], [P(), {}, 'push'], [{}, { folder: '/x' }, 'push'], [{ repo: '/r' }, P(), 'push'],
    [P(), P({ tab: 't9' }), 'replace'], [P(), P({ path: 'new name', file: 'new name' }), 'replace'],
    [paper(), paper({ kind: 'src', file: 'm.tex' }), 'replace'], [paper({ kind: 'src', file: 'm.tex' }), paper({ kind: 'src', src: 's.tex', file: 's.tex' }), 'push'],
  ];
  for (const [a, b, how] of steps) assert.equal(historyStep(a, b, a && a.tab ? [a.tab] : []), how, JSON.stringify([a, b]));
  assert.equal(historyStep(P(), P({ tab: 't2', path: 'b', file: 'b' }), ['t1', 't2']), 'replace', 'the other half of a side-by-side view');
});

test('three files: the address names each, one entry each; Back and Forward show them where they were read, a closed tab opens again; a reload and the copied address lead there; the page never reloads by itself', { skip, timeout: 90000 }, async () => {
  const page = await open('a.md');
  await inProject(page, 'a.md');
  const n = await length(page);
  await wb.file(page, 'b.txt');
  await inProject(page, 'b.txt');
  await page.waitFor(`!!vis('.cm-scroller')`);
  await page.eval(`vis('.cm-scroller').scrollTop = 3000`);
  await sleep(200); // (measured, and drawn)
  const read = await top(page);
  await wb.file(page, 'c.py');
  await inProject(page, 'c.py');
  assert.equal(await length(page), n + 2);
  // The file shown again, a panel, a chat and Settings: none.
  await wb.file(page, 'c.py');
  await wb.claude(page);
  await page.click('[data-activity=files]');
  await sleep(200);
  assert.equal(await length(page), n + 2);
  await closeTab(page, 'b.txt');
  await page.waitFor(`![...document.querySelectorAll('[role=tab][data-tab-id]')].some((e) => e.textContent.includes('b.txt'))`);
  await go(page, 'back');
  await isShown(page, 'b.txt');
  await inProject(page, 'b.txt');
  await page.waitFor(`Math.abs(vis('.cm-scroller').scrollTop - ${read}) < 30`);
  await go(page, 'back');
  await isShown(page, 'a.md');
  await go(page, 'forward'); await isShown(page, 'b.txt');
  await go(page, 'forward'); await isShown(page, 'c.py');
  await inProject(page, 'c.py');
  assert.equal(await length(page), n + 2);
  // A tab clicked is a place too; what was ahead is gone.
  await go(page, 'back'); await isShown(page, 'b.txt');
  await wb.tab(page, 'a.md');
  await inProject(page, 'a.md');
  await go(page, 'back'); await isShown(page, 'b.txt');
  await unbroken(page);
  await page.reload();
  await isShown(page, 'b.txt');
  await inProject(page, 'b.txt');
  await page.waitFor(`Math.abs(vis('.cm-scroller').scrollTop - ${read}) < 30`);
  await go(page, 'forward'); await isShown(page, 'a.md');
  await go(page, 'back'); await isShown(page, 'b.txt');
  const copy = await wb.browser.newPage(await page.eval('location.href'), { init: INIT });
  wb.pages.push(copy);
  await isShown(copy, 'b.txt');
  await inProject(copy, 'b.txt');
  clean(page); clean(copy);
});

test('a line, a range, a column and a page of a link are gone to once: then the address names the file; past the end is the last one; a file with such a name is a file; scrolling and the cursor change nothing', { skip, timeout: 90000 }, async () => {
  const page = await open('a.md');
  const n = await length(page);
  await type(page, '#/project//b.txt:L128');
  await isShown(page, 'b.txt');
  await isLine(page, 128);
  await inProject(page, 'b.txt');
  assert.equal(await length(page), n + 1);
  await page.eval(`vis('.cm-scroller').scrollTop = 0`);
  await sleep(300);
  assert.equal(await address(page), '//b.txt');
  await type(page, '#/project//b.txt:L214-218');
  await isLine(page, 214);
  assert.equal(await page.eval(`document.querySelectorAll('.cm-flash-line').length`), 5, 'its lines are marked for a moment');
  await type(page, '#/project//b.txt:L30:4');
  await isLine(page, 30);
  await page.eval(`vis('.cm-content').focus()`);
  await page.waitFor(`getSelection().anchorOffset === 3`); // before its fourth character
  await type(page, '#/project//b.txt:L9999');
  await isLine(page, 400);
  await inProject(page, 'b.txt');
  // The same file each time: Back leads to the file before it.
  await go(page, 'back');
  await isShown(page, 'a.md');
  await type(page, `#/project//notes/${encodeURIComponent('a:L12')}`);
  await isShown(page, 'a:L12');
  await inProject(page, 'notes/a:L12');
  assert.equal(await page.eval('location.hash'), '#/project//notes/a%3AL12');
  await unbroken(page);
  clean(page);
});

test('an address typed by hand: a folder, a missing file, one outside, a missing repository, no address at all; Back to what was shown; the old form opens the repository list', { skip, timeout: 90000 }, async () => {
  const page = await open('a.md');
  await type(page, '#/project//notes');
  await page.waitFor(`document.querySelector('.tree-row.sel-dir')?.dataset.path === 'notes'`);
  assert.equal(await shown(page), 'a.md');
  await type(page, '#/project//gone/x.tex');
  await page.waitFor(`document.querySelector('.missing-file')?.textContent.includes('gone/x.tex')`);
  await inProject(page, 'a.md');
  await type(page, '#/project//../../etc/passwd');
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => /relative to the repository/.test(e.textContent))`);
  await type(page, '#/nowhere/at/all');
  await page.waitFor(`document.querySelectorAll('.toast.error').length > 1`);
  assert.match(await toasts(page), /nowhere\/at\/all/);
  assert.equal(await shown(page), 'a.md', 'the open one stays');
  await inProject(page, 'a.md');
  await type(page, '#some-heading');
  await sleep(300);
  await inProject(page, 'a.md');
  assert.equal(await shown(page), 'a.md');
  // The repository list by its address, and back.
  await type(page, '#/');
  await page.waitFor(`!!document.querySelector('.home-browser')`);
  assert.equal(await page.eval('location.href'), `${wb.base}/`);
  await go(page, 'back');
  await isShown(page, 'a.md');
  await unbroken(page);
  for (const url of [`${wb.base}/?repo=project&file=a.md`, `${wb.base}/?repo=${encodeURIComponent(wb.repo)}`]) {
    const old = await wb.browser.newPage(url, {});
    wb.pages.push(old);
    await old.waitFor(`!!document.querySelector('.home-browser')`);
    await sleep(500);
    assert.equal(await old.eval('location.href'), `${wb.base}/`);
    clean(old);
  }
  // One that can't be opened, in a new window: the list, with why.
  const lost = await wb.browser.newPage(`${wb.base}/#/nowhere//a.md`, {});
  wb.pages.push(lost);
  await lost.waitFor(`document.querySelector('.deep-link-error')?.textContent.includes('nowhere')`);
  clean(page); clean(lost);
});

test('a file two papers include comes back in the paper it was shown in; the PDF and the source of a tab are one place, the address names the side; a page of a PDF', { skip: paperSkip, timeout: 180000 }, async () => {
  await wb.build('one.tex'); await wb.build('two.tex');
  const page = await open('a.md');
  const view = (v) => page.click(`.toolbar [data-view=${v}]`);
  const inSource = (root, text) => page.waitFor(`(${TAB}?.textContent || '').includes(${q(root)}) && (vis('.tex-pane')?.textContent || '').includes(${q(text)})`);
  await wb.file(page, 'one.tex');
  await inProject(page, 'one.pdf');
  const n = await length(page);
  // PDF, split and source: the side in front, no entry.
  await view('tex'); await inProject(page, 'one.tex');
  await view('split');
  await page.waitFor(`vis('.pdf-pane') && vis('.tex-pane .cm-content') && vis('.pager')?.textContent.includes('5')`);
  await page.click('.pdf-pane'); await inProject(page, 'one.pdf');
  await page.click('.tex-pane .cm-content'); await inProject(page, 'one.tex');
  await view('pdf'); await inProject(page, 'one.pdf');
  assert.equal(await length(page), n);
  await go(page, 'back'); await isShown(page, 'a.md');
  await go(page, 'forward'); await isShown(page, 'one.tex');
  // The shared file in one paper, then in the other: each is a place.
  const file = (name) => page.eval(`(() => { const e = vis('.tex-pane .file-select'); e.value = ${q(name)}; e.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  const shared = async (root) => {
    await page.waitFor(`(${TAB}?.textContent || '').includes(${q(root)}) && (vis('.tex-pane .cm-content')?.textContent || '').includes('Shared by both')`);
    await inProject(page, 'shared.tex');
  };
  await view('tex');
  await page.waitFor(`!!vis('.tex-pane .file-select')`);
  await file('shared.tex'); await shared('one.tex');
  await wb.file(page, 'two.tex');
  await view('tex');
  await page.waitFor(`!!vis('.tex-pane .file-select')`);
  await file('shared.tex'); await shared('two.tex');
  await go(page, 'back');
  await page.waitFor(`(${TAB}?.textContent || '').includes('two.tex') && (vis('.tex-pane .cm-content')?.textContent || '').includes('Two')`);
  await go(page, 'back'); await shared('one.tex');
  // Also when that paper was closed meanwhile.
  await go(page, 'forward'); await isShown(page, 'two.tex');
  await closeTab(page, 'one.tex');
  await page.waitFor(`document.querySelectorAll('[role=tab][data-tab-id]').length === 2`);
  await go(page, 'back'); await shared('one.tex');
  assert.deepEqual((await tabNames(page)).map((x) => x.replace(/[^\w.]/g, '')).sort(), ['a.md', 'one.tex', 'two.tex']);
  // A page of the PDF, also past the last one; and Copy link to this page.
  const pageShown = (k) => page.waitFor(`vis('.pager input')?.value === '${k}'`);
  await type(page, '#/project//one.pdf:P3'); await isShown(page, 'one.tex'); await pageShown(3);
  await inProject(page, 'one.pdf');
  await type(page, '#/project//one.pdf:P99'); await pageShown(5);
  await copies(page);
  await fileMenu(page, 'copy-page-link');
  assert.deepEqual(await page.eval('window.__copied'), [`${wb.base}/#/project//one.pdf:P5`]);
  await unbroken(page);
  clean(page);
});

const copies = (page) => page.eval(`void (() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.__copied.push(x); } } }); })()`);
/** An item of the document's … menu. */
async function fileMenu(page, action) {
  await page.waitFor(`!!vis('.toolbar .menu-toggle')`);
  await page.eval(`vis('.toolbar .menu-toggle').click()`);
  await page.waitFor(`!!document.querySelector('.menu [data-action=${action}]')`);
  await page.click(`.menu [data-action=${action}]`);
  await page.waitFor(`!document.querySelector('.menu')`);
}

test('Copy link to this line names the cursor\'s line; the address keeps only the file', { skip, timeout: 60000 }, async () => {
  const page = await open('b.txt');
  await type(page, '#/project//b.txt:L77'); await isLine(page, 77);
  await copies(page);
  // A text file: in the tree's menu.
  for (const label of ['Copy link to this line', 'Copy direct link']) {
    await page.click(`.tree-row[data-path="b.txt"]`, { button: 'right' });
    await page.waitFor(`[...document.querySelectorAll('.menu *')].some((e) => e.textContent === ${q(label)})`);
    await page.eval(`[...document.querySelectorAll('.menu [role=menuitem], .menu button')].find((e) => e.textContent.trim() === ${q(label)}).click()`);
  }
  assert.deepEqual(await page.eval('window.__copied'), [`${wb.base}/#/project//b.txt:L77`, `${wb.base}/#/project//b.txt`]);
  await inProject(page, 'b.txt');
  // A document with a … menu: there.
  await type(page, '#/project//main.tex:L3'); await isShown(page, 'main.tex'); await isLine(page, 3);
  await page.eval('window.__copied.length = 0');
  await fileMenu(page, 'copy-line-link');
  assert.deepEqual(await page.eval('window.__copied'), [`${wb.base}/#/project//main.tex:L3`]);
  clean(page);
});

// ---- Several repositories.

const OTHER = '#/more/the other';
const inOther = (page, file) => at(page, `${OTHER}${file ? `//${file}` : ''}`);

test('two repositories that both have main.tex, one building with an agent replying: Back and Forward between them, nothing of one shows in the other, both finish', { skip: paperSkip, timeout: 180000 }, async (t) => {
  t.after(() => fs.rmSync(path.join(wb.repo, '.latexmkrc'), { force: true }));
  wb.write('.latexmkrc', 'sleep 4;\n1;\n');
  const page = await open('main.tex');
  wb.script({ blocks: [{ type: 'sleep', ms: 5000 }, { type: 'text', text: 'Reply in the first repository.' }] });
  await wb.ask(page, 'Question in the first repository');
  await page.waitFor(`!!document.querySelector('.agent-panel .running-line')`);
  wb.write('main.tex', doc('The first one. \\undefinedcommandhere'));
  wb.post('/api/paper/build', { repo: wb.repo, root: 'main.tex' }).catch(() => {});
  await page.waitFor(`!!document.querySelector('.build-pending.building')`);
  await type(page, `${OTHER}//main.tex`);
  await inOther(page).catch(() => {});
  await isShown(page, 'main.tex');
  await page.waitFor(`vis('.pdf-pane canvas') || vis('.tex-pane .cm-content')`, 60000);
  assert.ok(!(await page.eval(`document.querySelector('.agent-panel')?.textContent || ''`)).includes('first repository'));
  await wb.until(async () => { const s = await wb.status('main.tex'); return s.state !== 'building' && s.ok === false; }, 60000, 'the first build');
  await wb.until(() => fs.existsSync(path.join(wb.tmp, 'claude/projects')) && execFileSync('grep', ['-rlc', 'Reply in the first repository.', path.join(wb.tmp, 'claude/projects')], { encoding: 'utf8' }), 30000, 'the reply').catch(() => {});
  await wb.until(async () => { const s = (await wb.get('/api/paper/status', { repo: other, root: 'main.tex' })).status; return s.state !== 'building' && s.ok; }, 60000, 'the second build');
  await sleep(1500);
  assert.equal(await page.eval(`document.querySelectorAll('[data-build-errors]').length`), 0, 'the errors of the other main.tex');
  assert.ok(!(await page.eval('document.body.textContent')).includes('first repository'));
  await go(page, 'back');
  await isShown(page, 'main.tex');
  await page.waitFor(`!!document.querySelector('[data-build-errors]')`);
  await page.waitFor(`document.querySelector('.agent-panel')?.textContent.includes('Reply in the first repository.')`);
  await go(page, 'forward');
  await page.waitFor(`decodeURIComponent(location.hash).startsWith('${OTHER}//main') && !document.querySelector('[data-build-errors]')`);
  await unbroken(page);
  clean(page);
});

test('switching quickly: the last choice is shown, whatever answers late; one that cannot be opened leaves the open one', { skip, timeout: 90000 }, async () => {
  const page = await open('a.md');
  await type(page, `${OTHER}//z.md`); await isShown(page, 'z.md');
  // Its answer comes last.
  await page.eval(`void (window.hold = { url: '/api/repo/open', body: 'project' })`);
  await type(page, '#/project//b.txt');
  await page.waitFor('!!window.held');
  await type(page, `${OTHER}//z.md`);
  await sleep(300);
  await page.eval('window.held.release()');
  await sleep(700);
  assert.equal(await shown(page), 'z.md'); await inOther(page, 'z.md');
  assert.deepEqual(await tabNames(page), ['z.md']);
  // A paper opened just before leaving: it doesn't open in the other one.
  await page.eval(`void (window.held = null, window.hold = { url: '/api/paper/open', body: 'the other' })`);
  await type(page, `${OTHER}//main.tex`);
  await page.waitFor('!!window.held');
  await type(page, '#/project//c.py'); await isShown(page, 'c.py');
  const tabs = await tabNames(page);
  await page.eval('window.held.release()');
  await sleep(500);
  assert.deepEqual(await tabNames(page), tabs); assert.equal(await shown(page), 'c.py');
  for (const h of [`${OTHER}//z.md`, '#/project//a.md', OTHER, '#/', '#/project', `${OTHER}//z.md`, '#/project//b.txt']) { await type(page, h); await sleep(15); }
  await isShown(page, 'b.txt'); await inProject(page, 'b.txt');
  await sleep(600);
  assert.equal(await shown(page), 'b.txt'); await inProject(page, 'b.txt');
  // Can't be opened: why, and nothing else changes.
  await type(page, '#/more/missing');
  await page.waitFor(`[...document.querySelectorAll('.toast.error')].some((e) => e.textContent.includes('more/missing'))`);
  assert.equal(await shown(page), 'b.txt'); await inProject(page, 'b.txt');
  await unbroken(page);
  clean(page);
});

test('an agent\'s icon pressed while a link\'s repository is on its way (a slow connection): the agent there, not in the folder; when it can\'t be opened, in the folder as ever', { skip, timeout: 90000 }, async () => {
  const icon = `[data-activity=claude]`;
  const page = await wb.open('a.md', { init: `{ const real = window.fetch; window.fetch = async (u, o) => { if (sessionStorage.slow && String(u).includes(sessionStorage.slow)) { window.asked = 1; await new Promise((r) => { window.letGo = r; }); } return real(u, o); }; }` });
  /** Follow a link, and press the icon before the answer is there. */
  const press = async (what, url) => {
    await page.eval(`sessionStorage.slow = ${q(what)}`);
    await page.goto(url);
    await page.waitFor(`window.asked === 1 && !!document.querySelector('${icon}:not([disabled])')`);
    await page.eval(`delete sessionStorage.slow`);
    await page.click(icon);
    await sleep(400);
    await page.eval('letGo()');
  };
  for (const [what, file] of [['/api/fs/resolve', 'b.txt'], ['/api/repo/open', 'c.py']]) {
    await page.click('[data-activity=files]');
    await sleep(700); // (saved)
    await press(what, wb.url(file));
    await isShown(page, file);
    await inProject(page, file);
    await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude]') && document.querySelector('${icon}').getAttribute('aria-selected') === 'true'`);
  }
  await press('/api/fs/resolve', `${wb.base}/#/gone`);
  await page.waitFor(`document.body.textContent.includes('gone')`);
  assert.equal(await page.eval(`!!document.querySelector('.agent-panel')`), false);
  await page.click(icon);
  await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude]')`);
  clean(page);
});

test('leaving with unsaved edits saves them where they belong; when that fails it asks, and staying keeps them', { skip, timeout: 90000 }, async () => {
  let failing = false;
  const page = await open('b.txt', { intercept: (url, method) => (failing && method === 'PUT' && /\/api\/repo\/file/.test(url) ? { status: 500, headers: { 'content-type': 'application/json' }, body: '{"error":"The disk is full."}' } : null) });
  const edit = async (text) => { await page.waitFor(`!!vis('.cm-content')`); await page.eval(`vis('.cm-content').focus()`); await page.type(text); };
  await edit('FIRST ');
  await type(page, `${OTHER}//z.md`); await isShown(page, 'z.md');
  assert.ok(wb.read('b.txt').startsWith('FIRST line 1'));
  assert.ok(!fs.existsSync(path.join(other, 'b.txt')));
  await go(page, 'back'); await isShown(page, 'b.txt');
  failing = true;
  await edit('SECOND ');
  const dialog = `document.querySelector('.modal')?.textContent || ''`;
  await go(page, 'forward');
  await page.waitFor(`(${dialog}).includes('b.txt') && (${dialog}).includes('Leave without saving')`);
  assert.equal(await shown(page), 'b.txt');
  await page.eval(`[...document.querySelectorAll('.modal button')].find((e) => e.textContent === 'Cancel').click()`);
  await sleep(300);
  assert.equal(await shown(page), 'b.txt'); await inProject(page, 'b.txt');
  assert.match(await page.eval(`vis('.cm-content').textContent`), /SECOND/);
  await type(page, OTHER);
  await page.waitFor(`(${dialog}).includes('Leave without saving')`);
  await page.eval(`[...document.querySelectorAll('.modal button')].find((e) => e.textContent.trim() === 'Leave without saving').click()`);
  await page.waitFor(`location.hash.startsWith('#/more')`);
  failing = false;
  await sleep(500);
  assert.ok(!wb.read('b.txt').includes('SECOND'));
  clean(page);
});

test('images on their way finish in their repository; a terminal runs on in each and shows again', { skip, timeout: 90000 }, async () => {
  const page = await open('a.md');
  await wb.claude(page);
  await page.network({ up: 40000 });
  await page.eval(`document.querySelector('.agent-panel textarea.general-input').focus()`);
  await paste(page, '.agent-panel textarea.general-input', [['one.png', 70, IMAGES.red]]);
  await page.waitFor(`document.querySelectorAll('.attach-chips .upload-thumb, .attach-chips .attach-chip').length === 1`);
  await type(page, `${OTHER}//z.md`); await isShown(page, 'z.md');
  assert.equal(await page.eval(`document.querySelectorAll('.attach-chips .upload-thumb, .attach-chips .attach-chip').length`), 0);
  await sleep(3000);
  await page.network({});
  await go(page, 'back'); await isShown(page, 'a.md');
  await wb.claude(page);
  await page.waitFor(`document.querySelectorAll('.attach-chips .attach-chip').length === 1 && !document.querySelector('.attach-chips .upload-bar')`);
  await page.waitFor(`document.querySelector('.attach-chips .attach-chip img')?.naturalWidth > 0`);

  const rows = `[...document.querySelectorAll('.terminal-host:not([hidden]) .xterm-rows > div')].map((e) => e.textContent).join('\\n')`;
  const run = async (text) => { await page.eval(`document.querySelector('.terminal-host:not([hidden]) .xterm-helper-textarea').focus()`); await page.type(text); await page.key('Enter', 'Enter', 13); };
  await page.click('[data-activity=terminal]');
  await page.waitFor(`document.querySelectorAll('.terminal-host .xterm-rows').length === 1`);
  await sleep(500);
  await run('KEPT=first; echo "$KEPT $PWD" | tr a-z A-Z; cat');
  await page.waitFor(`(${rows}).includes('FIRST ${wb.repo.toUpperCase()}')`);
  await type(page, `${OTHER}//z.md`); await isShown(page, 'z.md');
  await page.click('[data-activity=terminal]');
  await page.waitFor(`document.querySelectorAll('.terminal-host .xterm-rows').length === 2`);
  await sleep(500);
  assert.ok(!(await page.eval(rows)).includes('FIRST'));
  await run('echo "[$KEPT]" second | tr a-z A-Z');
  await page.waitFor(`(${rows}).includes('[] SECOND')`);
  // Alt+← is the shell's here.
  await page.key('ArrowLeft', 'ArrowLeft', 37, 1);
  await sleep(300);
  assert.equal(await shown(page), 'z.md');
  await go(page, 'back'); await isShown(page, 'a.md');
  await page.waitFor(`(${rows}).includes('FIRST ')`);
  await run('still here'); // (cat, which has been running all along)
  await page.waitFor(`(${rows}).split('still here').length === 3`);
  await unbroken(page);
  clean(page);
});

// ---- Keys, the mouse, the desktop app, phones.

test('Back and Forward keys, also with the cursor in the source editor: the file stays as it is, Tab and Shift+Tab indent; Settings lists them', { skip, timeout: 90000 }, async () => {
  for (const [platform, back, forward] of [[null, ['ArrowLeft', 'ArrowLeft', 37, 1], ['ArrowRight', 'ArrowRight', 39, 1]], ['mac', ['[', 'BracketLeft', 219, 4], [']', 'BracketRight', 221, 4]]]) {
    const page = await open('a.md', { platform });
    await type(page, '#/project//b.txt:L50'); await isLine(page, 50);
    await page.eval(`vis('.cm-content').focus()`);
    await page.key(...back); await isShown(page, 'a.md'); await inProject(page, 'a.md');
    await page.key(...forward); await isShown(page, 'b.txt');
    await page.waitFor(`!!vis('.cm-content')`);
    await page.eval(`vis('.cm-content').focus()`);
    await page.key(...forward); // nowhere to go
    await sleep(600);
    assert.equal(await shown(page), 'b.txt'); assert.equal(wb.read('b.txt'), LINES);
    await page.key('Tab', 'Tab', 9);
    await wb.until(() => /^\s+line/m.test(wb.read('b.txt')), 5000, 'Tab to indent');
    await page.key('Tab', 'Tab', 9, 8);
    await wb.until(() => wb.read('b.txt') === LINES, 5000, 'Shift+Tab to undo it');
    await unbroken(page);
    clean(page);
    await page.close(); wb.pages.pop();
  }
});

const BRIDGE = `window.__menu = null; window.__state = null; window.webaitexDesktop = new Proxy({
  version: '0.5.5', onMenuAction: (fn) => { window.__menu = fn; return () => {}; }, reportState: (s) => { window.__state = s; }, menuShortcuts: async () => [],
}, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : typeof k === 'string' && k !== 'then' ? () => Promise.resolve(null) : undefined) });`;

test('the desktop app\'s menu and the mouse\'s Back and Forward buttons go through the same places, also over an HTML preview; greyed out at either end, and Back stops at the first place', { skip, timeout: 90000 }, async () => {
  wb.write('page.html', '<!doctype html><p>An HTML page.</p>');
  const page = await open('a.md', { init: BRIDGE });
  const can = (back, forward) => page.waitFor(`window.__state && window.__state.enabled.goBack === ${back} && window.__state.enabled.goForward === ${forward}`);
  await can(false, false);
  assert.deepEqual(await page.eval('[window.__state.bindings.goBack, window.__state.bindings.goForward]'), ['Alt+ArrowLeft', 'Alt+ArrowRight']);
  await wb.file(page, 'b.txt'); await can(true, false);
  await wb.file(page, 'page.html');
  await page.eval(`window.__menu('goBack')`); await isShown(page, 'b.txt'); await can(true, true);
  await sleep(350);
  const mouse = (button, doc = 'document') => page.eval(`${doc}.body.dispatchEvent(new MouseEvent('mouseup', { button: ${button}, bubbles: true, cancelable: true }))`);
  await mouse(3); await isShown(page, 'a.md'); await can(false, true);
  await mouse(3); await sleep(300); assert.equal(await shown(page), 'a.md');
  await mouse(4); await isShown(page, 'b.txt');
  await mouse(4); await isShown(page, 'page.html'); await can(true, false);
  await page.waitFor(`vis('iframe.html-frame')?.contentDocument?.body?.textContent.includes('An HTML page')`);
  await mouse(3, `vis('iframe.html-frame').contentDocument`); await isShown(page, 'b.txt');
  await unbroken(page);
  clean(page);
  fs.rmSync(path.join(wb.repo, 'page.html'));
});

test('a swipe sideways past the end is no Back', { skip }, async () => {
  const page = await open('a.md');
  assert.deepEqual(await page.eval(`[document.documentElement, document.body].map((e) => getComputedStyle(e).overscrollBehaviorX)`), ['none', 'none']);
});

test('a phone: Back closes the chat over the document, then goes to the file before, then the repository list; Forward again', { skip, timeout: 90000 }, async () => {
  const page = await open('a.md', { phone: true });
  await type(page, '#/project//b.txt:L60'); await isShown(page, 'b.txt');
  const over = `!!document.querySelector('.m-drawer .agent-panel')`;
  await page.click('[data-action=open-agent]');
  await page.waitFor(over);
  await go(page, 'back');
  await page.waitFor(`!document.querySelector('.m-drawer')`);
  assert.equal(await shown(page), 'b.txt'); await inProject(page, 'b.txt');
  await go(page, 'back'); await isShown(page, 'a.md'); await inProject(page, 'a.md');
  await go(page, 'forward'); await isShown(page, 'b.txt');
  await unbroken(page);
  clean(page);
});

// ---- Links opened from outside.

test('a link wins over the saved tabs, which are there around it; the offer to open it in the app comes for a link from outside only, not after a reload or while moving on', { skip, timeout: 90000 }, async () => {
  const first = await open('a.md');
  await wb.file(first, 'c.py');
  await sleep(1500); // (the tabs are saved)
  await first.close(); wb.pages.pop();
  const page = await open('b.txt');
  assert.deepEqual(await tabNames(page), ['a.md', 'c.py', 'b.txt']);
  await inProject(page, 'b.txt');
  const offered = () => page.eval(`/Open with the WebAiTeX app/.test(document.body.textContent)`);
  await page.waitFor(`/Open with the WebAiTeX app/.test(document.body.textContent)`);
  await page.reload();
  await isShown(page, 'b.txt');
  await wb.file(page, 'a.md');
  await sleep(800);
  assert.equal(await offered(), false);
  clean(page);
});

test('signed out: a link to a line, and one from a notification, lead there after the sign-in; then the address names what is shown', { skip, timeout: 120000 }, async () => {
  const site = await startSite();
  try {
    const repo = path.join(site.root, 'papers', 'algebra');
    fs.mkdirSync(repo, { recursive: true });
    execFileSync('git', ['init', '-q', repo]);
    fs.writeFileSync(path.join(repo, 'b.txt'), LINES);
    const fresh = async (url) => site.browser.newPage(url, { init: INIT, context: await site.browser.newContext() });
    const page = await fresh(`${pageUrl(site.base, 'papers/algebra', 'b.txt')}:L90`);
    await page.waitFor(`!!document.querySelector('.login')`);
    assert.equal(await page.eval('location.hash'), '#/papers/algebra//b.txt:L90', 'left alone until it is followed');
    await site.signIn(page);
    await isShown(page, 'b.txt'); await isLine(page, 90);
    await at(page, '#/papers/algebra//b.txt');
    // Signed out in between: the place stays, and is there again.
    await page.eval(`fetch('/api/logout', { method: 'POST' })`);
    await page.eval('location.reload()');
    await page.waitFor(`!!document.querySelector('.login')`);
    await site.signIn(page);
    await isShown(page, 'b.txt'); await at(page, '#/papers/algebra//b.txt');
    // A message's link keeps its form; what it asks for is handled once.
    const notice = await fresh(`${site.base}/?notify=open&type=aiWaiting&repo=papers%2Falgebra&agent=claude`);
    await site.signIn(notice);
    await notice.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude]')`);
    await notice.waitFor(`location.pathname + location.search + location.hash === '/#/papers/algebra' || location.hash === '#/papers/algebra//b.txt'`);
    assert.equal(await notice.eval('location.search'), '');
    const settings = await fresh(`${site.base}/?notify=settings&type=longTask`);
    await site.signIn(settings);
    await settings.waitFor(`!!document.querySelector('.settings, [data-settings-page]') && location.search === ''`);
    for (const p of [page, notice, settings]) assert.deepEqual(p.errors.filter((e) => !/40[13]|cloudflare/i.test(String(e))), []);
  } finally { await site.close(); }
});
