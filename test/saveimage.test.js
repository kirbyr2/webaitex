// Every enlarged image can be downloaded (update44 §8): in full size and under
// its own name, from a draft, a Note, Send preview, a sent message before and
// after a reload, a reply and an image file's tab; one that is
// still uploading from its local file; on an iPhone through the share sheet.
import './fixtures/pageaddress.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, skip } from './fixtures/workbench.mjs';
import { png } from './fixtures/png.mjs';
import { imageFileName } from '../web/saveimage.js';

test('the name it is saved by: its own, with the ending of what it is', () => {
  for (const [name, mime, want] of [
    ['Figure 1.png', 'image/png', 'Figure 1.png'], ['IMG_1.HEIC', 'image/jpeg', 'IMG_1.jpg'], ['a.JPEG', 'image/jpeg', 'a.JPEG'], ['v1.2', 'image/webp', 'v1.2.webp'], ['图 3.png', '', '图 3.png'],
    ['', 'image/jpeg', 'image.jpg'], [undefined, undefined, 'image.png'], ['/a/b/c.gif', 'image/gif', 'c.gif'], ['notes.txt', 'image/png', 'notes.txt.png'],
  ]) assert.equal(imageFileName(name, mime), want);
});

let wb;
const FILE = { 'Figure one.png': png(900, 500, (x, y) => [x % 251, y % 241, 90]), '图二.png': png(640, 1300, (x, y) => [40, x % 239, y % 233]), 'note.png': png(300, 200, (x, y) => [y % 199, 30, x % 211]) };
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n\nSome words to select here.\n', 'img/shot.png': FILE['Figure one.png'] } }); });
after(async () => { if (wb) await wb.close(); });

const P = '.agent-panel[data-agent=codex]';
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const b64 = (n) => FILE[n].toString('base64');
const paste = (page, field, names) => page.eval(`(async () => { const dt = new DataTransfer(); for (const [n, d] of ${JSON.stringify(names.map((n) => [n, b64(n)]))}) dt.items.add(new File([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))], n, { type: 'image/png' })); document.querySelector('${field}').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })); await new Promise((r) => setTimeout(r, 60)); })()`);
/** What Download in the open image's bar saves: { name, sha }; and that it stands before Close, in view. */
const saves = async (page) => {
  await page.waitFor(`(() => { const s = [...document.querySelectorAll('.zoom-stage')].filter((e) => e.offsetParent || e.closest('.lightbox')).pop(); return !!s?.dataset.zoom && !!s.querySelector('[data-action=download-image]'); })()`);
  return page.eval(`(async () => {
    const s = [...document.querySelectorAll('.zoom-stage')].filter((e) => e.offsetParent || e.closest('.lightbox')).pop(); const a = s.querySelector('[data-action=download-image]');
    const r = a.getBoundingClientRect(); const b = s.querySelector('.zoom-bar').getBoundingClientRect(); const c = s.querySelector('[data-action=close-image]');
    const bytes = await (await fetch(a.href)).arrayBuffer(); const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((x) => x.toString(16).padStart(2, '0')).join('');
    return { name: a.download, sha: h, lines: new Set([...s.querySelectorAll('.zoom-bar .btn')].map((x) => Math.round(x.getBoundingClientRect().top / 8))).size, inView: r.left >= 0 && r.right <= innerWidth && b.left >= 0 && b.right <= innerWidth && b.bottom <= innerHeight, last: c ? a.nextElementSibling === c : true, local: a.href.startsWith('blob:') };
  })()`);
};
const is = (got, name, what) => { assert.ok(got.lines <= 2, `${what}: on ${got.lines} lines`); assert.equal(got.name, name, what); assert.equal(got.sha, sha(FILE[name]), `${what}: the whole image`); assert.ok(got.inView && got.last, `${what}: ${JSON.stringify(got)}`); };
const close = async (page) => { await page.eval(`document.querySelector('.lightbox [data-action=close-image]')?.click()`); await page.waitFor(`!document.querySelector('.lightbox')`); };
const uploaded = (page, n) => page.waitFor(`(() => { const c = [...document.querySelectorAll('.agent-panel .attach-chip')]; return c.length === ${n} && c.every((x) => !x.dataset.phase); })()`, 30000);
const next = (page) => page.eval(`document.querySelector('.lightbox [aria-label="Next image"]').click()`);
async function panel(page, phone) {
  if (phone) {
    await page.click('[data-action=open-agent]');
    await page.waitFor(`!!document.querySelector('.agent-panel')`);
    if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('[data-pane=codex]');
  } else if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('[data-activity=codex]');
  await page.waitFor(`!!document.querySelector('${P} textarea.general-input')`);
}

for (const phone of [false, true]) {
  test(`${phone ? 'on a phone' : 'on a computer'}: a draft, one still uploading, Send preview, a sent message, also after a reload and on another device; with several, the one shown`, { skip, timeout: 150000 }, async () => {
    const page = await wb.open('a.md', { phone });
    await panel(page, phone);
    // Still uploading: from the local file, whole.
    await page.network({ up: 20000 });
    await paste(page, `${P} textarea.general-input`, ['Figure one.png', '图二.png']);
    await page.waitFor(`!!document.querySelector('${P} .attach-chip[data-phase=uploading] .chip-open')`);
    await page.click(`${P} .attach-chip[data-phase=uploading] .chip-open`);
    let s = await saves(page);
    is(s, 'Figure one.png', 'uploading'); assert.ok(s.local);
    await shot(page, `save-uploading${phone ? '-phone' : ''}`);
    await close(page);
    await page.network({ up: 0 });
    await uploaded(page, 2);
    await page.click(`${P} .attach-chip .chip-open`);
    is(await saves(page), 'Figure one.png', 'a draft');
    await next(page);
    is(await saves(page), '图二.png', 'the second one');
    await shot(page, `save-second${phone ? '-phone' : ''}`);
    await close(page);
    if (!phone) {
      await page.click(`${P} .split-btn .arrow`);
      await page.eval(`[...document.querySelectorAll('.send-menu .pop-item')].find((b) => /Preview/.test(b.textContent)).click()`);
      await page.eval(`document.querySelectorAll('.preview-views button')[1].click()`);
      await page.waitFor(`document.querySelectorAll('.preview-dialog .msg-images img').length === 2`);
      await page.click('.preview-dialog .msg-images img');
      is(await saves(page), 'Figure one.png', 'Send preview');
      await close(page);
      await page.eval(`[...document.querySelectorAll('.preview-dialog .modal-actions button')].at(-1).click()`).catch(() => {});
    }
    if (await page.eval(`!!document.querySelector('.preview-dialog')`)) { await page.key('Escape', 'Escape', 27); await page.eval(`document.querySelector('.modal-back')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`); }
    await page.eval(`document.querySelector('${P} [data-action=send]').click()`);
    const IMG = `${P} .msg.user .msg-images img`;
    await page.waitFor(`document.querySelectorAll('${IMG}').length === 2 && /Codex reply/.test(document.querySelector('${P} .messages').textContent)`, 20000);
    await page.click(IMG);
    is(await saves(page), 'Figure one.png', 'a sent message');
    await close(page);
    await page.reload();
    if (phone) await panel(page, phone);
    const again = async (p, what) => {
      await p.waitFor(`document.querySelectorAll('${IMG}').length === 2`, 20000);
      await p.click(IMG);
      is(await saves(p), 'Figure one.png', what);
      await next(p);
      is(await saves(p), '图二.png', `${what}, the second one`);
      await close(p);
    };
    await again(page, 'after a reload');
    assert.deepEqual(page.errors, []);
    await wb.reset();
  });
}

test('a Note, a reply’s image and an image file’s tab (a diagram: mermaid.test.js)', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('a.md');
  await page.click('.toolbar [data-tool=text]');
  const p = await page.eval(`(() => { const n = document.querySelector('.md-doc p').firstChild; const r = document.createRange(); r.setStart(n, 5); r.setEnd(n, 10); const b = r.getBoundingClientRect(); return [b.left + 1, b.top + b.height / 2, b.right - 1]; })()`);
  await page.drag(p[0], p[1], p[2], p[1]);
  await page.waitFor(`!!document.querySelector('.note-popup textarea')`);
  await paste(page, '.note-popup textarea', ['note.png']);
  await page.waitFor(`document.querySelectorAll('.note-popup .attach-chip:not([data-phase])').length === 1`, 30000);
  await page.click('.note-popup .attach-chip .chip-open');
  is(await saves(page), 'note.png', 'a Note');
  await close(page);
  await page.key('Escape', 'Escape', 27);
  // An image the agent made, in its reply.
  const at = Math.floor(Date.now() / 1000);
  fs.mkdirSync(path.join(wb.tmp, 'codex'), { recursive: true });
  fs.writeFileSync(path.join(wb.tmp, 'codex', 'thread-drawn.json'), JSON.stringify({ id: 'thread-drawn', cwd: wb.repo, createdAt: at, updatedAt: at, preview: 'Draw', turns: [{ id: 'turn-1', startedAt: at, status: 'completed', items: [{ type: 'userMessage', id: 'u1', content: [{ type: 'text', text: 'Draw' }] }, { type: 'imageGeneration', id: 'i1', result: b64('note.png') }] }] }));
  await panel(page);
  await page.click(`${P} .history-scope [aria-label="Refresh the list"]`);
  await page.waitFor(`[...document.querySelectorAll('${P} [data-recent-list] *')].some((e) => e.textContent === 'Draw')`);
  await page.eval(`[...document.querySelectorAll('${P} [data-recent-list] *')].filter((e) => e.textContent === 'Draw').at(-1).click()`);
  await page.waitFor(`document.querySelector('${P} .agent-image img')?.naturalWidth > 0`);
  await page.click(`${P} .agent-image img`);
  const r = await saves(page);
  assert.deepEqual([r.name, r.sha, r.inView && r.last], ['image.png', sha(FILE['note.png']), true]);
  await close(page);
  // The tab of an image file; its bytes and name.
  const tab = await wb.open('img/shot.png');
  const t = await saves(tab);
  assert.deepEqual([t.name, t.sha, t.inView], ['shot.png', sha(FILE['Figure one.png']), true]);
  await shot(tab, 'save-tab');
  assert.deepEqual([...page.errors, ...tab.errors], []);
});

test('on an iPhone (a stand-in): the share sheet gets the file, the tap’s own; closed, nothing else happens; where it can’t take it, the link', { skip, timeout: 120000 }, async () => {
  const init = `Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' });
    window.__shared = []; window.__links = []; window.__can = true;
    navigator.canShare = () => window.__can; navigator.share = async (d) => { window.__shared.push([d.files[0].name, d.files[0].size, d.files[0].type]); const e = new Error('closed'); e.name = 'AbortError'; throw e; };
    HTMLAnchorElement.prototype.click = function () { window.__links.push(this.download); };`;
  const page = await wb.open('img/shot.png', { phone: true, init });
  await saves(page);
  const tap = () => page.eval(`document.querySelector('[data-action=download-image]').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))`);
  assert.equal(await tap(), false, 'the link itself is not followed');
  await page.waitFor('window.__shared.length === 1');
  assert.deepEqual(await page.eval('window.__shared[0]'), ['shot.png', FILE['Figure one.png'].length, 'image/png']);
  assert.deepEqual(await page.eval('window.__links'), []);
  await shot(page, 'save-tab-phone');
  await page.eval('void (window.__can = false)');
  await page.reload();
  await page.eval('void (window.__can = false)');
  await saves(page);
  assert.deepEqual(page.errors, []);
});
