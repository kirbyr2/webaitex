// The chat's navigation rail within reach (update41 §2): its button at the end
// of the row of conversation tabs, Find that expands it, its entries' names.
import './fixtures/pageaddress.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { startWorkbench, skip, sleep } from './fixtures/workbench.mjs';

const PANEL = '.agent-panel[data-agent=claude]';
const LIST = `${PANEL} .messages`;
const BTN = `${PANEL} [data-action=chat-rail-toggle]`;
const mod = process.platform === 'darwin' ? 4 : 2;
let wb = null;
before(async () => {
  if (skip) return;
  wb = await startWorkbench({ files: { 'a.md': `# A\n\n${'Words of the document. '.repeat(400)}\n`, 'main.tex': '\\documentclass{article}\n\\begin{document}\nHi\n\\end{document}\n' } });
  const dir = path.join(wb.tmp, 'claude', 'projects', wb.repo.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const write = (id, prompts) => {
    let parent = null;
    const lines = [];
    prompts.forEach((text, i) => {
      for (const role of ['user', 'assistant']) {
        const uuid = `${id}-${i}-${role}`;
        const message = role === 'user' ? { role, content: text } : { id: `m-${uuid}`, role, model: 'fake', content: [{ type: 'text', text: `Answer ${i}.\n\n${'More of it. '.repeat(30)}` }] };
        lines.push(JSON.stringify({ type: role, message, uuid, parentUuid: parent, sessionId: id, cwd: wb.repo, timestamp: new Date(Date.now() - (300 - i) * 60e3).toISOString() }));
        parent = uuid;
      }
    });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), `${lines.join('\n')}\n`);
  };
  const L = '[a.md:3](<a.md:3>)';
  const first = [`${L}\n> quoted words\n\nShorten this passage.`, `${L}\n> only a quote`, `Compare ${L} with the rest.`, 'Is $\\int_0^1 f$ right?'];
  write('long', [...first, ...Array.from({ length: 56 }, (_, i) => `Question ${i + 5}`)]);
  write('two', ['First', 'Second']);
  write('one', ['Only one']);
});
after(async () => { if (wb) await wb.close(); });

const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };
const rail = (page) => page.eval(`!!document.querySelector('[data-chat-rail]:not(.leaving)')`);
const atEnd = `(() => { const l = document.querySelector('${LIST}'); return l.scrollHeight - l.scrollTop - l.clientHeight < 24; })()`;
async function open(id, opts = {}) {
  const page = await wb.open(opts.file || 'a.md', opts);
  await wb.claude(page);
  await select(page, id);
  return page;
}
async function select(page, id) {
  await page.eval(`document.querySelector('${PANEL} button[aria-label="Start a new conversation"]').click()`);
  await page.waitFor(`!!document.querySelector('.sessions-list [data-session="${id}"]')`);
  await page.click(`.sessions-list [data-session="${id}"]`);
  await page.waitFor(`!!document.querySelector('${LIST} .msg[data-seq]') && ${atEnd}`);
  await sleep(200);
}
const track = (page) => page.eval(`(() => { const r = document.querySelector('[data-chat-rail] .nav-rail').getBoundingClientRect(); return { x: r.left + r.width / 2, top: r.top, h: r.height }; })()`);

test('the button is always there from two prompts on; at the end it expands the rail by a click and by one press; the rail goes when the reader is back at the end or sends, the button stays', { skip }, async () => {
  const page = await open('one');
  assert.equal(await page.eval(`document.querySelectorAll('[data-action=chat-rail-toggle]').length`), 0, 'one prompt: none');
  await select(page, 'two');
  assert.equal(await page.eval(`document.querySelectorAll('[data-action=chat-rail-toggle]').length`), 1, 'two prompts');
  await select(page, 'long');
  assert.equal(await rail(page), false);
  // At the end of the row of tabs, inside the sidebar, beside the rail's place.
  const g = await page.eval(`(() => { const b = document.querySelector('${BTN}').getBoundingClientRect(); const s = document.querySelector('.sidebar').getBoundingClientRect(); const h = document.querySelector('${PANEL} .conv-head').getBoundingClientRect(); return { right: s.right - b.right, inRow: b.top >= h.top && b.bottom <= h.bottom, after: b.left - document.querySelector('${PANEL} .conv-new').getBoundingClientRect().right }; })()`);
  assert.ok(g.right >= 0 && g.right < 14 && g.inRow && g.after >= 0, JSON.stringify(g));
  await page.click(BTN);
  await page.waitFor(`!!document.querySelector('[data-chat-rail] .nav-rail-mark')`);
  await shot(page, 'rail-chat-end');
  assert.ok(await page.eval(atEnd), 'expanding it scrolls nothing');
  const t = await track(page);
  const s = await page.eval(`document.querySelector('.sidebar').getBoundingClientRect().right`);
  assert.ok(t.x > s && t.x < s + 24, 'beside the sidebar');
  // Away and back at the end.
  await page.clickAt(t.x, t.top + 2);
  await page.waitFor(`!!document.querySelector('${LIST} .msg[data-seq="0"]')`);
  assert.equal(await rail(page), true);
  await page.click(`${PANEL} [data-chat-arrow=down]`);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  assert.equal(await page.eval(`document.querySelector('${BTN}').getAttribute('aria-expanded')`), 'false');
  // One press, dragged onto the rail, to a message not loaded yet.
  await page.waitFor(atEnd);
  const c = await page.center(BTN);
  await page.mouseDown(c.x, c.y);
  await page.waitFor(`!!document.querySelector('[data-chat-rail]')`);
  await page.mouseMove(t.x, t.top + t.h * 0.5);
  await page.mouseMove(t.x, t.top + t.h * 0.3);
  await page.waitFor(`document.querySelector('[data-rail-column] .nav-rail-line.on')?.dataset.railLine === document.querySelector('[data-rail-pos]')?.dataset.railPos`);
  await page.mouseUp(t.x, t.top + t.h * 0.3);
  assert.equal(await rail(page), true);
  assert.equal(await page.eval(atEnd), false);
  // A message sent.
  wb.script({ blocks: [{ type: 'text', text: 'Done.' }] });
  await wb.ask(page, 'One more question');
  await page.waitFor(`!document.querySelector('[data-chat-rail]') && !!document.querySelector('${BTN}')`);
  assert.deepEqual(page.errors, []);
});

test('Find in the conversation expands the rail before anything is typed, also at the end, where it stays; closing puts it back; collapsing it there is remembered until it is expanded there again', { skip }, async () => {
  const page = await open('long');
  const find = async () => {
    const c = await page.center(LIST);
    await page.clickAt(c.x, c.y);
    await page.key('f', 'KeyF', 70, mod);
    await page.waitFor(`document.activeElement === document.querySelector('.chat-find input')`);
    await sleep(250);
  };
  const close = async () => { await page.eval(`document.querySelector('.chat-find input').focus()`); await page.key('Escape', 'Escape', 27); await page.waitFor(`!document.querySelector('.chat-find')`); await sleep(250); };
  await find();
  assert.equal(await rail(page), true, 'before typing');
  assert.ok(await page.eval(atEnd));
  await page.type('Question');
  await page.waitFor(`/^1 \\/ \\d+$/.test(document.querySelector('[data-find-count]').textContent)`);
  await sleep(400);
  assert.equal(await page.eval(atEnd), false, 'the first match is far above');
  // The last match, at the end: it stays. Enter works with the pointer resting on the rail.
  const t = await track(page);
  await page.mouseTo(t.x, t.top + t.h * 0.4);
  await page.waitFor(`!!document.querySelector('[data-rail-preview]')`);
  await page.key('Enter', 'Enter', 13);
  await page.waitFor(`/^2 \\/ /.test(document.querySelector('[data-find-count]').textContent)`);
  await page.key('Enter', 'Enter', 13, 8);
  await page.key('Enter', 'Enter', 13, 8);
  await page.waitFor(`(() => { const [a, b] = document.querySelector('[data-find-count]').textContent.split(' / '); return a === b; })()`);
  await page.mouseTo(t.x + 400, t.top + 200);
  await page.click(`${PANEL} [data-chat-arrow=down]`).catch(() => {});
  await page.waitFor(atEnd);
  await sleep(400);
  assert.equal(await rail(page), true, 'not hidden at the end while Find is open');
  await close();
  assert.equal(await rail(page), false, 'as it was before');
  // Collapsed there: not again on this device, until it is expanded there.
  await find();
  assert.equal(await rail(page), true);
  await page.click(BTN);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  assert.equal(await page.eval(`document.activeElement === document.querySelector('.chat-find input')`), true, 'the field keeps the focus');
  await close();
  await find();
  assert.equal(await rail(page), false);
  await page.click(BTN);
  assert.equal(await rail(page), true);
  await close();
  assert.equal(await rail(page), false);
  // Expanded before: expanded after.
  await page.click(BTN);
  await find();
  assert.equal(await rail(page), true);
  await close();
  assert.equal(await rail(page), true);
  assert.deepEqual(page.errors, []);
});

test('entries read as in the chat: a Note by what was written or its place, links by their names, formulas typeset; in the list and the preview', { skip }, async () => {
  const page = await open('long');
  await page.click(BTN);
  const t = await track(page);
  const n = await page.eval(`(() => { const a = [...document.querySelectorAll('[data-rail-mark]')]; return +a[a.length - 1].dataset.railMark + 1; })()`);
  const at = (i) => t.top + (t.h * (i + 0.5)) / n;
  const names = ['Shorten this passage.', 'a.md', 'Compare a.md with the rest.'];
  for (const [i, name] of names.entries()) {
    await page.mouseTo(t.x, at(i));
    await page.waitFor(`document.querySelector('[data-rail-preview="${i}"]')`);
    assert.equal(await page.eval(`document.querySelector('[data-rail-preview] .nav-rail-text').textContent`), name);
  }
  await page.mouseTo(t.x, at(3));
  await page.waitFor(`!!document.querySelector('[data-rail-preview="3"] .katex')`);
  await page.mouseDown(t.x, at(3));
  await page.waitFor(`!!document.querySelector('[data-rail-line="3"].on .katex')`);
  await shot(page, 'rail-chat-list');
  await page.mouseUp(t.x, at(3));
  assert.deepEqual(page.errors, []);
});

test('the sidebar on the right: button and rail on its left; the document area hidden: at the chat\'s right edge; the sidebar hidden and a phone: neither', { skip }, async () => {
  const page = await open('long');
  const geo = () => page.eval(`(() => { const r = (q) => { const x = document.querySelector(q)?.getBoundingClientRect(); return x && x.width ? { l: x.left, r: x.right, t: x.top, b: x.bottom } : null; }; return { side: r('.sidebar'), btn: r('${BTN}'), rail: r('[data-chat-rail]'), list: r('${LIST}'), tabs: r('${PANEL} .conv-tabs') }; })()`);
  await wb.put('/api/settings', { swapPanels: true });
  await page.waitFor(`!!document.querySelector('.workbench.swapped')`);
  await page.click(BTN);
  await page.waitFor(`document.querySelector('[data-chat-rail]')?.dataset.toward === 'left'`);
  let g = await geo();
  assert.ok(g.btn.l - g.side.l < 14 && g.btn.r <= g.tabs.l, JSON.stringify(g));
  assert.ok(g.rail.r <= g.side.l - 2 && g.rail.r > g.side.l - 45, JSON.stringify(g));
  await shot(page, 'rail-chat-swapped');
  await wb.put('/api/settings', { swapPanels: false });
  await page.waitFor(`!document.querySelector('.workbench.swapped')`);
  await page.click('[data-action=hide-doc]');
  await page.waitFor(`!!document.querySelector('.workbench.doc-hidden')`);
  await sleep(200);
  g = await geo();
  assert.ok(g.rail && g.rail.l > g.list.l && g.rail.r <= g.list.r - 4, JSON.stringify(g));
  await page.click('[data-action=show-doc]');
  await page.eval(`document.querySelector('[data-action=sidebar-pin]').click()`);
  await page.mouseTo(800, 400);
  await page.waitFor(`!document.querySelector('[data-chat-rail]')`);
  await page.eval(`document.querySelector('[data-action=sidebar-pin]').click()`);
  const phone = await wb.open('a.md', { phone: true });
  await sleep(500);
  assert.equal(await phone.eval(`document.querySelectorAll('[data-action=chat-rail-toggle], [data-chat-rail]').length`), 0);
  assert.deepEqual([page.errors, phone.errors], [[], []]);
});
