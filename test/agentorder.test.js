// Agent lists follow the sidebar icon row: its order, without a hidden agent
// (Settings keeps both). The pages themselves: test/e2e.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { visibleAgents, allAgentsOrdered } from '../shared/activity.js';

const src = (f) => fs.readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8');

test('the visible agents in sidebar order, a hidden one left out', () => {
  assert.deepEqual(visibleAgents(['files', 'codex', 'claude', 'terminal']), ['codex', 'claude']);
  assert.deepEqual(visibleAgents(['files', 'claude', 'search', 'codex']), ['claude', 'codex']);
  assert.deepEqual(visibleAgents(['files', 'claude']), ['claude']);
  assert.deepEqual(visibleAgents(['files', 'search']), []);
});

test('Settings lists every agent, in sidebar order, hidden ones last', () => {
  assert.deepEqual(allAgentsOrdered(['files', 'claude', 'codex']), ['claude', 'codex', 'antigravity']);
  assert.deepEqual(allAgentsOrdered(['files', 'codex']), ['codex', 'claude', 'antigravity']);
  assert.deepEqual(allAgentsOrdered(['files', 'antigravity', 'claude']), ['antigravity', 'claude', 'codex']);
  assert.deepEqual(allAgentsOrdered(undefined), ['codex', 'claude', 'antigravity']);
  assert.match(src('components/Settings.jsx'), /allAgentsOrdered\(/);
});

test('no agent list is hard-coded any more; the phone falls back to the main agent', () => {
  // NoteEditor.jsx has no agent list since 0.4.0 §8 (no send buttons in a Note).
  // Panels.jsx has none since update38 (a build's errors are at the bottom of the document).
  for (const f of ['components/FilesPanel.jsx', 'components/Workbench.jsx', 'mobile/MobileApp.jsx', 'repository-browser/HomeBrowser.jsx', 'repository-browser/NewRepo.jsx']) {
    const s = src(f);
    assert.doesNotMatch(s, /\[\s*'(codex|claude)',\s*'(codex|claude)'\s*\]\.(map|filter)/, f);
    assert.match(s, /visibleAgents\(|firstVisibleAgent\(/, f);
  }
  assert.match(src('mobile/MobileApp.jsx'), /function fallbackAgent[\s\S]{0,200}firstVisibleAgent\(s\)/);
});
