// Images are not downloaded from the server on the page they were added on
// (update39 §9): enlarged, in the message preview, queued, sent, after the
// reply ends and in Notes, without a gap; after a reload once each, for the
// three agents; a different picture has a different address; another device
// and a local file that can no longer be read get the server's.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { paste } from './fixtures/images.mjs';

let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n\nSome words to select here.\n' }, env: { FAKE_CLAUDE_SESSION: 'unique' } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const RED = [200, 40, 40]; const BLUE = [40, 60, 200]; const GREEN = [40, 160, 60];
const panel = (agent) => `.agent-panel[data-agent=${agent}]`;
/** Runs in the page from its start: what it downloaded of images, and what each drawn frame shows of them. */
const WATCH = `performance.setResourceTimingBufferSize(5000);
window.__got = () => performance.getEntriesByType('resource').filter((e) => /\\/api\\/(drafts\\/attachment|agents\\/(session\\/)?image)\\?/.test(e.name) && e.initiatorType !== 'xmlhttprequest' && e.transferSize > 0).map((e) => e.name);
window.__frames = (scope, n) => { const w = { seen: false, bad: [], frames: 0, on: true }; window.__w = w; const ok = (i) => i.complete && i.naturalWidth > 0 && i.getBoundingClientRect().height > 8;
  const look = () => { if (!w.on) return; w.frames += 1; const at = [...document.querySelectorAll(scope)]; const good = at.filter(ok).length; if (good >= n) w.seen = true; if (w.seen && (good < n || good < at.length)) w.bad.push([w.frames, good, at.length]); requestAnimationFrame(look); }; look(); };
window.__colour = (img) => { const c = document.createElement('canvas'); c.width = 9; c.height = 9; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 9, 9); return [...x.getImageData(4, 4, 1, 1).data].slice(0, 3); };`;
const open = (o = {}) => wb.open('a.md', { init: WATCH, ...o });
const got = (page) => page.eval('__got()');
const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 26);
async function show(page, agent) {
  await page.waitFor(`!!document.querySelector('.md-doc p')`); // (the workspace is back, with its panel)
  if (!(await page.eval(`!!document.querySelector('${panel(agent)}')`))) await page.click(`[data-activity=${agent}]`);
  await page.waitFor(`!!document.querySelector('${panel(agent)} textarea.general-input')`);
}
const uploaded = (page, n) => page.waitFor(`(() => { const c = [...document.querySelectorAll('.agent-panel .attach-chip')]; return c.length === ${n} && c.every((x) => !x.dataset.phase); })()`, 30000);
const sent = (agent) => `${panel(agent)} .msg.user .msg-images img`;
const colours = (page, agent) => page.waitFor(`(() => { const l = [...document.querySelectorAll('${sent(agent)}')]; return l.length && l.every((i) => i.complete && i.naturalWidth) && l.map(__colour); })()`, 15000);
const say = async (page, agent, text) => { await page.eval(`document.querySelector('${panel(agent)} textarea.general-input').focus()`); await page.type(text); };
const press = async (page, agent) => { await page.waitFor(`!document.querySelector('${panel(agent)} [data-action=send]').disabled`); await page.click(`${panel(agent)} [data-action=send]`); };

for (const agent of ['claude', 'codex', 'antigravity']) {
  test(`${agent}: two images, one in a Note: enlarged, previewed, sent, also from the queue, nothing is downloaded and nothing blinks; after a reload each once`, { skip, timeout: 180000 }, async () => {
    const page = await open();
    await show(page, agent);
    // A Note on the words, with an image of its own.
    await page.click('.toolbar [data-tool=text]');
    const p = await page.eval(`(() => { const n = document.querySelector('.md-doc p').firstChild; const r = document.createRange(); r.setStart(n, 5); r.setEnd(n, 10); const b = r.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2, b.right - 1]; })()`);
    await page.drag(p[0], p[1], p[2], p[1]);
    await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
    await paste(page, '.note-popup textarea', [['note.png', 60, BLUE]]);
    await page.waitFor(`document.querySelectorAll('.note-popup .attach-chip:not([data-phase])').length === 1`, 30000);
    await page.key('Escape', 'Escape', 27);
    await paste(page, `${panel(agent)} textarea.general-input`, [['one.png', 60, RED]]);
    await uploaded(page, 2);
    // Enlarged in the draft; the message preview.
    await page.click('.agent-panel .general .attach-chip .chip-open');
    await page.waitFor(`(() => { const i = document.querySelector('.lightbox img'); return !!i && i.complete && i.naturalWidth > 0; })()`);
    assert.match(await page.eval(`document.querySelector('.lightbox img').src`), /^blob:/);
    await page.click('.lightbox [data-action=close-image]');
    await say(page, agent, 'First words');
    await page.click(`${panel(agent)} .split-btn .arrow`);
    await page.waitFor(`!!document.querySelector('.send-menu .pop-item')`);
    await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => /Preview/.test(b.textContent)).click()`);
    await page.waitFor(`!!document.querySelector('.preview-dialog')`);
    await page.eval(`[...document.querySelectorAll('.preview-dialog [role=tab]')].find((b) => b.textContent === 'Send preview').click()`);
    await page.waitFor(`(() => { const l = [...document.querySelectorAll('.preview-dialog .msg-images img')]; return l.length === 2 && l.every((i) => i.complete && i.naturalWidth > 0 && i.src.startsWith('blob:')); })()`);
    await page.key('Escape', 'Escape', 27);
    if (await page.eval(`!!document.querySelector('.preview-dialog')`)) await page.eval(`[...document.querySelectorAll('.preview-dialog .modal-actions button')].find((b) => b.textContent === 'Close').click()`);
    // Sent, and until the history has been read again after the reply.
    await page.eval(`__frames('${sent(agent)}', 2)`);
    await press(page, agent);
    await page.waitFor(`document.querySelectorAll('${sent(agent)}').length === 2`);
    await wb.idle(page);
    await sleep(1500);
    assert.deepEqual(await page.eval('(() => { __w.on = false; return [__w.seen, __w.bad]; })()'), [true, []], 'no frame without them');
    assert.ok(await page.eval(`!!document.querySelector('${panel(agent)} .msg.user[data-seq]')`), 'the history is shown');
    assert.deepEqual((await colours(page, agent)).map((c, i) => near(c, [BLUE, RED][i])), [true, true]);
    // One that waits in the queue while a reply is written.
    if (agent === 'codex') fs.writeFileSync(path.join(wb.tmp, 'codex-script.json'), JSON.stringify([{ text: 'a b c d e f g h i j', pause: 500 }]));
    if (agent === 'claude') wb.script({ blocks: [{ type: 'sleep', ms: 5000 }, { type: 'text', text: 'Done.' }] });
    await say(page, agent, agent === 'antigravity' ? 'slow' : 'Work on it');
    await press(page, agent);
    await page.waitFor(`!!document.querySelector('${panel(agent)} .running-line')`);
    await paste(page, `${panel(agent)} textarea.general-input`, [['three.png', 60, GREEN]]);
    await uploaded(page, 1);
    await say(page, agent, 'Then this');
    await page.eval(`__frames('${sent(agent)}', 3)`);
    await press(page, agent);
    await page.waitFor(`document.querySelectorAll('${sent(agent)}').length === 3`, 30000);
    await sleep(700);
    await wb.idle(page);
    await sleep(1500);
    assert.deepEqual(await page.eval('(() => { __w.on = false; return [__w.seen, __w.bad]; })()'), [true, []], 'no frame without them, from the queue');
    assert.deepEqual(await got(page), [], 'nothing downloaded');
    // Reloaded: each once, not again after another conversation and back.
    await page.goto(wb.url('a.md'));
    await show(page, agent);
    assert.deepEqual((await colours(page, agent)).map((c, i) => near(c, [BLUE, RED, GREEN][i])), [true, true, true]);
    const once = await got(page);
    assert.equal(new Set(once).size, once.length, JSON.stringify(once));
    assert.ok(once.length <= 3, JSON.stringify(once));
    await page.click(`${panel(agent)} button[aria-label="Start a new conversation"]`);
    await page.waitFor(`!document.querySelector('${sent(agent)}')`);
    await page.eval(`document.querySelector('${panel(agent)} .conv-tab:not(.new)').click()`); // (the tabs may still be moving)
    await colours(page, agent);
    assert.deepEqual(await got(page), once, 'and not again');
    await page.goto(wb.url('a.md'));
    await show(page, agent);
    await colours(page, agent);
    assert.deepEqual(await got(page), [], 'kept by the browser over another reload');
    assert.deepEqual(page.errors, []);
  });
}

test('an earlier message rewritten with another image shows the new one, also after a reload', { skip, timeout: 120000 }, async () => {
  for (const agent of ['claude', 'codex']) {
    const page = await open();
    await show(page, agent);
    const P = panel(agent);
    await paste(page, `${P} textarea.general-input`, [['old.png', 60, RED]]);
    await uploaded(page, 1);
    await say(page, agent, 'Look at it');
    await press(page, agent);
    await wb.idle(page);
    await sleep(1200);
    // (Shown from the server once, so that the browser keeps it.)
    await page.goto(wb.url('a.md'));
    await show(page, agent);
    assert.ok(near((await colours(page, agent))[0], RED), agent);
    await page.eval(`document.querySelector('${P} .msg.user [data-action=edit-message]').click()`);
    await uploaded(page, 1);
    await page.eval(`document.querySelector('.agent-panel .general .chip-x').click()`);
    await paste(page, `${P} textarea.general-input`, [['new.png', 60, BLUE]]);
    await uploaded(page, 1);
    await press(page, agent);
    await page.waitFor(`!!document.querySelector('${sent(agent)}') && !document.querySelector('.agent-panel .general .attach-chip')`);
    await wb.until(async () => { const l = await colours(page, agent); return l.length > 0 && near(l[l.length - 1], BLUE); }, 15000, `${agent}: the new image`);
    await wb.idle(page);
    await sleep(1200);
    assert.deepEqual((await colours(page, agent)).map((c) => near(c, BLUE)), [true], `${agent}: rewritten`);
    await page.goto(wb.url('a.md'));
    await show(page, agent);
    assert.deepEqual((await colours(page, agent)).map((c) => near(c, BLUE)), [true], `${agent}: after a reload`);
    assert.deepEqual(page.errors, []);
    await wb.reset();
  }
});

test('a history that keeps the image in another size: this page goes on showing the local file; another device gets it from the server, and so does this page when the local file can no longer be read', { skip, timeout: 120000 }, async () => {
  const page = await open();
  await show(page, 'claude');
  await paste(page, `${panel('claude')} textarea.general-input`, [['big.png', 60, GREEN]]);
  await uploaded(page, 1);
  await say(page, 'claude', 'It is resized');
  await page.eval(`__frames('${sent('claude')}', 1)`);
  await press(page, 'claude');
  await wb.idle(page);
  await sleep(1500);
  assert.deepEqual(await page.eval('[__w.seen, __w.bad]'), [true, []]);
  assert.ok(await page.eval(`!!document.querySelector('${panel('claude')} .msg.user[data-seq]')`));
  assert.deepEqual(await got(page), []);
  assert.match(await page.eval(`document.querySelector('${sent('claude')}').src`), /^blob:/);
  // The file moved or deleted since: the server's, in the message and enlarged.
  await paste(page, `${panel('claude')} textarea.general-input`, [['gone.png', 60, BLUE]]);
  await uploaded(page, 1);
  await page.eval(`URL.revokeObjectURL(document.querySelector('.agent-panel .attach-chip img').src)`);
  await page.click('.agent-panel .general .attach-chip .chip-open');
  await page.waitFor(`(() => { const i = document.querySelector('.lightbox img'); return !!i && i.complete && i.naturalWidth > 0 && /drafts\\/attachment/.test(i.src); })()`);
  await page.waitFor(`/drafts\\/attachment/.test(document.querySelector('.agent-panel .attach-chip img').src)`);
  // Another device.
  const other = await open({ phone: true });
  await other.click('[data-action=open-agent]');
  await other.waitFor(`!!document.querySelector('${sent('claude')}')`);
  assert.ok(near((await colours(other, 'claude'))[0], GREEN));
  assert.equal((await got(other)).length, 1);
  assert.deepEqual([...page.errors, ...other.errors], []);
});

test('the server’s answer to a rewritten or retried message comes after the reply: the message is there once, and nothing goes on running', { skip, timeout: 120000 }, async () => {
  for (const agent of ['claude', 'codex']) {
    // (The answer to rewind-send reaches the page when window.__go is set.)
    const page = await open({ init: `${WATCH}
(() => { const real = window.fetch; window.fetch = async (u, o) => { const r = await real(u, o); if (/rewind-send/.test(String(u))) { window.__held = true; while (!window.__go) await new Promise((f) => setTimeout(f, 50)); window.__go = false; window.__held = false; } return r; }; })();` });
    await show(page, agent);
    const P = panel(agent);
    const users = () => page.eval(`[...document.querySelectorAll('${P} .messages .msg.user')].map((m) => m.textContent.replace(/\\s+/g, ' ').trim().slice(0, 14))`);
    const state = async (want, what) => { await sleep(1500); assert.deepEqual((await users()).map((t, i) => t.startsWith(want[i])), want.map(() => true), `${agent}: ${what}: ${await users()}`); assert.equal(await page.eval(`!!document.querySelector('${P} .running-line')`), false, `${agent}: ${what}: at rest`); };
    const late = async () => { await page.waitFor('window.__held === true'); await sleep(3500); await page.eval('window.__go = true'); };
    if (agent === 'claude') wb.script(...['One', 'Two', 'Three'].map((x) => ({ blocks: [{ type: 'text', text: `${x}: a reply.` }] })));
    const replies = async (n, what) => assert.equal(await page.eval(`document.querySelectorAll('${P} [data-action=retry]').length`), n, `${agent}: ${what}: its reply`);
    await say(page, agent, 'Ask this'); await press(page, agent); await wb.idle(page);
    await sleep(1200);
    await page.eval(`document.querySelector('${P} .msg.user [data-action=edit-message]').click()`);
    await page.waitFor(`document.querySelector('${P} textarea.general-input').value === 'Ask this'`);
    await press(page, agent);
    await late();
    await state(['Ask this'], 'rewritten');
    await replies(1, 'rewritten');
    await page.eval(`[...document.querySelectorAll('${P} [data-action=retry]')].pop().click()`);
    await page.click('[data-action=regenerate]');
    await late();
    await state(['Ask this'], 'retried');
    await replies(1, 'retried');
    if (agent === 'claude') assert.match(await page.eval(`document.querySelector('${P} .messages').textContent`), /Three: a reply/);
    assert.deepEqual(page.errors, []);
    await wb.reset();
  }
});
