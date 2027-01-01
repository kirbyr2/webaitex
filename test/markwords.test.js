// The words that the links of a reply quote (update46, item 7): reading the
// links, finding the words in a TeX or a Markdown file, finding them again in
// the PDF's signs, and where the bubbles and an open explanation stand.
// Nothing here needs TeX or a browser; docmarks.test.js has the whole way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { texGlyphs } from '../shared/texglyphs.js';
import { findWords, mdGlyphs } from '../shared/markwords.js';
import { findPassage, pairs } from '../shared/align.js';
import { parseDefinitions } from '../shared/texdisplay.js';
import { markLinksIn, quotingLinks, splitLabel } from '../web/marklinks.js';
import { placeBubbles, placeExplanation } from '../web/markbubbles.js';
import { renderMarkdown } from '../web/markdown.js';
import { besideText, locate } from '../web/pdf/marking.js';

const inTex = (text, words, opts = {}) => { const defs = opts.defs || []; const g = texGlyphs(text, { defs }); const r = findWords(text, g, words, { tex: true, ...opts }); return r.missing || { s: r.s, text: text.slice(r.s, r.e), signs: g.c.slice(r.a, r.b), memory: r.memory }; };
const inMd = (text, words, opts = {}) => { const r = findWords(text, mdGlyphs(text), words, opts); return r.missing || { s: r.s, text: text.slice(r.s, r.e), memory: r.memory }; };
const lineOf = (text, s) => text.slice(0, s).split('\n').length;

test('links that quote words: formulas, brackets, backslashes and quotation marks in them; code and web addresses aren\'t any', () => {
  const read = (s) => markLinksIn(s).map((l) => [l.label, l.target, l.words]);
  assert.deepEqual(read('1. [uses compactness: a subsequence](<sections/intro.tex:120> "compactly embedded") and [b](a.tex:3)'), [['uses compactness: a subsequence', 'sections/intro.tex:120', 'compactly embedded']]);
  assert.deepEqual(read('[on $[0,\\varepsilon)$: $x\\in[0,1)$ holds](main.tex:5 "C_\\varepsilon\\|f\\|^2")'), [['on $[0,\\varepsilon)$: $x\\in[0,1)$ holds', 'main.tex:5', 'C_\\varepsilon\\|f\\|^2']]);
  assert.deepEqual(read('[a \\[x\\] b: $$\\int_{[0,1]} f$$](<my notes.md:2-4> "**bold** words")'), [['a \\[x\\] b: $$\\int_{[0,1]} f$$', 'my notes.md:2-4', '**bold** words']]);
  assert.deepEqual(read('`[a](b.tex:1 "c")`\n\n```\n[a](b.tex:1 "c")\n```\n\n![a](b.png "c")'), []);
  assert.deepEqual(read('[says](<a.tex:1> "the \\"good\\" case")').map((x) => x[2]), ['the \\"good\\" case']);
  assert.deepEqual(read('[two\nlines: of a label](<a.tex:1> "w")').map((x) => x[0]), ['two lines: of a label']);
  assert.deepEqual(quotingLinks('[w](https://x.org "title") [a](a.tex:1 "b") [c](b.md:2 "d")').map((l) => l.k), [null, 0, 1]);
  // A reply that isn't finished.
  assert.deepEqual(read('[uses](<a.tex:1> "comp'), []);
  assert.deepEqual(read('[uses compact'), []);
});

test('a label: the link before the first colon, the explanation after it', () => {
  const cut = (s) => { const r = splitLabel(s); return [r.link, r.colon, r.note]; };
  assert.deepEqual(cut('uses compactness: the domain: bounded'), ['uses compactness', ':', 'the domain: bounded']);
  assert.deepEqual(cut('用紧性：区域有界'), ['用紧性', '：', '区域有界']);
  assert.deepEqual(cut('uses compactness'), ['uses compactness', '', '']);
  assert.deepEqual(cut('the map $f: X\\to Y$'), ['the map $f: X\\to Y$', '', '']);
  assert.deepEqual(cut('the map $f: X\\to Y$: it is open'), ['the map $f: X\\to Y$', ':', 'it is open']);
  assert.deepEqual(cut('by \\ref{thm:main}: done'), ['by \\ref{thm:main}', ':', 'done']);
  assert.deepEqual(cut('`a:b` is set: now'), ['`a:b` is set', ':', 'now']);
  assert.deepEqual(cut('estimate:$$x^2$$'), ['estimate', ':', '$$x^2$$']);
  assert.deepEqual(cut('nothing follows:'), ['nothing follows', '', '']);
  assert.deepEqual(cut('**bold: too**'), ['**bold**', ':', '**too**']);
  // The colon in a file's place isn't one.
  assert.deepEqual(cut('sections/proof.tex:10-13'), ['sections/proof.tex:10-13', '', '']);
  assert.deepEqual(cut('by proof.tex:10: it is closed'), ['by proof.tex:10', ':', 'it is closed']);
});

test('the chat\'s links: a file\'s place as the label shows the file\'s name; paths, references and formulas in a label are no links of their own', () => {
  const html = (s) => renderMarkdown(s).replace(/\n/g, '');
  const links = (s) => [...html(s).matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/g)].map((m) => [/data-mark="(\d+)"/.exec(m[1])?.[1] ?? null, m[2].includes('<a') ? 'a link in a link' : m[2].replace(/<[^>]*>/g, '')]);
  assert.deepEqual(links('([sections/proof.tex:10-13](<sections/proof.tex:10-13> "m=\\inf")) and [`proof.tex:7`](<sections/proof.tex:7> "x")'), [['0', 'proof.tex'], ['1', 'proof.tex']]);
  assert.ok(!html('[sections/proof.tex:10-13](<sections/proof.tex:10-13> "m")').includes('mark-note'));
  assert.deepEqual(links('[by sections/a.tex: closed](<sections/a.tex:1> "m")'), [['0', 'by sections/a.tex']]);
  assert.deepEqual(links('the [proof of Theorem~\\ref{thm:main}](<sections/proof.tex:9-39>)'), [[null, 'proof of Theorem&nbsp;thm:main']]);
  for (const s of ['[on $x^2$](<a.tex:3>)', '[on $x^2$](https://x.org)', '[on $x^2$: $y$ holds](<a.tex:3> "x")', '[see `b.tex:3`](<a.tex:3>)']) { const r = html(s); assert.ok(!r.includes('\u0000') && !/<a\b(?:(?!<\/a>)[\s\S])*<a\b/.test(r), r); }
  assert.equal(html('a\nb $x$\nc [d: e](<a.tex:3> "x") f').replace(/<[^>]*>/g, ' ').includes('object'), false);
  assert.equal(html('a\nb\n**c**'), '<p>a<br>b<br><strong>c</strong></p>');
  // Steps with an empty line between them keep their numbers.
  assert.deepEqual([...html('1. a\n\n2. b\n3. c\n\n4. d').matchAll(/<ol[^>]*>/g)].map((m) => m[0]), ['<ol>', '<ol start="2">', '<ol start="4">']);
});

test('the same words several times: the ones in the link\'s lines; the nearest when they moved a little; unclear when nothing tells', () => {
  const t = ['a', 'the same words here', 'then the same words again', 'and the same words at last', 'x', ...Array(40).fill('filler'), 'twice on a line, twice'].join('\n');
  assert.equal(lineOf(t, inTex(t, 'the same words', { from: 3 }).s), 3);
  assert.equal(lineOf(t, inMd(t, 'the same words', { from: 3 }).s), 3);
  assert.equal(inTex(t, 'the same words', { from: 2, to: 4 }), 'unclear');
  assert.equal(inTex(t, 'the same words', { from: 5 }), 'unclear');
  assert.equal(inTex(t, 'twice', { from: 46 }), 'unclear');
  assert.equal(inTex(t, 'the same words'), 'unclear');
  assert.equal(inTex(t, 'not there at all', { from: 3 }), 'none');
  const far = ['the same words', ...Array(60).fill('filler'), 'the same words', 'end'].join('\n');
  assert.equal(lineOf(far, inTex(far, 'the same words', { from: 59 }).s), 62);
  assert.equal(inTex(far, 'the same words', { from: 31 }), 'unclear');
});

test('once found, what stands around the words tells which ones they were', () => {
  const t = ['One reason is that the same words occur.', 'Two reasons are that the same words occur.', 'Three reasons say that the same words occur.'].join('\n');
  for (const find of [inTex, inMd]) {
    const { memory } = find(t, 'the same words', { from: 2 });
    // Lines put above, the first occurrence deleted: still the second one.
    const later = ['New.', 'Lines.', 'More lines that the same words open.', 'One reason is that they occur.', 'Two reasons are that the same words occur.', 'Three reasons say that the same words occur.'].join('\n');
    assert.equal(lineOf(later, find(later, 'the same words', { from: 2, memory }).s), 5);
    // The sentence moved between others.
    const moved = ['Two reasons are that the same words occur.', 'Quite another text stands here now.', 'One reason is that the same words occur.'].join('\n');
    assert.equal(lineOf(moved, find(moved, 'the same words', { from: 2, memory }).s), 1);
    // Its own sentence is gone: none of the others is taken.
    const gone = [t.split('\n')[0], t.split('\n')[2]].join('\n');
    assert.equal(typeof find(gone, 'the same words', { from: 2, memory }), 'string');
  }
});

test('words as they are written and as they read: formulas, macros, comments, commands, lines, whole words', () => {
  const defs = parseDefinitions('\\newcommand{\\eps}{\\varepsilon}\\newcommand{\\norm}[1]{\\|#1\\|}');
  const t = ['% uses compactness in a comment', 'It uses', '  compactness, and \\emph{really} $C_\\eps\\norm{f}^2$ is small~enough.', 'A summable sum of \\alphabet and $\\alpha$.', '\\[ \\int_0^1 f\\,dx \\le 1 \\]', 'He says "so" and ``quotes\'\'.'].join('\n');
  const at = (words, opts) => inTex(t, words, { defs, ...opts });
  assert.deepEqual([lineOf(t, at('uses compactness').s), at('uses compactness').signs], [2, 'usescompactness']);
  assert.equal(at('C_\\eps\\norm{f}^2').text, 'C_\\eps\\norm{f}^2');
  assert.equal(at('$C_\\eps\\norm{f}^2$').signs, at('C_\\eps\\norm{f}^2').signs);
  // As it reads, without the paper's macros, or with a command left out.
  assert.equal(at('C_\\varepsilon\\|f\\|^2').signs, at('C_\\eps\\norm{f}^2').signs);
  assert.equal(at('and really').text.includes('really'), true);
  assert.equal(at('small enough').text, 'small~enough');
  assert.equal(at('sum').s, t.indexOf('sum of'));
  assert.equal(at('\\alpha').s, t.indexOf('\\alpha$'));
  assert.equal(at('\\int_0^1 f').text, '\\int_0^1 f');
  // Backslashes and quotation marks escaped for the link.
  assert.equal(at('C_\\\\eps\\\\norm{f}^2').text, 'C_\\eps\\norm{f}^2');
  assert.equal(at('says \\"so\\"').text, 'says "so"');
  // A letter that the text before has thousands of times: the one in the formula on the link's line.
  const long = `${Array(700).fill('ee ee ee ee ee ee ee').join('\n')}\nthen $e$ stands\n${Array(700).fill('ee ee ee ee ee ee ee').join('\n')}`;
  assert.equal(inTex(long, 'e', { from: 701 }).s, long.indexOf('$e$') + 1);
});

test('words of a Markdown file: bold ones, a link\'s label, formulas, over two lines of a quotation', () => {
  const t = ['# A head', '', 'Some **bold words** and a [label of a link](https://x.org/label) here.', '', 'With $a^2+b^2$ in it.', '', '> a quoted', '> sentence', '', '连续的中文也能找到。'].join('\n');
  assert.equal(inMd(t, 'bold words').text, 'bold words');
  assert.equal(inMd(t, '**bold words**').text, '**bold words**');
  assert.equal(inMd(t, 'Some bold words and').text, 'Some **bold words** and');
  assert.equal(inMd(t, 'label of a link').text, 'label of a link');
  assert.equal(inMd(t, '$a^2+b^2$').text, '$a^2+b^2$');
  assert.equal(inMd(t, 'quoted sentence').text, 'quoted\n> sentence');
  assert.equal(inMd(t, '中文').text, '中文');
  assert.equal(inMd(t, 'x.org'), 'none');
});

test('a passage in another row of signs: found with a change beside it, not when it is gone or can\'t be told from another', () => {
  const near = 'thefirstpartofthetextspeaksofaboundeddomainandthesecondoneofaconvexset';
  const a = near.indexOf('bounded');
  const at = (P, opts) => { const r = findPassage(near, a, a + 7, P, opts); return r && P.slice(r.from, r.to); };
  assert.equal(at(`12headline${near}13foot`), 'bounded');
  assert.equal(at(near.replace('first', 'very1st').replace('convex', 'closed')), 'bounded');
  assert.equal(at(near.replace('bounded', '')), null);
  assert.equal(at(near.replace('bounded', 'large')), null);
  assert.equal(at(`${near}${near}`), null);
  assert.equal(at(''), null);
  assert.deepEqual(pairs('abc', 'xabyc', 1, 5), [[0, 1], [1, 2], [2, 4]]);
});

/** Pages of a PDF set in rows of equally wide signs, as pageGlyphs() gives them. */
const WIDE = 5;
function pages(...list) {
  return list.map((rows) => {
    const p = { c: '', x: [], y: [], w: [], size: [], view: { w: 600, h: 800 } };
    rows.forEach((row, n) => { [...row].forEach((c, i) => { if (c === ' ') return; p.c += c; p.x.push(100 + i * WIDE); p.y.push(100 + n * 14); p.w.push(WIDE); p.size.push(10); }); });
    return p;
  });
}
async function mark(tex, words, sheets, { pages: hints = [], slides = null, from = null } = {}) {
  const g = texGlyphs(tex); const f = findWords(tex, g, words, { tex: true, from });
  const s = Math.max(0, f.a - 300);
  const near = g.c.slice(s, f.b + 300);
  const core = g.c.slice(f.a, f.b);
  const others = [];
  for (let i = near.indexOf(core); i >= 0; i = near.indexOf(core, i + 1)) if (i !== f.a - s) others.push([i, i + core.length]);
  const r = await locate({ near, a: f.a - s, b: f.b - s, others, whole: null, displays: [], pages: hints }, sheets.length, async (n) => sheets[n - 1], slides);
  return r && r.map((m) => m.rows.map((q) => [q.page, Math.round((q.x - 100) / WIDE), Math.round(q.w / WIDE), Math.round((q.bottom - 100) / 14)]));
}

test('in the PDF: over two lines, over two pages, on a page SyncTeX didn\'t name; a word that became another one isn\'t marked', async () => {
  const text = 'We begin with a statement that speaks of a bounded domain and go on with others of its kind, which nobody has to read but which fill a page.';
  const sheet = pages(['We begin with a statement that speaks of a bounded', 'domain and go on with others of its kind, which', 'nobody has to read but which fill a page.']);
  assert.deepEqual(await mark(text, 'bounded domain', sheet, { pages: [1] }), [[[1, 43, 7, 0], [1, 0, 6, 1]]]);
  assert.deepEqual(await mark(text, 'of its kind', sheet, { pages: [1] }), [[[1, 29, 11, 1]]]);
  const empty = ['Nothing of all this stands on these pages, they only', 'come before the one that is meant.'];
  assert.deepEqual(await mark(text, 'of its kind', [...pages(empty, empty, empty, empty), ...sheet], { pages: [2] }), [[[5, 29, 11, 1]]]);
  const two = pages(['12 a headline', 'We begin with a statement that speaks of a bounded'], ['13 a headline', 'domain and go on with others of its kind, which', 'nobody has to read but which fill a page.']);
  assert.deepEqual(await mark(text, 'bounded domain', two, { pages: [1] }), [[[1, 43, 7, 1], [2, 0, 6, 1]]]);
  // The PDF is older than the source.
  const older = pages(['We begin with a statement that speaks of a smooth', 'domain and go on with others of its kind, which', 'nobody has to read but which fill a page.']);
  assert.equal(await mark(text, 'bounded', older, { pages: [1] }), null);
  assert.equal(await mark(text, 'bounded domain', older, { pages: [1] }), null);
  const more = 'One sentence of text. More filler stands in this line. Another sentence of the text.';
  assert.equal(await mark(more, 'More filler', pages(['One sentence of text. Grown filler stands in this', 'line. Another sentence of the text.']), { pages: [1] }), null);
});

test('in a presentation every step of a slide that shows the words has them marked; the same words on another slide are another place', async () => {
  const tex = '\\begin{frame} First a compact set is given and nothing else. \\pause Then the compact set is covered by balls. \\end{frame}\n\\begin{frame} On another slide a compact set is closed. \\end{frame}';
  const one = ['First a compact set is given and nothing else.'];
  const sheets = pages(one, [...one, 'Then the compact set is covered by balls.'], ['On another slide a compact set is closed.']);
  const slides = [[1, 2], [3, 3]];
  assert.deepEqual(await mark(tex, 'a compact set is given', sheets, { pages: [2], slides }), [[[1, 6, 22, 0]], [[2, 6, 22, 0]]]);
  assert.deepEqual(await mark(tex, 'the compact set', sheets, { pages: [2], slides }), [[[2, 5, 15, 1]]]);
  assert.deepEqual(await mark(tex, 'a compact set is closed', sheets, { pages: [3], slides }), [[[3, 17, 23, 0]]]);
});

test('bubbles stand in the right margin, for the left one of two columns in the left one', () => {
  const line = 'The words of a line that is as long as others are.';
  const [single] = pages(Array(20).fill(line));
  assert.deepEqual(besideText(single, { x: 110, w: 30 }), { side: 'right', x: 100 + line.length * WIDE });
  const [both] = pages(Array(20).fill(`${'The words of a column as long as 36.'.padEnd(44)}${'The words of a column as long as 36.'}`));
  assert.equal(besideText(both, { x: 110, w: 30 }).side, 'left');
  assert.equal(besideText(both, { x: 380, w: 30 }).side, 'right');
});

test('bubbles of one line stand side by side, in the order of their words, and beside a Note\'s number', () => {
  const size = 20;
  const apart = (list) => list.every((a, i) => list.every((b, j) => i === j || Math.abs(a.x - b.x) >= size || Math.abs(a.y - b.y) >= size));
  const row = (n, y = 100) => Array.from({ length: n }, (_, i) => ({ id: i, x: 500, y: y + (i % 2), side: 'right', at: 100 - i }));
  const two = placeBubbles(row(2), { size });
  assert.deepEqual([two.get(1).x, two.get(0).x > two.get(1).x + size], [500, true]);
  const note = { x: 498, y: 98, w: 22, h: 22 };
  for (const opts of [{ size }, { size, max: 530 }, { size, max: 500 }, { size, taken: [note] }, { size, max: 505, taken: [note] }]) {
    const all = [...placeBubbles(row(6), opts).values()];
    assert.ok(apart(all), JSON.stringify(opts));
    assert.ok(all.every((p) => p.x <= (opts.max ?? Infinity)));
    if (opts.taken) assert.ok(all.every((p) => p.x >= note.x + note.w || p.x + size <= note.x || p.y >= note.y + note.h || p.y + size <= note.y));
  }
  const left = placeBubbles(row(2).map((b) => ({ ...b, side: 'left' })), { size });
  assert.ok(left.get(0).x < left.get(1).x);
});

test('an open explanation stands below its lines, else above, else where there is more room; they stay visible', () => {
  const area = { left: 0, top: 50, right: 600, bottom: 650 };
  const place = (top, height, width = 300, opts = {}) => placeExplanation({ area, keep: { top, bottom: top + 30 }, across: { left: 540, right: 560 }, width, height, ...opts });
  assert.deepEqual([place(100, 200).side, place(100, 200).y], ['below', 138]);
  assert.deepEqual([place(560, 200).side, place(560, 200).y + 200], ['above', 552]);
  const long = place(200, 2000);
  assert.deepEqual([long.side, long.y + long.max <= 650], ['below', true]);
  const other = place(500, 2000);
  assert.deepEqual([other.side, other.y >= 50, other.y + other.max <= 500], ['above', true, true]);
  for (const p of [place(100, 200), place(100, 200, 580), place(100, 200, 300, { side: 'left', across: { left: 10, right: 30 } })]) assert.ok(p.x >= 0 && p.x + 300 <= 600, JSON.stringify(p));
});
