// A Codex conversation another program is using (update39 §2): the notice
// above its input stays until a retry is taken, nothing of the message is
// lost, and Release session… shows only when it can work.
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
afterEach(async () => { if (wb) { inUse(wb, []); await wb.reset(); } });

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
  // A Note on the document, an image and text.
  await page.eval(`document.querySelector('[data-tool=rect]').click()`);
  const r = await page.eval(`(({ left, top }) => ({ left, top }))(document.querySelector('.md-doc').getBoundingClientRect())`);
  await page.drag(r.left + 5, r.top + 2, r.left + 300, r.top + 90);
  await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
  await page.key('Escape', 'Escape', 27);
  await paste(page, `${P} .general textarea`, [['one.png', 20]]);
  await page.waitFor(`document.querySelectorAll('${P} .general .attach-chip:not([data-phase])').length === 1`);
  const before = turns(wb).length;
  await say(page, 'Second message');
  await page.waitFor(`!!document.querySelector('${N}')`);
  const draft = () => page.eval(`({ text: document.querySelector('${P} textarea.general-input').value, notes: document.querySelectorAll('${P} .draft [data-note-id], ${P} .draft .note-card').length > 0 })`);
  assert.deepEqual(await draft(), { text: 'Second message', notes: true });
  assert.deepEqual((await chips(page, `${P} .general`)).map((c) => c.slice(0, 2)), [['one.png', 'done']]);
  assert.match(await text(page, `${N} .in-use-text`), /^This conversation is open in another program, such as ChatGPT\. Quit that program completely and try again, or start a new conversation\.$/);
  await shot(page, 'in-use');
  await page.eval(`document.querySelector('${N} summary').click()`);
  assert.match(await text(page, `${N} .in-use-details code`), new RegExp(`thread ${id} already has an active writer`));
  assert.equal(await page.eval(`!!document.querySelector('.toast.error')`), false, 'no toast of its own');
  assert.equal(await page.eval(`!!document.querySelector('${N} [data-action=release-session]')`), false, 'no Codex CLI holds it: nothing to release');
  await sleep(10500);
  assert.ok(await page.eval(`!!document.querySelector('${N}')`), 'it stays');
  // In the interface language, after a reload, with the message.
  await wb.put('/api/settings', { uiLanguage: 'zh' });
  await page.goto(wb.url('a.md'));
  await page.waitFor(`document.querySelector('${N}')?.textContent.includes('此对话正在另一个程序')`);
  assert.deepEqual(await draft(), { text: 'Second message', notes: true });
  await wb.put('/api/settings', { uiLanguage: 'en' });
  await page.waitFor(`document.querySelector('${N}')?.textContent.includes('This conversation is open')`);
  // Still in use: Retry keeps the notice and the message.
  await page.click(`${N} [data-action=retry-in-use]`);
  await page.waitFor(`document.querySelector('${N} [data-action=retry-in-use]')?.textContent === 'Retry' && document.querySelector('${P} textarea.general-input').value === 'Second message'`);
  assert.equal(turns(wb).length, before);
  // Free again: sent once, whole, and the notice goes.
  inUse(wb, []);
  await page.click(`${N} [data-action=retry-in-use]`);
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
  await say(page, 'Queued message');
  await page.waitFor(`!!document.querySelector('${P} .queued-msg.queued')`);
  inUse(wb, [id]);
  await page.waitFor(`!!document.querySelector('${P} .queued-msg.failed') && !!document.querySelector('${N}')`, 30000);
  assert.equal(await page.eval(`document.querySelector('${P} .queued-msg .queued-error')?.innerText || null`), null, 'the notice says it');
  await page.click(`${N} [data-action=close-in-use]`);
  await page.waitFor(`!document.querySelector('${N}') && /open in another program/.test(document.querySelector('${P} .queued-error')?.innerText)`);
  await page.eval(`document.querySelector('${P} .queued-msg.failed .btn.small').click()`);
  await sleep(800);
  await page.goto(wb.url('a.md'));
  await page.waitFor(`!!document.querySelector('${N}')`);
  inUse(wb, []);
  await page.click(`${N} [data-action=retry-in-use]`);
  await page.waitFor(`!document.querySelector('${N}') && !document.querySelector('${P} .queued-msg') && document.querySelector('${P} .messages').textContent.includes('Codex reply to: Queued message')`, 20000);
  assert.deepEqual(turns(wb).slice(before).filter((x) => x.text === 'Queued message').length, 1);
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
    await page.click(`${N} [data-action=release-session]`);
    await page.waitFor(`document.querySelector('.release-dialog [data-command]')?.textContent === 'kill -TERM ${cli.pid}'`);
    await page.click('.release-dialog [data-action=confirm-release]');
    assert.equal(await ended, 'SIGTERM');
    await page.waitFor(`!document.querySelector('.release-dialog') && !!document.querySelector('${N}') && !document.querySelector('${N} [data-action=release-session]')`);
    inUse(wb, []);
    await page.click(`${N} [data-action=retry-in-use]`);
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
      await page.waitFor(`document.querySelector('${N}')?.textContent.includes('⌘Q quits it; closing its window is not enough.')`);
      await sleep(300);
      assert.equal(await page.eval(`!!document.querySelector('${N} [data-action=release-session]')`), false);
      await shot(page, 'in-use-mac');
    } finally { cli.kill('SIGKILL'); }
  } finally { await mac.close(); }
});
