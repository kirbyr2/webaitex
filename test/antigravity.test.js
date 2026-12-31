// Antigravity through `agy acp` (update33), against the fake CLI
// (test/fixtures/fake-agy.mjs): a conversation's turn, steering, stopping,
// approvals and WebAiTeX's own answers, history, the model list and the
// permission modes.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-agy-'));
const cfg = path.join(tmp, 'config');
const repo = path.join(tmp, 'repo');
fs.mkdirSync(cfg, { recursive: true });
fs.mkdirSync(repo, { recursive: true });
const FAKE = new URL('./fixtures/fake-agy.mjs', import.meta.url).pathname;
fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ antigravityPath: FAKE }));
process.env.WEBAITEX_CONFIG_DIR = cfg;
process.env.FAKE_AGY_DIR = path.join(tmp, 'agy');
process.env.FAKE_AGY_LOG = path.join(tmp, 'agy.log');

const agy = await import('../server/agents/antigravity.js');
const { menuModes, autoDecision, modeKind, nativeHint } = await import('../shared/permission-modes.js');
const { markedEnvironment } = await import('../server/agents/instructions.js');

/** Collect a session's events until `until(ev)`. */
const collect = (s, until, ms = 8000) => new Promise((resolve, reject) => {
  const evs = [];
  const timer = setTimeout(() => { s.off('event', on); reject(new Error(`timed out: ${JSON.stringify(evs.map((e) => e.type))}`)); }, ms);
  const on = (ev) => { evs.push(ev); if (until(ev, evs)) { clearTimeout(timer); s.off('event', on); resolve(evs); } };
  s.on('event', on);
});
const sessions = [];
const open = (settings = {}, sessionId = null) => { const s = new agy.AntigravitySession({ repo, sessionId, settings }); sessions.push(s); return s; };
test.after(async () => { for (const s of sessions) s.close(); await agy.shared.stop(); });

test('a new conversation: its id, the reply streamed then complete, tools hidden from the history; the instruction goes first and stays out of history', async () => {
  const s = open();
  const done = collect(s, (ev) => ev.type === 'turn_completed');
  await s.send([{ type: 'text', text: 'Please write notes.md hello' }]);
  const evs = await done;
  const id = evs.find((e) => e.type === 'session').sessionId;
  assert.match(id, /^agy-/);
  assert.equal(s.sessionId, id);
  assert.equal(evs.filter((e) => e.type === 'text_delta').map((e) => e.text).join(''), 'Antigravity reply to: Please write notes.md hello');
  const items = evs.filter((e) => e.type === 'item').map((e) => e.item);
  assert.deepEqual(items.find((i) => i.kind === 'assistant').text, 'Antigravity reply to: Please write notes.md hello');
  assert.ok(items.some((i) => i.kind === 'tool' && i.title === 'Edit notes.md' && i.status === 'completed'));
  assert.ok(items.some((i) => i.kind === 'reasoning'));
  const end = evs.find((e) => e.type === 'turn_completed');
  assert.equal(end.status, 'completed');
  assert.equal(end.didWork, true);
  assert.equal(fs.readFileSync(path.join(repo, 'notes.md'), 'utf8'), 'hello\n');
  assert.deepEqual(evs.find((e) => e.type === 'context').context.percent, 12);
  // The instruction is the first block of the first prompt only.
  const prompts = fs.readFileSync(process.env.FAKE_AGY_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.in && l.in.includes('session/prompt')).map((l) => JSON.parse(l.in).params.prompt);
  assert.equal(prompts[0][0].text, markedEnvironment(repo));
  assert.ok(prompts.every((p, i) => p.filter((b) => (b.text || '').includes('<webaitex-environment>')).length === (i ? 0 : 1)));
  // History: the user's message without the instruction, then the reply.
  const h = await agy.readSession(id, repo);
  assert.equal(h.messages[0].role, 'user');
  assert.equal(h.messages[0].text, 'Please write notes.md hello');
  assert.equal(h.messages[1].role, 'assistant');
  assert.ok(h.messages[1].items.some((i) => i.kind === 'assistant' && i.text === 'Antigravity reply to: Please write notes.md hello'));
  // Listed for its repository (not elsewhere).
  const list = await agy.listSessions(repo);
  assert.ok(list.sessions.some((x) => x.id === id && x.agent === 'antigravity' && x.title.startsWith('Please write')));
  assert.equal((await agy.listSessions(path.join(tmp, 'elsewhere'))).sessions.length, 0);
  // A second message in the same process; then a new process resumes the conversation.
  const again = collect(s, (ev) => ev.type === 'turn_completed');
  await s.send([{ type: 'text', text: 'And again' }]);
  await again;
  const r = open({}, id);
  const resumed = collect(r, (ev) => ev.type === 'turn_completed');
  await r.send([{ type: 'text', text: 'After a restart' }]);
  assert.equal((await resumed).find((e) => e.type === 'turn_completed').status, 'completed');
  const h2 = await agy.readSession(id, repo);
  assert.deepEqual(h2.messages.filter((m) => m.role === 'user').map((m) => m.text), ['Please write notes.md hello', 'And again', 'After a restart']);
});

test('approval: the request shows the CLI\'s options; Deny fails the tool; Allow all answers by itself (and is recorded); a mode change relaunches with --sandbox', async () => {
  const s = open();
  const asked = collect(s, (ev) => ev.type === 'approval_request');
  await s.send([{ type: 'text', text: 'tools: run' }]);
  const req = (await asked).find((e) => e.type === 'approval_request');
  assert.equal(req.kind, 'command');
  assert.equal(req.title, 'Run command?');
  assert.match(req.detail, /ls/);
  assert.deepEqual(req.options.map((o) => o.id), ['allow', 'always', 'deny']);
  assert.ok(s.pendingApproval());
  const done = collect(s, (ev) => ev.type === 'turn_completed');
  assert.equal(s.respondApproval(req.requestId, 'deny'), true);
  const evs = await done;
  assert.ok(evs.some((e) => e.type === 'item' && e.item.kind === 'tool' && e.item.status === 'failed'));
  // Allow all: launched in the CLI's sandbox, in Auto: routine work asks nothing; what is still asked is answered by WebAiTeX.
  s.applySettings({ permissionMode: 'allowAll' });
  const quiet = collect(s, (ev) => ev.type === 'turn_completed');
  await s.send([{ type: 'text', text: 'ask first: tools: run, write quiet.md x' }]);
  const q = await quiet;
  assert.equal(s.native.permissionMode, 'auto');
  assert.ok(!q.some((e) => e.type === 'auto_answer' || e.type === 'approval_request'));
  assert.equal(q.filter((e) => e.type === 'item' && e.item.kind === 'tool' && e.item.status === 'completed').length, 2);
  const auto = collect(s, (ev) => ev.type === 'turn_completed');
  await s.send([{ type: 'text', text: 'outside: run' }]);
  const a = await auto;
  assert.ok(a.some((e) => e.type === 'auto_answer' && e.decision === 'allow'));
  assert.ok(!a.some((e) => e.type === 'approval_request'));
  assert.ok(a.some((e) => e.type === 'item' && e.item.kind === 'tool' && e.item.status === 'completed'));
  assert.equal(s.autoLog.length, 1);
  const launches = fs.readFileSync(process.env.FAKE_AGY_LOG, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((l) => l.argv);
  assert.ok(launches.some((l) => l.argv.join(' ') === 'acp --sandbox' && l.cwd === repo));
});

test('Allow all without Auto (update37): Accept edits in the sandbox, so edits ask nothing; an answer never picks a lasting "always"', async () => {
  process.env.FAKE_AGY_NO_AUTO = '1';
  try {
    const s = open({ permissionMode: 'allowAll' });
    const done = collect(s, (ev) => ev.type === 'turn_completed');
    await s.send([{ type: 'text', text: 'ask first: write kept.md x' }]);
    const evs = await done;
    assert.equal(s.native.permissionMode, 'accept-edits');
    assert.ok(!evs.some((e) => e.type === 'auto_answer'));
    assert.equal(fs.readFileSync(path.join(repo, 'kept.md'), 'utf8'), 'x\n');
    const always = (label) => ({ options: [{ id: 'a', label, kindOf: 'allow_always' }, { id: 'd', label: 'Deny', kindOf: 'reject_once' }] });
    assert.equal(s.pick(always('Always allow'), 'allow'), null);
    assert.equal(s.pick(always('Allow for this conversation'), 'allow').id, 'a');
    assert.equal(s.pick(always('Always allow'), 'a').id, 'a', 'the user\'s own choice');
  } finally { delete process.env.FAKE_AGY_NO_AUTO; }
});

test('stop ends the turn as interrupted; a message during a reply joins it (steering)', async () => {
  const s = open();
  const started = collect(s, (ev) => ev.type === 'text_delta');
  await s.send([{ type: 'text', text: 'slow please' }]);
  await started;
  const steered = collect(s, (ev) => ev.type === 'turn_completed');
  const r = await s.steer([{ type: 'text', text: 'shorter' }], 'c1');
  assert.equal(r.status, 'delivered');
  const evs = await steered;
  assert.ok(evs.some((e) => e.type === 'user_message' && e.clientId === 'c1' && e.text === 'shorter'));
  assert.match(evs.filter((e) => e.type === 'text_delta').map((e) => e.text).join(''), /\(steered: shorter\)/);
  assert.equal(s.running, false);
  // Stop.
  const st = collect(s, (ev) => ev.type === 'text_delta');
  await s.send([{ type: 'text', text: 'slow again' }]);
  await st;
  const end = collect(s, (ev) => ev.type === 'turn_completed');
  assert.deepEqual(await s.stop(), { stopped: true });
  assert.equal((await end).find((e) => e.type === 'turn_completed').status, 'interrupted');
  assert.equal(s.running, false);
});

test('the account\'s models with each one\'s efforts, the modes and defaults, from the probe conversation (kept and reused, never listed)', async () => {
  const m = await agy.shared.fetchModels();
  assert.equal(m.error, null);
  assert.deepEqual(m.models.map((x) => [x.id, x.displayName, x.efforts, x.isDefault]), [['gemini-4-neon', 'Gemini 4 Neon', ['low', 'medium', 'high'], true], ['gemini-3.8-flash', 'Gemini 3.8 Flash', [], false]]);
  assert.equal(m.models[0].effortNames.high, 'High');
  assert.deepEqual(m.modes, ['default', 'accept-edits', 'auto', 'plan']);
  assert.deepEqual(m.nativeDefaults, { model: 'gemini-4-neon', modelName: 'Gemini 4 Neon', effort: 'medium', speed: null, permissionMode: 'default' });
  const probe = JSON.parse(fs.readFileSync(path.join(cfg, 'antigravity', 'probe.json'), 'utf8')).sessionId;
  await agy.shared.fetchModels();
  assert.equal(JSON.parse(fs.readFileSync(path.join(cfg, 'antigravity', 'probe.json'), 'utf8')).sessionId, probe, 'the same probe conversation');
  assert.ok(!(await agy.listSessions(repo)).sessions.some((x) => x.id === probe));
});

test('a conversation\'s model and effort go to the session before its message', async () => {
  const s = open({ model: 'gemini-4-neon', effort: 'high', permissionMode: 'plan' });
  const done = collect(s, (ev) => ev.type === 'turn_completed');
  await s.send([{ type: 'text', text: 'Plan it' }]);
  await done;
  assert.deepEqual(s.native, { model: 'gemini-4-neon', effort: 'high', speed: null, permissionMode: 'plan' });
  const lines = fs.readFileSync(process.env.FAKE_AGY_LOG, 'utf8');
  assert.match(lines, /session\/set_config_option[^\n]*thought_level[^\n]*high/);
  assert.match(lines, /session\/set_mode[^\n]*plan/);
});

test('signed out: the CLI\'s status, and a message fails with the sign-in hint', async () => {
  process.env.FAKE_AGY_SIGNED_OUT = '1';
  try {
    assert.deepEqual(await agy.authStatus(), { signedIn: false, installed: true, detail: 'Not signed in' });
    const s = open();
    await assert.rejects(s.send([{ type: 'text', text: 'hi' }]), /not signed in.*agy login/i);
    assert.equal(s.running, false);
  } finally { delete process.env.FAKE_AGY_SIGNED_OUT; }
  assert.equal((await agy.authStatus()).signedIn, true);
});

test('permission modes: the CLI\'s own, then WebAiTeX\'s levels', () => {
  const m = menuModes('antigravity', ['default', 'accept-edits', 'auto', 'plan']);
  assert.deepEqual(m.map((x) => [x.value, x.label, x.kind]), [
    ['default', 'Default', 'ask'], ['accept-edits', 'Accept edits', 'acceptEdits'], ['auto', 'Auto', 'auto'], ['plan', 'Plan (read-only)', 'plan'],
    ['allowAll', 'Allow all (in sandbox)', 'allow'], ['denyAll', 'Deny all', 'deny'], ['fullAccess', 'Full access (no sandbox)', 'full'],
  ]);
  assert.equal(autoDecision('antigravity', 'allowAll'), 'allow');
  assert.equal(autoDecision('antigravity', 'denyAll'), 'deny');
  assert.equal(autoDecision('antigravity', 'auto'), null);
  assert.equal(modeKind('antigravity', 'denyAll'), 'deny');
  assert.equal(nativeHint('antigravity', 'allowAll', ['default', 'accept-edits', 'auto', 'plan']), 'auto · --sandbox');
  assert.equal(nativeHint('antigravity', 'allowAll', ['default', 'accept-edits', 'plan']), 'accept-edits · --sandbox');
  assert.equal(nativeHint('antigravity', 'fullAccess'), '--dangerously-skip-permissions');
  assert.deepEqual(menuModes('antigravity', []), []);
});

test('release checks read the manifest of this platform', async () => {
  const updates = await import('../server/updates.js');
  assert.equal(updates.agyPlatform('linux', 'arm64'), 'linux_arm64');
  assert.equal(updates.agyPlatform('darwin', 'x64'), 'darwin_amd64');
  assert.equal(updates.agyPlatform('win32', 'x64'), 'windows_amd64');
  let asked = null;
  const r = await updates.checkCli('antigravity', { fetchImpl: async (u) => { asked = u; return { ok: true, json: async () => ({ version: '1.5.40', url: 'x', sha512: 'y' }) }; } });
  assert.deepEqual(r, { ok: true, latest: '1.5.40' });
  assert.match(asked, new RegExp(`/manifests/${updates.agyPlatform()}\\.json$`));
  const st = await updates.cliStatus('antigravity');
  assert.equal(st.installed, '1.5.31');
  assert.equal(st.update, true);
  assert.match(st.how.command, /\/fake-agy\.mjs update$/, 'the very CLI WebAiTeX uses');
});

test('history after each turn (update36): the conversation is read fresh, never from a process that loaded it before, so every reply stays; reads at the same time share one load', async () => {
  const s = open();
  let done = collect(s, (ev) => ev.type === 'turn_completed');
  await s.send([{ type: 'text', text: 'ONE' }]);
  const id = (await done).find((e) => e.type === 'session').sessionId;
  const replies = async () => (await agy.readSession(id, repo)).messages.filter((m) => m.role === 'assistant').map((m) => m.items.filter((i) => i.kind === 'assistant').map((i) => i.text).join(''));
  assert.deepEqual(await replies(), ['Antigravity reply to: ONE']);
  done = collect(s, (ev) => ev.type === 'turn_completed');
  await s.send([{ type: 'text', text: 'TWO' }]);
  await done;
  assert.deepEqual(await replies(), ['Antigravity reply to: ONE', 'Antigravity reply to: TWO']);
  done = collect(s, (ev) => ev.type === 'turn_completed');
  await s.send([{ type: 'text', text: 'THREE' }]);
  await done;
  assert.deepEqual(await replies(), ['Antigravity reply to: ONE', 'Antigravity reply to: TWO', 'Antigravity reply to: THREE']);
  // Two reads in flight together: one load.
  const loads = path.join(tmp, 'loads.json');
  process.env.FAKE_AGY_LOADS = loads;
  try {
    const [a, b] = await Promise.all([agy.readSession(id, repo), agy.readSession(id, repo)]);
    assert.equal(a, b);
    const n = JSON.parse(fs.readFileSync(loads, 'utf8'));
    assert.equal(Object.values(n).reduce((x, y) => x + y, 0), 1, JSON.stringify(n));
  } finally { delete process.env.FAKE_AGY_LOADS; }
  // A conversation started after the list was first read is listed.
  const t = open();
  done = collect(t, (ev) => ev.type === 'turn_completed');
  await t.send([{ type: 'text', text: 'Later one' }]);
  const later = (await done).find((e) => e.type === 'session').sessionId;
  assert.ok((await agy.listSessions(repo)).sessions.some((x) => x.id === later));
});
