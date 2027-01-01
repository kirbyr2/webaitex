#!/usr/bin/env node
// A stand-in for `codex app-server` (JSON-RPC over stdio) for the demo
// recordings (scripts/demo-gifs.mjs): one signed-in account, one model, and
// threads kept as JSON files in $FAKE_CODEX_DIR, so a thread survives the
// app-server being stopped between turns, as WebAiTeX does. Each turn streams
// a reply: the next entry of the JSON list in $FAKE_CODEX_SCRIPT
// ({ text, pause: ms between words }), else "Codex reply to: <message>"; one
// with { refuse: '<why>' } makes turn/start fail with it, { fail: '<why>' } ends
// the turn with that error before any reply.
// A thread whose id is in the JSON list $FAKE_CODEX_DIR/in-use is another
// program's: resuming it fails as in Codex, reading and forking it work.
// thread/fork copies a thread through a turn, with the model and effort asked
// for, else the configured ones (as Codex does); it fails while
// $FAKE_CODEX_DIR/no-fork exists, with its text. thread/revert drops a turn and
// those after it. turn/steer adds a message to the running reply, which goes on
// after it. $FAKE_CODEX_LOG: each turn's input,
// a JSON line ({ threadId, text, images: their data URLs' lengths, attached: every
// image and recording in order, as <type>:<sha256>, model, effort,
// approval, instructions: the developer instructions it was loaded with }).
// $FAKE_CODEX_AUDIO: the default model is one that listens (gpt-6.3-astra).
// `--version` prints a version. Anything else it doesn't know is an error.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const args = process.argv.slice(2);
if (args.includes('--version')) { process.stdout.write('codex-cli 0.99.0\n'); process.exit(0); }
if (args[0] !== 'app-server') { process.stderr.write('fake-codex: only app-server\n'); process.exit(2); }

const DIR = process.env.FAKE_CODEX_DIR || path.join(process.cwd(), '.fake-codex');
fs.mkdirSync(DIR, { recursive: true });
const MODEL = process.env.FAKE_CODEX_AUDIO ? 'gpt-6.3-astra' : 'gpt-5.5';
const shaOf = (url) => crypto.createHash('sha256').update(Buffer.from(String(url).replace(/^data:[^,]*,/, ''), 'base64')).digest('hex');
const efforts = { supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'medium' }, { reasoningEffort: 'high' }], defaultReasoningEffort: 'medium', serviceTiers: [] };
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);
const notify = (method, params) => out({ jsonrpc: '2.0', method, params });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => Math.floor(Date.now() / 1000);
const file = (id) => path.join(DIR, `${id.replace(/[^\w-]/g, '')}.json`);
const load = (id) => { try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch { return null; } };
const save = (t) => fs.writeFileSync(file(t.id), JSON.stringify(t));
let seq = 0;
const newId = (p) => `${p}-${Date.now().toString(36)}-${(seq++).toString(36)}-${process.pid}`;

/** The next scripted reply, if any (refused: only one that turn/start refuses, else the others). */
function nextScript(refused = false) {
  const f = process.env.FAKE_CODEX_SCRIPT;
  if (!f) return null;
  let list;
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  if (!Array.isArray(list) || !list.length || !!list[0].refuse !== refused) return null;
  const s = list.shift();
  fs.writeFileSync(f, JSON.stringify(list));
  return s;
}

const running = new Map(); // threadId -> { turnId, interrupted }

async function runTurn(t, turnId, text, attached = []) {
  const st = { turnId, interrupted: false, steers: [] };
  running.set(t.id, st);
  const startedAt = now();
  notify('turn/started', { threadId: t.id, turn: { id: turnId, status: 'inProgress' } });
  const userItem = { type: 'userMessage', id: newId('u'), content: [...(text ? [{ type: 'text', text }] : []), ...attached.map(({ type, url }) => ({ type, url }))] };
  const script = nextScript() || { text: `Codex reply to: ${text.split('\n')[0]}` };
  if (script.fail) {
    await wait(script.delay || 100);
    t.turns.push({ id: turnId, startedAt, status: 'failed', items: [userItem] });
    t.updatedAt = now();
    save(t);
    running.delete(t.id);
    notify('turn/completed', { threadId: t.id, turn: { id: turnId, status: 'failed', error: { message: script.fail } } });
    return;
  }
  const reply = String(script.text);
  let itemId = newId('a');
  const items = [userItem];
  const wrote = () => { notify('item/completed', { threadId: t.id, turnId, item: { type: 'agentMessage', id: itemId, text: said } }); items.push({ type: 'agentMessage', id: itemId, text: said }); };
  notify('item/completed', { threadId: t.id, turnId, item: userItem });
  notify('item/started', { threadId: t.id, turnId, item: { type: 'agentMessage', id: itemId, text: '' } });
  await wait(script.delay || 300);
  let said = '';
  for (const w of reply.split(/(?<= )/)) {
    if (st.interrupted) break;
    if (st.steers.length) {
      if (said) wrote();
      for (const content of st.steers.splice(0)) { const item = { type: 'userMessage', id: newId('u'), content }; items.push(item); notify('item/completed', { threadId: t.id, turnId, item }); }
      said = '';
      itemId = newId('a');
    }
    said += w;
    notify('item/agentMessage/delta', { threadId: t.id, turnId, itemId, delta: w });
    await wait(script.pause == null ? 40 : script.pause);
  }
  wrote();
  const status = st.interrupted ? 'interrupted' : 'completed';
  t.turns.push({ id: turnId, startedAt, status, items });
  t.updatedAt = now();
  // (As codex 0.180 lists a conversation that begins without text.)
  const kinds = t.turns[0].items.filter((i) => i.type === 'userMessage').flatMap((i) => i.content.map((c) => c.type));
  if (!t.preview) t.preview = text.trim().slice(0, 120) || (kinds.some((k) => /image/i.test(k)) ? '[Image]' : kinds.some((k) => /audio/i.test(k)) ? '[Audio]' : '');
  save(t);
  running.delete(t.id);
  notify('turn/completed', { threadId: t.id, turn: { id: turnId, status } });
}

const threadInfo = (t) => ({ thread: { id: t.id, cwd: t.cwd, preview: t.preview || '' }, model: t.model || MODEL, reasoningEffort: t.effort || 'medium', serviceTier: null, approvalPolicy: 'on-request' });
const inUse = (id) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, 'in-use'), 'utf8')).includes(id); } catch { return false; } };
const mustLoad = (id) => { const t = load(id || ''); if (!t) throw new Error(`thread not found: ${id}`); return t; };

const told = new Map(); // threadId -> developer instructions, as loaded
const handlers = {
  initialize: () => ({ userAgent: 'fake-codex/0.99.0' }),
  'account/read': () => ({ account: { type: 'chatgpt' }, requiresOpenaiAuth: true }),
  'config/read': () => ({ config: {} }),
  'model/list': () => ({ data: [...(process.env.FAKE_CODEX_AUDIO ? [{ id: MODEL, model: MODEL, displayName: 'GPT-6.3-Astra', description: 'Fake model that listens', hidden: false, isDefault: true, inputModalities: ['text', 'image', 'audio'], ...efforts }] : []), { id: 'gpt-5.5', model: 'gpt-5.5', displayName: 'GPT-5.5', description: 'Fake model', hidden: false, isDefault: MODEL === 'gpt-5.5', inputModalities: ['text', 'image'], ...efforts }], nextCursor: null }),
  'thread/start': (p) => { const t = { id: newId('thread'), cwd: p.cwd, createdAt: now(), updatedAt: now(), preview: '', turns: [] }; save(t); told.set(t.id, p.developerInstructions); return threadInfo(t); },
  'thread/resume': (p) => { const t = mustLoad(p.threadId); if (inUse(t.id)) throw new Error(`thread ${t.id} already has an active writer`); told.set(t.id, p.developerInstructions); return threadInfo(t); },
  'thread/read': (p) => { const t = mustLoad(p.threadId); return { thread: { id: t.id, cwd: t.cwd, model: t.model || MODEL, reasoningEffort: t.effort || 'medium', turns: p.includeTurns ? t.turns : [] } }; },
  'thread/fork': (p) => {
    const from = mustLoad(p.threadId);
    let refused = null;
    try { refused = fs.readFileSync(path.join(DIR, 'no-fork'), 'utf8'); } catch { /* it works */ }
    if (refused) throw new Error(refused);
    const i = p.lastTurnId ? from.turns.findIndex((x) => x.id === p.lastTurnId) : from.turns.length - 1;
    if (i < 0) throw new Error('turn not found');
    const t = { ...from, id: newId('thread'), cwd: p.cwd || from.cwd, turns: from.turns.slice(0, i + 1), model: p.model || null, effort: (p.config || {}).model_reasoning_effort || null, forkedFrom: from.id, createdAt: now(), updatedAt: now() };
    save(t);
    return threadInfo(t);
  },
  'thread/list': (p) => {
    const cwds = Array.isArray(p.cwd) ? p.cwd : p.cwd ? [p.cwd] : null;
    const data = fs.readdirSync(DIR).filter((f) => f.endsWith('.json')).map((f) => load(f.slice(0, -5))).filter((t) => t && t.turns.length && (!cwds || cwds.includes(t.cwd)))
      .sort((a, b) => b.updatedAt - a.updatedAt).map((t) => ({ id: t.id, name: null, preview: t.preview, cwd: t.cwd, createdAt: t.createdAt, updatedAt: t.updatedAt }));
    return { data, nextCursor: null };
  },
  'thread/goal/get': () => ({ goal: null }),
  'thread/goal/set': (p) => ({ goal: { threadId: mustLoad(p.threadId).id, objective: p.objective || '', status: 'paused' } }), // (it never works on one)
  'turn/start': (p) => {
    const t = mustLoad(p.threadId);
    const text = (p.input || []).filter((i) => i.type === 'text').map((i) => i.text).join('\n');
    const attached = (p.input || []).filter((i) => i.type !== 'text');
    const images = attached.filter((i) => i.type === 'image').map((i) => String(i.url));
    const refused = nextScript(true);
    if (refused) throw new Error(refused.refuse);
    if (process.env.FAKE_CODEX_LOG) fs.appendFileSync(process.env.FAKE_CODEX_LOG, `${JSON.stringify({ threadId: t.id, text, images: images.map((u) => u.length), attached: attached.map((i) => `${i.type}:${shaOf(i.url)}`), model: p.model || t.model || MODEL, effort: p.effort || t.effort || 'medium', approval: p.approvalPolicy || null, instructions: told.get(t.id) || null })}\n`);
    if (p.model || p.effort) save(Object.assign(t, { model: p.model || t.model, effort: p.effort || t.effort })); // (kept, as in Codex)
    const turnId = newId('turn');
    setImmediate(() => runTurn(t, turnId, text, attached));
    return { turn: { id: turnId, status: 'inProgress' } };
  },
  'thread/revert': (p) => { const t = mustLoad(p.threadId); const i = t.turns.findIndex((x) => x.id === p.beforeTurnId); if (i < 0) throw new Error('turn not found'); t.turns = t.turns.slice(0, i); save(t); return {}; },
  'turn/steer': (p) => { const st = running.get(p.threadId); if (!st) throw new Error('no active turn to steer'); st.steers.push((p.input || []).map((i) => (i.type === 'text' ? { type: 'text', text: i.text } : i))); return { turnId: st.turnId }; },
  'turn/interrupt': (p) => { const st = running.get(p.threadId); if (st) st.interrupted = true; return {}; },
};

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  if (m.id == null || !m.method) return; // notifications (initialized) and responses
  const h = handlers[m.method];
  if (!h) { out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `unknown method ${m.method}` } }); return; }
  try { out({ jsonrpc: '2.0', id: m.id, result: h(m.params || {}) }); } catch (e) { out({ jsonrpc: '2.0', id: m.id, error: { code: -32600, message: e.message } }); }
});
rl.on('close', () => process.exit(0));
