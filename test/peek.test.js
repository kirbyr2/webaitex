// Hover previews as windows onto the document (update42): reached slantwise
// and across other links, scrolled from the excerpt to the beginning and to
// the end without the page behind moving, closed by leaving, Esc and the
// wheel elsewhere, in every place that has them.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { startSite } from './fixtures/site.mjs';
import { startWorkbench, paperSkip as skip, sleep, q } from './fixtures/workbench.mjs';
import { PEEK_TEX, PAGES } from './fixtures/peekpaper.mjs';

const LONG_REPLY = Array.from({ length: 60 }, (_, i) => `Sentence ${i + 1} of the long reply says something. ${'It goes on for a while. '.repeat(5)}`).join('\n\n');
// Things wider than any preview (update44): code, a formula and a table, here and there; in HTML a table in a scroll box, too.
const FILL = Array.from({ length: 12 }, (_, i) => `Paragraph ${i + 1} of the text around it, which goes on for some lines. ${'A few more words. '.repeat(14)}`);
const LONG_CODE = `start = ${Array.from({ length: 60 }, (_, i) => `value_${i}`).join(' + ')} + the_end`;
const LONG_SUM = Array.from({ length: 60 }, (_, i) => `x_{${i}}`).join(' + ');
const CELLS = Array.from({ length: 30 }, (_, i) => `column${i}`);
const WIDE_MD = `# Wide\n\nGo to [the wide part](#wide-part).\n\n${FILL.join('\n\n')}\n\n## Wide part\n\n\`\`\`\n${LONG_CODE}\n\`\`\`\n\n$$\n${LONG_SUM}\n$$\n\n| ${CELLS.join(' | ')} |\n|${'---|'.repeat(30)}\n| ${CELLS.join(' | ')} |\n\n${FILL.join('\n\n')}\n`;
const TABLE = `<table><tr>${CELLS.map((c) => `<td>${c}</td>`).join('')}</tr></table>`;
const WIDE_HTML = `<!doctype html><html><head><style>pre, .formula, .box { overflow-x: auto; } .formula { white-space: nowrap; }</style></head><body><h1>Wide</h1><p>Go to <a href="#wide">the wide part</a>.</p>${FILL.map((x) => `<p>${x}</p>`).join('')}<h2 id="wide">Wide part</h2><pre><code>${LONG_CODE}</code></pre><div class="formula">${LONG_SUM}</div><div class="box">${TABLE}</div><div class="bare">${TABLE}</div>${FILL.map((x) => `<p>${x}</p>`).join('')}</body></html>`;
let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: {
    'paper/main.tex': PEEK_TEX,
    'tool.py': Array.from({ length: 900 }, (_, i) => (i === 455 ? `value_${i + 1} = 'a line that is much longer than those around it, so that the preview is wide enough for it'` : `value_${i + 1} = ${i + 1}`)).join('\n'),
    'notes.md': `# Notes\n\nGo to [part 30](#part-30), [the last](#part-60) and [the first](#part-1).\n\n${Array.from({ length: 60 }, (_, i) => `## Part ${i + 1}\n\n${`Words of part ${i + 1} that fill a line. `.repeat(12)}\n`).join('\n')}`,
    'page.html': `<!doctype html><html><body><h1>Page</h1><p>Go to <a href="#p30">thirty</a> or <a href="#p60">the last</a>.</p>${Array.from({ length: 60 }, (_, i) => `<h2 id="p${i + 1}">Part ${i + 1}</h2><p>${`Words of part ${i + 1} that fill a line. `.repeat(12)}</p>`).join('')}</body></html>`,
    'wide.md': WIDE_MD,
    'wide.html': WIDE_HTML,
  } });
  await wb.build('paper/main.tex');
  await wb.put('/api/settings', { autoBuild: false }); // (the source test writes in the paper)
  // A long conversation, read by the chat in batches; its reply 3 has a passage far down.
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const lines = [];
  for (let i = 0; i < 150; i += 1) for (const role of ['user', 'assistant']) {
    const text = role === 'user' ? `Question ${i + 1}` : `Answer ${i + 1}.\n\n${i === 3 ? `${LONG_REPLY}` : 'More of it. '.repeat(30)}`;
    lines.push(JSON.stringify({ type: role, message: role === 'user' ? { role, content: text } : { id: `m-${i}`, role, model: 'fake', content: [{ type: 'text', text }] }, uuid: `long-${i}-${role}`, parentUuid: lines.length ? JSON.parse(lines[lines.length - 1]).uuid : null, sessionId: 'long', cwd: wb.repo, timestamp: new Date(Date.now() - (300 - i) * 60e3).toISOString() }));
  }
  fs.writeFileSync(path.join(dir, 'long.jsonl'), `${lines.join('\n')}\n`);
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) { await wb.reset(); await wb.put('/api/settings', { swapPanels: false }); } });

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
/** The open preview: its box, what of the reading is seen, the marked passage's box on screen. */
const peek = (page, inFrame = '') => page.eval(`(() => {
  const d = ${inFrame || 'document'};
  const all = d.querySelectorAll('[data-peek]');
  if (!all.length) return null;
  const e = all[0]; const r = e.getBoundingClientRect(); const v = e.querySelector('.peek-view');
  const box = (n) => { if (!n) return null; const b = n.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height }; };
  return { count: all.length, cls: e.className, x: r.left, y: r.top, w: r.width, h: r.height, read: e.classList.contains('peek-read'),
    view: box(v), top: v ? v.scrollTop : 0, rest: v ? v.scrollHeight - v.clientHeight - v.scrollTop : 0,
    n: Number(e.querySelector('.peek-page-number')?.textContent) || null, pages: [...e.querySelectorAll('.peek-page')].map((p) => Number(p.dataset.page)),
    pictures: e.querySelectorAll('.peek-page canvas').length, mark: box(e.querySelector('.peek-box, .peek-mark, mark')),
    text: e.textContent, win: { w: d.defaultView.innerWidth, h: d.defaultView.innerHeight } };
})()`);
const opened = async (page) => { let p = null; await wb.until(async () => { p = await peek(page); return !!p; }, 8000, 'a preview'); return p; };
const gone = (page, ms = 1500) => page.waitFor(`!document.querySelector('[data-peek]')`, ms);
/** Move the mouse from a to b in steps. */
async function travel(page, a, b, { steps = 12, ms = 15 } = {}) {
  for (let i = 1; i <= steps; i += 1) { await page.mouseTo(a.x + ((b.x - a.x) * i) / steps, a.y + ((b.y - a.y) * i) / steps); await sleep(ms); }
}
const inside = (p) => { assert.ok(p.x >= 0 && p.y >= 0 && p.x + p.w <= p.win.w + 0.5 && p.y + p.h <= p.win.h + 0.5, `inside the window: ${JSON.stringify([p.x, p.y, p.w, p.h, p.win])}`); };
/** Turn the wheel until an end is reached (dir -1 or 1). */
async function toEnd(page, at, dir, { step = 700, max = 400 } = {}) {
  let last = null; let same = 0;
  for (let i = 0; i < max && same < 6; i += 1) {
    await page.wheel(at.x, at.y, 0, dir * step);
    await sleep(40);
    const p = await peek(page);
    const k = `${Math.round(p.top)} ${Math.round(p.rest)}`;
    same = k === last ? same + 1 : 0;
    last = k;
  }
  await sleep(200);
  return peek(page);
}
/** Hover, go onto the preview, turn the wheel once: the excerpt's state and the grown one's. */
async function readFrom(page, at, { onto = null, name = null } = {}) {
  await page.mouseTo(at.x + 2, at.y + 90);
  await page.mouseTo(at.x, at.y);
  let p = await opened(page);
  await page.waitFor(`!!document.querySelector('[data-peek] img, [data-peek] pre, [data-peek] .peek-view, [data-peek] .reply-passage')`, 10000);
  await sleep(250);
  p = await peek(page);
  inside(p);
  assert.equal(p.read, false);
  const to = onto ? onto(p) : { x: p.x + Math.min(120, p.w / 2), y: p.y + p.h / 2 };
  await travel(page, at, to);
  await sleep(500);
  assert.ok(await peek(page), 'it waits for the mouse');
  await page.wheel(to.x, to.y, 0, 1);
  await page.waitFor(`!!document.querySelector('[data-peek].peek-read')`, 8000);
  await sleep(200);
  const g = await peek(page);
  inside(g);
  if (name) await shot(page, name);
  return { p, g, at: to };
}
const close = async (page) => { await page.key('Escape', 'Escape', 27); await gone(page, 300); };

const LINKS = `[...document.querySelectorAll('.pdf-page .pdf-link')].map((a) => { const r = a.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })`;
/** The links of the paper's first line: (1), (2), Theorem 1, [2], Section 112. */
async function openPaper(o) {
  const page = await wb.open('paper/main.tex', o);
  await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 10`, 20000);
  await page.eval(`document.querySelector('.pdf-scroll').scrollTop = 0`); // (another test may have left it elsewhere)
  await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 10 && document.querySelectorAll('.pdf-page .pdf-link').length >= 5`, 20000);
  await sleep(300);
  return page;
}
const links = async (page) => { const l = (await page.eval(LINKS)).slice(0, 5); return { first: l[0], mid: l[1], thm: l[2], cite: l[3], end: l[4] }; };
const behind = `document.querySelector('.pdf-scroll').scrollTop`;

test('a link in a PDF of more than 100 pages: reached slantwise across other links, scrolled to both ends, the page behind still, the passage marked, closed by leaving, Esc and the wheel elsewhere', { skip, timeout: 120000 }, async () => {
  const page = await openPaper();
  const l = await links(page);
  // Passing quickly over the links leaves nothing behind.
  await page.mouseTo(l.first.x - 60, l.first.y);
  await travel(page, { x: l.first.x - 60, y: l.first.y }, { x: l.end.x + 80, y: l.end.y }, { steps: 14, ms: 8 });
  await sleep(700);
  assert.equal(await peek(page), null, 'passing by');
  // The formula in the middle: the excerpt, then the way to it across other links.
  await page.mouseTo(l.mid.x, l.mid.y);
  let p = await opened(page);
  assert.equal(p.n, 61);
  inside(p);
  assert.equal(p.read, false);
  const at = { x: Math.min(p.x + p.w - 60, l.end.x + 60), y: p.y + 100 };
  await travel(page, l.mid, { x: l.end.x, y: l.end.y + 4 }, { steps: 25, ms: 25 }); // along the line of links, slowly
  await travel(page, { x: l.end.x, y: l.end.y + 4 }, at, { steps: 10, ms: 30 });
  await sleep(600);
  p = await peek(page);
  assert.equal(p?.n, 61, 'still the same one');
  assert.equal(p.count, 1);
  // One step: it grows, what is under the mouse stays.
  await page.wheel(at.x, at.y, 0, 1);
  await page.waitFor(`!!document.querySelector('[data-peek].peek-read')`);
  await sleep(200);
  const grown = await peek(page);
  assert.ok(grown.h > p.h + 100, `it grew (${p.h} → ${grown.h})`);
  assert.ok(Math.abs(grown.x - p.x) < 1 && Math.abs(grown.w - p.w) < 1, JSON.stringify([p, grown]));
  inside(grown);
  await shot(page, 'peek-pdf');
  // The formula's line is marked where it stood in the excerpt.
  assert.ok(grown.mark && grown.mark.y > p.y && grown.mark.y < p.y + 60 && grown.mark.h < 60, JSON.stringify(grown.mark));
  // To the end and to the beginning; the size stays, the page behind too.
  let e = await toEnd(page, at, 1, { step: 1500 });
  assert.equal(e.n, PAGES);
  assert.ok(e.rest < 2);
  assert.ok(e.pictures < 20, `only near pages are kept drawn (${e.pictures})`);
  assert.equal(e.h, grown.h);
  e = await toEnd(page, at, -1, { step: 1500 });
  assert.equal(e.n, 1);
  assert.ok(e.top < 2);
  assert.equal(e.pages.length, PAGES);
  assert.equal(await page.eval(behind), 0);
  // It closes with Esc, and opens at its place again.
  await page.key('Escape', 'Escape', 27);
  await gone(page, 300);
  await page.mouseTo(l.mid.x - 3, l.mid.y + 200);
  await sleep(100);
  await page.mouseTo(l.mid.x, l.mid.y);
  p = await opened(page);
  assert.equal(p.n, 61);
  assert.equal(p.read, false);
  // Resting on another link instead: that one's, once this one has closed.
  await travel(page, l.mid, l.end, { steps: 8, ms: 10 });
  await page.waitFor(`document.querySelector('[data-peek] .peek-page-number')?.textContent === '${PAGES}'`, 3000);
  await travel(page, l.end, l.mid, { steps: 8, ms: 10 });
  await page.waitFor(`document.querySelector('[data-peek] .peek-page-number')?.textContent === '61'`, 3000);
  // It closes a moment after the mouse left.
  await travel(page, l.mid, { x: l.mid.x - 80, y: l.mid.y + 5 }, { steps: 5 });
  await gone(page, 900);
  // The wheel beside it scrolls the document and closes it.
  await page.mouseTo(l.first.x, l.first.y);
  await opened(page);
  await page.wheel(l.first.x, l.first.y, 0, 200);
  await gone(page, 600);
  await page.waitFor(`${behind} > 100`);
  assert.deepEqual(page.errors, []);
});

test('a target on the first and on the last page; a small window; zoomed; the selection, the cursor and a message being written stay', { skip, timeout: 120000 }, async () => {
  const page = await openPaper({ width: 1100, height: 520 });
  const chat = await wb.claude(page).catch(() => null);
  void chat;
  const box = `document.querySelector('textarea.general-input')`;
  if (await page.eval(`!!${box}`)) { await page.eval(`${box}.focus()`); await page.type('half a '); }
  let l = await links(page);
  for (const [name, n, dir] of [['first', 1, -1], ['end', PAGES, 1], ['cite', PAGES, 1]]) {
    await page.mouseTo(l[name].x, l[name].y + 150);
    await page.mouseTo(l[name].x, l[name].y);
    const p = await opened(page);
    inside(p);
    assert.equal(p.n, n, name);
    const at = { x: p.x + p.w / 2, y: p.y + p.h / 2 };
    await travel(page, l[name], at);
    for (let i = 0; i < 6; i += 1) { await page.wheel(at.x, at.y, 0, 12); await sleep(16); } // a trackpad
    await page.waitFor(`!!document.querySelector('[data-peek].peek-read')`);
    const e = await toEnd(page, at, dir);
    inside(e);
    assert.ok(dir < 0 ? e.top < 2 : e.rest < 2);
    assert.equal(e.n, n);
    await shot(page, `peek-pdf-${name}`);
    await page.key('Escape', 'Escape', 27);
    await gone(page, 300);
  }
  assert.equal(await page.eval(behind), 0);
  if (await page.eval(`!!${box}`)) {
    await page.mouseTo(l.mid.x, l.mid.y);
    const p = await opened(page);
    await travel(page, l.mid, { x: p.x + 50, y: p.y + 50 });
    await page.wheel(p.x + 50, p.y + 50, 0, 200);
    await page.waitFor(`!!document.querySelector('[data-peek].peek-read')`);
    await page.type('sentence');
    assert.equal(await page.eval(`${box}.value`), 'half a sentence');
    await page.key('Escape', 'Escape', 27);
  }
  assert.deepEqual(page.errors, []);
});

/** Where a word of the source stands. */
const wordAt = (page, word) => page.waitFor(`(() => {
  for (const line of document.querySelectorAll('.cm-line')) {
    const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const i = n.nodeValue.indexOf(${q(word)});
      if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${word.length});
      const b = r.getBoundingClientRect();
      if (b.top > 60 && b.bottom < innerHeight) return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
  }
  return null;
})()`);

test('references in the source: a one-line formula grows into the PDF around it, a citation, a label the PDF lacks into its source; the caret stays, typing closes', { skip, timeout: 120000 }, async () => {
  const page = await openPaper();
  await page.click('.toolbar [data-view=split]');
  await page.waitFor(`!!document.querySelector('.cm-content')`);
  await sleep(500);
  const caret = `JSON.stringify([document.querySelector('.cm-scroller').scrollTop, getSelection().toString(), document.activeElement.className])`;
  const before0 = await page.eval(caret);
  const { p, g, at } = await readFrom(page, await wordAt(page, 'eq:mid'), { name: 'peek-ref' });
  assert.match(p.text, /Reference eq:mid \(2\)/);
  assert.ok(p.h < 120, `a small one (${p.h})`);
  assert.ok(g.h > 300, `a comfortable height (${g.h})`);
  assert.ok(g.view.w >= p.w - 20);
  // The formula stays where the excerpt had it, and is what is marked.
  assert.ok(Math.abs(g.mark.y - (p.y + p.h - 8 - g.mark.h)) < 6, JSON.stringify([p, g.mark]));
  assert.ok((await toEnd(page, at, 1, { step: 2500 })).rest < 2);
  const top = await toEnd(page, at, -1, { step: 2500 });
  assert.ok(top.top < 2 && top.n === 1, JSON.stringify([top.top, top.n]));
  await close(page);
  const c = await readFrom(page, await wordAt(page, 'knuth'), { name: 'peek-cite' });
  assert.equal(c.g.n, PAGES);
  await close(page);
  assert.equal(await page.eval(caret), before0);
  // A label written since the last build: its source, and the file around it.
  await page.clickAt(...Object.values(await wordAt(page, 'First of all')));
  await page.key('End', 'End', 35);
  await page.type(' See \\ref{sec:new}. \\label{sec:new}');
  await wb.until(() => wb.read('paper/main.tex').includes('sec:new'), 8000, 'saved');
  const s = await readFrom(page, await wordAt(page, 'sec:new'), { name: 'peek-source' });
  assert.match(s.p.text, /Not in the compiled PDF yet/);
  assert.ok(s.g.rest > 1000);
  const low = await toEnd(page, s.at, 1, { step: 3000 });
  assert.ok(low.text.includes('end{document}'), JSON.stringify([low.top, low.rest, low.text.length, await page.eval(`[...document.querySelectorAll('[data-peek] pre')].map((x) => [x.dataset.from, x.textContent.length, x.offsetTop, x.offsetHeight])`), wb.read('paper/main.tex').length]));
  assert.ok((await toEnd(page, s.at, -1, { step: 3000 })).top < 2);
  assert.ok((await peek(page)).text.includes('documentclass'));
  await page.type('x');
  await gone(page, 500);
  assert.deepEqual(page.errors, []);
  await page.close();
  await sleep(600);
  wb.write('paper/main.tex', PEEK_TEX);
});

const P = '.agent-panel[data-agent=claude]';
const center = async (page, sel) => { await page.eval(`document.querySelector(${q(sel)}).scrollIntoView({ block: 'center' })`); await sleep(200); return page.center(sel); };

test('links in the chat: lines of TeX, of code and of Markdown, a page of a PDF, a formula, an HTML file; the chat stays', { skip, timeout: 150000 }, async () => {
  const page = await openPaper();
  await wb.claude(page);
  wb.script({ blocks: [{ type: 'text', text: `Look at [tex](paper/main.tex:130), [pdf](paper/main.pdf#page=${PAGES}), [code](tool.py#L450-L452), [md](notes.md:123), [html](page.html), \\eqref{eq:mid} and [gone](nothing.txt:3).` }] });
  await wb.ask(page, 'go');
  await page.waitFor(`document.querySelectorAll('${P} .msg.assistant a.file-ref').length >= 6 && !!document.querySelector('${P} .msg.assistant a.tex-ref') && !document.querySelector('.msg.assistant .streaming')`, 20000);
  await sleep(500);
  const link = (t) => center(page, `${P} .msg.assistant a[data-file-ref^="${t}"]`);
  const chat = `document.querySelector('${P} .messages').scrollTop`;
  const was = await page.eval(chat);
  const ends = async (r, first, last, step = 2500) => {
    const down = await toEnd(page, r.at, 1, { step });
    assert.ok(down.rest < 2, `the end (${down.rest})`);
    if (last) assert.match(down.text, last);
    assert.ok(Math.abs(down.h - r.g.h) < 1, 'the size stays');
    const up = await toEnd(page, r.at, -1, { step });
    assert.ok(up.top < 2, `the beginning (${up.top})`);
    if (first) assert.match(up.text, first);
    assert.equal(await page.eval(chat), was);
    await close(page);
  };
  let r = await readFrom(page, await link('paper/main.tex'), { name: 'peek-chat-tex' });
  assert.ok(r.g.pages.length >= 3);
  await ends(r);
  r = await readFrom(page, await link('paper/main.pdf'), { name: 'peek-chat-pdf' });
  assert.equal(r.g.n, PAGES, JSON.stringify(r));
  await ends(r);
  r = await readFrom(page, await link('tool.py'), { name: 'peek-chat-code' });
  assert.match(r.p.text, /value_450 = 450/);
  assert.ok(r.p.w > 600, `wide enough for the longest line near it (${r.p.w})`);
  assert.equal(await page.eval(`document.querySelector('[data-peek] .peek-mark').textContent`), 'value_450 = 450\nvalue_451 = 451\nvalue_452 = 452\n');
  assert.ok(Math.abs(r.g.mark.y - (r.p.y + 30)) < 12, JSON.stringify([r.p, r.g.mark]));
  await ends(r, /value_1 = 1\n/, /value_900 = 900$/m);
  r = await readFrom(page, await link('notes.md'), { name: 'peek-chat-md' });
  assert.match(await page.eval(`document.querySelector('[data-peek] .peek-mark').textContent`), /part 30/i);
  await ends(r, /Notes/, /Part 60/);
  r = await readFrom(page, await link('page.html'), { name: 'peek-chat-html' });
  await ends(r, /Page/, /part 60/);
  r = await readFrom(page, await center(page, `${P} .msg.assistant a.tex-ref`), { name: 'peek-chat-ref' });
  assert.equal(r.g.n, 61);
  await ends(r);
  // A file that isn't there says so, and scrolls nothing.
  await page.mouseTo(...Object.values(await link('nothing.txt')));
  await page.waitFor(`document.querySelector('.file-ref-preview')?.textContent.includes('No preview')`, 8000);
  await close(page);
  assert.deepEqual(page.errors, []);
});

test('a heading of the same Markdown and HTML file: the whole file, from there', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('notes.md');
  await page.click('.toolbar [data-view=preview]');
  await page.waitFor(`document.querySelectorAll('.md-doc h2').length === 60`);
  await sleep(300);
  let r = await readFrom(page, await page.center('.md-doc a[data-href="#part-30"]'), { name: 'peek-md' });
  assert.equal(await page.eval(`document.querySelector('[data-peek] .peek-mark').textContent`), 'Part 30');
  assert.ok(r.g.h > r.p.h + 100);
  assert.ok((await toEnd(page, r.at, 1)).rest < 2);
  assert.ok((await toEnd(page, r.at, -1)).top < 2);
  assert.equal(await page.eval(`document.querySelector('.md-scroll').scrollTop`), 0);
  await close(page);
  await page.close();
  const web = await wb.open('page.html');
  const F = `document.querySelector('.html-frame').contentDocument`;
  await web.waitFor(`!!${F} && ${F}.querySelectorAll('h2').length === 60`);
  await sleep(500);
  const inWindow = (x) => `(() => { const f = document.querySelector('.html-frame').getBoundingClientRect(); const a = ${F}.querySelector('${x}').getBoundingClientRect(); return { x: f.left + a.left + a.width / 2, y: f.top + a.top + a.height / 2 }; })()`;
  const a = await web.eval(inWindow('a[href="#p30"]'));
  await web.mouseTo(a.x, a.y);
  await web.waitFor(`!!${F}.querySelector('[data-peek]')`);
  const at = await web.eval(inWindow('[data-peek]'));
  await travel(web, a, at);
  await web.wheel(at.x, at.y, 0, 1);
  await web.waitFor(`!!${F}.querySelector('[data-peek].peek-read')`);
  await sleep(200);
  await shot(web, 'peek-html');
  const top = () => web.eval(`(() => { const v = ${F}.querySelector('[data-peek] .peek-view'); return { top: v.scrollTop, rest: v.scrollHeight - v.clientHeight - v.scrollTop }; })()`);
  assert.ok((await top()).top > 1000);
  for (let i = 0; i < 40 && (await top()).rest > 1; i += 1) { await web.wheel(at.x, at.y, 0, 900); await sleep(60); }
  assert.ok((await top()).rest < 2);
  for (let i = 0; i < 40 && (await top()).top > 1; i += 1) { await web.wheel(at.x, at.y, 0, -900); await sleep(60); }
  assert.ok((await top()).top < 2);
  assert.equal(await web.eval(`document.querySelector('.md-scroll').scrollTop`), 0);
  await web.key('Escape', 'Escape', 27);
  await web.waitFor(`!${F}.querySelector('[data-peek]')`, 500);
  assert.deepEqual(web.errors, []);
});

const RAIL = (which) => `[data-${which}-rail] .nav-rail`;
/** Hover a mark of a rail, go onto its preview (slantwise) and turn the wheel. */
async function readRail(page, which, i, { from = 0, name = null } = {}) {
  const r = await page.waitFor(`(() => { const m = document.querySelector('[data-${which}-rail] [data-rail-mark="${i}"]'); if (!m) return null; const t = document.querySelector('${RAIL(which)}').getBoundingClientRect(); const b = m.getBoundingClientRect(); return { x: t.left + t.width / 2, y: b.top + 1 }; })()`);
  await page.mouseTo(r.x, r.y + from);
  await page.mouseTo(r.x, r.y);
  const box = await page.waitFor(`(() => { const p = document.querySelector('[data-rail-preview="${i}"]'); if (!p) return null; const b = p.getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, text: p.textContent }; })()`);
  const right = box.x > r.x;
  const at = { x: right ? box.x + 60 : box.x + box.w - 60, y: box.y + box.h / 2 + 8 };
  await travel(page, r, at, { steps: 20, ms: 20 });
  await sleep(500);
  assert.equal(await page.eval(`document.querySelector('[data-rail-preview]')?.dataset.railPreview`), String(i), 'it waits');
  await page.wheel(at.x, at.y, 0, 1);
  await page.waitFor(`!!document.querySelector('[data-peek].peek-read')`, 8000);
  await sleep(300);
  const g = await peek(page);
  inside(g);
  if (name) await shot(page, name);
  return { box, g, at };
}

for (const swapped of [false, true]) test(`the rails' previews open the conversation and the document below what they name${swapped ? ', the sidebar on the right' : ''}`, { skip, timeout: 150000 }, async () => {
  await wb.put('/api/settings', { swapPanels: swapped });
  const page = await openPaper();
  await wb.claude(page);
  await page.waitFor(`!!document.querySelector('.sessions-list [data-session="long"]')`);
  await page.click('.sessions-list [data-session="long"]');
  await page.waitFor(`!!document.querySelector('${P} .msg[data-seq]') && !!document.querySelector('${P} [data-action=chat-rail-toggle]')`);
  await sleep(400);
  const chat = `(() => { const l = document.querySelector('${P} .messages'); return JSON.stringify([l.scrollTop, l.querySelectorAll('.msg').length]); })()`;
  await page.click(`${P} [data-action=chat-rail-toggle]`);
  await page.click('[data-action=doc-rail-toggle]');
  await page.waitFor(`document.querySelectorAll('[data-chat-rail] [data-rail-mark]').length > 5 && document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length > 5`);
  await sleep(300);
  const was = await page.eval(chat);
  // A prompt the chat hasn't loaded: from it on, and what came before.
  const marks = await page.eval(`[...document.querySelectorAll('[data-chat-rail] [data-rail-mark]')].map((m) => Number(m.dataset.railMark))`);
  const early = marks.find((i) => i >= 20);
  let r = await readRail(page, 'chat', early, { name: `peek-rail-chat${swapped ? '-r' : ''}` });
  assert.match(r.box.text, new RegExp(`Question ${early + 1}$`));
  assert.ok(r.g.h > 300 && r.g.w > 400, JSON.stringify([r.g.w, r.g.h]));
  assert.ok(Math.abs(r.g.mark.y - r.g.view.y) < 12, 'the prompt first');
  const other = await page.eval(`(() => { const b = document.querySelector('[data-doc-rail]').getBoundingClientRect(); return { l: b.left, r: b.right }; })()`);
  assert.ok(r.g.x >= other.r || r.g.x + r.g.w <= other.l, 'beside the other rail');
  let e = await toEnd(page, r.at, -1, { step: 1200 });
  assert.ok(e.top < 2);
  assert.match(e.text, /Question 1\d\d:\d\d [AP]MAnswer 1\./);
  e = await toEnd(page, r.at, 1, { step: 1800 });
  assert.match(e.text, /Answer 150\./);
  assert.ok(e.rest < 2);
  assert.equal(await page.eval(chat), was, 'the chat stays');
  // It closes after the mouse left; a click in it still jumps.
  await page.mouseTo(r.at.x, Math.min(r.g.win.h - 4, r.g.y + r.g.h + 120));
  await page.waitFor(`!document.querySelector('[data-rail-preview]')`, 1200);
  // The document's: a part in the middle.
  const parts = await page.eval(`[...document.querySelectorAll('[data-doc-rail] [data-rail-mark]')].map((m) => Number(m.dataset.railMark))`);
  const doc0 = await page.eval(behind);
  r = await readRail(page, 'doc', parts.find((i) => i > 40), { name: `peek-rail-doc${swapped ? '-r' : ''}` });
  assert.ok(r.g.pages.length >= 3 && r.g.n > 20, JSON.stringify([r.g.pages, r.g.n]));
  assert.ok(r.g.mark && r.g.mark.y - r.g.view.y < 40, JSON.stringify([r.g.mark, r.g.view]));
  assert.ok((await toEnd(page, r.at, -1, { step: 2500 })).top < 2);
  assert.equal(await page.eval(behind), doc0);
  await page.clickAt(r.at.x, r.at.y);
  await page.waitFor(`${behind} > 1000 && !document.querySelector('[data-rail-preview]')`, 5000);
  assert.deepEqual(page.errors, []);
});

test('a link to a passage of a long reply: the whole reply, the passage marked where the excerpt had it', { skip, timeout: 90000 }, async () => {
  await wb.put('/api/settings', { swapPanels: true }); // (a link near the window's right edge)
  const page = await openPaper();
  await wb.claude(page);
  // Sentence 40, counted in the reply's text as it is shown.
  const from = `Answer 4.\n${LONG_REPLY.replaceAll('\n\n', '\n')}`.indexOf('Sentence 40 of');
  wb.script({ blocks: [{ type: 'text', text: `As I said [there](claude/long/m-3#text=${from}-${from + 25}).` }] });
  await wb.ask(page, 'where?');
  const link = `${P} .msg.assistant a.reply-link`;
  await page.waitFor(`!!document.querySelector('${link}') && !document.querySelector('.msg.assistant .streaming')`, 20000);
  await sleep(400);
  const r = await readFrom(page, await center(page, link), { name: 'peek-reply' });
  assert.match(r.p.text, /Sentence 4\d of/);
  assert.ok(r.g.rest > 200 && r.g.top > 500, JSON.stringify([r.g.top, r.g.rest]));
  const marked = await page.eval(`[...document.querySelectorAll('[data-peek] mark')].map((m) => m.textContent).join('')`);
  assert.match(marked, /^Sentence 40 of/);
  assert.ok(Math.abs(r.p.mark.y - r.g.mark.y) < 3, `the same words at the same height: ${JSON.stringify(r)}`);
  assert.match((await toEnd(page, r.at, 1)).text, /Sentence 60 of/);
  const up = await toEnd(page, r.at, -1);
  assert.match(up.text, /Answer 4\./);
  assert.ok(up.top < 2);
  await close(page);
  assert.deepEqual(page.errors, []);
});

test('a formula being written has nothing around it: the preview stays under the mouse and the wheel moves nothing; the page behind stays', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('notes.md');
  await page.click('.toolbar [data-view=source]').catch(() => page.click('.toolbar [data-view=split]'));
  await page.waitFor(`!!document.querySelector('.cm-content')`);
  await page.clickAt(...Object.values(await wordAt(page, 'Go to')));
  await page.key('End', 'End', 35);
  await page.type(' $x^2+y^2$');
  const at = await wordAt(page, 'x^2');
  await page.mouseTo(at.x, at.y + 60);
  await page.mouseTo(at.x, at.y);
  await page.waitFor(`!!document.querySelector('.hover-bubble .katex')`, 8000);
  const p0 = await peek(page);
  await travel(page, at, { x: p0.x + p0.w / 2, y: p0.y + p0.h / 2 });
  await sleep(600);
  const p = await peek(page);
  inside(p);
  await page.wheel(p.x + p.w / 2, p.y + p.h / 2, 0, 300);
  await sleep(300);
  const g = await peek(page);
  assert.deepEqual([g.x, g.y, g.w, g.h, g.read], [p.x, p.y, p.w, p.h, false]);
  assert.equal(await page.eval(`document.querySelector('.cm-scroller').scrollTop`), 0);
  assert.deepEqual(page.errors, []);
});

test('Trim on and off, zoomed in, in the dark: the excerpt opens at its place and scrolls', { skip, timeout: 120000 }, async () => {
  for (const [sides, zoom] of [['none', 0], ['auto', 2]]) {
    await wb.put('/api/pdf/margins', { repo: wb.repo, path: 'paper/main.pdf', margins: { sides, fixed: [] } });
    const page = await openPaper();
    for (let i = 0; i < zoom; i += 1) await page.click('.toolbar [data-action=zoom-in], .toolbar [aria-label^="Zoom in"]');
    await sleep(800);
    if (zoom) await page.eval(`document.documentElement.dataset.scheme = 'dark'`);
    const l = await links(page);
    const r = await readFrom(page, l.thm, { name: `peek-trim-${sides}` });
    assert.equal(r.g.n, 61);
    assert.ok(r.g.mark.y > r.p.y && r.g.mark.y < r.p.y + 70, JSON.stringify([r.p, r.g.mark]));
    assert.ok((await toEnd(page, r.at, 1, { step: 2500 })).n === PAGES);
    await close(page);
    assert.deepEqual(page.errors, []);
    await page.close();
  }
});

test('a PDF opened through a share link', { skip, timeout: 90000 }, async () => {
  const site = await startSite();
  try {
    const repo = `${site.root}/project`;
    fs.mkdirSync(repo); execFileSync('git', ['init', '-q', repo]);
    fs.copyFileSync(path.join(wb.repo, 'paper/main.pdf'), `${repo}/paper.pdf`);
    const own = await site.browser.newPage(`${site.base}/#/project//paper.pdf`);
    await site.signIn(own);
    const { id } = await own.eval(`fetch('/api/shares', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo: ${q(repo)}, path: 'paper.pdf' }) }).then((r) => r.json())`);
    const page = await site.browser.newPage(`${site.base}/s/${id}`);
    await page.click('[data-action=view-online]');
    await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 10 && document.querySelectorAll('.pdf-page .pdf-link').length >= 5`, 20000);
    await sleep(500);
    const l = await links(page);
    const was = await page.eval(behind);
    const r = await readFrom(page, l.thm, { name: 'peek-share' });
    assert.equal(r.g.n, 61);
    assert.equal((await toEnd(page, r.at, 1, { step: 2500 })).n, PAGES);
    assert.equal((await toEnd(page, r.at, -1, { step: 2500 })).n, 1);
    assert.equal(await page.eval(behind), was);
    await close(page);
    assert.deepEqual(page.errors, []);
  } finally { await site.close(); }
});

// ---- long code and formulas (update44)

/** Blocks of the open preview, where they are and how far each is scrolled; view: the preview itself. */
const blocks = (page, sel, F = 'document', frame = null) => page.eval(`(() => {
  const d = ${F}; const v = d.querySelector('[data-peek] .peek-view'); if (!v) return null;
  const f = ${frame ? `document.querySelector('${frame}').getBoundingClientRect()` : '{ left: 0, top: 0 }'};
  const s = ${JSON.stringify(sel)}; const out = { view: { x: v.scrollLeft, y: v.scrollTop } }; const vb = v.getBoundingClientRect();
  for (const k of Object.keys(s)) {
    const e = v.querySelector(s[k]); if (!e) { out[k] = null; continue; }
    const r = e.getBoundingClientRect();
    out[k] = { at: { x: f.left + Math.max(r.left, vb.left) + 60, y: f.top + r.top + Math.min(r.height / 2, 14) }, bottom: f.top + r.bottom, left: f.left + r.left, x: e.scrollLeft, rest: e.scrollWidth - e.clientWidth - e.scrollLeft, w: e.clientWidth, sw: e.scrollWidth, bar: e.offsetHeight - e.clientHeight - e.clientTop * 2, seen: r.top >= vb.top && r.bottom <= vb.bottom };
  }
  return out;
})()`);
/** Sideways over each block: only that one moves, by a trackpad and by Shift and the wheel, to its end and no further. */
async function sideways(page, sel, own, { F, frame, behind: still }) {
  const get = () => blocks(page, sel, F, frame);
  const was = await page.eval(still);
  for (const k of own) {
    let b = await get();
    for (let i = 0; i < 20 && !b[k].seen; i += 1) { const v = await blocks(page, { v: ':scope > *' }, F, frame); await page.wheel(v.v.at.x + 100, await page.eval(`(() => { const r = ${F}.querySelector('[data-peek] .peek-view').getBoundingClientRect(); return ${frame ? `document.querySelector('${frame}').getBoundingClientRect().top` : 0} + r.top + r.height / 2; })()`), 0, 60); await sleep(250); b = await get(); }
    assert.ok(b[k].seen, `${k} in sight: ${JSON.stringify(b)}`);
    assert.ok(b[k].rest > 300, `${k} is wide`);
    const at = b[k].at; const view = b.view;
    // The trackpad: small steps.
    for (let i = 0; i < 10; i += 1) { await page.wheel(at.x, at.y, 12, i % 3 ? 0 : 2); await sleep(12); }
    await sleep(250);
    b = await get();
    assert.ok(Math.abs(b[k].x - 120) <= 4, `${k}: ${b[k].x}`);
    assert.deepEqual(b.view, view, `${k}: the preview stays`);
    for (const o of own) if (o !== k) assert.equal(b[o].x, 0, `${o} stays while ${k} moves`);
    // Shift and the wheel, to the end and beyond.
    for (let i = 0; i < 60 && (await get())[k].rest > 1; i += 1) { await page.wheel(at.x, at.y, 0, 400, 8); await sleep(60); }
    for (let i = 0; i < 5; i += 1) { await page.wheel(at.x, at.y, 300, 0); await sleep(40); }
    await sleep(250);
    b = await get();
    assert.ok(b[k].rest <= 1, `${k}: its end (${b[k].rest})`);
    assert.deepEqual(b.view, view, `${k}: at its end the preview stays`);
    if (process.env.SHOTS) await shot(page, `side-${frame ? 'html' : 'md'}-${k}`);
    // Back again, so that only one is moved at a time.
    for (let i = 0; i < 60 && (await get())[k].x > 0; i += 1) { await page.wheel(at.x, at.y, -900, 0); await sleep(60); }
    // Up and down over it: the whole preview.
    await sleep(250);
    await page.wheel(at.x, at.y, 0, 50);
    await sleep(300);
    b = await get();
    assert.ok(b.view.y > view.y + 30, `${k}: the wheel scrolls the preview`);
    await page.wheel(at.x, at.y, 0, -50);
    await sleep(300);
  }
  assert.equal(await page.eval(still), was, 'the page behind');
}
/** Drag a block's scroll bar with the mouse. */
async function dragBar(page, sel, k, { F, frame } = {}) {
  const b = (await blocks(page, sel, F, frame))[k];
  assert.ok(b.bar > 4, `a scroll bar that takes room: ${b.bar}`);
  const y = b.bottom - b.bar / 2 - 1; const x = b.left + 30;
  await page.mouseTo(x, y);
  await page.mouseDown(x, y);
  for (let i = 1; i <= 10; i += 1) await page.mouseMove(x + i * 10, y);
  await sleep(60);
  const half = (await blocks(page, sel, F, frame))[k];
  assert.ok(Math.abs(half.x - (100 * b.sw) / b.w) < 0.1 * half.x + 4, `the bar follows the mouse: ${half.x} of ${(100 * b.sw) / b.w}`);
  await page.mouseMove(x + 2000, y + 300); // (far outside: it stays open, and goes to the end)
  await sleep(500);
  assert.ok((await blocks(page, sel, F, frame))[k].rest <= 1);
  await page.mouseMove(x + 40, y);
  await page.mouseUp(x + 40, y);
  await sleep(100);
  return (await blocks(page, sel, F, frame))[k];
}

const MD_WIDE = { code: 'pre', formula: '.math-display', table: 'table' };
test('long code and formulas in a Markdown preview scroll sideways by themselves, from a link in the document and from the rail; a wide table moves with the whole preview; the scroll bar can be dragged', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('wide.md');
  await page.click('.toolbar [data-view=preview]');
  await page.waitFor(`document.querySelectorAll('.md-doc .katex').length > 0`);
  await sleep(300);
  const r = await readFrom(page, await page.center('.md-doc a[data-href="#wide-part"]'));
  const o = { F: 'document', frame: null, behind: `document.querySelector('.md-scroll').scrollTop + ',' + document.querySelector('.md-scroll').scrollLeft + ',' + [...document.querySelectorAll('.md-scroll .md-doc pre')].map((e) => e.scrollLeft)` };
  await sideways(page, MD_WIDE, ['code', 'formula'], o);
  // The table can't scroll by itself: the preview moves.
  let b = await blocks(page, MD_WIDE);
  for (let i = 0; i < 10 && !b.table.seen; i += 1) { await page.wheel(r.at.x, r.at.y, 0, 60); await sleep(250); b = await blocks(page, MD_WIDE); }
  for (let i = 0; i < 10; i += 1) { await page.wheel(b.table.at.x, b.table.at.y, 30, 0); await sleep(12); }
  await sleep(300);
  const after = await blocks(page, MD_WIDE);
  assert.ok(after.view.x > 200, `the whole preview: ${after.view.x}`);
  assert.deepEqual([after.code.x, after.formula.x], [0, 0]);
  for (let i = 0; i < 10; i += 1) { await page.wheel(b.table.at.x, b.table.at.y, -100, 0); await sleep(30); }
  await sleep(300);
  await dragBar(page, MD_WIDE, 'code');
  assert.ok(await peek(page), 'still open');
  await close(page);
  // Before anything was scrolled: the bar of the excerpt, and then the wheel keeps its place.
  const a = await page.center('.md-doc a[data-href="#wide-part"]');
  await page.mouseTo(a.x + 2, a.y + 90);
  await page.mouseTo(a.x, a.y);
  await opened(page);
  await sleep(300);
  const c = (await blocks(page, MD_WIDE)).code;
  await travel(page, a, c.at);
  const d = await dragBar(page, MD_WIDE, 'code');
  assert.equal((await peek(page)).read, false);
  await page.wheel(c.at.x, c.at.y, 0, 3);
  await page.waitFor(`!!document.querySelector('[data-peek].peek-read')`);
  await sleep(200);
  assert.equal((await blocks(page, MD_WIDE)).code.x, d.x, 'grown, the code is where it was');
  await close(page);
  // The document's rail: the preview of its entry, scrolled open.
  await page.click('[data-action=doc-rail-toggle]');
  await page.waitFor(`document.querySelectorAll('[data-doc-rail] [data-rail-mark]').length === 2`);
  await sleep(300);
  const m = await page.eval(`(() => { const r = [...document.querySelectorAll('[data-doc-rail] [data-rail-mark]')][1].getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await page.mouseTo(m.x, m.y);
  await page.waitFor(`!!document.querySelector('[data-rail-preview="1"]')`);
  const pre = await page.center('[data-rail-preview="1"]');
  await travel(page, m, pre);
  await page.wheel(pre.x, pre.y, 0, 1);
  await page.waitFor(`!!document.querySelector('[data-peek].peek-read .peek-view pre')`, 8000);
  await sleep(300);
  await sideways(page, MD_WIDE, ['code', 'formula'], o);
  // Dragging its bar is no click on the entry.
  await dragBar(page, MD_WIDE, 'code');
  assert.ok(await peek(page), 'still open');
  assert.equal(await page.eval(`document.querySelector('.md-scroll').scrollTop`), 0);
  await close(page);
  assert.deepEqual(page.errors, []);
});

const HTML_WIDE = { code: 'pre', formula: '.formula', box: '.box', bare: '.bare table' };
test('in an HTML page\'s preview, code, a formula and a table in a scroll box scroll sideways by themselves, a bare table with the whole preview; the scroll bar can be dragged', { skip, timeout: 150000 }, async () => {
  const web = await wb.open('wide.html');
  const o = { F: `document.querySelector('.html-frame').contentDocument`, frame: '.html-frame', behind: `(() => { const s = document.querySelector('.md-scroll'); const d = document.querySelector('.html-frame').contentDocument; return [s.scrollTop, s.scrollLeft, d.documentElement.scrollLeft, d.body.querySelector('pre').scrollLeft].join(); })()` };
  await web.waitFor(`!!${o.F} && !!${o.F}.querySelector('#wide')`);
  await sleep(500);
  const inWindow = (x) => `(() => { const f = document.querySelector('.html-frame').getBoundingClientRect(); const a = ${o.F}.querySelector('${x}').getBoundingClientRect(); return { x: f.left + a.left + a.width / 2, y: f.top + a.top + a.height / 2 }; })()`;
  const a = await web.eval(inWindow('a[href="#wide"]'));
  await web.mouseTo(a.x, a.y);
  await web.waitFor(`!!${o.F}.querySelector('[data-peek]')`);
  const at = await web.eval(inWindow('[data-peek]'));
  await travel(web, a, at);
  await web.wheel(at.x, at.y, 0, 1);
  await web.waitFor(`!!${o.F}.querySelector('[data-peek].peek-read')`);
  await sleep(200);
  await sideways(web, HTML_WIDE, ['code', 'formula', 'box'], o);
  let b = await blocks(web, HTML_WIDE, o.F, o.frame);
  for (let i = 0; i < 10 && !b.bare.seen; i += 1) { await web.wheel(at.x, at.y, 0, 60); await sleep(250); b = await blocks(web, HTML_WIDE, o.F, o.frame); }
  for (let i = 0; i < 10; i += 1) { await web.wheel(b.bare.at.x, b.bare.at.y, 30, 0); await sleep(12); }
  await sleep(300);
  b = await blocks(web, HTML_WIDE, o.F, o.frame);
  assert.ok(b.view.x > 200, `the whole preview: ${b.view.x}`);
  assert.deepEqual([b.code.x, b.formula.x, b.box.x], [0, 0, 0]);
  for (let i = 0; i < 10; i += 1) { await web.wheel(at.x, b.bare.at.y, -100, 0); await sleep(30); }
  await sleep(300);
  if (process.env.SHOTS) await shot(web, 'side-html-end');
  await dragBar(web, HTML_WIDE, 'code', o);
  // A bar that takes no room (macOS): its place at the bottom edge.
  await web.eval(`${o.F}.querySelector('[data-peek] .formula').style.scrollbarWidth = 'none'`);
  const f = (await blocks(web, HTML_WIDE, o.F, o.frame)).formula;
  assert.equal(f.bar, 0);
  await web.mouseTo(f.left + 20, f.bottom - 4);
  await web.mouseDown(f.left + 20, f.bottom - 4);
  for (let i = 1; i <= 10; i += 1) await web.mouseMove(f.left + 20 + i * 10, f.bottom - 4);
  await web.mouseUp(f.left + 120, f.bottom - 4);
  assert.ok(Math.abs((await blocks(web, HTML_WIDE, o.F, o.frame)).formula.x - (100 * f.sw) / f.w) < 5);
  await web.key('Escape', 'Escape', 27);
  assert.deepEqual(web.errors, []);
});

test('from the chat, a long formula in a Markdown preview scrolls sideways by itself and code wraps; a PDF\'s preview moves as before', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('notes.md');
  await wb.claude(page);
  const at = WIDE_MD.split('\n').indexOf('## Wide part') + 1;
  wb.script({ blocks: [{ type: 'text', text: `Look at [md](wide.md:${at}) and [pdf](paper/main.pdf#page=40).` }] });
  await wb.ask(page, 'go');
  await page.waitFor(`document.querySelectorAll('${P} .msg.assistant a.file-ref').length >= 2 && !document.querySelector('.msg.assistant .streaming')`, 20000);
  await sleep(500);
  const link = (t) => center(page, `${P} .msg.assistant a[data-file-ref^="${t}"]`);
  await readFrom(page, await link('wide.md'));
  const o = { F: 'document', frame: null, behind: `document.querySelector('${P} .messages').scrollTop + ',' + document.querySelector('.md-scroll').scrollTop` };
  const b = await blocks(page, MD_WIDE);
  assert.ok(b.code.rest <= 1, 'code wraps');
  await sideways(page, MD_WIDE, ['formula'], o);
  await close(page);
  const r = await readFrom(page, await link('paper/main.pdf'));
  const v = () => page.eval(`(() => { const e = document.querySelector('[data-peek] .peek-view'); return [e.scrollLeft, e.scrollWidth - e.clientWidth, e.scrollTop]; })()`);
  const was = await v();
  for (let i = 0; i < 5; i += 1) { await page.wheel(r.at.x, r.at.y, 30, 0); await sleep(20); }
  await page.wheel(r.at.x, r.at.y, 0, 60);
  await sleep(400);
  const now = await v();
  assert.ok(Math.abs(now[0] - Math.min(was[1], was[0] + 150)) <= 4, q([was, now]));
  assert.ok(now[2] > was[2] + 40);
  await close(page);
  assert.deepEqual(page.errors, []);
});
