// Drafts on a computer and a phone (update44 §14): a draft sent on one no
// longer blocks sending on the other, and what is written on one is never
// replaced by the other. The phone's connection is cut, or it sleeps.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { paste, chips, received, IMAGES } from './fixtures/images.mjs';

const P = '.agent-panel[data-agent=claude]';
const BOX = `${P} .draft-body:not(.big) textarea.general-input`;
let wb = null;
let go = null; // the running reply ends when this file is there
before(async () => { if (skip) return; wb = await startWorkbench({ files: { 'a.md': '# A\n\nWords of the document to quote.\n' }, env: { FAKE_CLAUDE_SESSION: 'unique' } }); go = path.join(wb.tmp, 'go'); });
after(async () => { if (wb) await wb.close(); });
afterEach(async (t) => {
  if (!wb) return;
  if (process.env.SHOTS && !t.passed) for (const [i, p] of wb.pages.entries()) fs.writeFileSync(`${process.env.SHOTS}/failed-${t.name.slice(0, 20).replace(/\W/g, '')}-${i}.png`, await p.screenshot().catch(() => ''));
  fs.writeFileSync(go, '');
  await wb.reset();
  fs.rmSync(path.join(wb.tmp, 'claude/projects'), { recursive: true, force: true });
  fs.rmSync(go, { force: true });
  wb.script();
});

/** The computer and the phone on the same repository, the phone through `line`. Errors shown on either are kept. */
const WATCH = `window.__errors = []; new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.nodeType === 1) for (const e of [n, ...n.querySelectorAll('*')]) if (e.matches('.toast.error')) window.__errors.push(e.textContent); }).observe(document, { childList: true, subtree: true });`;
async function devices() {
  const line = await wb.tunnel();
  const mac = await wb.open('a.md', { init: WATCH });
  await wb.claude(mac);
  const phone = await wb.open('a.md', { phone: true, base: line.base, init: WATCH });
  await panel(phone);
  await mac.waitFor(`!!document.querySelector('${BOX}')`);
  await sleep(500);
  return { line, mac, phone };
}
async function panel(phone) {
  await phone.eval(`document.querySelector('.m-drawer-btn').click()`);
  await phone.waitFor(`!!document.querySelector('.m-panes [data-pane=claude]')`);
  await phone.eval(`document.querySelector('.m-panes [data-pane=claude]').click()`);
  await phone.waitFor(`!!document.querySelector('${BOX}')`);
}
const type = async (page, text) => { await page.eval(`document.querySelector('${BOX}').focus()`); await page.type(text); };
const send = (page) => page.eval(`document.querySelector('${P} [data-action=send]').click()`);
const box = (page) => page.eval(`document.querySelector('${BOX}').value`);
const boxIs = (page, text) => page.waitFor(`document.querySelector('${BOX}')?.value === ${q(text)}`, 10000);
const newConversation = async (page) => { await page.click(`${P} .conv-new`); await sleep(200); };
const got = () => Object.values(received(wb, 'claude')).filter((l) => l.length).map((l) => l.map((m) => [m.text.split('\n').filter(Boolean).at(-1), m.images]));
const flat = () => got().flat();
const arrived = (n) => wb.until(() => { const l = flat(); return l.length >= n && l; }, 30000, `${n} messages`);
/** The texts of the drafts on the server: [text, notes, images] of each that holds something. */
const saved = async () => {
  const st = (await wb.get('/api/repo/workspace', { repo: wb.repo }).catch(() => null))?.workspace?.draftStore || (await wb.post('/api/repo/open', { path: wb.repo })).workspace.draftStore;
  return st.order.map((id) => st.drafts[id].members.map((m) => st.elements[m.uuid])).map((l) => [l.filter((e) => e.type === 'prompt').map((e) => e.text).join(''), l.filter((e) => e.type === 'note').length, l.filter((e) => e.type === 'image').length]).filter((x) => x[0] || x[1] || x[2]).sort();
};
const savedAre = (want) => wb.until(async () => JSON.stringify(await saved()) === JSON.stringify(want), 10000, 'the drafts to be saved').catch(async () => assert.deepEqual(await saved(), want));
const noErrors = async (...pages) => { for (const p of pages) { assert.deepEqual(await p.eval('window.__errors'), []); assert.deepEqual(p.errors, []); } };
const online = (phone) => phone.waitFor(`!document.querySelector('.offline, .disconnected')`).then(() => sleep(300));
/** The phone is in front again. */
const front = (phone) => phone.eval(`document.dispatchEvent(new Event('visibilitychange'))`);

test('the phone cut off while the computer sends: after reconnecting it writes and sends at the first try, in a new conversation too', { skip, timeout: 120000 }, async () => {
  const { line, mac, phone } = await devices();
  await type(mac, 'From the computer');
  await boxIs(phone, 'From the computer');
  line.cut();
  await sleep(300);
  await send(mac);
  await arrived(1);
  line.mend();
  await boxIs(phone, ''); // it takes the drafts as they are, before anything is written
  await newConversation(phone);
  await type(phone, 'From the phone');
  await send(phone);
  assert.deepEqual((await arrived(2)).map((x) => x[0]).sort(), ['From the computer', 'From the phone']);
  assert.equal(got().length, 2, 'two conversations');
  await sleep(1500);
  assert.equal(flat().length, 2, 'each arrived once');
  assert.deepEqual([await saved(), await box(phone), await box(mac)], [[], '', '']);
  await noErrors(mac, phone);
});

test('text, a Note and an image written on the phone while it is cut off, into the draft the computer sends: its own draft, sent whole', { skip, timeout: 120000 }, async () => {
  const { line, mac, phone } = await devices();
  await type(mac, 'Both see this');
  await boxIs(phone, 'Both see this');
  line.cut();
  await sleep(300);
  await send(mac);
  await arrived(1);
  await type(phone, ', and the phone adds');
  await paste(phone, BOX, [['one.png', 20, IMAGES.red]]);
  // Back to the document, for a Note.
  await phone.eval('history.back()');
  await phone.waitFor(`!document.querySelector('${BOX}')`);
  await phone.click('.m-rect');
  const r = await phone.eval(`(({ left, top }) => ({ left, top }))(document.querySelector('.md-doc').getBoundingClientRect())`);
  await phone.touchDrag(r.left + 10, r.top + 4, r.left + 260, r.top + 80);
  await phone.waitFor(`!!document.querySelector('.note-popup textarea')`);
  await phone.eval(`document.querySelector('.note-popup textarea').focus()`);
  await phone.type('And this part');
  await panel(phone);
  line.mend();
  await phone.waitFor(`document.querySelectorAll('${P} .general .attach-chip:not([data-phase])').length === 1`, 30000);
  const words = await box(phone);
  assert.ok(words.includes(', and the phone adds'), words);
  await savedAre([[words, 1, 1]]);
  await send(phone);
  const l = await arrived(2);
  assert.equal(l.filter((x) => x[1].includes('red')).length, 1);
  const whole = Object.values(received(wb, 'claude')).flat().find((m) => m.images.includes('red'));
  for (const x of [words, 'And this part']) assert.ok(whole.text.includes(x), whole.text);
  await sleep(1000);
  assert.equal(flat().length, 2);
  assert.deepEqual(await saved(), []);
  await noErrors(mac, phone);
});

test('a Note written on a device that is cut off stays with its words; while a reply runs the message waits in the queue and arrives once', { skip, timeout: 120000 }, async () => {
  const line = await wb.tunnel();
  const mac = await wb.open('a.md', { init: WATCH });
  await wb.claude(mac);
  wb.script({ blocks: [{ type: 'text', text: 'Slow.' }], waitFile: go }, ...Array.from({ length: 4 }, () => ({ blocks: [{ type: 'text', text: 'Done.' }] })));
  await type(mac, 'Go');
  await send(mac);
  await mac.waitFor(`!!document.querySelector('${P} .running-line')`, 15000);
  await sleep(800); // (the conversation is saved, the other opens with it)
  const other = await wb.open('a.md', { base: line.base, init: WATCH });
  await wb.claude(other);
  await other.waitFor(`!!document.querySelector('${P} .running-line')`, 15000);
  await type(mac, 'Shared');
  await boxIs(other, 'Shared');
  line.cut();
  await sleep(300);
  await send(mac); // queued
  await mac.waitFor(`document.querySelectorAll('${P} [data-queue-id]').length === 1`);
  await other.eval(`document.querySelector('[data-tool=rect]').click()`);
  const r = await other.eval(`(({ left, top }) => ({ left, top }))(document.querySelector('.md-doc').getBoundingClientRect())`);
  await other.drag(r.left + 5, r.top + 2, r.left + 300, r.top + 90);
  await other.waitFor(`!!document.querySelector('.note-popup textarea')`);
  await other.eval(`document.querySelector('.note-popup textarea').focus()`);
  await other.type('What is this');
  line.mend();
  await other.waitFor(`document.querySelectorAll('${P} [data-queue-id]').length === 1`, 15000);
  // The field keeps the cursor while its draft becomes one of its own.
  await savedAre([['Shared', 1, 0]]);
  assert.equal(await other.eval(`document.activeElement === document.querySelector('.note-popup textarea')`), true);
  await other.type('?');
  await other.waitFor(`document.querySelector('.note-popup textarea').value === 'What is this?'`);
  await send(other);
  await other.waitFor(`document.querySelectorAll('${P} [data-queue-id]').length === 2`, 10000);
  fs.writeFileSync(go, '');
  await arrived(3);
  await sleep(1500);
  const all = Object.values(received(wb, 'claude')).flat().map((m) => m.text);
  assert.equal(all.length, 3, JSON.stringify(all));
  assert.equal(all.filter((x) => x.includes('What is this?')).length, 1);
  assert.deepEqual(await saved(), []);
  await noErrors(mac, other);
});

test('the phone only in the background: what it shows is out of date until it is in front again, and Send works at the first try', { skip, timeout: 120000 }, async () => {
  const { line, mac, phone } = await devices();
  await type(mac, 'One');
  await boxIs(phone, 'One');
  line.hold();
  await send(mac);
  await arrived(1);
  await type(mac, 'Two');
  await sleep(1500);
  assert.equal(await box(phone), 'One');
  line.release();
  await front(phone);
  await boxIs(phone, 'Two');
  await type(phone, ' and three');
  await send(phone);
  assert.deepEqual((await arrived(2)).map((x) => x[0]), ['One', 'Two and three']);
  await boxIs(mac, '');
  assert.deepEqual(await saved(), []);
  await noErrors(mac, phone);
});

test('both write at the same time, in the same draft and in others: every text is there, also after a reload of both; a draft closed on one goes on the other', { skip, timeout: 120000 }, async () => {
  const { line, mac, phone } = await devices();
  line.cut();
  await sleep(300);
  await Promise.all([type(mac, 'Computer words'), type(phone, 'Phone words')]);
  line.mend();
  await savedAre([['Computer words', 0, 0], ['Phone words', 0, 0]]);
  // Connected, in two different drafts at once.
  await mac.click(`${P} .draft-plus`);
  await boxIs(mac, '');
  for (let i = 0; i < 6; i += 1) { await type(mac, `m${i} `); await type(phone, `p${i} `); }
  const want = async () => { const l = (await saved()).map((x) => x[0].trim()); return ['Computer words', 'm0 m1 m2 m3 m4 m5', 'p0'].every((w) => l.some((x) => x.includes(w))) && l.some((x) => ['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'Phone words'].every((w) => x.includes(w))); };
  await wb.until(want, 10000, 'both texts').catch(async () => assert.fail(JSON.stringify(await saved())));
  const all = await saved();
  await mac.eval('location.reload()'); await phone.eval('location.reload()');
  await sleep(1500);
  for (const p of [mac, phone]) await p.waitFor(`!!document.querySelector('.md-doc p, ${BOX}')`, 20000);
  assert.deepEqual(await saved(), all);
  if (!(await phone.eval(`!!document.querySelector('${BOX}')`))) await panel(phone);
  await wb.claude(mac);
  const titles = (p) => p.eval(`[...document.querySelectorAll('.draft-tab[data-draft-id]:not(.tab-closing)')].map((e) => e.querySelector('.draft-tab-title').textContent)`);
  await phone.waitFor(`document.querySelectorAll('.draft-tab[data-draft-id]').length === 3`);
  const before = await titles(mac);
  assert.deepEqual(await titles(phone), before);
  await mac.eval(`document.querySelector('.draft-tab[data-draft-id] .draft-tab-close').click()`);
  await phone.waitFor(`document.querySelectorAll('.draft-tab[data-draft-id]:not(.tab-closing)').length === 2`, 10000);
  assert.deepEqual(await titles(phone), before.slice(1));
  await noErrors(mac, phone);
});

test('refused as already sent, all the same: the text stays in the input and is saved, and Send again works', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('a.md');
  await wb.claude(page);
  await type(page, 'Refused once');
  await page.eval(`(() => { const f = window.fetch; let once = true; window.fetch = (u, o) => { if (once && String(u).includes('/api/agents/send')) { once = false; return Promise.resolve(new Response(JSON.stringify({ error: 'This draft no longer exists; it may have been sent already.', code: 'draft-gone' }), { status: 409, headers: { 'Content-Type': 'application/json' } })); } return f(u, o); }; })()`);
  await send(page);
  await page.waitFor(`!!document.querySelector('.toast.error')`, 10000);
  await boxIs(page, 'Refused once');
  await savedAre([['Refused once', 0, 0]]);
  await send(page);
  assert.deepEqual((await arrived(1)).map((x) => x[0]), ['Refused once']);
  await sleep(800);
  assert.deepEqual([flat().length, await saved()], [1, []]);
  assert.deepEqual(page.errors, []);
});
