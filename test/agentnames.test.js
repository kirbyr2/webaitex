// The harnesses' names and emoji in the web app (web/agentnames.js): a custom
// display name and emoji per harness, appearance only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const n = await import('../web/agentnames.js');

const st = (codex = {}, claude = {}) => ({ settings: { agentAppearance: { codex: { enabled: false, name: '', emoji: '', ...codex }, claude: { enabled: false, name: '', emoji: '', ...claude } } } });

test('native names and icons by default', () => {
  const s = st();
  assert.equal(n.agentName('codex', s), 'Codex');
  assert.equal(n.agentName('claude', s), 'Claude Code');
  assert.equal(n.agentEmoji('codex', s), null);
  assert.equal(n.agentListLabel('codex', s), 'Codex');
  assert.equal(n.agentName('codex', { settings: {} }), 'Codex');
});

test('switched on: the name and emoji; the list shows "🐼 Codex + Qwen"; each harness its own', () => {
  const s = st({ enabled: true, name: 'Qwen', emoji: '🐼' });
  assert.equal(n.agentName('codex', s), 'Qwen');
  assert.equal(n.agentEmoji('codex', s), '🐼');
  assert.equal(n.agentListLabel('codex', s), '🐼 Codex + Qwen');
  assert.equal(n.hasCustomName('codex', s), true);
  assert.equal(n.agentName('claude', s), 'Claude Code');
  assert.equal(n.agentListLabel('claude', s), 'Claude Code');
});

test('blank values fall back to the native ones; switched off, everything is native', () => {
  assert.equal(n.agentName('claude', st({}, { enabled: true, emoji: '🐳' })), 'Claude Code');
  assert.equal(n.agentListLabel('claude', st({}, { enabled: true, emoji: '🐳' })), '🐳 Claude Code');
  assert.equal(n.agentEmoji('claude', st({}, { enabled: true, name: 'DeepSeek' })), null);
  assert.equal(n.agentListLabel('claude', st({}, { enabled: true, name: 'DeepSeek' })), 'Claude Code + DeepSeek');
  const off = st({ enabled: false, name: 'Qwen', emoji: '🐼' });
  assert.equal(n.agentName('codex', off), 'Codex');
  assert.equal(n.agentEmoji('codex', off), null);
});

test('the model beside the input: the effective model, else "Follow CLI default"', () => {
  const panel = fs.readFileSync(path.join(ROOT, 'web/components/AgentPanel.jsx'), 'utf8');
  assert.match(panel, /\|\| modelId \|\| t\('Follow CLI default'\);/);
  const zh = fs.readFileSync(path.join(ROOT, 'web/locales/zh.js'), 'utf8');
  assert.match(zh, /"Follow CLI default": "跟随 CLI 默认设置"/);
  // CLI-side texts keep the native name: sign-in and "the native {a} CLI".
  assert.match(panel, /is not signed in\.', \{ a: NATIVE_NAMES\[agent\] \}/);
});
