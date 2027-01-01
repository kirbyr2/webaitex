// Voice messages in the browser (update46): recorded with the microphone of
// the Prompt and of a Note or as the whole message, what the agent receives,
// playing, deleting, dragging and downloading, five minutes and interruptions,
// history, edit, retry and branch, offline and a closed page, a recording the
// agent refuses, and where none can be made. Codex and Antigravity (fakes), on
// a computer and a phone. What the server does on its own: voicemessage.test.js.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { paste, IMAGES } from './fixtures/images.mjs';
import { MIC, say, record, asked, onDevice, attached, heard } from './fixtures/voice.mjs';

const FILES = { 'a.md': `# A\n\nSome words to select here.\n\nAnd other words below.\n\n${Array.from({ length: 80 }, (_, i) => `Paragraph ${i}.`).join('\n\n')}\n`, 'b.md': '# B\n\nAnother document.\n' };
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: FILES, env: { FAKE_CODEX_AUDIO: '1', FAKE_AGY_AUDIO: '1' }, chrome: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }); });
after(async () => { if (wb) await wb.close(); });
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const script = (list) => fs.writeFileSync(path.join(wb.tmp, 'codex-script.json'), JSON.stringify(list));
const copies = () => path.join(wb.cfg, 'antigravity', 'images');
afterEach(async (t) => {
  if (!wb) return;
  if (!t.passed) for (const [i, p] of wb.pages.entries()) await shot(p, `failed-${t.name.slice(0, 16).replace(/\W/g, '')}-${i}`).catch(() => {});
  for (const c of (await wb.get('/api/agents/queues', { repo: wb.repo })).queues) for (const i of c.items) await wb.post('/api/agents/queue', { action: 'remove', agent: c.agent, repo: wb.repo, key: c.key, id: i.id });
  await wb.reset();
  // (What a page left on the device would go on in the next one.)
  const clean = await wb.browser.newPage(`${wb.base}/assets/recorder-worklet.js`);
  await clean.eval(`new Promise((r) => { const d = indexedDB.deleteDatabase('webaitex-recordings'); d.onsuccess = r; d.onerror = r; d.onblocked = r; })`);
  await clean.close();
  for (const d of ['codex', 'agy']) { fs.rmSync(path.join(wb.tmp, d), { recursive: true, force: true }); fs.mkdirSync(path.join(wb.tmp, d), { recursive: true }); }
  for (const f of ['agy.log', 'codex-script.json', 'agy-script.json']) fs.rmSync(path.join(wb.tmp, f), { force: true });
  fs.rmSync(copies(), { recursive: true, force: true });
  fs.rmSync(path.join(wb.repo, '.webaitex-local', 'attachments'), { recursive: true, force: true }); // (one that was deleted goes some minutes later)
});

const P = (agent) => `.agent-panel[data-agent=${agent}]`;
const SEND = (agent) => `${P(agent)} [data-action=send]`;
const DRAFT = (agent) => `${P(agent)} .general`;
const FIELD = (agent) => `${P(agent)} textarea.general-input`;
async function show(page, agent, phone = false) {
  if (phone) {
    if (!(await page.eval(`!!document.querySelector('.m-drawer [data-pane=${agent}]')`))) await page.click('[data-action=open-drawer]');
    await page.waitFor(`!!document.querySelector('.m-drawer [data-pane=${agent}]')`);
    await page.click(`.m-drawer [data-pane=${agent}]`);
  } else if (!(await page.eval(`!!document.querySelector('${P(agent)}')`))) await page.click(`[data-activity=${agent}]`);
  await page.waitFor(`!!document.querySelector('${P(agent)} [data-action=record]')`);
}
const open = async (agent, { phone = false, init = MIC, ...more } = {}) => {
  const page = await wb.open('a.md', { phone, init, ...more });
  await page.waitFor(`!!document.querySelector('.md-doc p')`);
  await show(page, agent, phone);
  return page;
};
/** Dragged to a place, which may move once the drag has begun (the field to delete by dropping comes up). */
async function dragTo(page, from, sel, side = 0.5) {
  const at = (x, f) => page.eval(`(() => { const r = document.querySelector(${q(x)}).getBoundingClientRect(); return [r.left + r.width * ${f}, r.top + r.height / 2]; })()`);
  const a = await at(from, 0.5);
  await page.mouseDown(...a);
  for (let i = 1; i <= 4; i += 1) await page.mouseMove(a[0] + 3 * i, a[1] - 3 * i);
  await sleep(250);
  const b = await at(sel, side);
  for (let i = 1; i <= 6; i += 1) await page.mouseMove(a[0] + ((b[0] - a[0]) * i) / 6, a[1] + ((b[1] - a[1]) * i) / 6);
  await page.mouseUp(...b);
}
const enter = (page) => page.key('Enter', 'Enter', 13);
const type = async (page, sel, text) => { await page.eval(`document.querySelector(${q(sel)}).focus()`); await page.type(text); };
/** A Note on the n-th paragraph, its editor open beside the place. */
async function note(page, n = 0, phone = false) {
  if (phone) {
    await page.eval(`document.querySelector('.m-rect').click()`);
    const r = await page.eval(`(() => { const r = document.querySelectorAll('.md-doc p')[${n}].getBoundingClientRect(); return [r.left + 4, r.top - 4, r.left + 190, r.bottom + 4]; })()`);
    await page.touchDrag(...r);
  } else {
    await page.click('.toolbar [data-tool=text]');
    const r = await page.eval(`(() => { const e = document.querySelectorAll('.md-doc p')[${n}].firstChild; const x = document.createRange(); x.setStart(e, 0); x.setEnd(e, 8); const b = x.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2, b.right - 1]; })()`);
    await page.drag(r[0], r[1], r[2], r[1]);
  }
  await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
}
const closeNote = async (page) => { await page.click('.note-popup .dot-btn.yellow'); await page.waitFor(`!document.querySelector('.note-popup')`); };
const uploaded = (page, scope, n) => page.waitFor(`document.querySelectorAll(${q(`${scope} .attach-chip:not([data-phase])`)}).length === ${n} && !document.querySelector(${q(`${scope} .attach-chip[data-phase]`)})`, 20000);
const arrived = (agent, n) => wb.until(() => { const l = asked(wb, agent); return l.length >= n && l; }, 30000, `${n} messages at ${agent}`);
const idle = (page, agent) => page.waitFor(`!document.querySelector('${P(agent)} .running-line') && !document.querySelector('${P(agent)} [data-queue-id]')`, 30000);
/** What the drafts' attachments folder holds of recordings. */
const onServer = () => { const d = path.join(wb.repo, '.webaitex-local', 'attachments'); return fs.existsSync(d) ? fs.readdirSync(d).filter((f) => f.endsWith('.wav')) : []; };
/** The requests the page made for recordings (images' and recordings' addresses), since it was asked last. */
const GETS = `(() => { window.__gets = []; const f = window.fetch; window.fetch = (u, o) => { const a = String(u && u.url || u); if (/attachment|session\\/image/.test(a) && (!o || !o.method || o.method === 'GET')) window.__gets.push(a); return f(u, o); }; })();`;
const gets = (page) => page.eval(`window.__gets.splice(0).concat(performance.getEntriesByType('resource').filter((e) => /attachment|session\\/image/.test(e.name) && e.initiatorType !== 'fetch' && e.initiatorType !== 'xmlhttprequest').map((e) => e.name))`);
/** Play, where it stands: page.click would bring it to the middle first, and the chat goes back to its end under the mouse. */
async function play(page, sel) {
  const at = () => page.eval(`(() => { const r = document.querySelector(${q(`${sel} [data-action=play-recording]`)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  let [x, y] = await at();
  for (let n = 0; n < 3;) { await sleep(100); const now = await at(); n = now[1] === y ? n + 1 : 0; [x, y] = now; }
  await page.clickAt(x, y);
}
/** It plays, or did since this was asked last: a recording of a second is over before a slow computer looks (MIC keeps it). */
const playing = (page, sel, state = 'playing') => page.waitFor(`(() => { const e = document.querySelector(${q(sel)}); return !!e && (e.classList.contains(${q(state)}) || !!e.was?.delete(${q(state)})); })()`);

test('the browser\'s own microphone: what it hears arrives as WAV at 16 kHz, as long as it took', { skip, timeout: 60000 }, async () => {
  const page = await open('codex', { init: null });
  await page.click(`${P('codex')} [data-action=record]`);
  await page.waitFor(`document.querySelector('.rec-strip .rec-time')?.textContent === '0:02'`);
  await page.waitFor(`parseFloat(document.querySelector('.rec-level > span').style.transform.slice(7)) > 0.1`);
  await page.click(`${P('codex')} [data-action=finish-recording]`);
  await uploaded(page, DRAFT('codex'), 1);
  await page.click(SEND('codex'));
  const [m] = await arrived('codex', 1);
  assert.equal(m.parts.length, 1);
  assert.notEqual(m.parts[0], 'broken');
  const file = JSON.parse(fs.readFileSync(path.join(wb.tmp, 'codex', `${m.id}.json`), 'utf8')).turns[0].items[0].content[0].url.split(',')[1];
  const [, seconds] = heard(Buffer.from(file, 'base64'));
  assert.ok(seconds > 1.8 && seconds < 4, `${seconds} s`);
  assert.deepEqual(page.errors, []);
});

for (const [agent, phone] of [['codex', false], ['antigravity', false], ['codex', true]]) {
  const where = `${agent}${phone ? ', on a phone' : ''}`;
  test(`${where}: an attachment in the Prompt and one in a Note; a whole message with Send; a double click on Send records nothing; the recording goes on while reading, with its mark, a new Note and another draft`, { skip, timeout: 180000 }, async () => {
    const page = await open(agent, { phone });
    const state = () => page.eval(`document.querySelector('${SEND(agent)}').dataset.sendState`);
    assert.equal(await state(), 'voice', 'with nothing in the draft Send is a microphone');
    await record(page, P(agent), 300);
    assert.deepEqual((await attached(page, DRAFT(agent))).map((x) => x.split(' ')[0]), ['0:02']);
    assert.notEqual(await state(), 'voice');
    await uploaded(page, DRAFT(agent), 1);
    if (phone) await page.click('[data-action=close-drawer]');
    await note(page, 0, phone);
    await record(page, '.note-popup', 400, 3);
    assert.deepEqual((await attached(page, '.note-popup')).map((x) => x.split(' ')[0]), ['0:03']);
    await shot(page, `voice-note-${agent}-${phone}`);
    await uploaded(page, '.note-popup', 1);
    await page.click('.note-popup [data-action=note-send]');
    const [m] = await arrived(agent, 1);
    assert.deepEqual(m.parts, [400, 300]);
    assert.match(m.text, /\n\nListen to recording 1\.\n\n---\n\nListen to recording 2\.$/);
    await show(page, agent, phone);
    await idle(page, agent);
    // The whole message: Send starts it and sends it.
    await page.waitFor(`document.querySelector('${SEND(agent)}').dataset.sendState === 'voice'`);
    await sleep(1600);
    await page.click(SEND(agent));
    await say(page, 500);
    await page.waitFor(`!!document.querySelector('${P(agent)} .rec-strip .rec-time')`);
    assert.deepEqual(await page.eval(`[document.querySelector('${SEND(agent)}').textContent, !!document.querySelector('[data-action=finish-recording]'), !!document.querySelector('[data-action=delete-recording]')]`), ['Send', false, true]);
    // Reading meanwhile: scrolled, another tab, a Note of another place, another draft; the mark leads back.
    if (phone) await page.click('[data-action=close-drawer]');
    else { await page.eval(`(() => { const d = document.querySelector('.md-doc'); let e = d; while (e && e.scrollHeight <= e.clientHeight + 5) e = e.parentElement; (e || document.scrollingElement).scrollTop = 400; (e || document.scrollingElement).scrollTop = 0; })()`); await wb.file(page, 'b.md'); await wb.tab(page, 'a.md'); }
    await page.waitFor(`!!document.querySelector('.rec-mark')`);
    await shot(page, `voice-mark-${agent}-${phone}`);
    await note(page, 1, phone);
    await type(page, '.note-popup textarea', 'Why does this hold?');
    await say(page, 500, 3);
    await closeNote(page);
    if (phone) await page.click('.rec-mark'); else await show(page, agent); // (on a computer the Note has brought a panel back)
    await page.waitFor(`document.querySelector('${P(agent)} .rec-strip .rec-time')?.textContent === '0:05' && !document.querySelector('.rec-mark')`);
    await shot(page, `voice-whole-${agent}-${phone}`);
    if (!phone) await page.eval(`document.querySelector('${FIELD(agent)}').focus()`);
    await enter(page);
    const two = await arrived(agent, 2);
    assert.deepEqual(two[1].parts, [500]);
    assert.match(two[1].text, /Why does this hold\?\n\n---\n\nListen to the recording\.$/);
    await idle(page, agent);
    // A double click on Send sends; the second click starts nothing.
    await type(page, FIELD(agent), 'Once');
    const c = await page.center(SEND(agent));
    for (const n of [1, 2]) { await page.mouse('mousePressed', c.x, c.y, n); await page.mouse('mouseReleased', c.x, c.y, n); await sleep(60); }
    await arrived(agent, 3);
    assert.deepEqual(await page.eval(`[window.mic.open, !!document.querySelector('.rec-strip')]`), [0, false]);
    await idle(page, agent);
    // Another draft while one records: it stays where it was started.
    await record(page, P(agent), 600);
    await sleep(500);
    await page.click(`${P(agent)} [data-action=record]`);
    await say(page, 700);
    await page.click('.draft-plus');
    await page.waitFor(`document.querySelectorAll('${DRAFT(agent)} .attach-chip').length === 0 && !document.querySelector('${P(agent)} .rec-strip')`);
    await say(page, 700);
    await page.waitFor(`!!document.querySelector('.rec-mark')`);
    await page.click('.rec-mark');
    await page.waitFor(`document.querySelectorAll('${DRAFT(agent)} .attach-chip').length === 1 && !!document.querySelector('${P(agent)} .rec-strip')`);
    await page.click(SEND(agent));
    assert.deepEqual((await arrived(agent, 4))[3].parts, [600, 700]);
    await idle(page, agent);
    assert.deepEqual(await onDevice(page), [], 'nothing is left on the device');
    await wb.until(() => onServer().length === 0, 5000, `nothing left among the attachments, not ${onServer()}`);
    assert.deepEqual(page.errors, []);
  });
}


test('five minutes and interruptions: the recording ends by itself, stands in the draft and is not sent, as an attachment and as the whole message; also one whose microphone gives nothing more; the device keeps it until it is uploaded', { skip, timeout: 120000 }, async () => {
  const agent = 'codex';
  const page = await open(agent);
  const toast = (text) => page.waitFor(`[...document.querySelectorAll('.toast')].some((x) => x.textContent.includes(${q(text)}))`);
  const lengths = async () => (await attached(page, DRAFT(agent))).map((x) => x.split(' ')[0]);
  const begin = async (whole) => { await page.click(whole ? SEND(agent) : `${P(agent)} [data-action=record]`); await say(page, 300); await page.waitFor(`!!document.querySelector('.rec-strip .rec-time')`); };
  const discard = async () => { await page.click(`${DRAFT(agent)} [data-action=delete-recording]`); await page.waitFor(`document.querySelectorAll('${DRAFT(agent)} .attach-chip').length === 0`); };
  for (const whole of [false, true]) {
    await begin(whole);
    await page.eval('window.mic.say(300, 290)');
    assert.equal(await page.eval(`!!document.querySelector('.rec-strip')`), true, 'until five minutes');
    await page.eval('window.mic.say(300, 20)');
    await page.waitFor(`!document.querySelector('.rec-strip')`);
    await toast('at most 5 minutes');
    assert.deepEqual(await lengths(), ['5:00']);
    await uploaded(page, DRAFT(agent), 1);
    assert.equal(asked(wb, agent).length, 0, 'not sent by itself');
    await discard();
    await begin(whole);
    await page.eval('window.mic.end()');
    await page.waitFor(`!document.querySelector('.rec-strip')`);
    await toast('was interrupted');
    assert.deepEqual(await lengths(), ['0:02']);
    await discard();
  }
  await begin(false);
  await page.eval('window.mic.silent = true');
  await page.waitFor(`!document.querySelector('.rec-strip')`, 8000);
  assert.deepEqual(await lengths(), ['0:02']);
  await page.eval('window.mic.silent = false');
  await discard();
  assert.equal(asked(wb, agent).length, 0);
  assert.deepEqual(await onDevice(page), []);
  // Delete in the strip: nothing stays.
  await begin(true);
  await page.click('.rec-strip [data-action=delete-recording]');
  await page.waitFor(`document.querySelector('${SEND(agent)}').dataset.sendState === 'voice'`);
  assert.deepEqual([await lengths(), await onDevice(page)], [[], []]);
  assert.deepEqual(page.errors, []);
});

test('in the draft: played, paused, deleted, dragged to another place, into a Note and into another draft, downloaded as a WAV file named by its time; nothing is downloaded from the server for it until a reload, then only by Play, once', { skip, timeout: 150000 }, async () => {
  const agent = 'codex';
  const page = await open(agent, { init: `${MIC};${GETS}` });
  const A = DRAFT(agent);
  const row = async () => (await attached(page, A)).map((x) => x.split(' ')[0]);
  await record(page, P(agent), 300, 1);
  await record(page, P(agent), 400, 2);
  await record(page, P(agent), 500, 3);
  await uploaded(page, A, 3);
  const play = (n, scope = A) => page.click(`${scope} ${scope === A ? '.attach-chip' : '.recording'}:nth-of-type(${n + 1}) [data-action=play-recording]`); // (a real click: a page may only then make a sound)
  await play(2);
  await playing(page, `${A} .attach-chip:nth-of-type(3) .recording`);
  await page.waitFor(`/0:01 \\/ 0:03/.test(document.querySelector('${A}').innerText)`);
  await play(2);
  await playing(page, `${A} .attach-chip:nth-of-type(3) .recording`, 'paused');
  await play(0);
  await playing(page, `${A} .attach-chip:nth-of-type(1) .recording`);
  assert.equal(await page.eval(`document.querySelectorAll('.recording.playing').length`), 1, 'one at a time');
  // The third before the first.
  const grip = (n) => `${A} .attach-chip:nth-of-type(${n}) .rec-length`;
  await dragTo(page, grip(3), `${A} .attach-chip:nth-of-type(1)`, 0.03);
  await wb.until(async () => (await row()).join() === '0:03,0:01,0:02', 8000, `the order, not ${await row()}`);
  await shot(page, 'voice-drag');
  // Into a Note, as an image can be, and deleted there.
  await note(page, 0);
  await closeNote(page);
  await page.waitFor(`!!document.querySelector('${P(agent)} .note-card')`);
  await dragTo(page, grip(1), `${P(agent)} .note-card textarea`);
  await wb.until(async () => (await row()).join() === '0:01,0:02', 8000, 'the Note to take it');
  assert.deepEqual(await attached(page, `${P(agent)} .note-card`), ['0:03']);
  // Into another draft.
  await page.click('.draft-plus');
  await page.waitFor(`document.querySelectorAll('${A} .attach-chip').length === 0`);
  await type(page, FIELD(agent), 'Second');
  await page.eval(`document.querySelectorAll('.draft-tab[data-draft-id]')[0].click()`);
  await page.waitFor(`document.querySelectorAll('${A} .attach-chip').length === 2`);
  await dragTo(page, grip(1), '.draft-tab[data-draft-id]:not(.active)');
  await wb.until(async () => (await row()).join() === '0:01' && await page.eval(`document.querySelector('${FIELD(agent)}').value`) === 'Second', 8000, 'the other draft, which is shown now, to take it');
  // Deleted.
  await page.click(`${A} [data-action=delete-recording]`);
  await page.waitFor(`document.querySelectorAll('${A} .attach-chip').length === 0`);
  // Download.
  await page.eval(`document.querySelectorAll('.draft-tab[data-draft-id]')[0].click()`);
  await page.waitFor(`document.querySelectorAll('${A} .attach-chip').length === 1`);
  await page.eval(`window.__saved = null; HTMLAnchorElement.prototype.click = function () { window.__saved = [this.href, this.download]; }`);
  await page.click(`${A} [data-action=download-recording]`);
  const [href, name] = await page.waitFor('window.__saved');
  assert.match(href, /^blob:/);
  assert.match(name, /^20\d\d-\d\d-\d\d \d\d\.\d\d\.\d\d\.wav$/);
  assert.deepEqual(await gets(page), [], 'nothing was downloaded');
  // Sent, and played in the conversation: still the local copy; after a reload only Play downloads, once.
  await page.click(SEND(agent));
  const [m] = await arrived(agent, 1);
  assert.deepEqual(m.parts, [500, 400]);
  await idle(page, agent);
  const MSG = `${P(agent)} .msg.user`;
  await page.waitFor(`document.querySelectorAll('${MSG} .recording').length === 2`);
  await play(0, MSG);
  await playing(page, `${MSG} .recording`);
  assert.deepEqual(await gets(page), [], 'nor once sent');
  await sleep(700);
  await page.reload();
  await page.waitFor(`document.querySelectorAll('${MSG} .recording').length === 2`);
  await sleep(600);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${MSG} .rec-length')].map((e) => e.textContent)`), ['0:03', '0:02']);
  assert.deepEqual(await gets(page), [], 'a reload alone downloads none');
  await play(1, MSG);
  await playing(page, `${MSG} .recording:nth-of-type(2)`);
  assert.equal((await gets(page)).length, 1);
  await play(1, MSG);
  await playing(page, `${MSG} .recording:nth-of-type(2)`, 'paused');
  await play(0, MSG);
  await play(1, MSG);
  await playing(page, `${MSG} .recording:nth-of-type(2)`);
  assert.equal((await gets(page)).length, 1, 'the other one; this one not again');
  assert.deepEqual(page.errors, []);
});

/** Sent recordings' files go with the first answer: none may be left. */
const noneLeft = async (page) => {
  await wb.until(() => onServer().length === 0, 6000, `nothing left among the attachments, not ${onServer()}`);
  assert.deepEqual(await onDevice(page), [], 'nor on the device');
};
/** Two Notes with a recording each, the second also with an image, and in the Prompt a recording, an image and a recording. */
async function mixed(page, agent, phone = false) {
  const pop = '.note-popup';
  await type(page, FIELD(agent), 'All of it, please.');
  await record(page, P(agent), 300, 1);
  await paste(page, FIELD(agent), [['in-prompt.png', 20, IMAGES.blue]]);
  await record(page, P(agent), 400, 2);
  await uploaded(page, DRAFT(agent), 3);
  if (phone) await page.click('[data-action=close-drawer]');
  await note(page, 0, phone);
  await record(page, pop, 500, 1);
  await uploaded(page, pop, 1);
  await closeNote(page);
  await note(page, 1, phone);
  await paste(page, `${pop} textarea`, [['in-note.png', 20, IMAGES.red]]);
  await record(page, pop, 600, 1);
  await uploaded(page, pop, 2);
  await closeNote(page);
  await show(page, agent, phone);
  await page.click(SEND(agent));
  await idle(page, agent);
}
const MIXED = { parts: [500, 'image', 600, 300, 'image', 400], text: /Some wor[^]*\n\nListen to recording 1\.\n\n---\n\n[^]*And othe[^]*\n\nSee image 1\. Listen to recording 2\.\n\n---\n\nSee image 2\. Listen to recordings 3–4\. All of it, please\.$/ };

for (const [agent, phone] of [['codex', false], ['codex', true], ['antigravity', false]]) {
  test(`${agent}${phone ? ', on a phone' : ''}: a mixed message arrives whole, in order, with the right Notes named, and is there when the conversation is opened again${agent === 'codex' ? '; edited, retried and branched from, it loses nothing' : ''}`, { skip, timeout: 180000 }, async () => {
    const page = await open(agent, { phone });
    await mixed(page, agent, phone);
    let all = await arrived(agent, 1);
    const same = (m, what) => { assert.deepEqual(m.parts, MIXED.parts, what); assert.match(m.text, MIXED.text, what); };
    same(all[0], 'sent');
    await noneLeft(page);
    const MSG = `${P(agent)} .msg.user`;
    // (With its images loaded: until then what stands beside and below them moves.)
    const shows = async (n = 1) => { await page.waitFor(`document.querySelectorAll('${MSG}').length === ${n} && document.querySelectorAll('${MSG} .recording').length === ${4 * n} && document.querySelectorAll('${MSG} .msg-images img').length === ${2 * n} && [...document.querySelectorAll('${MSG} .msg-images img')].every((i) => i.complete && i.naturalWidth)`, 20000); await sleep(200); };
    await shows();
    await shot(page, `voice-mixed-${agent}-${phone}`);
    await page.reload();
    await page.waitFor(`!!document.querySelector('.md-doc p')`);
    await show(page, agent, phone);
    await shows();
    assert.deepEqual(await page.eval(`[...document.querySelectorAll('${MSG} .rec-length')].map((e) => e.textContent)`), ['0:01', '0:01', '0:01', '0:02']);
    for (const n of [1, 2]) { await play(page, `${MSG} .msg-images > :nth-child(${n * 3})`); await playing(page, `${MSG} .msg-images > :nth-child(${n * 3})`); }
    if (agent === 'codex') {
      // Edited: the draft has all of it, and the message takes the old one's place.
      await page.eval(`document.querySelector('${MSG} [data-action=edit-message]').click()`);
      await page.waitFor(`document.querySelector('${FIELD(agent)}').value.includes('All of it, please.')`);
      await uploaded(page, DRAFT(agent), 6);
      assert.deepEqual(await attached(page, DRAFT(agent)), ['0:01', 'image', '0:01', '0:01', 'image', '0:02']);
      await shot(page, `voice-edit-${phone}`);
      script([{ text: 'About the edited one.' }]);
      await type(page, FIELD(agent), ' Again.');
      await page.click(SEND(agent));
      await wb.until(() => asked(wb, agent).some((m) => /Again\./.test(m.text)), 30000, 'the edited one');
      await page.waitFor(`document.querySelector('${P(agent)} .msg.assistant')?.textContent.includes('About the edited one.')`, 20000);
      await idle(page, agent);
      all = asked(wb, agent);
      assert.equal(all.length, 1, 'in its place');
      assert.deepEqual(all[0].parts, MIXED.parts);
      await noneLeft(page);
      // Retried: sent once more as it is.
      await shows();
      const turns = () => fs.readFileSync(path.join(wb.tmp, 'codex.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
      const before = turns().length;
      script([{ text: 'Another reply.' }]);
      await page.waitFor(`!!document.querySelector('${P(agent)} .msg.assistant [data-action=retry]')`);
      await page.eval(`document.querySelector('${P(agent)} .msg.assistant [data-action=retry]').click()`);
      await page.click('[data-action=regenerate]');
      await wb.until(() => turns().length === before + 1, 20000, 'the retry');
      assert.deepEqual(turns().at(-1).attached, turns().at(-2).attached);
      await page.waitFor(`document.querySelector('${P(agent)} .msg.assistant')?.textContent.includes('Another reply.')`, 20000);
      await idle(page, agent);
      await wb.until(() => asked(wb, agent).length === 1, 20000, 'its end');
      await shows();
      assert.deepEqual(asked(wb, agent).map((m) => m.parts), [MIXED.parts]);
      // Branched from: the new conversation has them, and both play.
      await page.waitFor(`!!document.querySelector('${P(agent)} .msg.assistant [data-action=branch]:not(:disabled)')`);
      const old = await page.eval(`document.querySelector('${P(agent)}').dataset.sessionId`);
      await page.eval(`document.querySelector('${P(agent)} .msg.assistant [data-action=branch]').click()`);
      await page.waitFor(`document.querySelector('${P(agent)}').dataset.sessionId && document.querySelector('${P(agent)}').dataset.sessionId !== ${q(old)}`, 20000);
      await shows();
      assert.deepEqual(asked(wb, agent).map((m) => m.parts), [MIXED.parts, MIXED.parts]);
      await page.reload();
      await show(page, agent, phone);
      await shows();
      await play(page, `${MSG} .msg-images > :nth-child(1)`);
      await playing(page, `${MSG} .msg-images > :nth-child(1)`);
    }
    assert.deepEqual(page.errors, []);
  });
}

for (const phone of [false, true]) {
  test(`offline right after recording, then the page closed${phone ? ', on a phone' : ''}: the message already sent waits for its recording, which another device says and can remove; opened again online, the recordings are there, are uploaded, and that message goes out`, { skip, timeout: 150000 }, async () => {
    const agent = 'codex';
    const device = await wb.browser.newContext(); // another device: nothing in common with this one
    const other = await open(agent, { context: device });
    const line = await wb.tunnel();
    const page = await open(agent, { phone, base: line.base });
    // Sent, with its recording still on its way; the connection breaks, one more is recorded, and the page is closed.
    await page.network({ up: 20000 });
    await type(page, FIELD(agent), 'Listen here');
    await record(page, P(agent), 300, 4);
    await page.click(SEND(agent));
    await page.waitFor(`document.querySelectorAll('${P(agent)} [data-queue-id]').length === 1`);
    await sleep(700);
    await shot(page, `voice-uploading-${phone}`);
    line.cut();
    await record(page, P(agent), 400, 2);
    await page.waitFor(`document.querySelector('${DRAFT(agent)} .attach-chip')?.dataset.phase === 'lost'`, 20000);
    await shot(page, `voice-offline-${phone}`);
    assert.equal((await onDevice(page)).length, 2);
    await play(page, `${DRAFT(agent)}`);
    await playing(page, `${DRAFT(agent)} .recording`);
    await page.close();
    wb.pages.splice(wb.pages.indexOf(page), 1);
    // The other device: waits for a recording, not failed, also after a while; it can't play it.
    const label = () => other.eval(`document.querySelector('${P(agent)} [data-queue-id] .queued-label')?.textContent || ''`);
    await other.waitFor(`!!document.querySelector('${P(agent)} [data-conv-tab]')`);
    await other.eval(`document.querySelector('${P(agent)} [data-conv-tab]').click()`);
    await other.waitFor(`document.querySelectorAll('${P(agent)} [data-queue-id]').length === 1`, 20000);
    await wb.until(async () => /Waiting for a recording/.test(await label()), 20000, `"Waiting for a recording", not "${await label()}"`);
    await sleep(3000);
    assert.match(await label(), /Waiting for a recording/);
    assert.equal(await other.eval(`!!document.querySelector('${P(agent)} [data-queue-id] [data-action=remove-queued]')`), true);
    await shot(other, `voice-waits-${phone}`);
    assert.equal(asked(wb, agent).length, 0);
    // Online and opened again.
    line.mend();
    const again = await open(agent, { phone, base: line.base });
    const [m] = await arrived(agent, 1);
    assert.deepEqual([m.text, m.parts], ['Listen here', [300]]);
    await wb.until(async () => (await onDevice(again)).length === 0, 20000, 'both uploaded');
    await uploaded(again, DRAFT(agent), 1);
    assert.deepEqual(await attached(again, DRAFT(agent)), ['0:02']);
    await idle(other, agent);
    await other.waitFor(`document.querySelectorAll('${P(agent)} .msg.user .recording').length === 1`, 20000);
    await other.click(`${P(agent)} .msg.user [data-action=play-recording]`);
    await playing(other, `${P(agent)} .msg.user .recording`);
    await again.click(SEND(agent));
    assert.deepEqual((await arrived(agent, 2)).map((x) => x.parts).sort(), [[300], [400]]);
    await idle(again, agent);
    await noneLeft(again);
    assert.deepEqual([...again.errors, ...other.errors], []);
  });
}

test('closed in the middle of a recording: what was said so far is in the draft when WebAiTeX is opened again; removed on another device, a message that waits is not sent, and its recording goes from the device', { skip, timeout: 120000 }, async () => {
  const agent = 'codex';
  const line = await wb.tunnel();
  const page = await open(agent, { base: line.base });
  await page.click(`${P(agent)} [data-action=record]`);
  await say(page, 300, 3);
  await sleep(600);
  line.cut();
  await page.close();
  wb.pages.splice(wb.pages.indexOf(page), 1);
  line.mend();
  const again = await open(agent); // (another address is another device to the browser, and the server never heard of it)
  await sleep(1000);
  assert.deepEqual(await attached(again, DRAFT(agent)), []);
  const back = await open(agent, { base: line.base });
  await uploaded(back, DRAFT(agent), 1);
  const [length] = await attached(back, DRAFT(agent));
  assert.ok(['0:02', '0:03'].includes(length), length);
  await back.click(`${DRAFT(agent)} [data-action=delete-recording]`);
  await wb.until(async () => (await onDevice(back)).length === 0, 8000, 'the device to forget it');
  // Waiting, and removed elsewhere.
  await again.network({ up: 9000 });
  await type(again, FIELD(agent), 'Never mind');
  await record(again, P(agent), 500, 6);
  await again.click(SEND(agent));
  await again.waitFor(`document.querySelectorAll('${P(agent)} [data-queue-id]').length === 1`);
  await sleep(700);
  await back.reload();
  await show(back, agent);
  await back.click(`${P(agent)} [data-conv-tab]`);
  await back.waitFor(`document.querySelectorAll('${P(agent)} [data-queue-id]').length === 1`, 20000);
  await back.click(`${P(agent)} [data-queue-id] [data-action=remove-queued]`);
  await again.waitFor(`document.querySelectorAll('${P(agent)} [data-queue-id]').length === 0`, 20000);
  // (Its draft is closed, and can be opened again there: it goes on uploading.)
  await wb.until(async () => (await onDevice(again)).length === 0, 40000, 'the device to forget it');
  await sleep(500);
  assert.equal(asked(wb, agent).length, 0);
  assert.deepEqual([...back.errors, ...again.errors], []);
});

test('refused by the agent, at once or with the turn\'s end: the message is first in its queue and says why, its recording is kept and plays, and it can be sent again', { skip, timeout: 150000 }, async () => {
  for (const [agent, refuse] of [['codex', { refuse: 'Audio is too long' }], ['codex', { fail: 'Audio is too long' }], ['antigravity', { error: 'Audio is too long' }]]) {
    const page = await open(agent);
    const file = path.join(wb.tmp, `${agent === 'codex' ? 'codex' : 'agy'}-script.json`);
    fs.writeFileSync(file, JSON.stringify([refuse]));
    await type(page, FIELD(agent), 'Hear this');
    await record(page, P(agent), 300);
    await page.click(SEND(agent));
    await page.waitFor(`document.querySelector('${P(agent)} [data-queue-id] .queued-label')?.textContent === 'Not sent'`, 20000);
    assert.match(await page.eval(`document.querySelector('${P(agent)} [data-queue-id]').textContent`), /Audio is too long/);
    await play(page, `${P(agent)} [data-queue-id]`);
    await playing(page, `${P(agent)} [data-queue-id] .recording`);
    await shot(page, `voice-refused-${agent}`);
    await page.reload();
    await show(page, agent);
    await page.waitFor(`!!document.querySelector('${P(agent)} [data-queue-id] .recording')`, 20000);
    const n = asked(wb, agent).length;
    await page.eval(`[...document.querySelectorAll('${P(agent)} [data-queue-id] button')].find((b) => b.textContent === 'Send').click()`);
    const l = await arrived(agent, n + 1);
    assert.deepEqual([l.at(-1).text.split('\n').at(-1), l.at(-1).parts], ['Hear this', [300]]);
    await idle(page, agent);
    await noneLeft(page);
    assert.deepEqual(page.errors, []);
    await page.close();
    wb.pages.splice(wb.pages.indexOf(page), 1);
  }
});

test('no longer kept: Antigravity\'s oldest copies go at the limit, and a recording missing from Codex\'s history: the message stays and says so, the others play, and Edit and Retry say that it can\'t be sent again', { skip, timeout: 150000 }, async () => {
  let agent = 'antigravity';
  let page = await open(agent);
  const MSG = () => `${P(agent)} .msg.user`;
  const send = async (text, hz, n) => { await type(page, FIELD(agent), text); await record(page, P(agent), hz); await page.click(SEND(agent)); await arrived(agent, n); await idle(page, agent); };
  await send('The first', 300, 1);
  // Something newer that fills the 500 MB (no disk space is used for it).
  await sleep(1100);
  const big = path.join(copies(), `${'a'.repeat(64)}.png`);
  fs.writeFileSync(big, '');
  fs.truncateSync(big, 500 * 1024 * 1024 - 1000);
  await sleep(1100);
  await send('The second', 400, 2);
  assert.equal(fs.readdirSync(copies()).filter((f) => f.endsWith('.wav')).length, 1);
  await page.reload();
  await show(page, agent);
  await page.waitFor(`document.querySelectorAll('${MSG()}').length === 2`, 20000);
  const says = () => page.eval(`[...document.querySelectorAll('${MSG()}')].map((m) => [m.querySelector('.user-md')?.innerText.trim() || '', m.querySelector('.rec-gone')?.innerText.trim() || '', m.querySelectorAll('.recording').length])`);
  assert.deepEqual(await says(), [['The first', 'The recording is no longer kept.', 0], ['The second', '', 1]]);
  await shot(page, 'voice-gone-antigravity');
  await play(page, `${MSG()} .recording`);
  await playing(page, `${MSG()} .recording`);
  await page.close();
  wb.pages.splice(wb.pages.indexOf(page), 1);

  agent = 'codex';
  page = await open(agent);
  await send('Only once', 500, 1);
  const f = path.join(wb.tmp, 'codex', `${asked(wb, agent)[0].id}.json`);
  const t = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const i of t.turns[0].items) if (i.type === 'userMessage') i.content = i.content.map((c) => (c.type === 'audio' ? { type: 'localAudio', path: '/gone.wav' } : c));
  fs.writeFileSync(f, JSON.stringify(t));
  await page.reload();
  await show(page, agent);
  await page.waitFor(`document.querySelectorAll('${MSG()}').length === 1`, 20000);
  assert.deepEqual(await says(), [['Only once', 'The recording is no longer kept.', 0]]);
  const log = () => fs.readFileSync(path.join(wb.tmp, 'codex.log'), 'utf8').trim().split('\n').length;
  const before = log();
  const told = async (what) => { await page.waitFor(`[...document.querySelectorAll('.toast')].some((x) => /no longer kept, so the message can’t be sent again/.test(x.textContent))`, 15000); await page.eval(`document.querySelectorAll('.toast button').forEach((b) => b.click())`); await page.waitFor(`!document.querySelector('.toast')`, 15000); assert.equal(asked(wb, agent).length, 1, what); };
  await page.eval(`document.querySelector('${MSG()} [data-action=edit-message]').click()`);
  await told('Edit');
  assert.equal(await page.eval(`document.querySelector('${FIELD(agent)}').value`), '');
  await page.eval(`document.querySelector('${P(agent)} .msg.assistant [data-action=retry]').click()`);
  await page.click('[data-action=regenerate]');
  await told('Retry');
  assert.equal(log(), before, 'nothing was sent');
  assert.deepEqual(page.errors, []);
});

test('where it can\'t work: Claude has no microphone; a model that can\'t listen keeps the draft with its recording and says why; an address that allows no recording and a denied microphone are explained, the Send button stays as it is', { skip, timeout: 150000 }, async () => {
  const page = await open('codex');
  const notice = (agent) => page.eval(`document.querySelector('${P(agent)} .deaf-notice')?.innerText || ''`);
  await type(page, FIELD('codex'), 'Kept');
  await record(page, P('codex'), 300);
  await uploaded(page, DRAFT('codex'), 1);
  // Claude: no microphone, and the same draft there can't be sent.
  await wb.claude(page);
  const C = P('claude');
  assert.deepEqual(await page.eval(`[!!document.querySelector('${C} [data-action=record]'), document.querySelector('${C} [data-action=send]').disabled]`), [false, true]);
  assert.match(await notice('claude'), /Claude takes no recordings/);
  await shot(page, 'voice-claude');
  await enter(page);
  await page.click('.draft-plus');
  await page.waitFor(`document.querySelectorAll('${C} .general .attach-chip').length === 0`);
  assert.deepEqual(await page.eval(`[document.querySelector('${SEND('claude')}').dataset.sendState !== 'voice', document.querySelector('${SEND('claude')}').textContent]`), [true, 'Send']);
  await page.eval(`document.querySelectorAll('.draft-tab[data-draft-id]')[0].click()`);
  // Codex with a model that can't.
  await show(page, 'codex');
  await page.waitFor(`document.querySelectorAll('${DRAFT('codex')} .attach-chip').length === 1`);
  const model = async (name) => { await page.click(`${P('codex')} .model-btn, ${P('codex')} [data-action=model-settings]`); await page.click('.model-name'); await page.waitFor(`!!document.querySelector('.model-list [role=option]')`); await page.eval(`[...document.querySelectorAll('.model-list [role=option]')].find((x) => x.textContent.includes(${q(name)})).click()`); await page.key('Escape', 'Escape', 27); };
  await model('GPT-5.5');
  await page.waitFor(`!!document.querySelector('${P('codex')} .deaf-notice')`);
  assert.match(await notice('codex'), /This model can’t listen to recordings\./);
  assert.deepEqual(await page.eval(`[!!document.querySelector('${P('codex')} [data-action=record]'), document.querySelector('${SEND('codex')}').disabled]`), [false, true]);
  await shot(page, 'voice-deaf');
  await model('GPT-6.3-Astra');
  await page.waitFor(`!document.querySelector('${P('codex')} .deaf-notice') && !document.querySelector('${SEND('codex')}').disabled`);
  assert.deepEqual(await attached(page, DRAFT('codex')), ['0:02'], 'the recording is kept');
  // A denied microphone.
  await page.eval(`window.mic.deny = 'NotAllowedError'`);
  await page.click(`${P('codex')} [data-action=record]`);
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((x) => /microphone is blocked for this page\\. Allow it/.test(x.textContent))`);
  assert.equal(await page.eval(`!!document.querySelector('.rec-strip')`), false);
  await shot(page, 'voice-denied');
  await page.click(SEND('codex'));
  assert.deepEqual((await arrived('codex', 1))[0].parts, [300]);
  await idle(page, 'codex');
  assert.deepEqual(page.errors, []);
  // An address that is neither HTTPS nor this computer's own.
  const plain = await open('codex', { init: `${MIC}; Object.defineProperty(window, 'isSecureContext', { value: false }); Object.defineProperty(navigator, 'mediaDevices', { value: undefined });` });
  assert.deepEqual(await plain.eval(`[document.querySelector('${SEND('codex')}').dataset.sendState === 'voice', document.querySelector('${SEND('codex')}').textContent]`), [false, 'Send']);
  await plain.click(`${P('codex')} [data-action=record]`);
  await plain.waitFor(`[...document.querySelectorAll('.toast')].some((x) => /only over HTTPS or on this computer’s own address/.test(x.textContent))`);
  assert.deepEqual(plain.errors, []);
});

test('the shortcut starts and ends a recording for the Note whose field has the focus or whose popup is open, else for the Prompt, also while another panel is shown; on macOS ⌘⌃M; with Claude it says why not', { skip, timeout: 120000 }, async () => {
  for (const mac of [false, true]) {
    const page = await open('codex', mac ? { platform: 'mac' } : {});
    const press = () => page.key(mac ? 'm' : 'M', 'KeyM', 77, mac ? 2 + 4 : 1 + 8);
    const speak = async (hz) => { await press(); await say(page, hz); await page.waitFor(`!!document.querySelector('.rec-time')`); await press(); await page.waitFor(`!document.querySelector('.rec-time')`); };
    await page.eval(`document.querySelector('${FIELD('codex')}').focus()`);
    await speak(300);
    await uploaded(page, DRAFT('codex'), 1);
    assert.equal(await page.eval(`document.querySelector('${FIELD('codex')}').value`), '', 'it types nothing');
    await note(page, 0); // (its popup is open)
    await speak(400);
    await page.waitFor(`document.querySelectorAll('.note-popup .attach-chip.audio').length === 1`);
    await page.key('Escape', 'Escape', 27);
    await page.waitFor(`!document.querySelector('.note-popup')`);
    await page.eval(`document.querySelector('${P('codex')} .note-input').focus()`);
    await speak(500);
    await page.waitFor(`document.querySelectorAll('${P('codex')} .note-card .attach-chip.audio').length === 2`);
    // Another panel is shown: it goes to the Prompt, and the mark says that it runs.
    await page.click('[data-activity=files]');
    if (await page.eval(`!!document.querySelector('.note-popup')`)) await closeNote(page);
    await page.eval(`document.activeElement.blur()`);
    await press();
    await say(page, 600);
    await page.waitFor(`!!document.querySelector('.rec-mark')`);
    await press();
    await page.waitFor(`!document.querySelector('.rec-mark')`);
    await show(page, 'codex');
    await uploaded(page, DRAFT('codex'), 2);
    await page.click(SEND('codex'));
    const ms = await arrived('codex', 1);
    assert.deepEqual(ms[0].parts, [400, 500, 300, 600]);
    await idle(page, 'codex');
    if (!mac) {
      await wb.claude(page);
      await press();
      await page.waitFor(`[...document.querySelectorAll('.toast')].some((x) => /Claude takes no recordings/.test(x.textContent))`);
      assert.equal(await page.eval('window.mic.open'), 0);
    }
    assert.deepEqual(page.errors, []);
    await wb.reset();
    fs.rmSync(path.join(wb.tmp, 'codex'), { recursive: true, force: true }); fs.mkdirSync(path.join(wb.tmp, 'codex'));
  }
});

test('the desktop app: its own hidden page hears the microphone, and recording works at an address where a browser can\'t; refused by the system, it says where to allow it', { skip, timeout: 90000 }, async () => {
  // The app's page, in Chrome with the fake device, its window's bridge replaced.
  const hidden = await wb.browser.newPage(pathToFileURL(path.join(import.meta.dirname, '..', 'electron', 'src', 'pages', 'microphone.html')).href, { init: `window.__got = []; window.webaitexMicrophone = { samples: (b, rate) => window.__got.push([b.constructor.name, b.length, rate, Math.max(...b)]), ended: () => window.__got.push('ended'), failed: (n) => window.__got.push('failed ' + n) };` });
  wb.pages.push(hidden);
  await hidden.waitFor('window.__got.length > 24'); // (two seconds)
  const got = await hidden.eval('window.__got');
  assert.ok(got.every((x) => x[0] === 'Float32Array' && x[1] === 4096 && x[2] >= 16000), JSON.stringify(got.slice(0, 3)));
  assert.ok(got.some((x) => x[3] > 0.05), 'it hears the device');
  assert.deepEqual(hidden.errors, []);
  // The workbench in the app, at an address that is neither HTTPS nor this computer's own.
  const init = `${MIC}; Object.defineProperty(window, 'isSecureContext', { value: false }); Object.defineProperty(navigator, 'mediaDevices', { value: undefined });
    window.__app = { fn: null, closed: [], error: null }; window.webaitexDesktop = new Proxy({ version: '0.6.0',
      openMicrophone: async (fn) => { if (__app.error) return { error: __app.error }; __app.fn = fn; return { id: 7 }; }, closeMicrophone: (id) => { __app.closed.push(id); __app.fn = null; },
    }, { get: (o, k) => (k in o ? o[k] : typeof k === 'string' && /^on[A-Z]/.test(k) ? () => () => {} : typeof k === 'string' && k !== 'then' ? () => Promise.resolve(null) : undefined) });`;
  const page = await open('codex', { init });
  const tone = (hz) => page.eval(`(() => { for (let n = 0; n < 24; n += 1) { const b = new Float32Array(4096); for (let i = 0; i < 4096; i += 1) b[i] = 0.3 * Math.sin(2 * Math.PI * ${hz} * (n * 4096 + i) / 48000); __app.fn({ samples: b, rate: 48000 }); } })()`);
  await page.click(SEND('codex')); // (the microphone of an empty draft)
  await page.waitFor('!!__app.fn');
  await tone(300);
  await page.waitFor(`document.querySelector('.rec-strip .rec-time')?.textContent === '0:02'`);
  await sleep(450);
  await page.click(SEND('codex'));
  assert.deepEqual((await arrived('codex', 1))[0].parts, [300]);
  assert.deepEqual(await page.eval('__app.closed'), [7]);
  await idle(page, 'codex');
  // Taken away: what there is stays in the draft.
  await page.click(`${P('codex')} [data-action=record]`);
  await page.waitFor('!!__app.fn');
  await tone(400);
  await page.eval('__app.fn({ ended: true })');
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((x) => /was interrupted/.test(x.textContent))`);
  await uploaded(page, DRAFT('codex'), 1);
  await page.eval(`__app.error = 'denied'`);
  await page.click(`${P('codex')} [data-action=record]`);
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((x) => /WebAiTeX may not use the microphone\\. Allow it/.test(x.textContent))`);
  assert.deepEqual(page.errors, []);
});

test('a conversation that begins without text is called "Voice message", in its tab, its list and the rail, also after a reload and in another language', { skip, timeout: 120000 }, async () => {
  for (const agent of ['codex', 'antigravity']) {
    const page = await open(agent);
    const tab = () => page.eval(`document.querySelector('.conv-tab.active .conv-tab-title')?.textContent`);
    const send = async (hz, n) => {
      await page.waitFor(`document.querySelector('${SEND(agent)}').dataset.sendState === 'voice'`);
      await sleep(1600);
      await page.click(SEND(agent));
      await say(page, hz);
      await page.waitFor(`!!document.querySelector('.rec-strip .rec-time')`);
      await sleep(450);
      await page.click(SEND(agent));
      await arrived(agent, n);
      await idle(page, agent);
    };
    const rail = async () => {
      if (!(await page.eval(`!!document.querySelector('[data-rail-mark]')`))) await page.click('[data-action=chat-rail-toggle]');
      const out = [];
      for (const i of [0, 1]) { const c = await page.center(`[data-rail-mark="${i}"]`); await page.mouseTo(c.x, c.y); out.push(await page.waitFor(`document.querySelector('[data-rail-preview="${i}"] .nav-rail-text')?.textContent`)); }
      return out;
    };
    await send(300, 1);
    await page.waitFor(`document.querySelector('.conv-tab.active .conv-tab-title')?.textContent === 'Voice message'`);
    await send(400, 2);
    assert.deepEqual(await rail(), ['Voice message', 'Voice message']);
    await page.reload();
    await show(page, agent);
    await page.waitFor(`document.querySelectorAll('${P(agent)} .msg.user').length === 2`, 20000);
    assert.equal(await tab(), 'Voice message');
    assert.deepEqual(await rail(), ['Voice message', 'Voice message']);
    await shot(page, `voice-title-${agent}`);
    const { sessions } = await wb.get('/api/agents/sessions', { agent, repo: wb.repo });
    assert.deepEqual(sessions.map((x) => x.title), ['Voice message']);
    const zh = await open(agent, { languages: ['zh-CN', 'zh'] });
    await zh.waitFor(`document.querySelectorAll('${P(agent)} .msg.user').length === 2`, 20000);
    await zh.waitFor(`document.querySelector('.conv-tab.active .conv-tab-title')?.textContent === '语音消息'`);
    assert.deepEqual([...page.errors, ...zh.errors], []);
    await wb.reset();
  }
});
