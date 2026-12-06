// The Send button's state (web/sendstate.js), shared by the agent panel and a
// Note's Send, and that it is sendDraft's own queue decision. Run with `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sendQueues, sendButtonState } from '../web/sendstate.js';

const later = Date.now() + 3600 * 1000;

test('each state: Send, Queue (a reply running or a queue), Send at (a usage-limit hold)', () => {
  assert.deepEqual(sendButtonState(null), { kind: 'send', label: 'Send', tip: 'send', iconTip: 'Send to ' });
  assert.equal(sendButtonState({ running: false, queue: [] }, { count: 2 }).label, 'Send (2)');
  const running = sendButtonState({ running: true, queue: [] }, { agent: 'codex' });
  assert.deepEqual([running.kind, running.label, running.iconTip], ['queue', 'Queue', 'Queue for Codex']);
  assert.match(running.tip, /sent when the reply finishes/);
  assert.equal(sendButtonState({ running: true }, { count: 3 }).label, 'Queue (3)');
  // A paused or failed item left in the queue, nothing running: it still queues (the panel used to say Send).
  const paused = sendButtonState({ running: false, queue: [{ id: 'q1', status: 'paused' }] });
  assert.equal(paused.kind, 'queue');
  assert.equal(paused.label, 'Queue');
  const held = sendButtonState({ running: false, queue: [], hold: { phase: 'waiting', until: later } }, { agent: 'claude' });
  assert.equal(held.kind, 'held');
  assert.match(held.label, /^Send at /);
  assert.match(held.iconTip, /^Send to Claude Code at /);
  assert.match(held.tip, /usage limit resets/);
  // A paused hold: Queue (the queue waits for Force send or Resume).
  assert.equal(sendButtonState({ hold: { phase: 'waiting', paused: true, until: later } }).kind, 'queue');
  // A hold whose time has passed no longer waits.
  assert.equal(sendButtonState({ hold: { phase: 'waiting', until: Date.now() - 1000 } }).kind, 'send');
});

test('the label agrees with sendDraft\'s queue decision, which uses the same function', () => {
  for (const chat of [null, {}, { running: true }, { queue: [{}] }, { hold: { phase: 'waiting', until: later } }, { hold: { phase: 'waiting', paused: true, until: later } }, { running: false, queue: [] }]) {
    assert.equal(sendButtonState(chat).kind !== 'send', sendQueues(chat), JSON.stringify(chat));
  }
  const actions = fs.readFileSync(new URL('../web/actions.js', import.meta.url), 'utf8');
  const send = actions.slice(actions.indexOf('export async function sendDraft'));
  assert.match(send.slice(0, send.indexOf('\n}\n')), /if \(sendQueues\(cur\)\) \{/, 'sendDraft queues exactly when sendQueues says so');
  for (const f of ['web/components/AgentPanel.jsx', 'web/components/NoteEditor.jsx']) {
    assert.match(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /sendButtonState\(/, f);
  }
});
