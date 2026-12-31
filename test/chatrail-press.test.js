// One press from the navigation rail's button (update38): a closed rail shows
// as the press begins, dragging onto the track goes on like a press there, and
// the rail is as it was afterwards (update44 §1).
import './fixtures/pageaddress.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, skip, sleep } from './fixtures/workbench.mjs';

const ID = 'rail-press';
const LIST = '.agent-panel[data-agent=claude] .messages';
let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'a.md': '# A\n' } });
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  let parent = null;
  const lines = [];
  for (let i = 0; i < 120; i += 1) {
    const uuid = `${ID}-${i}`;
    const message = i % 2 ? { id: `m${i}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text: `Answer ${i}.\n\n${'More of it. '.repeat(30)}` }] } : { role: 'user', content: `Question ${i} here.` };
    lines.push(JSON.stringify({ type: message.role, message, uuid, parentUuid: parent, sessionId: ID, cwd: wb.repo, timestamp: new Date(Date.now() - (200 - i) * 60e3).toISOString() }));
    parent = uuid;
  }
  fs.writeFileSync(path.join(dir, `${ID}.jsonl`), `${lines.join('\n')}\n`);
});
after(async () => { if (wb) await wb.close(); });

const rail = (page) => page.eval(`document.querySelector('[data-chat-rail]') ? 'expanded' : document.querySelector('[data-action=chat-rail-toggle]') ? 'collapsed' : null`);
const seqAtTop = (page) => page.eval(`(() => { const l = document.querySelector('${LIST}').getBoundingClientRect(); const m = [...document.querySelectorAll('${LIST} .msg[data-seq]')].find((x) => x.getBoundingClientRect().bottom > l.top + 1); return m && +m.dataset.seq; })()`);
const state = (page) => page.eval(`({ on: document.querySelector('[data-rail-column] .nav-rail-line.on')?.dataset.railLine ?? null, pos: document.querySelector('[data-rail-pos]')?.dataset.railPos ?? null, preview: !!document.querySelector('.nav-rail-preview') })`);
const button = (page) => page.center('[data-action=chat-rail-toggle]');

/** The conversation, scrolled up, its rail collapsed. */
async function start() {
  const page = await wb.open();
  await wb.claude(page);
  await page.eval(`document.querySelector('.agent-panel[data-agent=claude] button[aria-label="Start a new conversation"]').click()`);
  await page.waitFor(`!!document.querySelector('.sessions-list [data-session="${ID}"]')`);
  await page.click(`.sessions-list [data-session="${ID}"]`);
  await page.waitFor(`(() => { const l = document.querySelector('${LIST}'); return !!l.querySelector('.msg[data-seq="119"]') && l.scrollHeight - l.scrollTop - l.clientHeight < 40; })()`);
  const c = await page.center(LIST);
  for (let i = 0; i < 12; i += 1) { await page.wheel(c.x, c.y, 0, -200); await sleep(40); }
  await sleep(300);
  assert.equal(await rail(page), 'collapsed', 'scrolling back opens nothing');
  return page;
}

/** Along the track from its entry point, stopping at each fraction; what shows there. */
async function dragAlong(page, x, entry, stops) {
  const seen = [];
  const r = await page.eval(`(() => { const t = document.querySelector('.nav-rail').getBoundingClientRect(); return { top: t.top, h: t.height }; })()`);
  await page.waitFor(`!!document.querySelector('[data-rail-column] .nav-rail-line.on')`);
  seen.push({ on: (await state(page)).on });
  for (const f of stops) {
    await page.mouseMove(x, r.top + r.h * f);
    // Rests: a turn not loaded yet loads, and the chat stands at the prompt.
    await page.waitFor(`(() => { const on = document.querySelector('[data-rail-column] .nav-rail-line.on'); return !!on && on.dataset.railLine === document.querySelector('[data-rail-pos]')?.dataset.railPos; })()`);
    const s = await state(page);
    assert.equal(s.preview, false, 'the column, not the single preview');
    seen.push(s);
  }
  const at = await offset(page);
  await page.mouseUp(x, r.top + r.h * stops.at(-1));
  await page.waitFor(`!document.querySelector('[data-rail-column]')`);
  await sleep(700);
  assert.deepEqual(await offset(page), at, 'nothing shifts on release');
  seen.push({ top: await seqAtTop(page) });
  return seen;
}
/** The message at the top of the view and how far it is scrolled past, and the text beside it in the document. */
const offset = (page) => page.eval(`(() => { const l = document.querySelector('${LIST}').getBoundingClientRect(); const m = [...document.querySelectorAll('${LIST} .msg[data-seq]')].find((x) => x.getBoundingClientRect().bottom > l.top + 1); return m && [+m.dataset.seq, Math.round(m.getBoundingClientRect().top - l.top)]; })()`);

test('press the collapsed button, drag onto the track, over several prompts and release: the same column, highlight, scrolling and end as opening it with a click and pressing on the track there', { skip }, async () => {
  const stops = [0.3, 0.55, 0.42];
  // Clicked open, then a press on the track.
  const a = await start();
  await a.click('[data-action=chat-rail-toggle]');
  await a.waitFor(`!!document.querySelector('[data-chat-rail]')`);
  const track = await a.eval(`(() => { const t = document.querySelector('.nav-rail').getBoundingClientRect(); return { x: t.left + t.width / 2, top: t.top }; })()`);
  await a.mouseDown(track.x, track.top + 3);
  const first = await dragAlong(a, track.x, track.top + 3, stops);
  // One press from the button.
  const b = await start();
  const c = await button(b);
  await b.mouseDown(c.x, c.y);
  await b.waitFor(`!!document.querySelector('[data-chat-rail]')`, 1000);
  assert.deepEqual(await state(b).then((s) => [s.on, s.preview]), [null, false], 'no prompt while on the button');
  await b.mouseMove(track.x, track.top + 3);
  const second = await dragAlong(b, track.x, track.top + 3, stops);
  assert.deepEqual(second, first);
  assert.deepEqual([await rail(a), await rail(b)], ['expanded', 'collapsed'], 'as it was before the press');
  // The same from the button of the open rail: it stays open.
  await a.mouseDown(c.x, c.y);
  await a.mouseMove(track.x, track.top + 3);
  assert.deepEqual(await dragAlong(a, track.x, track.top + 3, stops), first);
  assert.equal(await rail(a), 'expanded');
  assert.ok(second.slice(1, 4).every((s) => s.on === s.pos), JSON.stringify(second));
  assert.deepEqual([a.errors, b.errors], [[], []]);
});

test('a prompt not loaded yet, released at once: it is gone to, the rail closes', { skip }, async () => {
  const page = await start();
  const c = await button(page);
  await page.mouseDown(c.x, c.y);
  await page.waitFor(`!!document.querySelector('[data-chat-rail]')`, 1000);
  const t = await page.eval(`(() => { const r = document.querySelector('.nav-rail').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height }; })()`);
  await page.mouseMove(t.x, t.top + t.h * 0.5);
  await page.mouseMove(t.x, t.top + 5);
  assert.equal(await page.eval(`!!document.querySelector('${LIST} .msg[data-seq="0"]')`), false);
  await page.mouseUp(t.x, t.top + 5);
  await page.waitFor(`!!document.querySelector('${LIST} .msg[data-seq="0"]')`);
  await sleep(700);
  assert.deepEqual([await rail(page), await offset(page)], ['collapsed', [0, await page.eval(`(() => { const l = document.querySelector('${LIST}'); return Math.round(l.querySelector('.msg[data-seq="0"]').getBoundingClientRect().top - l.getBoundingClientRect().top); })()`)]]);
  assert.deepEqual(page.errors, []);
});

test('pressed and released on the button: a click, nothing scrolls; let go between the button and the rail, or anywhere else: as it was; the keyboard toggles', { skip }, async () => {
  const page = await start();
  const top = await page.eval(`document.querySelector('${LIST}').scrollTop`);
  const same = async (want) => { await sleep(300); assert.deepEqual([await rail(page), await page.eval(`document.querySelector('${LIST}').scrollTop`)], [want, top]); };
  const c = await button(page);
  const press = async (x, y) => { await page.mouseDown(c.x, c.y); await page.waitFor(`!!document.querySelector('[data-chat-rail]')`, 1000); await sleep(200); if (x != null) { await page.mouseMove((c.x + x) / 2, (c.y + y) / 2); await page.mouseMove(x, y); } await page.mouseUp(x ?? c.x, y ?? c.y); };
  const between = await page.eval(`document.querySelector('.sidebar').getBoundingClientRect().right`);
  // Closed: released beside the button, then on the chat.
  await press(between - 1, c.y - 14);
  await same('collapsed');
  await press(c.x - 200, c.y + 200);
  await same('collapsed');
  // On the button, also held for a while.
  await press();
  await same('expanded');
  await press(c.x - 200, c.y + 200);
  await same('expanded');
  await press();
  await same('collapsed');
  await page.click('[data-action=chat-rail-toggle]');
  await same('expanded');
  await page.click('[data-action=chat-rail-toggle]');
  await same('collapsed');
  await page.eval(`document.querySelector('[data-action=chat-rail-toggle]').focus()`);
  await page.eval(`document.activeElement.click()`); // as Enter does: a click without a press
  await same('expanded');
  assert.deepEqual(page.errors, []);
});
