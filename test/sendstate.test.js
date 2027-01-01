// The Send button's state (web/sendstate.js), shared by the agent panel and a
// Note's Send, and that it is sendDraft's own queue decision. Run with `npm test`.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sendQueues, sendButtonState, holdLineState, btwAvailable } from '../web/sendstate.js';

const later = Date.now() + 3600 * 1000;

test('each state: Send, Queue (a reply running or a queue), Send at (a usage-limit hold)', () => {
  assert.deepEqual(sendButtonState(null), { kind: 'send', label: 'Send', tip: 'send', iconTip: 'Send to ', btw: false });
  assert.equal(sendButtonState({ running: false, queue: [] }, { count: 2 }).label, 'Send (2)');
  // An image that failed, or a rewritten message's on their way: not to be sent now (others are waited for in the queue, update39).
  const up = sendButtonState({ running: true, queue: [] }, { uploads: 'uploading' });
  assert.deepEqual([up.label, up.blocked], ['Uploading', true]);
  const failed = sendButtonState(null, { uploads: 'failed' });
  assert.deepEqual([failed.label, failed.blocked, /Retry or remove/.test(failed.tip)], ['Send', true, true]);
  const running = sendButtonState({ running: true, queue: [] }, { agent: 'codex' });
  assert.deepEqual([running.kind, running.label, running.iconTip], ['queue', 'Queue', 'Queue for GPT']);
  assert.match(running.tip, /sent when the reply finishes/);
  assert.equal(sendButtonState({ running: true }, { count: 3 }).label, 'Queue (3)');
  // A paused or failed item left in the queue, nothing running: it still queues (the panel used to say Send).
  const paused = sendButtonState({ running: false, queue: [{ id: 'q1', status: 'paused' }] });
  assert.equal(paused.kind, 'queue');
  assert.equal(paused.label, 'Queue');
  const held = sendButtonState({ running: false, queue: [], hold: { phase: 'waiting', until: later } }, { agent: 'claude' });
  assert.equal(held.kind, 'held');
  assert.match(held.label, /^Send at /);
  assert.match(held.iconTip, /^Send to Claude at /);
  assert.match(held.tip, /usage limit resets/);
  // Held with messages waiting: Queue (they go first, at the reset).
  const heldQueue = sendButtonState({ queue: [{ id: 'q' }], hold: { phase: 'waiting', until: later } }, { count: 2 });
  assert.deepEqual([heldQueue.kind, heldQueue.label], ['queue', 'Queue (2)']);
  assert.match(heldQueue.tip, /usage limit resets/);
  // A paused hold: Queue (the queue waits for Force send or Resume).
  assert.equal(sendButtonState({ hold: { phase: 'waiting', paused: true, until: later } }).kind, 'queue');
  // A hold whose time has passed no longer waits.
  assert.equal(sendButtonState({ hold: { phase: 'waiting', until: Date.now() - 1000 } }).kind, 'send');
});

test('the label agrees with sendDraft\'s queue decision, which uses the same function', () => {
  for (const chat of [null, {}, { running: true }, { rewriting: true }, { queue: [{}] }, { hold: { phase: 'waiting', until: later } }, { hold: { phase: 'waiting', paused: true, until: later } }, { running: false, queue: [] }]) {
    assert.equal(sendButtonState(chat).kind !== 'send', sendQueues(chat), JSON.stringify(chat));
  }
  const actions = fs.readFileSync(new URL('../web/actions.js', import.meta.url), 'utf8');
  const send = actions.slice(actions.indexOf('export async function sendDraft'));
  assert.match(send.slice(0, send.indexOf('\n}\n')), /const queues = item\.needs\.length > 0 \|\| item\.images\.some\(\(x\) => x\.type === 'audio'\) \|\| sendQueues\(getState\(\)\.chats\[key\]\);/, 'sendDraft queues exactly when sendQueues says so, or for images on their way and recordings');
  for (const f of ['web/components/AgentPanel.jsx']) { // a Note has no Send of its own (0.4.0 §8)
    assert.match(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /sendButtonState\(/, f);
  }
});

test('the hold line: N messages send at, or only that the limit is reached, or nothing after the reset', () => {
  const now = Date.now();
  const hold = { phase: 'waiting', until: now + 600_000 };
  assert.deepEqual(holdLineState(hold, 2, now), { kind: 'queued', queued: 2 });
  assert.deepEqual(holdLineState(hold, 0, now), { kind: 'limited', queued: 0 });
  assert.deepEqual(holdLineState({ ...hold, paused: true, rejections: 3 }, 1, now), { kind: 'paused', queued: 1 });
  assert.equal(holdLineState({ ...hold, until: now - 1 }, 0, now), null);
  assert.equal(holdLineState({ phase: 'running', until: now + 1 }, 1, now), null);
  assert.equal(holdLineState(null, 1, now), null);
  // The button beside the "limit reached" line: Send at.
  assert.equal(sendButtonState({ queue: [], hold }).kind, 'held');
});

test('BTW: exactly when the panel offers it (Claude, running, a conversation id, a draft that isn\'t empty)', () => {
  const running = { running: true };
  const yes = { agent: 'claude', sessionId: 's1', draftEmpty: false };
  assert.equal(btwAvailable(running, yes), true);
  assert.equal(btwAvailable(running, { ...yes, agent: 'codex' }), false);
  assert.equal(btwAvailable({ running: false }, yes), false);
  assert.equal(btwAvailable(running, { ...yes, sessionId: null }), false);
  assert.equal(btwAvailable(running, { ...yes, draftEmpty: true }), false);
  assert.equal(sendButtonState(running, yes).btw, true);
  assert.equal(sendButtonState(running, { ...yes, draftEmpty: true }).btw, false);
  const panel = fs.readFileSync(new URL('../web/components/AgentPanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /const btwMode = sendState\.btw;/, 'the panel uses the shared rule');
});
