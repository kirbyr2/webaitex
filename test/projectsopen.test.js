// The Projects view in the browser (update46): opening a project and coming
// back, folders that are no repository, Make WebAiTeX Project, filter files,
// the entry made from the table, and Settings → This Project. The table
// itself: projectstable.test.js; the server: projects.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import './fixtures/pageaddress.mjs';
import { startWorkbench, skip, q, sleep } from './fixtures/workbench.mjs';
import { SAMPLE, PAPER, makeProject, view } from './fixtures/projects.mjs';
import { parseFilter } from '../shared/projectfilter.js';

const T = { skip, timeout: 120000 };
const SHOTS = process.env.SHOTS || '';
const shot = async (page, name) => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${name}.png`), await page.screenshot()); };
let wb;
let n = 0;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n' } }); });
after(async () => { if (wb) await wb.close(); });
/** A root of its own for a test, with these projects. */
async function rootWith(list) {
  const root = path.join(wb.tmp, `root ${n += 1}`);
  fs.mkdirSync(root);
  await wb.put('/api/settings', { fileBrowserRoot: root });
  await wb.post('/api/fs/recent/clear', {});
  for (const p of list) makeProject(root, p);
  return root;
}
async function home(root, opts = {}) {
  const page = await wb.browser.newPage(`${wb.base}/`, opts);
  wb.pages.push(page);
  const v = view(page, root);
  await page.waitFor(`!!document.querySelector('[data-browser-view]')`);
  return { page, v };
}
const isOpen = (page, repo) => page.waitFor(`!!document.querySelector('[data-activity=files], .m-workbench') && !document.querySelector('.home-browser, .m-picker') && location.href.includes(${q(encodeURIComponent(path.basename(repo)).replace(/%2F/g, '/'))})`);
const back = async (page) => { if (!(await page.eval(`!!document.querySelector('.back-link')`))) await page.click('[data-activity=files]'); await page.waitFor(`!!document.querySelector('.back-link')`); await page.click('.back-link'); await page.waitFor(`!!document.querySelector('.pj-bar, .hb-toolbar')`); };
const scrolled = (page) => page.eval(`document.querySelector('[data-projects]').scrollTop`);

test('the name, Open and a double-click all open a project; Repositories leads back to the same filters, sorting and place, and the list follows', T, async () => {
  const root = await rootWith(Array.from({ length: 60 }, (_, i) => [`g/p${String(i).padStart(2, '0')}`, i % 2 ? 'notes' : 'paper', i % 3 ? ['x'] : [], i, i < 50 ? i : null]));
  const { page, v } = await home(root);
  await v.projects('60/60');
  await v.filter('all', ['tags', 'contains', 'x']);
  await page.click('[data-sort-by=name]');
  await v.wait('40/60');
  await page.eval(`document.querySelector('[data-projects]').scrollTop = 300`);
  await sleep(200);
  const names = await v.names();
  // (Where the list stands at the click: the test's own click may move the row into sight first.)
  await page.eval(`addEventListener('click', () => { const e = document.querySelector('[data-projects]'); if (e) window.__at = e.scrollTop; }, true)`);
  const ways = [
    ['g/p43', (row) => page.click(`${row} .pj-name-btn`)],
    ['g/p44', (row) => page.click(`${row} [data-open-project]`)],
    ['g/p46', async (row) => { const c = await page.center(`${row} .pj-type`); for (const k of [1, 2]) { await page.mouse('mousePressed', c.x, c.y, k); await page.mouse('mouseReleased', c.x, c.y, k); } }],
  ];
  for (const [rel, open] of ways) {
    await open(v.row(rel));
    await isOpen(page, rel);
    await back(page);
    await v.wait('40/60');
    assert.deepEqual(await v.names(), names, rel);
    await page.waitFor(`document.querySelector('[data-projects]').scrollTop === window.__at`, 3000);
    assert.ok(await scrolled(page) > 50, rel);
    assert.match(await page.eval(`document.querySelector(${q(`${v.row(rel)} [data-time=opened]`)}).textContent`), /^Today/);
  }
  // One that fits was added meanwhile.
  await page.click(`${v.row('g/p43')} .pj-name-btn`);
  await isOpen(page, 'p43');
  makeProject(root, ['g/p99', 'notes', ['x'], 0]);
  await back(page);
  await v.wait('41/61');
  assert.deepEqual(page.errors, []);
});

test('a folder in a larger repository opens that one with the folder unfolded and selected; one without Git asks: Cancel changes nothing, an agent works there without a repository, initializing makes one', T, async () => {
  const root = await rootWith([['big', 'notes', [], 1], ['plain', 'notes', ['mine'], 2, null, false], ['hollow', 'notes', [], 3, null, false]]);
  const big = path.join(root, 'big');
  fs.mkdirSync(path.join(big, 'talks/may/.webaitex-local'), { recursive: true });
  fs.writeFileSync(path.join(big, 'talks/may/talk.md'), '# T\n');
  fs.mkdirSync(path.join(root, 'hollow/.git'));
  const { page, v } = await home(root);
  await v.projects('4/4');
  await page.click(`${v.row('big/talks/may')} .pj-name-btn`);
  await page.waitFor(`document.querySelector('.panel-body.tree .tree-row[data-path="talks/may"]')?.matches('.sel-dir, .picked') && !!document.querySelector('.tree-row[data-path="talks/may/talk.md"]')`);
  assert.ok(!fs.existsSync(path.join(big, 'talks/may/.git')), 'no repository inside another');
  await back(page);
  await v.wait('4/4');
  assert.match(await page.eval(`document.querySelector(${q(`${v.row('big/talks/may')} [data-time=opened]`)}).textContent`), /^Today/, 'its own time');
  const was = (rel) => fs.readdirSync(path.join(root, rel)).sort();
  for (const rel of ['plain', 'hollow']) {
    const files = was(rel);
    await page.click(`${v.row(rel)} [data-open-project]`);
    await page.waitFor(`/is not a Git repository/.test(document.querySelector('.modal .modal-title')?.textContent)`);
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('.modal .modal-actions button')].map((b) => b.textContent)`), ['Cancel', 'GPT', 'Claude', 'Gemini', 'Initialize as Git repository…']);
    await shot(page, `ask-${rel}`);
    await page.eval(`[...document.querySelectorAll('.modal .modal-actions button')].find((b) => b.textContent === 'Cancel').click()`);
    await page.waitFor(`!document.querySelector('.modal')`);
    assert.deepEqual(was(rel), files);
    assert.ok(await page.eval(`!!document.querySelector('.pj-table')`), 'still the table');
  }
  // An agent in the plain folder.
  await page.click(`${v.row('plain')} [data-open-project]`);
  await page.waitFor(`!!document.querySelector('.modal')`);
  await page.eval(`[...document.querySelectorAll('.modal .modal-actions button')].find((b) => b.textContent === 'Claude').click()`);
  await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude] textarea.general-input')`);
  await page.eval(`document.querySelector('.agent-panel[data-agent=claude] textarea.general-input').focus()`);
  await page.type('Hello there');
  await page.click('.agent-panel[data-agent=claude] [data-action=send]');
  await page.waitFor(`/Hello there/.test(document.querySelector('.agent-panel[data-agent=claude]').textContent)`);
  await wb.until(async () => (await wb.get('/api/agents/sessions', { agent: 'claude', repo: path.join(root, 'plain'), directoryOnly: true })).sessions.length === 1, 20000, 'the conversation');
  await wb.idle(page);
  assert.ok(!fs.existsSync(path.join(root, 'plain/.git')));
  // Initializing the other: opened at once.
  const { page: two, v: w } = await home(root);
  await w.projects('4/4');
  assert.match(await two.eval(`document.querySelector(${q(`${w.row('plain')} [data-time=opened]`)}).textContent`), /^Today/, 'an agent works in it');
  await two.click(`${w.row('hollow')} [data-open-project]`);
  await two.waitFor(`!!document.querySelector('.modal')`);
  await two.eval(`[...document.querySelectorAll('.modal .modal-actions button')].find((b) => /^Initialize/.test(b.textContent)).click()`);
  await two.waitFor(`!!document.querySelector('.new-repo-dialog .repo-types')`);
  await two.click('.new-repo-dialog .btn.primary');
  await isOpen(two, 'hollow');
  execFileSync('git', ['status'], { cwd: path.join(root, 'hollow'), stdio: 'ignore' });
  assert.deepEqual([page.errors, two.errors], [[], []]);
});

test('Make WebAiTeX Project in the menu of Folders, for several at once; not there when all are; Create Project Entry… from the table', T, async () => {
  const root = await rootWith([['old', 'notes', ['kept'], 1]]);
  for (const d of ['one', 'two', 'three']) { fs.mkdirSync(path.join(root, d)); fs.writeFileSync(path.join(root, d, 'x.md'), '#'); }
  const { page, v } = await home(root);
  await v.folders();
  const row = (d) => `.hb-row[data-path=${q(path.join(root, d))}]`;
  await page.waitFor(`!!document.querySelector(${q(row('three'))})`);
  const menu = async (d) => { await page.click(`${row(d)} .hb-icon`, { button: 'right' }); await page.waitFor(`!!document.querySelector('.context-menu')`); return page.eval(`!!document.querySelector('.context-menu [data-action=make-project]')`); };
  assert.equal(await menu('old'), false);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.context-menu')`);
  for (const d of ['old', 'one', 'two']) await page.click(`${row(d)} .hb-row-check`);
  assert.equal(await menu('one'), true);
  await shot(page, 'make');
  await page.click('.context-menu [data-action=make-project]');
  await wb.until(() => fs.existsSync(path.join(root, 'two/.webaitex-local')), 5000, 'the projects');
  assert.deepEqual(['one', 'three'].map((d) => fs.existsSync(path.join(root, d, '.webaitex-local'))), [true, false]);
  await v.projects('3/3');
  assert.deepEqual(await v.tags('old'), ['kept']);
  // An entry for it: a double-click on the file in Folders opens that project.
  await v.menu('old', 'create-entry');
  await page.waitFor(`document.querySelector('.entry-dialog .entry-repo')?.value === ${q(path.join(root, 'old'))} && !document.querySelector('[data-action=save-entry]').disabled`);
  await page.click('[data-action=save-entry]');
  await wb.until(() => fs.existsSync(path.join(root, 'old/old.webaitex')), 5000, 'the entry');
  fs.renameSync(path.join(root, 'old/old.webaitex'), path.join(root, 'entry.webaitex'));
  fs.writeFileSync(path.join(root, 'entry.webaitex'), '{"repository": "old"}');
  await v.folders();
  await page.reload();
  await page.waitFor(`!!document.querySelector(${q(row('entry.webaitex'))})`);
  await page.eval(`document.querySelector(${q(row('entry.webaitex'))}).dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
  await isOpen(page, 'old');
  assert.deepEqual(page.errors, []);
});

/** The dialog that asks for a name, once it proposes this one: another is typed. */
const modal = async (page, proposed, text) => { await page.waitFor(`document.querySelector('.modal .modal-input')?.value === ${q(proposed)}`); await sleep(50); await page.eval(`(() => { const e = document.querySelector('.modal .modal-input'); e.value = ${q(text)}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`); await page.click('.modal .modal-actions .btn.primary'); };
const opened = (page, name) => page.waitFor(name ? `document.querySelector('.pj-file')?.textContent.trim() === ${q(name)}` : `!!document.querySelector('.pj-bar') && !document.querySelector('.pj-file')`);

test('filter files: two in one folder, each its own list; opened from Recently opened, from Folders and by a link; Save and Save As… only while they differ; another folder ends it', T, async () => {
  const root = await rootWith(SAMPLE);
  const { page, v } = await home(root);
  await v.projects('12/12');
  const files = () => fs.readdirSync(root).filter((f) => f.endsWith('.webaitex')).sort();
  await v.filter('all', ['tags', 'contains', 'exercise']);
  await page.click('[data-sort-by=name]');
  const exercises = await v.names();
  assert.deepEqual([exercises, files()], [['Exercise 2', 'Exercise 10', 'sobolev'], []], 'nothing makes a file by itself');
  await page.click('[data-action=save-filter]');
  await modal(page, path.basename(root), 'exercises');
  await opened(page, 'exercises');
  assert.deepEqual(files(), ['exercises.webaitex']);
  const buttons = () => page.eval(`['save-filter', 'save-filter-file', 'save-filter-as'].map((a) => !!document.querySelector('[data-action=' + a + ']'))`);
  assert.deepEqual(await buttons(), [false, false, false]);
  const text = fs.readFileSync(path.join(root, files()[0]), 'utf8');
  // Changed: the file stays alone; Save As… under its own name is refused, another is suggested.
  await v.filter('all', ['type', 'is', 'paper'], ['changed', 'within days', 30]);
  assert.deepEqual(await buttons(), [false, true, true]);
  await shot(page, 'filter-file');
  assert.equal(fs.readFileSync(path.join(root, files()[0]), 'utf8'), text);
  await page.click('[data-action=save-filter-as]');
  await modal(page, 'exercises', 'exercises');
  await modal(page, 'exercises 2', 'recent papers');
  await opened(page, 'recent papers');
  assert.deepEqual([files(), await buttons()], [['exercises.webaitex', 'recent papers.webaitex'], [false, false, false]]);
  assert.equal(fs.readFileSync(path.join(root, 'exercises.webaitex'), 'utf8'), text);
  // From Recently opened.
  const recent = `.recent-panel [data-filter=${q(path.join(root, 'exercises.webaitex'))}] .hb-recent-open`;
  await page.click(recent);
  await opened(page, 'exercises');
  await v.wait('3/12');
  assert.deepEqual(await v.names(), exercises);
  // A project added later that fits; from Folders.
  makeProject(root, ['notes/Exercise 1', 'notes', ['exercise'], 0]);
  await v.folders();
  const row = `.hb-row[data-path=${q(path.join(root, 'exercises.webaitex'))}]`;
  await page.click(`${row} [data-open-entry]`);
  await opened(page, 'exercises');
  await v.wait('4/13');
  assert.deepEqual(await v.names(), ['Exercise 1', ...exercises]);
  // Back to what the file says by hand: no longer changed.
  await page.click('[data-sort-by=name]');
  assert.deepEqual(await buttons(), [false, true, true]);
  await page.click('[data-sort-by=name]');
  assert.deepEqual(await buttons(), [false, false, false]);
  // Save.
  await v.filter('any', ['tags', 'contains', 'exercise'], ['tags', 'contains', 'scratch']);
  await page.click('[data-action=save-filter-file]');
  await page.waitFor(`!document.querySelector('[data-action=save-filter-file]')`);
  assert.deepEqual(parseFilter(fs.readFileSync(path.join(root, 'exercises.webaitex'), 'utf8')), { match: 'any', filters: [['tags', 'contains', 'exercise'], ['tags', 'contains', 'scratch']], sort: [['name', 'asc']] });
  // In another folder the filters stay, and no file is open: there is nothing to save into.
  await v.browse(path.join(root, 'notes'));
  await opened(page, null);
  await v.wait('4/4');
  assert.deepEqual(await buttons(), [true, false, false]);
  // Removed from the list: the file stays.
  await page.click(`.recent-panel [data-filter=${q(path.join(root, 'recent papers.webaitex'))}] [data-action=recent-more]`);
  await page.waitFor(`!!document.querySelector('.context-menu [data-action=remove-recent]')`);
  await page.click('.context-menu [data-action=remove-recent]');
  await page.waitFor(`document.querySelectorAll('.recent-panel [data-filter]').length === 1`);
  assert.ok(files().includes('recent papers.webaitex'), 'only off the list');
  assert.deepEqual(page.errors, []);
});

test('a filter file on a phone, and from the desktop app’s Open Recent: the same list', T, async () => {
  const root = await rootWith(SAMPLE);
  const filter = { match: 'all', filters: [['type', 'is', 'paper']], sort: [['name', 'asc']] };
  const f = await wb.post('/api/filter', { dir: root, name: 'papers', filter });
  const expected = ['Capacity', 'riesz', 'rough', 'thesis'];
  const { page, v } = await home(root, { phone: true });
  await v.folders();
  await page.waitFor(`!!document.querySelector('.m-recent [data-filter] .m-main')`);
  await page.click('.m-recent [data-filter] .m-main');
  await opened(page, 'papers');
  await v.wait('4/12');
  assert.deepEqual(await v.names(), expected);
  await v.filter('all', ['type', 'is', 'notes']);
  await shot(page, 'phone-file');
  await page.click('[data-action=save-filter-as]');
  await modal(page, 'papers', 'notes only');
  await opened(page, 'notes only');
  assert.deepEqual(parseFilter(fs.readFileSync(path.join(root, 'notes only.webaitex'), 'utf8')).filters, [['type', 'is', 'notes']]);
  // A tap opens a project; back to the list.
  await page.click(`${v.row('notes/analysis/sobolev')} .m-main`);
  await page.waitFor(`!!document.querySelector('.m-workbench')`);
  assert.deepEqual(page.errors, []);
  // The app's menu.
  const init = `(() => { const stub = function () { return stub; }; const base = { files: 'same', projectsReady: () => {}, setRecent: (list, filters) => { window.__recent = { list, filters }; }, onProjects: async (fn) => { window.__menu = fn; }, localRoot: async () => ({ localRoot: null }) }; window.webaitexDesktop = new Proxy(base, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && k !== 'then' && k !== 'toJSON' ? stub : undefined) }); })();`;
  const app = await home(root, { init });
  await app.page.waitFor(`window.__recent?.filters?.length === 2 && !!window.__menu`);
  assert.deepEqual(await app.page.eval(`window.__recent.filters.map((x) => x.split('/').pop())`), ['notes only.webaitex', 'papers.webaitex']);
  await app.page.eval(`window.__menu({ type: 'menu', action: 'open-recent', path: ${q(f.path)} })`);
  await opened(app.page, 'papers');
  await app.v.wait('4/12');
  assert.deepEqual(await app.v.names(), expected);
});

test('Settings → This Project: name, location, type and tags of the open repository, at once in the table; it goes with the repository', T, async () => {
  const root = await rootWith([['a/one', 'paper', ['first'], 1], ['two', 'notes', [], 2], ['three', 'code', ['shared'], 3]]);
  const { page, v } = await home(root);
  const table = await home(root);
  await v.projects('3/3');
  await table.v.projects('3/3');
  await page.click('.act.settings');
  await page.waitFor(`!!document.querySelector('.settings-cat')`);
  assert.equal(await page.eval(`!!document.querySelector('.settings-cat[data-page=project]')`), false, 'without a repository');
  const settings = async () => {
    await page.click('.act.settings');
    await page.waitFor(`!!document.querySelector('.settings-panel')`);
    while (await page.eval(`!!document.querySelector('.settings-back')`)) await page.click('.settings-back'); // (the page shown last)
    await page.waitFor(`document.querySelector('.settings-cat')?.dataset.page === 'project'`);
    await page.click('.settings-cat[data-page=project]');
    await page.waitFor(`!!document.querySelector('[data-project-page] [data-setting=projectTags]')`);
  };
  const info = () => page.eval(`[document.querySelector('[data-project-name]').textContent, document.querySelector('[data-project-location]').textContent, document.querySelector('[data-setting=projectType]').value, [...document.querySelectorAll('[data-setting=projectTags] .pj-tag')].map((e) => e.dataset.tag).join()]`);
  await page.click(`${v.row('a/one')} .pj-name-btn`);
  await isOpen(page, 'one');
  await settings();
  assert.deepEqual(await info(), ['one', path.join(root, 'a/one'), 'paper', 'first']);
  await v.input('[data-setting=projectTags] [data-action=tag-text]', 'SHARED');
  await page.waitFor(`[...document.querySelectorAll('#known-tags option')].some((o) => o.value === 'shared')`);
  await page.click('[data-action=add-tag]');
  await page.waitFor(`document.querySelectorAll('[data-setting=projectTags] .pj-tag').length === 2`);
  assert.equal((await info())[3], 'first,shared', 'the tag there is, in its own capitals');
  await page.click('[data-setting=projectTags] [data-tag=first] [data-action=remove-tag]');
  await page.waitFor(`document.querySelectorAll('[data-setting=projectTags] .pj-tag').length === 1`);
  await v.choose('[data-setting=projectType]', 'code');
  await shot(page, 'this-project-tags');
  // The table on another device follows.
  await table.page.waitFor(`document.querySelector(${q(`${v.row('a/one')} .pj-type`)}).dataset.type === 'code'`);
  assert.deepEqual(await table.v.tags('a/one'), ['shared']);
  // A change there shows here.
  await table.v.menu('a/one', 'edit-tags');
  await table.page.waitFor(`!!document.querySelector('.tags-dialog')`);
  await table.page.type('from the table');
  await table.page.click('[data-action=save-tags]');
  await page.waitFor(`document.querySelectorAll('[data-setting=projectTags] .pj-tag').length === 2`);
  // The links to what a repository sets for itself.
  await page.click('[data-own-settings] [data-action=set-latex-for-repository]');
  await page.waitFor(`document.querySelector('.settings-panel').dataset.page === 'latex'`);
  // Another repository: its own.
  await back(page);
  await v.wait('3/3');
  await page.click(`${v.row('two')} .pj-name-btn`);
  await isOpen(page, 'two');
  await settings();
  assert.deepEqual(await info(), ['two', path.join(root, 'two'), 'notes', '']);
  assert.deepEqual([page.errors, table.page.errors], [[], []]);
  // On a phone.
  const phone = await wb.browser.newPage(`${wb.base}/`, { phone: true });
  wb.pages.push(phone);
  const w = view(phone, root);
  await w.projects('3/3');
  await phone.click(`${w.row('three')} .m-main`);
  await phone.waitFor(`!!document.querySelector('.m-workbench')`);
  await phone.click('[data-action=open-drawer]');
  await phone.waitFor(`!!document.querySelector('.m-drawer [aria-label=Settings]')`);
  await phone.click('.m-drawer [aria-label=Settings]');
  await phone.waitFor(`!!document.querySelector('.settings-cat[data-page=project]')`);
  await phone.click('.settings-cat[data-page=project]');
  await phone.waitFor(`document.querySelector('[data-setting=projectTags] .pj-tag')?.dataset.tag === 'shared'`);
  await w.input('[data-setting=projectTags] [data-action=tag-text]', 'phone tag');
  await phone.click('[data-action=add-tag]');
  await phone.waitFor(`document.querySelectorAll('[data-setting=projectTags] .pj-tag').length === 2`);
  await shot(phone, 'phone-this-project');
  assert.deepEqual(phone.errors, []);
});

test('a reset from the table names what it clears and leaves the folder; a folder that can’t be read says so, with Retry', T, async () => {
  const root = await rootWith([['one', 'notes', ['tag a', 'tag b'], 1, 1], ['two', 'code', [], 1]]);
  const one = path.join(root, 'one');
  await wb.put('/api/repo/type', { repo: one, type: 'paper' });
  fs.mkdirSync(path.join(one, '.webaitex-local/explain'));
  fs.writeFileSync(path.join(one, '.webaitex-local/explain/p.html'), '<p>x');
  await wb.post('/api/fs/delete', { paths: [path.join(one, 'sub/b.md')] });
  const { page, v } = await home(root);
  await v.projects('2/2');
  await v.menu('one', 'reset-state');
  await page.waitFor(`!!document.querySelector('.modal')`);
  const text = await page.eval(`document.querySelector('.modal').textContent`);
  for (const x of ['This empties', '.webaitex-local/', 'trash (1)', 'project type (LaTeX paper)', 'its tags: tag a, tag b', 'interactive pages agents wrote (1)']) assert.ok(text.includes(x), `${x} in ${text}`);
  await shot(page, 'reset');
  await page.click('.modal .modal-actions .btn.primary');
  await page.waitFor(`document.querySelectorAll(${q(`${v.row('one')} .pj-tag`)}).length === 0`);
  assert.deepEqual(fs.readdirSync(path.join(one, '.webaitex-local')), []);
  await v.wait('2/2');
  await page.click(`${v.row('one')} .pj-name-btn`);
  await isOpen(page, 'one');
  await back(page);
  if (process.getuid() !== 0) {
    const shut = path.join(root, 'shut');
    fs.mkdirSync(path.join(shut, 'p/.webaitex-local'), { recursive: true });
    fs.chmodSync(shut, 0);
    try {
      await page.click('[data-action=projects-refresh]');
      await page.waitFor(`document.querySelector('.pj-unreadable [data-unreadable]')?.dataset.unreadable === ${q(shut)}`);
      assert.equal(await v.count(), '2/2', 'the rest is listed');
      // The folder itself, as a root that can't be read.
      await wb.put('/api/settings', { fileBrowserRoot: shut });
      for (const phone of [false, true]) {
        const p = await wb.browser.newPage(`${wb.base}/`, { phone });
        wb.pages.push(p);
        await p.waitFor(`document.querySelector('.no-access')?.dataset.unreadable === ${q(shut)}`);
        if (!phone) await shot(p, 'no-access');
        fs.chmodSync(shut, 0o755);
        await p.click('[data-action=retry-folder]');
        await p.waitFor(`!document.querySelector('.no-access') && !!document.querySelector('[data-browser-view]')`);
        fs.chmodSync(shut, 0);
      }
    } finally { fs.chmodSync(shut, 0o755); }
  }
  assert.deepEqual(page.errors, []);
});
