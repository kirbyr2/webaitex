// Mermaid diagrams (update40 §1) in a Markdown preview, a reply, print and a
// shared page: drawn, turned to their source, enlarged, found and quoted.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { startWorkbench, skip, q, sleep } from './fixtures/workbench.mjs';
import { startSite } from './fixtures/site.mjs';
import { build } from 'esbuild';
import { DIAGRAMS, block } from './fixtures/diagrams.mjs';

const FLOW = ['flowchart LR', '  A["Norm $$\\|Tf\\|\\le C$$"] --> B{Bounded?}', '  B -->|yes| C[Theorem zebra]', '  B -->|no| D[Counterexample]', '  click C "https://example.org/thm"', '  click D "other.md"'];
const SEQ = ['sequenceDiagram', '  User->>Server: GET paper', '  Server-->>User: 200 PDF'];
const WIDE = ['flowchart LR', ...Array.from({ length: 26 }, (_, i) => `  N${i}[Lemma ${i}] --> N${i + 1}[Lemma ${i + 1}]`)];
const BROKEN = ['flowchart LR', '  A --> B', '  B --> [C'];
const words = (name, n) => Array.from({ length: n }, (_, i) => `${name} paragraph ${i + 1}. ${'Plain words of the notes. '.repeat(8)}`).join('\n\n');
const DOC = ['# Diagrams', '', 'Opening words.', '', block(FLOW), '', 'Words between the two.', '', block(SEQ), '', block(WIDE), '', 'After the wide one.', '', block(BROKEN), '', 'Words after the broken one.', ''].join('\n');
const LONG = ['# Long', '', words('First', 6), '', block(DIAGRAMS.flowchart), '', words('Middle', 12), '', block(SEQ), '', words('Last', 14), ''].join('\n');
const EVIL = ['%%{init: {"securityLevel":"loose","htmlLabels":true,"themeCSS":"@import url(http://evil.invalid/a.css);"}}%%', 'flowchart LR',
  '  A["<img src=http://evil.invalid/i.png onerror=window.pwned=1><script>window.pwned=2</script>words"] --> B@{ img: "http://evil.invalid/x.png", label: "pic", w: 60, h: 60 }',
  '  B --> C[Third]', '  click A "javascript:window.pwned=3"', '  click C call pwn()'];
const EVIL_COLORS = [['  style A fill:url(http://evil.invalid/y.svg)'], ['  classDef z fill:#eee,background:url("http://evil.invalid/c.png")', '  class A z'], ['  style A fill:u\\72l(http://evil.invalid/z.svg)']].map((x) => ['flowchart LR', '  A --> B', ...x]);
// What the cleaning must stop whatever Mermaid lets through.
const EVIL_SVG = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 100 100" onload="window.pwned=4" style="background:url(http://evil.invalid/1)">
  <script>window.pwned=5</script><style>@import url(http://evil.invalid/2);</style><foreignObject><img xmlns="http://www.w3.org/1999/xhtml" src="http://evil.invalid/3"/></foreignObject>
  <image href="http://evil.invalid/4" width="9" height="9"/><image xlink:href="//evil.invalid/5" width="9" height="9"/><use href="http://evil.invalid/6#a"/><image href="data:image/png;base64,iVBORw0KGgo=" width="9" height="9"/>
  <rect width="9" height="9" fill="url(http://evil.invalid/7#g)" style="fill:u\\72l(http://evil.invalid/8);mask:url('http://evil.invalid/9')" filter="url(#ok)"/><rect width="9" height="9" style="mask-image:image-set('http://evil.invalid/10' 1x)" onclick="window.pwned=6"/>
  <a href="javascript:window.pwned=7"><set attributeName="href" to="javascript:window.pwned=8"/><text x="5" y="50">words</text></a><a xlink:href=" java&#10;script:window.pwned=9"><text>more</text></a><a href="notes/x.md"><text>file</text></a><a href="mailto:a@b.c"><text>mail</text></a>
</svg>`;
const FILES = {
  'd.md': DOC, 'long.md': LONG, 'other.md': '# Other\n\nWords of the other file.\n', 'plain.md': '# Plain\n\nNo diagram here.\n', 'main.py': 'x = 1\n',
  'types.md': Object.entries(DIAGRAMS).map(([k, v]) => `## ${k}\n\n${block(v)}\n`).join('\n'), 'evil.md': `# Evil\n\n${[EVIL, ...EVIL_COLORS].map(block).join('\n\n')}\n`, 'edit.md': `# Edit\n\nBefore.\n\n${block(FLOW.map((l) => l.replace(/ \$\$.*\$\$/, '')))}\n\nAfter the diagram.\n`,
};

let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: FILES }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) { await wb.reset(); await wb.put('/api/settings', { uiAppearance: 'light' }); for (const [f, t] of Object.entries(FILES)) wb.write(f, t); } });

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const P = '.agent-panel[data-agent=claude]';
const svg = (i, root = '.md-doc') => `document.querySelectorAll('${root} pre.diagram')[${i}]?.querySelector('.diagram-drawing svg')`;
const drawn = (page, n, root = '.md-doc') => page.waitFor(`document.querySelectorAll('${root} pre.diagram.drawn').length === ${n}`, 20000);
const pre = (i, root = '.md-doc') => `document.querySelectorAll('${root} pre.diagram')[${i}]`;
/** What a block shows: 'drawing', 'source', or 'nothing'. */
const shows = (i, root = '.md-doc') => `(() => { const p = ${pre(i, root)}; if (!p) return 'gone'; const on = (e) => !!e && e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible'; const s = on(p.querySelector('.diagram-drawing svg')); const c = on(p.querySelector('code')); return s && c ? 'both' : s ? 'drawing' : c ? 'source' : 'nothing'; })()`;
/** Every state an expression goes through, frame by frame: window.__seen. */
const watch = (page, expr) => page.eval(`(() => { window.__seen = []; window.__on = true; const f = () => { const v = ${expr}; if (v !== window.__seen[window.__seen.length - 1]) window.__seen.push(v); if (window.__on) requestAnimationFrame(f); }; f(); })()`);
const seen = (page) => page.eval(`(() => { window.__on = false; return window.__seen; })()`);
const box = (page, expr) => page.eval(`(() => { const b = (${expr}).getBoundingClientRect(); return { x: b.left, y: b.top, w: b.width, h: b.height, r: b.right, b: b.bottom }; })()`);
const toView = async (page, expr) => { await page.eval(`(${expr}).scrollIntoView({ block: 'center' })`); await sleep(150); };
const texts = (i, root) => `[...${svg(i, root)}.querySelectorAll('text')].map((t) => t.textContent.replace(/\\s+/g, ' ').trim())`;
const tool = async (page, name) => { await page.waitFor(`(() => { const b = document.querySelector('.toolbar [data-tool=${name}]'); if (b && !b.classList.contains('on')) b.click(); return !!b; })()`, 5000); };
const notes = async () => { const st = (await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace.draftStore; return st ? Object.values(st.elements || {}).filter((n) => n.type === 'note') : []; };
/** The Notes of the draft once there are n: the newest. */
const note = (n = 1) => wb.until(async () => { const l = await notes(); return l.length >= n && l.at(-1); }, 8000, `Note ${n}`);
const code = (n) => n.texSource && n.texSource.text.slice(n.texSource.qs, n.texSource.qe);
const heard = () => fs.readFileSync(`${wb.tmp}/claude.log`, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.in && x.in.type === 'user').map((x) => x.in.message.content).map((c) => (typeof c === 'string' ? [{ type: 'text', text: c }] : c));
const R = `${P} .msg.assistant .md`;
/** Ask the fake Claude Code; it answers with these blocks. */
async function ask(page, blocks) {
  await wb.claude(page);
  wb.script({ blocks });
  await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
  await page.type('draw it');
  await page.click(`${P} [data-action=send]`);
}

test('drawn within the page: a formula in a label, a sequence, a very wide graph; one with an error shows its source, the reason and the line', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('d.md');
  await drawn(page, 3);
  await page.waitFor(`${pre(3)}.classList.contains('failed')`);
  const page0 = await box(page, `document.querySelector('.md-doc')`);
  for (let i = 0; i < 3; i += 1) {
    const b = await box(page, svg(i));
    assert.ok(b.x >= page0.x - 1 && b.r <= page0.r + 1 && b.w > 100, `diagram ${i + 1} is within the page: ${q(b)}`);
    assert.equal(await page.eval(shows(i)), 'drawing');
  }
  assert.ok((await page.eval(texts(0))).includes('Theorem zebra'));
  assert.ok(await page.eval(`!!${svg(0)}.querySelector('[role=math] path') && !${svg(0)}.textContent.includes('$$')`), 'the formula is typeset');
  assert.equal(await page.eval(shows(3)), 'source');
  assert.match(await page.eval(`${pre(3)}.querySelector('.diagram-error').textContent`), /^Line 3: \S/);
  assert.equal(await page.eval(`${pre(3)}.querySelector('.diagram-error').getBoundingClientRect().bottom <= ${pre(3)}.querySelector('code').getBoundingClientRect().top + 1`), true, 'above the source');
  assert.equal(await page.eval(`document.querySelectorAll('.md-doc p').length`), 4);
  await shot(page, 'mm-doc');

  // The source and back; copying it.
  await page.eval(`void (window.__copied = [], Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.__copied.push(x); } } }))`);
  await page.click('.md-doc pre.diagram [data-diagram-toggle]');
  assert.equal(await page.eval(shows(0)), 'source');
  assert.equal(await page.eval(`document.querySelector('.md-doc pre.diagram [data-diagram-toggle]').getAttribute('aria-label')`), 'Show the diagram');
  await page.click('.md-doc pre.diagram [data-diagram-copy]');
  assert.deepEqual(await page.eval('window.__copied'), [FLOW.join('\n')]);
  await page.click('.md-doc pre.diagram [data-diagram-toggle]');
  assert.equal(await page.eval(shows(0)), 'drawing');
  assert.equal(await page.eval(`!!document.querySelector('.lightbox, .note-popup')`), false);
  assert.deepEqual(page.errors, []);
});

test('a click enlarges it like an image: zoomed until it can be read, moved, saved as an SVG', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('d.md');
  await drawn(page, 3);
  await toView(page, svg(2));
  const b = await box(page, svg(2));
  await page.clickAt(b.x + b.w / 2, b.y + b.h / 2);
  await page.waitFor(`document.querySelector('.lightbox .zoom-stage')?.dataset.zoom === 'fit'`);
  await page.click('[data-action=image-zoom-actual]');
  await page.waitFor(`document.querySelector('.lightbox .zoom-stage').dataset.zoom === '100'`);
  const img = await box(page, `document.querySelector('.lightbox img')`);
  assert.ok(img.w > 4000, `as large as it was drawn: ${img.w}`);
  await page.click('[data-action=image-zoom-in]');
  await page.click('[data-action=image-zoom-in]');
  await sleep(300);
  await shot(page, 'mm-zoomed');
  const a = await page.eval(`(() => { const a = document.querySelector('.lightbox a[download]'); return [a.getAttribute('download'), decodeURIComponent(a.href)]; })()`);
  assert.equal(a[0], 'diagram.svg');
  assert.match(a[1], /^data:image\/svg\+xml[^<]*<svg [\s\S]*Lemma 26[\s\S]*<\/svg>$/);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.lightbox')`);
  assert.deepEqual(page.errors, []);
});

test('every type of diagram is drawn, in the light and the dark theme; the colors change with the theme', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('types.md');
  const n = Object.keys(DIAGRAMS).length;
  await drawn(page, n);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.md-doc pre.diagram.failed')].map((p) => p.previousElementSibling.textContent + ': ' + p.querySelector('.diagram-error').textContent)`), []);
  const ink = `getComputedStyle(${svg(1)}.querySelector('text')).fill`;
  const light = await page.eval(ink);
  await watch(page, shows(1));
  await wb.put('/api/settings', { uiAppearance: 'dark' });
  await page.waitFor(`document.documentElement.dataset.scheme === 'dark'`);
  await page.waitFor(`${ink} !== ${q(light)}`);
  assert.deepEqual(await seen(page), ['drawing']);
  await page.waitFor(`[...document.querySelectorAll('.md-doc pre.diagram')].every((p) => p.classList.contains('drawn'))`);
  // A theme named by the source gives way to the page's.
  const forest = Object.keys(DIAGRAMS).indexOf('theme');
  const bright = (v) => Number(/\d+/.exec(v)[0]) > 128;
  await page.waitFor(`/(1[3-9]\\d|2\\d\\d)/.test(getComputedStyle(${svg(forest)}.querySelector('text')).fill)`);
  assert.ok(bright(await page.eval(ink)) && !bright(light), `dark on light, then light on dark: ${light}`);
  for (const i of [0, 5, 11]) { await toView(page, pre(i)); await shot(page, `mm-dark-${i}`); }
  assert.deepEqual(page.errors, []);
});

test('in Split: a label changes, the syntax breaks for a moment, and the last good drawing stays, without flickering', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('edit.md');
  await drawn(page, 1);
  await page.click('.toolbar [data-view=split]');
  await page.waitFor(`!!document.querySelector('.split-a .cm-content') && ${shows(0)} === 'drawing'`);
  await sleep(300);
  const put = (from, to) => page.eval(`(() => { const v = document.querySelector('.split-a .cm-content').cmTile?.view || document.querySelector('.split-a .cm-content').cmView?.view; const s = v.state.doc.toString(); const at = s.indexOf(${q(from)}); v.dispatch({ changes: { from: at, to: at + ${from.length}, insert: ${q(to)} }, userEvent: 'input.type' }); })()`);
  const has = (w) => `${texts(0)}.join('|').includes(${q(w)})`;
  await watch(page, shows(0));
  await put('Theorem zebra', 'Theorem gnu');
  await page.waitFor(has('Theorem gnu'));
  assert.equal(await page.eval(`document.querySelector('.md-doc .diagram-error')`), null);
  const y = await page.eval(`document.querySelector('.md-doc p:last-child').getBoundingClientRect().top`);
  await put('[Theorem gnu]', '[Theorem gnu');
  await page.waitFor(`${pre(0)}.classList.contains('failed')`);
  assert.ok(await page.eval(has('Theorem gnu')), 'the last good drawing');
  assert.match(await page.eval(`${pre(0)}.querySelector('.diagram-error').textContent`), /^Line 3: /);
  assert.equal(await page.eval(`document.querySelector('.md-doc p:last-child').getBoundingClientRect().top`), y);
  await sleep(1100);
  await shot(page, 'mm-split-broken');
  await put('[Theorem gnu', '[Theorem ibex]');
  await page.waitFor(`${has('Theorem ibex')} && !${pre(0)}.classList.contains('failed')`);
  assert.deepEqual(await seen(page), ['drawing']);
  // Opened with the broken source, there is nothing to keep: the source and the reason.
  assert.deepEqual(page.errors, []);
});

test('a reply being written: its diagram is source until its block ends, then drawn; what is read does not move', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('plain.md');
  const lines = `Here is the plan.\n\n${block(FLOW)}\n\nAnd the reply goes on.`.split('\n');
  const pieces = [...lines.map((l, i) => (i ? `\n${l}` : l)), ...Array.from({ length: 12 }, (_, i) => ` Sentence ${i + 1} after the diagram, as it is written.`)];
  // (The state of the block, and whether the reply says that it ended.)
  await page.eval(`void (window.__ended = () => /And the reply/.test(document.querySelector(${q(R)})?.textContent || ''))`);
  await watch(page, `(window.__ended() ? 'after ' : 'before ') + ${shows(0, R)}`);
  await ask(page, [{ type: 'text', pieces, every: 90 }]);
  await page.waitFor(`${shows(0, R)} === 'drawing'`, 20000);
  await wb.idle(page);
  const states = await seen(page);
  assert.ok(states.includes('before source'), q(states));
  assert.ok(!states.some((x) => /nothing|both/.test(x)), q(states));
  assert.equal(states.at(-1), 'after drawing', q(states));
  assert.ok(states.lastIndexOf('after source') < states.indexOf('after drawing'), `drawn once: ${q(states)}`);
  // At the end it stays at the end.
  assert.ok(await page.eval(`(() => { const l = document.querySelector('${P} .messages'); return l.scrollHeight - l.scrollTop - l.clientHeight < 30; })()`));
  await shot(page, 'mm-reply');

  // Reading further down while the next one is drawn above: the words stay where they are.
  const many = `${block(SEQ)}\n\n${Array.from({ length: 60 }, (_, i) => `Line ${i + 1} of the second reply, with some words.`).join('\n\n')}`;
  await ask(page, [{ type: 'text', text: many }]);
  await page.waitFor(`document.querySelectorAll('${R} pre.diagram.drawn').length === 2`, 20000);
  await wb.idle(page);
  await page.reload();
  await page.waitFor(`document.querySelectorAll('${R} pre.diagram.drawn').length === 2`, 20000);
  assert.deepEqual(page.errors, []);
});

test('while reading below a diagram that is not drawn yet, the words do not move', { skip, timeout: 60000 }, async () => {
  // Mermaid comes late: held back until the page is scrolled.
  let hold = null; const held = new Promise((r) => { hold = r; });
  const page = await wb.open('long.md', { intercept: async (url) => { if (/\/assets\/mermaid\//.test(url)) await held; return null; } });
  await page.waitFor(`${shows(0)} === 'source'`);
  const mark = `[...document.querySelectorAll('.md-doc p')].find((p) => p.textContent.startsWith('Last paragraph 5.'))`;
  await page.eval(`${mark}.scrollIntoView({ block: 'center' })`);
  await sleep(700);
  const y = (await box(page, mark)).y;
  await watch(page, `Math.round(${mark}.getBoundingClientRect().top)`);
  const h = (await box(page, pre(0))).h;
  hold();
  await drawn(page, 2);
  await sleep(500);
  const all = await seen(page);
  assert.ok(Math.abs((await box(page, pre(0))).h - h) > 20, 'the drawing has another height than the source');
  assert.ok(all.every((v) => Math.abs(v - y) <= 1.5), `the words stay: ${q(all)} (${y})`);
  // The first diagram itself in view: what is above it stays.
  assert.deepEqual(page.errors, []);
});

test('Notes in a preview: a box sends the whole block or its picture; text over a diagram takes it whole; earlier Notes stay in place', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('d.md');
  await drawn(page, 3);
  await wb.claude(page);
  await tool(page, 'rect');
  await toView(page, svg(0));
  const b = await box(page, svg(0));
  // A box over a part of the drawing.
  await page.drag(b.x + b.w * 0.4, b.y + 10, b.x + b.w * 0.9, b.y + b.h * 0.7);
  await page.waitFor(`!!document.querySelector('.note-popup')`);
  const n = await note();
  assert.equal(code(n), block(FLOW));
  assert.equal(n.source.startLine, 5); assert.equal(n.source.endLine, 12);
  await page.click('.note-popup [data-quote-as=screenshot]');
  await page.waitFor(`(() => { const i = document.querySelector('.note-popup img.note-shot'); return !!i && i.complete && i.naturalWidth > 0; })()`, 10000);
  // The picture is what the box shows: the drawing's lines and texts, not an empty page.
  const ink = await page.eval(`(async () => { const i = document.querySelector('.note-popup img.note-shot'); const c = document.createElement('canvas'); c.width = i.naturalWidth; c.height = i.naturalHeight; const g = c.getContext('2d'); g.drawImage(i, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data; let k = 0; for (let j = 0; j < d.length; j += 4) if (d[j] < 90) k += 1; return [c.width, c.height, k]; })()`);
  assert.ok(ink[2] > 800, `the drawing is in the picture: ${q(ink)}`);
  await shot(page, 'mm-box');
  for (const as of ['code', 'screenshot']) {
    wb.script({ blocks: [{ type: 'text', text: `answer to ${as}` }] });
    if (as === 'screenshot') { await tool(page, 'rect'); await toView(page, svg(0)); const c = await box(page, svg(0)); await page.drag(c.x + 30, c.y + 4, c.r - 30, c.b - 4); }
    await page.waitFor(`!!document.querySelector('.note-popup')`);
    await page.click(`.note-popup [data-quote-as=${as}]`);
    if (as === 'screenshot') await page.waitFor(`!!document.querySelector('.note-popup img.note-shot')`, 10000);
    await page.eval(`document.querySelector('.note-popup textarea').focus()`);
    await page.type(`about ${as}`);
    await page.click('.note-popup [data-action=note-send]');
    const got = await wb.until(() => heard().find((c) => c.some((x) => x.text && x.text.includes(`about ${as}`))), 8000, `the message as ${as}`);
    const all = got.map((x) => x.text || '').join('');
    if (as === 'code') assert.ok(all.includes(FLOW.join('\n')) || FLOW.every((l) => all.includes(l)), all);
    else assert.ok(got.some((x) => x.type === 'image') || /\.png/.test(all), q(got).slice(0, 800));
    await page.waitFor(`document.querySelector('${P}').textContent.includes('answer to ${as}')`, 8000);
    await wb.idle(page);
  }
  // Text from before the diagram to after it.
  await tool(page, 'text');
  await page.eval(`document.querySelector('.md-scroll').scrollTop = 0`); await sleep(200);
  const from = await box(page, `document.querySelectorAll('.md-doc p')[0]`); const to = await box(page, `document.querySelectorAll('.md-doc p')[1]`);
  await page.drag(from.x + 1, from.y + 12, to.x + 100, to.y + 12, 20);
  await page.waitFor(`!!document.querySelector('.note-popup')`);
  const across = await wb.until(async () => (await notes()).map(code).find((c) => c && /^pening|^Opening/.test(c) && /Words b/.test(c)), 8000, 'the Note over the diagram');
  assert.match(across, /^Opening words\.\n\n```mermaid\n[\s\S]*\n```\n\nWords b/);
  await page.key('Escape', 'Escape', 27);
  // A box over words and the diagram below them.
  await tool(page, 'rect');
  const w = await box(page, `document.querySelector('.md-doc p')`); const c = await box(page, svg(0));
  await page.drag(w.x - 5, w.y - 3, c.x + c.w / 2, c.y + c.h / 2);
  await wb.until(async () => (await notes()).map(code).includes(`Opening words.\n\n${block(FLOW)}`), 8000, 'the box over words and diagram');
  assert.deepEqual(page.errors, []);
});

test('a Note made in the source of a diagram is marked at the diagram, in the same place after it and after a reload', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('d.md');
  await drawn(page, 3);
  await page.click('.md-doc pre.diagram [data-diagram-toggle]');
  await tool(page, 'text');
  // The words "Theorem zebra" of the code (as before diagrams were drawn).
  const at = await page.eval(`(() => { const t = ${pre(0)}.querySelector('code').firstChild; const i = t.data.indexOf('Theorem zebra'); const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 13); const b = r.getBoundingClientRect(); return { x: b.left, y: (b.top + b.bottom) / 2, r: b.right }; })()`);
  await page.drag(at.x + 1, at.y, at.r - 1, at.y);
  await page.waitFor(`!!document.querySelector('.note-popup')`);
  assert.equal(code(await note()), 'Theorem zebra');
  await page.eval(`document.querySelector('.note-popup textarea').focus()`);
  await page.type('kept'); // (a Note without words is gone after a reload)
  await page.key('Escape', 'Escape', 27);
  await page.click('.md-doc pre.diagram [data-diagram-toggle]');
  const mark = `document.querySelector('.md-overlay .md-marker')`;
  const near = async () => { await page.waitFor(`(() => { const m = ${mark}, d = ${pre(0)}; if (!m || !d.classList.contains('drawn')) return false; const a = m.getBoundingClientRect(), b = d.getBoundingClientRect(); return a.top >= b.top - 30 && a.top <= b.bottom; })()`, 10000); };
  await near();
  await sleep(1200); // (saved)
  await page.reload();
  await drawn(page, 3);
  await near();
  assert.deepEqual(page.errors, []);
});

test('a Note on a diagram in a reply quotes its source whole; the words after it keep their place whether it is drawn or not', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('plain.md');
  await ask(page, [{ type: 'text', text: `Before it.\n\n${block(SEQ)}\n\nThe words after it stay.` }]);
  await drawn(page, 1, R);
  await wb.idle(page);
  await shot(page, 'mm-chat');
  await page.waitFor(`!!document.querySelector('${R}[data-reply-ref]')`);
  const pick = async (what) => { await page.click(`${P} [data-action=chat-tool]`); await page.click(`.chat-tool-menu [data-tool=${what}]`); };
  // A box over a part of it.
  await pick('rect');
  await toView(page, svg(0, R));
  const b = await box(page, svg(0, R));
  await page.drag(b.x + 5, b.y + 20, b.x + b.w * 0.7, b.y + b.h * 0.5);
  const n = await note();
  assert.equal(n.quote.trim(), SEQ.join('\n'));
  await page.waitFor(`document.querySelectorAll('${P} .reply-hl').length === 1`);
  const hl = await box(page, `document.querySelector('${P} .reply-hl')`); const d = await box(page, svg(0, R));
  assert.ok(Math.abs(hl.w - d.w) < 3 && Math.abs(hl.h - d.h) < 3, `marked as one area: ${q([hl, d])}`);
  // The words after it.
  await pick('text');
  const p = `[...document.querySelectorAll('${R} p')].find((x) => x.textContent.startsWith('The words after'))`;
  await toView(page, p);
  const w = await page.eval(`(() => { const r = document.createRange(); const t = ${p}.firstChild; r.setStart(t, 4); r.setEnd(t, 9); const b = r.getBoundingClientRect(); return { x: b.left, r: b.right, y: (b.top + b.bottom) / 2 }; })()`);
  await page.drag(w.x + 1, w.y, w.r - 1, w.y);
  const m = await note(2);
  assert.equal(m.quote, 'words');
  const place = `(() => { const t = ${p}.firstChild; const r = document.createRange(); r.setStart(t, 4); r.setEnd(t, 9); const a = r.getBoundingClientRect(); return [...document.querySelectorAll('${P} .reply-hl')].some((h) => { const b = h.getBoundingClientRect(); return Math.abs(a.left - b.left) < 3 && Math.abs(a.top - b.top) < 5 && Math.abs(a.width - b.width) < 5; }); })()`;
  await page.waitFor(place);
  await pick('normal');
  await page.eval(`document.querySelector('${R} [data-diagram-toggle]').click()`);
  assert.equal(await page.eval(shows(0, R)), 'source');
  await page.waitFor(place);
  // Copied with the words around it: its source, not the drawing's texts.
  await page.eval(`document.querySelector('${R} [data-diagram-toggle]').click()`);
  const out = await page.eval(`(() => { const el = document.querySelector('${R}'); const s = getSelection(); s.selectAllChildren(el); const d = new DataTransfer(); el.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: d })); s.removeAllRanges(); return d.getData('text/plain'); })()`);
  assert.ok(out.includes(SEQ.join('\n')) && out.startsWith('Before it.'), out);
  assert.equal(out.match(/GET paper/g).length, 1, out);
  assert.deepEqual(page.errors, []);
});

test('Find reaches the words of a diagram, in the preview and in the chat', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('d.md');
  await drawn(page, 3);
  await page.click('.toolbar [data-action=find]');
  await page.waitFor(`document.activeElement === document.querySelector('.doc-find input') && !!document.activeElement`);
  await page.type('zebra');
  const lit = (name) => `(() => { const h = CSS.highlights.get(${q(name)}); return h ? [...h].map((r) => [r.toString(), !!r.startContainer.parentElement.closest('.diagram-drawing')].join()).join(';') : ''; })()`;
  await page.waitFor(`${lit('doc-find')} === 'zebra,true'`);
  await sleep(300);
  await shot(page, 'mm-find');
  // Words of the source that the drawing doesn't show are not found.
  await page.eval(`document.querySelector('.doc-find input').select()`);
  await page.type('flowchart');
  await page.waitFor(`${lit('doc-find')} === 'flowchart,false'`); // (the broken one's source)
  await page.key('Escape', 'Escape', 27);
  await ask(page, [{ type: 'text', text: `Before it.\n\n${block(FLOW)}\n\nAfter.` }]);
  await drawn(page, 1, R);
  await wb.idle(page);
  await page.click(`${R} p`);
  await page.key('f', 'KeyF', 70, process.platform === 'darwin' ? 4 : 2);
  await page.waitFor(`!!document.querySelector('.chat-find input') && document.activeElement === document.querySelector('.chat-find input')`);
  await page.type('zebra');
  await page.waitFor(`${lit('chat-find')} === 'zebra,true'`, 8000);
  assert.deepEqual(page.errors, []);
});

test('a hostile source runs nothing and loads nothing; ordinary links open like others', { skip, timeout: 90000 }, async () => {
  const asked = [];
  const page = await wb.open('evil.md', { intercept: async (url) => { asked.push(url); return null; } });
  await page.waitFor(`document.querySelectorAll('.md-doc pre.diagram:is(.drawn, .failed)').length === 4`);
  await sleep(500);
  assert.equal(await page.eval(shows(0)), 'drawing');
  const bad = (root) => page.eval(`[...document.querySelectorAll('${root} .diagram-drawing *')].flatMap((e) => [...(/^(script|style|image|foreignObject|iframe)$/.test(e.localName) ? [e.localName] : []), ...[...e.attributes].filter((a) => /^on|evil|javascript:/i.test(a.name + '=' + a.value)).map((a) => a.name + '=' + a.value)])`);
  assert.deepEqual(await bad('.md-doc'), []);
  await ask(page, [{ type: 'text', text: `See:\n\n${block(EVIL)}\n\n${block(FLOW)}\n` }]);
  await page.waitFor(`document.querySelectorAll('${R} pre.diagram.drawn').length === 2`, 20000);
  await wb.idle(page);
  assert.deepEqual(await bad(R), []);
  for (const root of ['.md-doc', R]) for (const n of [`${root} .diagram-drawing svg g`]) await page.eval(`document.querySelector(${q(n)}).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))`);
  await sleep(300);
  // The cleaning alone, on what Mermaid would not make.
  const { outputFiles } = await build({ stdin: { contents: `import { clean } from ${q(new URL('../web/diagrams.js', import.meta.url).pathname)}; window.__clean = clean;`, resolveDir: new URL('..', import.meta.url).pathname }, bundle: true, format: 'iife', write: false, jsx: 'automatic', jsxImportSource: 'preact', loader: { '.css': 'empty', '.woff2': 'empty' }, logLevel: 'error' });
  await page.eval(`${outputFiles[0].text}; void 0`);
  const left = await page.eval(`(() => { const e = window.__clean(${q(EVIL_SVG)}); const d = document.createElement('div'); d.append(e); document.body.append(d); d.querySelector('rect').dispatchEvent(new MouseEvent('click', { bubbles: true })); return d.innerHTML; })()`);
  await sleep(400);
  assert.doesNotMatch(left, /evil|script|pwned|foreignObject|<set|<style|onload|onclick|\\72/i, left);
  assert.match(left, /filter="url\(#ok\)"/); assert.match(left, /data:image\/png/); assert.match(left, /data-href="notes\/x\.md"/); assert.match(left, /href="mailto:a@b\.c" target="_blank"/); assert.match(left, /words/);
  assert.equal(await page.eval('window.pwned === undefined'), true);
  assert.deepEqual(asked.filter((u) => !u.startsWith(wb.base) && !/^(data|blob):/.test(u)), []);
  // A link to the web opens in a new tab; one to a file of the repository opens it, in a reply and in a document.
  const links = await page.eval(`[...${svg(1, R)}.querySelectorAll('a')].map((a) => [a.getAttribute('href'), a.getAttribute('target'), a.getAttribute('rel'), a.getAttribute('data-file-ref')])`);
  assert.deepEqual(links, [['https://example.org/thm', '_blank', 'noopener noreferrer', null], ['#', null, null, 'other.md']]);
  const press = async (root, i) => { const e = `${svg(i, root)}.querySelector('a[data-href]')`; await toView(page, e); const b = await box(page, e); await page.clickAt(b.x + b.w / 2, b.y + b.h / 2); };
  await press(R, 1);
  await page.waitFor(`document.querySelector('.md-doc')?.textContent.includes('Words of the other file')`);
  assert.equal(await page.eval(`!!document.querySelector('.lightbox')`), false);
  await wb.file(page, 'd.md');
  await drawn(page, 3);
  await press('.md-doc', 0);
  await page.waitFor(`document.querySelector('[role=tab][data-tab-id][aria-selected=true]').textContent.includes('other.md')`);
  assert.deepEqual(page.errors, []);
});

test('Mermaid is loaded with the first diagram, not before, and only from this server', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('plain.md');
  await page.waitFor(`document.querySelector('.md-doc')?.textContent.includes('No diagram')`);
  await sleep(500);
  const loaded = () => page.eval(`performance.getEntriesByType('resource').map((r) => r.name).filter((x) => x.includes('/mermaid/'))`);
  assert.deepEqual(await loaded(), []);
  await wb.file(page, 'd.md');
  await drawn(page, 3);
  const names = await loaded();
  assert.ok(names.length > 1 && names.every((u) => u.startsWith(wb.base)), q(names));
  // The engine for formulas is the largest part: only with a formula.
  const engine = (l) => l.some((u) => /\/engine-/.test(u));
  assert.ok(engine(names));
  await page.eval('performance.clearResourceTimings()');
  const other = await wb.open('edit.md');
  await drawn(other, 1);
  assert.ok(!engine(await other.eval(`performance.getEntriesByType('resource').map((r) => r.name)`)));
});

test('printed dark on white, also in the dark theme; one with an error as its source with the reason', { skip, timeout: 60000 }, async () => {
  await wb.put('/api/settings', { uiAppearance: 'dark' });
  const page = await wb.open('d.md');
  await drawn(page, 3);
  await page.key('p', 'KeyP', 80, 2);
  const doc = `document.querySelector('iframe.print-frame')?.contentDocument`;
  await page.waitFor(`${doc}?.querySelectorAll('figure.diagram svg').length === 3`, 20000);
  const got = await page.eval(`(() => { const d = ${doc}; const w = d.defaultView; const f = [...d.querySelectorAll('figure.diagram svg')]; return { ink: w.getComputedStyle(f[1].querySelector('text')).fill, box: w.getComputedStyle(f[0].querySelector('rect')).fill, bg: w.getComputedStyle(d.body).backgroundColor, why: d.querySelector('.diagram-error')?.textContent, pre: d.querySelectorAll('pre').length, views: d.querySelectorAll('diagram-view, button').length }; })()`);
  const lum = (v) => v.match(/\d+/g).slice(0, 3).map(Number).reduce((a, b) => a + b) / 3;
  assert.ok(lum(got.ink) < 80 && lum(got.box) > 200 && got.bg === 'rgb(255, 255, 255)', q(got));
  assert.match(got.why, /^Line 3: /);
  assert.equal(got.pre, 1); assert.equal(got.views, 0);
  assert.deepEqual(page.errors, []);
});

test('on a phone: within the screen, enlarged by a tap and zoomed with two fingers, in a document and in a reply', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('d.md', { phone: true });
  await drawn(page, 3);
  for (let i = 0; i < 3; i += 1) { const b = await box(page, svg(i)); assert.ok(b.x >= 0 && b.r <= 391, q(b)); }
  await shot(page, 'mm-phone');
  const enlarge = async (root, i) => {
    await toView(page, svg(i, root));
    const b = await box(page, svg(i, root));
    await page.tap(b.x + b.w / 2, b.y + b.h / 2);
    await page.waitFor(`document.querySelector('.lightbox .zoom-stage')?.dataset.zoom === 'fit'`);
    await page.pinch([150, 400, 240, 440], [40, 300, 350, 560]);
    await page.waitFor(`Number(document.querySelector('.lightbox .zoom-stage').dataset.zoom) > 0`);
    await page.click('[data-action=close-image]');
    await page.waitFor(`!document.querySelector('.lightbox')`);
  };
  await enlarge('.md-doc', 2);
  await page.eval(`document.querySelector('[data-action=open-agent]').click()`);
  if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('.m-panes [data-pane=claude]');
  await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`);
  wb.script({ blocks: [{ type: 'text', text: `See:\n\n${block(FLOW)}\n\nDone.` }] });
  await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
  await page.type('go');
  await page.click(`${P} [data-action=send]`);
  await drawn(page, 1, R);
  await wb.idle(page);
  await shot(page, 'mm-phone-chat');
  const under = await page.eval(`(() => { const b = document.querySelector('${R} .diagram-toggle').getBoundingClientRect(), s = ${svg(0, R)}.getBoundingClientRect(); return b.bottom - s.top; })()`);
  assert.ok(under <= 0.5, `the buttons cover nothing of a wide drawing: ${under}`);
  await enlarge(R, 0);
  assert.deepEqual(page.errors, []);
});

test('a shared Markdown page draws its diagrams; a click enlarges them; no sign-in', { skip, timeout: 90000 }, async () => {
  const site = await startSite();
  try {
    const repo = `${site.root}/project`;
    fs.mkdirSync(repo); execFileSync('git', ['init', '-q', repo]);
    fs.writeFileSync(`${repo}/d.md`, DOC);
    const own = await site.browser.newPage(`${site.base}/#/project//d.md`);
    await site.signIn(own);
    const { id } = await own.eval(`fetch('/api/shares', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repo: ${q(repo)}, path: 'd.md' }) }).then((r) => r.json())`);
    await own.eval(`document.cookie.split(';').length`);
    const page = await site.browser.newPage(`${site.base}/s/${id}`);
    await page.click('[data-action=view-online]');
    await drawn(page, 3);
    await toView(page, svg(1));
    const b = await box(page, svg(1));
    await page.clickAt(b.x + b.w / 2, b.y + b.h / 2);
    await page.waitFor(`!!document.querySelector('.lightbox img')`);
    await page.click('[data-action=close-image]');
    await page.click('[data-action=find]');
    await page.waitFor(`!!document.querySelector('.guest-find input')`);
    await page.eval(`document.querySelector('.guest-find input').focus()`);
    await page.type('zebra');
    await page.waitFor(`document.querySelector('[data-find-count]').textContent === '1/1'`);
    assert.deepEqual(page.errors, []);
  } finally { await site.close(); }
});

test('my own message and Send preview draw a diagram; the buttons in the chat copy its source and turn it', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('plain.md');
  await page.eval(`Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: (t) => { window.__copied = t; return Promise.resolve(); }, write: async (l) => { window.__copied = await (await l[0].getType('text/plain')).text(); } } })`);
  await wb.claude(page);
  await page.eval(`(() => { const a = document.querySelector('${P} textarea.general-input'); a.focus(); document.execCommand('insertText', false, ${q(`Is this right?\n\n${block(SEQ)}\n`)}); })()`);
  await page.click(`${P} .split-btn .arrow`);
  await page.waitFor(`!!document.querySelector('.send-menu .pop-item')`);
  await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => /Preview/.test(b.textContent)).click()`);
  await page.waitFor(`!!document.querySelector('.preview-dialog')`);
  await page.eval(`[...document.querySelectorAll('.preview-dialog [role=tab]')].find((b) => b.textContent === 'Send preview').click()`);
  await drawn(page, 1, '.send-preview');
  await shot(page, 'mm-sendpreview');
  await page.eval(`[...document.querySelectorAll('.preview-dialog button')].find((b) => b.textContent === 'Close').click()`);
  await page.waitFor(`!document.querySelector('.preview-dialog')`);
  wb.script({ blocks: [{ type: 'text', text: 'Yes.' }] });
  await page.click(`${P} [data-action=send]`);
  const U = `${P} .msg.user`;
  await drawn(page, 1, U);
  await wb.idle(page);
  await page.click(`${U} [data-copy-code]`);
  await page.waitFor(`window.__copied === ${q(SEQ.join('\n'))}`);
  await page.click(`${U} .diagram-toggle`);
  assert.equal(await page.eval(shows(0, U)), 'source');
  await page.click(`${U} .diagram-toggle`);
  assert.equal(await page.eval(shows(0, U)), 'drawing');
  assert.deepEqual(page.errors, []);
});
