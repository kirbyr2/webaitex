// The phone's file lists sort as on the computer (update40 §4): inside a
// repository newest first, in the list for choosing one by name, each with
// its own choice, kept on this device.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, beforeEach, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep } from './fixtures/workbench.mjs';

let wb = null;
const FILES = ['aa.md', 'mm.md', 'zz.md', 'sub/one.md', 'sub/two.md', 'old/x.md'];
const age = (rel, minutes) => { const at = new Date(Date.now() - minutes * 60_000); fs.utimesSync(path.join(wb.repo, rel), at, at); };
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: Object.fromEntries(FILES.map((f) => [f, `# ${f}\n`])) });
});
beforeEach(() => {
  if (skip) return;
  // The newest file is the last by name, here and in the subfolder.
  for (const [f, m] of [['aa.md', 300], ['mm.md', 200], ['zz.md', 100], ['sub/one.md', 90], ['sub/two.md', 40], ['old', 500], ['sub', 400]]) age(f, m);
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const P = '.agent-panel[data-agent=claude]';
/** The rows of the list shown: folders with a slash, then the files (those of this test). */
const rows = (page, root) => page.eval(`[...document.querySelectorAll('${root} .m-row[data-path]')].map((r) => (r.classList.contains('is-file') ? '' : '/') + r.querySelector('.m-name').textContent).filter((n) => /^(aa|mm|zz|one|two|x)\\.md$|^\\/(sub|old|project|beta|gamma)$|^(b|c)\\.txt$/.test(n)).join(' ')`);
const until = async (page, root, want) => page.waitFor(`(${JSON.stringify(want)}) === [...document.querySelectorAll('${root} .m-row[data-path]')].map((r) => (r.classList.contains('is-file') ? '' : '/') + r.querySelector('.m-name').textContent).filter((n) => /^(aa|mm|zz|one|two|x)\\.md$|^\\/(sub|old|project|beta|gamma)$|^(b|c)\\.txt$/.test(n)).join(' ')`, 5000).catch(async () => { assert.equal(await rows(page, root), want); });
const pane = async (page, p) => { if (!(await page.eval(`!!document.querySelector('.m-drawer')`))) await page.click('[data-action=open-drawer]'); await page.click(`.m-panes [data-pane=${p}]`); };
const sort = async (page, root, by, dir) => {
  await page.click(`${root} [data-action=sort]`);
  await page.waitFor(`document.querySelectorAll('.context-menu [data-action^=sort-]').length === 4`);
  const checked = await page.eval(`[...document.querySelectorAll('.context-menu [data-action^=sort-]')].filter((b) => b.textContent.includes('✓')).map((b) => b.dataset.action).join()`);
  await page.click(`.context-menu [data-action=sort-${by}-${dir}]`);
  await page.waitFor(`!document.querySelector('.context-menu')`);
  return checked;
};
const FILESROOT = '.m-files';

test('in a repository: newest first below the folders, with the time beside the size; a file changed by the agent is first when the list opens again; the four choices, kept over a reload', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('aa.md', { phone: true });
  await pane(page, 'files');
  await until(page, FILESROOT, '/sub /old zz.md mm.md aa.md');
  assert.match(await page.eval(`document.querySelector('.m-files .m-row[data-rel="zz.md"] .m-sub').textContent`), /^\d+ B · .*\d{1,2}:\d{2}/);
  if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/phone-sort.png`, await page.screenshot());
  await page.click('.m-files .m-row[data-path$="/sub"] .m-main');
  await until(page, FILESROOT, 'two.md one.md');
  await page.click('.m-files .m-dir-head .btn.icon');
  await until(page, FILESROOT, '/sub /old zz.md mm.md aa.md');
  // The agent changes a file.
  await pane(page, 'claude');
  wb.script({ blocks: [{ type: 'text', text: 'Changed.' }], write: { 'mm.md': '# mm\n\nChanged by the agent.\n' } });
  await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`);
  await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
  await page.type('change it');
  await page.click(`${P} [data-action=send]`);
  await wb.until(() => wb.read('mm.md').includes('Changed by the agent'), 15000, 'the agent’s edit');
  await wb.idle(page);
  await page.click('[data-action=close-drawer]');
  await pane(page, 'files');
  await until(page, FILESROOT, '/sub /old mm.md zz.md aa.md');
  assert.equal(await sort(page, FILESROOT, 'name', 'asc'), 'sort-mtime-desc');
  await until(page, FILESROOT, '/old /sub aa.md mm.md zz.md');
  assert.equal(await sort(page, FILESROOT, 'name', 'desc'), 'sort-name-asc');
  await until(page, FILESROOT, '/sub /old zz.md mm.md aa.md');
  await sort(page, FILESROOT, 'mtime', 'asc');
  await until(page, FILESROOT, '/old /sub aa.md zz.md mm.md');
  await sleep(300);
  await page.reload();
  await page.waitFor('!!document.querySelector(".m-workbench")', 20000);
  await pane(page, 'files');
  await until(page, FILESROOT, '/old /sub aa.md zz.md mm.md');
  await sort(page, FILESROOT, 'mtime', 'desc'); // (remembered on the device, which the next test uses too)
  assert.deepEqual(page.errors, []);
});

test('the list for choosing a repository: by name at first, the same button, and its own choice', { skip, timeout: 90000 }, async () => {
  const root = path.dirname(wb.repo);
  for (const [d, m] of [['beta', 30], ['gamma', 60]]) { fs.mkdirSync(path.join(root, d), { recursive: true }); const at = new Date(Date.now() - m * 60_000); fs.utimesSync(path.join(root, d), at, at); }
  for (const [f, m] of [['b.txt', 50], ['c.txt', 10]]) { fs.writeFileSync(path.join(root, f), 'x'); const at = new Date(Date.now() - m * 60_000); fs.utimesSync(path.join(root, f), at, at); }
  { const at = new Date(Date.now() - 5 * 60_000); fs.utimesSync(wb.repo, at, at); }
  const page = await wb.open('aa.md', { phone: true });
  await pane(page, 'files');
  await until(page, FILESROOT, '/sub /old zz.md mm.md aa.md');
  await page.click('[data-action=back-to-repositories]');
  await page.waitFor(`!!document.querySelector('.m-picker .m-row')`);
  const PICK = '.m-picker';
  if (!/beta/.test(await rows(page, PICK))) { await page.eval(`[...document.querySelectorAll('.m-crumbs .crumb')].pop().click()`); }
  await until(page, PICK, '/beta /gamma /project b.txt c.txt');
  assert.equal(await sort(page, PICK, 'mtime', 'desc'), 'sort-name-asc');
  await until(page, PICK, '/project /beta /gamma c.txt b.txt');
  await page.reload();
  await page.waitFor(`!!document.querySelector('.m-picker .m-row')`, 20000);
  await until(page, PICK, '/project /beta /gamma c.txt b.txt');
  await sort(page, PICK, 'name', 'desc');
  await until(page, PICK, '/project /gamma /beta c.txt b.txt');
  // Inside the repository its own choice still holds.
  await page.click(`.m-picker .m-row[data-path="${wb.repo}"] .open-repo-btn`);
  await page.waitFor('!!document.querySelector(".m-workbench")');
  await pane(page, 'files');
  await until(page, FILESROOT, '/sub /old zz.md mm.md aa.md');
  assert.deepEqual(page.errors, []);
});
