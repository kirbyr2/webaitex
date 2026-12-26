// The server's queue with images on their way and new conversations without an
// id yet (update39 §10), with a stand-in agent service: never sent without
// its images, order, what waits behind, what the pages say about their
// uploads, a page that is gone, a restart. In the browser: sendwhileuploading.test.js.
import './fixtures/pageaddress.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-queue-'));
process.env.WEBAITEX_CONFIG_DIR = tmp;
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const { createQueues } = await import('../server/agentqueue.js');

const [A, B, C] = ['a', 'b', 'c'].map((x) => `${x.repeat(8)}-0000-4000-8000-000000000000`);
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));
let n = 0;
/** ids: the conversation id a new conversation's first message gets, at once ('codex') or with its first event ('claude'). */
function setup({ file = path.join(tmp, `q${n++}.json`), awayMs = 80, fail = null } = {}) {
  const agents = new EventEmitter();
  const live = new Map();
  agents.find = (agent, sid) => live.get(`${agent}:${sid}`) || null;
  const sent = []; const told = [];
  let k = 0;
  const q = createQueues({
    agents, file, startDelayMs: 5, awayMs,
    broadcast: (repo, msg) => told.push(msg),
    sendItem: async (conv, item) => {
      if (fail && fail.now) throw new Error('refused');
      const id = conv.sessionId || `${conv.agent}-${(k += 1)}`;
      sent.push([conv.sessionId || conv.fresh, item.text, conv.repo]);
      live.set(`${conv.agent}:${id}`, { session: { running: true } });
      const task = { id: item.id, fresh: conv.fresh || undefined };
      if (conv.agent === 'claude' && !conv.sessionId) { setTimeout(() => agents.emit('event', { type: 'session', agent: 'claude', sessionId: id, task }), 5); return { task, sessionId: null }; }
      return { task, sessionId: id };
    },
  });
  /** The running turn of a conversation ends. */
  const end = (agent, sessionId, taskId) => { live.delete(`${agent}:${sessionId}`); agents.emit('taskEnd', { agent, repo: '/r', sessionId, task: { id: taskId } }); return tick(350); };
  const add = (o, text, needs = [], id = text.replace(/\W/g, '')) => q.add({ agent: 'claude', repo: '/r', page: 'p1', ...o, item: { id, draftId: 'd', text, needs } });
  const list = (key) => (q.get(key) || { items: [] }).items.map((i) => [i.text, i.status]);
  return { q, agents, live, sent, told, end, add, list, file };
}

test('waits for its images, in its place, though the agent is idle; Force send doesn\'t skip them; what is behind it waits; other conversations don\'t', async () => {
  const { q, sent, add, list, end } = setup();
  add({ sessionId: 's1' }, 'with two', [A, B]);
  add({ sessionId: 's1' }, 'behind');
  add({ sessionId: 's2' }, 'elsewhere');
  await tick();
  assert.deepEqual(sent.map((x) => x[1]), ['elsewhere']);
  assert.deepEqual(list('claude:s1'), [['with two', 'images'], ['behind', 'queued']]);
  assert.equal(await q.force('claude:s1'), true);
  await tick();
  assert.deepEqual(sent.map((x) => x[1]), ['elsewhere'], 'never without its images');
  q.imageIn(A);
  await tick();
  assert.equal(sent.length, 1);
  q.imageIn(B);
  await tick();
  assert.deepEqual(sent.map((x) => x[1]), ['elsewhere', 'with two']);
  await end('claude', 's1', 'withtwo');
  assert.deepEqual(sent.map((x) => x[1]), ['elsewhere', 'with two', 'behind']);
});

test('what waits in a conversation in use goes to its branch: in the order it was sent, each once, also those waiting for images; a hold goes with it', async () => {
  const fail = { now: true };
  const { q, sent, end, list, told } = setup({ fail });
  const put = (sessionId, text, needs = []) => q.add({ agent: 'codex', repo: '/r', page: 'p1', sessionId, item: { id: text, draftId: `d-${text}`, text, needs } });
  put('s1', 'one'); put('s1', 'two', [A]); put('s1', 'three');
  await tick();
  assert.deepEqual(list('codex:s1'), [['one', 'failed'], ['two', 'images'], ['three', 'queued']]);
  fail.now = false;
  const draft = (text, at) => ({ id: text, draftId: `d-${text}`, text, at });
  const move = (o) => q.move({ agent: 'codex', repo: '/r', page: 'p1', sessionId: 's1', to: 's2', ...o });
  assert.equal(move({ repo: '/other' }), null, 'only its own repository');
  assert.equal(list('codex:s1').length, 3);
  move({ items: [draft('before', '2000-01-01'), draft('after', '2999-01-01'), draft('three', '2000-01-01')] });
  assert.deepEqual(q.get('codex:s1').items, []);
  assert.deepEqual(told.filter((m) => m.conv && m.conv.sessionId === 's1').at(-1).conv.items, [], 'other pages hear it');
  await tick();
  assert.deepEqual(sent, [['s2', 'before', '/r']]);
  assert.deepEqual(list('codex:s2').map((x) => x[0]), ['one', 'two', 'three', 'after']);
  await end('codex', 's2', 'before'); await end('codex', 's2', 'one');
  assert.deepEqual(sent.map((x) => x[1]), ['before', 'one'], 'the next one waits for its image');
  q.imageIn(A);
  await tick();
  await end('codex', 's2', 'two'); await end('codex', 's2', 'three'); await end('codex', 's2', 'after');
  assert.deepEqual(sent.map((x) => x[1]), ['before', 'one', 'two', 'three', 'after']);
  // A second press, on another device: the drafts are sent already.
  assert.deepEqual(move({ to: 's3', items: [draft('before', '1')] }), null);
  assert.equal(q.get('codex:s3'), null);
});

test('new conversations of one agent, and in two repositories, have a queue each, before and after they have an id', async () => {
  for (const agent of ['codex', 'claude']) {
    const { q, sent, add, live, end } = setup();
    add({ agent, fresh: 'new-one' }, 'first', [A]);
    add({ agent, fresh: 'new-two' }, 'second', [B]);
    add({ agent, fresh: 'new-three', repo: '/other' }, 'third', [C]);
    add({ agent, fresh: 'new-one' }, 'after first');
    assert.deepEqual(q.list('/r').map((c) => [c.key, c.fresh, c.items.length]), [[`${agent}:new-one`, 'new-one', 2], [`${agent}:new-two`, 'new-two', 1]]);
    q.imageIn(C); q.imageIn(A); q.imageIn(B);
    await tick();
    assert.deepEqual(sent, [['new-three', 'third', '/other'], ['new-one', 'first', '/r'], ['new-two', 'second', '/r']]);
    // The ids are known, also to a page that still uses the first names.
    const id = q.named()[`${agent}:new-one`];
    assert.equal(id, `${agent}-2`);
    add({ agent, fresh: 'new-one' }, 'late');
    assert.deepEqual(q.get(`${agent}:${id}`).items.map((i) => i.text), ['after first', 'late'], agent);
    assert.ok(live.has(`${agent}:${id}`));
    await end(agent, id, 'first');
    assert.deepEqual(sent.at(-1), [id, 'after first', '/r']);
  }
});

test('behind a first message the page sends directly: it waits for that conversation\'s id; nothing came of that message: it starts the conversation itself', async () => {
  const { q, agents, sent, add } = setup();
  add({ fresh: 'new-t1', taskId: 't1' }, 'next');
  await tick();
  assert.equal(sent.length, 0);
  agents.emit('taskStart', { agent: 'claude', sessionId: 'real', task: { id: 't1', fresh: 'new-t1' } });
  assert.deepEqual(q.list('/r').map((c) => [c.key, c.items.length]), [['claude:real', 1]]);
  add({ fresh: 'new-t2', taskId: 't2' }, 'other');
  q.notStarted('t2');
  add({ fresh: 'new-t3', taskId: 't3' }, 'told late');
  q.notStarted('t3');
  add({ fresh: 'new-t4', taskId: 't4' }, 'x');
  q.remove('claude:new-t4', 'x');
  await tick(350);
  assert.deepEqual(sent.map((x) => x.slice(0, 2)), [['new-t2', 'other'], ['new-t3', 'told late']]);
  q.notStarted('t5'); // said before the page queues behind it
  add({ fresh: 'new-t5', taskId: 't5' }, 'after all');
  await tick();
  assert.deepEqual(sent.at(-1).slice(0, 2), ['new-t5', 'after all']);
});

test('an image that fails: not sent, with the reason; retried, arrived after all, left out, or the message taken back', async () => {
  const { q, sent, add, list, end } = setup();
  add({ sessionId: 's1' }, 'one', [A, B]);
  add({ sessionId: 's1' }, 'behind');
  q.uploads('p1', [{ id: A, error: null }, { id: B, error: 'image-not-converted' }]);
  assert.deepEqual(list('claude:s1')[0], ['one', 'failed']);
  assert.deepEqual(q.get('claude:s1').items[0].lost, { [B]: 'image-not-converted' });
  q.uploads('p1', [{ id: A, error: null }, { id: B, error: null }]); // Retry
  assert.deepEqual(list('claude:s1')[0], ['one', 'images']);
  assert.equal(q.retry('claude:s1', 'one'), null, 'not as it is');
  q.uploads('p1', [{ id: A, error: null }, { id: B, error: 'connection' }]);
  // Left out: it still waits for the other one.
  q.without('claude:s1', 'one', [B], { text: 'one, less', images: [{ id: A }] });
  assert.deepEqual(list('claude:s1')[0], ['one, less', 'images']);
  q.imageIn(A);
  await tick();
  assert.deepEqual(sent.map((x) => x[1]), ['one, less']);
  await end('claude', 's1', 'one');
  assert.deepEqual(sent.map((x) => x[1]), ['one, less', 'behind']);
  await end('claude', 's1', 'behind');
  add({ sessionId: 's1' }, 'two', [A]);
  add({ sessionId: 's1' }, 'three');
  q.uploads('p1', [{ id: A, error: 'connection' }]);
  assert.equal(q.remove('claude:s1', 'two').text, 'two');
  await tick();
  assert.equal(sent.at(-1)[1], 'three', 'what waited behind it goes');
});

test('the page is closed: its images are missing at once; its connection is lost: after a while, and it goes on when the page is back; another page has them', async () => {
  const { q, sent, add, list } = setup({ awayMs: 120 });
  add({ sessionId: 's1' }, 'one', [A]);
  q.uploads('p1', [{ id: A, error: null }]);
  q.pageGone('p1');
  await tick(40);
  assert.deepEqual(list('claude:s1'), [['one', 'images']]);
  await tick(130);
  assert.deepEqual([list('claude:s1'), q.get('claude:s1').items[0].lost], [[['one', 'failed']], { [A]: 'gone' }]);
  q.uploads('p1', [{ id: A, error: null }]);
  assert.deepEqual(list('claude:s1'), [['one', 'images']]);
  q.pageGone('p1', { closed: true });
  assert.deepEqual(list('claude:s1'), [['one', 'failed']]);
  q.uploads('p2', [{ id: A, error: null }]); // added again there
  assert.deepEqual(list('claude:s1'), [['one', 'images']]);
  q.imageIn(A);
  await tick();
  assert.equal(sent.length, 1);
});

test('a restart: the message still waits; the pages have a while to say that they go on uploading', async () => {
  const one = setup();
  one.add({ fresh: 'new-r' }, 'one', [A]);
  one.add({ agent: 'codex', fresh: 'new-named' }, 'x');
  await tick();
  one.q.shutdown();
  const two = setup({ file: one.file, awayMs: 100 });
  two.q.load();
  await tick();
  assert.deepEqual([two.list('claude:new-r'), two.sent], [[['one', 'images']], []]);
  assert.equal(two.q.named()['codex:new-named'], 'codex-1');
  two.q.uploads('p1', [{ id: A, error: null }]);
  await tick(120);
  assert.deepEqual(two.list('claude:new-r'), [['one', 'images']]);
  const three = setup({ file: one.file, awayMs: 60 });
  three.q.load();
  await tick(90);
  assert.deepEqual(three.list('claude:new-r'), [['one', 'failed']]);
});

test('a first message that fails to start stays, and is not taken for a conversation that begins', async () => {
  const fail = { now: true };
  const { q, sent, add, list, told } = setup({ fail });
  add({ fresh: 'new-f' }, 'one');
  await tick();
  assert.deepEqual(list('claude:new-f'), [['one', 'failed']]);
  assert.deepEqual(told.filter((m) => m.type === 'queue').map((m) => m.conv.starting), [false, true, false]);
  fail.now = false;
  q.retry('claude:new-f', 'one');
  await tick();
  assert.equal(sent.length, 1);
});
