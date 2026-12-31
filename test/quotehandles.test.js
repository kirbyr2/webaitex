// A Note's quotation handles stop at any character, in TeX and Markdown; the
// preview and what is sent are exactly what is between them (update38 §12).
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, skip, paperSkip, sleep, q } from './fixtures/workbench.mjs';

const F = '\\frac{a+b}{c+d}';
const FORMULAS = { '\\[…\\]': `\\[x=${F}\\]`, '$$…$$': `$$x=${F}$$`, '$…$': `Inline $x=${F}$ here.`, equation: `\\begin{equation}\n  x=${F}\n\\end{equation}` };
const PAPER = `\\documentclass{article}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0pt}\n\\begin{document}\n${Object.values(FORMULAS).map((f, i) => `Marker${'ABCD'[i]} begins\n\n${f}\n\n`).join('')}MarkerE begins\n\\end{document}\n`;
const MD = 'First **abcdef** word.\n\nSee [Example](https://example.org) now.\n\nCode:\n\n```js\nlet value = 12;\n```\n\nMath $u+v$ and `inline code` end.\n';

let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'p/paper.tex': PAPER, 'notes.md': MD } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const POP = '.note-popup';
/** Runs in the page: the client point of the boundary before source offset `off`, or after the character before it. */
const HELP = `window.__q = {
  parts: () => [...document.querySelectorAll('${POP} .source-quote .quote-part')].map((e) => ({ e, at: Number(e.dataset.src), text: e.textContent })),
  src() { let s = ''; for (const p of this.parts()) { while (s.length < p.at) s += s.length ? '\\n' : '\\u0000'; s = s.slice(0, p.at) + p.text; } return s; },
  point(off, side) { // side 'l': left edge of the character at off; 'r': right edge of the one before off
    const want = side === 'l' ? off : off - 1;
    for (const p of this.parts()) if (want >= p.at && want < p.at + p.text.length) {
      const w = document.createTreeWalker(p.e, NodeFilter.SHOW_TEXT); let t = p.at;
      for (let n = w.nextNode(); n; n = w.nextNode()) { if (want < t + n.length) { const r = document.createRange(); r.setStart(n, want - t); r.setEnd(n, want - t + 1); const b = r.getClientRects()[0]; return { x: side === 'l' ? b.left : b.right, y: b.top + b.height / 2 }; } t += n.length; }
    }
    return null;
  },
};`;
const sent = (page) => page.eval(`[...document.querySelectorAll('${POP} .source-quote .quote-part.sent')].map((e) => e.textContent).join('')`);
const bar = (page, which) => page.eval(`(() => { const r = document.querySelector('${POP} .quote-handle.${which} .bar').getBoundingClientRect(); return { x: r.left + 1, y: r.top + r.height / 2 }; })()`);
/** Drag a handle to where `sub` starts (start) or ends (end), found in the shown source from `from` on; it stays there after the release. */
async function drag(page, which, sub, { grab = [0, 0] } = {}) {
  const h = await bar(page, which);
  await page.mouseDown(h.x + grab[0], h.y + grab[1]);
  await page.waitFor(`!!document.querySelector('${POP} .source-quote.pressed')`);
  await sleep(60);
  const to = await page.eval(`(() => { const s = __q.src(); const i = s.indexOf(${q(sub)}); return i < 0 ? null : __q.point(${which === 'start' ? 'i' : `i + ${sub.length}`}, ${which === 'start' ? `'l'` : `'r'`}); })()`);
  assert.ok(to, `${sub} is shown`);
  await page.mouseMove((h.x + to.x) / 2 + grab[0], (h.y + to.y) / 2 + grab[1]);
  await page.mouseMove(to.x + grab[0], to.y + grab[1]);
  await sleep(60);
  const before = await sent(page);
  await page.mouseUp(to.x + grab[0], to.y + grab[1]);
  await page.waitFor(`!document.querySelector('${POP} .source-quote.pressed')`);
  await sleep(120);
  assert.equal(await sent(page), before, 'stays put on release');
  return before;
}
const message = async (ok) => wb.until(async () => {
  const ws = (await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace;
  const id = ws.draftStore && ws.draftStore.active;
  const m = id ? await wb.get('/api/drafts/message', { repo: wb.repo, draftId: id }).catch(() => null) : null;
  return m && ok(JSON.stringify(m)) ? m : null;
}, 10000, 'the message');
/** The quotation in what is sent and in the sidebar card's preview. */
async function shownAndSent(page, want) {
  const quoted = want.split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');
  // (The newest Note is the last one. What an earlier drag had saved may still be there for a moment.)
  let last = null;
  await message((x) => {
    const m = JSON.parse(x);
    const text = m.text || (m.message && m.message.text) || x;
    const blocks = [];
    text.split('\n').forEach((l, i, all) => { if (!l.startsWith('>')) return; if (i && all[i - 1].startsWith('>')) blocks[blocks.length - 1] += `\n${l}`; else blocks.push(l); });
    last = blocks[blocks.length - 1];
    return last === quoted;
  }).catch(() => {});
  assert.equal(last, quoted, 'sent: only that');
  await page.waitFor(`[...document.querySelectorAll('.agent-panel .note-card')].pop()?.querySelector('.note-preview-text')?.textContent.trim() === ${q(want.trim())}`, 5000);
}
async function reset(page, want) {
  await page.click(`${POP} .reset-range`);
  await page.waitFor(`!document.querySelector('${POP} .reset-range')`);
  assert.equal(await sent(page), want, 'Reset');
}
async function closeNote(page) { await page.key('Escape', 'Escape', 27); await page.waitFor(`!document.querySelector('${POP}')`); }

test('TeX: the whole formula first, then \\frac{a+b}{c+d}, then a+b; one side of a pair; Reset; the file is untouched', { skip: paperSkip }, async () => {
  const mid = await wb.build('p/paper.tex');
  assert.notEqual(mid, null);
  const file = path.join(wb.repo, 'p/paper.tex');
  for (const [i, [kind, source]] of Object.entries(FORMULAS).entries()) {
    const page = await wb.open('p/paper.tex', { init: null });
    await wb.claude(page);
    const spans = `[...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')]`;
    await page.waitFor(`${spans}.some((s) => s.textContent.includes('MarkerE'))`, 20000);
    await page.eval(HELP);
    if (!(await page.eval(`!!document.querySelector('[data-pdf-toolbar] [data-tool=rect]')`))) await page.eval(`document.querySelector('.pdf-scroll').dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))`);
    await page.waitFor(`!!document.querySelector('[data-tool=rect]')`);
    await page.click('[data-tool=rect]');
    const box = await page.eval(`(() => { const at = (w) => ${spans}.find((s) => s.textContent.includes(w)).getBoundingClientRect(); const a = at('Marker${'ABCD'[i]}'); const b = at('Marker${'BCDE'[i]}'); const p = document.querySelector('.pdf-page[data-page="1"]').getBoundingClientRect(); return { l: a.left - 4, t: a.bottom + 2, r: ${kind === 'equation'} ? p.right - p.width * 0.15 : p.right - p.width * 0.3, b: b.top - 2 }; })()`);
    await page.drag(box.l, box.t, box.r, box.b, 10);
    await page.waitFor(`!!document.querySelector('${POP} .source-quote')`, 15000);
    await sleep(400);
    const whole = await sent(page);
    assert.ok(whole.includes(source.replace(/^Inline | here\.$/g, '')), `${kind}: ${whole}`);
    await drag(page, 'start', F);
    assert.equal(await drag(page, 'end', F), F, kind);
    await shownAndSent(page, F);
    await drag(page, 'end', 'a+b', { grab: [4, 3] }); // (held beside the bar)
    assert.equal(await drag(page, 'start', 'a+b', { grab: [-4, -5] }), 'a+b', kind);
    await shownAndSent(page, 'a+b');
    await drag(page, 'end', 'a');
    assert.equal(await sent(page), 'a', 'one character');
    await drag(page, 'end', 'a+b}');
    await shownAndSent(page, 'a+b}');
    await drag(page, 'start', F);
    assert.equal(await sent(page), '\\frac{a+b}');
    await reset(page, whole);
    // Arrows: one character.
    await page.eval(`document.querySelector('${POP} .quote-handle.end').focus()`);
    await page.key('ArrowLeft', 'ArrowLeft', 37);
    assert.equal(await sent(page), whole.slice(0, -1));
    await page.eval('document.activeElement.blur()');
    assert.equal(fs.readFileSync(file, 'utf8'), PAPER);
    await closeNote(page);
    assert.deepEqual(page.errors, []);
    await page.close();
  }
});

test('Markdown: bcd in **abcdef**, example in a link, inside code, a formula and one marker of a pair', { skip }, async () => {
  const page = await wb.open('notes.md');
  await wb.claude(page);
  if (await page.eval(`!!document.querySelector('[data-view=preview]')`)) await page.click('[data-view=preview]');
  await page.waitFor(`!!document.querySelector('.md-doc strong')`);
  await page.eval(HELP);
  const box = async (sel) => {
    if (!(await page.eval(`!!document.querySelector('[data-md-toolbar] [data-tool=rect]')`))) await page.waitFor(`!!document.querySelector('[data-tool=rect]')`);
    if (await page.eval(`!document.querySelector('[data-tool=rect]').classList.contains('on')`)) await page.click('[data-tool=rect]');
    const r = await page.eval(`(() => { const e = ${sel}; e.scrollIntoView({ block: 'center' }); const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; })()`);
    await page.drag(r.l - 6, r.t - 4, r.r + 6, r.b + 4, 10);
    await page.waitFor(`!!document.querySelector('${POP} .source-quote, ${POP} [data-quote-as=code]')`, 10000);
    if (!(await page.eval(`!!document.querySelector('${POP} .source-quote')`))) await page.click(`${POP} [data-quote-as=code]`);
    await page.waitFor(`!!document.querySelector('${POP} .source-quote')`);
    await sleep(300);
    return sent(page);
  };
  const cut = async (sub) => { await drag(page, 'start', sub); assert.equal(await drag(page, 'end', sub), sub); await shownAndSent(page, sub); };
  const p = (text) => `[...document.querySelectorAll('.md-doc p')].find((x) => x.textContent.includes(${q(text)}))`;
  let whole = await box(p('First'));
  assert.match(whole, /\*\*abcdef\*\*/);
  await cut('bcd');
  await drag(page, 'start', '*abcdef'); await drag(page, 'end', 'def*');
  await shownAndSent(page, '*abcdef*');
  await reset(page, whole);
  await closeNote(page);
  whole = await box(p('See'));
  await cut('example');
  await reset(page, whole);
  await closeNote(page);
  await box(p('Math'));
  await cut('+v$ and `inl');
  await closeNote(page);
  await box(`document.querySelector('.md-doc pre')`);
  await drag(page, 'end', '12'); await drag(page, 'start', 'alue');
  assert.equal(await sent(page), 'alue = 12');
  await shownAndSent(page, 'alue = 12');
  assert.equal(fs.readFileSync(path.join(wb.repo, 'notes.md'), 'utf8'), MD);
  assert.deepEqual(page.errors, []);
});
