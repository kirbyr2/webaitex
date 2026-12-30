// The navigation buttons at the top of the scroll bars, and the chat's rail
// that opens by itself on the way back through a conversation (update43 §1).
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, paperSkip as skip, sleep } from './fixtures/workbench.mjs';
import { OUTLINE } from './fixtures/outlinepaper.mjs';

const ROOT = 'paper/main.tex';
const DOC = '[data-action=doc-rail-toggle]';
const CHAT = '[data-action=chat-rail-toggle]';
const panel = (agent) => `.agent-panel[data-agent=${agent}]`;
const LIST = `${panel('claude')} .messages`;
const mod = process.platform === 'darwin' ? 4 : 2;
const para = 'Some words of a paragraph that is long enough to fill a line or two in the preview. '.repeat(6);
const MD = `# Title\n\n${Array.from({ length: 14 }, (_, i) => `## Part ${i + 1}\n\n${para}\n`).join('\n')}`;
let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { ...OUTLINE, 'long.md': MD, 'one.md': `# Only one\n\n${para.repeat(12)}\n` } });
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const write = (id, prompts, reply = 30) => {
    let parent = null;
    const lines = [];
    for (let i = 0; i < prompts; i += 1) for (const role of ['user', 'assistant']) {
      const uuid = `${id}-${i}-${role}`;
      const message = role === 'user' ? { role, content: `Question ${i + 1}` } : { id: `m-${uuid}`, role, model: 'fake', content: [{ type: 'text', text: `Answer ${i}.\n\n${'More of it. '.repeat(reply)}` }] };
      lines.push(JSON.stringify({ type: role, message, uuid, parentUuid: parent, sessionId: id, cwd: wb.repo, timestamp: new Date(Date.now() - (300 - i) * 60e3).toISOString() }));
      parent = uuid;
    }
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
  };
  write('long', 60);
  write('eight', 4, 400); // eight messages, many screens
  write('five', 5, 400);
  write('short', 60, 1);
  await wb.build(ROOT);
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (!wb) return; await wb.reset(); await wb.put('/api/settings', { swapPanels: false }); });

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
async function open(file = ROOT, opts = {}) {
  const page = await wb.open(file, opts);
  if (file === ROOT) await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 20`, 20000);
  return page;
}
async function conversation(page, id) {
  await wb.claude(page);
  await page.eval(`document.querySelector('${panel('claude')} button[aria-label="Start a new conversation"]').click()`);
  await page.waitFor(`!!document.querySelector('.sessions-list [data-session="${id}"]')`);
  await page.click(`.sessions-list [data-session="${id}"]`);
  await page.waitFor(`!!document.querySelector('${LIST} .msg[data-seq]') && ${END}`);
  await sleep(250);
}
const END = `(() => { const l = document.querySelector('${LIST}'); return l.scrollHeight - l.scrollTop - l.clientHeight < 24; })()`;
const setView = async (page, v) => { await page.click(`.toolbar [data-view=${v}]`); await page.waitFor(`document.querySelector('.toolbar [data-view=${v}]').getAttribute('aria-selected') === 'true'`); await sleep(400); };
const swap = async (page, right) => { await wb.put('/api/settings', { swapPanels: right }); await page.waitFor(`!!document.querySelector('.workbench.swapped') === ${right}`); await sleep(250); };
const railOpen = (page, which) => page.eval(`!!document.querySelector('[data-${which}-rail]:not(.leaving)')`);
/** A rectangle, to a tenth of a pixel; null: not on screen. */
const RECT = `(e) => { const r = e && e.getBoundingClientRect(); return r && r.width && r.height ? { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } : null; }`;
const rect = (page, sel) => page.eval(`(${RECT})(document.querySelector('${sel}'))`);
/** Where a button stands: 'bar' (the top of the scroll bar), 'first' or 'last' in its row, or null. */
const placeOf = (page, sel) => page.eval(`(() => { const b = [...document.querySelectorAll('${sel}')].find((e) => e.offsetParent); if (!b) return null; const box = ${RECT};
  const col = b.closest('.bar-col'); if (col) { const m = box(col.parentElement.querySelector('.pdf-scroll, .md-scroll, .cm-scroller, .messages')); const r = box(b); return Math.abs(m.r - r.r) < 0.5 && Math.abs(m.t - r.t) < 0.5 ? 'bar' : 'column elsewhere'; }
  const row = b.closest('.toolbar, .conv-head'); const x = box(b).l; const all = [...row.children].map(box).filter((r) => r && r.w > 1).map((r) => r.l); return x <= Math.min(...all) + 1 ? 'first' : x >= Math.max(...all) - 1 ? 'last' : 'within'; })()`);
const hit = (page, x, y, sel) => page.eval(`!!document.elementFromPoint(${x}, ${y})?.closest('${sel}')`);
/** The scroll bar below a button: its thumb pressed at the top and dragged down; what it scrolls has moved. */
async function dragThumb(page, scroller, btn) {
  const top = () => page.eval(`document.querySelector('${scroller}').scrollTop`);
  await page.eval(`document.querySelector('${scroller}').scrollTop = 0`);
  await sleep(300);
  assert.equal(await top(), 0);
  const b = await rect(page, btn);
  const x = b.l + b.w / 2;
  const from = b.b + 20 + (await page.eval(`(() => { const t = document.querySelector('${btn}').closest('.bar-col').querySelector('.bar-track'); return t.getBoundingClientRect().top; })()`)) - b.b;
  await page.mouseDown(x, from);
  for (const d of [10, 30, 60]) { await page.mouseMove(x, from + d); await sleep(40); }
  await page.mouseUp(x, from + 60);
  await sleep(250);
  const down = await top();
  assert.ok(down > 60, `${scroller} dragged: ${down}`);
  // Released, it stays there, and the bar with it.
  const at = await page.eval(`(() => { const t = document.querySelector('${btn}').closest('.bar-col').querySelector('.bar-track'); return [t.scrollTop, t.scrollHeight - t.clientHeight, (${`document.querySelector('${scroller}')`}).scrollHeight - (${`document.querySelector('${scroller}')`}).clientHeight]; })()`);
  assert.ok(Math.abs(at[0] - down) < 2 && Math.abs(at[1] - at[2]) < 2, JSON.stringify([at, down]));
  return down;
}

test('each cell of the placement table: sidebar on the left, on the right, the document area hidden on either side, scroll bars that show only while scrolling', { skip, timeout: 90000 }, async () => {
  const page = await open();
  await conversation(page, 'long');
  const where = async () => ({ doc: await placeOf(page, DOC), chat: await placeOf(page, CHAT) });
  const hide = async (on) => { await page.click(on ? '[data-action=hide-doc]' : '[data-action=show-doc]'); await page.waitFor(`!!document.querySelector('.workbench.doc-hidden') === ${on}`); await sleep(300); };
  const seen = {};
  for (const [bars, overlay] of [['usual', false], ['while scrolling', true]]) {
    await page.overlayBars(overlay);
    await page.waitFor(`document.documentElement.classList.contains('bars-beside') === ${!overlay}`);
    for (const right of [false, true]) {
      await swap(page, right);
      seen[`${bars}, ${right ? 'right' : 'left'}`] = await where();
      await shot(page, `place-${overlay ? 'overlay' : 'usual'}-${right ? 'right' : 'left'}`);
      await hide(true);
      seen[`${bars}, ${right ? 'right' : 'left'}, document hidden`] = await where();
      await hide(false);
      await page.waitFor(`!!document.querySelector('${DOC}')`);
    }
  }
  assert.deepEqual(seen, {
    'usual, left': { doc: 'bar', chat: 'bar' },
    'usual, left, document hidden': { doc: null, chat: 'bar' },
    'usual, right': { doc: 'first', chat: 'first' },
    'usual, right, document hidden': { doc: null, chat: 'bar' },
    'while scrolling, left': { doc: 'last', chat: 'last' },
    'while scrolling, left, document hidden': { doc: null, chat: 'last' },
    'while scrolling, right': { doc: 'first', chat: 'first' },
    'while scrolling, right, document hidden': { doc: null, chat: 'last' },
  });
  // Elsewhere the scroll bar has its whole column and the rows their room.
  assert.equal(await page.eval(`document.querySelectorAll('.bar-col').length`), 0);
  await page.overlayBars(false);
  await swap(page, false);
  await page.waitFor(`document.querySelectorAll('.bar-col').length === 2`);
  assert.equal(await page.eval(`document.querySelectorAll('.toolbar .rail-btn, .conv-head .rail-btn').length`), 0);
  assert.equal(await page.eval(`document.querySelector('.conv-head > .rail-slot').offsetWidth`), 0, 'no gap where it was');
  // As wide as the bar, up to the window's edge; beside the sidebar's edge the whole button is its own.
  const bar = await page.eval(`(() => { const p = document.querySelector('.pdf-scroll'); return p.offsetWidth - p.clientWidth; })()`);
  const [d, c] = [await rect(page, DOC), await rect(page, CHAT)];
  assert.deepEqual([d.w, c.w, d.r], [bar, bar, 1400]);
  for (const y of [d.t + 1, d.b - 1]) for (const x of [d.l + 0.5, 1399]) assert.ok(await hit(page, x, y, DOC), `${x},${y}`);
  for (const x of [c.l + 0.5, c.r - 1]) assert.ok(await hit(page, x, c.t + 12, CHAT), `${x}`);
  const edge = await rect(page, '.main-split');
  for (const x of [edge.l - 2, edge.l]) assert.ok(await hit(page, x, c.t + 12, '.main-split'), 'the edge that resizes the sidebar is free beside the button');
  assert.deepEqual(page.errors, []);
});

for (const [kind, file, views] of [['paper', ROOT, ['pdf', 'tex', 'split']], ['Markdown file', 'long.md', ['preview', 'source', 'split']]]) {
  test(`a long ${kind}: in its three views the button stands still, the thumb below it can be dragged at the very top, a click and one press onto the rail work, the rail's first controls are free at once`, { skip, timeout: 90000 }, async () => {
    const page = await open(file);
    await page.waitFor(`!!document.querySelector('${DOC}')`);
    const scroller = { pdf: '.pdf-scroll', tex: '.tex-pane .cm-scroller', preview: '.md-scroll', source: '.md-source .cm-scroller', split: kind === 'paper' ? '.pdf-scroll' : '.md-scroll' };
    let at = null;
    for (const v of views) {
      await setView(page, v);
      await page.waitFor(`document.querySelectorAll('${DOC}').length === 1 && !!document.querySelector('${scroller[v]}')`);
      const b = await rect(page, DOC);
      at ||= b;
      assert.deepEqual(b, at, `${v}: where it was`);
      await dragThumb(page, scroller[v], DOC);
      await page.eval(`document.querySelector('${scroller[v]}').scrollTop = 0`);
      // A click, and without another move the three controls are there to press.
      const [x, y] = [b.l + b.w / 2, b.t + b.h / 2];
      const off = await page.eval(`getComputedStyle(document.querySelector('${DOC}')).color`);
      await page.clickAt(x, y);
      await page.waitFor(`!!document.querySelector('[data-doc-rail] .nav-rail-mark')`);
      await sleep(600); // (as long as a tooltip takes)
      assert.notEqual(await page.eval(`getComputedStyle(document.querySelector('${DOC}')).color`), off, 'coloured while the rail is there');
      if (kind === 'paper') for (const k of ['section', 'theorem', 'formula']) assert.ok(await page.eval(`(() => { const e = document.querySelector('[data-rail-kind=${k}]'); const r = e.getBoundingClientRect(); return [[r.left + 3, r.top + 2], [r.right - 3, r.bottom - 3]].every(([x, y]) => document.elementFromPoint(x, y) === e); })()`), k);
      await shot(page, `views-${kind === 'paper' ? 'paper' : 'md'}-${v}`);
      await page.clickAt(x, y);
      await page.waitFor(`!document.querySelector('[data-doc-rail]')`);
      // One press, straight from the button into the rail.
      await page.mouseDown(x, y);
      await page.waitFor(`!!document.querySelector('[data-doc-rail] .nav-rail')`);
      const r = await rect(page, '[data-doc-rail] .nav-rail');
      for (const f of [0.3, 0.5, 0.7]) { await page.mouseMove(r.l + r.w / 2, r.t + r.h * f); await sleep(60); }
      await page.waitFor(`!!document.querySelector('[data-rail-column] .nav-rail-line.on')`);
      await page.mouseUp(r.l + r.w / 2, r.t + r.h * 0.7);
      await page.waitFor(`!document.querySelector('[data-rail-column]')`);
      await page.waitFor(`document.querySelector('${scroller[v]}').scrollTop > 100`);
      await page.clickAt(x, y);
      await page.waitFor(`!document.querySelector('[data-doc-rail]')`);
      await page.mouseTo(500, 500);
    }
    if (kind === 'paper') {
      // Zoomed in, it stays; zoomed out until nothing scrolls, the column stays too.
      await setView(page, 'pdf');
      const zoom = async (dir, done) => { for (let i = 0; i < 30 && !(await page.eval(done)); i += 1) { await page.click(`.toolbar .zoom-step:${dir === 'in' ? 'last' : 'first'}-child`); await sleep(120); } assert.ok(await page.eval(done), dir); await sleep(300); };
      const S = `document.querySelector('.pdf-scroll')`;
      await zoom('in', `${S}.scrollWidth > ${S}.clientWidth + 100`);
      assert.deepEqual(await rect(page, DOC), at);
      const low = await rect(page, '.bar-col');
      assert.ok(low.b <= (await rect(page, '.pdf-scroll')).b - 10, 'above the horizontal bar');
      await zoom('out', `${S}.scrollWidth <= ${S}.clientWidth && ${S}.clientHeight > document.querySelector('.pdf-page').offsetHeight * 1.5`);
      assert.deepEqual(await rect(page, DOC), at);
      await shot(page, 'views-paper-small');
    }
    assert.deepEqual(page.errors, []);
  });
}

test('nothing to scroll: a short PDF and a short chat keep the column and the button; one heading has none and the whole bar; a narrow window; dark', { skip, timeout: 90000 }, async () => {
  const page = await open('one.md');
  await setView(page, 'preview');
  await sleep(500);
  assert.equal(await page.eval(`document.querySelectorAll('${DOC}, .bar-col').length`), 0);
  const s = await rect(page, '.md-scroll');
  assert.ok(await hit(page, s.r - 5, s.t + 5, '.md-scroll'), 'the bar begins at the top');
  await wb.file(page, 'long.md');
  await setView(page, 'preview');
  const was = await rect(page, DOC);
  wb.write('long.md', '# A\n\nWords\n\n# B\n\nWords\n');
  await page.waitFor(`document.querySelector('.md-scroll').scrollHeight <= document.querySelector('.md-scroll').clientHeight && document.querySelectorAll('.md-doc h1').length === 2`);
  await sleep(300);
  assert.deepEqual(await rect(page, DOC), was);
  assert.equal(await page.eval(`(() => { const m = document.querySelector('.md-scroll'); return m.offsetWidth - m.clientWidth; })()`), was.w, 'the column stays');
  assert.equal(await page.eval(`(() => { const t = document.querySelector('.bar-track'); return t.scrollHeight - t.clientHeight; })()`), 0);
  wb.write('long.md', MD);
  await page.waitFor(`(() => { const t = document.querySelector('.bar-track'); return t.scrollHeight - t.clientHeight > 500; })()`);
  // Dark: other colours, the same place.
  const colours = () => page.eval(`(() => { const c = getComputedStyle(document.querySelector('${DOC}')); return [c.color, c.backgroundColor, getComputedStyle(document.querySelector('.bar-track')).colorScheme]; })()`);
  await page.scheme('light');
  const light = await colours();
  await page.scheme('dark');
  await page.waitFor(`matchMedia('(prefers-color-scheme: dark)').matches`);
  await sleep(300);
  const dark = await colours();
  assert.ok(light[0] !== dark[0] && light[1] !== dark[1], JSON.stringify([light, dark]));
  await page.click(DOC);
  await shot(page, 'dark');
  await page.scheme('light');
  const narrow = await open(ROOT, { width: 640, height: 700 });
  await narrow.waitFor(`!!document.querySelector('${DOC}')`);
  const b = await rect(narrow, DOC);
  assert.equal(b.r, 640);
  await narrow.clickAt(b.l + 7, b.t + 12);
  await narrow.waitFor(`!!document.querySelector('[data-doc-rail]')`);
  await shot(narrow, 'narrow');
  assert.deepEqual([page.errors, narrow.errors], [[], []]);
});

test('two documents side by side have a button each; in full screen both are pressed without the bars coming, and the bars, once there, leave the outer one free', { skip, timeout: 90000 }, async () => {
  const page = await open();
  await wb.file(page, 'long.md');
  await setView(page, 'preview');
  await page.eval(`(() => { const t = [...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes('main.tex')); const r = t.getBoundingClientRect(); t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 9, clientY: r.top + 9 })); })()`);
  await page.eval(`[...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent.includes('Move to other pane')).click()`);
  await page.waitFor(`document.querySelectorAll('.doc-pane').length === 2 && document.querySelectorAll('${DOC}').length === 2`, 15000);
  await sleep(400);
  const both = () => page.eval(`[...document.querySelectorAll('.doc-pane')].map((p) => { const box = ${RECT}; const b = box(p.querySelector('${DOC}')); const m = box(p.querySelector('.pdf-scroll, .md-scroll')); return b && m && Math.abs(b.r - m.r) < 0.5 && Math.abs(b.t - m.t) < 0.5 ? b : null; })`);
  assert.ok((await both()).every(Boolean));
  await page.click('[data-action=doc-fullscreen]');
  await page.waitFor(`!!document.querySelector('.doc-area.fullscreen')`);
  await page.mouseTo(800, 500);
  await page.waitFor(`!document.querySelector('.doc-area.revealed')`);
  const at = await both();
  assert.ok(at.every(Boolean) && at.every((b) => b.t < 3), JSON.stringify(at));
  for (const [i, b] of at.entries()) {
    const [x, y] = [b.l + b.w / 2, b.t + b.h / 2];
    for (const d of [80, 50, 25, 8]) await page.mouseTo(x - d * 0.6, y + d); // as a hand comes: slantwise, from below
    await page.clickAt(x, y);
    await page.waitFor(`document.querySelectorAll('[data-doc-rail]').length === ${i + 1}`);
    await sleep(450);
    assert.equal(await page.eval(`!!document.querySelector('.doc-area.revealed')`), false, 'the bars stay away');
    // The three controls beside it too.
    const k = await page.eval(`(() => { const e = [...document.querySelectorAll('[data-rail-kind=section]')].map((x) => x.getBoundingClientRect()).find((r) => r.left < ${b.l} && r.left > ${b.l - 40}); return e ? { x: e.left + 5, y: e.top + 5 } : null; })()`);
    if (k) { await page.mouseTo(k.x, k.y); await sleep(200); assert.equal(await page.eval(`!!document.querySelector('.doc-area.revealed')`), false); }
    await page.mouseTo(x - 200, 500);
  }
  await shot(page, 'fullscreen');
  // Called, the bars end beside the outer scroll bar.
  await page.mouseTo(700, 4);
  await page.waitFor(`!!document.querySelector('.doc-area.revealed')`);
  await sleep(150);
  await shot(page, 'fullscreen-bars');
  const outer = at.at(-1);
  assert.ok(await hit(page, 1399, outer.t + 12, DOC));
  assert.ok(await page.eval(`document.querySelector('.tabrow').getBoundingClientRect().right <= ${outer.l} + 0.5`));
  assert.deepEqual(page.errors, []);
});

for (const agent of ['claude', 'codex', 'antigravity']) {
  test(`${agent}: no button with one prompt, a button at the end with two; it opens the rail and the thumb below it can be dragged in a longer chat; scrolling back two screens opens the rail`, { skip, timeout: 120000 }, async () => {
    const P = panel(agent);
    const L = `${P} .messages`;
    const words = 'Many words of a reply that takes some room. '.repeat(30);
    const page = await wb.open('one.md', { height: 760 });
    await page.click(`[data-activity=${agent}]`);
    await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`);
    const ask = async (n) => {
      if (agent === 'claude') wb.script({ blocks: [{ type: 'text', text: `Reply ${n}. ${n > 2 ? words : ''}` }] });
      if (agent === 'codex') fs.writeFileSync(path.join(wb.tmp, 'codex-script.json'), JSON.stringify([{ delay: 1, pause: 0, text: `Reply ${n}. ${n > 2 ? words : ''}` }]));
      await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
      await page.type(agent === 'antigravity' ? `say: Reply ${n}. ${n > 2 ? words : ''}` : `Question ${n}`);
      await page.click(`${P} [data-action=send]`);
      await page.waitFor(`[...document.querySelectorAll('${P} .msg.assistant')].some((m) => m.textContent.includes('Reply ${n}.'))`, 20000);
      await page.waitFor(`!document.querySelector('${P} .running-line')`, 20000);
    };
    await ask(1);
    assert.equal(await page.eval(`document.querySelectorAll('${CHAT}, ${P} .bar-col').length`), 0, 'one prompt');
    await ask(2);
    await page.waitFor(`document.querySelectorAll('${P} .bar-col ${CHAT}').length === 1`);
    await sleep(300);
    assert.equal(await placeOf(page, CHAT), 'bar');
    const b = await rect(page, CHAT);
    assert.equal(await page.eval(`(() => { const l = document.querySelector('${L}'); return l.offsetWidth - l.clientWidth; })()`), b.w, 'the column, though nothing scrolls yet');
    await page.click(CHAT);
    await page.waitFor(`document.querySelectorAll('[data-chat-rail] .nav-rail-mark').length === 2`);
    await page.click(CHAT);
    for (const n of [3, 4, 5]) await ask(n);
    await page.waitFor(`(() => { const l = document.querySelector('${L}'); return l.scrollHeight - l.scrollTop - l.clientHeight < 24 && l.scrollHeight > 3.2 * l.clientHeight; })()`);
    assert.equal(await railOpen(page, 'chat'), false);
    const c = await page.center(L);
    for (let i = 0; i < 60 && !(await railOpen(page, 'chat')); i += 1) {
      const before = await page.eval(`(() => { const l = document.querySelector('${L}'); return (l.scrollHeight - l.scrollTop - l.clientHeight) / l.clientHeight; })()`);
      assert.ok(before < 2, `closed only short of two screens: ${before}`);
      await page.wheel(c.x, c.y, 0, -90);
      await sleep(80);
    }
    assert.equal(await railOpen(page, 'chat'), true);
    await shot(page, `agent-${agent}`);
    await dragThumb(page, L, CHAT);
    assert.deepEqual(page.errors, []);
  });
}

/** Screens between the reader and the end. */
const screens = (page) => page.eval(`(() => { const l = document.querySelector('${LIST}'); return (l.scrollHeight - l.scrollTop - l.clientHeight) / l.clientHeight; })()`);
/** The wheel, by the reader's hand, until the chat stands so many screens from the end. */
async function wheelTo(page, to) {
  const c = await page.center(LIST);
  const h = await page.eval(`document.querySelector('${LIST}').clientHeight`);
  for (let i = 0; i < 80; i += 1) {
    const by = (await screens(page)) - to;
    if (Math.abs(by * h) < 1.5) return;
    await page.wheel(c.x, c.y, 0, Math.max(-150, Math.min(150, by * h)));
    await sleep(70);
  }
}
/** What stands at the top of the view: a message and how far it is scrolled past. */
const reading = (page) => page.eval(`(() => { const l = document.querySelector('${LIST}'); const t = l.getBoundingClientRect().top; const m = [...l.querySelectorAll('.msg[data-seq]')].find((x) => x.getBoundingClientRect().bottom > t + 1); return { seq: +m.dataset.seq, off: Math.round(m.getBoundingClientRect().top - t) }; })()`);

test('reading back opens the rail at two screens, not before; collapsed it stays so until the end was reached; also by the thumb; not in a conversation of eight messages', { skip, timeout: 120000 }, async () => {
  const page = await open('one.md');
  await conversation(page, 'long');
  const h = await page.eval(`document.querySelector('${LIST}').clientHeight`);
  await wheelTo(page, 2 - 8 / h);
  await sleep(300);
  assert.ok(await screens(page) < 2 && await screens(page) > 1.95, `${await screens(page)}`);
  assert.equal(await railOpen(page, 'chat'), false, 'just short of two screens');
  const c = await page.center(LIST);
  await page.wheel(c.x, c.y, 0, -12);
  await page.waitFor(`!!document.querySelector('[data-chat-rail] .nav-rail-mark')`, 2000);
  await shot(page, 'opened');
  // Collapsed: it stays so on the way back, and the button still opens it.
  await page.click(CHAT);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  await wheelTo(page, 3.5);
  await wheelTo(page, 2.5);
  await wheelTo(page, 4);
  assert.equal(await railOpen(page, 'chat'), false);
  await page.click(CHAT);
  assert.equal(await railOpen(page, 'chat'), true);
  await page.click(CHAT);
  await page.click(`${panel('claude')} [data-chat-arrow=down]`);
  await page.waitFor(END);
  await sleep(300);
  assert.equal(await railOpen(page, 'chat'), false);
  await wheelTo(page, 2.2);
  await page.waitFor(`!!document.querySelector('[data-chat-rail]')`, 2000);
  await page.eval(`document.querySelector('${LIST}').scrollTop = 1e9`);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  // The thumb, held longer than a turn of the wheel counts.
  const b = await rect(page, CHAT);
  const x = b.l + b.w / 2;
  const thumb = await page.eval(`(() => { const t = document.querySelector('.messages-wrap .bar-track').getBoundingClientRect(); return t.bottom - 40; })()`);
  await page.mouseDown(x, thumb);
  await page.mouseMove(x, thumb - 5);
  await sleep(1700);
  for (let y = thumb - 20; y > thumb - 420 && !(await railOpen(page, 'chat')); y -= 20) { await page.mouseMove(x, y); await sleep(60); }
  assert.ok(await screens(page) >= 2);
  assert.equal(await railOpen(page, 'chat'), true, 'by the thumb');
  await page.mouseUp(x, thumb - 420);
  // The list's own bar (sidebar on the right) too.
  await page.eval(`document.querySelector('${LIST}').scrollTop = 1e9`);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  await swap(page, true);
  const l = await rect(page, LIST);
  await page.mouseDown(l.r - 7, l.b - 40);
  await page.mouseMove(l.r - 7, l.b - 45);
  await sleep(1700);
  for (let y = l.b - 60; y > l.b - 500 && !(await railOpen(page, 'chat')); y -= 20) { await page.mouseMove(l.r - 7, y); await sleep(60); }
  assert.equal(await railOpen(page, 'chat'), true, 'by its own thumb');
  await page.mouseUp(l.r - 7, l.b - 300);
  await swap(page, false);
  await conversation(page, 'eight');
  await wheelTo(page, 3);
  assert.ok(await screens(page) > 2.5);
  assert.equal(await railOpen(page, 'chat'), false, 'eight messages in all');
  await conversation(page, 'five');
  await wheelTo(page, 2.3);
  assert.equal(await railOpen(page, 'chat'), true, 'ten');
  assert.deepEqual(page.errors, []);
});

test('a message sent closes it for another time; what loads above and a reply that arrives open nothing and leave the place being read', { skip, timeout: 120000 }, async () => {
  const page = await open('one.md');
  await conversation(page, 'long');
  await wheelTo(page, 2.4);
  await page.waitFor(`!!document.querySelector('[data-chat-rail]')`);
  await page.click(CHAT); // (collapsed by hand: sent, that is over)
  wb.script({ blocks: [{ type: 'text', text: 'Done.' }] });
  await wb.ask(page, 'One more');
  await wb.idle(page);
  assert.equal(await railOpen(page, 'chat'), false);
  await wheelTo(page, (await screens(page)) + 0.2); // (sending leaves the reader's place)
  assert.equal(await railOpen(page, 'chat'), true, 'again after a message sent');
  wb.script({ blocks: [{ type: 'text', text: 'Done.' }] });
  await wb.ask(page, 'And one more');
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  await wb.idle(page);
  await page.click(`${panel('claude')} [data-chat-arrow=down]`);
  await page.waitFor(END);
  // A long reply while the reader stands a screen up: the end moves far away, the reader and the rail don't.
  const go = path.join(wb.tmp, 'go');
  fs.rmSync(go, { force: true });
  wb.script({ waitFile: go, blocks: [{ type: 'text', text: `A long reply. ${'Words that take room. '.repeat(900)}` }] });
  await wb.ask(page, 'A long one');
  await page.waitFor(`!!document.querySelector('.agent-panel .running-line')`);
  await page.waitFor(END);
  await sleep(300);
  await wheelTo(page, 1.2);
  const at = await reading(page);
  fs.writeFileSync(go, '');
  await page.waitFor(`(${`(() => { const l = document.querySelector('${LIST}'); return (l.scrollHeight - l.scrollTop - l.clientHeight) / l.clientHeight; })()`}) > 2.5`, 20000);
  await wb.idle(page);
  await sleep(400);
  assert.deepEqual([await railOpen(page, 'chat'), await reading(page)], [false, at]);
  assert.deepEqual(page.errors, []);
});

test('older messages load above within two screens of the end: no rail, the place stays; further up it opens', { skip, timeout: 60000 }, async () => {
  const page = await open('one.md', { height: 2300 });
  await conversation(page, 'short');
  const [first, all] = [`+document.querySelector('${LIST} .msg[data-seq]').dataset.seq`, `document.querySelectorAll('${LIST} .msg[data-seq]').length`];
  const was = await page.eval(`[${first}, ${all}]`);
  const top = await page.eval(`(() => { const l = document.querySelector('${LIST}'); return (l.scrollHeight - l.clientHeight) / l.clientHeight; })()`);
  assert.ok(top < 1.9 && was[0] > 0, `the batch ends within two screens: ${top}`);
  const c = await page.center(LIST);
  for (let i = 0; i < 40 && (await page.eval(first)) === was[0]; i += 1) { await page.wheel(c.x, c.y, 0, -120); await sleep(60); }
  await page.waitFor(`${all} > ${was[1]}`);
  const at = await reading(page);
  await sleep(700);
  assert.deepEqual([await railOpen(page, 'chat'), await reading(page)], [false, at]);
  assert.ok(at.seq >= was[0] - 1 && (await screens(page)) < 2);
  await wheelTo(page, 2.2);
  assert.equal(await railOpen(page, 'chat'), true);
  assert.deepEqual(page.errors, []);
});

test('Find in the document and in the chat: each opens its own rail before anything is typed and puts it back; collapsing it there is kept for each on its own; reading back changes nothing of that; Find, button and rail stand clear of each other', { skip, timeout: 120000 }, async () => {
  const page = await open();
  await conversation(page, 'long');
  const FIELD = { chat: '.chat-find input', doc: '.findbar input' };
  const at = { chat: await page.center(LIST), doc: await page.center('.pdf-scroll') };
  const find = async (which) => { await page.clickAt(at[which].x, at[which].y); await page.key('f', 'KeyF', 70, mod); await page.waitFor(`!!document.activeElement && document.activeElement === document.querySelector('${FIELD[which]}')`); await sleep(300); };
  const close = async (which) => { await page.eval(`document.querySelector('${FIELD[which]}').focus()`); await page.key('Escape', 'Escape', 27); await page.waitFor(`!document.querySelector('${FIELD[which]}')`); await sleep(300); };
  const both = async () => [await railOpen(page, 'doc'), await railOpen(page, 'chat')];
  const clear = async (sel, others) => { for (const o of others) { const [a, b] = [await rect(page, sel), await rect(page, o)]; assert.ok(a && b && (a.r <= b.l + 0.5 || b.r <= a.l + 0.5 || a.b <= b.t + 0.5 || b.b <= a.t + 0.5), `${sel} × ${o} ${JSON.stringify([a, b])}`); } };
  await find('doc');
  assert.deepEqual(await both(), [true, false]);
  assert.equal(await placeOf(page, DOC), 'bar');
  await clear('.findbar', [DOC, '[data-doc-rail] .nav-rail']);
  await find('chat');
  assert.deepEqual(await both(), [true, true]);
  await clear('.chat-find', [CHAT, '[data-chat-rail] .nav-rail']);
  await shot(page, 'find-both');
  // The rail's own tooltip covers none of it.
  const b = await rect(page, CHAT);
  await page.mouseTo(b.l + 7, b.t + 12);
  await page.waitFor(`!!document.querySelector('.app-tooltip:not([hidden])')`);
  await clear('.app-tooltip', ['.chat-find', LIST, CHAT]);
  const d = await rect(page, DOC);
  await page.mouseTo(d.l + 7, d.t + 12);
  await page.waitFor(`(() => { const e = document.querySelector('.app-tooltip'); return !!e && e.getBoundingClientRect().left > 600; })()`);
  await clear('.app-tooltip', ['.findbar', '.pdf-scroll', DOC]);
  await page.mouseTo(700, 600);
  await close('doc');
  assert.deepEqual(await both(), [false, true]);
  // Collapsed in the chat's Find: kept for the chat, not for the document.
  await page.click(CHAT);
  await sleep(200);
  await wheelTo(page, 3);
  assert.deepEqual(await both(), [false, false], 'its setting goes before reading back');
  await close('chat');
  await page.click(`${panel('claude')} [data-chat-arrow=down]`);
  await page.waitFor(END);
  await sleep(300);
  await wheelTo(page, 2.4);
  assert.equal(await railOpen(page, 'chat'), true, 'outside Find it opens as always');
  await page.click(`${panel('claude')} [data-chat-arrow=down]`);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  await find('chat');
  assert.deepEqual(await both(), [false, false], 'still collapsed in Find');
  await close('chat');
  await find('doc');
  assert.deepEqual(await both(), [true, false], 'the document has its own');
  await page.click(DOC);
  await close('doc');
  await find('chat');
  await page.click(CHAT);
  await close('chat');
  assert.deepEqual(await both(), [false, false]);
  await find('chat');
  assert.deepEqual(await both(), [false, true], 'expanded there: again from now on');
  // A match far above, Find closed: the rail is as it was, the reader stays at the match.
  await page.type('Question 3');
  await page.waitFor(`/^1 \\/ /.test(document.querySelector('[data-find-count]').textContent)`);
  await sleep(700);
  const was = await reading(page);
  await close('chat');
  assert.deepEqual([await railOpen(page, 'chat'), await reading(page)], [false, was]);
  await find('doc');
  assert.deepEqual(await both(), [false, false]);
  await page.click(DOC);
  await close('doc');
  // The document hidden: rail and Find both inside the chat.
  await page.click('[data-action=hide-doc]');
  await page.waitFor(`!!document.querySelector('.workbench.doc-hidden')`);
  await sleep(300);
  at.chat = { x: 700, y: 400 };
  await find('chat');
  await page.waitFor(`!!document.querySelector('[data-chat-rail] .nav-rail-mark')`);
  await clear('.chat-find', [CHAT, '[data-chat-rail] .nav-rail']);
  await shot(page, 'find-doc-hidden');
  assert.deepEqual(page.errors, []);
});
