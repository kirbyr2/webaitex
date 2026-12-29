// A Note's first line (update39 §7): links to agent replies, clicked through
// to the passage, and for a compiled PDF the source only.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, paperSkip, q, sleep } from './fixtures/workbench.mjs';
import { parseReplyRef, replyRef, refWithRanges, replyLinkSource, shortReplyLabel, sentencesAround } from '../shared/replyref.js';
import { formatLocation, noteSource } from '../shared/message.js';
import { plainLinks } from '../shared/fileref.js';
import { ReplyNames, nameReplies, namedReply } from '../server/agents/replynames.js';
import { findReply } from '../server/convpage.js';

const { renderMarkdown } = await import('../web/markdown.js');

const UUID = '019c0000-1111-7222-8333-444455556666';

test('references: written and read; files in folders called claude or codex are files', () => {
  const ref = refWithRanges(replyRef('codex', UUID, ['turn/1', 'msg_07']), [[1473, 1487]]);
  assert.equal(ref, `codex/${UUID}/turn%2F1/msg_07#text=1473-1487`);
  assert.deepEqual(parseReplyRef(ref), { agent: 'codex', sessionId: UUID, ids: ['turn/1', 'msg_07'], base: `codex/${UUID}/turn%2F1/msg_07`, ranges: [[1473, 1487]] });
  assert.deepEqual(parseReplyRef('antigravity/s-1/ab-cd-1#text=3-3;9-12').ranges, [[3, 3], [9, 12]]);
  assert.equal(parseReplyRef(`claude/${UUID}/msg_1`).ids[0], 'msg_1');
  assert.deepEqual(parseReplyRef('claude/s-1/msg_1', { sure: true }).ids, ['msg_1'], 'known to be one');
  for (const x of ['claude/notes.md', 'claude/skills/a.md', 'codex/a/b/c.tex:12', 'gemini/a/b#text=1-2', 'claude/a/b/c#text=1-2', 'codex/a/b#text=1-2', 'claude/%E0/b#text=1-2', '', null]) assert.equal(parseReplyRef(x), null, String(x));
});

test('the first line: a label and the full reference; the file name alone in a file link’s label; the PDF beside the source only when the paper is not certain', () => {
  const reply = (label) => ({ reply: { agent: 'codex', ref: 'codex/a/b/c#text=1-4', label } });
  assert.equal(formatLocation(reply('GPT’s reply · A [b] \\ c\nd')), '[GPT’s reply · A \\[b\\] \\\\ c d](<codex/a/b/c#text=1-4>)');
  assert.equal(formatLocation(reply()), '[GPT’s reply](<codex/a/b/c#text=1-4>)');
  assert.equal(replyLinkSource('x', 'claude/a/b#text=1-2'), '[x](<claude/a/b#text=1-2>)');
  const pdf = { pdfPath: 'out/main.pdf', page: 4, source: { file: 'sections/intro.tex', startLine: 214, endLine: 218 } };
  assert.equal(formatLocation({ ...pdf, onePaper: true }), '[intro.tex:214-218](<sections/intro.tex:214-218>)');
  assert.equal(formatLocation(pdf), '[intro.tex:214-218](<sections/intro.tex:214-218>) · [main.pdf#page=4](<out/main.pdf#page=4>)');
  assert.equal(formatLocation({ pdfPath: 'out/main.pdf', page: 4, onePaper: true }), '[main.pdf#page=4](<out/main.pdf#page=4>)', 'no source: its page');
  assert.equal(formatLocation({ pdfPath: 'main.pdf', page: 2, beamer: true, onePaper: true, frame: { file: 'talk.tex', startLine: 3, endLine: 9 } }), '[talk.tex:3-9](<talk.tex:3-9>)');
  assert.deepEqual(noteSource('[intro.tex:214-218](<sections/intro.tex:214-218>)'), { file: 'sections/intro.tex', start: 214, end: 218, pdf: null });
  assert.equal(noteSource('[GPT’s reply](<codex/a/b/c#text=1-4>)'), null);
  assert.equal(plainLinks('[GPT’s reply · T](<codex/a/b/c#text=1-4>) Why?'), 'GPT’s reply · T Why?');
});

test('in the chat: the label, one line of it; the whole link is copied; code, brackets and formulas in a title are text', () => {
  const ref = `codex/${UUID}/t/m#text=1473-1487`;
  const text = (html) => html.replace(/<[^>]+>/g, '');
  const long = 'GPT’s reply · Proof of the uniform frequency estimate';
  const html = renderMarkdown(`[${long}](<${ref}>)`);
  assert.equal(text(html), 'GPT’s reply · Proof of the unif…');
  assert.match(html, new RegExp(`data-reply-link="${ref}" data-label="${long}" data-tex="\\[${long}\\]\\(&lt;${ref}&gt;\\)"`));
  assert.equal(shortReplyLabel('GPT 的回复 · 频率局部化一致估计的证明思路'), 'GPT 的回复 · 频率局部化一致估计…');
  assert.equal(shortReplyLabel('GPT’s reply'), 'GPT’s reply');
  const odd = renderMarkdown(`See [Claude’s reply · \`a_b\` $x$ \\[1\\] *k*](<claude/${UUID}/m#text=0-4>).`);
  assert.match(odd, /data-label="Claude’s reply · `a_b` \$x\$ \[1\] \*k\*"/);
  assert.equal(text(renderMarkdown('`[x](<claude/a/b#text=1-2>)`')), '[x](&lt;claude/a/b#text=1-2&gt;)', 'code stays code');
  assert.match(renderMarkdown('[`notes.md:3`](<claude/notes.md:3>) and [n](claude/notes.md)'), /data-file-ref="claude\/notes\.md:3"[^]*data-file-ref="claude\/notes\.md"/);
});

test('a few sentences around a passage', () => {
  const s = 'One is first. Two is here. Three has the words in it. Four follows. Five ends.';
  const at = s.indexOf('the words');
  assert.equal(s.slice(...sentencesAround(s, at, at + 9)), 'Two is here. Three has the words in it. Four follows.');
  assert.equal(s.slice(...sentencesAround(s, 0, 3)), 'One is first. Two is here.');
  const zh = '第一句。第二句。这里是重点。第四句。第五句。';
  assert.equal(zh.slice(...sentencesAround(zh, zh.indexOf('重点'), zh.indexOf('重点') + 2)), '第二句。这里是重点。第四句。');
  const run = 'word '.repeat(400);
  const [a, b] = sentencesAround(run, 1000, 1004);
  assert.ok(1000 - a <= 300 && b - 1004 <= 300 && run[a - 1] === ' ', `${a} ${b}`);
});

test('Antigravity’s replies are named by what they say: the same live and in the history, never taken for another', () => {
  const user = (text) => ({ role: 'user', text });
  const replies = (...texts) => ({ role: 'assistant', items: texts.flatMap((text) => [{ kind: 'reasoning', text: 'Hm.' }, { kind: 'assistant', text }]) });
  const live = new ReplyNames();
  live.message('Go on');
  const names = ['Let me look.', 'Done.', 'Let me  look.'].map((x) => live.reply(x));
  const history = () => nameReplies([user('Start'), replies('Done.'), user('Go  on'), replies('Let me look.', 'Done.', 'Let me look.')]);
  const refs = (h) => h.flatMap((m) => (m.items || []).filter((i) => i.ref).map((i) => i.ref));
  assert.deepEqual(refs(history()).slice(1), names, 'after a reload or a restart too');
  assert.equal(new Set(refs(history())).size, 4, 'each its own');
  const h = history();
  assert.equal(namedReply(h, names[1]), h[3].items[3]);
  // The same words after the same message, twice: which one an earlier reference meant cannot be told.
  const twice = nameReplies([user('Go on'), replies('Done.'), user('Go on'), replies('Done.')]);
  const [first, second] = refs(twice);
  assert.notEqual(first, second);
  assert.equal(namedReply(twice, first), twice[1].items[1]);
  assert.equal(namedReply(twice, names[1]), null);
  // Other words before it (two messages the history joins): the only reply with these words.
  assert.equal(namedReply(nameReplies([user('Go on, please'), replies('Done.')]), names[1])?.text, 'Done.');
  assert.equal(namedReply(h, 'ffff-ffff-1'), null);
});

test('a reply is looked up by all of its ids', () => {
  const codex = [{ role: 'assistant', turnId: 't1', items: [{ kind: 'assistant', id: 'a', text: 'One' }] }, { role: 'assistant', turnId: 't2', items: [{ kind: 'assistant', id: 'a', text: 'Two' }, { kind: 'reasoning', id: 'b', text: 'x' }] }];
  assert.deepEqual(findReply(codex, { agent: 'codex', ids: ['t2', 'a'] }), { ids: ['t2', 'a'], texts: ['Two'] });
  assert.equal(findReply(codex, { agent: 'codex', ids: ['t2', 'b'] }), null);
  const claude = [{ role: 'assistant', items: [{ kind: 'assistant', id: 'm1:0', text: 'A' }, { kind: 'tool', id: 'm1:1' }, { kind: 'assistant', id: 'm1:2', text: 'B' }] }];
  assert.deepEqual(findReply(claude, { agent: 'claude', ids: ['m1'] }).texts, ['A', 'B']);
  assert.equal(findReply(claude, { agent: 'claude', ids: ['m2'] }), null);
});

// ---------------------------------------------------------------------------

const PAPER = (body, cls = 'article', head = '') => `\\documentclass{${cls}}\n${head}\\begin{document}\n${body}\n\\end{document}\n`;
let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: {
    'a.md': '# Heading\n\nWords.\n',
    'one/main.tex': PAPER('First words of the paper.\n\n\\input{sections/intro}\n\\newpage\n\nLast words here.'),
    'one/sections/intro.tex': 'Alpha bravo charlie delta echo.\n\nFoxtrot golf hotel india juliet.\n',
    'two/a.tex': PAPER('\\setcounter{equation}{4}\n\\input{shared}'),
    'two/b.tex': PAPER('\\setcounter{equation}{7}\n\\input{shared}'),
    'two/shared.tex': 'Kilo lima mike november oscar.\n\\begin{equation}\\label{eq:s} x=1 \\end{equation}\n',
    'talk.tex': PAPER('\\begin{frame}{Title}\nPapa quebec romeo sierra.\n\\end{frame}', 'beamer'),
  } });
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const panel = (agent) => `.agent-panel[data-agent=${agent}]`;
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const save = (dir, id, value) => { fs.mkdirSync(path.join(wb.tmp, dir), { recursive: true }); fs.writeFileSync(path.join(wb.tmp, dir, `${id}.json`), JSON.stringify(value)); };
const thread = (n) => `019c0000-0000-7000-8000-${String(n).padStart(12, '0')}`;
/** A Codex conversation of its own: turns [asked, answered]. */
function codexThread(id, turns, preview = turns[0][0]) {
  const now = Math.floor(Date.now() / 1000);
  save('codex', id, { id, cwd: wb.repo, preview, createdAt: now, updatedAt: now, turns: turns.map(([a, b], i) => ({ id: `t${i}`, startedAt: now, status: 'completed', items: [{ type: 'userMessage', id: `u${i}`, content: [{ type: 'text', text: a }] }, { type: 'agentMessage', id: `r${i}`, text: b }] })) });
}
function claudeSession(id, turns) {
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  let last = null;
  const line = (e) => { const uuid = `${id}-${Math.random().toString(36).slice(2)}`; const l = JSON.stringify({ ...e, uuid, parentUuid: last, sessionId: id, cwd: wb.repo, timestamp: new Date().toISOString() }); last = uuid; return l; };
  fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${turns.flatMap(([a, b], i) => [line({ type: 'user', message: { role: 'user', content: a } }), line({ type: 'assistant', message: { id: `msg_${i}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text: b }] } })]).join('\n')}\n`);
}
/** Show an agent's panel, on a conversation or (null) a new one. */
async function show(page, agent, id) {
  if (!(await page.eval(`!!document.querySelector('${panel(agent)}')`))) await page.click(`[data-activity=${agent}]`);
  await page.waitFor(`!!document.querySelector('${panel(agent)} textarea.general-input')`);
  if (id === undefined || (await page.eval(`document.querySelector('${panel(agent)}').dataset.sessionId || null`)) === id) return;
  if (await page.eval(`!!document.querySelector('${panel(agent)}').dataset.sessionId`)) await page.click(`${panel(agent)} button[aria-label="Start a new conversation"]`);
  if (id === null) { await page.waitFor(`!document.querySelector('${panel(agent)}').dataset.sessionId`); return; }
  await page.waitFor(`!!document.querySelector('${panel(agent)} .session-item[data-session="${id}"]')`);
  await page.eval(`document.querySelector('${panel(agent)} .session-item[data-session="${id}"]').click()`);
  await page.waitFor(`document.querySelector('${panel(agent)}').dataset.sessionId === ${q(id)} && !!document.querySelector('${panel(agent)} .msg.assistant [data-reply-ref]')`);
}
/** Select words of a reply and quote them (a middle click on the selection). */
async function quote(page, agent, words) {
  const at = await page.waitFor(`(() => {
    for (const b of document.querySelectorAll('${panel(agent)} [data-reply-ref]')) {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const i = n.nodeValue.indexOf(${q(words)});
        if (i < 0) continue;
        n.parentElement.scrollIntoView({ block: 'center' });
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${words.length});
        getSelection().removeAllRanges(); getSelection().addRange(r);
        const c = r.getClientRects()[0];
        return { x: c.left + c.width / 2, y: c.top + c.height / 2 };
      }
    }
    return null;
  })()`);
  const n = await page.eval(`document.querySelectorAll('${panel(agent)} .note-card').length`);
  await page.clickAt(at.x, at.y, { button: 'middle' });
  await page.waitFor(`document.querySelectorAll('${panel(agent)} .note-card').length === ${n + 1}`);
}
/** Send the draft; the first link of the message as the chat shows it. */
async function sent(page, agent, words) {
  await page.eval(`document.querySelector('${panel(agent)} textarea.general-input').focus()`);
  await page.type(words);
  await page.click(`${panel(agent)} [data-action=send]`);
  const m = `[...document.querySelectorAll('${panel(agent)} .msg.user')].findLast((e) => e.textContent.includes(${q(words.split('[')[0])}))`; // (a link shows its label only)
  await page.waitFor(`!!${m}`);
  await wb.idle(page);
  return page.eval(`(() => { const a = ${m}.querySelector('a.reply-link'); return a && { shown: a.textContent, source: a.dataset.tex, ref: a.dataset.replyLink, line: getComputedStyle(a).whiteSpace }; })()`);
}
const last = (agent, words) => `[...document.querySelectorAll('${panel(agent)} .msg.user')].findLast((e) => e.textContent.includes(${q(words)})).querySelector('a.reply-link')`;
/** The passage just gone to: its highlight is on these words, in view. */
async function at(page, agent, id, words) {
  await page.waitFor(`document.querySelector('${panel(agent)}')?.dataset.sessionId === ${q(id)} && !!document.querySelector('${panel(agent)} .reply-hl.flash')`, 20000);
  const r = await page.waitFor(`(() => {
    const h = document.querySelector('${panel(agent)} .reply-hl.flash'); if (!h) return null;
    const box = h.getBoundingClientRect(); const list = document.querySelector('${panel(agent)} .messages').getBoundingClientRect();
    if (box.top < list.top || box.bottom > list.bottom) return null;
    for (const b of document.querySelectorAll('${panel(agent)} [data-reply-ref]')) {
      const w = document.createTreeWalker(b, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        const i = n.nodeValue.indexOf(${q(words)}); if (i < 0) continue;
        const g = document.createRange(); g.setStart(n, i); g.setEnd(n, i + ${words.length});
        const c = g.getClientRects()[0];
        if (Math.abs(c.left - box.left) < 2 && Math.abs(c.top - box.top) < 3) return b.dataset.replyRef;
      }
    }
    return null;
  })()`, 4000);
  await page.waitFor(`!document.querySelector('.reply-hl.flash')`, 5000);
  return r;
}
async function hover(page, link) {
  await page.eval(`${link}.scrollIntoView({ block: 'center' })`);
  await page.eval(`${link}.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`);
  await page.waitFor(`!!document.querySelector('.file-ref-preview .frp-body')`, 15000);
  const r = await page.eval(`(() => { const p = document.querySelector('.file-ref-preview'); return { parts: [...p.children].map((c) => c.textContent), marked: [...p.querySelectorAll('mark, .marked')].map((e) => e.dataset.tex || e.textContent).join('') }; })()`);
  await page.eval(`document.body.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }))`);
  await page.waitFor(`!document.querySelector('.file-ref-preview')`);
  return r;
}

test('a Note on a reply: the short label in the same conversation, the title for another; hover, click to the passage, an older reply, a hidden agent, a deleted conversation', { skip, timeout: 240000 }, async () => {
  const [T, GONE, LONG] = [thread(1), thread(2), thread(3)];
  const title = 'Tic-tac-toe fixes';
  codexThread(T, Array.from({ length: 60 }, (_, i) => [i ? `Question ${i}` : title, `Answer ${i} begins here. It has a second sentence ${i}. The passage number ${i} is what matters. A fourth sentence follows ${i}. And a fifth.\n\n${'More words to fill the view. '.repeat(12)}`]));
  codexThread(GONE, [['Soon gone', 'Nothing lasts for ever, they say.']]);
  const longTitle = 'A conversation whose title goes on and on, well past what one line of the chat can show at once';
  codexThread(LONG, [[longTitle, 'A short answer to a long title.']]);
  claudeSession('claude-1', [['Alpha question', 'First of Claude: the bound $\\|u\\|\\le C$ holds in [main.tex:3](main.tex:3) too. Then more words.']]);
  const page = await wb.open('a.md');
  await show(page, 'codex', T);
  await quote(page, 'codex', 'passage number 59');
  // Send preview says what will be sent.
  const same = await sent(page, 'codex', 'Same conversation');
  assert.deepEqual([same.shown, same.source], ['GPT’s reply', `[GPT’s reply](<${same.ref}>)`]);
  assert.match(same.ref, new RegExp(`^codex/${T}/t59/r59#text=\\d+-\\d+$`));
  // In Claude Code's conversation: with the title.
  await quote(page, 'codex', 'passage number 58');
  await show(page, 'claude', 'claude-1');
  // Writing the Note's question here stays here.
  await page.click(`${panel('claude')} .note-card .note-input`);
  await page.type('Why does this hold?');
  await sleep(300);
  assert.equal(await page.eval(`document.querySelector('.agent-panel').dataset.agent + document.activeElement.value`), 'claudeWhy does this hold?');
  const other = await sent(page, 'claude', 'Other agent');
  assert.deepEqual([other.shown, other.source], [`GPT’s reply · ${title}`, `[GPT’s reply · ${title}](<${other.ref}>)`]);
  const got = fs.readFileSync(path.join(wb.tmp, 'claude.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).in).filter((m) => m && m.type === 'user' && JSON.stringify(m).includes('Other agent')).map((m) => m.message.content);
  assert.equal(got.map((c) => (typeof c === 'string' ? c : c.map((x) => x.text).join(''))).join(), `${other.source}\n> passage number 58\n\nWhy does this hold?\n\n---\n\nOther agent`, 'what the agent got');
  const card = await hover(page, last('claude', 'Other agent'));
  assert.deepEqual([card.parts[0], card.parts[2], card.marked], [`GPT’s reply · ${title}`, other.ref, 'passage number 58']);
  assert.equal(card.parts[1], '… It has a second sentence 58. The passage number 58 is what matters. A fourth sentence follows 58. …');
  await shot(page, 'reply-hover');
  // Copying the message gives the whole link.
  assert.match(await page.eval(`(() => { const m = ${last('claude', 'Other agent')}.closest('.user-md'); const r = document.createRange(); r.selectNodeContents(m); getSelection().removeAllRanges(); getSelection().addRange(r); const d = new DataTransfer(); m.dispatchEvent(new ClipboardEvent('copy', { clipboardData: d, bubbles: true, cancelable: true })); getSelection().removeAllRanges(); return d.getData('text/plain'); })()`), new RegExp(`^\\[GPT’s reply · ${title}\\]\\(<codex/`));
  await page.click(`${panel('claude')} .msg.user a.reply-link`);
  assert.equal(await at(page, 'codex', T, 'passage number 58'), `codex/${T}/t58/r58`);
  // Claude's reply, quoted to Codex; a formula and a link in it.
  await show(page, 'claude', 'claude-1');
  await quote(page, 'claude', 'First of Claude');
  await show(page, 'codex', T);
  const back = await sent(page, 'codex', 'From Claude');
  assert.equal(back.shown, 'Claude’s reply · Alpha question');
  assert.match(back.ref, /^claude\/claude-1\/msg_0#text=/);
  assert.match((await hover(page, last('codex', 'From Claude'))).parts[1], /^First of Claude: the bound .*main\.tex too\. Then more words\.$/s);
  // An older reply, not loaded; from a link typed by hand (as an agent would write it), with a formula or not.
  await show(page, 'claude', 'claude-1');
  const a = 'Answer 2 begins here. It has a second sentence 2. The '.length;
  await sent(page, 'claude', `Old [GPT’s reply](<codex/${T}/t2/r2#text=${a}-${a + 16}>)`);
  assert.equal(await page.eval(`document.querySelectorAll('${panel('codex')} [data-reply-ref]').length`), 0);
  await page.eval(`${last('claude', 'Old ')}.click()`);
  assert.equal(await at(page, 'codex', T, 'passage number 2'), `codex/${T}/t2/r2`);
  assert.equal(await page.eval(`!!document.querySelector('${panel('codex')} [data-seq="118"]')`), false, 'around it only');
  // A very long title: short in the chat, whole in the card and in what is sent.
  await show(page, 'codex', LONG);
  await quote(page, 'codex', 'A short answer');
  await show(page, 'claude', 'claude-1');
  const long = await sent(page, 'claude', 'Long title');
  assert.equal(long.shown, 'GPT’s reply · A conversation wh…');
  assert.equal(long.source, `[GPT’s reply · ${longTitle}](<${long.ref}>)`);
  assert.equal((await hover(page, last('claude', 'Long title'))).parts[0], `GPT’s reply · ${longTitle}`);
  assert.equal(await page.eval(`${last('claude', 'Long title')}.getClientRects().length`), 1, 'one line');
  await shot(page, 'reply-links');
  // Codex hidden in the sidebar: its panel opens on the reply all the same, and stays hidden there.
  await wb.put('/api/settings', { activityIcons: ['files', 'claude', 'git'] });
  await page.waitFor(`!document.querySelector('[data-activity=codex]')`);
  await page.eval(`${last('claude', 'Other agent')}.click()`);
  assert.equal(await at(page, 'codex', T, 'passage number 58'), `codex/${T}/t58/r58`);
  assert.equal(await page.eval(`!!document.querySelector('[data-activity=codex]') || !!document.querySelector('[role=dialog]')`), false);
  await wb.put('/api/settings', { activityIcons: null });
  await page.waitFor(`!!document.querySelector('[data-activity=codex]')`);
  // Deleted: grey, says so, goes nowhere.
  await show(page, 'claude', 'claude-1');
  const ok = `codex/${GONE}/t0/r0#text=0-12`;
  await sent(page, 'claude', `Later gone [GPT’s reply · Soon gone](<${ok}>), and [never there](<codex/${T}/t99/r99#text=0-3>)`);
  await page.waitFor(`document.querySelectorAll('${panel('claude')} a.reply-link.gone').length === 1`);
  fs.rmSync(path.join(wb.tmp, 'codex', `${GONE}.json`));
  await sleep(200);
  await page.goto(wb.url('a.md'));
  await page.waitFor(`document.querySelector('${panel('claude')}')?.dataset.sessionId === 'claude-1'`);
  // (The server keeps a conversation it has read for half a minute.)
  await page.waitFor(`document.querySelectorAll('${panel('claude')} a.reply-link.gone').length >= 1`);
  const gone = `[...document.querySelectorAll('${panel('claude')} a.reply-link')].find((e) => e.dataset.replyLink === ${q(`codex/${T}/t99/r99#text=0-3`)})`;
  assert.deepEqual(await page.eval(`[${gone}.title, ${gone}.getAttribute('aria-disabled'), getComputedStyle(${gone}).color === getComputedStyle(${last('claude', 'Other agent')}).color]`), ['This reply can no longer be found', 'true', false]);
  await page.eval(`${gone}.click()`);
  await page.waitFor(`document.querySelector('.toast')?.textContent.includes('This reply can no longer be found')`);
  assert.equal(await page.eval(`document.querySelector('${panel('claude')}').dataset.sessionId`), 'claude-1');
  await wb.restart();
  await page.goto(wb.url('a.md'));
  await page.waitFor(`document.querySelector('${panel('claude')}')?.dataset.sessionId === 'claude-1'`);
  await page.waitFor(`document.querySelectorAll('${panel('claude')} a.reply-link.gone').length === 2`);
  await shot(page, 'reply-gone');
  assert.deepEqual(page.errors, []);
});

test('Send preview says what will be sent: the label for the conversation shown, in the interface language', { skip, timeout: 120000 }, async () => {
  const T = thread(11);
  codexThread(T, [['Rate limits', 'One short answer.']]);
  await wb.put('/api/settings', { uiLanguage: 'zh' });
  try {
    const page = await wb.open('a.md');
    await page.click('[data-activity=codex]');
    await page.waitFor(`!!document.querySelector('.session-item[data-session="${T}"]')`);
    await page.eval(`document.querySelector('.session-item[data-session="${T}"]').click()`);
    await quote(page, 'codex', 'short answer');
    const preview = async (agent) => {
      await page.click(`${panel(agent)} .split-btn .arrow`);
      await page.waitFor(`!!document.querySelector('.send-menu .pop-item')`);
      await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => /预览/.test(b.textContent)).click()`);
      await page.waitFor(`document.querySelectorAll('.preview-dialog [role=tab]').length === 2`);
      await page.eval(`document.querySelectorAll('.preview-dialog [role=tab]')[1].click()`);
      const r = await page.waitFor(`document.querySelector('.send-preview a.reply-link')?.dataset.tex`);
      await page.key('Escape', 'Escape', 27);
      await page.eval(`[...document.querySelectorAll('.preview-dialog button')].find((b) => b.textContent === '关闭')?.click()`);
      return r;
    };
    assert.match(await preview('codex'), /^\[GPT 的回复\]\(<codex\//);
    await show(page, 'claude');
    assert.match(await preview('claude'), /^\[GPT 的回复 · Rate limits\]\(<codex\//);
    assert.deepEqual(page.errors, []);
  } finally { await wb.put('/api/settings', { uiLanguage: 'en' }); }
});

test('Antigravity: its own references, which lead back after a reload and a server restart', { skip, timeout: 180000 }, async () => {
  const page = await wb.open('a.md');
  await show(page, 'antigravity');
  await sent(page, 'antigravity', 'Good morning');
  await sent(page, 'antigravity', 'Good evening');
  await quote(page, 'antigravity', 'reply to: Good morning');
  const id = await page.eval(`document.querySelector('${panel('antigravity')}').dataset.sessionId`);
  const link = await sent(page, 'antigravity', 'About that');
  assert.match(link.ref, new RegExp(`^antigravity/${id}/[0-9a-f]{16}-[0-9a-f]{8}-1#text=12-34$`));
  assert.equal(link.shown, 'Gemini’s reply');
  const go = async () => {
    await page.waitFor(`!!document.querySelector('${panel('antigravity')} .msg.user a.reply-link')`);
    await page.eval(`${last('antigravity', 'About that')}.click()`);
    assert.equal(await at(page, 'antigravity', id, 'reply to: Good morning'), link.ref.split('#')[0]);
  };
  await go();
  const reload = async () => { await page.goto(wb.url('a.md')); await page.waitFor(`document.querySelector('${panel('antigravity')}')?.dataset.sessionId === ${q(id)}`); };
  await reload();
  await go();
  await wb.restart();
  await reload();
  await go();
  assert.deepEqual(page.errors, []);
});

test('on a phone: a tap goes to the other conversation, Back returns to the previous one where it was read, then to the document', { skip, timeout: 120000 }, async () => {
  const T = thread(21);
  codexThread(T, Array.from({ length: 30 }, (_, i) => [`Question ${i}`, `Answer ${i}. The passage number ${i} is here. ${'Words to fill. '.repeat(30)} [the paper](one/main.tex)`]));
  const a = 'Answer 4. The '.length;
  claudeSession('claude-2', Array.from({ length: 12 }, (_, i) => [i === 5 ? `See [GPT’s reply · Question 0](<codex/${T}/t4/r4#text=${a}-${a + 16}>)` : `Ask ${i}`, `Reply ${i}. ${'Many words of a reply on a phone. '.repeat(20)}`]));
  await wb.post('/api/repo/workspace/patch', { repo: wb.repo, patch: { conversations: { [`repo`]: { claude: 'claude-2' } }, activity: 'claude' } });
  const page = await wb.open('a.md', { phone: true });
  await page.eval(`document.querySelector('[data-action=open-agent]').click()`);
  if (!(await page.eval(`!!document.querySelector('${panel('claude')}')`))) await page.click('.m-panes [data-pane=claude]');
  if (!(await page.eval(`!!document.querySelector('${panel('claude')}').dataset.sessionId`))) { await page.waitFor(`!!document.querySelector('.session-item[data-session="claude-2"]')`); await page.eval(`document.querySelector('.session-item[data-session="claude-2"]').click()`); }
  const link = `document.querySelector('${panel('claude')} .msg.user a.reply-link')`;
  await page.waitFor(`!!${link}`);
  await sleep(500);
  // Scrolled up to it by the reader (the messages above settle at their height as they come into view).
  for (let i = 0; i < 8; i += 1) { await page.eval(`(() => { const l = document.querySelector('${panel('claude')} .messages'); l.dispatchEvent(new Event('touchmove', { bubbles: true })); l.scrollTop += ${link}.getBoundingClientRect().top - l.getBoundingClientRect().top - 200; })()`); await sleep(120); }
  const where = () => page.eval(`Math.round(${link}.getBoundingClientRect().top)`);
  const before = await where();
  const box = await page.eval(`(({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 }))(${link}.getBoundingClientRect())`);
  await page.tap(box.x, box.y);
  await at(page, 'codex', T, 'passage number 4');
  assert.equal(await page.eval(`!!document.querySelector('.file-ref-preview')`), false, 'no preview on a tap');
  await shot(page, 'reply-phone');
  await page.eval('history.back()');
  await page.waitFor(`document.querySelector('${panel('claude')}')?.dataset.sessionId === 'claude-2' && !!${link}`);
  await sleep(600);
  assert.ok(Math.abs(await where() - before) <= 3, `${await where()} and ${before}`);
  // Twice in a row, then Back closes the chat over the document.
  await page.eval(`${link}.click()`);
  await at(page, 'codex', T, 'passage number 4');
  await page.eval('history.back()');
  await page.waitFor(`document.querySelector('${panel('claude')}')?.dataset.sessionId === 'claude-2'`);
  await page.eval('history.back()');
  await page.waitFor(`!document.querySelector('.m-drawer') && document.querySelector('.m-title').textContent.includes('a.md')`);
  // A link to a file followed in the second conversation (update40): Back leads to it, then to the first, then to the document.
  await page.eval(`document.querySelector('[data-action=open-agent]').click()`);
  await page.waitFor(`!!${link}`);
  await page.eval(`${link}.click()`);
  await at(page, 'codex', T, 'passage number 4');
  await sleep(700);
  await page.eval(`[...document.querySelectorAll('${panel('codex')} .msg.assistant')].find((m) => m.textContent.includes('passage number 4 ')).querySelector('a.file-ref').click()`);
  await page.waitFor(`!document.querySelector('.m-drawer') && document.querySelector('.m-title').textContent.includes('main.tex')`, 8000);
  await sleep(400);
  await page.eval('history.back()');
  await page.waitFor(`document.querySelector('${panel('codex')}')?.dataset.sessionId === '${T}' && [...document.querySelectorAll('${panel('codex')} .msg.assistant')].some((m) => { const r = m.getBoundingClientRect(); return m.textContent.includes('passage number 4 ') && r.bottom > 60 && r.top < 700; })`, 8000);
  await page.waitFor(`document.querySelector('.m-title').textContent.includes('a.md')`, 5000);
  await sleep(400);
  await page.eval('history.back()');
  await page.waitFor(`document.querySelector('${panel('claude')}')?.dataset.sessionId === 'claude-2' && !!${link}`);
  await sleep(400);
  await page.eval('history.back()');
  await page.waitFor(`!document.querySelector('.m-drawer') && document.querySelector('.m-title').textContent.includes('a.md')`);
  // Closed with its button: the entries go with it.
  await page.eval(`document.querySelector('[data-action=open-agent]').click()`);
  await page.waitFor(`!!${link}`);
  await page.eval(`${link}.click()`);
  await at(page, 'codex', T, 'passage number 4');
  await page.click('[data-action=close-drawer]');
  await page.waitFor(`!document.querySelector('.m-drawer')`);
  await sleep(500);
  assert.equal(await page.eval(`history.state.webaitex.over`), 0);
  assert.deepEqual(page.errors, []);
});

/** A paper built and shown as its PDF (or a compiled PDF opened as such). */
async function pdf(root, words, opts = {}) {
  await wb.build(root);
  const page = await wb.open(root, opts);
  await page.waitFor(`[...document.querySelectorAll('.pdf-page .textLayer span')].some((s) => s.textContent.includes(${q(words)}))`, 20000);
  await sleep(500);
  return page;
}
/** Quote words of the PDF with the text tool. */
async function pdfNote(page, from, to, tool = 'text') {
  await page.click(`.toolbar [data-tool=${tool}]`);
  const r = await page.waitFor(`(() => {
    const s = [...document.querySelectorAll('.pdf-page .textLayer span')].find((x) => x.textContent.includes(${q(from)}) && x.textContent.includes(${q(to)})); if (!s) return null;
    const g = document.createRange(); const t = s.firstChild.nodeValue; g.setStart(s.firstChild, t.indexOf(${q(from)})); g.setEnd(s.firstChild, t.indexOf(${q(to)}) + ${to.length});
    const b = g.getBoundingClientRect(); return { l: b.left, r: b.right, t: b.top, b: b.bottom };
  })()`);
  if (tool === 'text') await page.drag(r.l + 1, (r.t + r.b) / 2, r.r - 1, (r.t + r.b) / 2);
  else await page.drag(r.l - 3, r.t - 2, r.r + 3, r.b + 2);
  await page.waitFor(`!!document.querySelector('.note-popup')`);
}
/** What Send preview says the message is; its file links. */
async function previewed(page) {
  await wb.claude(page);
  await page.click(`${panel('claude')} .split-btn .arrow`);
  await page.waitFor(`!!document.querySelector('.send-menu .pop-item')`);
  await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => /Preview & edit message/.test(b.textContent)).click()`);
  await page.waitFor(`!!document.querySelector('.preview-dialog')`);
  await page.eval(`[...document.querySelectorAll('.preview-dialog [role=tab]')].find((b) => /Send preview/.test(b.textContent)).click()`);
  const r = await page.waitFor(`(() => { const p = document.querySelector('.send-preview'); return p && [...p.querySelectorAll('a.file-ref')].map((a) => [a.textContent, a.dataset.tex || a.dataset.fileRef]); })()`);
  await page.eval(`[...document.querySelectorAll('.preview-dialog button')].find((b) => b.textContent === 'Close').click()`);
  return r;
}
const noteAt = (page) => page.waitFor(`/Line/.test(document.querySelector('.note-popup .note-head-loc')?.textContent || '')`, 15000);

test('a compiled PDF: the source only, for Code, PDF text and a screenshot; the file name in the label, the path in the target; clicked, the PDF goes there and stays alone (update40)', { skip: paperSkip, timeout: 180000 }, async () => {
  const page = await pdf('one/main.tex', 'charlie');
  await pdfNote(page, 'bravo', 'delta');
  await noteAt(page);
  const link = '[intro.tex:1](<one/sections/intro.tex:1>)';
  await page.waitFor(`document.querySelector('.note-popup [data-quote-as=code]')?.getAttribute('aria-checked') === 'true' && document.querySelectorAll('.note-popup [data-quote-as]').length === 3`);
  const links = {};
  for (const as of ['code', 'pdf', 'screenshot']) {
    await page.click(`.note-popup [data-quote-as=${as}]`);
    if (as === 'screenshot') await page.waitFor(`!!document.querySelector('.note-popup img.note-shot')`, 10000);
    links[as] = await previewed(page);
  }
  assert.deepEqual(links, { code: [['intro.tex', link]], pdf: [['intro.tex', link]], screenshot: [['intro.tex', link]] });
  await page.click('.note-popup [data-quote-as=code]');
  await page.key('Escape', 'Escape', 27);
  await wb.ask(page, 'Is this right?');
  await page.waitFor(`!!document.querySelector('${panel('claude')} .msg.user a.file-ref')`);
  await wb.idle(page);
  const got = fs.readFileSync(path.join(wb.tmp, 'claude.log'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).in).findLast((m) => m && m.type === 'user' && JSON.stringify(m).includes('Is this right?'));
  assert.ok(JSON.stringify(got.message.content).includes(`${link}\\n> bravo charlie delta`), JSON.stringify(got.message.content));
  // Only the PDF is shown, elsewhere (its second page): it comes to the passage, marked for a moment, and stays alone.
  await page.eval(`(() => { const s = document.querySelector('.pdf-scroll'); s.scrollTop = s.scrollHeight; })()`);
  await sleep(500);
  await page.click(`${panel('claude')} .msg.user a.file-ref`);
  await page.waitFor(`!!document.querySelector('.pdf-page[data-page="1"] .pdf-hl-sync')`, 5000);
  assert.equal(await page.eval(`!!document.querySelector('.split-a:not(.split-prepared)')`), false, 'no source opens beside it');
  const seen = await page.eval(`(() => { const s = document.querySelector('.pdf-scroll').getBoundingClientRect(); const w = [...document.querySelectorAll('.pdf-page[data-page="1"] .textLayer span')].find((x) => x.textContent.includes('charlie')).getBoundingClientRect(); return w.top >= s.top && w.bottom <= s.bottom; })()`);
  assert.equal(seen, true, 'the passage is in view');
  await shot(page, 'source-link');
  assert.deepEqual(page.errors, []);
});

test('Beamer: the frame’s source only; a file of two papers keeps the link to the PDF, which tells which one', { skip: paperSkip, timeout: 180000 }, async () => {
  let page = await pdf('talk.tex', 'quebec');
  await pdfNote(page, 'Papa', 'romeo');
  await wb.until(async () => Object.values((await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace.draftStore?.elements || {}).some((n) => n.frame), 15000, 'the frame of the Note');
  let [first, ...rest] = await previewed(page);
  assert.match(first[1], /^\[talk\.tex:\d+(-\d+)?\]\(<talk\.tex:\d+(-\d+)?>\)$/);
  assert.deepEqual(rest, []);
  await wb.reset();
  await wb.build('two/b.tex');
  page = await pdf('two/a.tex', 'mike');
  await pdfNote(page, 'lima', 'mike');
  await noteAt(page);
  await page.waitFor(`document.querySelector('.note-popup [data-quote-as=code]')?.getAttribute('aria-checked') === 'true'`);
  assert.deepEqual((await previewed(page)).map((x) => x[1]), ['[shared.tex:1](<two/shared.tex:1>)', '[a.pdf#page=1](<two/a.pdf#page=1>)']);
  assert.deepEqual(page.errors, []);
});
