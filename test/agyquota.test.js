// Antigravity out of quota (update37): the reset time from the warning, the
// turn that ends with it, and the server's queue holding until a minute after
// the reset, against the fake CLI, a fake Telegram and a clock that is moved.
import './fixtures/pageaddress.mjs';
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-agy.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-agyquota-'));
const cfg0 = path.join(tmp, 'unit-config');
fs.mkdirSync(cfg0);
fs.writeFileSync(path.join(cfg0, 'config.json'), JSON.stringify({ antigravityPath: FAKE }));
process.env.WEBAITEX_CONFIG_DIR = cfg0;
process.env.FAKE_AGY_DIR = path.join(tmp, 'agy');
process.env.FAKE_AGY_LIMITS = path.join(tmp, 'unit.limits.json');

const { agyLimitError, agyLimitText, durationMs } = await import('../server/agents/ratelimit.js');
const { holdStart, CONTINUE_TEXT } = await import('../shared/holdtime.js');
const { createQueues } = await import('../server/agentqueue.js');
const agy = await import('../server/agents/antigravity.js');

const children = new Set();
const sessions = [];
after(async () => {
  for (const s of sessions) s.close();
  await agy.shared.stop();
  for (const c of children) c.kill('SIGKILL');
  fs.rmSync(tmp, { recursive: true, force: true });
});
const until = async (fn, ms, what) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

const WARN = 'Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 163h53m53s.';
const AT = 1_765_000_000_000;

test('163h53m53s is 590033 s from the warning; an explicit time in the data wins; without either no reset time', () => {
  assert.equal(durationMs('163h53m53s'), 590_033_000);
  assert.equal(durationMs('2d 4h'), 187_200_000);
  assert.equal(durationMs('45m'), 2_700_000);
  assert.equal(durationMs('soon'), null);
  assert.deepEqual(agyLimitError({ message: `RESOURCE_EXHAUSTED (code 429): ${WARN}` }, AT), { resetAt: AT + 590_033_000, type: null });
  assert.equal(holdStart(AT + 590_033_000), AT + 590_093_000);
  const iso = '2026-12-30T10:00:00Z';
  for (const data of [{ quota_reset_time: iso }, { details: [{ metadata: { quotaResetTimeStamp: iso } }] }, { resetsAt: Date.parse(iso) / 1000 }, { resetTime: { seconds: Date.parse(iso) / 1000 } }]) assert.equal(agyLimitError({ message: WARN, data }, AT).resetAt, Date.parse(iso), JSON.stringify(data));
  assert.deepEqual(agyLimitError({ message: 'Internal error', data: 'Individual quota reached.' }, AT), { resetAt: null, type: null });
  assert.equal(agyLimitError({ message: 'Antigravity exited (1)' }, AT), null);
});

test('the warning in a reply: alone, after prose, repeated; a quotation, a code block and a pasted warning are only text', () => {
  const limit = { resetAt: AT + 590_033_000, type: null };
  const at = { at: AT };
  assert.deepEqual(agyLimitText(`⚠ ${WARN}`, at), { limit, rest: '' });
  assert.deepEqual(agyLimitText(WARN, at), { limit, rest: '' });
  assert.deepEqual(agyLimitText(`Two files done.\n\n⚠️ ${WARN}\n`, at), { limit, rest: 'Two files done.' });
  assert.deepEqual(agyLimitText(`Two files done.⚠ ${WARN}`, at), { limit, rest: 'Two files done.' });
  assert.deepEqual(agyLimitText(`Done.\n⚠ ${WARN}\n⚠ ${WARN}`, at), { limit, rest: 'Done.' });
  assert.deepEqual(agyLimitText('⚠ Individual quota reached.', at), { limit: { resetAt: null, type: null }, rest: '' });
  for (const s of [`> ⚠ ${WARN}`, `It said "⚠ ${WARN}"`, `It said: \`⚠ ${WARN}\``, `\`\`\`\n⚠ ${WARN}\n\`\`\``, `\`\`\`\n⚠ ${WARN}`, `⚠ ${WARN}\n\nThat means you must wait.`, 'The quota reached its peak.', '']) assert.equal(agyLimitText(s, at), null, s);
  assert.equal(agyLimitText(`You wrote:\n⚠ ${WARN}`, { at: AT, asked: `What is this?\n⚠ ${WARN}` }), null);
});

/** One turn of a session on the fake CLI: its events. */
async function turn(s, text) {
  const evs = [];
  const on = (ev) => evs.push(ev);
  s.on('event', on);
  await s.send([{ type: 'text', text }]);
  await until(() => evs.some((e) => e.type === 'turn_completed'), 8000, 'the turn');
  s.off('event', on);
  return evs;
}

test('a turn that runs out of quota: refused at the start, mid-turn, as text after prose, in pieces, alone; reading the history again reports nothing', async () => {
  const repo = path.join(tmp, 'unit');
  fs.mkdirSync(repo);
  const s = new agy.AntigravitySession({ repo, settings: {} });
  sessions.push(s);
  for (const [limit, didWork] of [['before', false], ['after', true], ['text', true], ['pieces', true], ['only', false]]) {
    fs.writeFileSync(process.env.FAKE_AGY_LIMITS, JSON.stringify([{ limit, in: '163h53m53s' }]));
    const t0 = Date.now();
    const end = (await turn(s, `try ${limit}`)).find((e) => e.type === 'turn_completed');
    assert.equal(end.status, 'failed', limit);
    assert.equal(end.didWork, didWork, limit);
    assert.ok(end.limit && end.limit.resetAt >= t0 + 590_033_000 && end.limit.resetAt <= Date.now() + 590_033_000, `${limit}: ${JSON.stringify(end.limit)}`);
  }
  fs.writeFileSync(process.env.FAKE_AGY_LIMITS, JSON.stringify([{ limit: 'before' }]));
  assert.deepEqual((await turn(s, 'no time')).find((e) => e.type === 'turn_completed').limit, { resetAt: null, type: null });
  assert.equal((await turn(s, 'normal')).find((e) => e.type === 'turn_completed').limit, null);
  // Another process: the replayed warnings are history, and the next turn is a normal one.
  const again = new agy.AntigravitySession({ repo, sessionId: s.sessionId, settings: {} });
  sessions.push(again);
  const h = await agy.readSession(s.sessionId, repo);
  assert.ok(JSON.stringify(h.messages).includes('Resets in 163h53m53s'));
  const evs = await turn(again, 'after reading it again');
  assert.deepEqual(evs.filter((e) => e.limit), []);
  assert.equal(evs.find((e) => e.type === 'turn_completed').status, 'completed');
});

test('one notice per quota window: a reset that moved by a moment is the same limit, also after a restart', () => {
  const agents = new EventEmitter();
  agents.find = () => null;
  const notices = [];
  const make = () => createQueues({ agents, file: path.join(tmp, 'notices.json'), sendItem: async () => ({}), notify: (type, ev) => notices.push([type, ev.sessionId]) });
  const reset = Date.now() + 590_033_000;
  const end = (sid, resetAt) => agents.emit('taskEnd', { agent: 'antigravity', repo: tmp, sessionId: sid, task: { id: `t-${sid}` }, status: 'failed', limit: { resetAt, type: null }, didWork: true });
  const q = make();
  end('a', reset);
  end('b', reset + 1400);
  assert.deepEqual(notices, [['limitHit', 'a']]);
  q.shutdown();
  agents.removeAllListeners();
  const q2 = make();
  q2.load();
  assert.equal(q2.get('antigravity:a').hold.until, holdStart(reset), 'the deadline is kept');
  end('c', reset - 900);
  assert.equal(notices.length, 1);
  end('d', reset + 7 * 86_400_000);
  assert.equal(notices.length, 2, 'the next window');
  q2.shutdown();
});

test('server: held with its image and queue, across a restart, no browser; a minute after the reset it goes on in the same conversation; Telegram says so once', async () => {
  const got = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => { try { got.push(JSON.parse(b).text); } catch { /* ignore */ } res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true,"result":{}}'); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  after(() => srv.close());
  const cfg = path.join(tmp, 'cfg');
  const repo = path.join(tmp, 'thesis');
  fs.mkdirSync(cfg); fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ antigravityPath: FAKE, sandbox: 'off', notifications: { telegram: { token: 'TOKEN', chatId: '42', enabled: true }, linkBase: 'https://example.org', events: { longTask: { telegram: true, popup: true, smtp: false, thresholdMin: 60 } } } }));
  const log = path.join(tmp, 'server.log');
  const limits = path.join(tmp, 'server.limits.json');
  fs.writeFileSync(limits, JSON.stringify([{ limit: 'before', in: '163h53m53s' }]));
  const env = { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '', WEBAITEX_TELEGRAM_API: `http://127.0.0.1:${srv.address().port}`, FAKE_AGY_DIR: path.join(tmp, 'agy-server'), FAKE_AGY_LOG: log, FAKE_AGY_LIMITS: limits };
  const start = () => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', '0'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    children.add(child);
    child.on('exit', () => children.delete(child));
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const on = (d) => { out += d; const m = /listening on (http:\/\/[^\s]+)/.exec(out); if (m) { clearTimeout(timer); resolve({ child, base: m[1] }); } };
    child.stdout.on('data', on); child.stderr.on('data', on);
  });
  const stop = async (s) => { const gone = new Promise((r) => s.child.once('exit', r)); s.child.kill('SIGTERM'); await gone; };
  let s = await start();
  const post = (p, body) => fetch(`${s.base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: s.base }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${p}: ${r.status} ${j.error || ''}`); return j; });
  const queues = async () => (await fetch(`${s.base}/api/agents/queues?repo=${encodeURIComponent(repo)}`).then((r) => r.json())).queues;
  const prompts = () => fs.readFileSync(log, 'utf8').split('\n').filter((l) => l.includes('session/prompt')).map((l) => JSON.parse(JSON.parse(l).in).params);
  await post('/api/repo/open', { repo });
  const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  const el = (n) => `0000000${n}-0000-4000-8000-000000000000`;
  const store = { v: 2, order: [el(1)], active: el(1), drafts: { [el(1)]: { members: [{ uuid: el(2), type: 'prompt' }, { uuid: el(3), type: 'image' }] } }, elements: { [el(2)]: { type: 'prompt', text: 'Check this figure' }, [el(3)]: { type: 'image', name: 'a.png', mime: 'image/png', ext: 'png' } } };
  fs.mkdirSync(path.join(repo, '.webaitex-local', 'attachments'), { recursive: true });
  fs.writeFileSync(path.join(repo, '.webaitex-local', 'attachments', `${el(3)}.png`), Buffer.from(PNG, 'base64'));
  await fetch(`${s.base}/api/repo/workspace`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: s.base }, body: JSON.stringify({ repo, workspace: { draftStore: store } }) });
  const t0 = Date.now();
  await post('/api/agents/send', { agent: 'antigravity', repo, draftId: el(1), settings: {}, clientTaskId: 'task-q' });
  const held = await until(async () => (await queues()).find((c) => c.hold), 10000, 'the hold');
  assert.equal(held.items[0].kind, 'resend');
  assert.ok(Math.abs(held.hold.until - (t0 + 590_033_000 + 60_000)) < 8000, 'the reset plus a minute');
  await until(() => got.length, 5000, 'the notice');
  assert.match(got[0], /Antigravity reached its usage limit in thesis\./);
  assert.match(got[0], /The queue sends at .+ \(in 6 d 19 h\)|The queue sends at .+ \(in 6 d 20 h\)/);
  assert.match(got[0], /Open: https:\/\/example\.org\/.*antigravity/);
  // A restart keeps the deadline; opening the conversation neither sends nor notifies.
  await stop(s);
  s = await start();
  await post('/api/repo/open', { repo });
  assert.equal((await until(async () => (await queues())[0], 5000, 'the kept queue')).hold.until, held.hold.until);
  await fetch(`${s.base}/api/agents/session?agent=antigravity&repo=${encodeURIComponent(repo)}&id=${encodeURIComponent(held.sessionId)}`);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(prompts().length, 1);
  assert.equal(got.length, 1);
  // The clock reaches the start: the saved deadline moves to two seconds from now, and the next turn stops mid-work.
  await stop(s);
  const file = path.join(cfg, 'queues.json');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  for (const c of Object.values(saved.conversations)) { c.hold.until = Date.now() + 2000; c.hold.resetAt = c.hold.until - 60_000; }
  fs.writeFileSync(file, JSON.stringify(saved));
  fs.writeFileSync(limits, JSON.stringify([{ limit: 'after', at: new Date(Date.now() - 56_000).toISOString(), in: '99h' }]));
  s = await start();
  await until(() => prompts().length === 3, 20000, 'the message and its continuation');
  const all = prompts();
  assert.deepEqual([...new Set(all.map((p) => p.sessionId))], [held.sessionId], 'the same conversation');
  const words = (p) => p.prompt.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
  assert.match(words(all[1]), /Check this figure/);
  assert.equal(all[1].prompt.filter((b) => b.type === 'image' && b.data === PNG).length, 1, 'with its image');
  assert.equal(words(all[2]), CONTINUE_TEXT);
  await until(() => got.some((m) => /finished the held queue/.test(m)), 8000, 'the finish notice');
  assert.equal(got.filter((m) => /has reset: the held queue in thesis is being sent/.test(m)).length >= 1, true);
  await until(async () => !(await queues()).length || !(await queues())[0].hold, 5000, 'the hold to end');
  await stop(s);
});
