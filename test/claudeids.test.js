// Claude reply item ids: `${message id}:${block index in the whole message}`,
// the same live (stream events, one assistant event per block) and in the
// history, however the blocks are split into events. The live side, end to
// end: test/e2e.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { blockOffset, readSession, projectSlug } from '../server/agents/claude.js';

test('blockOffset counts the blocks seen per message', () => {
  const seen = new Map();
  assert.equal(blockOffset(seen, 'm1', 1), 0); // [thinking]
  assert.equal(blockOffset(seen, 'm1', 1), 1); // [text]
  assert.equal(blockOffset(seen, 'm2', 2), 0); // another message
  assert.equal(blockOffset(seen, 'm1', 1), 2); // [tool_use]
});

test('the history gives the text after thinking the index it has in the whole message', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-ids-'));
  const before = process.env.CLAUDE_CONFIG_DIR;
  process.env.CLAUDE_CONFIG_DIR = dir;
  try {
    const cwd = '/tmp/some/repo';
    const proj = path.join(dir, 'projects', projectSlug(cwd));
    fs.mkdirSync(proj, { recursive: true });
    const line = (uuid, parentUuid, message, type = 'assistant') => JSON.stringify({ type, uuid, parentUuid, cwd, sessionId: 's', timestamp: '2026-12-05T10:00:00Z', message });
    const one = (content) => ({ id: 'msg_a', role: 'assistant', model: 'claude', content });
    // One block per event, as Claude Code writes them.
    fs.writeFileSync(path.join(proj, 'split-0001.jsonl'), [
      line('u0', null, { role: 'user', content: 'Hi' }, 'user'),
      line('a1', 'u0', one([{ type: 'thinking', thinking: 'hm', signature: 'x' }])),
      line('a2', 'a1', one([{ type: 'text', text: 'Answer.' }])),
      line('a3', 'a2', one([{ type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }])),
      line('u1', 'a3', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }] }, 'user'),
      line('a4', 'u1', { ...one([{ type: 'text', text: 'More.' }]), id: 'msg_b' }),
    ].join('\n'));
    // The same message with its blocks in one event.
    fs.writeFileSync(path.join(proj, 'whole-0001.jsonl'), [
      line('u0', null, { role: 'user', content: 'Hi' }, 'user'),
      line('a1', 'u0', one([{ type: 'thinking', thinking: 'hm', signature: 'x' }, { type: 'text', text: 'Answer.' }, { type: 'tool_use', id: 'toolu_1', name: 'Read', input: {} }])),
    ].join('\n'));
    const ids = async (id) => (await readSession(id)).messages.filter((m) => m.role === 'assistant').flatMap((m) => m.items.filter((i) => i.kind === 'assistant').map((i) => i.id));
    assert.deepEqual(await ids('split-0001'), ['msg_a:1', 'msg_b:0']);
    assert.deepEqual(await ids('whole-0001'), ['msg_a:1']);
  } finally {
    if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR; else process.env.CLAUDE_CONFIG_DIR = before;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
