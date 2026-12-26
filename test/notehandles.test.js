// The handles on Notes on text selected in a Markdown preview and on agent
// replies (update39 §8): what is quoted at first, what a drag, the keyboard
// and Reset make of it, and that the highlight, the lines or the reference,
// the card and what is sent all follow.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, q, sleep } from './fixtures/workbench.mjs';
import { alignMarkdown, markdownSyntax, selectedSource, sourceBlock } from '../shared/mdquote.js';
import { noteQuoteChoices, noteQuoteAs } from '../shared/draftmodel.js';

/** Places of `shown` (plain text; ⟨…⟩: a formula with that source; ¶n: a block on line n) in `text`. */
function placed(text, shown) {
  const items = [];
  for (const m of shown.matchAll(/⟨([^⟩]*)⟩|¶(\d+)|(\S)/g)) items.push(m[1] != null ? { tex: m[1] } : m[2] ? { line: Number(m[2]) } : { ch: m[3] });
  return alignMarkdown(text, items).filter((_, i) => items[i].line == null).map((p) => p && text.slice(...p));
}

test('every shown character has its place in the source, whatever the markup between; after a letter that isn’t there nothing has one until the next block', () => {
  assert.deepEqual(placed('See **a b** and [c](d.md).', '¶1See a b and c.').join('|'), 'S|e|e|a|b|a|n|d|c|.');
  const text = '> - x $a|b$ *y*, `a*b` \\*z\\*\n\n| q | **r** |\n|---|---|\n| s | t |\n\n$5 or $6 <b>u</b>';
  assert.deepEqual(placed(text, '¶1x⟨$a|b$⟩y,a*b*z*¶3qr¶5st¶7$5or$6<b>u</b>'), ['x', '$a|b$', 'y', ',', 'a', '*', 'b', '*', 'z', '*', 'q', 'r', 's', 't', ...'$5or$6<b>u</b>']);
  assert.deepEqual(placed('one two\n\nthree', '¶1oneXtwo¶3three'), ['o', 'n', 'e', null, null, null, null, 't', 'h', 'r', 'e', 'e']);
  assert.deepEqual(placed('see \\ref{eq:1} end', '¶1see⟨\\ref{eq:1}⟩end'), ['s', 'e', 'e', '\\ref{eq:1}', 'e', 'n', 'd']);
});

test('at first exactly the selection: part of a bold phrase, a label or code; whole when entered from outside; a formula always whole; an escaped sign with its backslash', () => {
  const text = 'We **need this** now, see [the *setup* page](a.md), `x+y` and $a+b$ \\*.';
  const quote = (shown, from = shown) => { const a = text.indexOf(from); const [s, e] = selectedSource(text, a, a + from.length); return text.slice(s, e); };
  assert.equal(quote('need'), 'need');
  assert.equal(quote('need this'), 'need this', 'all of the phrase and nothing else');
  assert.equal(quote('e **need'), 'e **need this**');
  assert.equal(quote('this** now'), '**need this** now');
  assert.equal(quote('setup'), 'setup');
  assert.equal(quote('the *setup'), 'the *setup*', 'inside the label');
  assert.equal(quote('page](a.md), `x'), '[the *setup* page](a.md), `x+y`');
  assert.equal(quote('+y'), '+y');
  assert.equal(quote('a+b', 'a+b'), '$a+b$');
  assert.equal(quote('*.'), '\\*.');
  const { spans } = markdownSyntax(text);
  assert.deepEqual(spans.map((x) => x.kind), ['em', 'link', 'em', 'code', 'math'], 'an escaped * is no emphasis');
  assert.deepEqual(sourceBlock('a.md', 'x\ny **z**\nw', 2, 9), { texSource: { file: 'a.md', line: 1, text: 'x\ny **z**\nw', qs: 2, qe: 9, lang: 'markdown' }, startLine: 2, endLine: 2 });
});

test('Code and Preview once the source is known; without it the shown text, no choice', () => {
  const n = { kind: 'text', origin: 'source', doc: 'md:a.md', quote: 'x', preview: { sel: {} } };
  assert.equal(noteQuoteChoices(n), null);
  const known = { ...n, texSource: { text: '**x**', qs: 0, qe: 5, line: 1, file: 'a.md' } };
  assert.deepEqual(noteQuoteChoices(known), { code: true, pdf: true });
  assert.equal(noteQuoteAs(known), 'code');
  assert.deepEqual(noteQuoteChoices({ ...n, quoteDeleted: true }), { code: false, pdf: true });
  assert.equal(noteQuoteChoices({ ...known, doc: 'html:a.html' }), null);
});

// ---------------------------------------------------------------------------

const FORMULA = '$x_1=\\frac{a+b}{c+d}$';
const MD = `# Title\n\nFirst line here.\n\nWe need **immediate action** now: see [the setup page](docs/setup.md) and ${FORMULA} in it.\n\nThen a second paragraph.\n\n- item one\n- item two\n\n\`\`\`js\nlet value = 12;\n\`\`\`\n`;
const REPLY = `Opening words of the reply. The bound ${FORMULA} holds, see \\ref{eq:1}.\n\n\\[ E = mc^2 \\]\n\n\`\`\`js\nlet value = 12;\n\`\`\`\n\nClosing words.`;
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'notes.md': MD } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const POP = '.note-popup .source-quote';
const CARD = '.agent-panel .note-card.card .source-quote';
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
/** Runs in the page: the shown source of a quotation box and the client point beside one of its characters. */
const HELP = `window.__box = (sel) => ({
  parts: [...document.querySelectorAll(sel + ' .quote-part')].map((e) => ({ e, at: Number(e.dataset.src), text: e.textContent })),
  src() { let s = ''; for (const p of this.parts) { while (s.length < p.at) s += s.length ? '\\n' : '\\u0000'; s = s.slice(0, p.at) + p.text; } return s; },
  point(off, side) {
    const want = side === 'l' ? off : off - 1;
    for (const p of this.parts) if (want >= p.at && want < p.at + p.text.length) {
      const w = document.createTreeWalker(p.e, NodeFilter.SHOW_TEXT); let t = p.at;
      for (let n = w.nextNode(); n; n = w.nextNode()) { if (want < t + n.length) { const r = document.createRange(); r.setStart(n, want - t); r.setEnd(n, want - t + 1); const b = r.getClientRects()[0]; return { x: side === 'l' ? b.left : b.right, y: b.top + b.height / 2 }; } t += n.length; }
    }
    return null;
  },
});`;
const sentIn = (page, box) => page.eval(`[...document.querySelectorAll('${box} .quote-part.sent')].map((e) => e.textContent).join('')`);
const handle = (page, box, which) => page.eval(`(() => { const r = document.querySelector('${box} .quote-handle.${which} .bar').getBoundingClientRect(); return { x: r.left + 1, y: r.top + r.height / 2 }; })()`);
/** Drag a handle to where `sub` begins (start) or ends (end) in the text shown while it is pressed. */
async function drag(page, box, which, sub, { touch = false } = {}) {
  const h = await handle(page, box, which);
  const finger = (type, p = { x: 0, y: 0 }) => page.touch(type, p.x, p.y);
  if (touch) await finger('touchStart', h); else await page.mouseDown(h.x, h.y);
  await page.waitFor(`!!document.querySelector('${box}.pressed')`);
  await sleep(80);
  const to = await page.eval(`(() => { const b = __box('${box}'); const s = b.src(); const i = s.indexOf(${q(sub)}); return i < 0 ? s : b.point(${which === 'start' ? 'i' : `i + ${sub.length}`}, ${which === 'start' ? `'l'` : `'r'`}); })()`);
  assert.equal(typeof to, 'object', `${sub} is shown: ${to}`);
  if (touch) { await finger('touchMove', { x: (h.x + to.x) / 2, y: (h.y + to.y) / 2 }); await finger('touchMove', to); } else { await page.mouseMove((h.x + to.x) / 2, (h.y + to.y) / 2); await page.mouseMove(to.x, to.y); }
  await sleep(60);
  if (touch) await finger('touchEnd'); else await page.mouseUp(to.x, to.y);
  await page.waitFor(`!document.querySelector('${box}.pressed')`);
  await sleep(100);
  return sentIn(page, box);
}
/** What would be sent now, the newest Note's part of it: { first, quote }. */
async function message(want) {
  let last = null;
  return wb.until(async () => {
    const st = (await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace.draftStore;
    const m = st && st.active ? await wb.get('/api/drafts/message', { repo: wb.repo, draftId: st.active }).catch(() => null) : null;
    const lines = String((m && m.text) || '').split('\n---\n').pop().trim().split('\n');
    last = { first: lines[0], quote: lines.filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, '')).join('\n') };
    return last.quote === want ? last : null;
  }, 6000, `${JSON.stringify(want)} to be what is sent`).catch(() => { assert.deepEqual(last, { quote: want }); });
}
/** The text under the highlight of the current Markdown Note. */
const marked = (page) => page.eval(`(() => { const h = CSS.highlights.get('md-note'); if (!h) return null; const r = [...h][0]; const c = document.createElement('div'); c.append(r.cloneContents()); for (const e of c.querySelectorAll('[data-tex]')) e.replaceWith(e.dataset.tex); return c.textContent.replace(/\\s+/g, ' ').trim(); })()`);
/** Select in the preview from the start of `from` to the end of `to` and make the Text Note. */
async function select(page, from, to = from) {
  await page.click('.toolbar [data-tool=text]');
  const p = await page.eval(`(() => {
    const find = (words, end) => { const w = document.createTreeWalker(document.querySelector('.md-doc'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { if (n.parentElement.closest('.katex-mathml')) continue; const i = n.data.indexOf(words); if (i < 0) continue; const r = document.createRange(); r.setStart(n, end ? i + words.length - 1 : i); r.setEnd(n, end ? i + words.length : i + 1); const b = r.getBoundingClientRect(); return { x: end ? b.right - 0.5 : b.left + 0.5, y: b.top + b.height / 2 }; } return null; };
    return [find(${q(from)}, false), find(${q(to)}, true)];
  })()`);
  await page.drag(p[0].x, p[0].y, p[1].x, p[1].y);
  await page.waitFor(`!!document.querySelector('.note-popup')`);
  await sleep(150);
}
const loc = (page) => page.eval(`document.querySelector('.note-popup .note-head-loc').textContent.trim()`);
const closePopup = async (page) => { await page.key('Escape', 'Escape', 27); await page.waitFor(`!document.querySelector('.note-popup')`); };

test('text selected in a Markdown preview: its source with handles, into a formula, beyond the selection, Reset; Preview; part of a bold phrase; a reload', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('notes.md');
  await wb.claude(page);
  await page.eval(HELP);
  await select(page, 'need', 'it.');
  const whole = `need **immediate action** now: see [the setup page](docs/setup.md) and ${FORMULA} in it.`;
  assert.equal(await sentIn(page, POP), whole);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.note-popup .quote-as [data-quote-as]')].map((b) => [b.textContent, b.getAttribute('aria-checked')])`), [['Code', 'true'], ['Preview', 'false']]);
  assert.equal(await loc(page), '• Line 5');
  // Inward, into the formula: highlighted whole; the card and what is sent are exactly the part.
  assert.equal(await drag(page, POP, 'start', '\\frac{a+b}'), `\\frac{a+b}{c+d}$ in it.`);
  assert.equal(await drag(page, POP, 'end', '\\frac{a+b}'), '\\frac{a+b}');
  assert.equal(await marked(page), FORMULA);
  assert.equal((await message('\\frac{a+b}')).first, '[notes.md:5](<notes.md:5>)');
  await page.waitFor(`document.querySelector('.agent-panel .note-card .note-preview-text').textContent === '\\\\frac{a+b}'`);
  await shot(page, 'md-handles');
  // Outward, past the selection: other lines too.
  assert.equal(await drag(page, POP, 'start', 'First line'), `First line here.\n\nWe need **immediate action** now: see [the setup page](docs/setup.md) and $x_1=\\frac{a+b}`);
  assert.equal(await drag(page, POP, 'end', 'a second'), `First line here.\n\n${MD.split('\n')[4]}\n\nThen a second`);
  assert.equal(await loc(page), '• Lines 3–7');
  assert.equal(await marked(page), `First line here. We need immediate action now: see the setup page and ${FORMULA} in it. Then a second`);
  assert.equal((await message(`First line here.\n\n${MD.split('\n')[4]}\n\nThen a second`)).first, '[notes.md:3-7](<notes.md:3-7>)');
  // Preview: the same part, as it is shown.
  await page.click('.note-popup [data-quote-as=pdf]');
  const shown = await page.eval(`document.querySelector('.note-popup .note-quote').textContent`);
  assert.match(shown, /^“First line here\.\nWe need immediate action now: see the setup page and x1.* in it\.\nThen a second”$/s);
  assert.equal(await page.eval(`!!document.querySelector('.note-popup .quote-handle')`), false);
  await page.click('.note-popup [data-quote-as=code]');
  // The keyboard; Reset.
  await page.eval(`document.querySelector('${POP} .quote-handle.end').focus()`);
  await page.key('ArrowRight', 'ArrowRight', 39);
  await page.key('ArrowRight', 'ArrowRight', 39);
  assert.match(await sentIn(page, POP), /Then a second p$/);
  await page.eval('document.activeElement.blur()');
  // Kept over a reload.
  await message(`First line here.\n\n${MD.split('\n')[4]}\n\nThen a second p`);
  await page.goto(wb.url('notes.md'));
  await page.waitFor(`document.querySelector('.agent-panel .note-card .note-preview-text')?.textContent.endsWith('Then a second p')`);
  await page.eval(HELP);
  await page.waitFor(`!!document.querySelector('.md-marker')`);
  await page.eval(`document.querySelector('.md-marker').click()`);
  await page.waitFor(`!!document.querySelector('${POP}')`);
  assert.match(await marked(page), /^First line here.*Then a second p$/);
  await page.click('.note-popup .reset-range');
  await page.waitFor(`!document.querySelector('.note-popup .reset-range')`);
  assert.equal(await sentIn(page, POP), whole);
  assert.equal(await loc(page), '• Line 5');
  assert.equal(await marked(page), `need immediate action now: see the setup page and ${FORMULA} in it.`);
  await closePopup(page);
  // Part of the bold phrase; of the label; entered from outside.
  for (const [from, to, want] of [['mediate', 'act', 'mediate act'], ['setup', 'page', 'setup page'], ['action', 'now', '**immediate action** now'], ['value', '12', 'value = 12'], ['item one', 'two', 'item one\n- item two']]) {
    await select(page, from, to);
    assert.equal(await sentIn(page, POP), want);
    await message(want);
    await closePopup(page);
  }
  assert.equal(wb.read('notes.md'), MD, 'the file is as it was');
  assert.deepEqual(page.errors, []);
});

test('with the page zoomed and larger text the handles and the highlight are the same; edits of the file are followed', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('notes.md');
  await wb.claude(page);
  await page.eval(HELP);
  await page.click('.toolbar button[aria-label="Larger text"]');
  const at = await page.eval(`(() => { const r = document.querySelector('.md-scroll').getBoundingClientRect(); return { x: r.left + 200, y: r.top + 150 }; })()`);
  for (let i = 0; i < 3; i += 1) await page.wheel(at.x, at.y, 0, -8, 2);
  await sleep(500);
  await select(page, 'immediate', 'now');
  assert.equal(await drag(page, POP, 'end', 'the setup'), '**immediate action** now: see [the setup');
  assert.equal(await marked(page), 'immediate action now: see the setup');
  await message('**immediate action** now: see [the setup');
  // An edit above moves the lines; the quotation stays.
  wb.write('notes.md', MD.replace('# Title\n', '# Title\n\nAn added line.\n'));
  await page.waitFor(`document.querySelector('.md-doc').textContent.includes('An added line') && /Line 7/.test(document.querySelector('.note-popup .note-head-loc').textContent)`, 15000);
  assert.equal(await marked(page), 'immediate action now: see the setup');
  wb.write('notes.md', MD);
  await page.waitFor(`/Line 5/.test(document.querySelector('.note-popup .note-head-loc').textContent)`, 15000);
  assert.deepEqual(page.errors, []);
});

/** Quote words of the last reply (a middle click on the selection). */
async function quoteReply(page, agent, from, to) {
  const P = `.agent-panel[data-agent=${agent}]`;
  const at = await page.waitFor(`(() => {
    const find = (words, end) => { for (const b of document.querySelectorAll('${P} [data-reply-ref]')) { const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf(words); if (i >= 0) return [n, end ? i + words.length : i]; } } return null; };
    const a = find(${q(from)}, false); const b = find(${q(to)}, true); if (!a || !b) return null;
    a[0].parentElement.scrollIntoView({ block: 'center' });
    getSelection().setBaseAndExtent(a[0], a[1], b[0], b[1]);
    const c = getSelection().getRangeAt(0).getClientRects()[0]; return { x: c.left + 4, y: c.top + c.height / 2 };
  })()`);
  await sleep(100);
  await page.clickAt(at.x, at.y, { button: 'middle' });
  await page.waitFor(`!!document.querySelector('${CARD} .quote-handle')`);
  await sleep(150);
}
/** The text under the highlight of the reply Note, from its boxes. */
const hl = (page) => page.eval(`[...document.querySelectorAll('.reply-hl:not(.flash)')].map((e) => { const r = e.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.width)]; })`);

test('a Note on a reply: the handles in its active card, to the first and the last character of the reply, into a formula; Reset; the link that is sent leads to the adjusted passage', { skip, timeout: 180000 }, async () => {
  for (const agent of ['claude', 'codex', 'antigravity']) {
    const P = `.agent-panel[data-agent=${agent}]`;
    const page = await wb.open('notes.md');
    await page.eval(HELP);
    if (agent === 'codex') fs.writeFileSync(path.join(wb.tmp, 'codex-script.json'), JSON.stringify([{ text: REPLY, pause: 0 }, { text: 'Short.', pause: 0 }]));
    if (agent === 'claude') wb.script({ blocks: [{ type: 'text', text: REPLY }] });
    if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click(`[data-activity=${agent}]`);
    await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`);
    const say = async (words) => { await page.eval(`document.querySelector('${P} textarea.general-input').focus()`); await page.type(words); await page.click(`${P} [data-action=send]`); await page.waitFor(`[...document.querySelectorAll('${P} .msg.user')].some((e) => e.textContent.includes(${q(words.slice(0, 7))}))`); await wb.idle(page); };
    await say(agent === 'antigravity' ? `say: ${REPLY}` : 'Tell me');
    await page.waitFor(`document.querySelector('${P} .msg.assistant [data-reply-ref]')?.closest('.msg').textContent.includes('Closing words.')`);
    const text = await page.eval(`document.querySelector('${P} .msg.assistant').textContent`);
    assert.match(text, /Opening words/);
    await quoteReply(page, agent, 'words of', 'holds');
    const first = `words of the reply. The bound ${FORMULA} holds`;
    assert.equal(await sentIn(page, CARD), first, agent);
    await message(first);
    // The question is being written: the card keeps its size while a handle is dragged.
    const size = () => page.eval(`(() => { const r = document.querySelector('.agent-panel .note-card.card').getBoundingClientRect(); return [Math.round(r.top), Math.round(r.height)]; })()`);
    const before = await size();
    const inside = await drag(page, CARD, 'start', '\\frac{a+b}');
    assert.equal(inside, '\\frac{a+b}{c+d}$ holds');
    assert.deepEqual((await size())[0], before[0]);
    const formula = await page.eval(`(() => { const r = document.querySelector('${P} [data-reply-ref] .math').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.right)]; })()`);
    const boxes = await hl(page);
    assert.ok(Math.min(...boxes.map((b) => b[0])) <= formula[0] + 2, `the formula whole: ${JSON.stringify(boxes)} ${formula}`);
    const m = await message('\\frac{a+b}{c+d}$ holds');
    assert.match(m.first, /^\[.+ reply\]\(<(claude|codex|antigravity)\/.+#text=\d+-\d+>\)$/);
    if (agent === 'claude') await shot(page, 'reply-handles');
    // To the ends of the reply; not beyond.
    await drag(page, CARD, 'start', 'Opening');
    assert.match(await sentIn(page, CARD), /^Opening words/);
    await page.eval(`document.querySelector('${CARD} .quote-handle.end').focus()`);
    for (let i = 0; i < 400; i += 1) { await page.key('ArrowRight', 'ArrowRight', 39, agent === 'claude' ? 2 : 0); if (/Closing words\.$/.test(await sentIn(page, CARD))) break; }
    const all = await sentIn(page, CARD);
    assert.match(all, /^Opening words.*see \\ref\{eq:1\}\.\n+\\\[ E = mc\^2 \\\]\n+let value = 12;\n+Closing words\.$/s, all);
    await page.key('ArrowRight', 'ArrowRight', 39);
    assert.equal(await sentIn(page, CARD), all);
    await page.eval('document.activeElement.blur()');
    await message(all);
    await page.click('.agent-panel .note-card.card .reset-range');
    await page.waitFor(`!document.querySelector('.agent-panel .note-card.card .reset-range')`);
    assert.equal(await sentIn(page, CARD), first);
    assert.equal(await drag(page, CARD, 'end', 'reply'), 'words of the reply');
    // Another card, not active, has none; the link sent goes to the part chosen.
    await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
    await say('About this');
    const link = `document.querySelector('${P} .msg.user a.reply-link')`;
    await page.waitFor(`!!${link}`);
    await page.eval(`${link}.click()`);
    await page.waitFor(`document.querySelectorAll('${P} .reply-hl.flash').length >= 1`);
    const w = await page.eval(`(() => { const h = document.querySelector('${P} .reply-hl.flash').getBoundingClientRect(); const n = document.createTreeWalker(document.querySelector('${P} [data-reply-ref]'), NodeFilter.SHOW_TEXT).nextNode(); const r = document.createRange(); const i = n.data.indexOf('words of the reply'); r.setStart(n, i); r.setEnd(n, i + 18); const b = r.getClientRects()[0]; return [Math.round(h.left - b.left), Math.round(h.top - b.top)]; })()`);
    assert.ok(Math.abs(w[0]) <= 2 && Math.abs(w[1]) <= 4, JSON.stringify(w));
    assert.deepEqual(page.errors, []);
    await wb.reset();
  }
});

test('a quotation of several pieces keeps them: the handles move its first start and its last end, each within its piece; a reload keeps the range; the keyboard', { skip, timeout: 120000 }, async () => {
  const P = '.agent-panel[data-agent=claude]';
  const page = await wb.open('notes.md');
  await page.eval(HELP);
  await wb.claude(page);
  wb.script({ blocks: [{ type: 'text', text: 'alpha beta gamma delta<br>\nepsilon zeta eta theta\n\niota kappa lambda mu' }] });
  await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
  await page.type('Tell me');
  await page.click(`${P} [data-action=send]`);
  await page.waitFor(`document.querySelector('${P} .msg.assistant [data-reply-ref]')?.textContent.includes('kappa')`);
  await wb.idle(page);
  // A box over the first words of both paragraphs.
  await page.click(`${P} [data-action=chat-tool]`);
  await page.click('.chat-tool-menu .tb-btn[data-tool=rect]');
  await page.waitFor(`!document.querySelector('.chat-tool-menu') && document.querySelector('${P} .messages').className.includes('rect')`);
  const at = (word) => page.eval(`(() => { const w = document.createTreeWalker(document.querySelector('${P} [data-reply-ref]'), NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) { const i = n.data.indexOf(${q(word)}); if (i < 0) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${word.length}); const b = r.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom }; } return null; })()`);
  const a = await at('alpha beta'); const k = await at('iota kappa');
  await page.drag(Math.max(a.r, k.r) + 1, k.b - 2, a.l - 3, a.t - 3);
  await page.waitFor(`!!document.querySelector('${CARD} .quote-handle')`);
  const first = await sentIn(page, CARD);
  const parts = () => page.eval(`[...document.querySelectorAll('${CARD} .quote-part')].map((e) => [e.classList.contains('sent'), e.textContent])`);
  const sent = (await parts()).filter((x) => x[0]).map((x) => x[1]);
  assert.ok(sent.length >= 3 && sent[0].startsWith('alpha beta') && sent.at(-1).startsWith('iota kappa'), JSON.stringify(sent));
  await message(sent.join('\n'));
  await drag(page, CARD, 'start', 'beta');
  // The last end stays in the last piece: dragged over the first ones, one character of it is left.
  await drag(page, CARD, 'end', 'alpha');
  const now = (await parts()).filter((x) => x[0]).map((x) => x[1]);
  assert.deepEqual(now, [sent[0].slice(6), ...sent.slice(1, -1), 'i']);
  await message(now.join('\n'));
  await page.goto(wb.url('notes.md'));
  await page.waitFor(`!!document.querySelector('.agent-panel .note-card')`);
  await message(now.join('\n'));
  await page.click('.agent-panel .note-card .note-input');
  await page.waitFor(`!!document.querySelector('${CARD} .quote-handle')`);
  assert.deepEqual((await parts()).filter((x) => x[0]).map((x) => x[1]), now);
  await page.eval(`document.querySelector('${CARD} .quote-handle.end').focus()`);
  await page.key('ArrowRight', 'ArrowRight', 39);
  await message([...now.slice(0, -1), 'io'].join('\n'));
  await page.eval('document.activeElement.blur()');
  await page.click('.agent-panel .note-card.card .reset-range');
  await message(sent.join('\n'));
  assert.equal(await sentIn(page, CARD), first);
  assert.deepEqual(page.errors, []);
});

test('on a phone: a Markdown Note’s popup and a reply Note’s card, with a finger', { skip, timeout: 150000 }, async () => {
  const desk = await wb.open('notes.md');
  await wb.claude(desk);
  await select(desk, 'need', 'now');
  await message('need **immediate action** now');
  const page = await wb.open('notes.md', { phone: true });
  await page.eval(HELP);
  await page.waitFor(`!!document.querySelector('.md-marker')`);
  const m = await page.eval(`(() => { const r = document.querySelector('.md-marker').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await page.tap(...m);
  await page.waitFor(`!!document.querySelector('${POP} .quote-handle')`);
  await sleep(400);
  assert.equal(await drag(page, POP, 'end', 'the setup', { touch: true }), 'need **immediate action** now: see [the setup');
  assert.equal(await drag(page, POP, 'start', 'action', { touch: true }), 'action** now: see [the setup');
  await shot(page, 'phone-md-handles');
  await message('action** now: see [the setup');
  assert.match(await marked(page), /^action now: see the setup$/);
  await page.click('.note-popup .reset-range');
  await message('need **immediate action** now');
  // A reply: a box over its first line, then its card.
  wb.script({ blocks: [{ type: 'text', text: REPLY }] });
  await wb.reset();
  const phone = await wb.open('notes.md', { phone: true });
  await phone.eval(HELP);
  await phone.click('[data-action=open-agent]');
  await phone.waitFor(`!!document.querySelector('.agent-panel textarea.general-input')`);
  await shot(phone, 'phone-chat');
  const agent = await phone.eval(`document.querySelector('.agent-panel').dataset.agent`);
  if (agent !== 'claude') { fs.writeFileSync(path.join(wb.tmp, 'codex-script.json'), JSON.stringify([{ text: REPLY, pause: 0 }])); }
  const P = `.agent-panel[data-agent=${agent}]`;
  await phone.eval(`document.querySelector('${P} textarea.general-input').focus()`);
  await phone.type('Tell me');
  await phone.click(`${P} [data-action=send]`);
  await phone.waitFor(`document.querySelector('${P} .msg.assistant [data-reply-ref]')?.textContent.includes('Opening words')`);
  await wb.idle(phone);
  await sleep(900); // (the turn's messages are read again once it is over)
  await phone.click(`${P} [data-action=chat-tool]`);
  await phone.click('.chat-tool-menu .tb-btn[data-tool=text]');
  await phone.waitFor(`!document.querySelector('.chat-tool-menu') && document.querySelector('${P} [data-action=chat-tool]').dataset.tool === 'text'`);
  const w = await phone.eval(`(() => { const n = document.createTreeWalker(document.querySelector('${P} [data-reply-ref]'), NodeFilter.SHOW_TEXT).nextNode(); const r = document.createRange(); r.setStart(n, 8); r.setEnd(n, 20); const b = r.getClientRects()[0]; return [b.left + 1, b.top + b.height / 2, b.right - 1]; })()`);
  await phone.touchDrag(w[0], w[1], w[2], w[1], { hold: 50 });
  await phone.waitFor(`!!document.querySelector('${CARD} .quote-handle')`);
  await sleep(300);
  await shot(phone, 'phone-reply-card');
  const cut = await drag(phone, CARD, 'end', '\\frac{a+b}', { touch: true });
  assert.equal(cut, 'words of the reply. The bound $x_1=\\frac{a+b}');
  await message(cut);
  assert.ok((await hl(phone)).length >= 1);
  await shot(phone, 'phone-reply-handles');
  assert.deepEqual([...page.errors, ...phone.errors], []);
});
