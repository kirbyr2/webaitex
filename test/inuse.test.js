// A Codex conversation another program is using (update39 §2): the notice
// above its input stays until a retry is taken or what waits went to a branch,
// nothing of the message is lost, and Release session… (in Details) shows only
// when it can work.
import './fixtures/pageaddress.mjs';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { paste, chips } from './fixtures/images.mjs';

const P = '.agent-panel[data-agent=codex]';
const N = `${P} .in-use-notice`;
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# Heading\n\nSome words to select here.\n' } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) { inUse(wb, []); fs.rmSync(path.join(wb.tmp, 'codex', 'no-fork'), { force: true }); await wb.reset(); } });

const inUse = (w, ids) => { fs.mkdirSync(path.join(w.tmp, 'codex'), { recursive: true }); fs.writeFileSync(path.join(w.tmp, 'codex', 'in-use'), JSON.stringify(ids)); };
const turns = (w) => { try { return fs.readFileSync(path.join(w.tmp, 'codex.log'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const text = (page, sel) => page.eval(`document.querySelector(${q(sel)})?.innerText || ''`);
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
async function codex(page) {
  await page.click('[data-activity=codex]');
  await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`);
}
async function say(page, words) {
  await page.eval(`document.querySelector('${P} textarea.general-input').focus()`);
  await page.type(words);
  await page.waitFor(`!document.querySelector('${P} [data-action=send]').disabled`);
  await page.click(`${P} [data-action=send]`);
}
const details = async (page) => { await page.click(`${N} [data-action=in-use-details]`); await page.waitFor(`!!document.querySelector('${N} .in-use-details')`); };
const thread = (w, id) => JSON.parse(fs.readFileSync(path.join(w.tmp, 'codex', `${id}.json`), 'utf8'));
const threads = (w) => fs.readdirSync(path.join(w.tmp, 'codex')).filter((f) => f.startsWith('thread'));
const shownId = (page) => page.eval(`document.querySelector('${P}').dataset.sessionId || null`);
const messages = (page) => page.eval(`document.querySelector('${P} .messages').innerText`);
/** Press Branch conversation; the id of the conversation that opens. */
async function branch(page, from, w = wb) {
  await page.click(`${N} [data-action=branch-in-use]:not(:disabled)`);
  return w.until(async () => { const id = await shownId(page); return id && id !== from ? id : null; }, 20000);
}
/** A Note on the document and an image in the draft. */
async function noteAndImage(page) {
  await page.eval(`document.querySelector('[data-tool=rect]').click()`);
  const r = await page.eval(`(({ left, top }) => ({ left, top }))(document.querySelector('.md-doc').getBoundingClientRect())`);
  await page.drag(r.left + 5, r.top + 2, r.left + 300, r.top + 90);
  await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
  await page.key('Escape', 'Escape', 27);
  await paste(page, `${P} .general textarea`, [['one.png', 20]]);
  await page.waitFor(`document.querySelectorAll('${P} .general .attach-chip:not([data-phase])').length === 1`);
}
/** A conversation with one reply; its id. */
async function conversation(page, w = wb) {
  await codex(page);
  await say(page, 'First message');
  await page.waitFor(`document.querySelector('${P} .messages').textContent.includes('Codex reply to: First message') && !document.querySelector('${P} .running-line')`);
  return w.until(() => page.eval(`document.querySelector('${P}').dataset.sessionId || null`));
}

test('the notice: reason, Details, still there after 10 s and after a reload; Note, image and text kept; Retry sends them once', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  const id = await conversation(page);
  inUse(wb, [id]);
  await noteAndImage(page);
  const before = turns(wb).length;
  await say(page, 'Second message');
  await page.waitFor(`!!document.querySelector('${N}')`);
  const draft = () => page.eval(`({ text: document.querySelector('${P} textarea.general-input').value, notes: document.querySelectorAll('${P} .draft [data-note-id], ${P} .draft .note-card').length > 0 })`);
  assert.deepEqual(await draft(), { text: 'Second message', notes: true });
  assert.deepEqual((await chips(page, `${P} .general`)).map((c) => c.slice(0, 2)), [['one.png', 'done']]);
  assert.match(await text(page, `${N} .in-use-text`), /^This conversation is in use by another program, which may still be running in the background\. Quit that program completely and try again, or continue in a branch of this conversation\.$/);
  await shot(page, 'in-use');
  await page.waitFor(`!!document.querySelector('${N} [data-action=branch-in-use]')`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${N} .in-use-actions button')].map((b) => b.textContent)`), ['Retry', 'Branch conversation', 'Details']);
  await details(page);
  assert.match(await text(page, `${N} .in-use-details`), /^Usually it is ChatGPT, or Codex in a terminal\.\n/);
  assert.match(await text(page, `${N} .in-use-details code`), new RegExp(`thread ${id} already has an active writer`));
  await shot(page, 'in-use-details');
  assert.equal(await page.eval(`!!document.querySelector('.toast.error')`), false, 'no toast of its own');
  assert.equal(await page.eval(`!!document.querySelector('${N} [data-action=release-session]')`), false, 'no Codex CLI holds it: nothing to release');
  await sleep(10500);
  assert.ok(await page.eval(`!!document.querySelector('${N}')`), 'it stays');
  // In the interface language, after a reload, with the message.
  await wb.put('/api/settings', { uiLanguage: 'zh' });
  await page.goto(wb.url('a.md'));
  await page.waitFor(`document.querySelector('${N}')?.textContent.includes('此对话正被其他程序占用，可能仍在后台运行。你可以完全退出该程序后重试，或从现有对话创建分支继续。')`);
  await page.waitFor(`[...document.querySelectorAll('${N} .in-use-actions button')].map((b) => b.textContent).join() === '重试,分支对话,详情'`);
  assert.deepEqual(await draft(), { text: 'Second message', notes: true });
  await wb.put('/api/settings', { uiLanguage: 'en' });
  await page.waitFor(`document.querySelector('${N}')?.textContent.includes('This conversation is in use')`);
  // Still in use: Retry keeps the notice and the message.
  await page.click(`${N} [data-action=retry-in-use]:not(:disabled)`);
  await page.waitFor(`document.querySelector('${N} [data-action=retry-in-use]')?.textContent === 'Retry' && document.querySelector('${P} textarea.general-input').value === 'Second message'`);
  assert.equal(turns(wb).length, before);
  // Free again: sent once, whole, and the notice goes.
  inUse(wb, []);
  await page.click(`${N} [data-action=retry-in-use]:not(:disabled)`);
  await page.waitFor(`document.querySelector('${P} .messages').textContent.includes('Second message') && !document.querySelector('${N}')`);
  await page.waitFor(`!document.querySelector('${P} .running-line') && document.querySelector('${P} textarea.general-input').value === ''`);
  await sleep(500);
  const sent = turns(wb).slice(before);
  assert.equal(sent.length, 1);
  assert.match(sent[0].text, /Second message/);
  assert.match(sent[0].text, /a\.md/);
  assert.equal(sent[0].images.length >= 1, true);
  assert.deepEqual(page.errors, []);
});

test('a queued message: Not sent, the same notice; Retry sends it once; closed, the reason stays beside the message', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  const id = await conversation(page);
  const before = turns(wb).length;
  await say(page, 'slow '.repeat(120).trim());
  await page.waitFor(`!!document.querySelector('${P} .running-line')`);
  await wb.until(() => turns(wb).length === before + 1); // (Codex has it)
  await say(page, 'Queued message');
  await page.waitFor(`!!document.querySelector('${P} .queued-msg.queued')`);
  inUse(wb, [id]);
  await page.waitFor(`!!document.querySelector('${P} .queued-msg.failed') && !!document.querySelector('${N}')`, 30000);
  assert.equal(await page.eval(`document.querySelector('${P} .queued-msg .queued-error')?.innerText || null`), null, 'the notice says it');
  await page.click(`${N} [data-action=close-in-use]`);
  await page.waitFor(`!document.querySelector('${N}') && /in use by another program/.test(document.querySelector('${P} .queued-error')?.innerText)`);
  await page.eval(`document.querySelector('${P} .queued-msg.failed .btn.small').click()`);
  await sleep(800);
  await page.goto(wb.url('a.md'));
  await page.waitFor(`!!document.querySelector('${N}')`);
  inUse(wb, []);
  await page.click(`${N} [data-action=retry-in-use]:not(:disabled)`);
  await page.waitFor(`!document.querySelector('${N}') && !document.querySelector('${P} .queued-msg') && document.querySelector('${P} .messages').textContent.includes('Codex reply to: Queued message')`, 20000);
  assert.deepEqual(turns(wb).slice(before).filter((x) => x.text === 'Queued message').length, 1);
  assert.deepEqual(page.errors, []);
});

test('Branch conversation: the message with its Note and image goes once to a new conversation with the earlier history and the same settings; the original stays as it was, in use', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  const id = await conversation(page);
  await say(page, 'Then this');
  await page.waitFor(`document.querySelector('${P} .messages').textContent.includes('Codex reply to: Then this') && !document.querySelector('${P} .running-line')`);
  // Its model was set elsewhere (the other program), its permission mode here.
  fs.writeFileSync(path.join(wb.tmp, 'codex', `${id}.json`), JSON.stringify({ ...thread(wb, id), model: 'gpt-5.4', effort: 'high' }));
  await page.click(`${P} .shield-btn`);
  await page.waitFor(`!!document.querySelector('.perm-list')`);
  await page.eval(`[...document.querySelectorAll('.perm-list .check-item')].find((b) => /untrusted/.test(b.textContent)).click()`);
  inUse(wb, [id]);
  const was = thread(wb, id);
  const had = threads(wb).length;
  const before = turns(wb).length;
  await noteAndImage(page);
  await say(page, 'Second message');
  await page.waitFor(`!!document.querySelector('${N} [data-action=branch-in-use]')`);
  await sleep(500);
  assert.equal(threads(wb).length, had, 'never by itself');
  const to = await branch(page, id);
  await page.waitFor(`/Codex reply to: First message[^]*Codex reply to: Then this[^]*Second message[^]*Codex reply to/.test(document.querySelector('${P} .messages').innerText) && !document.querySelector('${P} .running-line')`, 20000);
  await shot(page, 'in-use-branched');
  await sleep(500);
  const sent = turns(wb).slice(before);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].threadId, sent[0].model, sent[0].effort, sent[0].approval], [to, 'gpt-5.4', 'high', 'untrusted']);
  assert.match(sent[0].text, /Second message/);
  assert.match(sent[0].text, /a\.md/);
  assert.equal(sent[0].images.length >= 1, true);
  assert.deepEqual(thread(wb, to).turns.slice(0, 2), was.turns);
  assert.equal(await page.eval(`document.querySelector('${P} textarea.general-input').value + document.querySelectorAll('${P} .draft [data-note-id], ${P} .general .attach-chip').length`), '0', 'nothing of it left in the input');
  // The original: no notice, nothing of the message, still the other program's.
  assert.deepEqual(thread(wb, id), was);
  await page.goto(wb.url('a.md'));
  await page.waitFor(`document.querySelector('${P}')?.dataset.sessionId === ${q(to)} && document.querySelector('${P} .messages').textContent.includes('Second message')`);
  await page.click(`${P} [data-conv-tab=${q(id)}]`);
  await page.waitFor(`document.querySelector('${P}').dataset.sessionId === ${q(id)} && document.querySelector('${P} .messages').textContent.includes('Codex reply to: Then this')`);
  assert.equal(await page.eval(`!!document.querySelector('${N}') || document.querySelector('${P} .messages').textContent.includes('Second message') || !!document.querySelector('${P} .queued-msg')`), false);
  await say(page, 'Is it still in use');
  await page.waitFor(`!!document.querySelector('${N}')`);
  assert.equal(turns(wb).length, before + 1);
  assert.deepEqual(page.errors, []);
});

test('two waiting messages go to the branch in their order; a branch that fails says why and keeps them; without a waiting message it only opens', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  const id = await conversation(page);
  const before = turns(wb).length;
  await say(page, 'slow '.repeat(120).trim());
  await page.waitFor(`!!document.querySelector('${P} .running-line')`);
  await wb.until(() => turns(wb).length === before + 1); // (Codex has it)
  for (const [i, m] of ['Queued one', 'Queued two'].entries()) {
    await say(page, m);
    await page.waitFor(`document.querySelectorAll('${P} .queued-msg').length === ${i + 1}`);
  }
  inUse(wb, [id]);
  await page.waitFor(`!!document.querySelector('${P} .queued-msg.failed') && !!document.querySelector('${N} [data-action=branch-in-use]')`, 30000);
  fs.writeFileSync(path.join(wb.tmp, 'codex', 'no-fork'), 'the disk is full');
  await page.click(`${N} [data-action=branch-in-use]:not(:disabled)`);
  await page.waitFor(`document.querySelector('${N} .in-use-failed')?.textContent === 'The branch could not be made: the disk is full'`);
  await shot(page, 'in-use-failed');
  assert.deepEqual([await shownId(page), await page.eval(`document.querySelectorAll('${P} .queued-msg').length`)], [id, 2]);
  fs.rmSync(path.join(wb.tmp, 'codex', 'no-fork'));
  const to = await branch(page, id);
  await page.waitFor(`/Codex reply to: Queued one[^]*Codex reply to: Queued two/.test(document.querySelector('${P} .messages').innerText)`, 20000);
  await sleep(500);
  assert.deepEqual(turns(wb).slice(before + 1).map((x) => [x.threadId, x.text]), [[to, 'Queued one'], [to, 'Queued two']]);
  assert.equal((await messages(page)).split('Queued one').length, 3, 'shown once, with its reply');
  // Nothing waits (a goal of its own, compacting): only the branch, with the history.
  inUse(wb, [to]);
  await page.eval(`(() => { const i = document.querySelector('${P} textarea.general-input'); i.focus(); })()`);
  await say(page, 'Gone again');
  await page.waitFor(`!!document.querySelector('${N} [data-action=branch-in-use]')`);
  await page.eval(`document.querySelector('${P} textarea.general-input').select()`);
  await page.key('Backspace', 'Backspace', 8);
  await page.waitFor(`document.querySelector('${P} textarea.general-input').value === ''`);
  const n = turns(wb).length;
  const third = await branch(page, to);
  await page.waitFor(`document.querySelector('${P} .messages').innerText.includes('Codex reply to: Queued two')`);
  await sleep(600);
  assert.equal(turns(wb).length, n);
  assert.equal(thread(wb, third).turns.length, thread(wb, to).turns.length);
  assert.deepEqual(page.errors, []);
});

test('a waiting draft and a queue: Retry and Branch keep the order they were sent in; an earlier message rewritten is rewritten in the branch', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('a.md');
  const id = await conversation(page);
  await say(page, 'Second message');
  await page.waitFor(`document.querySelector('${P} .messages').textContent.includes('Codex reply to: Second message') && !document.querySelector('${P} .running-line')`);
  inUse(wb, [id]);
  await say(page, 'Refused first');
  await page.waitFor(`!!document.querySelector('${N}')`);
  // Another draft, whose image is still on its way when it is sent: it joins the queue.
  await page.waitFor(`!document.querySelector('${P} .draft-strip-wrap.multi')`); // (the sent draft's tab has gone)
  await page.click(`${P} .draft-plus`);
  await page.waitFor(`document.querySelector('${P} textarea.general-input').value === ''`);
  await page.network({ up: 60000 });
  await paste(page, `${P} .general textarea`, [['one.png', 60]]);
  await say(page, 'Sent after it');
  await page.waitFor(`!!document.querySelector('${P} .queued-msg')`);
  await page.network({});
  await page.waitFor(`!!document.querySelector('${P} .queued-msg.failed')`, 20000);
  let n = turns(wb).length;
  await page.click(`${N} [data-action=retry-in-use]:not(:disabled)`);
  await page.waitFor(`document.querySelectorAll('${P} .queued-msg').length === 2 && !!document.querySelector('${P} .queued-msg.failed')`);
  assert.equal(turns(wb).length, n);
  const to = await branch(page, id);
  await page.waitFor(`/Codex reply to: Refused first[^]*Codex reply to: Sent after it/.test(document.querySelector('${P} .messages').innerText) && !document.querySelector('${P} .running-line')`, 20000);
  assert.deepEqual(turns(wb).slice(n).map((x) => [x.threadId, x.text.split('\n')[0]]), [[to, 'Refused first'], [to, 'Sent after it']]);
  // The second message, rewritten: the branch ends before it.
  inUse(wb, [to]);
  n = turns(wb).length;
  await page.eval(`[...document.querySelectorAll('${P} .messages .msg.user')].find((m) => m.textContent.includes('Second message')).querySelector('[data-action=edit-message]').click()`);
  await page.waitFor(`document.querySelector('${P} textarea.general-input').value === 'Second message'`);
  await page.eval(`document.querySelector('${P} textarea.general-input').select()`);
  await say(page, 'Second, rewritten');
  await page.waitFor(`!!document.querySelector('${N} [data-action=branch-in-use]')`);
  const again = await branch(page, to);
  await page.waitFor(`document.querySelector('${P} .messages').textContent.includes('Codex reply to: Second, rewritten')`, 20000);
  assert.equal(/Codex reply to: Second message/.test(await messages(page)), false);
  await sleep(400);
  assert.deepEqual(turns(wb).slice(n).map((x) => [x.threadId, x.text]), [[again, 'Second, rewritten']]);
  assert.deepEqual(thread(wb, again).turns.map((x) => x.items[0].content[0].text), ['First message', 'Second, rewritten']);
  assert.equal(thread(wb, to).turns.length, 4);
  assert.deepEqual(page.errors, []);
});

test('in a folder without Git too: a queued message and one sent to a branch go out with the settings of the conversation', { skip, timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  await page.goto(`${wb.base}/`);
  await page.waitFor(`!!document.querySelector('[data-activity=codex]') && !document.querySelector('[data-activity=files]')`);
  const id = await conversation(page);
  await page.click(`${P} .shield-btn`);
  await page.waitFor(`!!document.querySelector('.perm-list')`);
  await page.eval(`[...document.querySelectorAll('.perm-list .check-item')].find((b) => /untrusted/.test(b.textContent)).click()`);
  const before = turns(wb).length;
  await say(page, 'slow '.repeat(60).trim());
  await page.waitFor(`!!document.querySelector('${P} .running-line')`);
  await say(page, 'Queued here');
  await page.waitFor(`document.querySelector('${P} .messages').textContent.includes('Codex reply to: Queued here') && !document.querySelector('${P} .running-line')`, 30000);
  inUse(wb, [id]);
  await say(page, 'Sent to a branch');
  await page.waitFor(`!!document.querySelector('${N} [data-action=branch-in-use]')`);
  const to = await branch(page, id);
  await page.waitFor(`document.querySelector('${P} .messages').textContent.includes('Codex reply to: Sent to a branch')`, 20000);
  assert.deepEqual(turns(wb).slice(before + 1).map((x) => [x.threadId, x.text, x.approval]), [[id, 'Queued here', 'untrusted'], [to, 'Sent to a branch', 'untrusted']]);
  assert.deepEqual(page.errors, []);
});

test('no finished reply: no Branch conversation, and the notice does not speak of it', { skip, timeout: 60000 }, async () => {
  const page = await wb.open('a.md');
  const id = await conversation(page);
  const t = thread(wb, id);
  fs.writeFileSync(path.join(wb.tmp, 'codex', `${id}.json`), JSON.stringify({ ...t, turns: t.turns.map((x) => ({ ...x, status: 'interrupted' })) }));
  inUse(wb, [id]);
  await say(page, 'Second message');
  await page.waitFor(`document.querySelector('${N} .in-use-text')?.textContent === 'This conversation is in use by another program, which may still be running in the background. Quit that program completely and try again.'`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${N} .in-use-actions button')].map((b) => b.textContent)`), ['Retry', 'Details']);
  assert.deepEqual(page.errors, []);
});

/** Codex in a terminal (a process of that name) with the conversation's writer lock. */
async function holdLock(w, id) {
  const dir = path.join(w.tmp, 'codex-home', 'thread-writer-locks');
  fs.mkdirSync(dir, { recursive: true });
  const exe = path.join(w.tmp, 'codex-cli', 'codex');
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, 'import fcntl, sys, time\nf = open(sys.argv[1], "w")\nfcntl.flock(f, fcntl.LOCK_EX)\nprint("held", flush=True)\ntime.sleep(300)\n');
  const p = spawn('python3', [exe, path.join(dir, `${id}.lock`)], { stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((r) => p.stdout.once('data', r));
  return p;
}

test('Linux, Codex in a terminal holds it: Release session… ends that process, then Retry sends', { skip: skip || (process.platform !== 'linux' && 'Linux only'), timeout: 120000 }, async () => {
  const page = await wb.open('a.md');
  const id = await conversation(page);
  inUse(wb, [id]);
  const cli = await holdLock(wb, id);
  const ended = new Promise((r) => cli.once('exit', (c, sig) => r(sig)));
  try {
    await say(page, 'After the terminal');
    await page.waitFor(`!!document.querySelector('${N}')`);
    await sleep(300);
    assert.equal(await page.eval(`!!document.querySelector('${N} [data-action=release-session]')`), false, 'in Details only');
    await details(page);
    await page.click(`${N} [data-action=release-session]`);
    await page.waitFor(`document.querySelector('.release-dialog [data-command]')?.textContent === 'kill -TERM ${cli.pid}'`);
    await page.click('.release-dialog [data-action=confirm-release]');
    assert.equal(await ended, 'SIGTERM');
    await page.waitFor(`!document.querySelector('.release-dialog') && !!document.querySelector('${N}') && !document.querySelector('${N} [data-action=release-session]')`);
    inUse(wb, []);
    await page.click(`${N} [data-action=retry-in-use]:not(:disabled)`);
    await page.waitFor(`!document.querySelector('${N}') && document.querySelector('${P} .messages').textContent.includes('Codex reply to: After the terminal')`);
  } finally { cli.kill('SIGKILL'); }
  assert.deepEqual(page.errors, []);
});

test('a server on a Mac: ⌘Q is named, and Release session… is not offered even while Codex holds it', { skip, timeout: 120000 }, async () => {
  const mac = await startWorkbench({ files: { 'a.md': '# A\n' }, env: { NODE_OPTIONS: `--import=data:text/javascript,${encodeURIComponent("Object.defineProperty(process, 'platform', { value: 'darwin' });")}` } });
  try {
    const page = await mac.open('a.md');
    const id = await conversation(page, mac);
    inUse(mac, [id]);
    const cli = await holdLock(mac, id);
    try {
      await say(page, 'On the Mac');
      await page.waitFor(`!!document.querySelector('${N} [data-action=branch-in-use]')`);
      await details(page);
      assert.match(await text(page, `${N} .in-use-details`), /ChatGPT, or Codex in a terminal\. ⌘Q quits a program; closing its window is not enough\./);
      assert.equal(await page.eval(`!!document.querySelector('${N} [data-action=release-session]')`), false);
      await shot(page, 'in-use-mac');
    } finally { cli.kill('SIGKILL'); }
  } finally { await mac.close(); }
});
