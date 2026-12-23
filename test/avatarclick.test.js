// The avatars in the chat open where they are set (update38 §9).
import './fixtures/pageaddress.mjs';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, ROOT } from './fixtures/workbench.mjs';

let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n' }, config: { codexPath: path.join(ROOT, 'test', 'fixtures', 'fake-codex.mjs') } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) await wb.reset(); });

test('your avatar: Settings → UI at Avatar, from repository mode or a scrolled page; an agent\'s: its main settings page, also with its own name', { skip }, async () => {
  await wb.put('/api/settings', { agentAppearance: { claude: { enabled: true, name: 'Kimi', icon: '' } } });
  const page = await wb.open();
  const settings = `document.querySelector('.settings-panel')?.dataset.page`;
  const inView = (sel) => `(() => { const e = document.querySelector('${sel}'); if (!e) return false; const r = e.getBoundingClientRect(); const b = e.closest('.panel-body').getBoundingClientRect(); return r.top >= b.top - 1 && r.bottom <= b.bottom + 1; })()`;
  for (const [agent, model] of [['claude', 'Kimi'], ['codex', 'GPT'], ['antigravity', 'Gemini']]) {
    const panel = `.agent-panel[data-agent=${agent}]`;
    await page.click(`[data-activity=${agent}]`);
    await page.waitFor(`!!document.querySelector('${panel} textarea.general-input')`);
    await page.eval(`document.querySelector('${panel} textarea.general-input').focus()`);
    await page.type(`hello ${model}`);
    if (agent === 'claude') wb.script({ blocks: [{ type: 'text', text: 'Hello.' }] });
    await page.click(`${panel} [data-action=send]`);
    await page.waitFor(`!!document.querySelector('${panel} .msg.assistant .avatar-btn.reply')`);
    await wb.idle(page);
    await page.click(`${panel} .avatar-btn.reply`);
    await page.waitFor(`${settings} === 'agent:${agent}'`);
    // Settings last in repository mode, its page scrolled down.
    await page.eval(`(() => { const b = document.querySelector('.settings-panel .panel-body'); b.scrollTop = 1e6; })()`);
    await page.click(`[data-activity=${agent}]`);
    await page.click(`${panel} .avatar-btn.user`);
    await page.waitFor(`${settings} === 'ui'`);
    for (const s of ['.avatar-preview', '[data-action=upload-avatar]', '[data-action=delete-avatar]', '[data-action=restore-avatar]']) await page.waitFor(inView(s));
    assert.deepEqual(await page.eval(`['upload-avatar','delete-avatar','restore-avatar'].map((a) => document.querySelector('[data-action=' + a + ']').disabled)`), [false, false, true]);
    assert.equal(await page.eval(`!!document.querySelector('.repo-mode-bar, [data-repo-mode=on]')`), false);
  }
  assert.match(await page.eval(`document.querySelector('[data-setting=user-avatar]').textContent`), /Your avatar appears at the top right of your chat messages/);
  // Deleted: no avatar to press.
  await page.click('[data-action=delete-avatar]');
  await page.click('[data-activity=claude]');
  await page.waitFor(`!document.querySelector('.agent-panel[data-agent=claude] .avatar-btn.user')`);
  assert.deepEqual(page.errors, []);
});
