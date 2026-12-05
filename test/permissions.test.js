// Per-conversation permission modes, network switches and settings: the
// shared mode list, the client's per-chat settings and notice, Claude Code's
// live mode changes and WebAiTeX's automatic answers, and Codex's. Run with
// `npm test`. The configuration lives in a temporary directory, Claude Code
// is a stand-in script (test/fixtures/fake-claude.mjs) and no sandbox is used.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FAKE = path.join(ROOT, 'test', 'fixtures', 'fake-claude.mjs');
const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-perm-'));
fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ claudePath: FAKE, predictNext: { claude: false, codex: false } }));
process.env.WEBAITEX_CONFIG_DIR = cfg;

const modes = await import('../shared/permission-modes.js');
const ws = await import('../web/agentsettings.js');
const claude = await import('../server/agents/claude.js');
const codex = await import('../server/agents/codex.js');
const { agents } = await import('../server/agents/index.js');

// Tests run without bubblewrap: "the sandbox" is a recorded pass-through.
const wrapped = [];
claude.deps.bwrapAvailable = () => true;
claude.deps.wrapForRepo = (cmd, args) => { wrapped.push(cmd); return { cmd, args, sandboxed: true }; };

const sessions = [];
after(() => {
  for (const s of sessions) { try { s.close(); } catch { /* closed */ } }
  clearInterval(agents.reaper);
  fs.rmSync(cfg, { recursive: true, force: true });
});
const tick = () => new Promise((r) => setTimeout(r, 0));
const until = async (fn, ms = 5000) => {
  const t0 = Date.now();
  while (!fn()) { if (Date.now() - t0 > ms) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 10)); }
};

// ---------------------------------------------------------------------------
// The mode list and icons.

const CLAUDE_NATIVE = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan'];
const CODEX_NATIVE = ['untrusted', 'on-request', 'never'];

test('the menu lists each mode once, with the levels instead of Bypass permissions, Don’t ask and Never ask', () => {
  for (const [agent, native] of [['claude', CLAUDE_NATIVE], ['codex', CODEX_NATIVE]]) {
    const list = modes.menuModes(agent, native);
    const values = list.map((m) => m.value);
    const labels = list.map((m) => m.label);
    assert.equal(new Set(values).size, values.length, `${agent}: no value twice`);
    assert.equal(new Set(labels).size, labels.length, `${agent}: no label twice`);
    for (const gone of ['Bypass permissions', "Don't ask (deny unapproved)", 'Never ask']) assert.ok(!labels.includes(gone), gone);
    assert.deepEqual(list.filter((m) => m.level).map((m) => m.label), ['Allow all (in sandbox)', 'Deny all', 'Full access (no sandbox)']);
  }
  const claudeList = modes.menuModes('claude', CLAUDE_NATIVE);
  assert.deepEqual(claudeList.map((m) => m.value), ['manual', 'acceptEdits', 'auto', 'plan', 'bypassPermissions', 'dontAsk', 'fullAccess']);
  assert.equal(claudeList.find((m) => m.value === 'bypassPermissions').hint, 'bypassPermissions');
  assert.equal(claudeList.find((m) => m.value === 'fullAccess').hint, 'bypassPermissions · no sandbox');
  const codexList = modes.menuModes('codex', CODEX_NATIVE);
  assert.deepEqual(codexList.map((m) => m.value), ['untrusted', 'on-request', 'allowAll', 'never', 'fullAccess']);
  assert.equal(codexList.find((m) => m.value === 'never').label, 'Deny all');
  assert.equal(codexList.find((m) => m.value === 'fullAccess').hint, 'never · danger-full-access');
});

test('the composer icon of each mode, the native session setting resolving to the mode in effect', () => {
  const kinds = {
    claude: { default: 'ask', manual: 'ask', acceptEdits: 'acceptEdits', auto: 'auto', plan: 'plan', dontAsk: 'deny', bypassPermissions: 'allow', fullAccess: 'full' },
    codex: { untrusted: 'ask', 'on-request': 'ask', never: 'deny', allowAll: 'allow', fullAccess: 'full' },
  };
  for (const [agent, map] of Object.entries(kinds)) for (const [m, k] of Object.entries(map)) assert.equal(modes.modeKind(agent, m), k, `${agent} ${m}`);
  const caps = { claude: { nativePermissionMode: 'bypassPermissions' }, codex: { nativeDefaults: { approvalPolicy: 'never' } } };
  // No override: the icon is the native mode's, so native bypassPermissions shows Allow all.
  assert.equal(ws.permissionView('claude', {}, null, caps).kind, 'allow');
  assert.equal(ws.permissionView('claude', {}, { native: { permissionMode: 'acceptEdits' } }, caps).kind, 'acceptEdits');
  assert.equal(ws.permissionView('codex', {}, null, caps).kind, 'deny');
  assert.equal(ws.permissionView('codex', { workMode: 'plan', permissionMode: 'allowAll' }, null, caps).kind, 'plan');
  assert.equal(ws.permissionView('claude', { permissionMode: 'fullAccess' }, null, caps).kind, 'full');
  // While a turn runs, the icon shows the mode in effect, and a change for the next turn is pending.
  const running = { running: true, permState: { running: true, active: 'default' } };
  const v = ws.permissionView('claude', { permissionMode: 'fullAccess' }, running, caps);
  assert.equal(v.kind, 'ask');
  assert.equal(v.pending, true);
  assert.equal(ws.permissionView('claude', { permissionMode: 'default' }, running, caps).pending, false);
});

test('automatic answers: never for questions or leaving Plan', () => {
  assert.equal(modes.autoDecision('claude', 'bypassPermissions'), 'allow');
  assert.equal(modes.autoDecision('claude', 'dontAsk'), 'deny');
  assert.equal(modes.autoDecision('claude', 'bypassPermissions', { question: true }), null);
  assert.equal(modes.autoDecision('claude', 'bypassPermissions', { planExit: true }), null);
  assert.equal(modes.autoDecision('claude', 'fullAccess'), null);
  assert.equal(modes.autoDecision('claude', 'acceptEdits'), null);
  assert.equal(modes.autoDecision('codex', 'allowAll'), 'allow');
  assert.equal(modes.autoDecision('codex', 'never'), 'deny');
  assert.equal(modes.autoDecision('codex', 'allowAll', { question: true }), null);
  assert.equal(modes.autoDecision('codex', 'on-request'), null);
});

// ---------------------------------------------------------------------------
// Per-chat settings and the empty-conversation notice.

test('per-chat settings: a new conversation starts from Agent defaults, a change touches one conversation', () => {
  const defaults = { model: 'opus', effort: 'high', speed: null, at: 5 };
  const all = { 'claude:a': { model: 'sonnet', permissionMode: 'bypassPermissions', webTools: false } };
  const fresh = ws.conversationSettings(all, 'claude:new', true, defaults);
  assert.deepEqual(fresh, { model: 'opus', effort: 'high', speed: null });
  assert.equal(modes.networkOn(fresh, 'claude'), true);
  assert.equal(modes.networkOn({}, 'codex'), true);
  assert.equal(modes.networkOn({ networkAccess: false }, 'codex'), false);
  assert.deepEqual(ws.conversationSettings(all, 'claude:b', false, defaults), {}, 'an existing native session keeps its own');
  const next = ws.withSettingsPatch(all, 'claude:b', {}, { permissionMode: 'dontAsk', webTools: false });
  assert.deepEqual(next['claude:a'], all['claude:a'], 'the other chat is unchanged');
  assert.equal(next['claude:new'], undefined, 'new chats are unchanged');
  assert.deepEqual(ws.conversationSettings(next, 'claude:new', true, defaults), fresh);
});

test('Full access asks once per conversation', () => {
  assert.equal(ws.needsFullAccessConfirm({}, 'fullAccess'), true);
  assert.equal(ws.needsFullAccessConfirm({ fullAccessConfirmed: true }, 'fullAccess'), false);
  assert.equal(ws.needsFullAccessConfirm({}, 'bypassPermissions'), false);
});

test('the settings notice: empty conversations only', () => {
  assert.equal(ws.settingsNoticeVisible(null), true, 'a new conversation');
  assert.equal(ws.settingsNoticeVisible({ messages: [] }), true, 'switching back to an empty one');
  assert.equal(ws.settingsNoticeVisible({ messages: [{ role: 'user', text: 'hi' }] }), false, 'the first message hides it');
  assert.equal(ws.settingsNoticeVisible({ messages: [{ role: 'assistant', items: [] }] }), false);
  assert.equal(ws.settingsNoticeVisible({ messages: [], running: true }), false, 'not while working');
  assert.equal(ws.settingsNoticeVisible({ messages: [], loading: true }), false);
});

test('automatic-answer lines sit before the next message, without duplicates', () => {
  const msgs = [{ id: 'u1', role: 'user', at: '2026-01-01T00:00:00Z' }, { id: 'a1', role: 'assistant' }, { id: 'u2', role: 'user', at: '2026-01-01T00:10:00Z' }];
  const note = { id: 'n1', at: Date.parse('2026-01-01T00:05:00Z') };
  const late = { id: 'n2', at: Date.parse('2026-01-01T00:20:00Z') };
  const order = ws.interleaveNotes(msgs, [late, note]).map((x) => (x.msg ? x.msg.id : x.note.id));
  assert.deepEqual(order, ['u1', 'a1', 'n1', 'u2', 'n2']);
  assert.deepEqual(ws.mergeNotes([note], [note, late]).map((n) => n.id), ['n1', 'n2']);
});

// ---------------------------------------------------------------------------
// Claude Code: a session with a stand-in process (every line it is sent is
// recorded; control requests are answered by `answer`).

function claudeSession({ settings = {}, procMode = 'default', sandboxed = true, full = false, answer } = {}) {
  const s = new claude.ClaudeSession({ repo: ROOT, sessionId: 'sess-1', settings });
  const sent = [];
  const events = [];
  s.on('event', (e) => events.push(e));
  s.proc = { stdin: { write: (line) => {
    const m = JSON.parse(line);
    sent.push(m);
    if (m.type === 'control_request') {
      const r = (answer || (() => ({ ok: { mode: m.request.mode } })))(m.request);
      if (r === null) return; // never answered
      setTimeout(() => s.onLine(JSON.stringify({ type: 'control_response', response: r.ok ? { subtype: 'success', request_id: m.request_id, response: r.ok } : { subtype: 'error', request_id: m.request_id, error: r.error } })), r.delay || 0);
    }
  }, end() {} }, kill() {} };
  s.spawnKey = s.settingsKey();
  s.procMode = procMode;
  s.procSandboxed = sandboxed;
  s.procFull = full;
  s.running = true;
  s.turnOpen = true;
  sessions.push({ close() { s.proc = null; } });
  const ask = (id, tool) => s.onLine(JSON.stringify({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input: { command: 'ls' }, ...(tool === 'Edit' ? { permission_suggestions: [{ type: 'addRules' }] } : {}) } }));
  const answers = (id) => sent.filter((m) => m.type === 'control_response' && m.response.request_id === id);
  const modeRequests = () => sent.filter((m) => m.type === 'control_request' && m.request.subtype === 'set_permission_mode').map((m) => m.request.mode);
  const cards = () => events.filter((e) => e.type === 'approval_request').map((e) => e.requestId);
  const notes = () => events.filter((e) => e.type === 'auto_answer' || e.type === 'permission_error');
  return { s, sent, events, ask, answers, modeRequests, cards, notes };
}

test('Claude cards: Allow / Deny, and Remember this rule only with the CLI’s suggestions', () => {
  const c = claudeSession();
  c.ask('r1', 'Bash');
  c.ask('r2', 'Edit');
  const opts = (id) => c.events.find((e) => e.type === 'approval_request' && e.requestId === id).options.map((o) => o.label);
  assert.deepEqual(opts('r1'), ['Allow', 'Deny']);
  assert.deepEqual(opts('r2'), ['Allow', 'Remember this rule', 'Deny']);
  // Remember this rule applies the suggestions, as Always allow did.
  c.s.respondApproval('r2', 'always');
  assert.deepEqual(c.answers('r2')[0].response.response.updatedPermissions, [{ type: 'addRules' }]);
  assert.equal(c.s.respondApproval('r2', 'allow'), false, 'answered once');
});

test('Claude Allow all during a sandboxed turn: open and later tool requests allowed once each and recorded; questions untouched', async () => {
  const c = claudeSession();
  c.ask('r1', 'Bash');
  c.ask('q1', 'AskUserQuestion');
  await c.s.changeSettings({ permissionMode: 'bypassPermissions' });
  assert.equal(c.answers('r1').length, 1);
  assert.equal(c.answers('r1')[0].response.response.behavior, 'allow');
  assert.equal(c.answers('q1').length, 0, 'the question waits for the user');
  c.ask('r2', 'Write');
  assert.equal(c.answers('r2').length, 1);
  assert.deepEqual(c.notes().map((n) => [n.decision, n.tool, n.mode]), [['allow', 'Bash', 'bypassPermissions'], ['allow', 'Write', 'bypassPermissions']]);
  assert.deepEqual(c.modeRequests(), [], 'the process stays in its mode; WebAiTeX answers');
  assert.equal(c.s.respondApproval('r1', 'deny'), false, 'a card already answered automatically gets no second answer');
  assert.equal(c.s.activeMode(), 'bypassPermissions');
  assert.ok(c.s.autoLog.length === 2);
});

test('Claude Allow all from Deny all: a request arriving during the switch is allowed once', async () => {
  const c = claudeSession({ procMode: 'dontAsk', answer: () => ({ ok: { mode: 'default' }, delay: 30 }) });
  const change = c.s.changeSettings({ permissionMode: 'bypassPermissions' });
  await tick();
  c.ask('r1', 'Bash'); // arrives before the CLI confirmed the switch
  await change;
  assert.deepEqual(c.modeRequests(), ['default'], 'dontAsk would deny without asking WebAiTeX');
  assert.equal(c.answers('r1').length, 1);
  assert.equal(c.answers('r1')[0].response.response.behavior, 'allow');
});

test('Claude: a change, the end of the turn or Stop ends automatic answers at once', async () => {
  const c = claudeSession();
  await c.s.changeSettings({ permissionMode: 'bypassPermissions' });
  // Switching away: the next request is a card again.
  const switching = c.s.changeSettings({ permissionMode: 'default' });
  c.ask('r1', 'Bash');
  assert.deepEqual(c.cards(), ['r1']);
  await switching;
  assert.deepEqual(c.modeRequests(), ['default']);
  // End of the turn.
  await c.s.changeSettings({ permissionMode: 'bypassPermissions' });
  assert.equal(c.answers('r1').length, 1, 'the open card was allowed by the switch');
  c.s.onLine(JSON.stringify({ type: 'result', subtype: 'success', is_error: false }));
  assert.equal(c.s.autoMode, null);
  c.s.running = true;
  c.ask('r2', 'Bash');
  assert.ok(c.cards().includes('r2'), 'a later turn asks again');
  // Stop.
  c.s.autoMode = 'allow';
  c.s.running = false;
  await c.s.stop();
  assert.equal(c.s.autoMode, null);
});

test('Claude Deny all: dontAsk live, open tool requests denied and recorded, questions untouched', async () => {
  const c = claudeSession();
  c.ask('r1', 'Bash');
  c.ask('q1', 'AskUserQuestion');
  await c.s.changeSettings({ permissionMode: 'dontAsk' });
  assert.deepEqual(c.modeRequests(), ['dontAsk']);
  assert.equal(c.answers('r1')[0].response.response.behavior, 'deny');
  assert.equal(c.answers('q1').length, 0);
  c.ask('r2', 'Edit');
  assert.equal(c.answers('r2')[0].response.response.behavior, 'deny');
  assert.deepEqual(c.notes().map((n) => n.decision), ['deny', 'deny']);
  assert.equal(c.s.activeMode(), 'dontAsk');
});

test('Claude Plan stays Plan under Allow all: ExitPlanMode is the user’s', async () => {
  const c = claudeSession({ procMode: 'plan' });
  await c.s.changeSettings({ permissionMode: 'bypassPermissions' });
  assert.deepEqual(c.modeRequests(), []);
  c.ask('p1', 'ExitPlanMode');
  c.ask('r1', 'Read');
  assert.deepEqual(c.cards(), ['p1']);
  assert.equal(c.answers('r1').length, 1);
});

test('Claude sandboxed Allow all is refused without isolation or under a policy, and nothing is approved', async () => {
  for (const setup of [{ sandboxed: false }, { policy: true }]) {
    const c = claudeSession({ sandboxed: !!setup.policy });
    c.s.bypassDisabled = !!setup.policy;
    c.ask('r1', 'Bash');
    await c.s.changeSettings({ permissionMode: 'bypassPermissions' });
    assert.equal(c.answers('r1').length, 0, 'the request stays open');
    const err = c.notes().find((n) => n.type === 'permission_error');
    assert.equal(err.reason, setup.policy ? 'policy' : 'no-sandbox');
    assert.equal(err.effective, 'default');
    c.ask('r2', 'Bash');
    assert.deepEqual(c.cards(), ['r1', 'r2']);
    assert.equal(c.s.autoMode, null);
  }
  // The next process never gets more: it falls back to default in the sandbox.
  claude.deps.bwrapAvailable = () => false;
  try {
    const s = new claude.ClaudeSession({ repo: ROOT, settings: { permissionMode: 'bypassPermissions' } });
    assert.deepEqual(s.launchPlan(), { permissionMode: 'default', sandbox: true, refused: 'no-sandbox' });
  } finally { claude.deps.bwrapAvailable = () => true; }
});

test('Claude: a refused live change is reported with the mode still in effect', async () => {
  const c = claudeSession({ answer: (r) => (r.mode === 'acceptEdits' ? { error: 'refused acceptEdits' } : { ok: { mode: r.mode } }) });
  await c.s.changeSettings({ permissionMode: 'acceptEdits' });
  const err = c.notes()[0];
  assert.equal(err.type, 'permission_error');
  assert.equal(err.reason, 'refused acceptEdits');
  assert.equal(err.effective, 'default');
  assert.equal(c.s.activeMode(), 'default');
  assert.equal(c.s.autoMode, null);
});

test('Claude transitions between all modes in both directions: idle, running and awaiting approval', async () => {
  const all = [null, 'default', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions', 'fullAccess'];
  const launch = (m) => (m === 'fullAccess' ? { permissionMode: 'bypassPermissions', sandbox: false } : { permissionMode: m, sandbox: true });
  // In effect during the running turn after a change from `from` to `to`.
  const expected = (from, to) => {
    if (from === 'fullAccess') return 'fullAccess'; // leaving Full access: next turn
    const fromMode = from || 'default';
    if (to === 'fullAccess') return fromMode; // entering it: next turn
    if (to === 'bypassPermissions') return 'bypassPermissions';
    if (to === 'dontAsk') return 'dontAsk';
    return to || 'default';
  };
  for (const from of all) {
    for (const to of all) {
      if (from === to) continue;
      // Idle: nothing runs; the next process starts in the new mode.
      const idle = new claude.ClaudeSession({ repo: ROOT, sessionId: 'sess-x', settings: { permissionMode: from } });
      await idle.changeSettings({ permissionMode: to });
      assert.deepEqual(idle.launchPlan(), launch(to), `idle ${from} → ${to}`);
      assert.deepEqual(idle.buildArgs().slice(idle.buildArgs().indexOf('--resume'), idle.buildArgs().indexOf('--resume') + 2), ['--resume', 'sess-x'], 'the same conversation continues');
      // Running, with a tool request open.
      const c = claudeSession({ settings: { permissionMode: from }, procMode: from === 'fullAccess' ? 'bypassPermissions' : from || 'default', full: from === 'fullAccess' });
      c.ask('r1', 'Bash');
      await c.s.changeSettings({ permissionMode: to });
      assert.equal(c.s.activeMode(), expected(from, to), `running ${from} → ${to}`);
      const open = c.answers('r1');
      const k = from === 'fullAccess' || to === 'fullAccess' ? null : modes.modeKind('claude', to);
      if (k === 'allow') assert.equal(open[0].response.response.behavior, 'allow', `${from} → ${to}`);
      else if (k === 'deny') assert.equal(open[0].response.response.behavior, 'deny', `${from} → ${to}`);
      else assert.equal(open.length, 0, `${from} → ${to}: the card stays open`);
      assert.ok(c.s.permissionRequests.size <= 1);
      // The next turn starts a process in the selected mode (--resume keeps the conversation).
      assert.notEqual(c.s.spawnKey, c.s.settingsKey(), 'the next send restarts the process');
      assert.deepEqual(c.s.launchPlan(), launch(to));
    }
  }
});

test('Claude web tools: off removes WebFetch and WebSearch in every mode; a change while running applies next turn', async () => {
  for (const m of [null, 'default', 'acceptEdits', 'auto', 'plan', 'dontAsk', 'bypassPermissions', 'fullAccess']) {
    const off = new claude.ClaudeSession({ repo: ROOT, settings: { permissionMode: m, webTools: false } }).buildArgs();
    const i = off.indexOf('--disallowedTools');
    assert.deepEqual(off.slice(i, i + 3), ['--disallowedTools', 'WebFetch', 'WebSearch'], String(m));
    assert.ok(!new claude.ClaudeSession({ repo: ROOT, settings: { permissionMode: m } }).buildArgs().includes('--disallowedTools'), `${m}: on by default`);
  }
  const c = claudeSession();
  const proc = c.s.proc;
  await c.s.changeSettings({ webTools: false });
  assert.equal(c.s.proc, proc, 'the running task continues');
  assert.notEqual(c.s.spawnKey, c.s.settingsKey(), 'the next turn starts without the web tools');
});

test('Claude Full access runs without the sandbox, every other mode inside it; the next turn resumes the conversation', async () => {
  const log = path.join(cfg, 'fake.log');
  process.env.FAKE_CLAUDE_LOG = log;
  const s = new claude.ClaudeSession({ repo: ROOT, settings: {}, cli: FAKE });
  sessions.push(s);
  const events = [];
  s.on('event', (e) => events.push(e));
  wrapped.length = 0;
  // Turn 1, sandboxed default: a Bash request; Allow all answers it.
  await s.send([{ type: 'text', text: 'tools: Bash' }]);
  assert.equal(wrapped.length, 1, 'sandboxed');
  await until(() => events.some((e) => e.type === 'approval_request'));
  await s.changeSettings({ permissionMode: 'bypassPermissions' });
  await until(() => !s.running);
  assert.ok(events.some((e) => e.type === 'auto_answer' && e.tool === 'Bash'));
  assert.equal(s.sessionId, 'fake-session-1');
  // Turn 2: a new process in bypassPermissions inside the sandbox, same conversation.
  await s.send([{ type: 'text', text: 'tools: Bash' }]);
  await until(() => !s.running);
  assert.equal(wrapped.length, 2);
  // Turn 3: Full access, not wrapped.
  await s.changeSettings({ permissionMode: 'fullAccess' });
  await s.send([{ type: 'text', text: 'hello' }]);
  await until(() => !s.running);
  assert.equal(wrapped.length, 2, 'Full access is not wrapped');
  assert.equal(s.procFull, true);
  // Turn 4: back in the sandbox.
  await s.changeSettings({ permissionMode: 'acceptEdits' });
  await s.send([{ type: 'text', text: 'hello' }]);
  await until(() => !s.running);
  assert.equal(wrapped.length, 3);
  const argv = fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.argv).map((x) => x.argv);
  const modeOf = (a) => a[a.indexOf('--permission-mode') + 1];
  assert.deepEqual(argv.map((a) => (a.includes('--permission-mode') ? modeOf(a) : null)), [null, 'bypassPermissions', 'bypassPermissions', 'acceptEdits']);
  assert.deepEqual(argv.slice(1).map((a) => a[a.indexOf('--resume') + 1]), ['fake-session-1', 'fake-session-1', 'fake-session-1']);
  delete process.env.FAKE_CLAUDE_LOG;
});

test('changing one chat leaves other chats alone', async () => {
  const a = claudeSession();
  const b = claudeSession();
  b.ask('rb', 'Bash');
  await a.s.changeSettings({ permissionMode: 'bypassPermissions' });
  assert.equal(b.answers('rb').length, 0);
  assert.equal(b.s.autoMode, null);
  b.ask('rb2', 'Bash');
  assert.deepEqual(b.cards(), ['rb', 'rb2']);
});

test('the agent service routes a change to the live session, also by task for a new conversation', async () => {
  const s = new claude.ClaudeSession({ repo: ROOT, settings: {} });
  const entry = agents.adopt('claude', ROOT, s);
  entry.task = { id: 'task-1' };
  const seen = [];
  s.changeSettings = async (p) => { seen.push(p); return { ok: 1 }; };
  assert.deepEqual(await agents.changeSettings({ agent: 'claude', sessionId: null, taskId: 'task-1', settings: { permissionMode: 'dontAsk' } }), { live: true, state: { ok: 1 } });
  assert.deepEqual(seen, [{ permissionMode: 'dontAsk' }]);
  assert.deepEqual(await agents.changeSettings({ agent: 'claude', sessionId: 'nope', taskId: null, settings: {} }), { live: false });
  agents.sessions.delete(entry.tempKey);
});

// ---------------------------------------------------------------------------
// Codex.

function codexSession(settings = {}) {
  const s = new codex.CodexSession({ repo: ROOT, settings });
  sessions.push({ close() { s.close ? s.close() : null; } });
  s.sessionId = 'thread-1';
  const replies = [];
  s.server.respond = (id, result) => replies.push({ id, result });
  s.server.respondError = (id, error) => replies.push({ id, error });
  const events = [];
  s.on('event', (e) => events.push(e));
  let n = 0;
  const ask = (method, params = {}) => { n += 1; s.handleServerRequest({ id: n, method, params: { threadId: 'thread-1', command: ['ls'], ...params } }); return n; };
  return { s, replies, events, ask, cards: () => events.filter((e) => e.type === 'approval_request'), notes: () => events.filter((e) => e.type === 'auto_answer') };
}

test('Codex cards keep Allow / Allow for session / Deny', () => {
  const c = codexSession();
  c.ask('item/commandExecution/requestApproval');
  assert.deepEqual(c.cards()[0].options.map((o) => o.label), ['Allow', 'Allow for session', 'Deny']);
  assert.equal(c.replies.length, 0);
});

test('Codex Allow all (in sandbox): every request approved and recorded; questions untouched; switching away applies at the next request', async () => {
  const c = codexSession();
  const open = c.ask('item/commandExecution/requestApproval');
  await c.s.changeSettings({ permissionMode: 'allowAll' });
  assert.deepEqual(c.replies, [{ id: open, result: { decision: 'accept' } }]);
  const f = c.ask('item/fileChange/requestApproval');
  const p = c.ask('item/permissions/requestApproval', { permissions: { network: { enabled: true } } });
  const q = c.ask('item/tool/requestUserInput', { questions: [{ id: 'x', question: '?' }] });
  assert.deepEqual(c.replies.map((r) => r.id), [open, f, p]);
  assert.deepEqual(c.notes().map((e) => [e.decision, e.tool]), [['allow', 'shell command'], ['allow', 'file changes'], ['allow', 'additional permissions']]);
  assert.ok(c.cards().some((e) => e.requestId === `codex-${q}`), 'the question is the user’s');
  await c.s.changeSettings({ permissionMode: 'on-request' });
  const later = c.ask('item/commandExecution/requestApproval');
  assert.ok(c.cards().some((e) => e.requestId === `codex-${later}`));
  assert.equal(c.replies.length, 3);
});

test('Codex Deny all: never from the next turn, open requests denied now', async () => {
  const c = codexSession();
  const open = c.ask('execCommandApproval');
  const q = c.ask('item/tool/requestUserInput', { questions: [] });
  await c.s.changeSettings({ permissionMode: 'never' });
  assert.deepEqual(c.replies, [{ id: open, result: { decision: 'denied' } }]);
  assert.deepEqual(c.notes().map((e) => e.decision), ['deny']);
  assert.ok(c.s.approvals.has(`codex-${q}`));
});

test('Codex turn parameters: approval policy, sandbox boundary and network', async () => {
  const run = async (settings) => {
    const s = new codex.CodexSession({ repo: ROOT, settings });
    sessions.push({ close() {} });
    s.sessionId = 'thread-2';
    s.ensureThread = async () => {};
    let params = null;
    s.call = async (method, p) => { params = p; return { turn: { id: 't' } }; };
    await s.sendLoaded([{ type: 'text', text: 'hi' }]);
    return params;
  };
  const p1 = await run({});
  assert.equal(p1.approvalPolicy, undefined);
  assert.deepEqual([p1.sandboxPolicy.type, p1.sandboxPolicy.networkAccess], ['workspaceWrite', true], 'network on by default');
  const p2 = await run({ permissionMode: 'allowAll', networkAccess: false });
  assert.deepEqual([p2.approvalPolicy, p2.sandboxPolicy.type, p2.sandboxPolicy.networkAccess], ['on-request', 'workspaceWrite', false]);
  const p3 = await run({ permissionMode: 'never' });
  assert.equal(p3.approvalPolicy, 'never');
  const p4 = await run({ permissionMode: 'fullAccess', networkAccess: false });
  assert.deepEqual([p4.approvalPolicy, p4.sandboxPolicy.type], ['never', 'dangerFullAccess']);
  assert.deepEqual(codex.sandboxPolicy(ROOT, true, [], { network: true }), { type: 'readOnly', networkAccess: false }, 'Plan stays offline');
  assert.deepEqual(codex.sandboxPolicy(ROOT, true, [], { fullAccess: true }), { type: 'readOnly', networkAccess: false }, 'Plan stays read-only');
});
