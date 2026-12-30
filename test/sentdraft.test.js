// After sending a draft, a new empty draft is selected (update43 §4): the
// other drafts stay as they are and in order, and none of them is opened.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';

const P = '.agent-panel[data-agent=claude]';
const BOX = `${P} .draft-body:not(.big) textarea.general-input`;
const SEND = `${P} [data-action=send]`;
let wb = null;
let go = null; // the running reply ends when this file is there
before(async () => { if (skip) return; wb = await startWorkbench({ files: { 'a.md': '# A\n\nWords of the document to quote.\n' } }); go = path.join(wb.tmp, 'go'); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) { fs.writeFileSync(go, ''); await wb.reset(); } });

const reply = (text = 'Done.', extra = {}) => ({ blocks: [{ type: 'text', text }], ...extra });
/** The tabs, the selected one with *. */
const tabs = (page) => page.eval(`[...document.querySelectorAll('${P} .draft-tab[data-draft-id]:not(.tab-closing)')].map((e) => e.querySelector('.draft-tab-title').textContent + (e.classList.contains('active') ? '*' : ''))`);
const are = (page, want, what = '') => page.waitFor(`JSON.stringify([...document.querySelectorAll('${P} .draft-tab[data-draft-id]:not(.tab-closing)')].map((e) => e.querySelector('.draft-tab-title').textContent + (e.classList.contains('active') ? '*' : ''))) === ${q(JSON.stringify(want))}`, 8000).catch(async () => assert.deepEqual(await tabs(page), want, what));
const writing = (page) => page.eval(`document.activeElement === document.querySelector('${BOX}')`);
const focused = (page) => page.waitFor(`document.activeElement === document.querySelector('${BOX}')`, 5000);
const sent = (page) => page.eval(`[...document.querySelectorAll('${P} .messages > .msg.user .md')].map((e) => e.textContent.trim())`);
const pick = async (page, title) => { await page.eval(`[...document.querySelectorAll('${P} .draft-tab[data-draft-id]')].find((e) => e.querySelector('.draft-tab-title').textContent === ${q(title)}).click()`); await page.waitFor(`document.querySelector('${P} .draft-tab.active .draft-tab-title')?.textContent === ${q(title)}`); await focused(page); };
const enter = (page) => page.key('Enter', 'Enter', 13);
/** One draft for each text, in this order. */
async function write(page, texts) {
  await page.waitFor(`!!document.querySelector('${BOX}')`);
  for (const [i, x] of texts.entries()) {
    if (i) await page.eval(`document.querySelector('${P} .draft-plus').click()`);
    if (i) await page.waitFor(`document.querySelector('${BOX}').value === ''`);
    await page.eval(`document.querySelector('${BOX}').focus()`);
    await page.type(x);
  }
  await are(page, texts.map((x, i) => (i === texts.length - 1 ? `${x}*` : x)));
}
async function open(texts, opts = {}) {
  const page = await wb.open('a.md', opts);
  await wb.claude(page);
  await write(page, texts);
  return page;
}
const running = async (page, text = 'Go') => {
  fs.rmSync(go, { force: true });
  wb.script(reply('Slow.', { waitFile: go }), ...Array.from({ length: 6 }, () => reply()));
  await wb.ask(page, text);
  await page.waitFor(`!!document.querySelector('${P} .running-line')`);
};
const E = 'Empty draft';
/** The page's side questions are answered at once (the fake CLI has no answer to them). */
const BTW = `{ const real = window.fetch; window.__btw = []; window.fetch = (u, o) => (String(u).startsWith('/api/agents/btw') ? (window.__btw.push(JSON.parse(o.body).question), Promise.resolve(new Response(JSON.stringify({ answer: 'Because.' }), { headers: { 'content-type': 'application/json' } }))) : real(u, o)); }`;

test('the second of four, sent by button and by Enter: an empty draft at the end with the cursor in it, the others unchanged; Enter twice sends one; closing a draft still selects its neighbour', { skip, timeout: 60000 }, async () => {
  const page = await open(['one', 'two', 'three', 'four']);
  wb.script(reply(), reply(), reply());
  await pick(page, 'two');
  await page.click(SEND);
  await are(page, ['one', 'three', 'four', `${E}*`]);
  await focused(page);
  await wb.idle(page);
  await are(page, ['one', 'three', 'four', `${E}*`], 'after the reply too');
  // By Enter, twice.
  await pick(page, 'three'); // (the empty one goes)
  await are(page, ['one', 'three*', 'four']);
  await enter(page);
  await enter(page);
  await are(page, ['one', 'four', `${E}*`]);
  assert.equal(await writing(page), true);
  await wb.idle(page);
  await enter(page);
  await sleep(500);
  assert.deepEqual(await sent(page), ['two', 'three']);
  // What is written next is the new draft's.
  await page.type('five');
  await are(page, ['one', 'four', 'five*']);
  await pick(page, 'one');
  await page.eval(`document.querySelector('${P} .draft-tab.active .draft-tab-close').click()`);
  await are(page, ['four*', 'five']);
  // With "Automatically focus the Prompt" off, Send takes no focus (Enter leaves the cursor where it is).
  await wb.put('/api/settings', { autoFocusPrompt: false });
  wb.script(reply(), reply());
  await sleep(300);
  await page.click(SEND);
  await are(page, ['five', `${E}*`]);
  await sleep(300);
  assert.equal(await writing(page), false);
  await wb.put('/api/settings', { autoFocusPrompt: true });
  await wb.idle(page);
  assert.deepEqual(page.errors, []);
});

test('a second Enter sends no suggestion either: after /btw while the last reply\'s suggestion shows', { skip, timeout: 60000 }, async () => {
  await wb.put('/api/settings', { predictNext: { claude: true } });
  const page = await open(['one'], { init: BTW });
  wb.script(reply('Done.', { suggestion: 'Suggested next step' }), reply());
  await enter(page);
  await wb.idle(page);
  const shows = await page.waitFor(`!!document.querySelector('${P} .suggestion')`, 6000).catch(() => false);
  assert.ok(shows, 'the suggestion shows');
  await page.type('/btw What is this?');
  await enter(page);
  await enter(page);
  await sleep(700);
  assert.deepEqual([await sent(page), await page.eval('window.__btw')], [['one'], ['What is this?']]);
  // Later it is sent with one Enter, as before.
  await sleep(1000);
  assert.equal(await writing(page), true);
  await enter(page);
  await page.waitFor(`document.querySelectorAll('${P} .messages > .msg.user').length === 2`);
  assert.deepEqual(await sent(page), ['one', 'Suggested next step']);
  await wb.idle(page);
  await wb.put('/api/settings', { predictNext: { claude: false } });
  assert.deepEqual(page.errors, []);
});

test('Queue, Steer and BTW while a reply is running; a message taken back comes to its old place, also after writing in the new draft', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('a.md', { init: BTW });
  await wb.claude(page);
  await running(page);
  await write(page, ['one', 'two', 'three', 'four']);
  // Queued, and taken back at once.
  await pick(page, 'two');
  await page.click(SEND);
  await are(page, ['one', 'three', 'four', `${E}*`]);
  await focused(page);
  await page.waitFor(`!!document.querySelector('${P} [data-action=unqueue]')`);
  await page.click(`${P} [data-action=unqueue]`);
  await are(page, ['one', 'two*', 'three', 'four']);
  // Two queued, and written in the new draft: each back at its place, what was written in its own tab.
  await enter(page);
  await are(page, ['one', 'three', 'four', `${E}*`]);
  await pick(page, 'three');
  await enter(page);
  await are(page, ['one', 'four', `${E}*`]);
  await page.type('meanwhile');
  await page.waitFor(`document.querySelectorAll('${P} [data-action=unqueue]').length === 2`);
  await page.click(`${P} [data-action=unqueue]`);
  await are(page, ['one', 'two*', 'four', 'meanwhile']);
  await page.waitFor(`document.querySelectorAll('${P} [data-action=unqueue]').length === 1`);
  await page.click(`${P} [data-action=unqueue]`);
  await are(page, ['one', 'two', 'three*', 'four', 'meanwhile']);
  // BTW, by its button.
  await pick(page, 'two');
  await page.waitFor(`!!document.querySelector('${P} [data-action=btw]')`);
  await page.click(`${P} [data-action=btw]`);
  await are(page, ['one', 'three', 'four', 'meanwhile', `${E}*`]);
  await focused(page);
  // Steer, into a reply that takes it.
  fs.writeFileSync(go, '');
  await wb.idle(page);
  await are(page, ['one', 'three', 'four', 'meanwhile', `${E}*`]);
  wb.script({ live: true, blocks: [{ type: 'text', text: 'Part one.' }, { type: 'sleep', ms: 4000 }, { type: 'text', text: 'Part two.' }] });
  await page.type('Go on');
  await enter(page);
  await page.waitFor(`!!document.querySelector('${P} .running-line')`);
  await pick(page, 'three');
  await enter(page);
  await are(page, ['one', 'four', 'meanwhile', `${E}*`]);
  await page.waitFor(`!!document.querySelector('${P} .steer-btn')`);
  await page.click(`${P} .steer-btn`);
  await page.waitFor(`[...document.querySelectorAll('${P} .messages > .msg.user .md')].at(-1).textContent.trim() === 'three'`);
  await wb.idle(page);
  await are(page, ['one', 'four', 'meanwhile', `${E}*`]);
  assert.deepEqual([await sent(page), await page.eval('window.__btw')], [['Go', 'Go on', 'three'], ['two']]);
  assert.deepEqual(page.errors, []);
});

test('a send that fails: its draft is selected again at its old place; what was written meanwhile stays in its own tab; with the most drafts allowed; with a single draft', { skip, timeout: 60000 }, async () => {
  const names = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven'];
  // The next message to the agent waits, then fails (window.__fail()).
  const page = await open(names, { init: `{ const real = window.fetch; window.__hold = false; window.fetch = (u, o) => (window.__hold && String(u).startsWith('/api/agents/send') ? new Promise((r) => { window.__fail = () => { window.__hold = false; r(new Response(JSON.stringify({ error: 'Refused' }), { status: 500, headers: { 'content-type': 'application/json' } })); }; }) : real(u, o)); }` });
  const failing = async (title) => { await pick(page, title); await page.eval('window.__hold = true; window.__fail = null'); await enter(page); await page.waitFor('!!window.__fail'); };
  await failing('two');
  await are(page, [...names.filter((x) => x !== 'two'), `${E}*`]);
  assert.equal((await tabs(page)).length, 11);
  await page.eval('window.__fail()');
  await are(page, names.map((x) => (x === 'two' ? 'two*' : x)));
  await failing('eleven');
  await page.type('meanwhile');
  await page.eval('window.__fail()');
  await are(page, [...names.slice(0, 10), 'eleven*', 'meanwhile']);
  assert.equal(await page.eval(`document.querySelector('${BOX}').value`), 'eleven');
  assert.deepEqual(await sent(page), []);
  // One draft alone.
  for (let n = 11; n > 0; n -= 1) { await page.eval(`document.querySelector('${P} .draft-tab.active .draft-tab-close').click()`); await page.waitFor(`document.querySelectorAll('${P} .draft-tab[data-draft-id]:not(.tab-closing)').length === ${n}`); }
  const last = (await tabs(page))[0].replace('*', '');
  await failing(last);
  assert.deepEqual([await page.eval(`document.querySelector('${BOX}').value`), await writing(page)], ['', true]);
  await page.type('new');
  await page.eval('window.__fail()');
  await are(page, [`${last}*`, 'new']);
  assert.deepEqual(page.errors, []);
});

test('an earlier message rewritten: an empty draft too, and none of the others', { skip, timeout: 60000 }, async () => {
  const page = await open(['first']);
  wb.script(reply('Reply one.'), reply('Reply two.'));
  await enter(page);
  await wb.idle(page);
  await write(page, ['one', 'two']);
  await page.waitFor(`!!document.querySelector('${P} [data-action=edit-message]')`);
  await page.eval(`document.querySelector('${P} [data-action=edit-message]').click()`);
  await page.waitFor(`!!document.querySelector('${P} .rewind-banner') && document.querySelector('${BOX}').value === 'first'`);
  await focused(page);
  await page.type(' again');
  await enter(page);
  await are(page, ['one', 'two', `${E}*`]);
  assert.equal(await writing(page), true);
  await wb.idle(page);
  await page.waitFor(`[...document.querySelectorAll('${P} .messages > .msg.user .md')].map((e) => e.textContent.trim()).join() === 'first again'`);
  await are(page, ['one', 'two', `${E}*`]);
  assert.deepEqual(page.errors, []);
});

test('a Note made right after sending goes to the new draft; sent by its own icon and by Enter in it, the cursor is in the next empty one; a second window shows the same drafts', { skip, timeout: 60000 }, async () => {
  const page = await open(['one', 'two']);
  const other = await wb.open('a.md');
  await wb.claude(other);
  await are(other, ['one', 'two*']);
  wb.script(reply(), reply(), reply());
  await pick(page, 'one');
  await enter(page);
  await are(page, ['two', `${E}*`]);
  await are(other, ['two', `${E}*`]);
  const note = async (words) => {
    const p = await page.eval(`(() => { const e = [...document.querySelectorAll('.md-preview p, .doc p')].find((x) => x.textContent.includes('Words of')); const r = e.getBoundingClientRect(); return [r.left + 2, r.top + r.height / 2]; })()`);
    await page.click('.tool-group [data-tool=text]');
    await page.drag(p[0], p[1], p[0] + 90, p[1]);
    await page.waitFor(`!!document.querySelector('.note-popup .note-input, .note-pop .note-input, [data-action=note-send]')`);
    await sleep(200);
    await page.type(words);
  };
  await note('What of this');
  await are(page, ['two', 'What of this*']);
  await page.click('[data-action=note-send]');
  await are(page, ['two', `${E}*`]);
  await focused(page);
  await wb.idle(page);
  await note('And this');
  await enter(page);
  await are(page, ['two', `${E}*`]);
  await focused(page);
  await wb.idle(page);
  await are(other, ['two', `${E}*`]);
  assert.equal(await page.eval(`document.querySelectorAll('${P} .messages > .msg.user').length`), 3);
  assert.deepEqual([...page.errors, ...other.errors], []);
});

test('on a phone the keyboard stays as it is: open when the box had the cursor, closed otherwise', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('a.md', { phone: true });
  await page.click('[data-action=open-agent]');
  await page.waitFor(`!!document.querySelector('.agent-panel')`);
  if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('[data-pane=claude]');
  await write(page, ['one', 'two', 'three']);
  wb.script(reply(), reply());
  const tapSend = async () => { const c = await page.center(SEND); await page.tap(c.x, c.y); };
  const watch = () => page.eval(`(() => { window.__focus = []; for (const k of ['focusin', 'focusout']) document.addEventListener(k, (e) => { if (e.target.matches('textarea, input')) window.__focus.push(k); }); })()`);
  await watch();
  // Closed: it does not open.
  await page.eval('document.activeElement.blur(); window.__focus = []');
  await tapSend();
  await are(page, ['one', 'two', `${E}*`]);
  await sleep(300);
  assert.deepEqual(await page.eval('[window.__focus, document.activeElement.tagName]'), [[], await page.eval('document.activeElement.tagName')]);
  assert.equal(await writing(page), false);
  await wb.idle(page);
  // Open, sent by the keyboard's Enter: it stays open.
  await page.eval(`[...document.querySelectorAll('${P} .draft-tab[data-draft-id]')].find((e) => e.textContent.includes('two')).click()`);
  await are(page, ['one', 'two*']);
  await page.eval(`document.querySelector('${BOX}').focus(); window.__focus = []`);
  await enter(page);
  await are(page, ['one', `${E}*`]);
  await sleep(300);
  assert.deepEqual(await page.eval('window.__focus'), []);
  assert.equal(await writing(page), true);
  assert.deepEqual(page.errors, []);
});
