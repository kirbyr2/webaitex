// Both navigation rails leave everything else free (update41 §3): the places
// of rails, scroll bars, Note numbers, line numbers, text, the return
// controls and the sidebar's edge, compared in every arrangement.
import './fixtures/pageaddress.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, paperSkip as skip, sleep } from './fixtures/workbench.mjs';
import { OUTLINE } from './fixtures/outlinepaper.mjs';

const ROOT = 'paper/main.tex';
const PANEL = '.agent-panel[data-agent=claude]';
const CHAT = `${PANEL} [data-action=chat-rail-toggle]`;
const DOC = '[data-action=doc-rail-toggle]';
const mod = process.platform === 'darwin' ? 4 : 2;
const para = 'Some words of a paragraph that is long enough to fill a line or two in the preview. '.repeat(6);
const MD = `# Title\n\nFirst line of words here.\n\n${Array.from({ length: 12 }, (_, i) => `## Part ${i + 1}\n\n${para}\n`).join('\n')}`;
let wb = null;
let page = null;

before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { ...OUTLINE, 'long.md': MD } });
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  let parent = null;
  const lines = [];
  for (let i = 0; i < 40; i += 1) for (const role of ['user', 'assistant']) {
    const uuid = `long-${i}-${role}`;
    lines.push(JSON.stringify({ type: role, message: role === 'user' ? { role, content: `Question ${i + 1}` } : { id: `m-${uuid}`, role, model: 'fake', content: [{ type: 'text', text: `Answer ${i}.\n\n${i === 39 ? 'See [main.tex:9](<paper/main.tex:9>).' : 'More of it. '.repeat(30)}` }] }, uuid, parentUuid: parent, sessionId: 'long', cwd: wb.repo, timestamp: new Date(Date.now() - (300 - i) * 60e3).toISOString() }));
    parent = uuid;
  }
  fs.writeFileSync(path.join(dir, 'long.jsonl'), `${lines.join('\n')}\n`);
  await wb.build(ROOT);
  // Notes on the first lines of the Markdown file (two on one line) and of the PDF.
  page = await wb.open('long.md');
  await tool('text');
  const p = await page.waitFor(`(() => { const e = document.querySelector('.md-doc p'); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2 }; })()`);
  for (const x of [0, 110]) { await page.drag(p.x + x + 2, p.y, p.x + x + 60, p.y); await page.waitFor(`document.querySelectorAll('.md-marker').length === ${x ? 2 : 1}`); await page.key('Escape', 'Escape', 27); await tool('text'); }
  await page.close();
  page = await wb.open(ROOT);
  await page.waitFor(`document.querySelectorAll('.pdf-page .textLayer span').length > 20`, 20000);
  await tool('text');
  const s = await page.eval(`(() => { const r = [...document.querySelectorAll('.pdf-page .textLayer span')].find((x) => x.textContent.startsWith('Some ordinary')).getBoundingClientRect(); return { x: r.left, y: r.top + r.height / 2 }; })()`);
  await page.drag(s.x + 2, s.y, s.x + 150, s.y);
  await page.waitFor(`!!document.querySelector('.pdf-marker')`);
  await wb.until(async () => { const st = (await wb.get('/api/repo/workspace', { repo: wb.repo })).workspace.draftStore; return st && Object.values(st.elements).some((n) => n.page === 1 && !n.mapping && n.source); }, 8000, 'the source of the Note');
  await page.key('Escape', 'Escape', 27);
  await wb.claude(page);
  await page.eval(`document.querySelector('${PANEL} button[aria-label="Start a new conversation"]').click()`);
  await page.click('.sessions-list [data-session="long"]');
  await page.waitFor(`!!document.querySelector('${CHAT}')`);
});
after(async () => { if (wb) await wb.close(); });

const shot = async (name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
async function tool(name) { await page.waitFor(`!!document.querySelector('.toolbar [data-tool=${name}]')`); await page.click(`.toolbar [data-tool=${name}]`); }
const setView = async (v) => { await page.click(`.toolbar [data-view=${v}]`); await page.waitFor(`document.querySelector('.toolbar [data-view=${v}]').getAttribute('aria-selected') === 'true'`); };
const isOpen = (which) => page.eval(`!!document.querySelector('[data-${which}-rail]:not(.leaving)')`);
async function rails(on) {
  await page.waitFor(`!!document.querySelector('${CHAT}') && !!document.querySelector('${DOC}')`, 15000);
  for (const [which, sel] of [['chat', CHAT], ['doc', DOC]]) {
    for (let k = 0; k < 3; k += 1) {
      const b = await page.eval(`(() => { const x = [...document.querySelectorAll('${sel}')].find((e) => e.getAttribute('aria-expanded') !== '${on}'); if (!x) return null; const r = x.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!b) break;
      await page.clickAt(b.x, b.y);
      await sleep(120);
    }
    if ((await isOpen(which)) !== on) { await shot('room-failed'); assert.fail(`${which} rail ${on} not possible`); }
  }
  await sleep(250);
}

/** What stands where: [name, left, top, right, bottom], cut to what is visible of it. */
const PARTS = `(() => {
  const out = [];
  const cut = (r, c) => { const x = { l: Math.max(r.left, c.left), t: Math.max(r.top, c.top), r: Math.min(r.right, c.right), b: Math.min(r.bottom, c.bottom) }; return x.r - x.l > 0.5 && x.b - x.t > 0.5 ? x : null; };
  const win = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const add = (name, r, c = win) => { const x = cut(r, c); if (x) out.push([name, x.l, x.t, x.r, x.b].map((v) => (typeof v === 'number' ? Math.round(v * 10) / 10 : v))); };
  const each = (sel, f) => document.querySelectorAll(sel).forEach((e) => { if (e.closest('.split-prepared')) return; const r = e.getBoundingClientRect(); if (r.width && r.height) f(e, r); });
  each('.nav-rail', (e, r) => add('rail ' + (e.closest('[data-chat-rail]') ? 'chat' : 'doc'), r));
  each('.pdf-scroll, .md-scroll, .split-a .cm-scroller, ${PANEL} .messages', (e, r) => {
    const w = e.offsetWidth - e.clientWidth || 12;
    const col = [...document.querySelectorAll('.bar-track')].map((t) => t.getBoundingClientRect()).find((t) => Math.abs(t.right - r.right) < 1 && t.bottom <= r.bottom + 1 && t.top >= r.top); // (below the rail's button)
    add('bar ' + e.className.split(' ')[0], col || { left: r.right - w, right: r.right, top: r.top, bottom: r.bottom });
  });
  each('.pdf-marker, .md-marker', (e, r) => add('number ' + e.textContent, r, e.closest('.pdf-scroll, .md-scroll').getBoundingClientRect()));
  each('.split-a .cm-lineNumbers', (e, r) => add('lines', r, e.closest('.cm-scroller').getBoundingClientRect()));
  each('.pdf-page .textLayer span', (e, r) => { const s = e.closest('.pdf-scroll'); if (e.textContent.trim() && s.scrollWidth <= s.clientWidth + 1) /* (a page wider than its view passes under anything beside it) */ add('text', r, e.closest('.pdf-scroll').getBoundingClientRect()); });
  each('.md-doc p, .md-doc h1, .md-doc h2', (e, r) => add('text', r, e.closest('.md-scroll').getBoundingClientRect()));
  each('.split-a .cm-line', (e) => { const g = document.createRange(); g.selectNodeContents(e); for (const r of g.getClientRects()) add('text', r, e.closest('.cm-scroller').getBoundingClientRect()); });
  each('.main-split', (e, r) => add('edge', { left: r.left - 3, right: r.right + 3, top: r.top, bottom: r.bottom }));
  each('.pdf-corner button, .return-corner button', (e, r) => add('return', r));
  each('.chat-return', (e, r) => add('back to chat', r));
  each('.rail-btn', (e, r) => add('button', r));
  return out;
})()`;
/** Everything that overlaps something it must not. */
function overlaps(parts) {
  const bad = [];
  const kind = (p) => p[0].split(' ')[0];
  const floating = new Set(['return', 'back']);
  parts.forEach((a, i) => parts.slice(i + 1).forEach((b) => {
    const [x, y] = [kind(a), kind(b)];
    if (x === y && ['text', 'bar'].includes(x)) return;
    if ((x === 'edge' || y === 'edge') && ![x, y].some((k) => ['rail', 'number', 'return', 'back'].includes(k))) return; // (it reaches 3 px over its neighbours, as before)
    if ((floating.has(x) && y === 'text') || (floating.has(y) && x === 'text')) return; // (they lie over the text for a moment)
    if ((floating.has(x) && y === 'number') || (floating.has(y) && x === 'number')) return;
    if (Math.min(a[3], b[3]) - Math.max(a[1], b[1]) > 0.6 && Math.min(a[4], b[4]) - Math.max(a[2], b[2]) > 0.6) bad.push(`${a.join(' ')} × ${b.join(' ')}`);
  }));
  return bad;
}
/** Where the pages and the line being read are. */
const still = () => page.eval(`(() => {
  const box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width].map((v) => Math.round(v * 10) / 10); };
  const pages = [...document.querySelectorAll('.pdf-page, .md-page')].filter((e) => !e.closest('.split-prepared')).slice(0, 2).map(box);
  return { pages };
})()`);
const readingAt = () => page.eval(`(() => { const s = [...document.querySelectorAll('.split-a:not(.split-prepared) .cm-scroller')][0]; if (!s) return null; const r = s.getBoundingClientRect(); const c = s.querySelector('.cm-content').getBoundingClientRect(); const p = document.caretPositionFromPoint(c.left + 10, r.top + r.height / 2); const l = p && p.offsetNode.parentElement.closest('.cm-line'); if (!l) return null; const g = document.createRange(); g.selectNodeContents(l); g.setEnd(p.offsetNode, p.offset); return { line: l.textContent.slice(0, 40), at: g.toString().length }; })()`);

let found = []; // what is wrong anywhere
async function check(name, { numbers = 0, scrolled = false } = {}) {
  await rails(false);
  if (scrolled) { await page.eval(`document.querySelectorAll('.split-a:not(.split-prepared) .cm-scroller').forEach((s) => { s.scrollTop = 300; })`); await sleep(400); }
  const was = await still();
  const line = await readingAt();
  await rails(true);
  await shot(`room-${name}`);
  const problems = [];
  const say = (ok, text) => { if (!ok) problems.push(`${name}: ${text}`); };
  say(JSON.stringify(await still()) === JSON.stringify(was), `the page moved ${JSON.stringify([was, await still()])}`);
  if (line && scrolled) { const now = await readingAt(); say(now && now.line === line.line && Math.abs(now.at - line.at) <= 130, `the line being read ${JSON.stringify([line, now])}`); }
  const parts = await page.eval(PARTS);
  for (const o of overlaps(parts).slice(0, 6)) say(false, o);
  const count = (k) => parts.filter((p) => p[0].startsWith(k)).length;
  if (!scrolled && numbers != null) say(count('number') === numbers, `${count('number')} Note numbers`);
  say(count('rail doc') && count('rail chat') === 1, 'both rails');
  // Opposite sides, whatever the arrangement.
  const at = (k) => parts.filter((p) => p[0] === k).map((p) => p[1]);
  const right = await page.eval(`!!document.querySelector('.workbench.swapped')`);
  const chat = at('rail chat')[0];
  say(at('rail doc').every((x) => (right ? x < chat : x > chat)), 'on opposite sides');
  found.push(...problems);
  return parts;
}
const side = async (right) => {
  await wb.put('/api/settings', { swapPanels: right });
  await page.waitFor(`!!document.querySelector('.workbench.swapped') === ${right}`);
  await sleep(200);
};
/** The document area this wide, by its edge. */
async function areaWidth(px) {
  const e = await page.eval(`(() => { const r = document.querySelector('.main-split').getBoundingClientRect(); return { x: r.left, y: 500, right: !!document.querySelector('.workbench.swapped'), w: innerWidth }; })()`);
  await page.drag(e.x, e.y, e.right ? px : e.w - px, e.y);
  await sleep(300);
}
const tab = async (file) => { await wb.tab(page, file); await sleep(400); };

for (const right of [false, true]) test(`sidebar on the ${right ? 'right' : 'left'}: in PDF, TeX, Split, Markdown and side by side, wide and as narrow as it gets, nothing overlaps and the page and the line being read stay`, { skip, timeout: 180000 }, async () => {
  const s = right ? 'right' : 'left';
  found = [];
  await rails(false);
  await wb.post('/api/repo/workspace/patch', { repo: wb.repo, patch: { docSplit: null } });
  await page.reload();
  await page.waitFor(`!!document.querySelector('${CHAT}') && !!document.querySelector('.doc-pane')`, 15000);
  await side(right);
  // (A PDF shows the number of the Note in hand only.)
  await page.click('.note-card:nth-of-type(3) .note-num, .draft-note:nth-of-type(3) .note-num');
  await page.waitFor(`!!document.querySelector('.pdf-marker')`);
  await page.key('Escape', 'Escape', 27);
  await sleep(300);
  for (const [w, width] of [['wide', 1000], ['narrow', 240]]) {
    await areaWidth(width);
    await tab('main.tex');
    for (const v of ['pdf', 'tex', 'split']) {
      await setView(v);
      await sleep(500);
      await check(`${s}-${w}-${v}`, { numbers: v === 'tex' ? 0 : v === 'split' && w === 'narrow' ? null : 1 }); // (120 px: the page itself doesn't fit)
      if (v !== 'pdf') await check(`${s}-${w}-${v}-scrolled`, { scrolled: true });
    }
    await setView('pdf');
    await tab('long.md');
    for (const v of ['preview', 'source', 'split']) {
      await setView(v);
      await sleep(400);
      await check(`${s}-${w}-md-${v}`, { numbers: v === 'source' ? 0 : 2 });
      if (v === 'source') await check(`${s}-${w}-md-${v}-scrolled`, { scrolled: true });
    }
    await setView('preview');
  }
  // Side by side: the paper beside the Markdown file, each with its own rail.
  await areaWidth(1000);
  await page.eval(`(() => { const t = [...document.querySelectorAll('[role=tab][data-tab-id]')].find((e) => e.textContent.includes('main.tex')); const r = t.getBoundingClientRect(); t.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 9, clientY: r.top + 9 })); })()`);
  await page.eval(`[...document.querySelectorAll('[role=menuitem]')].find((e) => e.textContent.includes('Move to other pane')).click()`);
  await page.waitFor(`document.querySelectorAll('.doc-pane').length === 2 && !!document.querySelector('.pdf-marker')`, 8000).catch(async () => { await shot('room-failed'); found.push('no split'); });
  for (const [w, width] of [['wide', 1000], ['narrow', 480]]) {
    await areaWidth(width);
    await sleep(300);
    const parts = await check(`${s}-${w}-beside`, { numbers: 3 });
    if (parts.filter((p) => p[0] === 'rail doc').length !== 2) found.push(`${w}: one rail each`);
  }
  assert.deepEqual([found, page.errors], [[], []]);
});

test('with both rails there: a Note number opens its Note, the scroll bars and a page edge can be dragged, the sidebar resized; dragging a rail moves its own side only; Back to top and Back to chat stand beside the rail and not on each other', { skip, timeout: 120000 }, async () => {
  await rails(false);
  await wb.post('/api/repo/workspace/patch', { repo: wb.repo, patch: { docSplit: null } });
  await page.reload();
  await page.waitFor(`!!document.querySelector('${CHAT}') && !!document.querySelector('.doc-pane')`, 15000);
  await side(false);
  await areaWidth(1000);
  await wb.tab(page, 'main.tex');
  await page.click('.note-card:nth-of-type(3) .note-num');
  await page.waitFor(`!!document.querySelector('.pdf-marker')`);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.pdf-viewer .note-popup')`);
  await rails(true);
  await page.click('.pdf-marker');
  await page.waitFor(`!!document.querySelector('.pdf-viewer .note-popup')`);
  await page.key('Escape', 'Escape', 27);
  await page.waitFor(`!document.querySelector('.pdf-viewer .note-popup')`);
  const top = (sel) => page.eval(`Math.round(document.querySelector('${sel}').scrollTop)`);
  const [PDF, LIST] = ['.pdf-scroll', `${PANEL} .messages`];
  // Nothing lies over the scroll bars and the sidebar's edge.
  const hit = await page.eval(`(() => { const at = (x, y) => document.elementFromPoint(x, y)?.className || ''; const p = document.querySelector('${PDF}').getBoundingClientRect(); const l = document.querySelector('${LIST}').getBoundingClientRect(); const e = document.querySelector('.main-split').getBoundingClientRect(); return [[0.2, 0.5, 0.9].map((f) => at(p.right - 13, p.top + p.height * f)), [0.2, 0.5, 0.9].map((f) => at(l.right - 13, l.top + l.height * f)), [0.1, 0.5, 0.9].map((f) => at(e.left - 2, innerHeight * f))]; })()`);
  assert.ok(hit[0].every((c) => c.includes('bar-track')) && hit[1].every((c) => c.includes('bar-track')) && hit[2].every((c) => c.includes('main-split')), JSON.stringify(hit));
  // Dragging each rail: the other side stands still.
  const box = (which) => page.eval(`(() => { const r = document.querySelector('[data-${which}-rail] .nav-rail').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height }; })()`);
  for (const [which, mine, other] of [['doc', PDF, LIST], ['chat', LIST, PDF]]) {
    const r = await box(which);
    const was = [await top(mine), await top(other)];
    await page.mouseDown(r.x, r.top + r.h * 0.9);
    for (const f of [0.8, 0.6, 0.4]) { await page.mouseMove(r.x, r.top + r.h * f); await sleep(80); }
    // One list only; it ends before the other rail.
    const lists = await page.eval(`(() => { const c = [...document.querySelectorAll('[data-rail-column]')]; const o = document.querySelector('[data-${which === 'doc' ? 'chat' : 'doc'}-rail] .nav-rail').getBoundingClientRect(); const r = c[0].getBoundingClientRect(); return { n: c.length, clear: r.right <= o.left || r.left >= o.right }; })()`);
    assert.deepEqual(lists, { n: 1, clear: true }, which);
    await page.mouseUp(r.x, r.top + r.h * 0.4);
    await sleep(500);
    assert.notEqual(await top(mine), was[0], which);
    assert.equal(await top(other), was[1], `${which}: the other side stands still`);
  }
  // All sides trimmed: the text begins at the page's edge, the number and the rails stay off it; both edges can be dragged.
  await wb.put('/api/pdf/margins', { repo: wb.repo, path: 'paper/main.pdf', margins: { sides: 'auto', fixed: [] } });
  await page.reload();
  await page.waitFor(`document.querySelectorAll('.pdf-page.trimmed .textLayer span').length > 20 && document.querySelector('.pdf-page').dataset.box.split(',')[0] > 50`, 20000);
  await page.eval(`document.querySelector('${PDF}').scrollTop = 0`);
  await rails(true);
  await shot('room-trimmed');
  assert.deepEqual(overlaps(await page.eval(PARTS)), []);
  for (const e of ['left', 'right']) {
    const b = await page.eval(`(() => { const r = document.querySelector('.pdf-page .pdf-edge.${e}').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 500, w: document.querySelector('.pdf-page').dataset.box }; })()`);
    await page.drag(b.x, b.y, b.x + (e === 'left' ? -14 : 14), b.y);
    await page.waitFor(`document.querySelector('.pdf-page').dataset.box !== '${b.w}'`, 4000);
    await sleep(300);
  }
  await wb.put('/api/pdf/margins', { repo: wb.repo, path: 'paper/main.pdf', margins: null }).catch(() => {});
  // Resizing the sidebar by its edge.
  await areaWidth(700);
  assert.ok(Math.abs((await page.eval(`document.querySelector('.doc-area').getBoundingClientRect().width`)) - 700) < 8);
  // As narrow as it gets, a preview still ends before the other rail.
  await areaWidth(240);
  for (const which of ['doc', 'chat']) {
    const r = await box(which);
    await page.mouseTo(r.x, r.top + r.h * 0.5);
    const g = await page.waitFor(`(() => { const p = document.querySelectorAll('[data-rail-preview]'); if (p.length !== 1) return null; const b = p[0].getBoundingClientRect(); return { l: b.left, r: b.right, rails: ['chat', 'doc'].map((k) => { const x = document.querySelector('[data-' + k + '-rail] .nav-rail').getBoundingClientRect(); return [x.left, x.right]; }) }; })()`);
    assert.ok(g.l >= g.rails[0][1] && g.r <= g.rails[1][0], JSON.stringify(g));
  }
  await page.mouseTo(300, 300);
  // Back to top after a reload further down, with Back to chat.
  await areaWidth(800);
  await page.eval(`document.querySelector('${PDF}').scrollTop = 1500`);
  await sleep(900);
  await page.reload();
  await page.waitFor(`!!document.querySelector('[data-action=back-to-top]')`, 20000);
  await rails(true);
  const parts = await page.eval(PARTS);
  assert.ok(parts.some((p) => p[0] === 'return'));
  assert.deepEqual(overlaps(parts), []);
  await page.eval(`(() => { const l = document.querySelector('${LIST}'); l.scrollTop = l.scrollHeight; })()`);
  await page.click(`${LIST} a[data-file-ref]`);
  await page.waitFor(`!!document.querySelector('.chat-return')`);
  await rails(true);
  const box2 = await box('doc');
  await page.clickAt(box2.x, box2.top + box2.h * 0.9);
  await page.waitFor(`!!document.querySelector('[data-action=return]')`);
  const all = await page.eval(PARTS);
  await shot('room-back-to-chat');
  assert.ok(all.some((p) => p[0] === 'back to chat') && all.some((p) => p[0] === 'return'));
  assert.deepEqual(overlaps(all), []);
  assert.deepEqual(page.errors, []);
});
