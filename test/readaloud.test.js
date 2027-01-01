// Reading a reply aloud (update46): which text, in which pieces, language and
// voice; then in the browser with a fake of the device's speech: starting,
// stopping, one at a time, what interrupts it and what doesn't, and no button
// without a voice. All three agents (fakes). The sound itself is not tested.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { languageOf, pieces, voiceFor } from '../web/speech.js';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { MIC } from './fixtures/voice.mjs';

test('the language most of a reply is in; code, formulas and addresses don\'t count', () => {
  for (const [md, language] of [
    ['The theorem holds for all $x$.', 'en'], ['OK', 'en'], ['$x^2$', 'en'],
    ['该定理对所有 $x$ 成立，证明见 Lemma 2.1。', 'zh-Hans'], ['成立。', 'zh-Hans'],
    ['這個定理對所有 $x$ 都成立。', 'zh-Hant'],
    ['用 Claude Code 打开 `main.tex`，在 Settings → Agents 里选 Allow all (in sandbox)，然后重新运行 latexmk。', 'zh-Hans'],
    ['このとき Theorem 2 より主張が従う。', 'ja'], ['이 정리는 모든 x에 대해 성립한다.', 'ko'],
    ['См. Theorem 2 и лемму о компактности.', 'ru'],
    ['La démonstration est dans la section 2, et elle ne dépend pas de la borne.', 'fr'],
    ['Der Satz gilt für alle x und die Folge ist beschränkt.', 'de'],
    ['El teorema es cierto para todos los casos.', 'es'],
    ['Here the word 定理 means theorem; the rest of this reply is written in English and goes on for a while.', 'en'],
    ['```python\n# 这个函数计算所有的值\nprint("这个")\n```\nIt prints one line.', 'en'],
    ['[证明](<sections/引言.tex:10> "这个定理")'.replace('证明', 'the proof of this'), 'en'],
    ['````\n```\n这个\n```\n这个这个\n````\nIt is a list.', 'en'],
  ]) assert.equal(languageOf(md), language, md);
});

const v = (name, lang, more = {}) => ({ name, lang, localService: true, default: false, voiceURI: name, ...more });
const MAC = [v('Albert', 'en-US'), v('Daniel', 'en-GB'), v('Eddy (Chinese (China mainland))', 'zh-CN'), v('Eddy (English (US))', 'en-US'), v('Fred', 'en-US'), v('Kyoko', 'ja-JP'), v('Meijia', 'zh-TW'), v('Samantha', 'en-US'), v('Sinji', 'zh-HK'), v('Thomas', 'fr-FR'), v('Tingting', 'zh-CN'), v('Google 普通话（中国大陆）', 'zh-CN', { localService: false }), v('Google русский', 'ru-RU', { localService: false })];
test('the voice: on the device only, the system\'s own choice first, then the region, never a joke voice while there is another', () => {
  const name = (voices, language, locales) => voiceFor(voices, language, locales)?.name ?? null;
  assert.equal(name(MAC, 'en', ['en-US']), 'Samantha');
  assert.equal(name(MAC, 'en', ['zh-CN', 'en-GB']), 'Daniel');
  assert.equal(name(MAC, 'zh-Hans'), 'Tingting');
  assert.equal(name(MAC, 'zh-Hant'), 'Meijia');
  assert.equal(name(MAC, 'ru'), null, 'a voice of a service is none');
  assert.equal(name(MAC, 'de'), null);
  assert.equal(name([...MAC, v('Karen', 'en-AU', { default: true })], 'en', ['en-US']), 'Karen');
  assert.equal(name([v('Albert', 'en-US')], 'en'), 'Albert', 'better than none');
  // As Android and others name the languages.
  const android = [v('English United States', 'en_US', { default: true }), v('Chinese China', 'zh_CN_#Hans'), v('Chinese Taiwan', 'zh_TW_#Hant'), v('Cantonese', 'yue_HK_#Hant')];
  assert.deepEqual([name(android, 'zh-Hans'), name(android, 'zh-Hant'), name(android, 'en')], ['Chinese China', 'Chinese Taiwan', 'English United States']);
  assert.equal(name([v('Kantonesisch', 'zh-HK'), v('Mandarin', 'cmn-Hans-CN')], 'zh-Hans'), 'Mandarin');
});

test('long paragraphs are cut between sentences, and nothing is lost or said twice', () => {
  const sentence = (i) => `Sentence number ${i} says, e.g., that Theorem 2.1 holds for every one of them.`;
  const long = Array.from({ length: 300 }, (_, i) => sentence(i)).join(' ');
  const cut = pieces(['Short.', long], 'en');
  assert.equal(cut[0], 'Short.');
  assert.ok(cut.length > 20 && cut.every((p) => p.length <= 400 && p.endsWith('them.') || p === 'Short.'), 'each ends with a sentence');
  assert.equal(cut.slice(1).join(' '), long);
  const zh = Array.from({ length: 200 }, (_, i) => `第${i}句说明这个定理对所有情形都成立，`).join('');
  const parts = pieces([zh], 'zh-Hans');
  assert.ok(parts.length > 5 && parts.every((p) => p.length <= 400 && p.endsWith('，')), 'without full stops, at the commas');
  assert.equal(parts.join(''), zh);
  const word = 'x'.repeat(1000);
  assert.equal(pieces([word], 'en').join(''), word);
});

// --- In the browser ---------------------------------------------------------

/**
 * The device's speech. window.speech: said: [[the voice, the text]]; ms: how
 * long each piece takes (null: until next()); next(): the piece being said
 * ends; silent(): true when nothing is being said; fail: the error a piece
 * ends with; name(list): the device names its voices.
 */
const SPEECH = (voices) => `(() => {
  const heard = new Set(); let queue = []; let busy = null; let list = ${JSON.stringify(voices)};
  const event = (type, more) => Object.assign(new Event(type), more);
  const go = () => { if (busy || !queue.length) return; const u = busy = queue.shift(); speech.said.push([u.voice && u.voice.name, u.text, u.lang]); if (speech.fail) setTimeout(() => done(u, speech.fail), 5); else if (speech.ms != null) setTimeout(() => done(u), speech.ms); };
  const done = (u, error) => { if (busy !== u) return; busy = null; (error ? u.onerror : u.onend)?.(event(error ? 'error' : 'end', { error })); go(); };
  const speech = window.speech = { said: [], ms: null, fail: null, next: () => done(busy), silent: () => !busy && !queue.length, name(l) { list = l; for (const f of heard) f(new Event('voiceschanged')); } };
  window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
  Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: { getVoices: () => list, addEventListener: (type, f) => heard.add(f), speak(u) { queue.push(u); go(); }, cancel() { const all = [busy, ...queue].filter(Boolean); queue = []; busy = null; setTimeout(() => { for (const u of all) u.onerror?.(event('error', { error: 'interrupted' })); }); } } });
})()`;
const LINES = Array.from({ length: 120 }, (_, i) => `Paragraph ${i}.`).join('\n\n');
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': `# A\n\n${LINES}\n`, 'book.pdf': fs.readFileSync(new URL('./fixtures/trim/book.pdf', import.meta.url)), 'b.md': `# B\n\n${LINES}\n` }, env: { FAKE_CODEX_AUDIO: '1' } }); });
after(async () => { if (wb) await wb.close(); });
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
afterEach(async (t) => { if (!wb) return; if (!t.passed) for (const [i, p] of wb.pages.entries()) await shot(p, `failed-${t.name.slice(0, 16).replace(/\W/g, '')}-${i}`).catch(() => {}); await wb.reset(); });

const P = (agent) => `.agent-panel[data-agent=${agent}]`;
const reply = (agent, n) => `${P(agent)} .messages > .msg.assistant:nth-child(${n} of .assistant)`;
const READ = '[data-action=read-aloud]';
const STOP = '[data-action=stop-reading]';
async function open(agent = 'claude', { voices = MAC, init = '', ...more } = {}) {
  const page = await wb.open('a.md', { init: `${SPEECH(voices)};${init}`, ...more });
  await page.waitFor(`!!document.querySelector('.md-doc p')`);
  if (!more.phone) await show(page, agent);
  return page;
}
async function show(page, agent) {
  await page.click(`[data-activity=${agent}]`);
  await page.waitFor(`!!document.querySelector('${P(agent)} textarea.general-input')`);
}
/** Ask for replies with these texts, one after another. */
async function replies(page, agent, texts) {
  wb.script(...texts.map((text) => ({ blocks: [{ type: 'thinking', thinking: 'Never read this thought.' }, { type: 'text', text }] })));
  fs.writeFileSync(path.join(wb.tmp, 'codex-script.json'), JSON.stringify(texts.map((text) => ({ text, pause: 0 }))));
  const had = await page.eval(`document.querySelectorAll('${P(agent)} .messages > .msg.assistant').length`);
  for (const [i] of texts.entries()) {
    await page.eval(`document.querySelector('${P(agent)} textarea.general-input').focus()`);
    await page.type(`question ${i}`);
    await page.click(`${P(agent)} [data-action=send]`);
    await page.waitFor(`document.querySelectorAll('${P(agent)} .messages > .msg.assistant .reply-tools').length === ${had + i + 1} && !document.querySelector('.agent-panel .running-line')`);
  }
}
/** A button of a reply, clicked where it stands once the chat is still. */
async function press(page, scope, sel) {
  await page.waitFor(`!!document.querySelector(${q(`${scope} ${sel}`)})`);
  const at = () => page.eval(`(() => { const r = document.querySelector(${q(`${scope} ${sel}`)}).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  let [x, y] = await at();
  for (let n = 0; n < 2;) { await sleep(60); const now = await at(); n = now[1] === y ? n + 1 : 0; [x, y] = now; }
  await page.clickAt(x, y);
}
const said = (page) => page.eval('window.speech.said.map((x) => x[1])');
const reading = (page) => page.eval(`[...document.querySelectorAll('.messages > .msg.assistant')].map((m) => !!m.querySelector('${STOP}'))`);

test('a reply is read from its first paragraph to its last: no thinking, code or displayed formulas, formulas in a line as written, what links show', { skip, timeout: 90000 }, async () => {
  const page = await open();
  await replies(page, 'claude', [[
    '## The bound', 'Let $x^2 \\le 1$ be as in [the proof](<a.md:3>). Then **it holds**:', '$$\\int_0^1 f = 2$$', '```js\nconst never = 1;\n```',
    '- first `item`\n- second item\n  1. nested', '| a | b |\n|---|---|\n| one | two |', '> quoted words', 'The end.'].join('\n\n')]);
  await page.eval('window.speech.ms = 5');
  await press(page, reply('claude', 1), READ);
  await page.waitFor(`window.speech.said.length >= 9 && window.speech.silent() && !document.querySelector('${STOP}')`);
  assert.deepEqual(await said(page), ['The bound', 'Let x^2 \\le 1 be as in the proof. Then it holds:', 'first item', 'second item', 'nested', 'a, b', 'one, two', 'quoted words', 'The end.']);
  assert.deepEqual(await page.eval('[...new Set(window.speech.said.map((x) => x[0] + " " + x[2]))]'), ['Samantha en-US']);
  await page.waitFor(`!!document.querySelector('${reply('claude', 1)} ${READ}')`);
});

test('each reply by a voice of its language; where the device has none, no button', { skip, timeout: 90000 }, async () => {
  const page = await open();
  const texts = ['The theorem holds.', '该定理对所有情形成立，见 Theorem 2。', 'La démonstration est dans la section 2, avec les détails.', 'Теорема верна для всех случаев.', 'Der Satz gilt für alle und ist scharf.'];
  await replies(page, 'claude', texts);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.messages > .msg.assistant')].map((m) => !!m.querySelector('${READ}'))`), [true, true, true, false, false]);
  await page.eval('window.speech.ms = 5');
  for (const n of [1, 2, 3]) { await press(page, reply('claude', n), READ); await page.waitFor(`window.speech.said.length === ${n} && !document.querySelector('${STOP}')`); }
  assert.deepEqual(await page.eval('window.speech.said.map((x) => x[0])'), ['Samantha', 'Tingting', 'Thomas']);
  // Four buttons and the time beside each other, also in the narrowest sidebar.
  await page.eval(`document.querySelector('.sidebar').style.width = '240px'`);
  await sleep(300);
  for (const m of await page.eval(`[...document.querySelectorAll('.messages > .msg.assistant')].map((m) => { const t = m.querySelector('.msg-time'); const b = m.querySelector('.reply-tools button').getBoundingClientRect(); return { text: t.textContent, cut: t.scrollWidth > t.clientWidth, room: b.left - t.getBoundingClientRect().right }; })`)) assert.ok(!m.cut && m.room >= 4, JSON.stringify(m));
  // The device names its voices later, or loses them.
  await page.eval(`window.speech.name(${JSON.stringify([v('Anna', 'de-DE')])})`);
  await page.waitFor(`[...document.querySelectorAll('.messages > .msg.assistant')].map((m) => !!m.querySelector('${READ}')).join() === 'false,false,false,false,true'`);
  await page.eval('window.speech.name([])');
  await page.waitFor(`!document.querySelector('${READ}')`);
});

test('a browser without voices, or without speech, has no button', { skip, timeout: 90000 }, async () => {
  const none = await open('claude', { voices: [] });
  await replies(none, 'claude', ['The theorem holds.']);
  assert.equal(await none.eval(`!!document.querySelector('[data-action=branch]') && !document.querySelector('${READ}')`), true);
  const bare = await wb.open('a.md', { init: 'delete window.speechSynthesis; Object.defineProperty(window, "speechSynthesis", { value: undefined });' });
  await show(bare, 'claude');
  await replies(bare, 'claude', ['The theorem holds.']);
  assert.equal(await bare.eval(`!!document.querySelector('[data-action=branch]') && !document.querySelector('${READ}')`), true);
});

for (const agent of ['claude', 'codex', 'antigravity']) {
  test(`${agent}: started, stopped half-way, another one started; the button stands last`, { skip, timeout: 90000 }, async () => {
    const page = await open(agent);
    await replies(page, agent, ['Alpha one.\n\nAlpha two.\n\nAlpha three.', 'Beta one.\n\nBeta two.']);
    const first = agent === 'antigravity' ? await page.eval(`[...document.querySelectorAll('${P(agent)} .messages > .msg.assistant [data-reply-text]')].map((e) => e.textContent.trim())`) : null;
    assert.equal(await page.eval(`document.querySelector('${reply(agent, 1)} .reply-tools').lastElementChild.matches('${READ}')`), true);
    await press(page, reply(agent, 1), READ);
    assert.deepEqual(await reading(page), [true, false]);
    await shot(page, `${agent}-reading`);
    await page.eval('window.speech.next()');
    if (agent !== 'antigravity') {
      assert.deepEqual(await said(page), ['Alpha one.', 'Alpha two.']);
      await press(page, reply(agent, 1), STOP);
      await page.waitFor('window.speech.silent()');
      assert.deepEqual(await reading(page), [false, false]);
      await press(page, reply(agent, 1), READ);
      await press(page, reply(agent, 2), READ);
      assert.deepEqual(await reading(page), [false, true], 'one at a time');
      await sleep(50);
      assert.deepEqual(await said(page), ['Alpha one.', 'Alpha two.', 'Alpha one.', 'Beta one.'], 'again from its beginning; what was stopped says nothing more');
      await page.eval('window.speech.ms = 1; window.speech.next()');
      await page.waitFor(`window.speech.silent() && !document.querySelector('${STOP}')`);
      assert.deepEqual((await said(page)).slice(4), ['Beta two.']);
    } else assert.ok(first.join(' ').includes((await said(page))[0]), 'what the reply shows');
  });
}

test('a very long reply is read to its end', { skip, timeout: 120000 }, async () => {
  const page = await open();
  const paragraph = (i) => Array.from({ length: 20 }, (_, k) => `Sentence ${i}.${k} of this long reply says that the estimate holds in this case too.`).join(' ');
  const text = Array.from({ length: 60 }, (_, i) => paragraph(i)).join('\n\n');
  await replies(page, 'claude', [text]);
  await page.eval('window.speech.ms = 1');
  await press(page, reply('claude', 1), READ);
  await page.waitFor(`window.speech.said.length > 100 && window.speech.silent() && !document.querySelector('${STOP}')`, 60000);
  const all = await said(page);
  assert.ok(all.every((s) => s.length <= 400));
  assert.equal(all.join(' '), text.replace(/\s+/g, ' '));
});

test('scrolling, other documents, other panels and a following reply leave it alone; another conversation stops it', { skip, timeout: 120000 }, async () => {
  const page = await open();
  await replies(page, 'claude', ['Alpha one.\n\nAlpha two.', 'Beta one.\n\nBeta two.']);
  const on = async (what) => { await sleep(150); assert.deepEqual(await page.eval('[window.speech.silent(), window.speech.said.length]'), [false, 1], what); };
  await press(page, reply('claude', 2), READ);
  await page.eval(`document.querySelector('.md-doc').closest('[class*=scroll], .md-scroll, .doc-body')?.scrollBy(0, 900); document.querySelector('.messages').scrollTop = 0`);
  await on('scrolled');
  await page.click('[data-activity=files]');
  await wb.file(page, 'b.md');
  await wb.file(page, 'book.pdf');
  await page.waitFor(`!!document.querySelector('.pdf-scroll canvas, .pdfViewer canvas')`);
  const at = `[...document.querySelectorAll('.pdf-scroll, .pdfViewer')].map((e) => e.closest('.pdf-scroll') || e.parentElement).find((e) => e.scrollHeight > e.clientHeight)`;
  await page.eval(`${at}.scrollTop = 700`);
  await page.waitFor(`${at}.scrollTop > 600`);
  await on('another document, a PDF scrolled');
  await page.click('[data-activity=claude]');
  await page.waitFor(`!!document.querySelector('${reply('claude', 2)} ${STOP}')`);
  await on('the files meanwhile');
  await replies(page, 'claude', []);
  wb.script({ blocks: [{ type: 'text', text: 'Gamma.' }] });
  await wb.ask(page, 'one more');
  await page.waitFor(`document.querySelectorAll('.messages > .msg.assistant .reply-tools').length === 3 && !document.querySelector('.agent-panel .running-line')`);
  await sleep(1300);
  await on('the next reply came');
  assert.deepEqual(await reading(page), [false, true, false]);
  // Another agent's conversation, and a new one.
  await show(page, 'codex');
  await page.waitFor('window.speech.silent()');
  await show(page, 'claude');
  assert.deepEqual(await reading(page), [false, false, false]);
  await press(page, reply('claude', 2), READ);
  await page.click(`${P('claude')} .conv-new`);
  await page.waitFor('window.speech.silent()');
});

test('a reply that is retried or rewound away is not read on', { skip, timeout: 90000 }, async () => {
  const page = await open();
  await replies(page, 'claude', ['Alpha one.\n\nAlpha two.']);
  await press(page, reply('claude', 1), READ);
  wb.script({ blocks: [{ type: 'text', text: 'Another answer.' }] });
  await press(page, reply('claude', 1), '[data-action=retry]');
  await page.waitFor(`!!document.querySelector('dialog [data-action=confirm-retry], [role=dialog] .btn.primary')`);
  await page.click(`[role=dialog] .btn.primary`);
  await page.waitFor(`document.querySelector('${reply('claude', 1)}')?.textContent.includes('Another answer.')`);
  await page.waitFor('window.speech.silent()');
  assert.deepEqual(await reading(page), [false]);
});

test('a recording stops it, as does leaving the page; another tab that reads does too', { skip, timeout: 90000 }, async () => {
  const page = await open('codex', { init: MIC });
  await replies(page, 'codex', ['Alpha one.\n\nAlpha two.']);
  await press(page, reply('codex', 1), READ);
  await page.click(`${P('codex')} [data-action=record]`);
  await page.waitFor('window.mic.open > 0 && window.speech.silent()');
  assert.deepEqual(await reading(page), [false]);
  await sleep(450);
  await page.click(`${P('codex')} [data-action=record]`);
  await page.waitFor(`!document.querySelector('.rec-strip')`);
  await press(page, reply('codex', 1), READ);
  const other = await open('codex');
  await other.waitFor(`!!document.querySelector('${reply('codex', 1)}')`);
  await press(other, reply('codex', 1), READ);
  await page.waitFor('window.speech.silent()');
  assert.equal(await other.eval('window.speech.silent()'), false);
  // (In Chrome the tab that stops can silence the one that begins.)
  await other.eval('window.speech.said.length = 0; window.speechSynthesis.cancel()');
  await other.waitFor(`window.speech.said.length === 1 && !!document.querySelector('${STOP}')`);
  await other.eval(`window.dispatchEvent(new PageTransitionEvent('pagehide'))`);
  await other.waitFor(`window.speech.silent() && !document.querySelector('${STOP}')`);
});

test('a device that can\'t say it tells so; on a phone a tap on the reply shows the button', { skip, timeout: 90000 }, async () => {
  const page = await open();
  await replies(page, 'claude', ['Alpha one.\n\nAlpha two.']);
  await page.eval(`window.speech.fail = 'synthesis-failed'`);
  await press(page, reply('claude', 1), READ);
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('could not read the reply aloud'))`);
  assert.deepEqual([await reading(page), await said(page)], [[false], ['Alpha one.']]);

  const phone = await open('claude', { phone: true });
  await phone.click('[data-action=open-drawer]');
  await phone.waitFor(`!!document.querySelector('.m-drawer [data-pane=claude]')`);
  await phone.click('.m-drawer [data-pane=claude]');
  await phone.waitFor(`!!document.querySelector('${reply('claude', 1)}')`);
  await sleep(400);
  await phone.click(`${reply('claude', 1)} [data-reply-text] p`);
  await phone.waitFor(`getComputedStyle(document.querySelector('${reply('claude', 1)} .reply-tools')).opacity === '1'`);
  await phone.click(`${reply('claude', 1)} ${READ}`);
  await phone.waitFor(`!!document.querySelector('${STOP}') && !window.speech.silent()`);
  await shot(phone, 'phone-reading');
  // The drawer closed, to read the document: it goes on.
  await phone.eval('history.back()');
  await sleep(600);
  assert.equal(await phone.eval('window.speech.silent()'), false);
});
