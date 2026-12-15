// The agents' names and icons in the web app (web/agentnames.js) and the
// server's notices: the model's name (GPT, Claude) wherever one name shows,
// "harness + model" in Settings → Agents, a custom display name and icon per
// harness, appearance only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
process.env.WEBAITEX_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-names-'));
const n = await import('../web/agentnames.js');

const st = (codex = {}, claude = {}) => ({ settings: { agentAppearance: { codex: { enabled: false, name: '', icon: '', ...codex }, claude: { enabled: false, name: '', icon: '', ...claude } } } });

test('without customizing: the model\'s name, GPT and Claude; the list is "harness + model"', () => {
  const s = st();
  assert.equal(n.agentName('codex', s), 'GPT');
  assert.equal(n.agentName('claude', s), 'Claude');
  assert.equal(n.agentIcon('codex', s), null);
  assert.deepEqual(n.agentListParts('codex', s), { harness: 'Codex', model: 'GPT', icon: null });
  assert.deepEqual(n.agentListParts('claude', s), { harness: 'Claude Code', model: 'Claude', icon: null });
  assert.equal(n.agentName('codex', { settings: {} }), 'GPT');
  assert.deepEqual(n.NATIVE_NAMES, { codex: 'Codex', claude: 'Claude Code', antigravity: 'Antigravity' });
  assert.deepEqual(n.agentListParts('antigravity', s), { harness: 'Antigravity', model: 'Antigravity', icon: null });
});

test('switched on: the name and icon are the model\'s; the harness stays; each harness its own', () => {
  const s = st({ enabled: true, name: 'Qwen', icon: '0123456789abcdef0123.png' });
  assert.equal(n.agentName('codex', s), 'Qwen');
  assert.equal(n.agentIcon('codex', s), '0123456789abcdef0123.png');
  assert.deepEqual(n.agentListParts('codex', s), { harness: 'Codex', model: 'Qwen', icon: '0123456789abcdef0123.png' });
  assert.equal(n.hasCustomName('codex', s), true);
  assert.equal(n.agentName('claude', s), 'Claude');
});

test('blank values fall back to the native model; switched off, everything is native', () => {
  assert.equal(n.agentName('claude', st({}, { enabled: true, icon: 'fedcba9876543210fedc.png' })), 'Claude');
  assert.deepEqual(n.agentListParts('claude', st({}, { enabled: true, icon: 'fedcba9876543210fedc.png' })), { harness: 'Claude Code', model: 'Claude', icon: 'fedcba9876543210fedc.png' });
  assert.equal(n.agentIcon('claude', st({}, { enabled: true, name: 'DeepSeek' })), null);
  assert.deepEqual(n.agentListParts('claude', st({}, { enabled: true, name: 'DeepSeek' })), { harness: 'Claude Code', model: 'DeepSeek', icon: null });
  const off = st({ enabled: false, name: 'Qwen', icon: '0123456789abcdef0123.png' });
  assert.equal(n.agentName('codex', off), 'GPT');
  assert.equal(n.agentIcon('codex', off), null);
});

test('the server\'s notices take the name by the same rule', async () => {
  const { messageText, agentNoticeName } = await import('../server/notify.js');
  const { saveConfig } = await import('../server/config.js');
  const ev = { agent: 'codex', repoName: 'paper', waitedSec: 30, kind: 'approval', activeMin: 12 };
  assert.match(messageText('aiWaiting', ev), /^GPT has been waiting 30 s for your approval in paper\./);
  assert.match(messageText('taskRunning', { ...ev, agent: 'claude' }), /^Claude has been working for/);
  saveConfig({ agentAppearance: { codex: { enabled: true, name: 'Qwen', icon: '0123456789abcdef0123.png' }, claude: { enabled: true, name: '', icon: 'fedcba9876543210fedc.png' } } });
  assert.equal(agentNoticeName('codex'), 'Qwen');
  assert.equal(agentNoticeName('claude'), 'Claude', 'an icon only: the native name');
  assert.match(messageText('longTask', { ...ev, outcome: 'success' }), /^Qwen finished successfully after/);
  saveConfig({ agentAppearance: { codex: { enabled: false, name: 'Qwen', icon: '0123456789abcdef0123.png' }, claude: { enabled: false, name: '', icon: '' } } });
  assert.equal(agentNoticeName('codex'), 'GPT');
  // No hard-coded harness names left in the notices.
  for (const f of ['server/notify.js', 'server/notify-agents.js']) assert.doesNotMatch(fs.readFileSync(path.join(ROOT, f), 'utf8'), /\{ codex: 'Codex', claude: 'Claude Code' \}/);
});

test('the model beside the input: the effective model, else "Follow CLI default"', () => {
  const panel = fs.readFileSync(path.join(ROOT, 'web/components/AgentPanel.jsx'), 'utf8');
  assert.match(panel, /\|\| modelId \|\| t\('Follow CLI default'\);/);
  const zh = fs.readFileSync(path.join(ROOT, 'web/locales/zh.js'), 'utf8');
  assert.match(zh, /"Follow CLI default": "跟随 CLI 默认设置"/);
  // CLI-side texts keep the native name: sign-in and "the native {a} CLI".
  assert.match(panel, /is not signed in\.', \{ a: NATIVE_NAMES\[agent\] \}/);
});
