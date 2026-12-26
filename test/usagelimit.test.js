// Usage limits and the server's message queue: the reset time from the
// agents' structured data, the absolute start time, what is queued after a
// limit, sending with every browser closed, a restart, repeated refusals,
// Force send now, and the notices. A real server (local mode) runs the fake
// Claude Code (test/fixtures/fake-claude.mjs) and a fake Telegram Bot API.
// Run with `npm test`.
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
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-claude.mjs');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-limit-'));
process.env.WEBAITEX_CONFIG_DIR = path.join(tmp, 'unit-config');
fs.mkdirSync(process.env.WEBAITEX_CONFIG_DIR);
const children = new Set();
after(() => {
  for (const c of children) c.kill('SIGKILL');
  fs.rmSync(tmp, { recursive: true, force: true });
});

const { claudeLimit, claudeResultLimit, codexReset, codexLimitError } = await import('../server/agents/ratelimit.js');
const { holdStart, clockTime, noticeTime, durationUntil, CONTINUE_TEXT, START_DELAY_MS } = await import('../shared/holdtime.js');
const { createQueues } = await import('../server/agentqueue.js');
const { messageText, EVENT_DEFAULTS, EVENT_TYPES } = await import('../server/notify.js');

const until = async (fn, ms = 15000, what = 'condition') => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 60));
  }
};

// ---------------------------------------------------------------------------
// Structured limit data, absolute times.

test('the reset time comes from rate_limit_event / rate_limits, never from the message text', () => {
  assert.deepEqual(claudeLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: 1765000000, rateLimitType: 'five_hour' } }), { resetAt: 1765000000000, type: 'five_hour' });
  assert.equal(claudeLimit({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: 1765000000 } }), null);
  // A limit in text only: a limit without a time (nothing is held).
  assert.deepEqual(claudeResultLimit({ is_error: true, result: "You've hit your limit · resets 11:50pm" }), { resetAt: null, type: null });
  assert.equal(claudeResultLimit({ is_error: false, result: 'fine' }), null);
  const now = 1765000000000;
  const snap = { primary: { used_percent: 100, window_minutes: 300, resets_at: 1765003600 }, secondary: { used_percent: 40, window_minutes: 10080, resets_at: 1765500000 } };
  assert.deepEqual(codexReset({ rate_limits: snap }, now), { resetAt: 1765003600000, type: 'five_hour' });
  assert.deepEqual(codexReset({ rateLimits: { primary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: 1765600000 } } }, now), { resetAt: 1765600000000, type: 'weekly' });
  assert.equal(codexReset({ rate_limits: {} }, now), null);
  assert.equal(codexLimitError({ message: 'x', codexErrorInfo: 'usageLimitExceeded' }), true);
  assert.equal(codexLimitError({ message: "You've hit your usage limit." }), true);
  assert.equal(codexLimitError({ message: 'network error' }), false);
});

test('the start time is an absolute instant; each time zone only displays it', () => {
  const reset = Date.UTC(2026, 11, 5, 23, 50);
  const at = holdStart(reset);
  assert.equal(at, reset + START_DELAY_MS);
  assert.equal(holdStart(null), null);
  const now = Date.UTC(2026, 11, 5, 20, 31);
  assert.equal(clockTime(at, { now, timeZone: 'UTC' }), '11:51 PM');
  assert.equal(clockTime(at, { now, timeZone: 'America/New_York' }), '6:51 PM');
  // Another day there: with the date.
  assert.equal(clockTime(at, { now, timeZone: 'Europe/Berlin' }), 'Sun, Dec 6, 12:51 AM');
  assert.equal(durationUntil(at, now), '3 h 20 min');
  assert.equal(noticeTime(at, { now, timeZone: 'UTC' }), '11:51 PM (in 3 h 20 min)');
  // The process's own zone (TZ) plays no part in the instant.
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', `import('${path.join(ROOT, 'shared/holdtime.js')}').then((h) => process.stdout.write(String(h.holdStart(${reset}))))`], { env: { ...process.env, TZ: 'Pacific/Auckland' } }).toString();
  assert.equal(Number(out), at);
});

test('Usage limit is a notification event, Telegram on by default; every notice names agent, repository, conversation and time', () => {
  assert.ok(EVENT_TYPES.includes('usageLimit'));
  assert.equal(EVENT_DEFAULTS.usageLimit.telegram, true);
  const ev = { agent: 'claude', repoName: 'paper', title: 'Fix the proof', until: Date.now() + 3 * 3600_000 + 20 * 60_000 + 1000, timeZone: 'UTC', first: 'Please continue', limitType: 'five_hour', repo: '/x/paper', sessionId: 's1' };
  const hit = messageText('limitHit', ev);
  assert.match(hit, /Claude reached its 5-hour limit in paper\./, 'the model\'s name (as the web app shows it)');
  assert.match(hit, /The queue sends at .+ \(in 3 h 2\d min\)\./);
  assert.match(hit, /Conversation: Fix the proof/);
  assert.match(hit, /Next message: Please continue/);
  assert.match(messageText('queuePaused', { ...ev, rejections: 3 }), /refused the queued message 3 times in a row in paper: the queue is paused/);
  assert.match(messageText('queueStarted', ev), /usage limit has reset/);
  assert.match(messageText('queueFinished', ev), /finished the held queue in paper/);
});

// ---------------------------------------------------------------------------
// The queue manager with a stand-in agent service.

function fakeAgents() {
  const a = new EventEmitter();
  a.live = new Map();
  a.find = (agent, sid) => a.live.get(`${agent}:${sid}`) || null;
  return a;
}

test('queue manager: continuation vs. the message again, at the head; one per turn; × leaves nothing to send', async () => {
  const agents = fakeAgents();
  const sent = [];
  const notices = [];
  const q = createQueues({
    agents, file: path.join(tmp, 'q1.json'), startDelayMs: 10,
    sendItem: async (conv, item) => { sent.push(item); agents.live.set(`${conv.agent}:${conv.sessionId}`, { session: { running: true } }); return { task: { id: item.id }, sessionId: conv.sessionId }; },
    notify: (type, ev) => notices.push({ type, ev }),
  });
  const repo = path.join(tmp, 'r1');
  fs.mkdirSync(repo);
  const end = (task, extra = {}) => { agents.live.delete('claude:s1'); agents.emit('taskEnd', { agent: 'claude', repo, sessionId: 's1', task, status: 'failed', ...extra }); };
  // A running turn: two messages queue behind it.
  agents.live.set('claude:s1', { session: { running: true } });
  q.add({ agent: 'claude', sessionId: 's1', repo, item: { draftId: '11111111-1111-4111-8111-111111111111', text: 'first queued' } });
  q.add({ agent: 'claude', sessionId: 's1', repo, item: { draftId: '22222222-2222-4222-8222-222222222222', text: 'second queued' } });
  // The turn did work, then hit the limit (reset far away): the continuation goes to the head.
  const input = [{ type: 'text', text: 'original' }];
  const task = { id: 't1' };
  Object.defineProperty(task, 'input', { value: input });
  end(task, { limit: { resetAt: Date.now() + 3600_000, type: 'five_hour' }, didWork: true });
  let c = q.get('claude:s1');
  assert.deepEqual(c.items.map((i) => i.text), [CONTINUE_TEXT, 'first queued', 'second queued']);
  assert.equal(c.hold.phase, 'waiting');
  assert.equal(c.hold.until, holdStart(c.hold.resetAt));
  assert.deepEqual(notices.map((n) => n.type), ['limitHit']);
  assert.equal(notices[0].ev.first, CONTINUE_TEXT.split('\n')[0]);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(sent.length, 0, 'held: nothing is sent before the start time');
  // × on every message: nothing to send at the start time.
  for (const it of c.items) q.remove('claude:s1', it.id);
  assert.equal(q.get('claude:s1').items.length, 0);
  q.shutdown();
  // Refused before doing anything: the original message again.
  const q2 = createQueues({ agents, file: path.join(tmp, 'q2.json'), sendItem: async () => ({}), notify: () => {} });
  const t2 = { id: 't2' };
  Object.defineProperty(t2, 'input', { value: input });
  agents.emit('taskEnd', { agent: 'claude', repo, sessionId: 's2', task: t2, status: 'failed', limit: { resetAt: Date.now() + 3600_000 }, didWork: false });
  c = q2.get('claude:s2');
  assert.equal(c.items[0].kind, 'resend');
  assert.equal(c.items[0].text, 'original');
  // No reset time: nothing is held.
  agents.emit('taskEnd', { agent: 'claude', repo, sessionId: 's3', task: { id: 't3' }, status: 'failed', limit: { resetAt: null }, didWork: true });
  assert.equal(q2.get('claude:s3'), null);
  q2.shutdown();
});

/** A queue manager on a clock that can be moved: { q, agents, notices, shift(ms), at(ms), limitEnd, refuse }. */
function heldQueues(name) {
  const agents = fakeAgents();
  let offset = 0;
  const now = () => Date.now() + offset;
  const notices = [];
  const q = createQueues({
    agents, file: path.join(tmp, `${name}.json`), now, startDelayMs: 10,
    sendItem: async (conv, item) => ({ task: { id: `task-${item.id}` }, sessionId: conv.sessionId }),
    notify: (type, ev) => notices.push({ type, ev }),
  });
  const repo = path.join(tmp, name);
  fs.mkdirSync(repo, { recursive: true });
  const end = (sid, taskId, limit, didWork = false) => {
    const task = { id: taskId };
    Object.defineProperty(task, 'input', { value: [{ type: 'text', text: `message of ${sid}` }] });
    agents.emit('taskEnd', { agent: 'claude', repo, sessionId: sid, task, status: 'failed', limit, didWork });
  };
  return {
    q, notices, repo, now,
    /** Move the clock so that `at` (ms, on this clock) is `ms` from now. */
    at(instant, ms = 0) { offset = instant - Date.now() - ms; },
    limitEnd: (sid, resetAt, didWork = false) => end(sid, `t-${sid}-${Math.random()}`, { resetAt, type: 'five_hour' }, didWork),
    noResetEnd: (sid) => end(sid, `t-${sid}-${Math.random()}`, { resetAt: null, type: null }, true),
    /** The time came: the head goes out (not forced) and is refused again with a new reset. */
    async refuse(sid, resetAt) {
      const c = q.get(`claude:${sid}`);
      this.at(c.hold.until, -1);
      const head = c.items[0];
      assert.ok(await q.drain(`claude:${sid}`), 'sent');
      end(sid, `task-${head.id}`, { resetAt, type: 'five_hour' }, false);
    },
  };
}

test('× on the last held message: still limited until the reset, then the hold ends quietly (no Queue started)', async () => {
  const h = heldQueues('q-empty');
  h.limitEnd('e1', Date.now() + 600_000);
  let c = h.q.get('claude:e1');
  // A short way before the time, × on the only message.
  h.at(c.hold.until, 80);
  h.q.remove('claude:e1', c.items[0].id);
  c = h.q.get('claude:e1');
  assert.equal(c.items.length, 0);
  assert.equal(c.hold.phase, 'waiting', 'the agent is still limited');
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(h.q.get('claude:e1').hold, null, 'over at its time');
  assert.deepEqual(h.notices.map((n) => n.type), ['limitHit']);
  h.q.shutdown();
});

test('emptying a paused queue unpauses it and resets its rejections; it ends at its time, or at once when that has passed', async () => {
  const h = heldQueues('q-paused');
  let reset = Date.now() + 600_000;
  h.limitEnd('p1', reset);
  for (let i = 0; i < 3; i++) { reset += 600_000; await h.refuse('p1', reset); }
  let c = h.q.get('claude:p1');
  assert.equal(c.hold.paused, true);
  assert.equal(c.hold.rejections, 3);
  assert.ok(h.notices.some((n) => n.type === 'queuePaused'));
  // Before its time: × unpauses, resets the rejections, and it ends at `until`.
  h.at(c.hold.until, 80);
  h.q.remove('claude:p1', c.items[0].id);
  c = h.q.get('claude:p1');
  assert.deepEqual([c.hold.paused, c.hold.rejections, c.hold.phase], [false, 0, 'waiting']);
  await new Promise((r) => setTimeout(r, 250));
  assert.equal(h.q.get('claude:p1').hold, null);
  // Paused again, emptied after its time: over at once.
  h.at(Date.now());
  reset = Date.now() + 600_000;
  h.limitEnd('p2', reset);
  for (let i = 0; i < 3; i++) { reset += 600_000; await h.refuse('p2', reset); }
  c = h.q.get('claude:p2');
  assert.equal(c.hold.paused, true);
  const started = h.notices.filter((n) => n.type === 'queueStarted').length;
  h.at(c.hold.until, -1000);
  h.q.remove('claude:p2', c.items[0].id);
  assert.equal(h.q.get('claude:p2').hold, null);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(h.notices.filter((n) => n.type === 'queueStarted').length, started, 'nothing started after emptying');
  h.q.shutdown();
});

test('limitHit: once per agent and reset across conversations; a new reset notifies again; no reset time at most once an hour', async () => {
  const h = heldQueues('q-notices');
  const reset = Date.now() + 600_000;
  h.limitEnd('n1', reset);
  h.limitEnd('n2', reset);
  assert.equal(h.notices.filter((n) => n.type === 'limitHit').length, 1, 'two conversations, one limit');
  assert.equal(h.notices[0].ev.sessionId, 'n1', 'named where it happened first');
  assert.ok(h.q.get('claude:n2').hold, 'the second conversation is held all the same');
  h.limitEnd('n3', reset + 3600_000);
  assert.equal(h.notices.filter((n) => n.type === 'limitHit').length, 2, 'another reset');
  // Without a reset time: one notice, then none for an hour.
  h.noResetEnd('x1');
  h.noResetEnd('x2');
  let noReset = h.notices.filter((n) => n.type === 'limitHit' && n.ev.until == null);
  assert.equal(noReset.length, 1);
  assert.equal(h.q.get('claude:x1'), null, 'nothing held');
  h.at(Date.now(), -3600_000);
  h.noResetEnd('x3');
  noReset = h.notices.filter((n) => n.type === 'limitHit' && n.ev.until == null);
  assert.equal(noReset.length, 2, 'an hour later');
  h.q.shutdown();
});

// ---------------------------------------------------------------------------
// A real server with the fake Claude Code.

/** A fake Telegram Bot API: the messages it received. */
async function fakeTelegram() {
  const got = [];
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => { try { got.push(JSON.parse(body).text); } catch { /* ignore */ } res.setHeader('Content-Type', 'application/json'); res.end('{"ok":true,"result":{}}'); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  after(() => srv.close());
  return { url: `http://127.0.0.1:${srv.address().port}`, got };
}

function startServer(cfg, env) {
  const child = spawn(process.execPath, [path.join(ROOT, 'bin', 'webaitex.js'), 'serve', '--local', '--port', String(env.PORT || 0)], {
    env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.add(child);
  child.on('exit', () => children.delete(child));
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const onData = (d) => { out += d; const m = /listening on (http:\/\/[^\s]+)/.exec(out); if (m) { clearTimeout(timer); resolve({ base: m[1], child, port: Number(new URL(m[1]).port) }); } };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
  });
}

const uuidOf = (n) => `${String(n).padStart(8, '0')}-0000-4000-8000-000000000000`;
/** A workspace with drafts holding these texts: their ids. */
/** A draft store; `from` numbers its ids (drafts already sent never come back, so a second store needs new ones). */
function drafts(texts, from = 0) {
  const store = { v: 2, order: [], active: null, drafts: {}, elements: {} };
  const ids = texts.map((text, i) => {
    const id = uuidOf(100 + from + i);
    const el = uuidOf(200 + from + i);
    store.order.push(id);
    store.drafts[id] = { members: [{ uuid: el, type: 'prompt' }] };
    store.elements[el] = { type: 'prompt', text };
    return id;
  });
  store.active = store.order[0];
  return { store, ids };
}

async function setup(name, { telegram, limits = [], extraConfig = {} } = {}) {
  const cfg = path.join(tmp, `cfg-${name}`);
  fs.mkdirSync(cfg, { recursive: true });
  const log = path.join(tmp, `${name}.log`);
  const limitFile = path.join(tmp, `${name}.limits.json`);
  fs.writeFileSync(limitFile, JSON.stringify(limits));
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({
    claudePath: FAKE, sandbox: 'off', predictNext: { claude: false, codex: false },
    notifications: { telegram: { token: 'TOKEN', chatId: '42', enabled: true }, linkBase: 'https://example.org', events: { longTask: { telegram: true, popup: true, smtp: false, thresholdMin: 60 } } },
    ...extraConfig,
  }));
  const repo = path.join(tmp, name);
  fs.mkdirSync(repo);
  execFileSync('git', ['init', '-q', repo]);
  const env = { FAKE_CLAUDE_LOG: log, FAKE_CLAUDE_LIMITS: limitFile, FAKE_CLAUDE_SESSION: 'cwd', WEBAITEX_TELEGRAM_API: telegram.url };
  const srv = await startServer(cfg, env);
  const ctx = { ...srv, cfg, env, repo, log, limitFile, sessionId: `fake-${name}` };
  ctx.post = (p, body) => fetch(`${ctx.base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: ctx.base }, body: JSON.stringify(body) }).then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(`${p}: ${r.status} ${j.error || ''}`); return j; });
  ctx.get = (p) => fetch(`${ctx.base}${p}`).then((r) => r.json());
  ctx.queues = async () => (await ctx.get(`/api/agents/queues?repo=${encodeURIComponent(repo)}`)).queues;
  ctx.conv = async () => (await ctx.queues()).find((c) => c.sessionId === ctx.sessionId) || null;
  ctx.sent = () => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.in && x.in.type === 'user').map((x) => x.in.message.content.map((p) => p.text || '').join('')); } catch { return []; } };
  ctx.setLimits = (list) => fs.writeFileSync(limitFile, JSON.stringify(list));
  ctx.idle = async () => until(async () => !(await ctx.get(`/api/agents/running?repo=${encodeURIComponent(repo)}`)).running.length, 15000, 'idle');
  await ctx.post('/api/repo/open', { repo });
  return ctx;
}
const nowSec = () => Math.floor(Date.now() / 1000);

test('server: refused before any work → the message again; queued messages go out one per turn after the reset, with no browser', async () => {
  const telegram = await fakeTelegram();
  // The reset was 54 s ago: the queue starts about 6 s from now.
  const ctx = await setup('before', { telegram, limits: [{ limit: 'before', resetsAt: nowSec() - 54 }] });
  const { store, ids } = drafts(['please summarize', 'second message', 'third message']);
  await ctx.post('/api/repo/workspace', { repo: ctx.repo, workspace: { draftStore: store } }).catch(() => {});
  await fetch(`${ctx.base}/api/repo/workspace`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ctx.base }, body: JSON.stringify({ repo: ctx.repo, workspace: { draftStore: store } }) });
  // Later sends hold: a long reset for the second turn's check below is not needed here.
  await ctx.post('/api/agents/send', { agent: 'claude', repo: ctx.repo, draftId: ids[0], settings: {}, clientTaskId: 'task-a' });
  const held = await until(async () => { const c = await ctx.conv(); return c && c.hold ? c : null; }, 15000, 'a hold');
  assert.equal(held.items[0].kind, 'resend');
  assert.equal(held.items[0].text, 'please summarize');
  // Send while limited: at the end of the queue.
  await ctx.post('/api/agents/queue', { action: 'add', agent: 'claude', repo: ctx.repo, sessionId: ctx.sessionId, draftId: ids[1], item: { text: 'second message' } });
  await ctx.post('/api/agents/queue', { action: 'add', agent: 'claude', repo: ctx.repo, sessionId: ctx.sessionId, draftId: ids[2], item: { text: 'third message' } });
  // Two devices see the same queue.
  const [a, b] = await Promise.all([ctx.conv(), ctx.conv()]);
  assert.deepEqual(a, b);
  // At the start time: one per turn, in order, not merged.
  await until(() => ctx.sent().length === 4, 20000, 'all sent');
  assert.deepEqual(ctx.sent(), ['please summarize', 'please summarize', 'second message', 'third message']);
  await ctx.idle();
  await until(async () => { const c = await ctx.conv(); return !c || (!c.items.length && !c.hold); }, 5000, 'the hold to end');
  // The queued drafts left the saved workspace once sent.
  const ws = (await ctx.get(`/api/repo/workspace?repo=${encodeURIComponent(ctx.repo)}`)).workspace;
  for (const id of ids.slice(1)) assert.equal(ws.draftStore.drafts[id], undefined, id); // the first: the page releases it
  // Limit hit and started over Telegram (with the browser closed); finished over the Long task channels.
  await until(() => telegram.got.some((m) => /held queue finished/.test(m)), 5000, 'finish notice');
  assert.ok(telegram.got.some((m) => /usage limit reached/.test(m) && /The queue sends at/.test(m) && /Open: https:\/\/example\.org/.test(m)));
  assert.ok(telegram.got.some((m) => /held queue is being sent/.test(m)));
  ctx.child.kill('SIGTERM');
});

test('server: work then limit → continuation; three refusals pause; Force send now resumes without counting; restart keeps the queue', async () => {
  const telegram = await fakeTelegram();
  const past = nowSec() - 59;
  const ctx = await setup('after', { telegram, limits: [{ limit: 'after', resetsAt: past }, { limit: 'before', resetsAt: past }, { limit: 'before', resetsAt: past }, { limit: 'before', resetsAt: past }] });
  const { store, ids } = drafts(['write the section']);
  await fetch(`${ctx.base}/api/repo/workspace`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ctx.base }, body: JSON.stringify({ repo: ctx.repo, workspace: { draftStore: store } }) });
  await ctx.post('/api/agents/send', { agent: 'claude', repo: ctx.repo, draftId: ids[0], settings: {}, clientTaskId: 'task-b' });
  // The continuation is sent after the reset and refused three times in a row: paused.
  const paused = await until(async () => { const c = await ctx.conv(); return c && c.hold && c.hold.paused ? c : null; }, 20000, 'the pause');
  assert.equal(paused.hold.rejections, 3);
  assert.equal(paused.items[0].text, CONTINUE_TEXT);
  assert.deepEqual(ctx.sent(), ['write the section', CONTINUE_TEXT, CONTINUE_TEXT, CONTINUE_TEXT]);
  await until(() => telegram.got.some((m) => /queue is paused/.test(m) && /3 times in a row/.test(m)), 5000, 'paused notice');
  // Restart: the paused queue is still there, with the same instant.
  ctx.child.kill('SIGTERM');
  await new Promise((r) => ctx.child.once('exit', r));
  const again = await startServer(ctx.cfg, ctx.env);
  Object.assign(ctx, again);
  const kept = await until(() => ctx.conv(), 5000, 'the kept queue');
  assert.equal(kept.hold.until, paused.hold.until);
  assert.equal(kept.hold.paused, true);
  assert.equal(kept.items[0].text, CONTINUE_TEXT);
  // Force send now while still limited: back to the head with the new time, not counted.
  const later = nowSec() + 7200;
  ctx.setLimits([{ limit: 'before', resetsAt: later }]);
  await ctx.post('/api/agents/queue', { action: 'force', agent: 'claude', repo: ctx.repo, key: kept.key });
  const moved = await until(async () => { const c = await ctx.conv(); return c && c.hold && c.hold.until === holdStart(later * 1000) ? c : null; }, 10000, 'the new time');
  assert.equal(moved.hold.paused, false);
  assert.equal(moved.hold.rejections, 3, 'a forced send is not counted');
  // The time can't be edited: the queue API has no such operation.
  await assert.rejects(ctx.post('/api/agents/queue', { action: 'setTime', agent: 'claude', repo: ctx.repo, key: moved.key, until: Date.now() }), /400/);
  // This hold's started notice off: Force send now (limit gone) sends without it; the finish notice still comes.
  await ctx.post('/api/agents/queue', { action: 'options', agent: 'claude', repo: ctx.repo, key: moved.key, notifyStart: false });
  const before = telegram.got.length;
  await ctx.post('/api/agents/queue', { action: 'force', agent: 'claude', repo: ctx.repo, key: moved.key });
  await until(async () => { const c = await ctx.conv(); return !c || (!c.items.length && !c.hold); }, 10000, 'done');
  await until(() => telegram.got.slice(before).some((m) => /held queue finished/.test(m)), 5000, 'finish notice');
  assert.ok(!telegram.got.slice(before).some((m) => /held queue is being sent/.test(m)));
  // Settings were not changed by the hold's switch.
  const cfg = JSON.parse(fs.readFileSync(path.join(ctx.cfg, 'config.json'), 'utf8'));
  assert.notEqual((cfg.notifications.events.usageLimit || {}).telegram, false);
  ctx.child.kill('SIGTERM');
});

test('server: the normal queue while the agent replies still works, and Reset drops a workspace’s queue', async () => {
  const telegram = await fakeTelegram();
  const ctx = await setup('busy', { telegram });
  const { store, ids } = drafts(['tools: Bash', 'after the reply']);
  await fetch(`${ctx.base}/api/repo/workspace`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ctx.base }, body: JSON.stringify({ repo: ctx.repo, workspace: { draftStore: store } }) });
  await ctx.post('/api/agents/send', { agent: 'claude', repo: ctx.repo, draftId: ids[0], settings: {}, clientTaskId: 'task-c' });
  // The reply waits for an approval: a message queues behind it.
  await until(() => ctx.sent().length === 1, 10000, 'the first turn');
  await new Promise((r) => setTimeout(r, 300));
  await ctx.post('/api/agents/queue', { action: 'add', agent: 'claude', repo: ctx.repo, sessionId: ctx.sessionId, draftId: ids[1], item: { text: 'after the reply' } });
  assert.equal((await ctx.conv()).items.length, 1);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(ctx.sent().length, 1, 'not while the reply runs');
  await ctx.post('/api/agents/approval', { agent: 'claude', sessionId: ctx.sessionId, requestId: 'perm-1-0', decision: 'allow' });
  await until(() => ctx.sent().length === 2, 10000, 'the queued message');
  assert.equal(ctx.sent()[1], 'after the reply');
  await ctx.idle();
  // A held queue: Reset names it, then drops it.
  ctx.setLimits([{ limit: 'before', resetsAt: nowSec() + 7200 }]);
  const { store: s2, ids: more } = drafts(['held one', 'held two'], 50);
  await fetch(`${ctx.base}/api/repo/workspace`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Origin: ctx.base }, body: JSON.stringify({ repo: ctx.repo, workspace: { draftStore: s2 } }) });
  await ctx.post('/api/agents/send', { agent: 'claude', repo: ctx.repo, sessionId: ctx.sessionId, draftId: more[0], settings: {}, clientTaskId: 'task-d' });
  await until(async () => { const c = await ctx.conv(); return c && c.hold; }, 10000, 'a hold');
  await ctx.post('/api/agents/queue', { action: 'add', agent: 'claude', repo: ctx.repo, sessionId: ctx.sessionId, draftId: more[1], item: { text: 'held two' } });
  const summary = await ctx.get(`/api/repo/state?repo=${encodeURIComponent(ctx.repo)}`);
  assert.equal(summary.queued, 2);
  await ctx.post('/api/repo/state/reset', { repo: ctx.repo });
  assert.equal(await ctx.conv(), null);
  ctx.child.kill('SIGTERM');
});

test('the client: Send at, the status line, Force send now, the popover and no CLI retry watchdog', () => {
  const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  const panel = read('web/components/AgentPanel.jsx');
  // Send at: the panel's label comes from the shared sendButtonState (web/sendstate.js, test/sendstate.test.js).
  assert.match(panel, /sendButtonState\(chat/);
  assert.match(read('web/sendstate.js'), /t\('Send at \{t\}', \{ t: at \}\)/);
  // The hold line: "N messages send at" only when something waits, else "Usage limit reached · resets at" (holdLineState).
  assert.match(panel, /t\('1 message sends at \{t\}', \{ t: holdClock\(hold\.until\) \}\)/);
  assert.match(panel, /t\('Usage limit reached · resets at \{t\}', \{ t: holdClock\(hold\.until\) \}\)/);
  assert.match(panel, /t\('in \{d\}', \{ d: holdDuration\(hold\.until\) \}\)/);
  assert.match(panel, /t\('Force send now'\)/);
  assert.match(panel, /t\('Paused after \{n\} rejected tries'/);
  assert.match(panel, /t\('Notify me when it starts'\)/);
  assert.match(panel, /t\('Notify me when it finishes'\)/);
  assert.match(panel, /t\('Delivered through the channels enabled in Settings → Notifications\.'\)/);
  assert.match(panel, /Allow all \(in sandbox\)/);
  const actions = read('web/actions.js');
  assert.match(actions, /sendQueues\(getState\(\)\.chats\[key\]\)/);
  assert.match(read('web/sendstate.js'), /holdWaiting\(chat\.hold\)/);
  assert.doesNotMatch(actions, /drainQueue/, 'the server sends the queue');
  assert.match(read('web/components/Notifications.jsx'), /usageLimit: 'Usage limit'/);
  // The CLI must end the turn with the limit.
  assert.match(read('server/agents/claude.js'), /delete env\.CLAUDE_CODE_RETRY_WATCHDOG/);
  assert.doesNotMatch(read('server/agents/claude.js'), /CLAUDE_CODE_RETRY_WATCHDOG\s*[:=]\s*['"1]/);
});
