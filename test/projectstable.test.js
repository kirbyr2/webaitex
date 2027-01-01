// The Projects view in the browser (update46): the table, every way to filter
// and sort it, the search, selecting, tags, and how fast it is. What the
// server lists: projects.test.js; opening and filter files: projectsopen.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import './fixtures/pageaddress.mjs';
import { startWorkbench, skip, q, sleep } from './fixtures/workbench.mjs';
import { SAMPLE, makeProject, nameOf, view, busy } from './fixtures/projects.mjs';

const T = { skip, timeout: 120000 };
const SHOTS = process.env.SHOTS || '';
const shot = async (page, name) => { if (SHOTS) fs.writeFileSync(path.join(SHOTS, `${name}.png`), await page.screenshot()); };
let wb;
let root;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'a.md': '# A\n' } });
  root = path.join(wb.tmp, 'root');
  fs.mkdirSync(root);
  await wb.put('/api/settings', { fileBrowserRoot: root });
  for (const p of SAMPLE) makeProject(root, p);
});
after(async () => { if (wb) await wb.close(); });
const N = SAMPLE.length;
const NEWEST = SAMPLE.filter((p) => p[1] !== 'empty').sort((a, b) => a[3] - b[3]).map((p) => nameOf(p[0])).concat('empty');
async function start(opts = {}) {
  const page = await wb.browser.newPage(`${wb.base}/`, opts);
  wb.pages.push(page);
  const v = view(page, root);
  await v.projects(`${N}/${N}`);
  return { page, v };
}

test('the table: one row for each project below the folder with its tags, type, location and two times, the newest on top; kept on this device; another folder lists its own', T, async () => {
  const { page, v } = await start();
  assert.deepEqual(await v.names(), NEWEST);
  const cells = (rel) => page.eval(`(() => { const r = document.querySelector(${q(v.row(rel))}); return [r.querySelector('.pj-tags').textContent, r.querySelector('.pj-type').dataset.type, r.querySelector('.pj-location').textContent, r.querySelector('[data-time=opened]').textContent]; })()`);
  assert.deepEqual(await cells('papers/old/riesz'), ['potential theory', 'paper', 'papers/old', '—']);
  assert.deepEqual((await cells('diary')).slice(0, 3), ['', 'notes', '']);
  assert.equal(await page.eval(`document.querySelector('.pj-count').textContent`), '12 projects');
  await shot(page, 'table');
  // Nothing is cut off: every name and tag is as wide as it needs, or wraps.
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.pj-name-btn, .pj-tag, .pj-location')].filter((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline').map((e) => e.textContent)`), []);
  // Another folder; back; a reload.
  await v.browse(path.join(root, 'papers'));
  await v.wait('3/3');
  assert.deepEqual(await v.names(), ['Capacity', 'rough', 'riesz']);
  assert.equal(await page.eval(`document.querySelector(${q(`${v.row('papers/old/riesz')} .pj-location`)}).textContent`), 'old');
  await page.reload();
  await page.waitFor(`document.querySelector('.pj-count')?.dataset.count`);
  assert.equal(await page.eval(`document.querySelector('[data-browser-view=projects]').getAttribute('aria-checked')`), 'true', 'Projects again');
  await v.folders();
  assert.ok(await page.eval(`!!document.querySelector('.hb-search-input, [data-action=search], .hb-toolbar')`));
  assert.deepEqual(page.errors, []);
});

test('Filter: every way to compare for every column, several with All, Any and None; the rows and the number each time', T, async () => {
  const { page, v } = await start();
  const P = SAMPLE.map(([rel, kind, tags, changed, opened]) => ({ name: nameOf(rel), location: rel.split('/').slice(0, -1).join('/'), type: kind === 'empty' ? 'code' : kind, tags, changed: kind === 'empty' ? null : changed, opened }));
  const within = (d, n) => d !== null && d < n;
  const cases = [
    ['all', [['name', 'contains', 'exercise']], (p) => /exercise/i.test(p.name)],
    ['all', [['name', 'does not contain', 'e']], (p) => !/e/i.test(p.name)],
    ['all', [['name', 'is', 'thesis']], (p) => p.name === 'thesis'],
    ['all', [['name', 'is not', 'thesis']], (p) => p.name !== 'thesis'],
    ['all', [['location', 'contains', 'scratch']], (p) => /scratch/.test(p.location)],
    ['all', [['location', 'does not contain', 'scratch']], (p) => !/scratch/.test(p.location)],
    ['all', [['location', 'is', 'notes']], (p) => p.location === 'notes'],
    ['all', [['location', 'is not', 'notes']], (p) => p.location !== 'notes'],
    ['all', [['tags', 'contains', 'draft']], (p) => p.tags.includes('draft')],
    ['all', [['tags', 'does not contain', 'draft']], (p) => !p.tags.includes('draft')],
    ['all', [['tags', 'is empty']], (p) => !p.tags.length],
    ['all', [['tags', 'is not empty']], (p) => p.tags.length],
    ['all', [['type', 'is', 'notes']], (p) => p.type === 'notes'],
    ['all', [['type', 'is not', 'notes']], (p) => p.type !== 'notes'],
    ['all', [['changed', 'within days', 10]], (p) => within(p.changed, 10)],
    ['all', [['changed', 'not within days', 10]], (p) => !within(p.changed, 10)],
    ['all', [['opened', 'within days', 7]], (p) => within(p.opened, 7)],
    ['all', [['opened', 'not within days', 7]], (p) => !within(p.opened, 7)],
    ['all', [['tags', 'contains', 'exercise'], ['tags', 'contains', 'draft']], (p) => p.tags.includes('exercise') && p.tags.includes('draft')],
    ['any', [['tags', 'contains', 'exercise'], ['type', 'is', 'code']], (p) => p.tags.includes('exercise') || p.type === 'code'],
    ['none', [['tags', 'contains', 'exercise'], ['type', 'is', 'code']], (p) => !p.tags.includes('exercise') && p.type !== 'code'],
  ];
  for (const [match, conditions, fits] of cases) {
    const what = `${match} ${JSON.stringify(conditions)}`;
    const expected = NEWEST.filter((n) => fits(P.find((p) => p.name === n)));
    await v.filter(match, ...conditions);
    assert.deepEqual(await v.names(), expected, what);
    assert.equal(await v.count(), `${expected.length}/${N}`, what);
    assert.equal(await page.eval(`document.querySelector('[data-action=projects-filter] .pj-number').textContent`), String(conditions.length), what);
  }
  assert.ok(await page.eval(`document.querySelector('[data-action=projects-filter]').classList.contains('lit')`));
  assert.match(await page.eval(`document.querySelector('.pj-count').textContent`), /^\d+ \/ 12 projects$/);
  // A line that isn't filled in yet doesn't count. The tags offered: with their number, the most used first.
  await v.filter('all', ['type', 'is', 'notes']);
  await v.panel('filter');
  await page.click('[data-action=add-condition]');
  await page.waitFor(`!!document.querySelector('[data-condition="1"] .pj-value')`);
  assert.deepEqual(await page.eval(`[...document.querySelector('[data-condition="1"] .pj-value').options].map((o) => o.textContent)`), ['Choose…', 'draft (3)', 'exercise (3)', 'potential theory (3)', 'rough paths (1)', 'scratch (1)']);
  assert.equal(await v.count(), `4/${N}`);
  await shot(page, 'filter');
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('[data-pj-panel]')`);
  // A click on a tag in the table adds “contains” with it, once.
  await v.filter('all');
  assert.equal(await v.count(), `${N}/${N}`);
  await page.click(`${v.row('papers/Capacity')} [data-tag="potential theory"]`);
  await v.wait(`3/${N}`);
  await page.click(`${v.row('papers/Capacity')} [data-tag="draft"]`);
  await v.wait(`1/${N}`);
  await page.click(`${v.row('papers/Capacity')} [data-tag="draft"]`);
  assert.equal(await page.eval(`document.querySelector('.pj-number').textContent`), '2');
  assert.deepEqual(page.errors, []);
});

test('Sort: by each column with a click, the other way with a second; by two rules, dragged into another order and reversed; the search', T, async () => {
  const { page, v } = await start();
  const expected = {
    name: ['Capacity', 'diary', 'empty', 'Exercise 2', 'Exercise 10', 'riesz', 'rough', 'sobolev', 'thesis', 'tool', 'try', 'webtool'],
    opened: ['Capacity', 'diary', 'webtool', 'rough', 'Exercise 2', 'tool', 'Exercise 10', 'thesis'],
    changed: NEWEST.slice(0, -1),
  };
  const arrow = () => page.eval(`document.querySelector('.pj-header .pj-arrow').textContent`);
  const click = async (c) => { await page.click(`[data-sort-by=${c}]`); await page.waitFor(`document.querySelector('.pj-header .pj-arrow')?.closest('[data-sort-by]').dataset.sortBy === '${c}'`); };
  await click('name');
  assert.deepEqual(await v.names(), expected.name);
  await click('name');
  assert.deepEqual([await v.names(), await arrow()], [[...expected.name].reverse(), '↓']);
  await click('opened');
  assert.deepEqual([(await v.names()).slice(0, 8), await arrow()], [expected.opened, '↓']);
  const never = (await v.names()).slice(8);
  await click('opened');
  assert.deepEqual([(await v.names()).slice(0, 8), (await v.names()).slice(8).sort()], [[...expected.opened].reverse(), never.sort()], 'never opened: last either way');
  await click('changed');
  assert.deepEqual(await v.names(), NEWEST);
  await click('changed');
  assert.deepEqual(await v.names(), [...expected.changed].reverse().concat('empty'));
  const untagged = SAMPLE.filter((p) => !p[2].length).map((p) => nameOf(p[0])).sort();
  for (let i = 0; i < 2; i += 1) { await click('tags'); assert.deepEqual((await v.names()).slice(-4).sort(), untagged, 'without tags: last either way'); }
  for (const c of ['type', 'location']) {
    await click(c);
    const shown = await page.eval(`[...document.querySelectorAll('.pj-row[data-project]')].map((r) => r.querySelector('${c === 'type' ? '.pj-type' : '.pj-location'}').${c === 'type' ? 'dataset.type' : 'textContent'})`);
    const order = c === 'type' ? ['paper', 'notes', 'code'] : [...new Set(shown)].sort();
    assert.deepEqual(shown, [...shown].sort((a, b) => order.indexOf(a) - order.indexOf(b)), c);
  }
  // Two rules: by type, then by name; dragged: by name first.
  await click('type');
  if (await arrow() === '↓') await click('type');
  await v.panel('sort');
  await page.click('[data-action=add-rule]');
  await page.waitFor(`document.querySelectorAll('[data-rule]').length === 2`);
  await v.choose('[data-rule]:nth-child(2) .pj-column', 'name');
  await page.waitFor(`!!document.querySelector('[data-rule=name]')`);
  const two = await v.names();
  assert.deepEqual(two, ['Capacity', 'riesz', 'rough', 'thesis', 'diary', 'Exercise 2', 'Exercise 10', 'sobolev', 'empty', 'tool', 'try', 'webtool']);
  await page.click('[data-rule=type] [data-action=reverse-rule]');
  assert.deepEqual(await v.names(), ['empty', 'tool', 'try', 'webtool', 'diary', 'Exercise 2', 'Exercise 10', 'sobolev', 'Capacity', 'riesz', 'rough', 'thesis']);
  await shot(page, 'sort');
  const [a, b] = [await page.center('[data-rule=type] .pj-grip'), await page.center('[data-rule=name] .pj-grip')];
  await page.drag(a.x, a.y, b.x, b.y + 4);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('[data-rule]')].map((e) => e.dataset.rule)`), ['name', 'type']);
  assert.deepEqual(await v.names(), expected.name);
  await page.click('[data-rule=type] [data-action=remove-rule]');
  assert.equal(await page.eval(`document.querySelectorAll('[data-action=remove-rule]').length`), 0, 'one rule always stays');
  await v.panel('sort', false);
  assert.ok(await page.eval(`document.querySelector('[data-action=projects-sort]').classList.contains('lit')`));
  // Search: every word, in names, locations and tags; Esc ends it.
  await page.click('[data-action=projects-search]');
  await page.waitFor(`document.activeElement?.dataset.action === 'search-projects'`);
  await page.type('potential NOTES');
  await v.wait(`1/${N}`);
  assert.deepEqual(await v.names(), ['sobolev']);
  await v.input('[data-action=search-projects]', 'nothing like it');
  await page.waitFor(`/No project fits/.test(document.querySelector('[data-projects-empty]')?.textContent)`);
  await page.key('Escape', 'Escape', 27);
  await v.wait(`${N}/${N}`);
  assert.deepEqual(page.errors, []);
});

test('selecting as in Folders, and Edit Tags… for one and for several: at once in the table and on another device, and still there after a reload', T, async () => {
  const { page, v } = await start();
  const other = await start();
  const selected = () => page.eval(`[...document.querySelectorAll('.pj-row.sel')].map((r) => r.querySelector('.pj-name-btn').textContent)`);
  await page.click('[data-sort-by=name]');
  const at = (rel, modifiers = 0) => page.click(`${v.row(rel)} .pj-type`, { modifiers });
  await at('diary');
  assert.deepEqual(await selected(), ['diary']);
  await at('notes/Exercise 10', 8); // Shift
  assert.deepEqual(await selected(), ['diary', 'empty', 'Exercise 2', 'Exercise 10']);
  await at('empty', 2); // Ctrl
  assert.deepEqual(await selected(), ['diary', 'Exercise 2', 'Exercise 10']);
  await page.click(`${v.row('thesis')} .hb-row-check`);
  assert.deepEqual(await selected(), ['diary', 'Exercise 2', 'Exercise 10', 'thesis']);
  await page.click('.hb-check-all');
  assert.equal((await selected()).length, N);
  await page.click('.hb-check-all');
  assert.deepEqual(await selected(), []);
  // The menu: that of a repository under Recently opened, without the item that removes it.
  await v.menu('notes/Exercise 2');
  const items = await page.eval(`[...document.querySelectorAll('.context-menu [role=menuitem], .context-menu button')].map((e) => e.textContent.trim())`);
  for (const x of ['Open', 'Show in file browser', 'Edit Tags…', 'Create Project Entry…', 'Reset WebAiTeX state…']) assert.ok(items.some((i) => i.startsWith(x)), `${x}: ${items}`);
  assert.ok(!items.some((i) => /Remove from recently opened/.test(i)));
  await shot(page, 'menu');
  await page.click('.context-menu [data-action=edit-tags]');
  const choice = (tag) => `.tags-dialog [data-tag-choice=${q(tag)}]`;
  const state = (tag) => page.eval(`document.querySelector(${q(choice(tag))})?.getAttribute('aria-checked') ?? null`);
  const save = async () => { await page.click('[data-action=save-tags]'); await page.waitFor(`!document.querySelector('.tags-dialog')`); };
  await page.waitFor(`document.activeElement?.dataset.action === 'tag-text'`);
  assert.deepEqual([await state('exercise'), await state('draft')], ['true', 'false']);
  // Two new ones with the keyboard, one of those there are with a click; one goes.
  await page.type('new one'); await page.key('Enter', 'Enter', 13);
  await page.waitFor(`document.querySelector(${q(choice('new one'))})?.getAttribute('aria-checked') === 'true'`);
  await page.type('second');
  await page.click('[data-action=new-tag]');
  await page.click(choice('draft'));
  await page.click(choice('exercise'));
  await shot(page, 'tags');
  await save();
  const expected = ['draft', 'new one', 'second'];
  await page.waitFor(`document.querySelectorAll(${q(`${v.row('notes/Exercise 2')} .pj-tag`)}).length === 3`);
  assert.deepEqual((await v.tags('notes/Exercise 2')).sort(), expected);
  await other.page.waitFor(`document.querySelectorAll(${q(`${v.row('notes/Exercise 2')} .pj-tag`)}).length === 3`);
  // Several: what all have, some have, none has; one tag more for all, one off all.
  for (const rel of ['diary', 'notes/Exercise 2', 'notes/Exercise 10']) await page.click(`${v.row(rel)} .hb-row-check`);
  await v.menu('diary', 'edit-tags');
  await page.waitFor(`!!document.querySelector('.tags-dialog')`);
  assert.deepEqual([await state('draft'), await state('second'), await state('scratch')], ['mixed', 'mixed', 'false']);
  await page.click(choice('draft')); // all get it
  await page.click(choice('draft')); // none has it
  await page.click(choice('scratch'));
  await save();
  await page.waitFor(`document.querySelectorAll('.pj-row[data-project] [data-tag=scratch]').length === 4`);
  const now = async (x) => Object.fromEntries(await Promise.all(['diary', 'notes/Exercise 2', 'notes/Exercise 10'].map(async (r) => [r, (await x.tags(r)).sort()])));
  const all = { diary: ['scratch'], 'notes/Exercise 2': ['new one', 'scratch', 'second'], 'notes/Exercise 10': ['exercise', 'scratch'] };
  assert.deepEqual(await now(v), all);
  await other.page.waitFor(`document.querySelectorAll('.pj-row[data-project] [data-tag=scratch]').length === 4`);
  assert.deepEqual(await now(other.v), all);
  // A right-click on a row that isn't selected is only for that one.
  await v.menu('thesis', 'edit-tags');
  await page.waitFor(`/thesis/.test(document.querySelector('.tags-dialog .modal-title')?.textContent) && document.activeElement?.dataset.action === 'tag-text'`);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.tags-dialog')`);
  await page.reload();
  await v.wait(`${N}/${N}`);
  assert.deepEqual(await now(v), all);
  assert.deepEqual(page.errors, []);
});

test('on a phone: two lines for each project, the same filters and sorting in panels as wide as the screen, tags for one at a time', T, async () => {
  const { page, v } = await start({ phone: true });
  assert.deepEqual(await v.names(), NEWEST);
  const below = (rel) => page.eval(`document.querySelector(${q(`${v.row(rel)} .pj-below`)}).textContent`);
  assert.match(await below('papers/rough'), /^rough pathsLaTeX paper · /);
  assert.equal(await page.eval(`document.querySelector(${q(`${v.row('papers/old/riesz')} [data-time]`)}).dataset.time`), 'changed');
  await shot(page, 'phone');
  await v.filter('all', ['tags', 'contains', 'potential theory'], ['changed', 'within days', 30]);
  assert.deepEqual([await v.names(), await v.count()], [['Capacity', 'sobolev'], `2/${N}`]);
  await v.panel('filter');
  const wide = await page.eval(`(() => { const r = document.querySelector('[data-pj-panel]').getBoundingClientRect(); return [r.left >= 0, r.right <= innerWidth, r.width > innerWidth - 30, document.documentElement.scrollWidth <= innerWidth]; })()`);
  assert.deepEqual(wide, [true, true, true, true]);
  await shot(page, 'phone-filter');
  await v.panel('filter', false);
  await v.filter('any', ['type', 'is', 'code'], ['name', 'is', 'thesis']);
  await v.panel('sort');
  await v.choose('[data-rule] .pj-column', 'opened');
  await v.panel('sort', false);
  assert.deepEqual((await v.names()).slice(0, 3), ['webtool', 'tool', 'thesis']);
  assert.equal(await page.eval(`document.querySelector(${q(`${v.row('code/scratch/try')} [data-time=opened]`)}).textContent`), '—', 'the time it is sorted by');
  await v.filter('all');
  await page.click('[data-action=projects-search]');
  await page.type('sobolev');
  await v.wait(`1/${N}`);
  assert.equal(await page.eval(`!!document.querySelector('.hb-row-check')`), false, 'no selecting of several');
  await v.menu('notes/analysis/sobolev', 'edit-tags');
  await page.waitFor(`!!document.querySelector('.tags-dialog')`);
  await page.type('by phone');
  await page.click('[data-action=save-tags]');
  await page.waitFor(`[...document.querySelectorAll(${q(`${v.row('notes/analysis/sobolev')} .pj-tag`)})].some((e) => e.textContent === 'by phone')`);
  assert.deepEqual(page.errors, []);
});

test('500 projects: complete within three seconds, there at once after that, and typing in the search doesn’t lag', T, async () => {
  const many = path.join(wb.tmp, 'many');
  for (let i = 0; i < 500; i += 1) {
    const d = path.join(many, `group ${i % 25}`, `project ${i}`);
    fs.mkdirSync(path.join(d, '.webaitex-local'), { recursive: true });
    fs.writeFileSync(path.join(d, 'notes.md'), '# N\n');
    fs.writeFileSync(path.join(d, '.webaitex-local/project.json'), JSON.stringify({ tags: [`tag ${i % 7}`, `tag ${i % 11}`], opened: i }));
  }
  await wb.put('/api/settings', { fileBrowserRoot: many });
  const page = await wb.browser.newPage(`${wb.base}/`);
  wb.pages.push(page);
  const v = view(page, many);
  await page.waitFor(`!!document.querySelector('[data-browser-view]')`);
  if (await v.count()) await v.folders();
  const first = await page.eval(`(async () => { const t = performance.now(); document.querySelector('[data-browser-view=projects]').click(); while (document.querySelector('.pj-count')?.dataset.count !== '500/500') await new Promise((r) => setTimeout(r, 10)); return performance.now() - t; })()`);
  await v.folders();
  const again = await page.eval(`(async () => { const t = performance.now(); document.querySelector('[data-browser-view=projects]').click(); while (document.querySelectorAll('.pj-row[data-project]').length !== 500) await new Promise((r) => setTimeout(r, 5)); return performance.now() - t; })()`);
  await v.wait('500/500');
  await page.click('[data-action=projects-search]');
  await page.waitFor(`document.activeElement?.dataset.action === 'search-projects'`);
  // From each key to the frame that shows it.
  const keys = await page.eval(`(async () => { const e = document.activeElement; const out = []; for (const s of ['g', 'gr', 'gro', 'grou', 'group', 'group ', 'group 1', 'group', 'g', '']) { const t = performance.now(); e.value = s; e.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r))); out.push(Math.round(performance.now() - t)); } return out; })()`);
  await v.wait('500/500');
  if (process.env.TIMES) console.log(`TIMES first ${Math.round(first)} ms, again ${Math.round(again)} ms, keys ${keys.join(' ')} ms`);
  assert.ok(first < 3000 * busy(), `first: ${first}`);
  assert.ok(again < 800 * busy(), `again: ${again}`);
  assert.ok([...keys].sort((a, b) => a - b)[5] < 120 * busy(), `keys: ${keys}`);
  await wb.put('/api/settings', { fileBrowserRoot: root });
  await sleep(50);
  assert.deepEqual(page.errors, []);
});
