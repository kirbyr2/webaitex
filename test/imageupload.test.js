// Images on their way into a draft or a Note (update38 §20): thumbnails at
// once, each with its progress, Processing, cancel, a cut connection, failure
// and Retry; a throttled network, desktop and phone. Sending meanwhile:
// sendwhileuploading.test.js.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { paste, pick, chips } from './fixtures/images.mjs';

let wb = null; let dir = null;
before(async () => {
  if (skip) return;
  // The HEIC converter replaced by one that takes 1.5 s and returns a real JPEG's bytes; a file under 10 kB can't be converted.
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-heic-'));
  const jpeg = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';
  fs.writeFileSync(path.join(dir, 'converter.mjs'), `export default async ({ buffer }) => { if (buffer.byteLength < 10000) throw new Error('not a HEIC'); await new Promise((r) => setTimeout(r, 1500)); return Buffer.from('${jpeg}', 'base64'); };\n`);
  fs.writeFileSync(path.join(dir, 'hook.mjs'), `import { registerHooks } from 'node:module';\nregisterHooks({ resolve: (s, c, next) => (s === 'heic-convert' ? { url: new URL('./converter.mjs', import.meta.url).href, shortCircuit: true } : next(s, c)) });\n`);
  wb = await startWorkbench({ files: { 'a.md': '# A\n\nSome words to select here.\n' }, env: { NODE_OPTIONS: `--import=${path.join(dir, 'hook.mjs')}` } });
});
after(async () => { if (wb) await wb.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
afterEach(async () => { if (wb) await wb.reset(); });

const P = '.agent-panel[data-agent=claude]';
const send = (page) => page.eval(`(() => { const b = document.querySelector('${P} [data-action=send]'); return [b.textContent, b.disabled]; })()`);
const all = (page, scope, n) => page.waitFor(`(() => { const c = [...document.querySelectorAll(${q(`${scope} .attach-chip`)})]; return c.length === ${n} && c.every((x) => !x.dataset.phase); })()`, 30000);
const watch = (page) => page.eval(`(() => { window.__seen = {}; const look = () => { for (const c of document.querySelectorAll('[data-upload]')) { const s = (window.__seen[c.dataset.upload] ||= []); const v = c.dataset.phase + ' ' + (c.querySelector('.upload-state')?.textContent || ''); if (s[s.length - 1] !== v) s.push(v); } requestAnimationFrame(look); }; look(); })()`);
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };

test('desktop: two pasted images show at once with their own progress, Send stays; × cancels one, the others go on; a cut connection says why and goes on by itself; one the server refuses has its reason, Retry and ×, and Send waits for that', { skip, timeout: 150000 }, async () => {
  const line = await wb.tunnel();
  const page = await wb.open('a.md', { base: line.base });
  await wb.claude(page);
  const G = `${P} .general`;
  await watch(page);
  await page.network({ up: 120000 });
  await paste(page, `${G} textarea`, [['one.png', 300], ['two.png', 200]]);
  let c = await chips(page, G);
  assert.deepEqual(c.map((x) => x.slice(0, 2)), [['one.png', 'uploading'], ['two.png', 'uploading']], 'at once');
  assert.ok(await page.eval(`[...document.querySelectorAll('${G} .upload-thumb img')].every((i) => i.complete && i.naturalWidth > 0 && i.src.startsWith('blob:'))`), 'the local files');
  assert.deepEqual(await send(page), ['Send', false]);
  await page.waitFor(`[...document.querySelectorAll('${G} .upload-state')].some((e) => { const n = parseInt(e.textContent, 10); return n > 5 && n < 100; })`);
  await shot(page, 'upload-desktop');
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
  // The connection cut: the reason, and it goes on by itself, the image from its beginning.
  await paste(page, `${G} textarea`, [['five.png', 300]]);
  await sleep(300);
  line.cut();
  await page.waitFor(`!!document.querySelector('${G} [data-phase=lost]')`, 20000);
  c = (await chips(page, G))[3];
  assert.match(c[2], /The connection was lost\. The upload goes on when it is back\./);
  assert.deepEqual(await send(page), ['Send', false]);
  await shot(page, 'upload-lost');
  await page.network({});
  line.mend();
  await all(page, G, 4);
  assert.deepEqual((await chips(page, G)).map((x) => x[0]), ['one.png', 'two.png', 'four.png', 'five.png']);
  // One the server refuses: red, with the reason, Retry and Remove; Send and Enter wait for that.
  await page.eval(`(async () => { const dt = new DataTransfer(); dt.items.add(new File([new Uint8Array(5000)], 'bad.heic', { type: 'image/heic' })); document.querySelector('${G} textarea').dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })); })()`);
  await page.waitFor(`!!document.querySelector('${G} [data-phase=failed]')`, 20000);
  assert.match((await chips(page, G))[4][2], /^This image couldn’t be converted\.[^]*Retry$/);
  assert.deepEqual(await send(page), ['Send', true]);
  await shot(page, 'upload-failed');
  await page.eval(`document.querySelector('${G} textarea').focus()`);
  await page.type('Look at these'); await page.key('Enter', 'Enter', 13);
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('An image could not be uploaded'))`);
  assert.equal(await page.eval(`document.querySelectorAll('${P} .msg.user').length`), 0);
  await page.click(`${G} [data-phase=failed] [data-action=retry-upload]`);
  await page.waitFor(`!!document.querySelector('${G} [data-phase=failed]')`, 20000);
  await page.click(`${G} [data-phase=failed] .chip-x`);
  await all(page, G, 4);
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
  assert.deepEqual(await send(page), ['Send', false]);
  await page.waitFor(`!!document.querySelector('${G} [data-phase=processing]')`);
  await shot(page, 'upload-phone');
  const box = await page.eval(`(() => { const x = document.querySelector('${G} .chip-x').getBoundingClientRect(); const c = [...document.querySelectorAll('${G} .attach-chip')].map((e) => e.getBoundingClientRect()); return [x.width, x.height, c.every((r) => r.left >= 0 && r.right <= innerWidth)]; })()`);
  assert.ok(box[0] >= 40 && box[1] >= 40 && box[2], JSON.stringify(box));
  await all(page, G, 3);
  assert.deepEqual((await chips(page, G)).map((x) => x[0]), ['a.png', 'IMG_1.jpg', 'b.png']);
  const heic = await page.eval(`Object.values(window.__seen).find((s) => s.filter((x) => x === 'processing Processing').length && s.length > 2)`);
  assert.ok(heic, 'uploading, then Processing');
  // Shown from the local files; the HEIC, which Chrome can't show, from the server's copy (update39).
  await page.waitFor(`[...document.querySelectorAll('${G} .attach-chip img')].filter((i) => i.complete && i.naturalWidth > 0).length === 3`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${G} .attach-chip img')].map((i) => /^blob:/.test(i.src))`), [true, false, true]);
  assert.deepEqual(await send(page), ['Send', false]);
  assert.deepEqual(page.errors, []);
});

test('a Note\'s question box: its images show their progress in the Note, and its Send stays', { skip, timeout: 100000 }, async () => {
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
    assert.deepEqual(await page.eval(`(() => { const b = document.querySelector('${N} [data-action=note-send]'); return [b.disabled, b.dataset.sendState]; })()`), [false, 'send']);
    await page.waitFor(`!!document.querySelector('${N} [data-phase=processing]')`);
    await shot(page, `upload-note-${phone ? 'phone' : 'desktop'}`);
    await all(page, N, 2);
    assert.deepEqual((await chips(page, N)).map((x) => x[0]), ['shot.png', 'IMG_2.jpg']);
    assert.equal(await page.eval(`document.querySelector('${N} [data-action=note-send]').disabled`), false);
    assert.deepEqual(page.errors, []);
    await wb.reset();
  }
});

test('sent with a photo to convert, and the connection cut for a moment (update44): its line says how much is sent, then "Processing images", never 100%; another device only that it waits', { skip, timeout: 90000 }, async () => {
  const line = await wb.tunnel();
  const page = await wb.open('a.md', { base: line.base });
  await wb.claude(page);
  // (A turn runs: the message waits after its images are in, too.)
  const go = path.join(wb.tmp, 'go');
  fs.rmSync(go, { force: true });
  wb.script({ waitFile: go, blocks: [{ type: 'text', text: 'First.' }] });
  await wb.ask(page, 'Before');
  await page.waitFor(`!!document.querySelector('${P} .running-line') && !!document.querySelector('${P} [data-conv-tab]:not([data-conv-tab^="new"])')`, 15000);
  const other = await wb.open('a.md');
  await wb.claude(other);
  await other.waitFor(`!!document.querySelector('${P} .running-line')`, 15000);
  const label = `document.querySelector('${P} [data-queue-id] .queued-label')?.textContent`;
  for (const p of [page, other]) await p.eval(`(() => { window.__L = []; const f = () => { const s = ${label}; if (s && __L.at(-1) !== s) __L.push(s); }; new MutationObserver(f).observe(document.body, { subtree: true, childList: true, characterData: true }); })()`);
  await page.mouseTo(5, 5); // (in front again)
  await page.network({ up: 60000 });
  await paste(page, `${P} .general textarea`, [['a.png', 60], ['IMG_1.HEIC', 180]]);
  await page.eval(`document.querySelector('${P} .general textarea').focus()`);
  await page.type('Two of them');
  await page.key('Enter', 'Enter', 13);
  await page.waitFor(`/^Uploading images 1\\/2 · \\d+%, sends when done$/.test(${label})`, 20000);
  await line.cut();
  await page.waitFor(`!!document.querySelector('${P} .queued-image.lost')`, 20000);
  assert.match(await page.eval(label), /^Uploading images 1\/2 · \d+%, sends when done$/);
  await line.mend();
  await page.waitFor(`${label} === 'Processing images'`, 40000);
  await shot(page, 'label-processing');
  await page.waitFor(`${label} === 'Queued'`, 20000);
  const [mine, theirs] = [await page.eval('__L'), await other.eval('__L')];
  assert.ok(mine.every((x) => /^(Uploading images [01]\/2 · \d\d?%, sends when done|Processing images|Queued)$/.test(x)), q(mine));
  assert.deepEqual(theirs, ['Waiting for images', 'Queued']);
  fs.writeFileSync(go, '');
  await page.waitFor(`document.querySelectorAll('${P} .msg.user').length === 2`, 20000);
  await wb.idle(page);
  assert.deepEqual([page.errors, other.errors].flat().filter((e) => !/Failed to (fetch|load)|ERR_|WebSocket/.test(e)), []);
});
