// Phone mode (update38 §10): by the screen, one document, a one-row header,
// the chat over the document and Back from it, rotations, the Note's Send.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q, ROOT } from './fixtures/workbench.mjs';
import { pinchAt, pinchDirection } from '../web/pdf/pinch.js';
import { phoneMode, smallScreen } from '../web/mobile/mode.js';

const LONG = 'a-paper-with-a-really-long-file-name-for-a-phone.pdf';
let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'notes.md': `# Notes\n\n${Array.from({ length: 120 }, (_, i) => `Paragraph ${i}: ${'some words of a passage to read on a phone '.repeat(6)}`).join('\n\n')}\n`, 'page.html': `<h1>Page</h1>${Array.from({ length: 120 }, (_, i) => `<p>Item ${i}: ${'some words of a passage to read on a phone '.repeat(6)}</p>`).join('')}` } });
  for (const f of ['book.pdf', LONG]) fs.copyFileSync(path.join(ROOT, 'test/fixtures/trim/book.pdf'), path.join(wb.repo, f));
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const phone = async (file, opts = {}) => {
  const page = await wb.open(file, { phone: true, ...opts });
  if (/pdf$/.test(file || '')) await page.waitFor(`document.querySelectorAll('.pdf-page').length > 2 && !!document.querySelector('.pdf-page canvas')`);
  // (Its trimmed layout comes a moment after its pages: the places compared are those after it.)
  if (/pdf$/.test(file || '')) for (let same = 0, was = 0; same < 8;) { const h = await page.eval(`document.querySelector('.pdf-pages').scrollHeight`); same = h === was ? same + 1 : 0; was = h; await sleep(100); }
  return page;
};
const turned = async (page, w, h) => { await page.screen(w, h); await page.waitFor(`innerWidth === ${w} && innerHeight === ${h}`); await sleep(700); };
const LAND = [844, 390]; const PORT = [390, 844];
/** The point of the PDF in the middle of the view: page and how far down it. */
const middle = (page) => page.eval(`(() => { const s = document.querySelector('.pdf-scroll').getBoundingClientRect(); const y = s.top + s.height / 2; for (const p of document.querySelectorAll('.pdf-page')) { const r = p.getBoundingClientRect(); if (r.bottom + 12 >= y) return Number(p.dataset.page) + Math.min(1, Math.max(0, (y - r.top) / r.height)); } return null; })()`);
/** The paragraph in the middle of a preview. */
const passage = (page, html = false) => page.eval(`(() => { const s = document.querySelector('.md-scroll').getBoundingClientRect(); const y = s.top + s.height / 2; const f = ${html} ? document.querySelector('.html-scroll iframe') : null; const d = f ? f.contentDocument : document.querySelector('.md-scroll'); const o = f ? f.getBoundingClientRect().top : 0; for (const p of d.querySelectorAll('p')) if (p.getBoundingClientRect().bottom + o >= y) return Number(/\\d+/.exec(p.textContent)[0]); return null; })()`);
/** The place read() gives is `b` once the new layout is there (on a busy machine a moment after the turn). */
const near = async (read, b, d, what) => {
  let a = await read();
  for (let i = 0; i < 30 && !(Math.abs(a - b) <= d); i += 1) { await sleep(100); a = await read(); }
  assert.ok(Math.abs(a - b) <= d, `${what}: ${a} and ${b}`);
};

test('a phone by the shorter side of its screen, up to 500 px, unless this browser has its own choice', () => {
  for (const [w, h, want] of [[390, 844, true], [844, 390, true], [500, 900, true], [501, 900, false], [744, 1133, false], [1400, 900, false]]) {
    assert.equal(smallScreen({ width: w, height: h }), want, `${w} × ${h}`);
    assert.equal(phoneMode('auto', { width: w, height: h }), want);
    assert.equal(phoneMode('phone', { width: w, height: h }), true);
    assert.equal(phoneMode('desktop', { width: w, height: h }), false);
  }
});

test('an inward pinch stops where the page is whole; the next one there is not the PDF\'s', () => {
  const s = [{ x: 100, y: 100 }, { x: 300, y: 100 }];
  assert.equal(pinchAt(s, [{ x: 190, y: 100 }, { x: 210, y: 100 }], 1.2, 0.7).next, 0.7);
  assert.equal(pinchAt(s, [{ x: 0, y: 100 }, { x: 400, y: 100 }], 0.7, 0.7).next, 1.4);
  assert.equal(pinchDirection(s, [{ x: 110, y: 100 }, { x: 290, y: 100 }]), 'in');
  assert.equal(pinchDirection(s, [{ x: 90, y: 100 }, { x: 310, y: 100 }]), 'out');
  assert.equal(pinchDirection(s, [{ x: 120, y: 100 }, { x: 320, y: 100 }]), null);
});

test('landscape and portrait: the same phone layout, one header row that fits, no tabs; a narrow desktop window stays a desktop; Settings switches at once, for this browser', { skip }, async () => {
  const page = await phone(LONG);
  for (const [w, h] of [PORT, LAND, [360, 640], [640, 360]]) {
    await turned(page, w, h);
    const r = await page.eval(`(() => {
      const box = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); };
      const bar = document.querySelector('.m-topbar');
      const parts = [...bar.querySelectorAll('button, input, .m-title')].filter((e) => e.getClientRects().length && !e.closest('.menu')).map((e) => [e.getAttribute('aria-label') || e.className, ...box(e)]).sort((a, b) => a[1] - b[1]);
      return { bar: box(bar), parts, doc: box(document.querySelector('.m-doc')), pdf: box(document.querySelector('.pdf-scroll')), tabs: document.querySelectorAll('.doc-tabs, [role=tab][data-tab-id], .workbench').length, clip: document.querySelector('.m-title').scrollWidth > document.querySelector('.m-title').clientWidth };
    })()`);
    assert.equal(r.tabs, 0);
    assert.ok(r.bar[3] - r.bar[1] <= 50 && r.bar[2] <= w, `${w}: ${q(r.bar)}`);
    assert.ok(r.pdf[1] - r.bar[3] <= 2, 'the document starts right under the one row');
    for (const [i, p] of r.parts.entries()) {
      assert.ok(p[1] >= 0 && p[3] <= w && p[2] >= r.bar[1] && p[4] <= r.bar[3], `${w}: ${q(p)}`);
      if (i) assert.ok(p[1] >= r.parts[i - 1][3] - 1, `${w}: ${q(r.parts[i - 1])} ${q(p)}`);
      if (/^(Rectangle Note|More options|Open Claude|Files, chat)/.test(p[0])) assert.ok(p[3] - p[1] >= 38 && p[4] - p[2] >= 38, q(p));
    }
    assert.equal(await page.eval(`document.querySelectorAll('.m-tools [data-tool]').length`), 1, 'only the Rectangle Note');
    if (w < 600) assert.ok(r.clip, 'a long title ends in an ellipsis');
  }
  assert.deepEqual(page.errors, []);
  const desk = await wb.open('notes.md', { width: 640 });
  assert.ok(await desk.eval(`!!document.querySelector('.workbench') && !document.querySelector('.mobile-app')`));
  await desk.waitFor(`!!document.querySelector('.sidebar') && !!document.querySelector('.md-scroll, .cm-editor')`);
  const doc = await desk.eval(`(() => { const a = document.querySelector('.sidebar').getBoundingClientRect(); const b = document.querySelector('.md-scroll, .cm-editor').getBoundingClientRect(); return b.left >= a.right - 2 && b.width > 150; })()`);
  assert.ok(doc, 'beside the sidebar');
  await desk.click('[data-activity="settings"], [aria-label="Settings"]');
  await desk.click('.settings-cat[data-page=ui]');
  const choose = (p, v) => p.eval(`(() => { const s = document.querySelector('[data-setting=deviceMode]'); s.value = '${v}'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await desk.waitFor(`!!document.querySelector('[data-setting=deviceMode]')`);
  await choose(desk, 'phone');
  await desk.waitFor(`!!document.querySelector('.mobile-app') && !document.querySelector('.workbench')`);
  assert.equal((await (await fetch(`${wb.base}/api/settings`)).json()).deviceMode, undefined, 'not on the server');
  const other = await phone('notes.md');
  assert.equal(await other.eval(`localStorage.getItem('webaitex.deviceMode')`), 'phone', 'the same browser');
  await desk.eval(`localStorage.removeItem('webaitex.deviceMode')`);
  assert.deepEqual(desk.errors, []);
});

test('one document: another one takes its place, also from the chat; a computer\'s tabs stay as they are', { skip }, async () => {
  const desk = await wb.open('notes.md');
  await wb.file(desk, 'page.html');
  await sleep(900);
  // A phone that has not been here yet.
  const page = await phone(null, { init: `if (!sessionStorage.__new) { sessionStorage.__new = 1; localStorage.clear(); }` });
  await page.waitFor(`document.querySelector('.m-title').textContent === 'page.html'`);
  for (const f of ['book.pdf', LONG, 'notes.md']) {
    await page.click('[data-action=open-drawer]');
    await page.waitFor(`!!document.querySelector('.m-row[data-rel=${q(f)}]')`);
    assert.equal(await page.eval(`document.querySelectorAll('.m-open-docs .m-row').length`), 1);
    await page.click(`.m-row[data-rel=${q(f)}] .m-main`);
    await page.waitFor(`document.querySelector('.m-title').textContent === ${q(f)} && !document.querySelector('.m-drawer')`);
  }
  await sleep(900);
  await page.goto(wb.url());
  await page.waitFor(`document.querySelector('.m-title')?.textContent === 'notes.md'`);
  const ws = await wb.post('/api/repo/open', { repo: wb.repo });
  assert.deepEqual(ws.workspace.tabs.map((x) => x.path), ['notes.md', 'page.html'], 'the computer\'s tabs');
  assert.deepEqual([page.errors, desk.errors], [[], []]);
});

test('the chat or the document, never both, before and after a turn; Back returns to the same place, and goes on as usual from there', { skip }, async () => {
  const page = await phone('book.pdf');
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 1700`);
  await sleep(400);
  const at = await middle(page);
  const len = await page.eval('history.length');
  const over = `(() => { const d = document.querySelector('.m-drawer'); if (!d) return null; const r = d.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right - innerWidth)]; })()`;
  await page.click('[data-action=open-agent]');
  await page.waitFor(`!!document.querySelector('.m-drawer .agent-panel')`);
  await sleep(250);
  assert.deepEqual(await page.eval(over), [0, 0], 'the chat fills the screen');
  for (const s of [LAND, PORT, LAND]) { await turned(page, ...s); assert.deepEqual(await page.eval(over), [0, 0]); }
  await page.eval('history.back()');
  await page.waitFor(`!document.querySelector('.m-drawer')`);
  await near(() => middle(page), at, 0.03, 'the place in landscape');
  await turned(page, ...PORT);
  assert.equal(await page.eval(over), null, 'the document stays');
  await near(() => middle(page), at, 0.03, 'the place');
  // Closed with its button: no entry left behind; opened again and again, one at a time.
  for (let i = 0; i < 3; i += 1) {
    await page.click('[data-action=open-agent]'); await page.waitFor(`!!document.querySelector('.m-drawer')`);
    await page.click('[data-action=close-drawer]'); await page.waitFor(`!document.querySelector('.m-drawer') && history.state.webaitex.over === 0`);
  }
  assert.ok(await page.eval('history.length') <= len + 1);
  // Settings over the chat: Back closes one after the other.
  await page.click('[data-action=open-agent]'); await page.waitFor(`!!document.querySelector('.m-drawer')`);
  await page.click('.m-drawer-foot [aria-label=Settings]'); await page.waitFor(`!!document.querySelector('.m-sheet')`);
  await page.eval('history.back()'); await page.waitFor(`!document.querySelector('.m-sheet') && !!document.querySelector('.m-drawer')`);
  await page.eval('history.back()'); await page.waitFor(`!document.querySelector('.m-drawer')`);
  assert.equal(await page.eval('location.hash'), '#/project//book.pdf');
  assert.deepEqual(page.errors, []);
});

test('turning the phone keeps the middle of the document: a PDF page, a passage of Markdown and HTML, several times and with the keyboard in between', { skip }, async () => {
  let page = await phone('book.pdf');
  for (const top of [900, 2600]) {
    await page.eval(`document.querySelector('.pdf-scroll').scrollTop = ${top}`);
    await sleep(400);
    const at = await middle(page);
    for (const s of [LAND, PORT, LAND, PORT]) { await turned(page, ...s); await near(() => middle(page), at, 0.02, `${top}, ${s}`); }
  }
  assert.deepEqual(page.errors, []);
  for (const [f, html] of [['notes.md', false], ['page.html', true]]) {
    page = await phone(f);
    await page.waitFor(`!!document.querySelector('.md-scroll')`);
    if (html) await page.waitFor(`document.querySelector('.html-scroll iframe')?.contentDocument?.querySelectorAll('p').length === 120`);
    await sleep(500);
    await page.eval(`document.querySelector('.md-scroll').scrollTop = 6000`);
    await sleep(400);
    const at = await passage(page, html);
    assert.ok(at > 5, `${f}: ${at}`);
    for (const s of [LAND, PORT, LAND, PORT]) { await turned(page, ...s); await near(() => passage(page, html), at, 1, `${f}, ${s}`); }
    assert.deepEqual(page.errors, []);
  }
});

/** A press where the button is (page.click scrolls it to the middle first). */
const press = async (page, sel) => { const p = await page.eval(`(() => { const r = document.querySelector(${q(sel)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`); await page.clickAt(...p); };
const draw = async (page) => {
  if (!(await page.eval(`document.querySelector('.m-rect').classList.contains('active')`))) await page.click('.m-rect');
  await page.waitFor(`document.querySelector('.m-rect').classList.contains('active')`);
  const b = await page.eval(`(({ left, top }) => ({ left, top }))(document.querySelector('.pdf-scroll').getBoundingClientRect())`);
  await page.touchDrag(b.left + 80, b.top + 60, b.left + 260, b.top + 130);
  await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
};

test('a rectangle Note in both orientations: a large Send; once sent its conversation opens with the message; not sent, it stays with its text and can be sent again', { skip }, async () => {
  const page = await phone('book.pdf');
  wb.script({ blocks: [{ type: 'text', text: 'one' }] }, { blocks: [{ type: 'text', text: 'two' }] });
  for (const [n, size] of [[1, PORT], [2, LAND]]) {
    await turned(page, ...size);
    await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 1500`);
    await sleep(500);
    await draw(page);
    await page.eval(`document.querySelector('.note-popup textarea').focus()`);
    await page.type(`question ${n}`);
    await sleep(300);
    let at = await middle(page);
    const send = await page.eval(`(() => { const a = document.querySelector('.note-popup .note-send').getBoundingClientRect(); const b = document.querySelector('.note-popup .note-image').getBoundingClientRect(); return [a.width, a.height, a.left - b.right, a.bottom <= innerHeight, a.top >= 0]; })()`);
    assert.ok(send[0] >= 44 && send[1] >= 44 && send[2] >= 8 && send[3] && send[4], q(send));
    if (n === 1) {
      // The server cannot be reached.
      await page.eval(`(() => { const f = window.fetch; window.__f = f; window.fetch = (u, o) => (/\\/api\\/agents\\/(send|queue)/.test(String(u)) ? new Promise((_, no) => setTimeout(() => no(new TypeError('Failed to fetch')), 300)) : f(u, o)); })()`);
      await press(page, '.note-popup .note-send');
      await page.waitFor(`!!document.querySelector('.m-sending')`);
      await page.waitFor(`!!document.querySelector('.note-popup [data-action=send-again]')`, 20000);
      assert.equal(await page.eval(`document.querySelector('.note-popup textarea').value`), 'question 1');
      assert.equal(await page.eval(`!!document.querySelector('.m-drawer')`), false, 'the document stays');
      assert.ok(await page.eval(`document.querySelectorAll('.pdf-note-anchor').length >= 1`), 'the rectangle too');
      await page.eval('window.fetch = window.__f');
      await sleep(300);
      at = await middle(page); // (the open Note made room for its message)
      await press(page, '.note-popup [data-action=send-again]');
    } else { await press(page, '.note-popup .note-send'); }
    await page.waitFor(`!!document.querySelector('.m-drawer .agent-panel') && [...document.querySelectorAll('.msg.user')].some((m) => m.textContent.includes('question ${n}'))`, 20000);
    await sleep(500);
    assert.ok(await page.eval(`(() => { const m = [...document.querySelectorAll('.msg.user')].filter((x) => x.textContent.includes('question ${n}')); const r = m[m.length - 1].getBoundingClientRect(); const b = document.querySelector('.agent-panel .messages').getBoundingClientRect(); return m.length === 1 && r.bottom > b.top && r.top < b.bottom; })()`), 'its message in view, once');
    await wb.idle(page);
    await page.eval('history.back()');
    await page.waitFor(`!document.querySelector('.m-drawer')`);
    await near(() => middle(page), at, 0.03, 'the place');
  }
  assert.deepEqual(page.errors, []);
});

test('two fingers: the PDF shrinks until its page is whole and no further, spreading enlarges it; the page itself never zooms', { skip }, async () => {
  const page = await phone('book.pdf');
  const whole = () => page.eval(`(() => { const s = document.querySelector('.pdf-scroll'); const c = [...document.querySelectorAll('.pdf-page')].map((p) => p.getBoundingClientRect()); return { h: c[0].height, w: c[0].width, H: s.clientHeight, W: s.clientWidth }; })()`);
  await turned(page, ...LAND);
  const was = await whole();
  assert.ok(was.h > was.H, 'only the width fits');
  for (let i = 0; i < 2; i += 1) { await page.pinch([200, 200, 640, 200], [400, 200, 440, 200]); await sleep(500); }
  const now = await whole();
  assert.ok(now.h <= now.H && now.h > now.H * 0.8, q(now));
  await page.pinch([400, 200, 440, 200], [300, 200, 540, 200]);
  await sleep(500);
  assert.ok((await whole()).h > now.h * 1.5);
  assert.equal(await page.eval('visualViewport.scale'), 1);
  assert.deepEqual(page.errors, []);
});
