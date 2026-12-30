// When messages were sent and replies finished (update43 §3): what each
// agent's history says, what WebAiTeX records where it says nothing, and what
// is not known stays unknown. What the chat shows: test/bubbletimes.test.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-times-'));
const cfg = path.join(tmp, 'config');
const repo = path.join(tmp, 'repo');
fs.mkdirSync(cfg);
fs.mkdirSync(repo);
const fixture = (f) => new URL(`./fixtures/${f}`, import.meta.url).pathname;
fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ antigravityPath: fixture('fake-agy.mjs'), codexPath: fixture('fake-codex.mjs') }));
Object.assign(process.env, { WEBAITEX_CONFIG_DIR: cfg, FAKE_AGY_DIR: path.join(tmp, 'agy'), FAKE_CODEX_DIR: path.join(tmp, 'codex'), FAKE_CODEX_SCRIPT: path.join(tmp, 'codex-script.json'), CODEX_HOME: path.join(tmp, 'codex-home'), CLAUDE_CONFIG_DIR: path.join(tmp, 'claude') });
fs.mkdirSync(process.env.FAKE_CODEX_DIR);
const agy = await import('../server/agents/antigravity.js');
const { mergeSent, recordSent, readSent } = await import('../server/agents/agysent.js');
const codex = await import('../server/agents/codex.js');
const claude = await import('../server/agents/claude.js');
const { copyTimes, readTimes } = await import('../server/agents/turntimes.js');
const { addTook, whileRunning, msOf } = await import('../shared/chattimes.js');
const { newTurn, addToTurn, turnSnapshot } = await import('../shared/liveturn.js');

const live = [];
test.after(async () => { for (const s of live) s.close(); await agy.shared.stop(); await codex.codexServer.stop(); fs.rmSync(tmp, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (t) => [{ type: 'text', text: t }];
/** Collects a session's events; until(type): the next one of a kind. */
function watch(s) {
  live.push(s);
  const seen = [];
  s.on('event', (ev) => seen.push(ev));
  return { seen, until: async (type, n = 1) => { for (let i = 0; i < 200; i += 1) { const x = seen.filter((e) => e.type === type); if (x.length >= n) return x[n - 1]; await sleep(50); } throw new Error(`no ${type}`); } };
}
const near = (a, b, ms, what) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= ms, `${what}: ${a} and ${b}`);
const user = (at, extra = {}) => ({ role: 'user', at, ...extra });
const reply = (doneAt, kind = 'assistant') => ({ role: 'assistant', items: [{ kind, status: 'completed' }], doneAt });

test('the last reply of a turn that shows has the time since the prompt; a message sent into it starts no turn', () => {
  const took = (list) => addTook(list).map((m) => m.took);
  assert.deepEqual(took([user(1000), reply(2000), reply(5000), user(9000), reply(9500)]), [undefined, undefined, 4000, undefined, 500]);
  assert.deepEqual(took([user(1000), reply(2000), user(3000, { steered: 'active' }), reply(7000)]), [undefined, undefined, undefined, 6000]);
  assert.deepEqual(took([user(1000), reply(2000), reply(5000, 'tool')]), [undefined, 1000, undefined], 'a finished tool alone has no bubble');
  assert.deepEqual(took([user(null), reply(2000), user(3000), reply(null)]), [undefined, undefined, undefined, undefined], 'an unknown time gives none');
  assert.equal(msOf('2026-12-30T10:00:00Z'), Date.parse('2026-12-30T10:00:00Z'));
  assert.equal(msOf('yesterday'), null);
  // Read during a turn: its last reply is not finished, the replies before it are; earlier turns stay as they are.
  const m = { ...reply(5000), took: 4000 };
  assert.deepEqual([whileRunning(m, 1000, true).doneAt, whileRunning(m, 1000, true).took], [undefined, undefined]);
  assert.deepEqual([whileRunning(m, 1000, false).doneAt, whileRunning(m, 1000, false).took], [5000, undefined]);
  assert.equal(whileRunning(m, 6000, true), m);
});

test('the running turn: replies end at a message sent into them and at the end of the turn; a goal\'s next turn has no prompt', () => {
  const t = newTurn({ id: 't', parts: text('go'), at: 1000 });
  addToTurn(t, { type: 'text_delta', itemId: 'a', text: 'A' });
  t.messages[1].workAt = 4000;
  const steer = { type: 'user_message', text: 'also', mode: 'active', at: 5000 };
  addToTurn(t, steer);
  assert.equal(steer.doneAt, 4000);
  addToTurn(t, { type: 'text_delta', itemId: 'b', text: 'B' });
  const end = { type: 'turn_completed', at: 9000, continues: true };
  addToTurn(t, end);
  assert.deepEqual([end.doneAt, end.took], [9000, 8000]);
  addToTurn(t, { type: 'text_delta', itemId: 'c', text: 'C' });
  assert.equal(turnSnapshot(t).messages.at(-1).doneAt, undefined, 'still being written');
  const next = { type: 'turn_completed', at: 12000 };
  addToTurn(t, next);
  assert.deepEqual([next.doneAt, next.took], [12000, undefined]);
  assert.deepEqual(turnSnapshot(t).messages.map((m) => [m.role, m.at || m.doneAt, m.took]), [['user', 1000, undefined], ['assistant', 4000, undefined], ['user', 5000, undefined], ['assistant', 9000, 8000], ['assistant', 12000, undefined]]);
});

test('Claude Code: a reply ends with its last block, a stopped one when it was stopped; its own notices start a turn without a prompt', async () => {
  const cwd = '/tmp/some/repo';
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', claude.projectSlug(cwd));
  fs.mkdirSync(dir, { recursive: true });
  let n = 0;
  const at = (s) => new Date(Date.UTC(2026, 11, 30, 10, 0, s)).toISOString();
  const line = (type, s, body) => { n += 1; return JSON.stringify({ type, uuid: `u${n}`, parentUuid: n > 1 ? `u${n - 1}` : null, cwd, sessionId: 's', timestamp: at(s), ...body }); };
  const say = (s, id, content) => line('assistant', s, { message: { id, role: 'assistant', model: 'claude', content: [content] } });
  const ask = (s, content) => line('user', s, { message: { role: 'user', content } });
  const words = (t) => ({ type: 'text', text: t });
  const call = { type: 'tool_use', id: 't1', name: 'Bash', input: {} };
  fs.writeFileSync(path.join(dir, 'times-0001.jsonl'), [
    ask(0, 'First'), say(3, 'm1', { type: 'thinking', thinking: 'hm' }), say(5, 'm1', words('Let me see.')), say(6, 'm1', call),
    ask(9, [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }]),
    line('attachment', 10, { attachment: { type: 'queued_command', prompt: 'Also this', commandMode: 'prompt', timestamp: at(8) } }),
    say(20, 'm2', words('Done.')),
    ask(60, 'Second'), say(65, 'm3', words('I start')), say(66, 'm3', { ...call, id: 't2' }), say(68, 'm4', { ...call, id: 't3' }), ask(75, [words('[Request interrupted by user for tool use]')]),
    ask(100, 'Third'), say(102, 'm5', words('In the background.')),
    ask(500, '<task-notification>done</task-notification>'), say(503, 'm6', words('It finished.')),
  ].join('\n'));
  const { messages } = await claude.readSession('times-0001');
  const s = (v) => (v == null ? null : (msOf(v) - Date.parse(at(0))) / 1000);
  assert.deepEqual(messages.map((m) => (m.role === 'user' ? `${m.text} @${s(m.at)}` : [m.items.filter((i) => i.kind === 'assistant').map((i) => i.text).join(), s(m.doneAt), m.took == null ? null : m.took / 1000])), [
    'First @0', ['Let me see.', 6, null], 'Also this @8', ['Done.', 20, 20],
    'Second @60', ['I start', 75, 15], ['', 68, null], '[Request interrupted by user for tool use] @75',
    'Third @100', ['In the background.', 102, 2], ['It finished.', 503, null],
  ]);
});

test('Codex: sent, sent into a reply, finished and stopped are recorded and read again; a branch keeps them', async () => {
  const s = new codex.CodexSession({ repo, settings: {} });
  const w = watch(s);
  fs.writeFileSync(process.env.FAKE_CODEX_SCRIPT, JSON.stringify([{ text: 'one two three four five six seven eight nine ten', pause: 150 }, { text: 'a b c d e f g h i j k l m n', pause: 150 }]));
  const t0 = Date.now() - 40_000; // (sent earlier than the turn starts: the message's own time counts)
  await s.send(text('Count'), { at: t0 });
  await w.until('text_delta', 3);
  await s.steer(text('And then'), 'c1');
  const steer = await w.until('user_message');
  const end = await w.until('turn_completed');
  near(steer.at, Date.now(), 3000, 'the message sent into the reply');
  assert.ok(steer.doneAt < steer.at && steer.doneAt > t0, 'the reply before it ended with its last words');
  const { messages } = await codex.readSession(s.sessionId);
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant']);
  assert.equal(messages[0].at, t0);
  near(messages[1].doneAt, steer.at, 400, 'the reply before the message');
  assert.equal(messages[1].took, undefined);
  assert.equal(messages[2].at, steer.at);
  assert.deepEqual([messages[3].doneAt, messages[3].took], [end.at, end.at - t0]);
  // Stopped: when it stopped.
  await s.send(text('Letters'));
  await w.until('text_delta', 15);
  await s.stop();
  const stopped = await w.until('turn_completed', 2);
  assert.equal(stopped.status, 'interrupted');
  const later = (await codex.readSession(s.sessionId)).messages;
  assert.equal(later.at(-1).doneAt, stopped.at);
  // A branch has the same.
  copyTimes(s.sessionId, 'branch-1');
  assert.deepEqual(readTimes('branch-1'), readTimes(s.sessionId));
  assert.equal(readTimes(s.sessionId).length, 2);
});

test('Codex: turns that did not run here have the times Codex gives, and otherwise none', async () => {
  const turn = (id, extra, items) => ({ id, status: 'completed', items, ...extra });
  const u = (t) => ({ type: 'userMessage', id: `u${t}`, content: text(t) });
  const a = (t) => ({ type: 'agentMessage', id: `a${t}`, text: t });
  fs.writeFileSync(path.join(process.env.FAKE_CODEX_DIR, 'old.json'), JSON.stringify({ id: 'old', cwd: repo, createdAt: 1, updatedAt: 1, turns: [
    turn('t1', { startedAt: 1000, completedAt: 1090 }, [u('one'), a('1')]),
    turn('t2', { startedAt: 2000 }, [u('two'), a('2'), u('more'), a('3')]),
    turn('t3', { startedAt: 3000, completedAt: null, status: 'inProgress' }, [u('three'), a('4')]),
    turn('t4', {}, [u('four'), a('5')]),
  ] }));
  const { messages } = await codex.readSession('old');
  assert.deepEqual(messages.map((m) => (m.role === 'user' ? m.at : [m.doneAt, m.took])), [1000e3, [1090e3, 90e3], 2000e3, [undefined, undefined], null, [undefined, undefined], 3000e3, [undefined, undefined], null, [undefined, undefined]]);
});

test('Antigravity: prompts and replies get the recorded times, read again by a fresh process; without records none', async () => {
  const s = new agy.AntigravitySession({ repo, settings: {} });
  const w = watch(s);
  const t0 = Date.now() - 40_000;
  await s.send(text('hello'), { at: t0 });
  const one = await w.until('turn_completed');
  await s.send(text('slow please'));
  await w.until('text_delta', 6);
  await s.steer(text('shorter'), 'c1');
  const steer = await w.until('user_message');
  const two = await w.until('turn_completed', 2);
  await s.send(text('slow again'));
  await w.until('text_delta', 60);
  await s.stop();
  const three = await w.until('turn_completed', 3);
  assert.equal(three.status, 'interrupted');
  const { messages } = await agy.readSession(s.sessionId, repo);
  assert.deepEqual(messages.map((m) => m.role), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
  assert.deepEqual([messages[0].at, messages[1].doneAt, messages[1].took], [t0, one.at, one.at - t0]);
  assert.deepEqual([messages[3].doneAt, messages[3].took], [steer.doneAt, undefined]);
  assert.deepEqual([messages[4].at, messages[4].steered], [steer.at, 'active']);
  assert.deepEqual([messages[5].doneAt, messages[5].took], [two.at, two.at - messages[2].at]);
  assert.equal(messages[7].doneAt, three.at);
  fs.rmSync(path.join(cfg, 'antigravity', 'sent', `${s.sessionId}.json`));
  const old = (await agy.readSession(s.sessionId, repo)).messages;
  assert.deepEqual(old.map((m) => m.at || m.doneAt || m.took), old.map(() => undefined));
});

test('Antigravity: a record is not given to a message it may not belong to', async () => {
  const history = (...list) => list.map((t, i) => (i % 2 ? { id: `a${i}`, role: 'assistant', items: [{ id: `t${i}`, kind: 'assistant', text: t }] } : { id: `u${i}`, role: 'user', parts: text(t), text: t }));
  const rec = (t, at, extra) => { recordSent(`r-${at}`, text(t), { at }); return { ...readSent(`r-${at}`).at(-1), ...extra }; };
  const at = (list) => list.map((m) => m.at || m.doneAt || null);
  // "continue" sent once here and once in a terminal: only the reply tells which.
  const h = () => history('continue', 'First answer', 'continue', 'Second answer');
  assert.deepEqual(at(mergeSent('x', h(), [rec('continue', 100, { done: 200 })])), [null, null, null, null]);
  assert.deepEqual(at(mergeSent('x', h(), [rec('continue', 100, { done: 200, reply: { text: 'First answer' } })])), [100, 200, null, null]);
  assert.deepEqual(at(mergeSent('x', h(), [rec('continue', 100, { done: 200 }), rec('continue', 300, { done: 400 })])), [100, 200, 300, 400]);
  // Refused: not in the history.
  assert.deepEqual(at(mergeSent('x', history('continue', 'Later, in a terminal'), [rec('continue', 100, { dropped: true })])), [null, null]);
});
