// Images on their way into a draft or a Note (update38 §20): thumbnails at
// once, each with its progress, Processing, cancel, failure and Retry, and
// Send waiting for them; a throttled network, desktop and phone.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';

let wb = null; let dir = null;
before(async () => {
  if (skip) return;
  // The HEIC converter replaced by one that takes 1.5 s and returns a real JPEG's bytes.
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-heic-'));
  const jpeg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  fs.writeFileSync(path.join(dir, 'converter.mjs'), `export default async () => { await new Promise((r) => setTimeout(r, 1500)); return Buffer.from('${jpeg}', 'base64'); };\n`);
  fs.writeFileSync(path.join(dir, 'hook.mjs'), `import { registerHooks } from 'node:module';\nregisterHooks({ resolve: (s, c, next) => (s === 'heic-convert' ? { url: new URL('./converter.mjs', import.meta.url).href, shortCircuit: true } : next(s, c)) });\n`);
  wb = await startWorkbench({ files: { 'a.md': '# A\n\nSome words to select here.\n' }, env: { NODE_OPTIONS: `--import=${path.join(dir, 'hook.mjs')}` } });
});
after(async () => { if (wb) await wb.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
afterEach(async () => { if (wb) await wb.reset(); });

const P = '.agent-panel[data-agent=claude]';
/** File objects made in the page: [name, kB] each, PNG noise of about that size; .heic: bytes only a converter reads. */
const FILES = (list) => `const files = await Promise.all(${JSON.stringify(list)}.map(async ([name, kb]) => {
  if (/heic$/i.test(name)) return new File([crypto.getRandomValues(new Uint8Array(60000)), new Uint8Array(Math.max(0, kb * 1000 - 60000))], name, { type: 'image/heic' });
  const side = Math.round(Math.sqrt(kb * 1000 / 3)); const c = document.createElement('canvas'); c.width = side; c.height = side; const x = c.getContext('2d'); const d = x.createImageData(side, side);
  for (let i = 0; i < d.data.length; i += 1) d.data[i] = i % 4 === 3 ? 255 : Math.random() * 256; x.putImageData(d, 0, 0);
  return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], name, { type: 'image/png' });
})); const dt = new DataTransfer(); for (const f of files) dt.items.add(f);`;
const paste = (page, field, list) => page.eval(`(async () => { ${FILES(list)} document.querySelector(${q(field)}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))); })()`);
const pick = (page, scope, list) => page.eval(`(async () => { ${FILES(list)} const i = document.querySelector(${q(`${scope} [data-image-picker]`)}); i.click = () => {}; document.querySelector(${q(`${scope} [data-action=attach-images]`)}).click(); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))); })()`);
/** The images of a place, in order: [name, phase ('done' once in), text]. */
const chips = (page, scope) => page.eval(`[...document.querySelectorAll(${q(`${scope} .attach-chip`)})].map((c) => [c.querySelector('img')?.alt || c.title, c.dataset.phase || 'done', c.innerText.trim()])`);
const send = (page) => page.eval(`(() => { const b = document.querySelector('${P} [data-action=send]'); return [b.textContent, b.disabled]; })()`);
const all = (page, scope, n) => page.waitFor(`(() => { const c = [...document.querySelectorAll(${q(`${scope} .attach-chip`)})]; return c.length === ${n} && c.every((x) => !x.dataset.phase); })()`, 30000);
const watch = (page) => page.eval(`(() => { window.__seen = {}; const look = () => { for (const c of document.querySelectorAll('[data-upload]')) { const s = (window.__seen[c.dataset.upload] ||= []); const v = c.dataset.phase + ' ' + (c.querySelector('.upload-state')?.textContent || ''); if (s[s.length - 1] !== v) s.push(v); } requestAnimationFrame(look); }; look(); })()`);
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };

test('desktop: two pasted images show at once with their own progress, Send waits; × cancels one, the others go on; a cut connection says why and Retry succeeds; a Note\'s images too', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('a.md');
  await wb.claude(page);
  const G = `${P} .general`;
  await watch(page);
  await page.network({ up: 120000 });
  await paste(page, `${G} textarea`, [['one.png', 300], ['two.png', 200]]);
  let c = await chips(page, G);
  assert.deepEqual(c.map((x) => x.slice(0, 2)), [['one.png', 'uploading'], ['two.png', 'uploading']], 'at once');
  assert.ok(await page.eval(`[...document.querySelectorAll('${G} .upload-thumb img')].every((i) => i.complete && i.naturalWidth > 0 && i.src.startsWith('blob:'))`), 'the local files');
  assert.deepEqual(await send(page), ['Uploading', true]);
  await page.waitFor(`[...document.querySelectorAll('${G} .upload-state')].some((e) => { const n = parseInt(e.textContent, 10); return n > 5 && n < 100; })`);
  await shot(page, 'upload-desktop');
  // Enter does not send either.
  await page.eval(`document.querySelector('${G} textarea').focus()`);
  await page.type('Look at these'); await page.key('Enter', 'Enter', 13);
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('Images are still uploading'))`);
  assert.equal(await page.eval(`document.querySelectorAll('${P} .msg.user').length`), 0);
  await all(page, G, 2);
  assert.deepEqual((await chips(page, G)).map((x) => x[0]), ['one.png', 'two.png'], 'in the order added, though the second was smaller');
  assert.deepEqual(await send(page), ['Send', false]);
  const seen = Object.values(await page.eval('window.__seen'));
  for (const s of seen) assert.ok(new Set(s.filter((x) => /^uploading/.test(x))).size >= 3, `its own progress: ${s}`);
  // × on one: gone, not in the draft later; the other goes on.
  await paste(page, `${G} textarea`, [['three.png', 300], ['four.png', 200]]);
  await page.eval(`[...document.querySelectorAll('${G} [data-upload]')].find((e) => e.title === 'three.png').querySelector('[data-action=cancel-upload]').click()`);
  await sleep(100);
  assert.deepEqual((await chips(page, G)).map((x) => x[0]), ['one.png', 'two.png', 'four.png']);
  await all(page, G, 3);
  // The connection cut: red, with the reason, Retry and Remove; nothing is sent until then.
  await paste(page, `${G} textarea`, [['five.png', 300]]);
  await sleep(300);
  await page.network({ offline: true });
  await page.waitFor(`!!document.querySelector('${G} [data-phase=failed]')`, 20000);
  c = (await chips(page, G))[3];
  assert.match(c[2], /The connection was lost/);
  assert.match(c[2], /Retry$/);
  assert.deepEqual((await send(page))[1], true);
  await shot(page, 'upload-failed');
  await page.network({});
  await page.click(`${G} [data-phase=failed] [data-action=retry-upload]`);
  await all(page, G, 4);
  assert.deepEqual((await chips(page, G)).map((x) => x[0]), ['one.png', 'two.png', 'four.png', 'five.png']);
  // Sent with exactly these.
  assert.deepEqual(await send(page), ['Send', false]);
  await page.click(`${P} [data-action=send]`);
  await page.waitFor(`document.querySelectorAll('${P} .msg.user .msg-images img').length === 4`);
  await wb.idle(page);
  assert.ok(await page.eval(`document.querySelector('${G} .attach-chip') === null`));
  // A draft closed meanwhile keeps its image: Reopen has it.
  await page.network({ up: 120000 });
  await paste(page, `${G} textarea`, [['late.png', 200]]);
  const id = await page.eval(`document.querySelector('${P} .draft-tab.active')?.dataset.draftId || null`);
  await page.eval(`document.querySelector('${P} .draft-tab.active .draft-tab-close').click()`);
  await page.waitFor(`!!document.querySelector('.toast [data-action=reopen-draft]') && !document.querySelector('${G} .attach-chip')`);
  assert.deepEqual(await send(page), ['Send', false], 'the other draft is not held up');
  await page.eval(`document.querySelector('.toast [data-action=reopen-draft]').click()`);
  await all(page, G, 1);
  assert.equal(await page.eval(`document.querySelector('${P} .draft-tab.active')?.dataset.draftId || null`), id);
  assert.deepEqual(page.errors, []);
});

test('phone: three photos picked, one HEIC: thumbnails and progress at once, the HEIC shows Processing before it is in; a Note\'s question box the same; targets for a finger', { skip, timeout: 150000 }, async () => {
  const page = await wb.open('a.md', { phone: true });
  await page.eval(`document.querySelector('.m-drawer-btn').click()`);
  await page.waitFor(`!!document.querySelector('.m-panes [data-pane=claude]')`);
  await page.eval(`document.querySelector('.m-panes [data-pane=claude]').click()`);
  await page.waitFor(`!!document.querySelector('.composer-row [data-action=attach-images]')`);
  await watch(page);
  await page.network({ up: 150000 });
  const G = `${P} .general`;
  await pick(page, '.composer-row', [['a.png', 200], ['IMG_1.HEIC', 150], ['b.png', 200]]);
  assert.deepEqual((await chips(page, G)).map((x) => x[1]), ['uploading', 'uploading', 'uploading']);
  assert.deepEqual(await send(page), ['Uploading', true]);
  await page.waitFor(`!!document.querySelector('${G} [data-phase=processing]')`);
  await shot(page, 'upload-phone');
  const box = await page.eval(`(() => { const x = document.querySelector('${G} .chip-x').getBoundingClientRect(); const c = [...document.querySelectorAll('${G} .attach-chip')].map((e) => e.getBoundingClientRect()); return [x.width, x.height, c.every((r) => r.left >= 0 && r.right <= innerWidth)]; })()`);
  assert.ok(box[0] >= 40 && box[1] >= 40 && box[2], JSON.stringify(box));
  await all(page, G, 3);
  assert.deepEqual((await chips(page, G)).map((x) => x[0]), ['a.png', 'IMG_1.jpg', 'b.png']);
  const heic = await page.eval(`Object.values(window.__seen).find((s) => s.filter((x) => x === 'processing Processing').length && s.length > 2)`);
  assert.ok(heic, 'uploading, then Processing');
  assert.deepEqual(await send(page), ['Send', false]);
  assert.deepEqual(page.errors, []);
});

test('a Note\'s question box: its images show their progress in the Note, and its Send waits for them', { skip, timeout: 100000 }, async () => {
  for (const phone of [false, true]) {
    const page = await wb.open('a.md', { phone });
    const N = '.note-popup';
    // A rectangle Note on the document.
    if (phone) await page.eval(`document.querySelector('.m-rect').click()`); else await page.key('r', 'KeyR', 82);
    if (!phone && !(await page.eval(`!!document.querySelector('.md-tab .rect-mode, .tb-btn.on [data-tool=rect]')`))) await page.eval(`(document.querySelector('[data-tool=rect]') || document.querySelectorAll('.toolbar .tb-btn')[4]).click()`);
    await page.waitFor(`!!document.querySelector('.md-doc h1')`);
    const r = await page.eval(`(({ left, top }) => ({ left, top }))(document.querySelector('.md-doc').getBoundingClientRect())`);
    if (phone) await page.touchDrag(r.left + 10, r.top + 5, r.left + 200, r.top + 90); else await page.drag(r.left + 5, r.top + 2, r.left + 300, r.top + 90);
    await page.waitFor(`!!document.querySelector('${N} textarea')`);
    await page.network({ up: 120000 });
    await paste(page, `${N} textarea`, [['shot.png', 250], ['IMG_2.HEIC', 80]]);
    assert.deepEqual((await chips(page, N)).map((x) => x[1]), ['uploading', 'uploading'], `phone: ${phone}`);
    assert.deepEqual(await page.eval(`(() => { const b = document.querySelector('${N} [data-action=note-send]'); return [b.disabled, b.dataset.sendState]; })()`), [true, 'uploading']);
    await page.waitFor(`!!document.querySelector('${N} [data-phase=processing]')`);
    await shot(page, `upload-note-${phone ? 'phone' : 'desktop'}`);
    await all(page, N, 2);
    assert.deepEqual((await chips(page, N)).map((x) => x[0]), ['shot.png', 'IMG_2.jpg']);
    assert.equal(await page.eval(`document.querySelector('${N} [data-action=note-send]').disabled`), false);
    assert.deepEqual(page.errors, []);
    await wb.reset();
  }
});
