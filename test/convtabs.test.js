// The shown conversation always has its tab (update30).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { conversationsInStep } from '../web/convtabs.js';
import { setState, getState, initState } from '../web/store.js';

test('a selection missing from the tabs gets its tab at the end; nothing shown or already open changes nothing', () => {
  const restored = { repo: { claude: 'abc' } }; // a workspace with no tab list
  assert.deepEqual(conversationsInStep(restored).tabs, { claude: ['abc'] });
  const c = { repo: { claude: 'abc', codex: null }, tabs: { claude: ['x', 'abc'] } };
  assert.equal(conversationsInStep(c), c, 'unchanged');
  assert.deepEqual(conversationsInStep({ repo: { claude: 'new-id' }, tabs: { claude: ['x'] } }).tabs.claude, ['x', 'new-id'], 'a new conversation\'s id takes the New conversation tab\'s place at the end');
});

test('the store applies it to every change of conversations, and to the initial state', () => {
  initState({ conversations: { repo: { codex: 't1' } } });
  assert.deepEqual(getState().conversations.tabs.codex, ['t1']);
  setState((s) => ({ conversations: { ...s.conversations, repo: { ...s.conversations.repo, codex: 't2' } } }));
  assert.deepEqual(getState().conversations.tabs.codex, ['t1', 't2']);
  setState({ other: 1 });
  assert.deepEqual(getState().conversations.tabs.codex, ['t1', 't2']);
});
