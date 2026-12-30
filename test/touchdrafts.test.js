// The draft tabs on a touch screen (update41 §4): the row comes by itself as
// soon as the only draft holds something; the message box stays where it is.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { startWorkbench, skip, sleep } from './fixtures/workbench.mjs';

const P = '.agent-panel[data-agent=claude]';
const BOX = `${P} textarea.general-input`;
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': `# A\n\nWords of the document to quote.\n` } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const row = (page) => page.eval(`(() => { const r = document.querySelector('.draft-strip-wrap').getBoundingClientRect(); return r.width ? Math.round(r.height) : 0; })()`);
const box = (page) => page.eval(`(() => { const r = document.querySelector('${BOX}').getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10); })()`);
const focused = (page) => page.eval(`document.activeElement === document.querySelector('${BOX}')`);
const text = (page) => page.eval(`document.querySelector('${BOX}').value`);
const tabs = (page) => page.eval(`[...document.querySelectorAll('.draft-tab[data-draft-id]')].map((e) => e.querySelector('.draft-tab-title').textContent)`);
const tap = async (page, sel) => { const c = await page.waitFor(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`); await page.tap(c.x, c.y); await sleep(150); };
const tapTab = async (page, name) => { const c = await page.eval(`(() => { const e = [...document.querySelectorAll('.draft-tab[data-draft-id]')].find((x) => x.querySelector('.draft-tab-title').textContent === ${JSON.stringify(name)}); e.scrollIntoView({ inline: 'nearest' }); const r = e.getBoundingClientRect(); return { x: r.left + 24, y: r.top + r.height / 2 }; })()`); await page.tap(c.x, c.y); await sleep(200); };
const erase = async (page, n) => { for (let i = 0; i < n; i += 1) await page.key('Backspace', 'Backspace', 8); };
/** A blur of the message box since the last look: the keyboard would have closed. */
const watch = (page) => page.eval(`(() => { window.__blurs = 0; document.querySelector('${BOX}').addEventListener('blur', () => { window.__blurs += 1; }); return 1; })()`);
const blurs = (page) => page.eval(`window.__blurs`);
async function open(opts) {
  const page = await wb.open('a.md', opts);
  if (opts.phone) {
    await page.click('[data-action=open-agent]');
    await page.waitFor(`!!document.querySelector('.agent-panel')`);
    if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('[data-pane=claude]');
  } else await wb.claude(page);
  await page.waitFor(`!!document.querySelector('${BOX}')`);
  await sleep(300);
  return page;
}

for (const [device, opts] of [['a phone', { phone: true }], ['a tablet without a mouse', { touch: true, width: 1180, height: 820 }]]) test(`${device}: no row for an empty draft; it comes with the first letter and goes with the last one, while the box, the cursor and the keyboard stay; + opens a blank draft beside it`, { skip, timeout: 60000 }, async () => {
  const page = await open(opts);
  assert.equal(await row(page), 0);
  await tap(page, BOX);
  await watch(page);
  const at = await box(page);
  await page.type('H');
  await page.waitFor(`!!document.querySelector('.draft-strip-wrap.open')`);
  assert.deepEqual([await box(page), await focused(page), await blurs(page)], [at, true, 0]);
  assert.deepEqual(await tabs(page), ['H']);
  assert.ok((await row(page)) >= 40);
  await erase(page, 1);
  await page.waitFor(`!document.querySelector('.draft-strip-wrap.open')`);
  assert.deepEqual([await row(page), await box(page), await focused(page)], [0, at, true]);
  await page.type('Half a message');
  await shot(page, `touch-drafts-${opts.phone ? 'phone' : 'tablet'}`);
  // Large enough: +, a tab, the ×.
  const sizes = await page.eval(`['.draft-plus', '.draft-tab', '.draft-tab-close'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return Math.min(r.width, r.height); })`);
  assert.ok(sizes.every((x) => x >= 38), JSON.stringify(sizes));
  await tap(page, '.draft-plus');
  await page.waitFor(`document.querySelectorAll('.draft-tab[data-draft-id]').length === 2`);
  assert.deepEqual([await text(page), await focused(page), await blurs(page)], ['', true, 0]);
  await page.type('Something else');
  assert.deepEqual(await tabs(page), ['Half a message', 'Something else']);
  await tapTab(page, 'Half a message');
  assert.deepEqual([await text(page), await focused(page), await blurs(page)], ['Half a message', true, 0]);
  await tapTab(page, 'Something else');
  assert.equal(await text(page), 'Something else');
  // One sent, the other stays.
  wb.script({ blocks: [{ type: 'text', text: `Done.\n\n${'A line of the reply.\n\n'.repeat(40)}` }] });
  await tap(page, `${P} [data-action=send]`);
  await page.waitFor(`/Done\\./.test(document.querySelector('${P} .messages').textContent)`, 15000);
  // An empty draft is selected, not the other one (update43 §4).
  assert.deepEqual([await text(page), await tabs(page)], ['', ['Half a message', 'Empty draft']]);
  await tapTab(page, 'Half a message');
  assert.deepEqual([await text(page), await tabs(page)], ['Half a message', ['Half a message']]);
  // The end of the conversation stays in view when the row goes and comes.
  const atEnd = `(() => { const l = document.querySelector('${P} .messages'); return l.scrollHeight - l.scrollTop - l.clientHeight < 3; })()`;
  await page.waitFor(atEnd);
  await tap(page, BOX);
  await page.eval(`document.querySelector('${BOX}').select()`);
  await erase(page, 1);
  await page.waitFor(`!document.querySelector('.draft-strip-wrap.open')`);
  await sleep(200);
  assert.equal(await page.eval(atEnd), true);
  await page.type('Half a message');
  await page.waitFor(`!!document.querySelector('.draft-strip-wrap.open')`);
  await sleep(200);
  assert.equal(await page.eval(atEnd), true);
  // The keyboard closed stays closed when a tab is tapped, and + opens it.
  await page.eval(`document.activeElement.blur()`);
  await tap(page, '.draft-plus');
  assert.equal(await focused(page), true);
  await page.type('Two');
  await page.eval(`document.activeElement.blur()`);
  await tapTab(page, 'Half a message');
  assert.deepEqual([await text(page), await focused(page)], ['Half a message', false]);
  assert.deepEqual(page.errors, []);
});

test('only a Note and only an image bring the row too; many drafts scroll sideways with + in view, and a double tap that switches tabs closes none; turned sideways as well', { skip, timeout: 90000 }, async () => {
  const page = await open({ phone: true });
  // An image.
  const png = `${wb.tmp}/dot.png`;
  fs.writeFileSync(png, PNG);
  const at = await box(page);
  await page.chooseFile([png], () => tap(page, `${P} .composer-row [data-action=attach-images]`));
  await page.waitFor(`!!document.querySelector('.draft-strip-wrap.open')`, 5000);
  assert.equal((await box(page))[0], at[0]);
  await page.waitFor(`!!document.querySelector('${P} .general-images img, ${P} .chip')`);
  await tap(page, '.draft-tab.active .draft-tab-close');
  await page.waitFor(`!document.querySelector('.draft-strip-wrap.open')`);
  // A Note.
  const id = 'aaaaaaaa-1111-4111-8111-111111111111';
  const note = { type: 'note', comment: '', attachments: [], doc: 'md:a.md', origin: 'source', kind: 'text', quote: 'Words', source: { file: 'a.md', startLine: 3, endLine: 3 }, sourceWritable: true };
  await page.close();
  await sleep(600);
  const d1 = 'bbbbbbbb-1111-4111-8111-111111111111';
  await wb.post('/api/repo/workspace/patch', { repo: wb.repo, patch: { draftStore: { v: 2, order: [d1], active: d1, drafts: { [d1]: { members: [{ uuid: id, type: 'note' }] } }, elements: { [id]: note } } } });
  const p2 = await open({ phone: true });
  await p2.waitFor(`!!document.querySelector('.draft-strip-wrap.open')`);
  // Many drafts.
  for (let i = 1; i <= 6; i += 1) { await tap(p2, '.draft-plus'); await p2.type(`Draft ${i}`); }
  await p2.waitFor(`document.querySelectorAll('.draft-tab[data-draft-id]').length === 7`);
  const plus = () => p2.eval(`(() => { const r = document.querySelector('.draft-plus').getBoundingClientRect(); const s = document.querySelector('.draft-strip'); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { inView: r.right <= innerWidth && r.left >= 0, hit: !!hit.closest('.draft-plus'), scrolls: s.scrollWidth > s.clientWidth + 100, left: Math.round(s.scrollLeft) }; })()`);
  let g = await plus();
  assert.ok(g.inView && g.hit && g.scrolls && g.left > 50, JSON.stringify(g));
  await shot(p2, 'touch-drafts-many');
  const s = await p2.eval(`(() => { const r = document.querySelector('.draft-strip').getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; })()`);
  for (let k = 0; k < 4; k += 1) await p2.touchDrag(s.x, s.y, s.x + 240, s.y);
  await p2.waitFor(`document.querySelector('.draft-strip').scrollLeft < 5`);
  g = await plus();
  assert.ok(g.inView && g.hit, JSON.stringify(g));
  // Tapped twice at the place where the × comes: selected, not closed; × itself closes one.
  let name = null;
  for (const d of ['Draft 1', 'Draft 2', 'Draft 3', 'Draft 4']) {
    const n = (await tabs(p2)).length;
    const right = await p2.eval(`(() => { const e = [...document.querySelectorAll('.draft-tab[data-draft-id]')].find((x) => x.textContent.includes('${d}')); e.scrollIntoView({ inline: 'center' }); const r = e.getBoundingClientRect(); return { x: r.right - 16, y: r.top + r.height / 2 }; })()`);
    const t0 = Date.now();
    await p2.tap(right.x, right.y);
    await p2.tap(right.x, right.y);
    const quick = Date.now() - t0 < 400; // (a slow machine's second tap is one of its own)
    await sleep(200);
    if (!quick) continue;
    assert.deepEqual([(await tabs(p2)).length, await text(p2)], [n, d]);
    name = d;
    break;
  }
  const n = (await tabs(p2)).length;
  await sleep(500);
  await tap(p2, '.draft-tab.active .draft-tab-close');
  await p2.waitFor(`document.querySelectorAll('.draft-tab[data-draft-id]').length === ${n - 1}`);
  if (name) assert.ok(!(await tabs(p2)).includes(name));
  await p2.screen(844, 390);
  await sleep(400);
  g = await plus();
  assert.ok(g.inView && g.hit, JSON.stringify(g));
  await shot(p2, 'touch-drafts-sideways');
  assert.deepEqual([page.errors, p2.errors], [[], []]);
});

test('a second tap on a tab before the screen shows it selected closes nothing', { skip, timeout: 60000 }, async () => {
  const page = await open({ phone: true });
  await tap(page, BOX);
  await page.type('One');
  await tap(page, '.draft-plus');
  await page.type('Two');
  assert.deepEqual(await tabs(page), ['One', 'Two']);
  await sleep(600);
  // The × comes under the finger with the tab, and is pressed before anything is painted.
  await page.eval(`(() => { const o = new MutationObserver(() => { const x = document.querySelector('.draft-tab.active .draft-tab-close'); if (!x || !x.parentElement.textContent.includes('One')) return; o.disconnect(); window.__pressed = true; x.click(); }); o.observe(document.querySelector('.draft-strip'), { childList: true, subtree: true, attributes: true }); })()`);
  await tapTab(page, 'One');
  await page.waitFor('window.__pressed');
  await sleep(300);
  assert.deepEqual([await tabs(page), await text(page)], [['One', 'Two'], 'One']);
  assert.deepEqual(page.errors, []);
});

test('with a mouse nothing changes: the row opens on hover only', { skip }, async () => {
  const page = await open({});
  await page.click(BOX);
  await page.type('Words');
  await sleep(300);
  assert.equal(await page.eval(`document.querySelector('.draft-strip-wrap').classList.contains('open')`), false);
  const g = await page.eval(`(() => { const r = document.querySelector('.draft-strip-wrap').getBoundingClientRect(); return { x: r.left + 60, y: r.top + r.height / 2 }; })()`);
  await page.mouseTo(g.x, g.y);
  await page.mouseTo(g.x + 5, g.y);
  await page.waitFor(`document.querySelector('.draft-strip-wrap').classList.contains('open')`);
  assert.equal(await page.eval(`document.querySelectorAll('.draft-tab .draft-tab-close').length`), 1);
  assert.deepEqual(page.errors, []);
});
