#!/usr/bin/env node
// A stand-in for the Antigravity CLI in tests (update33): `agy --version`,
// `agy login --status` (signed in unless $FAKE_AGY_SIGNED_OUT) and `agy acp`,
// an ACP agent (JSON-RPC over stdio) with sessions kept as JSON files in
// $FAKE_AGY_DIR (each prompt and reply is recorded as the session/update
// notifications session/load replays).
// Each prompt answers "Antigravity reply to: <its first line>" in two chunks
// ("say: <text>": that text).
// A prompt that names "tools: run" asks to run `ls` (session/request_permission)
// first and reports the tool's outcome; "write <path> <text>" writes the file
// (relative to the working directory) as the agent's edit, with "ask first"
// asking before it in the default mode; "outside: run" asks in every mode (a
// command outside the sandbox); Auto is offered unless $FAKE_AGY_NO_AUTO; "slow" streams for
// a while (session/cancel ends it with stopReason cancelled); a prompt during
// a turn joins it (steering): the turn then also answers it, and both prompts
// end together. Every launch and every line read go to $FAKE_AGY_LOG.
// Like the real CLI (found with agy 2026-12-15, update36), a process keeps a
// conversation in memory once it has loaded, resumed or created it: a later
// session/load in the same process replays that copy, even after
// session/close, and misses what other processes added since; a fresh
// process reads the stored conversation. $FAKE_AGY_LOADS counts loads per
// process (a JSON file { pid: n }).
// $FAKE_AGY_IMAGES: how the history keeps a prompt's images: as sent (default),
// 'drop' (left out: an image-only prompt leaves nothing), or 'uri' (a file://
// address without data).
// $FAKE_AGY_AUDIO: it takes recordings (its Gemini models do; there is one
// other). As tried with the real one, its history has none, and a prompt that
// is only a recording is missing from it.
// $FAKE_AGY_LIMITS: a JSON file with a list; each turn takes its first entry
// (null: a normal turn). { limit: 'before' } refuses the prompt with the quota
// error, 'after' does so after a reply and a command; 'text' ends the reply with the
// warning, 'pieces' sends it in several chunks, 'only' sends nothing else.
// `in` is the duration it names ("163h53m53s"; none: no reset time), `at` an
// ISO time in the error's data. { error: '<why>' } fails the turn with it
// before any reply. { text: '<the reply>' } answers with that.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);
const log = (obj) => { if (process.env.FAKE_AGY_LOG) fs.appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify(obj)}\n`); };
if (args[0] === '--version') { process.stdout.write('agy 1.5.31\n'); process.exit(0); }
if (args[0] === 'login' && args.includes('--status')) {
  if (process.env.FAKE_AGY_SIGNED_OUT) { process.stdout.write('Not signed in\n'); process.exit(1); }
  process.stdout.write('Signed in as test@example.com\n');
  process.exit(0);
}
if (args[0] !== 'acp') { process.stderr.write(`fake agy: ${args.join(' ')}\n`); process.exit(2); }
log({ argv: args, cwd: process.cwd() });

const DIR = process.env.FAKE_AGY_DIR || path.join(os.tmpdir(), 'fake-agy');
fs.mkdirSync(DIR, { recursive: true });
const file = (id) => path.join(DIR, `${id}.json`);
const readS = (id) => { try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch { return null; } };
const saveS = (s) => fs.writeFileSync(file(s.id), JSON.stringify(s));
const memory = new Map(); // id -> the conversation as this process first read it (kept after session/close)
const recall = (id) => { if (!memory.has(id)) { const s = readS(id); if (!s) return null; memory.set(id, s); } return memory.get(id); };
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const result = (id, r) => out({ jsonrpc: '2.0', id, result: r });
const error = (id, code, message, data) => out({ jsonrpc: '2.0', id, error: { code, message, ...(data ? { data } : {}) } });
const update = (s, u, keep = true) => { out({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: s.id, update: u } }); if (keep) { s.updates.push(u); s.updatedAt = new Date().toISOString(); saveS(s); } };

const MODELS = [{ value: 'gemini-4-neon', name: 'Gemini 4 Neon' }, { value: 'gemini-3.8-flash', name: 'Gemini 3.8 Flash' }, ...(process.env.FAKE_AGY_AUDIO ? [{ value: 'claude-sonnet-5', name: 'Claude Sonnet 5' }] : [])];
const EFFORTS = { 'gemini-4-neon': [{ value: 'low', name: 'Low' }, { value: 'medium', name: 'Medium' }, { value: 'high', name: 'High' }] };
const MODES = [{ id: 'default', name: 'Default' }, { id: 'accept-edits', name: 'Accept edits' }, ...(process.env.FAKE_AGY_NO_AUTO ? [] : [{ id: 'auto', name: 'Auto' }]), { id: 'plan', name: 'Plan' }];
const live = new Map(); // id -> { s, model, effort, mode, turn }
const options = (l) => [
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: l.model, options: MODELS },
  ...(EFFORTS[l.model] ? [{ id: 'thought_level', name: 'Thinking', category: 'thought_level', type: 'select', currentValue: l.effort || 'medium', options: EFFORTS[l.model] }] : []),
];
const opened = (l) => ({ configOptions: options(l), modes: { currentModeId: l.mode, availableModes: MODES } });
const open = (s) => { const l = live.get(s.id) || { s, model: s.model || 'gemini-4-neon', effort: s.effort || 'medium', mode: 'default', turn: null }; live.set(s.id, l); return l; };

let next = 1000;
const asks = new Map(); // our request id -> resolve
const ask = (method, params) => new Promise((resolve) => { const id = next++; asks.set(id, resolve); out({ jsonrpc: '2.0', id, method, params }); });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const textOf = (prompt) => (prompt || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');

const nextLimit = () => {
  const f = process.env.FAKE_AGY_LIMITS;
  let list = [];
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  const one = list.shift();
  if (one !== undefined) fs.writeFileSync(f, JSON.stringify(list));
  return one || null;
};
const say = (s, text) => update(s, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
async function runLimited(s, q) {
  if (q.text) { say(s, q.text); return 'end_turn'; }
  if (q.error) throw Object.assign(new Error(q.error), { code: -32603 });
  const warning = `Individual quota reached. Please upgrade your subscription to increase your limits.${q.in ? ` Resets in ${q.in}.` : ''}`;
  if (q.limit !== 'before' && q.limit !== 'only') {
    say(s, 'I read the paper and started.');
    if (q.limit === 'after') {
      update(s, { sessionUpdate: 'tool_call', toolCallId: 'lim-1', title: '$ ls', kind: 'execute', status: 'pending', rawInput: { command: 'ls' } });
      update(s, { sessionUpdate: 'tool_call_update', toolCallId: 'lim-1', status: 'completed' });
    }
  }
  if (q.limit === 'before' || q.limit === 'after') throw Object.assign(new Error(`RESOURCE_EXHAUSTED (code 429): ${warning}`), { code: -32603, data: q.at ? { details: [{ metadata: { quotaResetTimeStamp: q.at } }] } : undefined });
  if (q.limit === 'pieces') for (const part of ['\n\n⚠ Indiv', 'idual quota rea', ...(warning.slice(20).match(/.{1,17}/g))]) { say(s, part); await wait(5); }
  else say(s, `${q.limit === 'only' ? '' : '\n\n'}⚠ ${warning}`);
  return 'end_turn';
}

async function runTurn(l, firstText) {
  const limited = nextLimit();
  if (limited) return runLimited(l.s, limited);
  const s = l.s;
  const t = l.turn;
  const body = firstText.replace(/^<webaitex-environment>[\s\S]*?<\/webaitex-environment>/, '').trim();
  if (/(?:tools|outside): run/.test(body)) {
    update(s, { sessionUpdate: 'tool_call', toolCallId: 'call-1', title: '$ ls', kind: 'execute', status: 'pending', rawInput: { command: 'ls' } });
    const r = l.mode === 'auto' && !/outside: run/.test(body) ? { outcome: { outcome: 'selected', optionId: 'allow' } } : await ask('session/request_permission', {
      sessionId: s.id, toolCall: { toolCallId: 'call-1', title: '$ ls', kind: 'execute', rawInput: { command: 'ls' } },
      options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'always', name: 'Always allow', kind: 'allow_always' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }],
    });
    const ok = r && r.outcome && r.outcome.outcome === 'selected' && r.outcome.optionId !== 'deny';
    update(s, { sessionUpdate: 'tool_call_update', toolCallId: 'call-1', status: ok ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: ok ? 'paper.tex' : 'Denied by the user' } }] });
    if (t.cancelled) return 'cancelled';
  }
  // "steps <n>": n thoughts, each followed by a command outside the sandbox (asked in every mode).
  const steps = /steps (\d+)/.exec(body);
  for (let i = 1; steps && i <= Number(steps[1]) && !t.cancelled; i++) {
    const call = { toolCallId: `step-${i}`, title: `$ step ${i}`, kind: 'execute', rawInput: { command: `step ${i}` } };
    update(s, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: `Thought number ${i}.` } });
    update(s, { sessionUpdate: 'tool_call', ...call, status: 'pending' });
    const r = await ask('session/request_permission', { sessionId: s.id, toolCall: call, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] });
    const ok = r && r.outcome && r.outcome.optionId === 'allow';
    update(s, { sessionUpdate: 'tool_call_update', toolCallId: call.toolCallId, status: ok ? 'completed' : 'failed' });
  }
  if (body.startsWith('say: ')) { say(s, body.slice(5)); return 'end_turn'; }
  const w = /write (\S+) ([^\n]+)/.exec(body);
  if (w) {
    if (/ask first/.test(body) && l.mode === 'default') await ask('session/request_permission', { sessionId: s.id, toolCall: { toolCallId: 'edit-1', title: `Edit ${w[1]}`, kind: 'edit' }, options: [{ optionId: 'allow', name: 'Allow', kind: 'allow_once' }, { optionId: 'deny', name: 'Deny', kind: 'reject_once' }] });
    update(s, { sessionUpdate: 'tool_call', toolCallId: 'edit-1', title: `Edit ${w[1]}`, kind: 'edit', status: 'in_progress', locations: [{ path: w[1] }] });
    fs.writeFileSync(path.resolve(process.cwd(), w[1]), `${w[2]}\n`);
    update(s, { sessionUpdate: 'tool_call_update', toolCallId: 'edit-1', status: 'completed', content: [{ type: 'diff', path: w[1], oldText: '', newText: w[2] }] });
  }
  if (/slow/.test(body)) {
    for (let i = 0; i < 40 && !t.cancelled; i++) { update(s, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `.${i}` } }); await wait(100); }
    if (t.cancelled) return 'cancelled';
  }
  update(s, { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'Thinking it over.' } });
  const line = body.split('\n')[0];
  update(s, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Antigravity reply ' } });
  update(s, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `to: ${line}` } });
  for (const st of t.steers.splice(0)) update(s, { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: ` (steered: ${st})` } });
  update(s, { sessionUpdate: 'usage_update', used: 12000, size: 100000 }, false);
  return 'end_turn';
}

const handlers = {
  initialize: () => ({
    protocolVersion: 1,
    agentCapabilities: { loadSession: true, promptCapabilities: { image: true, audio: !!process.env.FAKE_AGY_AUDIO, embeddedContext: true }, sessionCapabilities: { list: {}, resume: {}, close: {} } },
    authMethods: [{ id: 'oauth-personal', name: 'Continue with Google' }],
    agentInfo: { name: 'Antigravity ACP Server', title: 'Antigravity', version: '1.5.31' },
  }),
  'session/new': ({ cwd }) => {
    if (process.env.FAKE_AGY_SIGNED_OUT) throw Object.assign(new Error('Authentication required'), { code: -32000 });
    const s = { id: `agy-${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, cwd, title: null, updatedAt: new Date().toISOString(), updates: [] };
    saveS(s);
    memory.set(s.id, s);
    return { sessionId: s.id, ...opened(open(s)) };
  },
  'session/load': async ({ sessionId }) => {
    const s = recall(sessionId);
    if (process.env.FAKE_AGY_LOADS) {
      let n = {};
      try { n = JSON.parse(fs.readFileSync(process.env.FAKE_AGY_LOADS, 'utf8')); } catch { /* first */ }
      n[process.pid] = (n[process.pid] || 0) + 1;
      fs.writeFileSync(process.env.FAKE_AGY_LOADS, JSON.stringify(n));
    }
    if (!s) throw Object.assign(new Error(`Session not found: ${sessionId}`), { code: -32002 });
    for (const u of s.updates) update(s, u, false);
    return opened(open(s));
  },
  'session/resume': ({ sessionId }) => {
    const s = recall(sessionId);
    if (!s) throw Object.assign(new Error(`Session not found: ${sessionId}`), { code: -32002 });
    return opened(open(s));
  },
  'session/close': ({ sessionId }) => { live.delete(sessionId); return {}; },
  'session/list': ({ cwd }) => ({
    sessions: fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')))
      .filter((s) => s.updates.length && (!cwd || s.cwd === cwd)).map((s) => ({ sessionId: s.id, cwd: s.cwd, title: s.title, updatedAt: s.updatedAt })),
  }),
  'session/set_config_option': ({ sessionId, configId, value }) => {
    const l = live.get(sessionId);
    if (!l) throw Object.assign(new Error(`Session not found: ${sessionId}`), { code: -32002 });
    if (configId === 'model') { l.model = value; l.s.model = value; } else if (configId === 'thought_level') { l.effort = value; l.s.effort = value; }
    saveS(l.s);
    return { configOptions: options(l) };
  },
  'session/set_mode': ({ sessionId, modeId }) => { const l = live.get(sessionId); if (l) l.mode = modeId; return {}; },
  'session/prompt': ({ sessionId, prompt }) => {
    const l = live.get(sessionId);
    if (!l) throw Object.assign(new Error(`Session not found: ${sessionId}`), { code: -32002 });
    const text = textOf(prompt);
    const images = process.env.FAKE_AGY_IMAGES;
    for (const b of prompt || []) {
      if (b.type === 'audio' || (b.type === 'image' && images === 'drop')) continue;
      update(l.s, { sessionUpdate: 'user_message_chunk', content: b.type === 'image' && images === 'uri' ? { type: 'image', mimeType: b.mimeType, data: '', uri: `file://${DIR}/uploaded_media_${l.s.updates.length}.png` } : b });
    }
    if (!l.s.title) { l.s.title = text.trim().slice(0, 2000); saveS(l.s); }
    // During a turn: it joins the turn (steering) and ends with it.
    if (l.turn) { l.turn.steers.push(text); return l.turn.done; }
    const t = { cancelled: false, steers: [] };
    l.turn = t;
    t.done = runTurn(l, text).then((stopReason) => { l.turn = null; return { stopReason, usage: { inputTokens: 100, outputTokens: 20, cachedReadTokens: 0 } }; }, (e) => { l.turn = null; throw e; });
    return t.done;
  },
};

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', async (line) => {
  log({ in: line });
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id != null && !m.method) { const r = asks.get(m.id); if (r) { asks.delete(m.id); r(m.result); } return; }
  if (m.method === 'session/cancel') {
    const l = live.get(m.params && m.params.sessionId);
    if (l && l.turn) l.turn.cancelled = true;
    for (const [id, r] of asks) { asks.delete(id); r({ outcome: { outcome: 'cancelled' } }); }
    return;
  }
  const h = handlers[m.method];
  if (!h) { if (m.id != null) error(m.id, -32601, `Method not found: ${m.method}`); return; }
  try { const r = await h(m.params || {}); if (m.id != null) result(m.id, r); } catch (e) { if (m.id != null) error(m.id, e.code || -32603, e.message, e.data); }
});
rl.on('close', () => process.exit(0));
