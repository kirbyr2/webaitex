// Projects for the tests of the repository browser's Projects view (update46),
// and a page that shows them: on a computer a table, on a phone a list.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { q } from './workbench.mjs';

export const PAPER = '\\documentclass{article}\n\\begin{document}\nHi.\n\\end{document}\n';
const FILES = { paper: { 'main.tex': PAPER, 'sections/intro.tex': 'Text.\n' }, notes: { 'a.md': '# A\n', 'sub/b.md': '# B\n' }, code: { 'x.py': 'x = 1\n' }, empty: {} };
const DAY = 86400000;
/** How much longer something may take now: as many times as the computer has more to do than it can. */
export const busy = () => Math.max(1, os.loadavg()[0] / os.availableParallelism());

/** One project: its type by its files, tags, and how many days ago it was changed and opened (null: never). */
export function makeProject(root, [rel, kind, tags = [], changed = 0, opened = null, git = true]) {
  const dir = path.join(root, rel);
  for (const [f, text] of Object.entries(FILES[kind])) {
    const p = path.join(dir, f);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, text);
    const at = new Date(Date.now() - changed * DAY - 60000);
    fs.utimesSync(p, at, at);
  }
  fs.mkdirSync(path.join(dir, '.webaitex-local'), { recursive: true });
  if (git) { execFileSync('git', ['init', '-q', dir]); fs.appendFileSync(path.join(dir, '.git/info/exclude'), '.webaitex-local/\n'); }
  if (tags.length || opened !== null) fs.writeFileSync(path.join(dir, '.webaitex-local', 'project.json'), JSON.stringify({ tags, opened: opened === null ? null : Date.now() - opened * DAY - 60000 }));
  return dir;
}

/** A dozen or so of each type at different depths, some with tags: [path, type, tags, changed, opened, a repository]. */
export const SAMPLE = [
  ['papers/Capacity', 'paper', ['potential theory', 'draft'], 1, 0],
  ['papers/old/riesz', 'paper', ['potential theory'], 400, null],
  ['papers/rough', 'paper', ['rough paths'], 12, 3],
  ['thesis', 'paper', [], 45, 100],
  ['notes/Exercise 2', 'notes', ['exercise'], 9, 8],
  ['notes/Exercise 10', 'notes', ['exercise', 'draft'], 5, 40],
  ['notes/analysis/sobolev', 'notes', ['potential theory', 'exercise'], 20, null],
  ['diary', 'notes', [], 2, 1, false],
  ['code/webtool', 'code', [], 31, 2],
  ['code/scratch/try', 'code', ['scratch'], 90, null],
  ['code/scratch/deep/er/tool', 'code', ['draft'], 3, 30],
  ['empty', 'empty', [], 0, null],
];
export const nameOf = (rel) => rel.split('/').pop();

/** What a test does with a page of the repository browser. */
export function view(page, root) {
  const v = {
    /** The names shown, in their order. */
    names: () => page.eval(`[...document.querySelectorAll('.pj-row[data-project] .pj-name-btn, .m-row[data-project] .pj-name')].map((e) => e.textContent)`),
    count: () => page.eval(`document.querySelector('.pj-count')?.dataset.count`),
    /** Wait for this many of this many. */
    wait: (count, ms = 15000) => page.waitFor(`document.querySelector('.pj-count')?.dataset.count === ${q(count)} && !document.querySelector('.pj-bar .spinner')`, ms),
    async projects(count = null) {
      await page.waitFor(`!!document.querySelector('[data-browser-view=projects]')`);
      await page.click('[data-browser-view=projects]');
      await page.waitFor(count ? `document.querySelector('.pj-count')?.dataset.count === ${q(count)}` : `!!document.querySelector('.pj-count')?.dataset.count`);
    },
    async folders() { await page.click('[data-browser-view=folders]'); await page.waitFor(`!document.querySelector('.pj-bar')`); },
    async browse(dir) { await page.click(`.dir-tree .dir-row[data-dir-path=${q(dir)}]`); await page.waitFor(`document.querySelector('.home-browser')?.dataset.browserPath === ${q(dir)}`); },
    choose: (sel, value) => page.eval(`(() => { const e = document.querySelector(${q(sel)}); e.value = ${q(value)}; if (e.value !== ${q(value)}) throw new Error('not among the choices: ' + ${q(value)}); e.dispatchEvent(new Event('change', { bubbles: true })); })()`),
    input: (sel, value) => page.eval(`(() => { const e = document.querySelector(${q(sel)}); e.focus(); e.value = ${q(String(value))}; e.dispatchEvent(new Event('input', { bubbles: true })); })()`),
    async panel(name, on = true) {
      if ((await page.eval(`!!document.querySelector('[data-pj-panel=${name}]')`)) !== on) await page.click(`[data-action=projects-${name}]`);
      await page.waitFor(`!!document.querySelector('[data-pj-panel=${name}]') === ${on}`);
    },
    /** The filter with exactly these conditions, set by hand in the panel, which closes again. */
    async filter(match, ...conditions) {
      await v.panel('filter');
      while (await page.eval(`!!document.querySelector('[data-action=remove-condition]')`)) await page.click('[data-action=remove-condition]');
      await v.choose('.pj-match', match);
      for (const [i, [column, op, value]] of conditions.entries()) {
        await page.click('[data-action=add-condition]');
        const line = `[data-condition="${i}"]`;
        await page.waitFor(`!!document.querySelector(${q(line)})`);
        await v.choose(`${line} .pj-column`, column);
        await page.waitFor(`[...document.querySelector(${q(`${line} .pj-op`)}).options].some((o) => o.value === ${q(op)})`);
        await v.choose(`${line} .pj-op`, op);
        if (value === undefined) continue;
        const sel = ['changed', 'opened'].includes(column) ? `${line} .pj-value input` : `${line} .pj-value`;
        await page.waitFor(`!!document.querySelector(${q(sel)})`);
        await (['type', 'tags'].includes(column) ? v.choose(sel, value) : v.input(sel, value));
      }
      await v.panel('filter', false);
    },
    row: (rel) => `[data-project=${q(path.join(root, rel))}]`,
    async menu(rel, item = null) {
      const sel = v.row(rel);
      if (await page.eval(`!!document.querySelector('.m-row[data-project]')`)) await page.click(`${sel} [data-action=project-more]`);
      else await page.click(`${sel} .pj-type`, { button: 'right' });
      await page.waitFor(`!!document.querySelector('.context-menu [data-action=open-project]')`);
      if (item) { await page.click(`.context-menu [data-action=${item}]`); await page.waitFor(`!document.querySelector('.context-menu')`); }
    },
    tags: (rel) => page.eval(`[...document.querySelectorAll(${q(`${v.row(rel)} .pj-tag`)})].map((e) => e.textContent)`),
  };
  return v;
}
