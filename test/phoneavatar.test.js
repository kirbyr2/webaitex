// A custom avatar on a phone takes the default avatar's place and size, whatever its own (update38 §14).
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep } from './fixtures/workbench.mjs';

let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n' } }); });
after(async () => { if (wb) await wb.close(); });

const PANEL = '.agent-panel[data-agent=claude]';
const measure = (page) => page.eval(`[...document.querySelectorAll('${PANEL} .msg.user')].map((m) => { const r = (e) => { const b = e.getBoundingClientRect(); return b; }; const box = r(m); const a = m.querySelector('.avatar-btn.user'); const i = r(a.querySelector('img')); const b = r(a); const k = r(a.querySelector('.user-mark')); const hit = getComputedStyle(a, '::after');
  return { right: Math.round(box.right - b.right), top: Math.round(b.top - box.top), btn: [b.width, b.height], mark: [k.width, k.height], inside: i.left >= b.left - 0.5 && i.right <= b.right + 0.5 && i.top >= b.top - 0.5 && i.bottom <= b.bottom + 0.5, fit: getComputedStyle(a.querySelector('img')).objectFit, bubble: Math.round(box.height), hit: hit.content !== 'none' }; })`);

test('a large PNG and a wide SVG stay in the default avatar\'s place, in both orientations and themes; a tap opens its setting', { skip }, async () => {
  const page = await wb.open('a.md', { phone: true });
  await page.waitFor('!!document.querySelector("[data-action=open-agent]")');
  await page.click('[data-action=open-agent]');
  if (!(await page.eval(`!!document.querySelector('${PANEL}')`))) await page.click('[data-pane=claude]');
  const send = async (text) => { wb.script({ blocks: [{ type: 'text', text: 'Fine.' }] }); await page.waitFor(`!!document.querySelector('${PANEL} .general-input')`); await page.eval(`document.querySelector('${PANEL} .general-input').focus()`); await page.type(text); await page.click(`${PANEL} [data-action=send]`); await wb.idle(page); await sleep(300); };
  await send('first message');
  const def = (await measure(page))[0];
  assert.deepEqual([def.btn, def.mark, def.inside], [[11, 11], [11, 11], true]);
  const png = path.join(wb.tmp, 'big.png');
  fs.writeFileSync(png, Buffer.from(await page.eval(`(async () => { const c = document.createElement('canvas'); c.width = c.height = 2400; const x = c.getContext('2d'); x.fillStyle = '#c33'; x.fillRect(0, 0, 2400, 2400); return c.toDataURL('image/png').split(',')[1]; })()`), 'base64'));
  const svg = path.join(wb.tmp, 'wide.svg');
  fs.writeFileSync(svg, '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 300"><rect width="900" height="300" fill="#36c"/></svg>');
  for (const file of [png, svg]) {
    await page.click(`${PANEL} .avatar-btn.user`); // (the tap opens Settings → UI → Avatar)
    await page.waitFor(`!!document.querySelector('[data-action=upload-avatar]')`);
    const was = await page.eval(`document.querySelector('.avatar-preview [data-avatar]')?.dataset.uploadedIcon || ''`);
    await page.chooseFile([file], () => page.click('[data-action=upload-avatar]'));
    await page.waitFor(`(document.querySelector('.avatar-preview [data-avatar=uploaded]')?.dataset.uploadedIcon || ${JSON.stringify(was)}) !== ${JSON.stringify(was)}`, 10000);
    assert.ok(await page.eval(`(() => { const i = document.querySelector('.avatar-preview img').getBoundingClientRect(); return i.width <= 32.5 && i.width > 20; })()`), 'the preview in Settings keeps its size');
    await page.click('[data-pane=claude]');
    await send(`after ${path.basename(file)}`);
    for (const theme of ['light', 'dark']) {
      await wb.put('/api/settings', { uiAppearance: theme }).catch(() => {});
      await page.eval(`document.documentElement.dataset.scheme = '${theme}'`);
      for (const [w, h] of [[390, 844], [844, 390]]) {
        await page.screen(w, h); await sleep(400);
        await page.waitFor(`[...document.querySelectorAll('${PANEL} .avatar-btn.user img')].every((i) => i.complete && i.naturalWidth > 0)`, 8000);
        for (const m of await measure(page)) assert.deepEqual({ ...m, fit: 0 }, { ...def, fit: 0 }, `${path.basename(file)} ${theme} ${w}×${h}: ${JSON.stringify(m)}`);
      }
      await page.screen(390, 844); await sleep(300);
    }
  }
  assert.equal((await measure(page))[0].fit, 'contain');
  assert.deepEqual(page.errors, []);
});
