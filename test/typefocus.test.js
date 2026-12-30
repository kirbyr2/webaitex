// Typing while reading goes to the Prompt; Tab accepts the suggestion; a
// reply's end gives the focus back only to who stayed there (update38 §11).
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q, ROOT } from './fixtures/workbench.mjs';

const BOX = '.agent-panel[data-agent=claude] .general-input';
let wb = null;
before(async () => {
  if (skip) return;
  const long = Array.from({ length: 90 }, (_, i) => `Paragraph ${i} of a text to read.`);
  wb = await startWorkbench({ files: { 'notes.md': `# Notes\n\n${long.join('\n\n')}\n`, 'page.html': `<h1>Page</h1>${long.map((x) => `<p>${x}</p>`).join('')}`, 'main.js': 'one\ntwo\n' } });
  fs.copyFileSync(path.join(ROOT, 'test/fixtures/trim/book.pdf'), path.join(wb.repo, 'book.pdf'));
});
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) { await wb.put('/api/settings', { autoFocusPrompt: true }); await wb.reset(); } });

const val = (page) => page.eval(`document.querySelector('${BOX}').value`);
const focused = (page) => page.eval(`document.activeElement === document.querySelector('${BOX}')`);
const empty = (page) => page.eval(`(() => { const e = document.querySelector('${BOX}'); e.value = ''; e.dispatchEvent(new InputEvent('input', { bubbles: true })); e.blur(); })()`);
const READERS = { 'book.pdf': '.pdf-scroll', 'notes.md': '.md-scroll', 'page.html': '.html-scroll' };
async function reading(file, opts) {
  const page = await wb.open(file, opts);
  await wb.claude(page);
  const sel = READERS[file];
  await page.waitFor(`document.querySelector('${sel}')?.scrollHeight > 2000`, 20000);
  if (await page.eval(`!!document.querySelector('[data-view=preview]')`)) { await page.click('[data-view=preview]'); await sleep(300); }
  await sleep(300);
  const at = await page.eval(`(() => { const r = document.querySelector('${sel}').getBoundingClientRect(); return [r.right - 40, r.top + 300]; })()`);
  await page.clickAt(...at);
  await sleep(150);
  return { page, sel, at };
}

for (const file of Object.keys(READERS)) {
  test(`${file}: typing goes to the Prompt with its first character, once; the reading keys stay the document's, which does not move`, { skip }, async () => {
    for (const languages of [['en-US'], ['zh-CN', 'zh']]) { // (in a browser with an input method too)
      const { page, sel, at } = await reading(file, { languages });
      const top = () => page.eval(`document.querySelector('${sel}').scrollTop`);
      await page.wheel(at[0], at[1], 0, 400);
      await sleep(400);
      const t0 = await top();
      assert.ok(t0 > 100, `${languages}: scrolled`);
      for (const [k, c, n] of [['ArrowDown', 'ArrowDown', 40], ['PageDown', 'PageDown', 34]]) { await page.key(k, c, n); await sleep(350); }
      const t1 = await top();
      assert.ok(t1 > t0 + 100, `${languages}: the reading keys: ${t0} ${t1}`);
      await page.key('Backspace', 'Backspace', 8);
      assert.equal(await val(page), '');
      assert.equal(await focused(page), false);
      const t2 = await top();
      await page.press('Hello there');
      assert.equal(await val(page), 'Hello there', `${languages}`);
      assert.ok(await focused(page));
      assert.equal(await top(), t2, 'the document stays');
      // Appended to a draft.
      await page.clickAt(...at); await sleep(150);
      await page.press('!');
      assert.equal(await val(page), 'Hello there!');
      await empty(page);
      assert.deepEqual(page.errors, []);
      await page.close();
    }
  });
}

test('Pinyin: the first key begins the composition, shown in the Prompt\'s place; the chosen words are there once, after the draft\'s text; from the chat too', { skip }, async () => {
  const { page, at } = await reading('book.pdf', { languages: ['zh-CN', 'zh'] });
  await page.press('A');
  assert.equal(await val(page), 'A');
  await page.clickAt(...at); await sleep(150);
  await page.compose(['n', 'ni', 'nih', 'nihao'], '你好');
  await page.waitFor(`document.querySelector('${BOX}').value === 'A你好' && document.activeElement === document.querySelector('${BOX}')`, 4000);
  await page.press('!');
  assert.equal(await val(page), 'A你好!');
  await page.clickAt(...at); await sleep(150);
  await page.key('Process', 'KeyN', 229);
  const seen = await page.eval(`(() => { const a = document.activeElement; const b = document.querySelector('${BOX}').getBoundingClientRect(); const r = a.getBoundingClientRect(); return [a.className, a.value, Math.round(r.left - b.left), Math.round(r.top - b.top), Math.round(r.width - b.width)]; })()`);
  assert.deepEqual(seen, ['type-catcher', 'A你好!', 0, 0, 0]);
  // The blank part of the chat.
  await empty(page);
  const chat = await page.eval(`(() => { const r = document.querySelector('.agent-panel .messages, .agent-panel .panel-body, .agent-panel').getBoundingClientRect(); return [r.right - 8, r.top + 60]; })()`);
  await page.clickAt(...chat); await sleep(150);
  await page.compose(['s', 'sh', 'shi'], '是');
  await page.waitFor(`document.querySelector('${BOX}').value === '是'`, 4000);
  await empty(page);
  assert.deepEqual(page.errors, []);
});

test('fields, menus, dialogs, a selection and shortcuts keep their keys', { skip }, async () => {
  for (const languages of [['en-US'], ['zh-CN']]) {
    const { page, at } = await reading('notes.md', { languages });
    // Find in the document.
    await page.key('f', 'KeyF', 70, process.platform === 'darwin' ? 4 : 2);
    await page.waitFor(`document.activeElement?.tagName === 'INPUT'`);
    await page.type('Para');
    assert.equal(await page.eval('document.activeElement.value'), 'Para');
    await page.key('Escape', 'Escape', 27);
    // A menu.
    await page.click('.toolbar .menu-toggle');
    await page.waitFor(`!!document.querySelector('.menu')`);
    await page.press('x');
    assert.equal(await val(page), '');
    await page.key('Escape', 'Escape', 27);
    await page.clickAt(...at); await sleep(150);
    // Selected text: no key takes it away, Tab included.
    await page.eval(`getSelection().selectAllChildren(document.querySelector('.md-scroll p'))`);
    await sleep(100);
    await page.press('y');
    assert.equal(await val(page), '');
    assert.ok(await page.eval('String(getSelection()).length > 5'));
    await page.clickAt(...at); await sleep(150);
    // Space held for a gesture, Ctrl+C, function keys.
    await page.key(' ', 'Space', 32); await page.key('c', 'KeyC', 67, 2); await page.key('F2', 'F2', 113);
    assert.equal(await val(page), '');
    assert.equal(await focused(page), false);
    // The source editor.
    const src = await wb.open('main.js', { languages });
    await wb.claude(src);
    await src.click('.cm-line');
    await src.press('q');
    assert.equal(await src.eval(`document.querySelector('.cm-line').textContent`).then((x) => x.includes('q')), true);
    assert.equal(await val(src), '');
    await src.key('Backspace', 'Backspace', 8);
    assert.deepEqual([page.errors, src.errors], [[], []]);
    await page.close(); await src.close();
  }
});

/** The agent's next prompt, as the CLI would send it. */
const suggest = async (page, text) => { await page.waitFor(`!!document.querySelector('.agent-panel[data-agent=claude] [data-suggestion-preview], .agent-panel[data-agent=claude] .suggestion')`, 15000); assert.ok(await page.eval(`document.querySelector('.agent-panel[data-agent=claude]').textContent.includes(${q(text)})`)); };
test('Tab while reading: an empty draft takes the suggestion, one with text stays and a new draft has it; nothing is sent; without one Tab goes on as usual; off: Tab only', { skip }, async () => {
  await wb.put('/api/settings', { predictNext: { claude: true } }).catch(() => {});
  const { page, at } = await reading('book.pdf');
  const users = () => page.eval(`document.querySelectorAll('.agent-panel .msg.user').length`);
  wb.script({ blocks: [{ type: 'text', text: 'First.' }], suggestion: 'Check the second page' }, { blocks: [{ type: 'text', text: 'Second.' }], suggestion: 'And the third' });
  await wb.ask(page, 'read it');
  await wb.idle(page);
  await suggest(page, 'Check the second page');
  await page.clickAt(...at); await sleep(150);
  await page.key('Tab', 'Tab', 9);
  await page.waitFor(`document.querySelector('${BOX}').value === 'Check the second page' && document.activeElement === document.querySelector('${BOX}')`, 4000);
  assert.equal(await users(), 1);
  // Off, with text in the draft.
  await wb.put('/api/settings', { autoFocusPrompt: false });
  await page.key('Enter', 'Enter', 13);
  await wb.idle(page);
  await suggest(page, 'And the third');
  await page.click(BOX); await page.type('my own text');
  await page.clickAt(...at); await sleep(150);
  await page.press('z');
  assert.equal(await val(page), 'my own text', 'off: typing stays where it is');
  await page.key('Tab', 'Tab', 9);
  await page.waitFor(`document.querySelector('${BOX}').value === 'And the third'`, 4000);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('.draft-strip .draft-tab[data-draft-id]')].map((x) => x.querySelector('.draft-tab-title').textContent)`), ['my own text', 'And the third']);
  // No suggestion: the browser's Tab.
  await page.clickAt(...at); await sleep(150);
  await page.key('Tab', 'Tab', 9);
  assert.equal(await val(page), 'And the third');
  assert.deepEqual(page.errors, []);
});

test('a reply ends: the Prompt has the focus again after Send was pressed there; not while reading, searching, or in another conversation; not with the switch off', { skip }, async () => {
  const { page, at } = await reading('book.pdf');
  const send = async (text) => { wb.script({ blocks: [{ type: 'sleep', ms: 900 }, { type: 'text', text: 'Done.' }] }); await page.click(BOX); await page.type(text); await page.click('.agent-panel [data-action=send]'); await sleep(200); };
  const done = async (n) => { await page.waitFor(`document.querySelectorAll('.agent-panel .msg.assistant').length >= ${n}`, 15000); await wb.idle(page); await sleep(300); };
  await send('one'); await done(1);
  assert.ok(await focused(page), 'stayed: focused');
  await send('two');
  await page.clickAt(...at);
  const top = await page.eval(`document.querySelector('.pdf-scroll').scrollTop`);
  await done(2);
  assert.equal(await focused(page), false, 'reading');
  assert.equal(await page.eval(`document.querySelector('.pdf-scroll').scrollTop`), top);
  await page.press('n');
  assert.equal(await val(page), 'n', 'then typed');
  await empty(page);
  // Off.
  await wb.put('/api/settings', { autoFocusPrompt: false });
  await send('off'); await done(3);
  assert.equal(await focused(page), false, 'switched off');
  await wb.put('/api/settings', { autoFocusPrompt: true });
  await send('three');
  await page.click('.agent-panel .conv-new, .agent-panel [data-action=new-conversation]'); // (a press, which takes the cursor out of the new draft)
  await sleep(2200);
  assert.equal(await focused(page), false, 'another conversation');
  assert.deepEqual(page.errors, []);
});
