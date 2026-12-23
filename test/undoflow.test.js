// Undo and redo kept by the server, from the page (update38).
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, skip, paperSkip, sleep, q } from './fixtures/workbench.mjs';

let wb = null;
const FILES = { 'main.tex': 'First line.\nSecond line.\n', 'chapter2.tex': 'Chapter two.\n', 'refs.bib': '@book{a,\n title={T}}\n', 'notes.md': '# Notes\n\nText.\n' };
before(async () => { if (!skip) wb = await startWorkbench({ files: FILES }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const CM = '.doc-pane:not([hidden]) .cm-content';
const shown = `[...document.querySelectorAll('${CM} .cm-line')].map((l) => l.textContent).join('\\n')`;
const mod = process.platform === 'darwin' ? 4 : 2;
const undo = (page) => page.key('z', 'KeyZ', 90, mod);
const redo = (page) => page.key('Z', 'KeyZ', 90, mod | 8);
const has = (rel, text, what = rel) => wb.until(() => wb.read(rel) === text, 8000, `${what}: ${q(text)}; it is ${q(wb.read(rel))}`);
const both = async (page, rel, text) => { await has(rel, text); await page.waitFor(`${shown} === ${q(text)}`); };
const edit = async (rel) => { const page = await wb.open(rel); await page.waitFor(`document.querySelectorAll('${CM} .cm-line').length > 1`); return page; };
/** The caret at the end of a line. */
const atEnd = async (page, n) => { await page.click(`${CM} .cm-line:nth-child(${n})`); await page.key('End', 'End', 35); };
const steps = async (rel) => (await wb.get('/api/repo/file', { repo: wb.repo, path: rel })).history;
const errors = (page) => assert.deepEqual(page.errors, []);

test('the example in one file: typed, a turn of the agent, a typo fixed meanwhile, the turn goes on; four undos and four redos, also from the toolbar', { skip }, async () => {
  wb.write('main.tex', FILES['main.tex']);
  const page = await edit('main.tex');
  const go = path.join(wb.tmp, 'go');
  const s0 = FILES['main.tex'];
  await atEnd(page, 1);
  await page.type(' A sentnce.');
  const s1 = 'First line. A sentnce.\nSecond line.\n';
  await both(page, 'main.tex', s1);
  const with1 = (n) => `${s1}${Array.from({ length: n }, (_, i) => `agent ${i}\n`).join('')}`;
  wb.script({ blocks: [...Array.from({ length: 10 }, (_, i) => ({ type: i % 3 ? 'edit' : 'bash', files: { 'main.tex': with1(i + 1) } })), { type: 'sleep', ms: 3500 }, { type: 'edit', files: { 'main.tex': `${with1(12).replace('sentnce', 'sentence')}` } }, { type: 'edit', files: { 'main.tex': `${with1(15).replace('sentnce', 'sentence')}` } }] });
  await wb.ask(page, 'edit it');
  const s2 = with1(10);
  await both(page, 'main.tex', s2);
  await atEnd(page, 1);
  for (let i = 0; i < 4; i += 1) await page.key('ArrowLeft', 'ArrowLeft', 37);
  await page.type('e');
  const s3 = s2.replace('sentnce', 'sentence');
  await both(page, 'main.tex', s3);
  const s4 = with1(15).replace('sentnce', 'sentence');
  await both(page, 'main.tex', s4);
  await wb.idle(page);
  await page.click(`${CM} .cm-line`);
  for (const s of [s3, s2, s1, s0]) { await undo(page); await both(page, 'main.tex', s); }
  assert.ok(await page.waitFor(`document.querySelector('.doc-pane:not([hidden]) [data-action=undo-edit]').disabled`));
  for (const s of [s1, s2, s3, s4]) { await page.click('.doc-pane:not([hidden]) [data-action=redo-edit]'); await both(page, 'main.tex', s); }
  assert.ok(!fs.existsSync(go));
  errors(page);
});

test('typing in one go is one step, a pause or deleting starts the next; Undo at once after typing takes only that back', { skip }, async () => {
  wb.write('chapter2.tex', FILES['chapter2.tex']);
  const page = await edit('chapter2.tex');
  await atEnd(page, 1);
  for (const c of ' abc') await page.type(c);
  await page.key('Backspace', 'Backspace', 8);
  await sleep(650);
  for (const c of ' new') await page.type(c);
  await undo(page); // not saved yet
  await both(page, 'chapter2.tex', 'Chapter two. ab\n');
  await undo(page);
  await both(page, 'chapter2.tex', 'Chapter two. abc\n');
  await undo(page);
  await both(page, 'chapter2.tex', FILES['chapter2.tex']);
  await redo(page); await redo(page); await redo(page);
  await both(page, 'chapter2.tex', 'Chapter two. ab new\n');
  errors(page);
});

test('a turn that changed other files: Undo asks whether to undo there too; not pressed, they stay; pressed, they follow, and Redo asks the same', { skip }, async () => {
  for (const f of ['main.tex', 'chapter2.tex', 'refs.bib']) wb.write(f, FILES[f]);
  const page = await edit('main.tex');
  await sleep(500);
  const A2 = 'First line.\nSecond line.\none\ntwo\n';
  const B2 = 'Chapter two, longer.\n';
  wb.script({ blocks: [{ type: 'edit', files: { 'main.tex': 'First line.\nSecond line.\none\n' } }, { type: 'edit', files: { 'chapter2.tex': B2 } }, { type: 'bash', files: { 'main.tex': A2, 'refs.bib': '@book{b}\n' } }] });
  await wb.ask(page, 'edit both');
  await both(page, 'main.tex', A2);
  await wb.idle(page);
  await atEnd(page, 1);
  await page.type(' Title');
  await has('main.tex', A2.replace('First line.', 'First line. Title'));
  await undo(page);
  await both(page, 'main.tex', A2);
  assert.equal(await page.eval(`!!document.querySelector('[data-action=undo-turn]')`), false);
  await undo(page);
  await both(page, 'main.tex', FILES['main.tex']);
  const said = `document.querySelector('[data-action=undo-turn]')?.closest('.toast').textContent`;
  assert.match(await page.waitFor(said), /This turn also changed chapter2\.tex and refs\.bib\. Undo there too\?/);
  assert.equal(wb.read('chapter2.tex'), B2);
  await redo(page);
  await both(page, 'main.tex', A2);
  await sleep(300);
  await undo(page);
  await both(page, 'main.tex', FILES['main.tex']);
  await page.waitFor(`/Undo there too/.test(${said} || '')`);
  await page.click('[data-action=undo-turn]');
  await has('chapter2.tex', FILES['chapter2.tex']); await has('refs.bib', FILES['refs.bib']);
  await page.click(`${CM} .cm-line`);
  await redo(page);
  await both(page, 'main.tex', A2);
  await page.waitFor(`/Redo there too/.test(${said} || '')`);
  await page.click('[data-action=undo-turn]');
  await has('chapter2.tex', B2); await has('refs.bib', '@book{b}\n');
  errors(page);
});

test('a file nobody had open, three turns, another project in between, a restart and another device: three undos and three redos', { skip }, async () => {
  wb.write('chapter2.tex', 'B0\nend\n');
  const a = wb.read('main.tex');
  let page = await edit('main.tex');
  await sleep(500);
  for (let i = 1; i <= 3; i += 1) { wb.script({ blocks: [{ type: 'edit', files: { 'chapter2.tex': `B${i}\nend\n` } }] }); await wb.ask(page, `turn ${i}`); await has('chapter2.tex', `B${i}\nend\n`); await wb.idle(page); await sleep(300); }
  await wb.reset();
  await wb.restart();
  page = await edit('chapter2.tex');
  await page.click(`${CM} .cm-line`);
  for (const s of ['B2', 'B1', 'B0']) { await undo(page); await both(page, 'chapter2.tex', `${s}\nend\n`); }
  const phone = await wb.open('chapter2.tex', { phone: true });
  assert.deepEqual((await steps('chapter2.tex')).redo, 3);
  await phone.close();
  for (const s of ['B1', 'B2', 'B3']) { await redo(page); await both(page, 'chapter2.tex', `${s}\nend\n`); }
  assert.equal(wb.read('main.tex'), a);
  errors(page);
});

test('a slow connection: the message after a moment, typing blocked, three quick presses run in order; no connection: the reason, the file unchanged', { skip }, async () => {
  wb.write('notes.md', FILES['notes.md']);
  wb.write('main.tex', 'x\nend\n');
  const page = await edit('main.tex');
  await sleep(400);
  await atEnd(page, 1);
  for (const c of 'abcd') { await page.type(c); await sleep(600); }
  await both(page, 'main.tex', 'xabcd\nend\n');
  // Every undo takes 700 ms more.
  await page.eval(`(() => { const f = window.fetch; window.fetch = async (u, o) => { if (String(u).startsWith('/api/repo/undo')) { if (window.__off) throw new TypeError('Failed to fetch'); await new Promise((r) => setTimeout(r, 700)); } return f(u, o); }; })()`);
  await undo(page); await undo(page); await undo(page);
  const t0 = Date.now();
  await page.waitFor(`/Undoing, please wait/.test(document.querySelector('.undo-wait')?.textContent || '')`);
  assert.ok(Date.now() - t0 > 100 && Date.now() - t0 < 900, `${Date.now() - t0} ms`);
  await page.type('ZZZ');
  await both(page, 'main.tex', 'xa\nend\n');
  await page.waitFor(`!document.querySelector('.undo-wait')`);
  await page.type('!');
  await both(page, 'main.tex', 'xa!\nend\n');
  await page.eval('window.__off = true');
  await undo(page);
  await page.waitFor(`[...document.querySelectorAll('.toast.error')].some((x) => /Undo failed/.test(x.textContent))`, 12000);
  assert.equal(wb.read('main.tex'), 'xa!\nend\n');
  assert.equal(await page.eval(shown), 'xa!\nend\n');
});

test('you and the agent at once: edits apart are both kept; in the same place the conflict is said, the input stays, and Keep my version saves it', { skip }, async () => {
  const T = 'alpha beta\nmiddle\nomega\n';
  wb.write('main.tex', T);
  const page = await edit('main.tex');
  await sleep(400);
  await atEnd(page, 3);
  await page.type(' mine');
  wb.write('main.tex', T.replace('alpha', 'ALPHA'));
  await both(page, 'main.tex', 'ALPHA beta\nmiddle\nomega mine\n');
  await atEnd(page, 2);
  await page.type(' typed');
  wb.write('main.tex', 'ALPHA beta\nmiddle by the agent\nomega mine\n');
  await page.waitFor(`/changed on disk while you were editing/.test(document.querySelector('.doc-pane:not([hidden]) .file-banner')?.textContent || '')`);
  assert.equal(await page.eval(shown), 'ALPHA beta\nmiddle typed\nomega mine\n');
  assert.equal(wb.read('main.tex'), 'ALPHA beta\nmiddle by the agent\nomega mine\n');
  await page.click('.doc-pane:not([hidden]) [data-action=keep-mine]');
  await both(page, 'main.tex', 'ALPHA beta\nmiddle typed\nomega mine\n');
  await page.click(`${CM} .cm-line`);
  await undo(page);
  await both(page, 'main.tex', 'ALPHA beta\nmiddle by the agent\nomega mine\n');
  errors(page);
});

test('the menu bar\'s Undo and Redo go to the server too, also for an agent\'s steps in a fresh page; in the message box they stay the browser\'s', { skip }, async () => {
  wb.write('main.tex', 'one\nend\n');
  let page = await edit('main.tex');
  await sleep(400);
  wb.script({ blocks: [{ type: 'edit', files: { 'main.tex': 'two\nend\n' } }] });
  await wb.ask(page, 'edit');
  await both(page, 'main.tex', 'two\nend\n');
  await wb.reset();
  page = await edit('main.tex');
  await page.click(`${CM} .cm-line`);
  await sleep(200);
  for (let i = 0; i < 2; i += 1) {
    await page.menuCommand('undo'); await both(page, 'main.tex', 'one\nend\n');
    await sleep(200);
    await page.menuCommand('redo'); await both(page, 'main.tex', 'two\nend\n');
    await sleep(200);
  }
  await page.type('typed ');
  await page.menuCommand('undo'); await both(page, 'main.tex', 'two\nend\n');
  // The message box.
  await wb.claude(page);
  await page.click('.agent-panel textarea.general-input');
  await page.type('hello');
  const box = `document.querySelector('.agent-panel textarea.general-input').value`;
  await page.menuCommand('undo');
  assert.equal(await page.eval(box), '');
  await page.menuCommand('redo');
  assert.equal(await page.eval(box), 'hello');
  await page.click(`${CM} .cm-line`); await sleep(200);
  await page.click('.agent-panel textarea.general-input');
  await undo(page);
  assert.equal(await page.eval(box), '');
  assert.equal(wb.read('main.tex'), 'two\nend\n');
  errors(page);
});

const TEX = '\\documentclass{article}\n\\begin{document}\nOne.\n\nTwo.\n\nThree.\n\\end{document}\n';
test('Review each change: a rejection is a step, undone it is pending again; undoing the agent\'s step takes its changes off the list, redoing brings them back; Accept is no step', { skip: paperSkip }, async () => {
  wb.write('paper.tex', TEX);
  await wb.build('paper.tex');
  await wb.post('/api/paper/mode', { repo: wb.repo, root: 'paper.tex', reviewMode: 'review' });
  const page = await wb.open('paper.tex');
  await wb.post('/api/paper/mode', { repo: wb.repo, root: 'paper.tex', reviewMode: 'review' });
  const after = TEX.replace('One.', 'One, edited.').replace('Three.', 'Three, edited.');
  wb.script({ blocks: [{ type: 'edit', files: { 'paper.tex': after } }] });
  await wb.ask(page, 'edit');
  const round = async () => (await wb.get('/api/review', { repo: wb.repo, root: 'paper.tex' })).round;
  const list = async () => { const r = await round(); return r && r.items.map((i) => i.status); };
  const is = (want) => wb.until(async () => q(await list()) === q(want), 20000, `items ${q(want)}`);
  await is(['pending', 'pending']);
  const press = (dir) => wb.post('/api/repo/undo', { repo: wb.repo, path: 'paper.tex', dir });
  const { root = 'paper.tex', items } = await round();
  assert.deepEqual(await steps('paper.tex'), { undo: 1, redo: 0 });
  await wb.post('/api/review/decide', { repo: wb.repo, root, ids: [items[0].id], decision: 'reject' });
  assert.equal(wb.read('paper.tex'), after.replace('One, edited.', 'One.'));
  await is(['rejected', 'pending']);
  await press('undo');
  assert.equal(wb.read('paper.tex'), after);
  await is(['pending', 'pending']);
  await press('redo');
  await is(['rejected', 'pending']);
  await press('undo');
  await press('undo');
  assert.equal(wb.read('paper.tex'), TEX);
  await is([]);
  await press('redo');
  assert.equal(wb.read('paper.tex'), after);
  await is(['pending', 'pending']);
  await wb.post('/api/review/decide', { repo: wb.repo, root, ids: [items[1].id], decision: 'accept' });
  assert.deepEqual(await steps('paper.tex'), { undo: 1, redo: 1 });
  await is(['pending', 'accepted']);
});
