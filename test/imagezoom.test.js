// Zooming an image file's tab and an enlarged image (update39): the geometry,
// then both on a computer and on a phone.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { placed, putPoint, zoomTo, panBy, pointAt, stepZoom, toggleZoom } from '../web/imagezoom.js';
import { wheelFactor } from '../web/pinchzoom.js';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';
import { png } from './fixtures/png.mjs';

const near = (a, b, d = 0.01) => Math.abs(a - b) <= d;

test('geometry: fitted whole and never enlarged; the point under the pointer stays there; every edge comes into sight; zooming out ends fitted', () => {
  const box = { w: 1000, h: 800, x: 30, top: 20, bottom: 60 };
  const wide = { w: 4000, h: 1000 }; const tall = { w: 500, h: 5000 }; const small = { w: 200, h: 100 };
  assert.ok(near(placed(wide, box, null).w, 940) && placed(wide, box, null).fit);
  assert.ok(near(placed(tall, box, null).h, 720));
  assert.deepEqual([placed(small, box, null).scale, placed(small, box, null).left], [1, 400]);
  for (const img of [wide, tall, small]) {
    const f = placed(img, box, null);
    for (const [fx, fy] of [[0, 0], [1, 1], [0.13, 0.9], [0.5, 0.5]]) {
      const x = f.left + fx * f.w; const y = f.top + fy * f.h;
      let view = null;
      for (let i = 0; i < 60; i += 1) {
        const at = placed(img, box, view);
        view = zoomTo(img, box, view, at.scale * 1.07, x, y);
        const p = placed(img, box, view);
        assert.ok(near(p.left + fx * p.w, x, 0.5) && near(p.top + fy * p.h, y, 0.5), `${img.w}×${img.h} at ${fx},${fy}, step ${i}`);
      }
      assert.equal(placed(img, box, view).scale, 8, 'up to 800%');
      for (let i = 0; i < 80 && view; i += 1) view = zoomTo(img, box, view, placed(img, box, view).scale / 1.07, x + 40, y - 30);
      assert.equal(view, null, 'fitted again');
    }
    // Dragged far each way: that edge is in sight, clear of the bar.
    const v = zoomTo(img, box, null, 8);
    const l = placed(img, box, panBy(img, box, v, 1e6, 1e6)); const r = placed(img, box, panBy(img, box, v, -1e6, -1e6));
    assert.ok(l.left >= 0 && l.top >= 0 && r.left + r.w <= box.w && r.top + r.h <= box.h - box.bottom + 0.01);
  }
  assert.equal(panBy(wide, box, null, 50, 0), null, 'a fitted image does not move');
  // Another box (a turned phone): the same point in the middle.
  const v = putPoint(wide, box, 2, 0.4, 0.5, 500, 400);
  const turned = placed(wide, { w: 400, h: 900, x: 12, top: 27, bottom: 60 }, v);
  assert.ok(near(pointAt(turned, 200, 450).fx, 0.4, 0.001) && turned.scale === 2);
});

test('steps: the buttons stop at the actual size; a double-click goes there, to twice that when it is what fits, and back; a pinch and a wheel notch', () => {
  assert.equal(stepZoom(0.9, 1), 1); assert.equal(stepZoom(1.1, -1), 1); assert.equal(stepZoom(1, 1), 1.25); assert.equal(stepZoom(1, -1), 0.8); assert.equal(stepZoom(2, 1), 2.5);
  assert.equal(toggleZoom({ fit: true, scale: 0.3 }), 1); assert.equal(toggleZoom({ fit: true, scale: 1 }), 2); assert.equal(toggleZoom({ fit: false, scale: 3 }), null);
  const e = (deltaY, more = {}) => wheelFactor({ deltaY, deltaX: 0, deltaMode: 0, ...more });
  assert.ok(near(e(-10), Math.exp(0.1), 1e-6), 'a pinch: as much as the fingers');
  assert.ok(near(e(-100), Math.exp(0.25), 1e-6), 'a notch');
  assert.ok(e(3, { deltaMode: 1 }) < 1 && e(3, { deltaMode: 1 }) > 0.8, 'a notch in lines');
});

let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'a.md': '# A\n', 'shot.png': png(2400, 1500), 'small.png': png(120, 80) }, config: { claude: { typeToComposer: false } } });
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const STAGE = `[...document.querySelectorAll('.zoom-stage')].filter((e) => e.offsetParent || e.closest('.lightbox')).pop()`;
/** The image as shown, its zoom, and the free space. */
const state = (page) => page.eval(`(() => { const s = ${STAGE}; const i = s.querySelector('img').getBoundingClientRect(); const b = s.getBoundingClientRect(); const bar = s.querySelector('.zoom-bar').getBoundingClientRect(); return { left: i.left, top: i.top, right: i.right, bottom: i.bottom, w: i.width, h: i.height, zoom: s.dataset.zoom, percent: s.querySelector('[data-zoom-percent]').textContent, sl: b.left, st: b.top, sr: b.right, sb: b.bottom, bar: bar.top }; })()`);
const until = async (page, want, ms = 5000) => { const end = Date.now() + ms; let s; for (;;) { s = await state(page).catch(() => null); if (s && want(s)) return s; if (Date.now() > end) assert.fail(`not reached: ${want} ${JSON.stringify(s)}`); await sleep(50); } };
const ready = (page) => page.waitFor(`!!(${STAGE})?.dataset.zoom`);
const frac = (s, x, y) => [(x - s.left) / s.w, (y - s.top) / s.h];
const button = (page, what) => page.eval(`(${STAGE}).querySelector('[data-action=image-zoom-${what}]').click()`);

/** Everything both places do, on a computer. */
async function everything(page, natural) {
  await ready(page);
  const fit = await state(page);
  assert.equal(fit.zoom, 'fit');
  assert.ok(fit.left >= fit.sl && fit.right <= fit.sr && fit.top >= fit.st && fit.bottom <= fit.bar, 'whole, above the bar');
  // A pinch around a point: it stays.
  const x = fit.left + fit.w * 0.2; const y = fit.top + fit.h * 0.7;
  for (let i = 0; i < 30; i += 1) await page.wheel(x, y, 0, -8, 2);
  let s = await until(page, (v) => v.w > fit.w * 5);
  assert.ok(near(frac(s, x, y)[0], 0.2, 0.003) && near(frac(s, x, y)[1], 0.7, 0.003), 'under the pointer');
  for (let i = 0; i < 40; i += 1) await page.wheel(x, y, 0, -40, 2);
  s = await until(page, (v) => v.percent === '800%');
  assert.ok(near(s.w, natural * 8, 1));
  // Two fingers scroll, a drag moves; every edge can be reached.
  const at = await state(page);
  await page.wheel(x, y, 60, 40);
  await until(page, (v) => near(v.left, at.left - 60, 1) && near(v.top, at.top - 40, 1));
  const mx = (s.sl + s.sr) / 2; const my = (s.st + s.bar) / 2;
  await page.drag(mx, my, mx + 50, my - 30);
  await until(page, (v) => near(v.left, at.left - 10, 1.5) && near(v.top, at.top - 70, 1.5));
  for (const [dx, dy, edge] of [[1e5, 1e5, (v) => v.left >= v.sl && v.top >= v.st], [-1e5, -1e5, (v) => v.right <= v.sr && v.bottom <= v.bar]]) { await page.wheel(mx, my, -dx, -dy); await until(page, edge); }
  // Buttons and keys.
  await button(page, 'fit'); await until(page, (v) => v.zoom === 'fit');
  await button(page, 'actual'); s = await until(page, (v) => v.percent === '100%'); assert.ok(near(s.w, natural, 1));
  await button(page, 'in'); await until(page, (v) => v.percent === '125%');
  await button(page, 'out'); await until(page, (v) => v.percent === '100%');
  await page.press('+'); await until(page, (v) => v.percent === '125%');
  await page.press('-'); await until(page, (v) => v.percent === '100%');
  await page.press('0'); await until(page, (v) => v.zoom === 'fit');
  return fit;
}
const doubleClick = (page, x, y) => page.eval(`(() => { const e = document.elementFromPoint(${x}, ${y}); for (const n of [1, 2]) for (const type of ['pointerdown', 'pointerup', 'click']) e.dispatchEvent(new (type === 'click' ? MouseEvent : PointerEvent)(type, { bubbles: true, clientX: ${x}, clientY: ${y}, detail: n, buttons: type === 'pointerdown' ? 1 : 0 })); e.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, clientX: ${x}, clientY: ${y} })); })()`);

test('an image file\'s tab: pinch, wheel, drag, buttons, keys and double-click; the zoom stays while another tab is shown; the keys belong to the chat once it is clicked', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('shot.png');
  const fit = await everything(page, 2400);
  const x = fit.left + fit.w * 0.8; const y = fit.top + fit.h * 0.3;
  await doubleClick(page, x, y);
  let s = await until(page, (v) => v.percent === '100%');
  assert.ok(near(frac(s, x, y)[0], 0.8, 0.003) && near(frac(s, x, y)[1], 0.3, 0.003), 'at that point');
  await wb.file(page, 'a.md');
  await wb.tab(page, 'shot.png');
  await ready(page);
  const back = await state(page);
  assert.ok(back.percent === '100%' && near(back.left, s.left, 1) && near(back.top, s.top, 1), 'as it was left');
  await doubleClick(page, x, y);
  await until(page, (v) => v.zoom === 'fit');
  // A small image is never enlarged by itself; a double-click makes it twice as large.
  await wb.file(page, 'small.png');
  await page.waitFor(`(${STAGE})?.querySelector('img').naturalWidth === 120 && !!(${STAGE}).dataset.zoom`);
  s = await state(page);
  assert.ok(s.w === 120 && s.percent === '100%' && s.zoom === 'fit');
  await doubleClick(page, s.left + 60, s.top + 40);
  s = await until(page, (v) => v.percent === '200%');
  assert.equal(Math.round(s.w), 240);
  // In the chat, the same keys are text.
  await wb.claude(page);
  await page.click('.agent-panel[data-agent=claude] textarea.general-input');
  await page.press('0+');
  await sleep(200);
  assert.equal(await page.eval(`document.querySelector('.agent-panel[data-agent=claude] textarea.general-input').value`), '0+');
  assert.equal((await state(page)).percent, '200%');
  await page.clickAt(s.left + 60, s.top + 40);
  await page.press('0');
  await until(page, (v) => v.zoom === 'fit');
  assert.deepEqual(page.errors, []);
});

const paste = (page, w, h) => page.eval(`(async () => {
  const c = document.createElement('canvas'); c.width = ${w}; c.height = ${h}; c.getContext('2d').fillRect(0, 0, ${w}, ${h});
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
  document.querySelector('.agent-panel textarea.general-input').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
})()`);
const uploaded = (page, n) => page.waitFor(`document.querySelectorAll('.draft .attach-chip:not([data-upload]) .chip-open').length === ${n}`);

test('an enlarged image of a draft and of a sent message: the same; the next one opens fitted; a drag never closes it, a click beside the image and Esc do', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('a.md');
  await wb.claude(page);
  await paste(page, 2000, 1000); await uploaded(page, 1);
  await paste(page, 300, 900); await uploaded(page, 2);
  await page.click('.draft .attach-chip .chip-open');
  const fit = await everything(page, 2000);
  await button(page, 'actual'); await until(page, (v) => v.percent === '100%');
  await page.eval(`document.querySelector('.lightbox [aria-label="Next image"]').click()`);
  await page.waitFor(`(${STAGE}).querySelector('img').naturalWidth === 300 && !!(${STAGE}).dataset.zoom`);
  let s = await state(page);
  assert.ok(s.zoom === 'fit' && s.h <= 900);
  // Let go beside the image, also when it is not zoomed; and a drag that begins there.
  const inside = [(s.left + s.right) / 2, (s.top + s.bottom) / 2]; const beside = [s.left - 120, s.top + 60];
  await page.drag(...inside, ...beside); await page.drag(...beside, ...inside);
  await page.press('+'); await until(page, (v) => v.zoom !== 'fit');
  await page.drag(...inside, ...beside);
  await page.clickAt(...inside);
  await sleep(150);
  assert.ok(await page.eval(`!!document.querySelector('.lightbox')`), 'still open');
  await page.key('ArrowLeft', 'ArrowLeft', 37);
  await page.waitFor(`(${STAGE}).querySelector('img').naturalWidth === 2000 && (${STAGE}).dataset.zoom === 'fit'`);
  await page.clickAt(fit.sl + 8, fit.st + 8);
  await page.waitFor(`!document.querySelector('.lightbox')`);
  // Sent: from the message, closed with Esc.
  await page.click('.agent-panel[data-agent=claude] [data-action=send]');
  await page.waitFor(`document.querySelectorAll('.msg.user .msg-images img').length === 2`);
  await page.click('.msg.user .msg-images img');
  await ready(page);
  s = await state(page);
  const x = s.left + s.w * 0.6; const y = s.top + s.h * 0.5;
  for (let i = 0; i < 12; i += 1) await page.wheel(x, y, 0, -8, 2);
  const z = await until(page, (v) => v.w > s.w * 2);
  assert.ok(near(frac(z, x, y)[0], 0.6, 0.003));
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.lightbox')`);
  await wb.idle(page);
  assert.deepEqual(page.errors, []);
});

test('on a phone, upright and turned: two fingers zoom around their middle, one moves, a double tap switches; the interface keeps its size', { skip, timeout: 90000 }, async () => {
  const page = await wb.open('shot.png', { phone: true });
  await ready(page);
  const layout = () => page.eval(`[visualViewport.scale, document.querySelector('.m-topbar').getBoundingClientRect().width === innerWidth, scrollX, scrollY]`);
  for (const [w, h] of [[390, 844], [844, 390]]) {
    await page.screen(w, h);
    const fit = await until(page, (v) => v.zoom === 'fit' && near(v.sr - v.sl, w, 1) && near(v.left + v.right, v.sl + v.sr, 1) && v.bottom <= v.bar);
    const cx = fit.left + fit.w * 0.4; const cy = fit.top + fit.h * 0.5;
    await page.pinch([cx - 20, cy, cx + 20, cy], [cx - 90, cy, cx + 90, cy]);
    let s = await until(page, (v) => near(v.w, fit.w * 4.5, 4));
    assert.ok(near(frac(s, cx, cy)[0], 0.4, 0.01), 'their middle stays');
    await page.touchDrag(cx, cy, cx - 60, cy + 10);
    await until(page, (v) => near(v.left, s.left - 60, 3));
    await page.tap(cx, cy); await page.tap(cx, cy);
    await until(page, (v) => v.zoom === 'fit');
    await sleep(400);
    await page.tap(cx, cy); await page.tap(cx, cy);
    s = await until(page, (v) => v.percent === '100%');
    assert.ok(near(frac(s, cx, cy)[0], 0.4, 0.01), 'at that point');
    await sleep(400);
    await page.tap(cx, cy); await page.tap(cx, cy);
    await until(page, (v) => v.zoom === 'fit');
    assert.deepEqual(await layout(), [1, true, 0, 0]);
  }
  assert.deepEqual(page.errors, []);
});
