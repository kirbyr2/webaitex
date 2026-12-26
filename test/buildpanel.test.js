// When a failed build is reported and where it shows (update38): the rules of
// server/buildreport.js, and the build panel at the bottom of a paper's tab.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BuildReports, failureId } from '../server/buildreport.js';
import { ownWrite } from '../server/ownwrites.js';
import { validActivityLayout, visibleActivities } from '../shared/activity.js';
import { cleanRepoSettings } from '../server/reposettings.js';
import { startWorkbench, paperSkip, sleep } from './fixtures/workbench.mjs';

const REPORT = 60;
const bad = (...messages) => ({ ok: false, diagnostics: messages.map((message) => ({ severity: 'error', file: 'a.tex', message })) });
/** A paper whose sources change and builds end when the test says so. */
function fakePaper(root, autoBuild = true) {
  const p = Object.assign(new EventEmitter(), { root, state: 'idle', pending: false, queued: false, rerun: false, lastResult: null, reported: null, settings: { autoBuild }, changed: [], changedSince: () => p.changed });
  p.change = (file) => { p.pending = true; p.emit('pending', { file }); };
  p.start = () => { p.pending = false; p.state = 'building'; p.emit('state'); };
  p.end = (res) => { p.state = 'idle'; p.lastResult = res; p.emit('built', res); p.emit('state'); };
  p.build = (res) => { p.start(); p.end(res); };
  return p;
}
function setup(roots = ['a.tex'], auto = true, writers = () => []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-br-'));
  const seen = [];
  const reports = new BuildReports((root, news) => { if (news) seen.push(root); }, { reportMs: REPORT, settleMs: 5, writers });
  const papers = Object.fromEntries(roots.map((r) => [r, fakePaper(r, auto)]));
  for (const p of Object.values(papers)) reports.watch(p);
  const file = (n) => path.join(dir, n);
  return {
    seen, reports, papers, a: papers['a.tex'],
    agentWrites: (p, n = 'a.tex') => { fs.writeFileSync(file(n), String(Math.random())); fs.utimesSync(file(n), new Date(), new Date(Date.now() + Math.random() * 1e6)); p.change(file(n)); },
    userWrites: async (p, n = 'a.tex') => { await ownWrite(file(n), () => fs.promises.writeFile(file(n), String(Math.random()))); p.change(file(n)); },
    done: () => { reports.dispose(); fs.rmSync(dir, { recursive: true, force: true }); },
  };
}

test('an agent\'s failure waits for its whole turn: fixed in time, nothing; still failing at the end, once and at once; a queued or running build is waited for', async () => {
  const x = setup();
  x.reports.taskStarted('t1');
  x.agentWrites(x.a);
  x.a.build(bad('Undefined control sequence'));
  await sleep(REPORT * 3);
  assert.deepEqual(x.seen, [], 'a long pause in the turn');
  x.agentWrites(x.a);
  x.a.build({ ok: true, diagnostics: [] });
  x.reports.taskEnded('t1');
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, []);
  // Failing at the end.
  x.reports.taskStarted('t2');
  x.agentWrites(x.a);
  x.a.build(bad('Missing $ inserted'));
  x.reports.taskEnded('t2');
  await sleep(20);
  assert.deepEqual(x.seen, ['a.tex'], 'no further delay');
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, ['a.tex'], 'once');
  assert.deepEqual([x.a.reported.errors, x.a.reported.id], [1, failureId(x.a.lastResult.diagnostics)]);
  // The last write's build still runs when the turn ends.
  x.reports.taskStarted('t3');
  x.agentWrites(x.a);
  x.a.start();
  x.reports.taskEnded('t3');
  await sleep(20);
  assert.equal(x.seen.length, 1, 'its result is waited for');
  x.a.end(bad('Missing } inserted'));
  assert.equal(x.seen.length, 2);
  // … and succeeds: the report before is cleared.
  x.reports.taskStarted('t4');
  x.agentWrites(x.a);
  x.a.start();
  x.reports.taskEnded('t4');
  await sleep(20);
  x.a.end({ ok: true, diagnostics: [] });
  await sleep(REPORT * 2);
  assert.equal(x.seen.length, 2);
  assert.equal(x.a.reported, null);
  x.done();
});

test('automatic builds off: the latest source was not built when the turn ends, so an earlier failure is not reported', async () => {
  const x = setup(['a.tex'], false);
  x.reports.taskStarted('t');
  x.agentWrites(x.a);
  x.a.build(bad('Oops')); // built by hand during the turn
  x.agentWrites(x.a);
  x.reports.taskEnded('t');
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, []);
  x.done();
});

test('a person\'s failure: after the delay, canceled by further edits or a new build; an agent at work on another document does not hold it, one that edited this document does', async () => {
  const x = setup(['a.tex', 'b.tex']);
  const b = x.papers['b.tex'];
  await x.userWrites(x.a);
  x.a.build(bad('Oops'));
  await sleep(REPORT / 2);
  assert.deepEqual(x.seen, []);
  await x.userWrites(x.a); // typing on
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, []);
  x.a.build(bad('Oops'));
  await sleep(REPORT / 2);
  x.a.start(); // a new build
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, []);
  x.a.end(bad('Oops'));
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, ['a.tex']);
  // The agent edits A; the user breaks B.
  x.reports.taskStarted('t');
  x.agentWrites(x.a);
  x.a.build(bad('Agent’s'));
  await x.userWrites(b, 'b.tex');
  b.build(bad('User’s'));
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, ['a.tex', 'b.tex']);
  // A good build of the agent's edits, then the user breaks A: clearly the user's.
  x.a.build({ ok: true, diagnostics: [] });
  await x.userWrites(x.a);
  x.a.build(bad('User’s'));
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, ['a.tex', 'b.tex', 'a.tex']);
  // Both edited since the last good build: uncertain, until the turn ends.
  x.a.build({ ok: true, diagnostics: [] });
  x.agentWrites(x.a);
  await x.userWrites(x.a);
  x.a.build(bad('Whose?'));
  await sleep(REPORT * 2);
  assert.equal(x.seen.length, 3);
  x.reports.taskEnded('t');
  await sleep(20);
  assert.equal(x.seen.length, 4);
  x.done();
});

test('the same errors are reported once, without line numbers, until a build succeeds or another error appears; the count still follows (update39)', async () => {
  const x = setup();
  const err = (message, line, context, file = 'a.tex') => ({ severity: 'error', file, line, message, context: `l.${line} ${context}` });
  const fail = async (...diagnostics) => { await x.userWrites(x.a); x.a.build({ ok: false, diagnostics }); await sleep(REPORT * 2); return x.seen.length; };
  const undef = 'Undefined control sequence.';
  assert.equal(await fail(err(undef, 5, 'Some text \\foo')), 1);
  assert.equal(await fail(err(undef, 7, 'Some more text \\foo')), 1, 'moved, and the text before it changed');
  assert.equal(await fail(err(undef, 7, 'Some more text \\foo'), err(undef, 9, 'again \\foo')), 1, 'the same one twice');
  assert.equal(x.a.reported.errors, 2, 'the badge counts them');
  assert.equal(await fail(err(undef, 7, 'Some more text \\bar')), 2, 'another command');
  assert.equal(await fail(err(undef, 7, '\\bar'), err('LaTeX Error: \\begin{a} on input line 3 ended by \\end{b}.', 9, '\\end{b}')), 3, 'one more error');
  assert.equal(await fail(err(undef, 7, '\\bar'), err('LaTeX Error: \\begin{a} on input line 30 ended by \\end{b}.', 36, '\\end{b}')), 3);
  assert.equal(await fail(err(undef, 7, '\\bar')), 3, 'one of them gone: no news');
  assert.equal(x.a.reported.errors, 1);
  assert.equal(await fail(err(undef, 7, '\\bar'), err('LaTeX Error: \\begin{a} on input line 3 ended by \\end{b}.', 9, '\\end{b}')), 4, 'and back');
  assert.equal(await fail(err(undef, 7, '\\bar', 'part.tex')), 5, 'in another file');
  x.a.build({ ok: true, diagnostics: [] });
  assert.equal(await fail(err(undef, 7, '\\bar', 'part.tex')), 6, 'fixed and broken again');
  // An agent's turn that ends with the error reported already says nothing.
  x.reports.taskStarted('t');
  x.agentWrites(x.a);
  x.a.build({ ok: false, diagnostics: [err(undef, 12, '\\bar', 'part.tex')] });
  x.reports.taskEnded('t');
  await sleep(REPORT);
  assert.equal(x.seen.length, 6);
  // Closed and opened again: afresh.
  x.reports.forget('a.tex');
  assert.equal(await fail(err('Lost.', 1, 'x')), 6, 'closed: nothing is reported');
  x.reports.watch(x.a);
  assert.equal(await fail(err(undef, 12, '\\bar', 'part.tex')), 7);
  x.done();
});

test('a file outside the repository: another program wrote it, so 3 s after the failure; a task that may have written it, or is changing this paper, holds it to its end (update39)', async () => {
  let writers = [];
  const x = setup(['a.tex', 'b.tex'], true, (files) => (files.includes('/notes/n.tex') ? writers : []));
  const b = x.papers['b.tex'];
  const outside = (p) => { p.pending = true; p.emit('pending', { file: '/notes/n.tex', outside: ['/notes/n.tex', '/repo/n.tex'] }); };
  x.reports.taskStarted('t');
  x.agentWrites(b, 'b.tex'); // at work on B
  b.build({ ok: true, diagnostics: [] });
  outside(x.a);
  x.a.build(bad('Oops'));
  await sleep(REPORT / 2);
  assert.deepEqual(x.seen, []);
  await sleep(REPORT * 2);
  assert.deepEqual(x.seen, ['a.tex'], 'the task does not touch A');
  outside(b);
  b.build(bad('Oops'));
  await sleep(REPORT * 3);
  assert.deepEqual(x.seen, ['a.tex'], 'it is changing B, though B was fine a moment ago');
  writers = ['t'];
  x.a.build({ ok: true, diagnostics: [] });
  outside(x.a);
  x.a.build(bad('By the task'));
  await sleep(REPORT * 3);
  assert.deepEqual(x.seen, ['a.tex'], 'its tool wrote the file');
  x.reports.taskEnded('t');
  await sleep(30);
  assert.deepEqual(x.seen, ['a.tex', 'a.tex', 'b.tex']);
  // Opened during a task that has changed it already: maybe that task's failure.
  x.reports.taskStarted('u');
  x.reports.forget('b.tex');
  b.changed = ['/repo/b.tex'];
  x.reports.watch(b);
  b.build(bad('Half done'));
  await sleep(REPORT * 3);
  assert.equal(x.seen.length, 3);
  x.reports.taskEnded('u');
  await sleep(30);
  assert.equal(x.seen.length, 4);
  x.done();
});

test('an icon layout saved with Build Diagnostics keeps its other icons', () => {
  const old = ['git', 'diagnostics', 'claude'];
  assert.ok(validActivityLayout(old));
  assert.deepEqual(visibleActivities(old), ['git', 'claude']);
  assert.deepEqual(cleanRepoSettings({ activityIcons: old }).activityIcons, ['git', 'claude']);
});

const paper = (body, more = '') => `\\documentclass{article}\n\\begin{document}\n${body}\n${more}\n\\end{document}\n`;
let wb = null;
before(async () => { if (!paperSkip) wb = await startWorkbench({ files: { 'a.tex': paper('Alpha text.', '\\input{part}'), 'part.tex': 'One.\n\nTwo.\n\nThree.\n', 'b.tex': paper('Bravo text.') } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const panelOf = (page) => page.eval(`(() => { const p = [...document.querySelectorAll('.build-panel')].find((e) => e.offsetParent); return p ? { root: p.dataset.buildPanel, by: p.dataset.by, state: p.querySelector('[data-build-state]')?.dataset.buildState, page: p.querySelector('[role=tab][aria-selected=true]').dataset.page } : null; })()`);
const waitPanel = (page, js, ms = 20000) => page.waitFor(`(() => { const p = [...document.querySelectorAll('.build-panel')].find((e) => e.offsetParent); return ${js}; })()`, ms);
const badge = (page) => page.eval(`document.querySelector('.build-split .badge')?.textContent || null`);
const toasts = (page) => page.eval(`[...document.querySelectorAll('.toast.error')].map((e) => e.textContent)`);
const buildMenu = async (page, label) => {
  await page.click('.build-chevron');
  await page.waitFor(`[...document.querySelectorAll('.context-menu .menu-item')].some((e) => e.textContent === ${JSON.stringify(label)})`);
  await page.eval(`[...document.querySelectorAll('.context-menu .menu-item')].find((e) => e.textContent === ${JSON.stringify(label)}).click()`);
};

test('an agent breaks the paper, writes on, pauses and fixes it: builds run and the PDF refreshes during the turn, nothing is reported; left broken, the panel opens when the turn ends', { skip: paperSkip }, async () => {
  await wb.build('a.tex');
  const page = await wb.open('a.tex');
  const v0 = (await wb.status('a.tex')).version;
  wb.script({ pause: 200, blocks: [
    { type: 'write', files: { 'part.tex': 'One.\n\n\\brokencommand\n\nThree.\n' } }, { type: 'text', text: 'I changed the part.' }, { type: 'sleep', ms: 5000 },
    { type: 'write', files: { 'part.tex': 'One.\n\nTwo, fixed.\n\nThree.\n' } }, { type: 'text', text: 'Now it is fixed.' }, { type: 'sleep', ms: 5000 }, { type: 'text', text: 'The end.' }] });
  await wb.ask(page, 'Change the part.');
  await wb.until(async () => (await wb.status('a.tex')).ok === false, 15000, 'the failing build');
  await sleep(3400);
  assert.equal(await panelOf(page), null);
  assert.deepEqual(await toasts(page), []);
  assert.equal(await badge(page), null);
  // The good build's PDF arrives while the turn still runs.
  await wb.until(async () => { const s = await wb.status('a.tex'); return s.ok && s.version !== v0; }, 15000, 'the good build');
  assert.equal(await page.eval(`!!document.querySelector('.agent-panel .running-line')`), true, 'the turn still runs');
  await wb.idle(page);
  await sleep(500);
  assert.equal(await panelOf(page), null);
  // A turn that ends with the paper broken.
  wb.script({ blocks: [{ type: 'write', files: { 'part.tex': 'One.\n\n\\brokencommand\n\nThree.\n' } }, { type: 'text', text: 'Done.' }] });
  await wb.ask(page, 'Break it.');
  await wb.idle(page);
  await waitPanel(page, `p && p.dataset.by === 'auto' && p.querySelector('.diag.error')`);
  assert.equal(await badge(page), '1');
  assert.deepEqual(await toasts(page), [], 'the panel is the alert');
  // The error is in the included file: a click goes there, in this tab.
  await page.eval(`document.querySelector('.build-panel .diag.error').click()`);
  await page.waitFor(`[...document.querySelectorAll('.cm-activeLine, .cm-line')].some((e) => e.textContent.includes('brokencommand') && e.offsetParent)`);
  assert.equal(await page.eval(`document.querySelectorAll('[role=tab][data-tab-id]').length`), 1);
  // Fixed: a panel that opened by itself closes, and the badge goes.
  wb.write('part.tex', 'One.\n\nTwo.\n\nThree.\n');
  await page.waitFor(`![...document.querySelectorAll('.build-panel')].some((e) => e.offsetParent) && !document.querySelector('.build-split .badge')`, 20000);
  assert.deepEqual(page.errors, []);
});

test('the user breaks B while an agent works on A: B\'s panel after 3 s, no notification; A\'s failure at its turn\'s end as a notification that opens A\'s panel; collapsed stays collapsed; opened by hand it stays and shows success', { skip: paperSkip }, async () => {
  wb.write('part.tex', 'One.\n\nTwo.\n\nThree.\n');
  await wb.build('a.tex');
  await wb.build('b.tex');
  const page = await wb.open('b.tex');
  await wb.file(page, 'a.tex');
  wb.script({ pause: 100, blocks: [{ type: 'write', files: { 'a.tex': paper('\\agentmistake', '\\input{part}') } }, { type: 'text', text: 'Editing A.' }, { type: 'sleep', ms: 11000 }, { type: 'text', text: 'Done.' }] });
  await wb.ask(page, 'Edit A.');
  await wb.tab(page, 'b.tex');
  const save = async (rel, text) => { const f = await wb.get('/api/repo/file', { repo: wb.repo, path: rel }); await wb.put('/api/repo/file', { repo: wb.repo, path: rel, text, expectedMtime: f.mtimeMs }); };
  await save('b.tex', paper('\\usermistake'));
  await wb.until(async () => (await wb.status('b.tex')).ok === false, 15000, 'the failing build of B');
  const t0 = Date.now();
  await waitPanel(page, `p && p.dataset.buildPanel === 'b.tex' && p.dataset.by === 'auto'`, 8000);
  assert.ok(Date.now() - t0 > 2300, `after 3 s (${Date.now() - t0} ms)`);
  assert.equal(await badge(page), '1');
  assert.deepEqual(await toasts(page), []);
  // At the bottom of the whole document area, in each view.
  for (const view of ['tex', 'pdf', 'split']) {
    await page.click(`.toolbar [data-view=${view}]`);
    const r = await page.waitFor(`(() => { const p = document.querySelector('.build-panel').getBoundingClientRect(); const t = document.querySelector('.paper-tab').getBoundingClientRect(); return { left: Math.abs(p.left - t.left), right: Math.abs(p.right - t.right), bottom: Math.abs(p.bottom - t.bottom) }; })()`);
    assert.ok(r.left < 2 && r.right < 2 && r.bottom < 2, `${view} ${JSON.stringify(r)}`);
  }
  // Resized by its top edge.
  const g = await page.center('.build-panel-grip');
  const h0 = await page.eval(`document.querySelector('.build-panel').offsetHeight`);
  await page.drag(g.x, g.y, g.x, g.y - 80);
  assert.ok(Math.abs(await page.eval(`document.querySelector('.build-panel').offsetHeight`) - h0 - 80) < 12);
  // Collapsed: the same failure (a build with the same error) doesn't open it again.
  await page.click('[data-action=collapse-build-panel]');
  assert.equal(await panelOf(page), null);
  await save('b.tex', paper('\\usermistake more'));
  // Meanwhile A's turn ends with a failing build: a notification.
  await page.waitFor(`[...document.querySelectorAll('.toast.error')].some((e) => e.textContent.startsWith('a.tex'))`, 25000);
  await sleep(1500);
  assert.equal(await panelOf(page), null, 'still collapsed');
  // Another failure opens it.
  await save('b.tex', paper('\\usermistake', '\\another'));
  await waitPanel(page, `p && p.dataset.buildPanel === 'b.tex' && p.querySelectorAll('.diag.error').length === 2`);
  assert.equal(await badge(page), '2');
  await page.click('.toast .toast-link');
  await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]').textContent.includes('a.tex')`);
  await waitPanel(page, `p && p.dataset.buildPanel === 'a.tex' && p.textContent.includes('agentmistake')`);
  assert.equal((await toasts(page)).length, 0);
  // Opened by hand (the notification, or the Build menu): stays, and shows the success; the Log page.
  await save('a.tex', paper('Alpha text.', '\\input{part}'));
  await waitPanel(page, `p && p.querySelector('[data-build-state=ok]')`);
  assert.equal(await badge(page), null);
  await buildMenu(page, 'View build log');
  await waitPanel(page, `p.querySelector('.build-log')?.textContent.includes('This is')`);
  // B's panel opened by itself: fixed, it is gone.
  await save('b.tex', paper('Bravo text.'));
  await wb.until(async () => (await wb.status('b.tex')).ok, 20000);
  await wb.tab(page, 'b.tex');
  await sleep(300);
  assert.equal(await panelOf(page), null);
  await buildMenu(page, 'Build Diagnostics');
  assert.deepEqual(await panelOf(page), { root: 'b.tex', by: 'user', state: 'ok', page: 'diagnostics' });
  assert.equal(await page.eval(`!!document.querySelector('[data-activity=diagnostics]')`), false);
  assert.deepEqual(page.errors, []);
});

test('on a phone, Build Diagnostics in the … menu opens the same panel', { skip: paperSkip }, async () => {
  wb.write('b.tex', paper('Bravo text on a phone.'));
  await wb.build('b.tex');
  const page = await wb.open('b.tex', { phone: true });
  await page.click('.m-toolbar .menu-toggle');
  await page.click('.menu [data-action=build-diagnostics]');
  await waitPanel(page, `p && p.querySelector('[data-build-state=ok]')`);
  const w = await page.eval(`[document.querySelector('.build-panel').offsetWidth, innerWidth]`);
  assert.equal(w[0], w[1]);
  assert.deepEqual(page.errors, []);
});
