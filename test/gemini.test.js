// Antigravity shows as its model, Gemini, wherever GPT and Claude show theirs
// (update38); a custom name and icon replace Gemini.
import './fixtures/pageaddress.mjs';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { startWorkbench, skip } from './fixtures/workbench.mjs';
import { modelName } from '../shared/agentnames.js';

const PANEL = '.agent-panel[data-agent=antigravity]';
let wb = null;
before(async () => { if (!skip) wb = await startWorkbench({ files: { 'a.md': '# A\n' } }); });
after(async () => { if (wb) await wb.close(); });
afterEach(async () => { if (wb) { await wb.put('/api/settings', { agentAppearance: { antigravity: { enabled: false, name: '', icon: '' } } }); await wb.reset(); } });

const rows = (page) => page.eval(`Object.fromEntries([...document.querySelectorAll('.settings-cat.agent-entry')].map((e) => [e.dataset.agent, [...e.querySelectorAll('[data-part]')].map((p) => p.textContent).join(' + ')]))`);
async function agentSettings(page) {
  await page.eval(`document.querySelector('[data-activity="settings"], [aria-label="Settings"]').click()`);
  await page.waitFor(`!!document.querySelector('.settings-cat')`);
  if (!(await page.eval(`!!document.querySelector('.settings-cat.agent-entry')`))) await page.click('.settings-cat[data-page=agents]');
  await page.waitFor(`!!document.querySelector('.settings-cat.agent-entry[data-agent=antigravity]')`);
}
async function askAgy(page, text) {
  await page.click('[data-activity=antigravity]');
  await page.waitFor(`!!document.querySelector('${PANEL} textarea.general-input')`);
  await page.eval(`document.querySelector('${PANEL} textarea.general-input').focus()`);
  await page.type(text);
  await page.click(`${PANEL} [data-action=send]`);
  await page.waitFor(`(document.querySelector('${PANEL} .messages')?.textContent || '').includes('reply to: ${text}')`);
  await wb.idle(page);
}
const marks = (page) => page.eval(`[...document.querySelectorAll('${PANEL} .msg.assistant .reply-mark')].map((m) => m.querySelector('[data-uploaded-icon]') ? 'custom' : m.querySelector('[data-mark=gemini]') ? 'gemini' : m.innerHTML)`);

test('Gemini in Settings → Agents, the toolbar, the panel, new and restored replies and on the phone; notices name it', { skip }, async () => {
  assert.equal(modelName('antigravity'), 'Gemini');
  const page = await wb.open();
  await agentSettings(page);
  assert.deepEqual(await rows(page), { codex: 'Codex + GPT', claude: 'Claude Code + Claude', antigravity: 'Antigravity + Gemini' });
  assert.ok(await page.eval(`(() => { const r = document.querySelector('.agent-entry[data-agent=antigravity]'); return !!r.querySelector('[data-icon=harness]:not([data-mark])') && !!r.querySelector('[data-icon=model][data-mark=gemini]'); })()`));
  assert.ok(await page.eval(`!!document.querySelector('[data-activity=antigravity] [data-mark=gemini]')`));
  assert.match(await page.eval(`document.querySelector('[data-activity=antigravity]').getAttribute('aria-label')`), /^Gemini/);
  await askAgy(page, 'first');
  assert.match(await page.eval(`document.querySelector('${PANEL} textarea.general-input').placeholder`), /Gemini/);
  assert.deepEqual(await marks(page), ['gemini']);
  await page.goto(wb.url());
  await page.waitFor(`(document.querySelector('${PANEL} .messages')?.textContent || '').includes('reply to: first')`, 15000);
  assert.deepEqual(await marks(page), ['gemini'], 'restored');
  const phone = await wb.open(null, { phone: true });
  await phone.waitFor(`document.querySelector('[data-action=open-agent]')?.dataset.agent === 'antigravity'`);
  assert.ok(await phone.eval(`(() => { const b = document.querySelector('[data-action=open-agent]'); return /Gemini/.test(b.getAttribute('aria-label')) && !!b.querySelector('[data-mark=gemini]'); })()`));
  assert.deepEqual([page.errors, phone.errors], [[], []]);
});

test('a custom name and icon replace Gemini everywhere', { skip }, async () => {
  const png = new PNG({ width: 32, height: 32 });
  png.data.fill(200);
  const { name: icon } = await (await fetch(`${wb.base}/api/icons`, { method: 'PUT', headers: { 'Content-Type': 'application/octet-stream', Origin: wb.base }, body: PNG.sync.write(png) })).json();
  assert.ok(icon);
  const page = await wb.open();
  await askAgy(page, 'second');
  await wb.put('/api/settings', { agentAppearance: { antigravity: { enabled: true, name: 'Opus', icon } } });
  await page.waitFor(`!!document.querySelector('[data-activity=antigravity] [data-uploaded-icon]')`);
  await page.waitFor(`/^Opus/.test(document.querySelector('[data-activity=antigravity]').getAttribute('aria-label'))`);
  assert.deepEqual(await marks(page), ['custom']);
  await page.waitFor(`/Opus/.test(document.querySelector('${PANEL} textarea.general-input').placeholder)`);
  await agentSettings(page);
  assert.equal((await rows(page)).antigravity, 'Antigravity + Opus');
  assert.equal(await page.eval(`document.body.textContent.includes('Gemini')`), false);
  assert.deepEqual(page.errors, []);
});
