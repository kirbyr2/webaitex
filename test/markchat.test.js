// The explanations in the links of a reply that quote words of the document
// (update46, item 7), in the chat: one line of them, the card that shows all
// of it, unfolding, copying; and the follow-up questions from the card, from
// an unfolded explanation and from a bubble in the document.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, paperSkip, sleep, q } from './fixtures/workbench.mjs';
import { B, HIDE, P, bubbles, fill, lineOf, link, press, reply, shot, until } from './fixtures/marks.mjs';

const MAIN = ['\\documentclass{article}', '\\usepackage{amsmath}', '\\newcommand{\\eps}{\\varepsilon}', '\\begin{document}', 'The first line of the proof speaks of a bounded domain.\\par', ...fill('One', 8),
  'Here the embedding is compact and a subsequence converges.\\par', ...fill('Two', 6), 'The cross term vanishes by orthogonality of both parts.\\par', ...fill('Three', 6), 'Then the energy passes to the limit.\\par', ...fill('Four', 60), '\\end{document}', ''];
const at = (x) => lineOf(MAIN, x);
const WORDS = 'the domain is bounded, so a subsequence converges strongly and the limit is admissible, which is all that the direct method asks for at this point of the proof';
const LONG2 = 'the cross term in $\\|u+v\\|^2$ vanishes because $\\langle u,v\\rangle=0$, and what is left is the sum of the two squares, each of which was estimated before in the same way';
const FORMULA = '$\\|u\\|_{H^1}^2+\\|v\\|_{H^1}^2+\\|w\\|_{H^1}^2+\\|z\\|_{H^1}^2\\le C_\\eps\\left(\\|f\\|_{L^2}^2+\\|g\\|_{L^2}^2+\\|h\\|_{L^2}^2\\right)$';
const LINKS = [
  link('uses the domain', 'main.tex', at('bounded domain'), 'bounded domain'),
  link('short: it is closed', 'main.tex', at('compact'), 'compact'),
  link(`uses compactness: ${WORDS}`, 'main.tex', at('compact'), 'a subsequence converges'),
  link(`by orthogonality: ${LONG2}`, 'main.tex', at('cross'), 'cross term'),
  link(`the estimate: ${FORMULA}`, 'main.tex', at('energy'), 'passes to the limit'),
  link('displayed: $$\\int_0^1 f^2\\,dx$$ is finite', 'main.tex', at('energy'), 'the energy'),
];
const AFTER = [', as said before.', '', ' and so the sequence has a limit.', ', which ends the second step.', ' for every one of them.', '.'];
const REPLY = `The proof goes as follows.\n\n${LINKS.map((l, i) => `${i + 1}. ${l}${AFTER[i]}`).join('\n')}\n\nThat is all.`;
let wb = null;
before(async () => { if (paperSkip) return; wb = await startWorkbench({ files: { 'main.tex': MAIN.join('\n') } }); await wb.build('main.tex'); });
after(async () => { if (wb) await wb.close(); });
afterEach(async (t) => {
  if (!wb) return;
  if (!t.passed) for (const [i, p] of wb.pages.entries()) await shot(p, `failed-${t.name.slice(0, 16).replace(/\W/g, '')}-${i}`).catch(() => {});
  await wb.reset();
});

const M = `${P} .msg.assistant`;
const NOTE = (k) => `${M} a[data-mark="${k}"] + .mark-note`;
const MORE = (k) => `${NOTE(k)} > .mark-more`;
const LESS = (k) => `${NOTE(k)} [data-mark-less]`;
const CARD = '.file-ref-preview.mark-card';
async function open(opts) { const page = await wb.open('main.tex', opts); await page.waitFor(`!!document.querySelector('.pdf-canvas canvas')`); return page; }
async function ask(page, text = REPLY, words = 'the key steps') { const had = await page.eval(`document.querySelectorAll('${M} .reply-tools').length`); wb.script(reply(text)); await wb.ask(page, words); await page.waitFor(`document.querySelectorAll('${M} .reply-tools').length > ${had}`, 30000); await wb.idle(page); await sleep(500); }
/** What the chat shows of each explanation, and what it could: measured with the pieces laid out on one line. */
const notes = (page) => page.eval(`(() => [...document.querySelectorAll('${M} a[data-mark]')].map((a) => {
  const note = a.nextElementSibling?.matches('.mark-note') ? a.nextElementSibling : null;
  const li = a.closest('li'), box = li.getBoundingClientRect(), last = [...a.getClientRects()].at(-1);
  const out = { link: a.textContent, linkWhole: a.scrollWidth <= a.clientWidth + 1 || getComputedStyle(a).display === 'inline', prose: note ? (note.nextSibling?.textContent ?? '') : '' };
  if (!note) return out;
  const pieces = [...note.querySelectorAll('.mark-piece')], shown = pieces.filter((p) => p.getClientRects().length);
  const rects = shown.filter((p) => !p.classList.contains('block')).flatMap((p) => [...p.getClientRects()]);
  const more = note.querySelector('.mark-more'), m = more.getClientRects()[0];
  const c = document.createElement('span'); c.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap;left:0;top:0';
  c.append(...pieces.map((p) => { const x = p.cloneNode(true); x.classList.remove('off'); return x; })); li.append(c);
  const needs = c.getBoundingClientRect().width; c.remove();
  return { ...out, open: note.classList.contains('open'), more: !!m, less: !!note.querySelector('.mark-less').getClientRects().length, block: pieces.some((p) => p.classList.contains('block')),
    spare: box.right - last.right - needs, oneLine: [...rects, ...(m ? [m] : [])].every((r) => r.top < last.bottom && r.bottom > last.top), inside: [...rects, ...(m ? [m] : [])].every((r) => r.right <= box.right + 1),
    text: pieces.filter((p) => p.getClientRects().length).map((p) => p.querySelector('[data-tex]')?.dataset.tex ?? p.textContent).join('').replace(/\\s+/g, ' ').trim(), next: a.closest('li').nextElementSibling?.getBoundingClientRect().top - box.top };
}))()`);
const rect = (page, sel) => page.eval(`(() => { const e = document.querySelector(${q(sel)}); const r = e && [...e.getClientRects()].at(-1); return r ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom, x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
const middle = async (page, sel) => { const r = await rect(page, sel); return [r.x, r.y]; };
/** Where every line of the reply stands. */
const places = (page) => page.eval(`JSON.stringify([document.querySelector('${P} .messages').scrollTop, ...[...document.querySelectorAll('${M} li, ${M} p')].map((e) => e.getBoundingClientRect().top)])`);

test('one line of each explanation at every width: "…" only when it is needed; links, formulas and the prose after them are never cut', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await open();
  await ask(page);
  const want = ['uses the domain', 'short', 'uses compactness', 'by orthogonality', 'the estimate', 'displayed'];
  let cut = 0; let whole = 0;
  for (const width of [400, 560, 700, 1000, 1290, 480, 300, 240, 620, 820]) {
    await page.eval(`document.querySelector('.sidebar').style.width = '${width}px'`);
    await sleep(350);
    const list = await notes(page);
    assert.deepEqual(list.map((n) => n.link), want, `${width}`);
    for (const [k, n] of list.entries()) {
      const why = `link ${k} at ${width}: ${JSON.stringify(n)}`;
      assert.equal(n.linkWhole, true, why);
      if (!('more' in n)) continue;
      assert.equal(n.prose.trim(), AFTER[k].trim(), why);
      assert.ok(n.inside, `nothing runs over the edge: ${why}`);
      if (n.more) { assert.ok(n.oneLine, why); cut += 1; } else if (!n.block) { assert.ok(n.oneLine, why); whole += 1; }
      if (n.block) assert.equal(n.more, true, `a displayed formula never counts as fitting: ${why}`);
      else if (Math.abs(n.spare) > 4) assert.equal(n.more, n.spare < 0, why);
      // (a formula stands whole or not at all)
      if (k === 4 && n.more) assert.equal(n.text.replace(/^[:：]\s*/, ''), '', why);
    }
    if (width === 400 || width === 1000) await shot(page, `chat-${width}`);
  }
  assert.ok(cut > 10 && whole > 10, `${cut} cut, ${whole} whole`);
  assert.deepEqual(page.errors, []);
});

test('the link previews the passage, the explanation and "…" show all of it in a card, never both; the chat stays where it is, also at its end; Esc and leaving close it', { skip: paperSkip, timeout: 120000 }, async () => {
  const page = await open();
  await ask(page);
  await page.eval(`window.most = 0; window.both = false; new MutationObserver(() => { const n = [...document.querySelectorAll('.file-ref-preview')].filter((e) => e.checkVisibility({ visibilityProperty: true })).length; if (n > window.most) window.most = n; }).observe(document.body, { childList: true, subtree: true, attributes: true })`);
  const was = await places(page);
  await page.mouseTo(...await middle(page, `${M} a[data-mark="2"]`));
  await page.waitFor(`!!document.querySelector('.file-ref-preview:not(.mark-card) :is(canvas, img)')`);
  assert.match(await page.eval(`document.querySelector('.file-ref-preview').textContent`), /^main\.tex:14/);
  // On to the explanation.
  const piece = await rect(page, `${NOTE(2)} .mark-piece`);
  await page.mouseTo(piece.left + 8, piece.y);
  await page.waitFor(`!!document.querySelector('${CARD}')`);
  const card = async () => page.eval(`(() => { const c = document.querySelector('${CARD} .mark-explanation').cloneNode(true); for (const x of c.querySelectorAll('.katex-mathml, .mark-ask')) x.remove(); return c.textContent.replace(/\\s+/g, ' ').trim(); })()`);
  assert.equal(await card(), `uses compactness: ${WORDS}`);
  assert.equal(await page.eval(`document.querySelectorAll('.file-ref-preview').length`), 1);
  await shot(page, 'chat-card');
  // Onto the card; away from it.
  await page.mouseTo(...await middle(page, `${CARD} .mark-explanation p`));
  await sleep(700);
  assert.equal(await page.eval(`!!document.querySelector('${CARD}')`), true, 'the pointer can move onto it');
  await page.mouseTo(900, 850);
  await page.waitFor(`!document.querySelector('.file-ref-preview')`);
  // "…"; Esc.
  await page.mouseTo(...await middle(page, MORE(3)));
  await page.waitFor(`!!document.querySelector('${CARD}')`);
  assert.equal(await page.eval(`document.querySelectorAll('${CARD} .katex').length`), 2);
  assert.match(await card(), /^by orthogonality: the cross term/);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.file-ref-preview')`);
  assert.deepEqual(await bubbles(page), [0, 1, 2, 3, 4, 5], 'the marks stay');
  // A short explanation that fits has nothing more to show.
  const fits = await rect(page, `${NOTE(1)} .mark-piece`);
  await page.mouseTo(fits.left + 8, fits.y);
  await sleep(900);
  assert.equal(await page.eval(`document.querySelectorAll('.file-ref-preview').length`), 0);
  assert.deepEqual([await places(page), await page.eval('window.most')], [was, 1]);
  // A chat that scrolls, at its end; a card longer than it can be.
  const long = `uses much: ${Array.from({ length: 60 }, (_, i) => `reason ${i + 1} is given here in some words`).join(', ')}, the end`;
  await ask(page, `${Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n')}\n\n${link(long, 'main.tex', at('compact'), 'compact')}`, 'more');
  const end = await places(page);
  const lastMore = await page.eval(`(() => { const r = [...document.querySelectorAll('${M} .mark-more')].at(-1).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await page.mouseTo(...lastMore);
  await page.waitFor(`!!document.querySelector('${CARD}')`);
  const body = await rect(page, `${CARD} .frp-body`);
  await page.mouseTo(body.x, body.y);
  await sleep(200);
  for (let i = 0; i < 12; i += 1) { await page.wheel(body.x, body.y, 0, 400); await sleep(40); }
  await sleep(300);
  const seen = await page.eval(`(() => { const b = document.querySelector('${CARD} .frp-body').getBoundingClientRect(), a = document.querySelector('${CARD} .mark-ask').getBoundingClientRect(); return [a.bottom <= b.bottom + 1, a.top >= b.top]; })()`);
  assert.deepEqual(seen, [true, true], 'scrolled to its end');
  assert.equal(await places(page), end, 'the chat stays');
  assert.deepEqual(page.errors, []);
});

test('"…" unfolds one explanation in place and Show less folds it, by mouse, keyboard and on a phone; nothing jumps; copying gives the full explanations', { skip: paperSkip, timeout: 150000 }, async () => {
  const page = await open();
  await page.eval(`void (window.__copied = [], Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.__copied.push(x); } } }))`);
  await ask(page);
  const doc = () => page.eval(`JSON.stringify([document.querySelector('.pdf-scroll').scrollTop, document.querySelectorAll('.pdf-hl-sync').length])`);
  const was = await doc();
  const folded = await notes(page);
  const open1 = async (k) => { const n = (await notes(page))[k]; return [n.open, n.more, n.less]; };
  const one = async () => (await notes(page)).filter((n) => n.open).length;
  const head = await places(page);
  await page.clickAt(...await middle(page, MORE(3)));
  await sleep(200);
  assert.deepEqual([await open1(3), await one()], [[true, false, true], 1]);
  assert.match((await notes(page))[3].text, /in the same way$/);
  assert.ok((await notes(page))[3].next > folded[3].next + 10);
  assert.equal(JSON.parse(await places(page))[1], JSON.parse(head)[1]);
  await shot(page, 'chat-unfolded');
  await page.clickAt(...await middle(page, LESS(3)));
  await sleep(200);
  assert.deepEqual([await open1(3), await places(page)], [[false, true, false], head]);
  // A formula wider than the chat can be scrolled where it stands.
  await page.clickAt(...await middle(page, MORE(4)));
  await sleep(200);
  assert.deepEqual(await page.eval(`(() => { const e = document.querySelector(${q(`${NOTE(4)} .katex`)}); e.scrollLeft = 9999; const r = e.getBoundingClientRect(), li = e.closest('li').getBoundingClientRect(), last = [...e.querySelectorAll('.base')].at(-1).getBoundingClientRect(); return [r.right <= li.right + 1, e.scrollLeft > 20, last.right <= r.right + 1, e.scrollHeight <= e.clientHeight]; })()`), [true, true, true, true]);
  await page.clickAt(...await middle(page, LESS(4)));
  await sleep(200);
  // Enter and Space on the focused button.
  for (const [name, code, n, writes] of [['Enter', 'Enter', 13, '\r'], [' ', 'Space', 32, ' ']]) {
    await page.eval(`document.querySelector(${q(MORE(2))}).focus()`);
    await page.key(name, code, n, 0, writes);
    await sleep(200);
    assert.deepEqual(await open1(2), [true, false, true], name);
    assert.equal(await page.eval(`document.activeElement === document.querySelector(${q(LESS(2))})`), true, 'the focus goes on to Show less');
    await page.key(name, code, n, 0, writes);
    await sleep(200);
    assert.deepEqual(await open1(2), [false, true, false], name);
    assert.equal(await page.eval(`document.activeElement === document.querySelector(${q(MORE(2))})`), true);
  }
  assert.equal(await doc(), was, 'the document stays');
  await page.eval(`document.querySelector('${M} [data-action=copy-reply]').click()`);
  assert.deepEqual(await page.eval('window.__copied'), [REPLY]);
  // Selected and copied as text: the folded parts are in it.
  assert.ok((await page.eval(`(() => { const e = document.querySelector('${M} [data-reply-text]'); getSelection().selectAllChildren(e); const c = document.createElement('div'); c.append(getSelection().getRangeAt(0).cloneContents()); getSelection().removeAllRanges(); return c.textContent; })()`)).includes(WORDS));
  assert.deepEqual(page.errors, []);
  await page.close();
  wb.pages.splice(wb.pages.indexOf(page), 1);
  const phone = await open({ phone: true });
  await phone.click('[data-action=open-drawer]'); await phone.waitFor(`!!document.querySelector('.m-drawer [data-pane=claude]')`); await phone.click('.m-drawer [data-pane=claude]');
  await phone.waitFor(`!!document.querySelector(${q(MORE(2))})`);
  await sleep(500);
  await phone.eval(`document.querySelector(${q(MORE(2))}).scrollIntoView({ block: 'center' })`);
  await sleep(200);
  await shot(phone, 'chat-phone');
  await phone.tap(...await middle(phone, MORE(2)));
  await sleep(300);
  assert.equal((await notes(phone))[2].open, true);
  assert.equal(await phone.eval(`!!document.querySelector('.m-drawer') && !document.querySelector('.file-ref-preview')`), true, 'it doesn\'t go to the document');
  await shot(phone, 'chat-phone-unfolded');
  await phone.tap(...await middle(phone, LESS(2)));
  await sleep(300);
  assert.equal((await notes(phone))[2].open, false);
  assert.deepEqual(phone.errors, []);
});

const cards = (page) => page.eval(`[...document.querySelectorAll('${P} .note-card')].map((e) => e.dataset.noteId || e.id || e.textContent.slice(0, 12))`);
const focusIsIn = `document.activeElement?.matches('${P} .note-card textarea')`;
async function typed(page, words) { await page.waitFor(focusIsIn); await sleep(150); await page.type(words); await sleep(150); }
/** The last message the fake Claude Code got. */
const received = () => fs.readFileSync(path.join(wb.tmp, 'claude.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.in?.type === 'user').map((l) => l.in.message.content).map((c) => (typeof c === 'string' ? c : c.filter((x) => x.type === 'text').map((x) => x.text).join('\n'))).at(-1);

for (const where of ['computer', 'phone']) test(`follow-ups from a bubble, a card and an unfolded explanation on a ${where}: each adds one Note to the draft there is, ready for typing; sent, each link leads back to its passage`, { skip: paperSkip, timeout: 200000 }, async () => {
  const phone = where === 'phone';
  const page = await open({ phone });
  const chat = async () => { if (!phone) return; if (!await page.eval(`!!document.querySelector('.m-drawer ${P}')`)) { await page.click('[data-action=open-drawer]'); await page.waitFor(`!!document.querySelector('.m-drawer [data-pane=claude]')`); await page.click('.m-drawer [data-pane=claude]'); } await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`); await sleep(400); };
  const press1 = async (x, y) => { if (phone) await page.tap(x, y); else await page.clickAt(x, y); };
  await chat();
  if (phone) { wb.script(reply(REPLY)); await page.click(`${P} textarea.general-input`); await page.type('the key steps'); await page.click(`${P} [data-action=send]`); await wb.idle(page); await page.waitFor(`!!document.querySelector('${M} .reply-tools')`); } else { await ask(page); await ask(page, Array.from({ length: 30 }, (_, i) => `Paragraph ${i + 1}.`).join('\n\n'), 'and then?'); }
  await until(page, [0, 1, 2, 3, 4, 5]);
  // A draft with text and a Note of its own.
  await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
  await page.type('My own words.');
  const bring = async (sel) => { await page.eval(`document.querySelector(${q(sel)}).scrollIntoView({ block: 'center' })`); await sleep(250); };
  const ownNote = await page.waitFor(`(() => { const p = document.querySelector('${M} [data-reply-text] p'); p.scrollIntoView({ block: 'center' }); const r = document.createRange(); r.setStart(p.firstChild, 4); r.setEnd(p.firstChild, 9); getSelection().removeAllRanges(); getSelection().addRange(r); const c = r.getBoundingClientRect(); return [c.left + c.width / 2, c.top + c.height / 2]; })()`);
  await sleep(150);
  await page.clickAt(...ownNote, { button: 'middle' });
  await page.waitFor(`document.querySelectorAll('${P} .note-card').length === 1`);
  await typed(page, 'an older question');
  const sentBefore = (await page.eval(`document.querySelectorAll('${P} .msg.user').length`));
  const scrolled = () => page.eval(`document.querySelector('${P} .messages').scrollTop`);
  const count = async (n) => { await page.waitFor(`document.querySelectorAll('${P} .note-card').length === ${n}`); assert.equal(await page.eval(`document.querySelectorAll('${P} .msg.user').length`), sentBefore, 'nothing is sent'); assert.equal(await page.eval(`document.querySelector('${P} textarea.general-input').value`), 'My own words.'); };
  // 1. From a bubble.
  if (phone) { await page.key('Escape', 'Escape', 27); await page.eval(`document.activeElement?.blur()`); await page.click('.m-drawer [data-action=close-drawer], .m-drawer-back, .m-backdrop').catch(() => {}); await page.waitFor(`!document.querySelector('.m-drawer')`); await sleep(400); }
  const scroll = await page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
  const b = await rect(page, B(3));
  await press1(b.x, b.y);
  await page.waitFor(`!!document.querySelector('.mark-popup .mark-ask')`);
  await sleep(200);
  await press1(...await middle(page, '.mark-popup .mark-ask'));
  await count(2);
  await typed(page, 'why does it vanish?');
  assert.equal(await page.eval(`!!document.querySelector('.mark-popup')`), false);
  if (!phone) assert.equal(await page.eval(`document.querySelector('.pdf-scroll').scrollTop`), scroll);
  // 2. From the card (with a mouse only), else from another bubble.
  if (!phone) {
    await bring(MORE(2));
    const top = await scrolled();
    await page.mouseTo(...await middle(page, MORE(2)));
    await page.waitFor(`!!document.querySelector('${CARD} .mark-ask')`);
    await sleep(150);
    await page.clickAt(...await middle(page, `${CARD} .mark-ask`));
    await count(3);
    await typed(page, 'which theorem is this?');
    assert.equal(await page.eval(`!!document.querySelector('${CARD}')`), false);
    assert.ok(Math.abs(await scrolled() - top) < 2, 'the chat stays');
  }
  // 3. From an explanation unfolded in the chat.
  await bring(MORE(4));
  await press1(...await middle(page, MORE(4)));
  await sleep(250);
  const askIn = `${NOTE(4)} .mark-less [data-mark-ask]`;
  await bring(askIn);
  await press1(...await middle(page, askIn));
  await count(phone ? 3 : 4);
  await typed(page, 'is the constant sharp?');
  await shot(page, `follow-ups-${where}`);
  assert.equal((await cards(page)).length, phone ? 3 : 4);
  // Hiding the marks leaves the draft alone.
  if (!phone) { await bring(`${M} ${HIDE}`); await press(page, HIDE, 2); await until(page, []); await count(4); }
  wb.script(reply('Answers.'));
  await page.click(`${P} [data-action=send]`);
  await page.waitFor(`document.querySelectorAll('${P} .msg.user').length === ${sentBefore + 1}`);
  await wb.idle(page);
  const message = received();
  const parts = message.split('\n---\n');
  const quoted = (p) => p.split('\n').filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, '')).join('\n');
  const asks = [['proof', 'an older question'], [`by orthogonality: ${LONG2}`, 'why does it vanish?'], ...(phone ? [] : [[`uses compactness: ${WORDS}`, 'which theorem is this?']]), [`the estimate: ${FORMULA}`, 'is the constant sharp?']];
  assert.match(message, /My own words\./);
  for (const [quote, question] of asks) { const p = parts.find((x) => x.includes(question)); assert.ok(p, `${question} is sent: ${message}`); if (quote === 'proof' && phone) assert.match(quoted(p), /oof goes/); else assert.equal(quoted(p), quote); }
  // Each link leads to its passage of the reply, unfolds it and highlights it.
  const links = `[...document.querySelectorAll('${P} .msg.user')].at(-1).querySelectorAll('a.reply-link')`;
  assert.equal(await page.eval(`${links}.length`), asks.length);
  for (const [k, number] of phone ? [[1, 3], [2, 4]] : [[1, 3], [2, 2], [3, 4]]) {
    await page.waitFor(`!document.querySelector('.reply-hl.flash')`, 6000);
    if (!(await notes(page))[number].open) assert.equal((await notes(page))[number].more, true);
    await page.eval(`${links}[${k}].scrollIntoView({ block: 'center' })`);
    await sleep(250);
    const [x, y] = await page.eval(`(() => { const r = ${links}[${k}].getClientRects()[0]; return [r.left + Math.min(20, r.width / 2), r.top + r.height / 2]; })()`);
    await press1(x, y);
    await page.waitFor(`!!document.querySelector('${P} .reply-hl.flash')`);
    await sleep(500);
    const hit = await page.eval(`(() => { const a = document.querySelector('${M} a[data-mark="${number}"]').getBoundingClientRect(); const h = [...document.querySelectorAll('${P} .reply-hl.flash')].map((e) => e.getBoundingClientRect()); const n = document.querySelector(${q(NOTE(number))}); const last = [...n.querySelectorAll('.mark-piece')].at(-1).getBoundingClientRect(); const v = document.querySelector('${P} .messages').getBoundingClientRect(); return { open: n.classList.contains('open'), first: Math.abs(h[0].top - a.top) < 6 && Math.abs(h[0].left - a.left) < 4, last: h.some((r) => r.bottom > last.top + 2 && r.bottom <= last.bottom + 8), view: a.top >= v.top && a.bottom <= v.bottom }; })()`);
    assert.deepEqual(hit, { open: true, first: true, last: true, view: true }, `link ${k} of ${where}`);
  }
  if (!phone) await shot(page, 'follow-up-back');
  assert.deepEqual(page.errors, []);
});
