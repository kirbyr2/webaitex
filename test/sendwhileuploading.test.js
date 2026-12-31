// Sending while images are still uploading (update39 §10): the message waits
// in the conversation's queue on the server, with each image's progress, and
// the agent receives it complete; new conversations stay apart; what waits
// behind it, taking it back, a cut connection, an image that can't be
// uploaded, a page that is closed, other devices. The three agents, on a
// throttled network, on a computer and a phone.
import './fixtures/pageaddress.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { pageUrl } from './fixtures/browser.mjs';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { paste, pick, chips, received, IMAGES } from './fixtures/images.mjs';

let wb = null;
const FILES = { 'a.md': '# A\n\nSome words to select here.\n', 'b.md': '# B\n\nAnother document.\n' };
before(async () => { if (!skip) wb = await startWorkbench({ files: FILES, env: { FAKE_CLAUDE_SESSION: 'unique' } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async (t) => {
  if (!wb) return;
  if (process.env.SHOTS && !t.passed) for (const [i, p] of wb.pages.entries()) await shot(p, `failed-${t.name.slice(0, 12).replace(/\W/g, '')}-${i}`).catch(() => {});
  for (const c of (await wb.get('/api/agents/queues', { repo: wb.repo })).queues) for (const i of c.items) await wb.post('/api/agents/queue', { action: 'remove', agent: c.agent, repo: wb.repo, key: c.key, id: i.id });
  await wb.reset();
  for (const d of ['claude/projects', 'codex', 'agy']) fs.rmSync(path.join(wb.tmp, d), { recursive: true, force: true });
  fs.mkdirSync(path.join(wb.tmp, 'codex'), { recursive: true });
  fs.mkdirSync(path.join(wb.tmp, 'agy'), { recursive: true });
  wb.script();
});

const SLOW = 90000; // bytes a second
const panel = (agent) => `.agent-panel[data-agent=${agent}]`;
const three = (kb = 70) => [['one.png', kb, IMAGES.red], ['two.png', kb, IMAGES.green], ['three.png', kb, IMAGES.blue]];
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
async function show(page, agent) {
  await page.waitFor(`!!document.querySelector('.md-doc p')`); // (the workspace is back, with its panel)
  if (!(await page.eval(`!!document.querySelector('${panel(agent)}')`))) await page.click(`[data-activity=${agent}]`);
  await page.waitFor(`!!document.querySelector('${panel(agent)} textarea.general-input')`);
}
const field = (agent) => `${panel(agent)} textarea.general-input`;
const type = async (page, agent, text) => { await page.eval(`document.querySelector('${field(agent)}').focus()`); await page.type(text); };
const enter = (page) => page.key('Enter', 'Enter', 13);
const sendState = (page, agent) => page.eval(`(() => { const b = document.querySelector('${panel(agent)} [data-action=send]'); return [b.textContent, b.disabled]; })()`);
/** The queue as the page shows it: [label (without its numbers), text, images: [state]] each. */
const queue = (page, agent) => page.eval(`[...document.querySelectorAll('${panel(agent)} [data-queue-id]')].map((e) => [e.querySelector('.queued-label').textContent.replace(/ (\\d\\/\\d · )?\\d+%/, ''), e.querySelector('.queued-md')?.innerText.trim() || '', [...e.querySelectorAll('[data-awaits]')].map((x) => x.className.replace('queued-image ', ''))])`);
const queued = (page, agent, n) => page.waitFor(`document.querySelectorAll('${panel(agent)} [data-queue-id]').length === ${n}`, 20000);
const got = (agent) => Object.values(received(wb, agent)).filter((l) => l.length);
const gotAll = (agent, n) => wb.until(() => { const l = got(agent); return l.flat().length >= n && l; }, 40000, `${n} messages at ${agent}`);
const words = (m) => m.text.split('\n').filter(Boolean).at(-1);
const plain = (l) => l.map((c) => c.map((m) => [words(m), m.images]));
const newTab = (page, agent) => page.click(`${panel(agent)} .conv-new`);
const tabs = (page, agent) => page.eval(`[...document.querySelectorAll('${panel(agent)} [data-conv-tab]')].map((e) => [e.dataset.title, e.getAttribute('aria-selected') === 'true'])`);
const act = (page, agent, action, n = 0) => page.eval(`document.querySelectorAll('${panel(agent)} [data-queue-id] [data-action=${action}]')[${n}].click()`);

for (const agent of ['claude', 'codex', 'antigravity']) {
  test(`${agent}: sent at once with three images uploading, in a new conversation: the input clears, the message shows their progress, one message arrives with the text and the images in order; one sent right after it arrives second; another conversation and document meanwhile`, { skip, timeout: 180000 }, async () => {
    const page = await wb.open('a.md');
    await show(page, agent);
    await page.network({ up: SLOW });
    await paste(page, field(agent), three(150));
    await type(page, agent, 'Look at these');
    assert.deepEqual(await sendState(page, agent), ['Send', false]);
    await enter(page);
    // At once: an empty input, and the message above it with its images.
    await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-queue-id] [data-awaits]').length === 3`, 1500);
    assert.deepEqual(await page.eval(`[document.querySelector('${field(agent)}').value, document.querySelectorAll('${panel(agent)} .general .attach-chip').length]`), ['', 0]);
    assert.deepEqual((await queue(page, agent)).map((x) => x.slice(0, 2)), [['Uploading images, sends when done', 'Look at these']]);
    assert.deepEqual(await tabs(page, agent), [['Look at these', true]], 'a tab of its own, called after its message');
    assert.equal(await page.eval(`!!document.querySelector('${panel(agent)} [data-queue-id] .steer-btn')`), false);
    await page.waitFor(`[...document.querySelectorAll('${panel(agent)} [data-awaits] .upload-state')].some((e) => { const n = parseInt(e.textContent, 10); return n > 5 && n < 100; })`);
    await shot(page, `uploading-${agent}`);
    // The next one, without images: behind it.
    await type(page, agent, 'And then this');
    assert.deepEqual(await sendState(page, agent), ['Queue', false]);
    await enter(page);
    await queued(page, agent, 2);
    assert.deepEqual((await queue(page, agent)).map((x) => x[0]), ['Uploading images, sends when done', 'Queued']);
    // Another conversation (not held up) and another document.
    await newTab(page, agent);
    await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-queue-id]').length === 0`);
    await type(page, agent, 'Elsewhere');
    await enter(page);
    await wb.file(page, 'b.md');
    assert.equal((await gotAll(agent, 1)).flat().map(words)[0], 'Elsewhere', 'other conversations are not affected');
    const all = plain(await gotAll(agent, 3)).sort((a, b) => b.length - a.length);
    assert.deepEqual(all, [[['Look at these', ['red', 'green', 'blue']], ['And then this', []]], [['Elsewhere', []]]]);
    await page.click(`[data-activity=${agent}]`);
    await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-conv-tab]').length === 2 && !document.querySelector('${panel(agent)} [data-conv-tab^="new"]')`, 20000);
    await page.eval(`[...document.querySelectorAll('${panel(agent)} [data-conv-tab]')].find((e) => e.dataset.title.startsWith('Look')).click()`);
    await page.waitFor(`document.querySelectorAll('${panel(agent)} .msg.user').length === 2 && document.querySelectorAll('${panel(agent)} .msg.user .msg-images img').length === 3`, 20000);
    assert.deepEqual(page.errors, []);
  });
}

test('two new conversations with one agent, both with images uploading, and one in another repository: each message arrives in its own conversation', { skip, timeout: 180000 }, async () => {
  const other = path.join(wb.tmp, 'second');
  fs.mkdirSync(other, { recursive: true });
  execFileSync('git', ['init', '-q', other]);
  fs.writeFileSync(path.join(other, 'a.md'), '# Second\n\nA paragraph.\n');
  for (const agent of ['claude', 'codex']) {
    const page = await wb.open('a.md');
    await show(page, agent);
    await page.network({ up: SLOW });
    await paste(page, field(agent), [['one.png', 90, IMAGES.red]]);
    await type(page, agent, 'First conversation');
    await enter(page);
    await newTab(page, agent);
    await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-queue-id]').length === 0`);
    await paste(page, field(agent), [['two.png', 90, IMAGES.green]]);
    await type(page, agent, 'Second conversation');
    await enter(page);
    await queued(page, agent, 1);
    assert.deepEqual(await tabs(page, agent), [['First conversation', false], ['Second conversation', true]]);
    await shot(page, `two-new-${agent}`);
    // A third one in another repository, from another page.
    const page2 = await wb.browser.newPage(pageUrl(wb.base, other, 'a.md'));
    await show(page2, agent);
    await page2.network({ up: SLOW });
    await paste(page2, field(agent), [['three.png', 90, IMAGES.blue]]);
    await type(page2, agent, 'In the other repository');
    await enter(page2);
    const all = plain(await gotAll(agent, 3)).map((c) => c[0]).sort((a, b) => a[0].localeCompare(b[0]));
    assert.deepEqual(all, [['First conversation', ['red']], ['In the other repository', ['blue']], ['Second conversation', ['green']]]);
    await wb.until(async () => (await tabs(page, agent)).length === 2 && !(await page.eval(`!!document.querySelector('${panel(agent)} [data-conv-tab^="new"]')`)), 20000, 'their ids');
    assert.deepEqual((await tabs(page, agent)).map((x) => x[0]), ['First conversation', 'Second conversation'], 'in their places');
    assert.deepEqual([...page.errors, ...page2.errors], []);
    await page2.close();
    await wb.post('/api/repo/workspace/patch', { repo: other, patch: { draftStore: null, tabs: [], activeTabId: null, conversations: null } });
    await wb.reset();
  }
});

test('while the agent is replying, from a Note, and with Force send now during a usage limit: always complete; Steer once its images are in', { skip, timeout: 180000 }, async () => {
  const page = await wb.open('a.md');
  const agent = 'claude';
  await show(page, agent);
  wb.script({ blocks: [{ type: 'sleep', ms: 9000 }, { type: 'text', text: 'A long reply.' }] });
  await type(page, agent, 'Begin');
  await enter(page);
  await page.waitFor(`!!document.querySelector('${panel(agent)} .running-line')`);
  // From a Note, its image in the Note.
  await page.click('.toolbar [data-tool=text]');
  const p = await page.eval(`(() => { const n = document.querySelector('.md-doc p').firstChild; const r = document.createRange(); r.setStart(n, 5); r.setEnd(n, 10); const b = r.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2, b.right - 1]; })()`);
  await page.drag(p[0], p[1], p[2], p[1]);
  await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
  await page.network({ up: SLOW });
  await paste(page, '.note-popup textarea', [['note.png', 120, IMAGES.green]]);
  await page.eval(`document.querySelector('.note-popup textarea').focus()`);
  await page.type('About this word');
  assert.deepEqual(await page.eval(`(() => { const b = document.querySelector('.note-popup [data-action=note-send]'); return [b.disabled, b.dataset.sendState]; })()`), [false, 'queue']);
  await page.click('.note-popup [data-action=note-send]');
  await page.waitFor(`!document.querySelector('.note-popup')`);
  await queued(page, agent, 1);
  assert.equal((await queue(page, agent))[0][0], 'Uploading images, sends when done');
  assert.equal(await page.eval(`!!document.querySelector('${panel(agent)} .steer-btn')`), false, 'no Steer before the image is in');
  await page.waitFor(`document.querySelector('${panel(agent)} [data-queue-id] .queued-label')?.textContent === 'Queued'`, 9000);
  assert.equal(await page.eval(`!!document.querySelector('${panel(agent)} .steer-btn')`), true);
  let [c] = await gotAll(agent, 2);
  assert.deepEqual([c[1].images, /About this word/.test(c[1].text)], [['green'], true]);
  await wb.idle(page);
  // A usage limit; Force send now while the images are on their way.
  await page.network({});
  wb.script({ limit: 'after', resetsAt: Math.floor(Date.now() / 1000) + 7200 });
  await type(page, agent, 'Reach the limit');
  await enter(page);
  await page.waitFor(`!!document.querySelector('${panel(agent)} [data-queue-id]')`, 20000);
  await act(page, agent, 'unqueue'); // (the continuation)
  await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-queue-id]').length === 0 && /usage limit has reset/.test(document.querySelector('${field(agent)}').value)`);
  await page.eval(`(() => { const f = document.querySelector('${field(agent)}'); f.focus(); f.select(); })()`);
  await page.network({ up: SLOW });
  await type(page, agent, 'Held and forced');
  await paste(page, field(agent), [['a.png', 150, IMAGES.red], ['b.png', 150, IMAGES.blue]]);
  await page.click(`${panel(agent)} [data-action=send]`);
  await queued(page, agent, 1);
  assert.equal((await queue(page, agent))[0][0], 'Uploading images');
  const before = got(agent).flat().length;
  await page.eval(`[...document.querySelectorAll('${panel(agent)} button')].find((b) => b.textContent === 'Force send now').click()`);
  await page.waitFor(`/^Uploading images (\\d\\/\\d · )?\\d+%, sends when done$/.test(document.querySelector('${panel(agent)} [data-queue-id] .queued-label')?.textContent)`);
  assert.equal(got(agent).flat().length, before, 'never without its images');
  [c] = await gotAll(agent, before + 1);
  assert.deepEqual([words(c.at(-1)), c.at(-1).images], ['Held and forced', ['red', 'blue']]);
  assert.deepEqual(page.errors, []);
});

test('taken back while uploading: the text and the images with their progress; removed: Reopen has it; the message behind it goes', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  const agent = 'claude';
  await show(page, agent);
  await page.network({ up: 60000 });
  await paste(page, field(agent), three(100));
  await type(page, agent, 'Not yet');
  await enter(page);
  await queued(page, agent, 1);
  await type(page, agent, 'Behind it');
  await enter(page);
  await queued(page, agent, 2);
  await sleep(400);
  await act(page, agent, 'unqueue');
  await page.waitFor(`document.querySelector('${field(agent)}').value === 'Not yet'`);
  const back = await chips(page, `${panel(agent)} .general`);
  assert.deepEqual(back.map((x) => x[0]), ['one.png', 'two.png', 'three.png']);
  assert.ok(back.some((x) => x[1] === 'uploading'), JSON.stringify(back));
  assert.deepEqual(plain(await gotAll(agent, 1)), [[['Behind it', []]]], 'what waited behind it goes');
  await wb.idle(page);
  // Changed and sent again: complete, once.
  await page.eval(`(() => { const f = document.querySelector('${field(agent)}'); f.focus(); f.setSelectionRange(0, f.value.length); })()`);
  await page.type('Now');
  await enter(page);
  assert.deepEqual(plain(await gotAll(agent, 2)), [[['Behind it', []], ['Now', ['red', 'green', 'blue']]]]);
  await wb.idle(page);
  // Removed: not sent; Reopen brings it back with its image.
  await paste(page, field(agent), [['four.png', 100, IMAGES.grey]]);
  await type(page, agent, 'Never mind');
  await enter(page);
  await queued(page, agent, 1);
  await act(page, agent, 'remove-queued');
  await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-queue-id]').length === 0 && !!document.querySelector('.toast [data-action=reopen-draft]')`);
  assert.equal(await page.eval(`document.querySelector('${field(agent)}').value`), '');
  await page.eval(`document.querySelector('.toast [data-action=reopen-draft]').click()`);
  await page.waitFor(`document.querySelector('${field(agent)}').value === 'Never mind' && document.querySelectorAll('${panel(agent)} .general .attach-chip:not([data-phase])').length === 1`, 20000);
  assert.equal(got(agent).flat().length, 2);
  // A new conversation whose only message is taken back is a blank one again.
  await newTab(page, agent);
  await paste(page, field(agent), [['five.png', 100, IMAGES.red]]);
  await type(page, agent, 'Alone');
  await enter(page);
  await queued(page, agent, 1);
  await act(page, agent, 'unqueue');
  await page.waitFor(`document.querySelector('${field(agent)}').value.includes('Alone')`);
  assert.deepEqual((await tabs(page, agent)).at(-1), ['New conversation', true]);
  assert.deepEqual((await wb.get('/api/agents/queues', { repo: wb.repo })).queues.filter((c) => c.items.length || c.fresh), []);
  assert.deepEqual(page.errors, []);
});

test('phone: three photos and Send at once; the connection cut for a while, then the page back in front: the uploads go on by themselves, those already in are not sent again', { skip, timeout: 120000 }, async () => {
  const agent = 'claude';
  const count = `window.__puts = []; const open = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (m, u, ...r) { if (m === 'PUT' && /attachment/.test(u)) window.__puts.push(new URL(u, location.href).searchParams.get('id')); return open.call(this, m, u, ...r); };`;
  const line = await wb.tunnel();
  const page = await wb.open('a.md', { phone: true, init: count, base: line.base });
  await page.eval(`document.querySelector('.m-drawer-btn').click()`);
  await page.waitFor(`!!document.querySelector('.m-panes [data-pane=${agent}]')`);
  await page.eval(`document.querySelector('.m-panes [data-pane=${agent}]').click()`);
  await page.waitFor(`!!document.querySelector('.composer-row [data-action=attach-images]')`);
  await page.network({ up: SLOW });
  await pick(page, '.composer-row', [['one.png', 15, IMAGES.red], ['two.png', 200, IMAGES.green], ['three.png', 200, IMAGES.blue]]);
  await type(page, agent, 'From the phone');
  await page.eval(`document.querySelector('${panel(agent)} [data-action=send]').click()`);
  await queued(page, agent, 1);
  await shot(page, 'uploading-phone');
  const fits = await page.eval(`(() => { const r = document.querySelector('${panel(agent)} [data-queue-id]').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()`);
  assert.ok(fits);
  await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-awaits]').length === 2`, 20000); // the small one is in
  line.cut();
  await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-awaits].lost').length === 2`, 20000);
  assert.equal((await queue(page, agent))[0][0], 'Uploading images, sends when done', 'still on its way');
  await shot(page, 'interrupted-phone');
  await sleep(5000);
  assert.equal(got(agent).length, 0);
  assert.equal((await queue(page, agent))[0][0], 'Uploading images, sends when done', 'also after a while');
  await page.network({ up: 400000 });
  line.mend();
  await page.eval(`document.dispatchEvent(new Event('visibilitychange'))`); // the page is back in front
  await gotAll(agent, 1);
  assert.deepEqual(plain(got(agent)), [[['From the phone', ['red', 'green', 'blue']]]]);
  const puts = await page.eval('window.__puts');
  const first = puts[0];
  assert.equal(puts.filter((x) => x === first).length, 1, 'the first was in already');
  assert.deepEqual(page.errors, []);
});

/** An image the server can't take: a .heic that is none. */
const bad = (page, f) => page.eval(`(async () => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(250000)], 'bad.heic', { type: 'image/heic' })); document.querySelector(${q(f)}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })); await new Promise((r) => setTimeout(r, 60)); })()`);

test('an image that fails for good: Not sent with the reason, a notice when something else is shown, and each choice: Retry, Send without this image, Back to editing', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('a.md');
  const agent = 'claude';
  await show(page, agent);
  const send = async (text) => {
    await page.network({ up: 120000 });
    await paste(page, field(agent), [['good.png', 40, IMAGES.red]]);
    await bad(page, field(agent));
    await type(page, agent, text);
    await enter(page);
    await queued(page, agent, 1);
  };
  const failed = () => page.waitFor(`document.querySelector('${panel(agent)} [data-queue-id] .queued-label')?.textContent === 'Not sent'`, 20000);
  await send('With a bad one');
  await type(page, agent, 'Behind');
  await enter(page);
  // Something else is shown: a notice leads back to it.
  await page.click('[data-activity=files]');
  await page.waitFor(`!!document.querySelector('.toast [data-action=show-unsent]')`, 20000);
  assert.match(await page.eval(`document.querySelector('.toast.error').textContent`), /A message to Claude was not sent: an image is missing/);
  await page.eval(`document.querySelector('.toast [data-action=show-unsent]').click()`);
  await page.waitFor(`!!document.querySelector('${panel(agent)} [data-queue-id]')`);
  await failed();
  await shot(page, 'failed-queue');
  assert.match(await page.eval(`document.querySelector('${panel(agent)} .queued-error').textContent`), /bad\.heic: This image couldn’t be converted/);
  assert.equal(got(agent).length, 0, 'it stays where it is, and so does what is behind it');
  // Retry: it fails again.
  await act(page, agent, 'retry-images');
  await page.waitFor(`document.querySelector('${panel(agent)} [data-queue-id] .queued-label').textContent !== 'Not sent'`);
  await failed();
  await act(page, agent, 'send-without');
  assert.deepEqual(plain(await gotAll(agent, 2)), [[['With a bad one', ['red']], ['Behind', []]]]);
  await wb.idle(page);
  // Back to editing: the failed image is there with its reason; removed, the rest is sent.
  await send('Once more');
  await failed();
  await act(page, agent, 'unqueue');
  await page.waitFor(`document.querySelector('${field(agent)}').value === 'Once more'`);
  const c = await chips(page, `${panel(agent)} .general`);
  assert.deepEqual(c.map((x) => x[1]), ['done', 'failed']);
  assert.match(c[1][2], /couldn’t be converted/);
  assert.deepEqual(await sendState(page, agent), ['Send', true], 'one that failed before Send is dealt with first');
  await page.eval(`document.querySelector('${panel(agent)} .general [data-phase=failed] .chip-x').click()`);
  await enter(page);
  const [l] = plain(await gotAll(agent, 3));
  assert.deepEqual(l[2], ['Once more', ['red']]);
  assert.deepEqual(page.errors, []);
});

test('the page reloaded while uploading: it asks first; the text and the images already in are kept, the message says what is missing, and the image can be added again or left out; another device shows it as waiting', { skip, timeout: 150000 }, async () => {
  const agent = 'codex';
  const page = await wb.open('a.md');
  await show(page, agent);
  const device = await wb.open('a.md');
  await show(device, agent);
  const send = async (text) => {
    await page.front();
    await page.network({ up: 40000 });
    await paste(page, field(agent), [['small.png', 8, IMAGES.red], ['big.png', 400, IMAGES.blue]]);
    await type(page, agent, text);
    await enter(page);
    await page.waitFor(`document.querySelectorAll('${panel(agent)} [data-queue-id] [data-awaits]').length === 1`, 20000); // the small one is in
  };
  // The conversation shown after a reload is the one the workspace was saved with last, here or on the other device: its tab leads to it.
  const opened = async (p) => {
    await p.waitFor(`!!document.querySelector('${panel(agent)} [data-conv-tab^=new-]')`, 10000);
    await p.eval(`document.querySelector('${panel(agent)} [data-conv-tab^=new-]').click()`);
  };
  await send('Survives');
  // The other device: waiting for images, no progress of its own.
  await device.front();
  await device.waitFor(`document.querySelectorAll('${panel(agent)} [data-conv-tab]').length > 1`, 10000);
  await device.eval(`document.querySelector('${panel(agent)} [data-conv-tab^=new-]').click()`);
  await queued(device, agent, 1);
  assert.deepEqual(await queue(device, agent), [['Waiting for images', 'Survives', ['elsewhere']]]);
  await shot(device, 'other-device');
  await page.front();
  await page.goto(wb.url('a.md'));
  assert.deepEqual(page.asked, ['beforeunload'], 'asked before leaving');
  await show(page, agent);
  await opened(page, agent);
  await queued(page, agent, 1);
  await page.waitFor(`document.querySelector('${panel(agent)} [data-queue-id] .queued-label')?.textContent === 'Not sent'`, 10000);
  assert.match(await page.eval(`document.querySelector('${panel(agent)} .queued-error').textContent`), /big\.png: The page it was added on was closed before it was uploaded/);
  await shot(page, 'missing-after-reload');
  // Added again: complete, in its place.
  await page.eval(`(async () => { ${'const c = document.createElement("canvas"); c.width = c.height = 40; const x = c.getContext("2d"); x.fillStyle = "rgb(40,60,200)"; x.fillRect(0, 0, 40, 40); const f = new File([await new Promise((r) => c.toBlob(r, "image/png"))], "again.png", { type: "image/png" });'} const dt = new DataTransfer(); dt.items.add(f); const i = document.querySelector('${panel(agent)} .queued-choices input[type=file]'); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  assert.deepEqual(plain(await gotAll(agent, 1)), [[['Survives', ['red', 'blue']]]]);
  await wb.idle(page);
  await page.goto(wb.url('a.md'));
  await show(page, agent);
  assert.equal(page.asked.length, 1, 'not asked with everything uploaded');
  // Again, and taken back after the reload: the missing one has its place in the draft, to be added again or removed.
  await send('Taken back');
  await page.goto(wb.url('a.md'));
  await show(page, agent);
  await page.waitFor(`document.querySelector('${panel(agent)} [data-queue-id] .queued-label')?.textContent === 'Not sent'`, 10000);
  await act(page, agent, 'unqueue');
  await page.waitFor(`document.querySelector('${field(agent)}').value === 'Taken back' && !!document.querySelector('${panel(agent)} .general [data-missing]')`);
  assert.deepEqual(await sendState(page, agent), ['Send', true]);
  await shot(page, 'missing-in-draft');
  await page.eval(`document.querySelector('${panel(agent)} .general [data-action=remove-missing]').click()`);
  await page.eval(`document.querySelector('${field(agent)}').focus()`);
  await enter(page);
  const [l] = plain(await gotAll(agent, 2));
  assert.deepEqual(l[1], ['Taken back', ['red']]);
  assert.deepEqual([...page.errors, ...device.errors], []);
});

test('a queued message goes out while another device has the same conversation: what is written right after it is not saved over by that device, also when it saves late', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('a.md');
  await show(page, 'claude');
  // The other device's timers run late, as in a tab in the background.
  const device = await wb.open('a.md', { init: '{ const real = window.setTimeout; window.setTimeout = (f, ms, ...a) => real(f, ms === 500 ? 2500 : ms, ...a); }' });
  await show(device, 'claude');
  await sleep(3000); // (what opening it changed is saved)
  await page.front();
  wb.script({ blocks: [{ type: 'sleep', ms: 1500 }, { type: 'text', text: 'First reply.' }] });
  await type(page, 'claude', 'First');
  await enter(page);
  await page.waitFor(`!!document.querySelector('${panel('claude')} .running-line')`);
  await type(page, 'claude', 'Second');
  await enter(page);
  await queued(page, 'claude', 1);
  await gotAll('claude', 2); // (the queue has sent it)
  await type(page, 'claude', 'Written right after it');
  await sleep(4500);
  assert.equal(await page.eval(`document.querySelector('${field('claude')}').value`), 'Written right after it');
  const texts = async () => Object.values((await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace.draftStore.elements).map((x) => x.text);
  assert.deepEqual(await texts(), ['Written right after it']);
  await page.goto(wb.url('a.md'));
  await show(page, 'claude');
  await page.waitFor(`document.querySelector('${field('claude')}').value === 'Written right after it'`);
  // The other device has it too, and nothing of the messages that were sent.
  assert.equal(await device.eval(`document.querySelector('${field('claude')}').value`), 'Written right after it');
  // The same when a message is steered into the running reply.
  await wb.idle(page);
  wb.script({ blocks: [{ type: 'sleep', ms: 5000 }, { type: 'text', text: 'Third reply.' }] });
  await page.eval(`document.querySelector('${field('claude')}').focus()`);
  await enter(page);
  await page.waitFor(`!!document.querySelector('${panel('claude')} .running-line')`);
  await type(page, 'claude', 'Steered');
  await enter(page);
  await queued(page, 'claude', 1);
  await page.click(`${panel('claude')} [data-queue-id] .steer-btn`);
  await page.waitFor(`!document.querySelector('${panel('claude')} [data-queue-id]')`);
  await type(page, 'claude', 'After steering');
  await sleep(4500);
  assert.equal(await page.eval(`document.querySelector('${field('claude')}').value`), 'After steering');
  assert.deepEqual(await texts(), ['After steering']);
  assert.equal(await device.eval(`document.querySelector('${field('claude')}').value`), 'After steering');
  assert.deepEqual([...page.errors, ...device.errors], []);
});

test('reloaded while the workspace is still being saved (a slow connection): the text and the image are kept, as typed and just sent', { skip, timeout: 60000 }, async () => {
  // With window.slow, nothing reaches the server but what is made to outlive the page.
  const page = await wb.open('a.md', { init: `{ const real = window.fetch; window.fetch = (u, o) => (window.slow && o && o.method !== 'GET' && !o.keepalive ? new Promise(() => {}) : real(u, o)); }` });
  await show(page, 'claude');
  await paste(page, field('claude'), [['small.png', 8, IMAGES.red]]);
  await page.waitFor(`!!document.querySelector('${panel('claude')} .general .attach-chip:not([data-phase])')`);
  await sleep(900); // (saved)
  await page.eval('window.slow = true');
  await type(page, 'claude', 'Not yet anywhere');
  await sleep(800); // (its save has begun, and nothing changes after it)
  await page.goto(wb.url('a.md'));
  await show(page, 'claude');
  const draft = () => page.eval(`[document.querySelector('${field('claude')}').value, document.querySelectorAll('${panel('claude')} .general .attach-chip').length]`);
  await wb.until(async () => (await draft())[1] === 1);
  assert.deepEqual(await draft(), ['Not yet anywhere', 1]);
  await page.eval('window.slow = true');
  await enter(page);
  await sleep(900);
  await page.goto(wb.url('a.md'));
  await show(page, 'claude');
  // (Back as a draft, the selected one or a tab beside it.)
  await wb.until(async () => { await page.eval(`[...document.querySelectorAll('.draft-tab')].find((x) => x.innerText.includes('Not yet anywhere'))?.click()`); return (await draft())[1] === 1; });
  assert.deepEqual(await draft(), ['Not yet anywhere', 1]);
  assert.deepEqual(got('claude'), []);
});

test('rewriting an earlier message does not go through the queue: Send waits for its images there', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('a.md');
  const agent = 'claude';
  await show(page, agent);
  await type(page, agent, 'Original');
  await enter(page);
  await wb.idle(page);
  await page.waitFor(`!!document.querySelector('${panel(agent)} .msg.user [data-action=edit-message]')`, 10000);
  await page.eval(`document.querySelector('${panel(agent)} .msg.user [data-action=edit-message]').click()`);
  await page.waitFor(`document.querySelector('${field(agent)}').value === 'Original'`);
  await page.network({ up: SLOW });
  await paste(page, field(agent), [['one.png', 120, IMAGES.green]]);
  assert.deepEqual(await sendState(page, agent), ['Uploading', true]);
  await page.eval(`document.querySelector('${field(agent)}').focus()`);
  await enter(page);
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('Images are still uploading'))`);
  await page.waitFor(`!document.querySelector('${panel(agent)} [data-action=send]').disabled`, 20000);
  await enter(page);
  const [l] = await wb.until(() => { const x = got(agent); return x.flat().some((m) => m.images.length) && x; });
  assert.deepEqual(l.at(-1).images, ['green']);
  assert.deepEqual(page.errors, []);
});

test('without images: the next message right after the first of a new conversation; Stop before it has an id; another repository opened in the page while images are uploading', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('a.md');
  for (const agent of ['codex', 'claude']) {
    await show(page, agent);
    await newTab(page, agent);
    if (agent === 'claude') wb.script({ blocks: [{ type: 'sleep', ms: 1500 }, { type: 'text', text: 'One.' }] });
    await type(page, agent, 'First');
    await enter(page);
    await type(page, agent, 'Second');
    await enter(page);
    await type(page, agent, 'Third');
    await enter(page);
    assert.deepEqual(plain(await gotAll(agent, 3)), [[['First', []], ['Second', []], ['Third', []]]], agent);
    await wb.idle(page);
    await page.waitFor(`document.querySelectorAll('${panel(agent)} .msg.user').length === 3`);
  }
  const agent = 'claude';
  // Two new conversations, the first one slow: Stop ends the shown one.
  wb.script({ blocks: [{ type: 'sleep', ms: 20000 }, { type: 'text', text: 'Slow.' }] }, { blocks: [{ type: 'sleep', ms: 20000 }, { type: 'text', text: 'Slow too.' }] });
  for (const text of ['Slow one', 'Slow two']) {
    await newTab(page, agent);
    await page.waitFor(`document.querySelector('${panel(agent)} [data-conv-tab=new]')?.getAttribute('aria-selected') === 'true'`);
    await type(page, agent, text);
    await enter(page);
    await page.waitFor(`!!document.querySelector('${panel(agent)} [data-action=stop]')`);
  }
  await page.click(`${panel(agent)} [data-action=stop]`);
  await page.waitFor(`!document.querySelector('${panel(agent)} .running-line')`, 15000);
  assert.deepEqual((await wb.get('/api/agents/tasks', { repo: wb.repo })).tasks.length, 1, 'the other one goes on');
  await page.eval(`[...document.querySelectorAll('${panel(agent)} [data-conv-tab]')].find((e) => e.dataset.title === 'Slow one').click()`);
  await page.waitFor(`!!document.querySelector('${panel(agent)} .running-line') && !!document.querySelector('${panel(agent)} [data-action=stop]')`);
  await page.click(`${panel(agent)} [data-action=stop]`);
  await page.waitFor(`!document.querySelector('${panel(agent)} .running-line')`, 15000);
  // Images on their way, one in a message, one only in the draft; the repository list and another repository are opened.
  const other = path.join(wb.tmp, 'third');
  fs.mkdirSync(other);
  execFileSync('git', ['init', '-q', other]);
  await newTab(page, agent);
  await page.network({ up: SLOW });
  await paste(page, field(agent), [['one.png', 150, IMAGES.red]]);
  await type(page, agent, 'Goes on');
  await enter(page);
  await queued(page, agent, 1);
  await paste(page, field(agent), [['two.png', 150, IMAGES.blue]]);
  await type(page, agent, 'Not sent yet');
  await page.click('[data-activity=files]');
  await page.click('.back-link');
  await page.waitFor(`!document.querySelector('.back-link')`);
  const n = got(agent).flat().length;
  const l = (await gotAll(agent, n + 1)).flat();
  assert.deepEqual(l.filter((m) => words(m) === 'Goes on').map((m) => m.images), [['red']]);
  await wb.until(() => page.eval(`document.querySelectorAll('.toast').length === 0`));
  await sleep(3000);
  await page.network({});
  await page.goto(wb.url('a.md'));
  await show(page, agent);
  await page.waitFor(`document.querySelectorAll('${panel(agent)} .general .attach-chip:not([data-phase]):not([data-missing])').length === 1`, 15000);
  assert.equal(await page.eval(`document.querySelector('${field(agent)}').value`), 'Not sent yet');
  assert.deepEqual(page.errors, []);
});

/** What the first line of a message says while its images upload, each time it changes, with what of it is seen without scrolling the queue further than to it. */
const watchLabel = (page, agent, id) => page.eval(`(() => { const L = window.__L = []; const sel = '${panel(agent)} [data-queue-id="${id}"]'; const f = () => {
  const m = document.querySelector(sel); const l = m && m.querySelector('.queued-label'); const list = m && m.closest('.queued-list');
  if (l) { const [a, b, c] = [l, list, m.querySelector('.queued-text')].map((e) => e.getBoundingClientRect()); const cut = (e) => { const r = e.getBoundingClientRect(); return !r.width || r.top >= a.bottom - 1 || e.scrollWidth > e.clientWidth + 1; };
    const [first, rest] = l.children; const n = l.querySelector('b'); const r = n && n.getBoundingClientRect();
    const x = { text: l.textContent, one: a.height < 20, first: a.bottom <= c.top + 1, numbers: n ? r.right <= a.right + 1 && r.bottom <= a.bottom + 1 && r.left >= a.left : null, words: first ? !cut(first.firstChild) : null, rest: rest ? !cut(rest) : null };
    if (JSON.stringify(L.at(-1)) !== JSON.stringify(x)) L.push(x); }
  if (window.__L === L) requestAnimationFrame(f); }; f(); })()`);
const said = (page) => page.eval('__L');
const toFirstLine = (page, agent, id) => page.eval(`(() => { const m = document.querySelector('${panel(agent)} [data-queue-id="${id}"]'); m.closest('.queued-list').scrollTop = 0; m.querySelector('.queued-label').scrollIntoView({ block: 'nearest' }); const a = m.querySelector('.queued-label').getBoundingClientRect(); const b = m.closest('.queued-list').getBoundingClientRect(); return [a.top >= b.top - 1 && a.bottom <= b.bottom + 1, m.querySelector('.queued-images').getBoundingClientRect().top < b.bottom - 4]; })()`);
const idOf = (page, agent, text) => page.eval(`[...document.querySelectorAll('${panel(agent)} [data-queue-id]')].find((m) => m.textContent.includes(${q(text)})).dataset.queueId`);

for (const phone of [false, true]) {
  test(`the first line of a waiting message counts its images up, ${phone ? 'on a phone' : 'also in a narrow sidebar'}: one image, three behind it with a long text, while the agent is replying`, { skip, timeout: 180000 }, async () => {
    const agent = 'claude';
    const page = await wb.open('a.md', phone ? { phone } : {});
    if (phone) {
      await page.eval(`document.querySelector('.m-drawer-btn').click()`);
      await page.waitFor(`!!document.querySelector('.m-panes [data-pane=${agent}]')`);
      await page.eval(`document.querySelector('.m-panes [data-pane=${agent}]').click()`);
      await page.waitFor(`!!document.querySelector('${field(agent)}')`);
    } else await show(page, agent);
    const go = path.join(wb.tmp, 'go');
    fs.rmSync(go, { force: true });
    wb.script({ waitFile: go, blocks: [{ type: 'text', text: 'First.' }] });
    await type(page, agent, 'Before them');
    if (phone) await page.click(`${panel(agent)} [data-action=send]`); else await enter(page);
    await page.waitFor(`!!document.querySelector('.agent-panel .running-line')`, 15000);
    await page.network({ up: SLOW });
    const send = async (text, images) => { await paste(page, field(agent), images); await type(page, agent, text); if (phone) await page.click(`${panel(agent)} [data-action=send]`); else await enter(page); };
    await send('One photo', [['one.png', 260, IMAGES.red]]);
    await queued(page, agent, 1);
    const one = await idOf(page, agent, 'One photo');
    await watchLabel(page, agent, one);
    await sleep(1500);
    const first = await said(page);
    assert.ok(first.length > 3 && first.every((x) => /^Uploading images \d+%, sends when done$/.test(x.text) && x.one && x.first && x.numbers), q(first.slice(0, 4)));
    assert.ok(first.some((x) => x.rest), 'all of the sentence where there is room');
    await shot(page, `label-one-${phone}`);
    // Three of different sizes, behind it, with a long text: its first line is all that is seen of it.
    await send(`Three photos. ${'A long question about them that goes on and on. '.repeat(12)}`, [['a.png', 30, IMAGES.red], ['b.png', 60, IMAGES.green], ['c.png', 200, IMAGES.blue]]);
    await queued(page, agent, 2);
    const three = await idOf(page, agent, 'Three photos');
    assert.deepEqual(await toFirstLine(page, agent, three), [true, false], 'the label in view, the bars not');
    await watchLabel(page, agent, three);
    if (!phone) { // the sidebar as narrow as it gets
      const e = await page.eval(`(() => { const r = document.querySelector('.main-split').getBoundingClientRect(); return { x: r.left - 1, y: r.top + r.height / 2 }; })()`);
      await page.mouseDown(e.x, e.y);
      for (let x = e.x; x > 60; x -= 30) await page.mouseMove(x, e.y);
      await page.mouseUp(60, e.y);
      await sleep(300);
      const narrow = await page.eval(`document.querySelector('${panel(agent)}').getBoundingClientRect().width`);
      assert.ok(narrow < 330, String(narrow));
      await toFirstLine(page, agent, three);
    }
    await page.waitFor(`__L.some((x) => /^Uploading images 1\\/3 · /.test(x.text))`, 60000);
    await shot(page, `label-three-${phone}`);
    await page.waitFor(`!document.querySelector('${panel(agent)} [data-awaits]')`, 60000);
    const all = await said(page);
    const counted = all.map((x) => /^Uploading images (\d)\/3 · (\d+)%(, sends when done)?$/.exec(x.text)).filter(Boolean).map((m) => [Number(m[1]), Number(m[2])]);
    assert.ok(counted.length > 6 && counted.every(([n, p], i) => p < 100 && (!i || (n >= counted[i - 1][0] && p >= counted[i - 1][1]))), `up only, never 100%: ${q(counted)}`);
    assert.deepEqual([...new Set(counted.map((x) => x[0]))], [0, 1, 2]);
    const c2 = counted.find((x) => x[0] === 2)[1];
    assert.ok(c2 >= 30 && c2 < 100, `by size, not by number: ${c2}`);
    const waits = all.filter((x) => x.text !== 'Queued');
    assert.ok(waits.every((x) => x.one && x.first && x.numbers !== false), q(waits.filter((x) => !x.one || !x.first || x.numbers === false).slice(0, 3)));
    if (!phone) assert.ok(all.some((x) => x.rest === false && x.words), 'in the narrow one its end is left out, not its beginning');
    assert.ok(all.every((x) => /^(Uploading images \d\/3 · \d+%, sends when done|Processing images|Queued)$/.test(x.text)), q([...new Set(all.map((x) => x.text.replace(/\d+/g, 'n')))]));
    fs.writeFileSync(go, '');
    const l = await gotAll(agent, 3);
    assert.deepEqual(l.flat().map((m) => m.images), [[], ['red'], ['red', 'green', 'blue']]);
    assert.deepEqual(page.errors, []);
  });
}
