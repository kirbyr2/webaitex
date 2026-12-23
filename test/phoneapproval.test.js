// Permission requests on a phone: noticed over a document, opened at the
// request, answered while the history loads (update38 §15).
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q } from './fixtures/workbench.mjs';

let wb = null;
const log = path.join(os.tmpdir(), `webaitex-approvals-${process.pid}.log`);
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': `# A\n\n${Array.from({ length: 80 }, (_, i) => `Line ${i}.`).join('\n\n')}\n` }, env: { FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_SESSION: 'unique' } }); });
after(async () => { if (wb) await wb.close(); fs.rmSync(log, { force: true }); });
afterEach(async () => { if (wb) await wb.reset(); });

const P = '.agent-panel[data-agent=claude]';
const DOCK = `${P} .approval-dock`;
const NOTICE = '.m-waiting';
/** What the CLI was answered, in order. */
const answers = () => fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((x) => x.in && x.in.type === 'control_response').map((x) => x.in.response.response.behavior + (x.in.response.response.updatedPermissions ? '+rule' : ''));
const LONG = `find . -name '*.tex' | ${'xargs grep -n "a rather long pattern to look for" | '.repeat(12)}wc -l`;
const RULE = [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'wc:*' }], behavior: 'allow', destination: 'localSettings' }];
async function chat(page) {
  await page.waitFor('!!document.querySelector("[data-action=open-agent]")');
  await page.click('[data-action=open-agent]');
  if (!(await page.eval(`!!document.querySelector('${P}')`))) await page.click('[data-pane=claude]');
  await page.waitFor(`!!document.querySelector('${P} .general-input')`);
}
async function ask(page, text, requests, then = 'All done.') {
  wb.script({ blocks: [{ type: 'text', text: 'Looking.' }, { type: 'ask', requests }, { type: 'text', text: then }] });
  await page.eval(`document.querySelector('${P} .general-input').focus()`);
  await page.type(text);
  await page.click(`${P} [data-action=send]`);
}
const inside = (page, sel) => page.eval(`(() => { const r = document.querySelector(${q(sel)}).getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight && !!e && !!e.closest(${q(sel)}); })()`);
const shot = async (page, name) => { if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/${name}.png`, await page.screenshot()); };

test('over a document: a notice; a tap opens the conversation at the request; one answer each, in order; the default permissions stay', { skip }, async () => {
  const page = await wb.open('a.md', { phone: true });
  await chat(page);
  await ask(page, 'count them', [{ tool: 'Bash', input: { command: LONG, description: 'Counts the lines', timeout: 60000 }, suggestions: RULE }, { tool: 'Write', input: { file_path: '/x/notes.md', content: 'new text' } }, { tool: 'Bash', input: { command: 'rm -r build' } }]);
  await page.waitFor(`!!document.querySelector('${DOCK} .approval')`);
  assert.equal(await page.eval(`!!document.querySelector('${NOTICE}')`), false, 'in the chat itself: no notice');
  assert.match(await page.eval(`document.querySelector('${P} .running-line').textContent`), /Waiting for approval/);
  await page.click('[data-action=close-drawer]');
  await page.waitFor(`document.querySelector('${NOTICE}')?.textContent.includes('Waiting for approval (3)')`);
  await shot(page, 'waiting-doc');
  assert.ok(await inside(page, NOTICE));
  // From the files too, as a row above them.
  await page.click('[data-action=open-drawer]'); await page.click('[data-pane=files]');
  await page.waitFor(`!!document.querySelector('.m-drawer ${NOTICE}')`);
  await page.click('[data-action=close-drawer]');
  const at = await page.center(NOTICE);
  await page.tap(at.x, at.y);
  await page.waitFor(`document.querySelector('${DOCK} .approval')?.dataset.requestId.startsWith('ask-')`);
  // The command first; the rest on request; every choice in reach.
  assert.match(await page.eval(`document.querySelector('${DOCK}').textContent`), /1 of 3/);
  assert.equal(await page.eval(`document.querySelector('${DOCK} .approval-target').textContent`), LONG);
  assert.match(await page.eval(`document.querySelector('${DOCK} [data-option=always]').textContent`), /Remember this rule\s*Bash\(wc:\*\)/);
  assert.equal(await page.eval(`document.querySelector('${DOCK}').textContent.includes('60000')`), false);
  await shot(page, 'waiting-chat');
  await page.click(`${DOCK} [data-action=approval-details]`);
  await page.waitFor(`document.querySelector('${DOCK}').textContent.includes('60000')`);
  for (const [w, h] of [[390, 844], [844, 390], [390, 480], [844, 230]]) { // (the last two: the keyboard open)
    await page.screen(w, h); await sleep(350);
    for (const o of ['allow', 'always', 'deny']) {
      await page.eval(`document.querySelector('${DOCK} [data-option=${o}]').scrollIntoView({ block: 'nearest' })`);
      assert.ok(await inside(page, `${DOCK} [data-option=${o}]`), `${o} at ${w}×${h}`);
    }
    if (h === 390) await shot(page, 'waiting-landscape');
    await page.eval(`document.querySelector('${DOCK} [data-action=chat-permissions]').scrollIntoView({ block: 'nearest' })`);
    assert.ok(await inside(page, `${DOCK} [data-action=chat-permissions]`), `permissions at ${w}×${h}`);
  }
  await page.screen(390, 844); await sleep(300);
  // The conversation's permission menu opens beside it.
  await page.click(`${DOCK} [data-action=chat-permissions]`);
  await page.waitFor(`!!document.querySelector('.perm-pop [role=menu]')`);
  const mode = await page.eval(`[...document.querySelectorAll('.perm-pop [aria-checked=true]')].map((x) => x.textContent).join('|')`);
  await page.click(`${DOCK} [data-action=chat-permissions]`);
  await page.waitFor(`!document.querySelector('.perm-pop')`);
  // A double tap answers one request, not the next one too.
  const allow = await page.center(`${DOCK} [data-option=allow]`);
  await page.tap(allow.x, allow.y);
  await page.waitFor(`document.querySelector('${DOCK} .approval-target')?.textContent === '/x/notes.md'`);
  const next = await page.center(`${DOCK} [data-option=allow]`);
  await page.tap(next.x, next.y);
  await sleep(700);
  assert.equal(answers().length, 1, 'one tap, one answer');
  await page.click(`${DOCK} [data-option=deny]`);
  await page.waitFor(`document.querySelector('${DOCK} .approval-target')?.textContent === 'rm -r build'`);
  assert.equal(await page.eval(`!!document.querySelector('${DOCK} .approval-count')`), false);
  await sleep(600);
  await page.click(`${DOCK} [data-option=allow]`);
  await page.waitFor(`!document.querySelector('${DOCK}') && document.querySelector('${P}').textContent.includes('All done.')`, 10000);
  await wb.idle(page);
  assert.deepEqual(answers(), ['allow', 'deny', 'allow']);
  await page.click(`${P} .composer-row .shield-btn`);
  await page.waitFor(`!!document.querySelector('.perm-pop [role=menu]')`);
  assert.equal(await page.eval(`[...document.querySelectorAll('.perm-pop [aria-checked=true]')].map((x) => x.textContent).join('|')`), mode, 'allowing once changes no setting');
  assert.deepEqual(page.errors, []);
});

test('the page opened again: the request is there while the history still loads, and can be answered; a failed answer can be given again', { skip }, async () => {
  let page = await wb.open('a.md', { phone: true });
  await chat(page);
  await ask(page, 'write it', [{ tool: 'Write', input: { file_path: '/x/b.md', content: 'b' } }], 'Written.');
  await page.waitFor(`!!document.querySelector('${DOCK} .approval')`);
  const id = await page.eval(`document.querySelector('${P}').dataset.sessionId`);
  await sleep(600);
  await page.close();
  let hold = true; let refuse = true;
  page = await wb.open('a.md', { phone: true, intercept: async (url, method) => {
    if (/\/api\/agents\/session\?/.test(url)) while (hold) await sleep(100);
    if (/\/api\/agents\/approval/.test(url) && method === 'POST' && refuse) { refuse = false; return { status: 500, headers: { 'content-type': 'application/json' }, body: '{"error":"The network is down"}' }; }
    return null;
  } });
  await page.waitFor(`!!document.querySelector('${NOTICE}')`, 10000);
  await page.click(NOTICE);
  await page.waitFor(`document.querySelector('${DOCK} .approval-target')?.textContent === '/x/b.md'`);
  assert.equal(await page.eval(`document.querySelector('${P}').dataset.sessionId`), id);
  assert.equal(await page.eval(`document.querySelector('${P}').textContent.includes('write it') && !!document.querySelector('${P} .msg.user')`), false, 'the history is not there yet');
  await page.click(`${DOCK} [data-option=allow]`);
  await page.waitFor(`document.querySelector('${DOCK} .approval-error')?.textContent.includes('The network is down')`);
  await page.click(`${DOCK} [data-option=allow]`);
  await page.waitFor(`!document.querySelector('${DOCK}')`);
  hold = false;
  await page.waitFor(`document.querySelector('${P}').textContent.includes('Written.')`, 10000);
  assert.deepEqual(page.errors, []);
});

test('a request in another conversation of the same agent: noticed inside the chat, and only it is answered', { skip }, async () => {
  const page = await wb.open('a.md', { phone: true });
  await chat(page);
  const seen = answers().length;
  await ask(page, 'first', [{ tool: 'Bash', input: { command: 'first command' } }]);
  await page.waitFor(`!!document.querySelector('${DOCK} .approval')`);
  const first = await page.eval(`document.querySelector('${P}').dataset.sessionId`);
  await page.click(`${P} .conv-new`);
  await page.waitFor(`document.querySelector('.m-drawer ${NOTICE}')?.textContent.includes('first command')`);
  assert.equal(await page.eval(`!!document.querySelector('${DOCK}')`), false);
  await page.click(`.m-drawer ${NOTICE}`);
  await page.waitFor(`document.querySelector('${P}').dataset.sessionId === ${q(first)} && document.querySelector('${DOCK} .approval-target')?.textContent === 'first command'`);
  await page.click(`${DOCK} [data-option=deny]`);
  await page.waitFor(`!document.querySelector('${DOCK}') && !document.querySelector('${NOTICE}')`);
  await wb.idle(page);
  assert.deepEqual(answers().slice(seen), ['deny']);
  assert.deepEqual(page.errors, []);
});
