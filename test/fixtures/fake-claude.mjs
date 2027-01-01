#!/usr/bin/env node
// A stand-in for `claude -p --input-format stream-json` in tests: it answers
// initialize, get_settings and set_permission_mode like Claude Code does
// (bypassPermissions only when the process was launched in it) and, for each
// user message, asks for each tool named in the message ("tools: Bash Edit")
// with can_use_tool, then ends the turn once every request is answered.
// Every launch appends its arguments and every line it reads to $FAKE_CLAUDE_LOG.
// Usage limits: $FAKE_CLAUDE_LIMITS names a JSON file with a list of turn
// scripts, one taken per user message: { limit: 'before' | 'after' | 'notime',
// resetsAt (Unix s), type }. 'after' writes a reply before the limit.
// { write: { "path": "content" } } writes files (relative to the working
// directory) during the turn, as an agent's edits. { waitFile: path } holds
// the turn (its writes and reply) until that file exists (the demo clips
// start an edit when the recording is ready). { suggestion: text } sends a
// next-message suggestion after the turn's result (a prompt_suggestion
// message, as Claude Code does with --prompt-suggestions).
// { blocks: [{ type: 'thinking', thinking } | { type: 'text', text } |
// { type: 'tool_use', name, input }], pause: ms } answers like Claude Code
// with --include-partial-messages: stream events for each block, then each
// block as its own assistant event (one message id), pausing after each;
// model: the model name recorded with it (default 'fake'). Between them, also
// { type: 'write', files: { "path": "content" } } (an edit at that moment) and
// { type: 'sleep', ms }; { type: 'text', pieces: [...], every: ms } streams its
// text in those pieces, one each `every` ms. { type: 'edit', files } edits as Claude Code's Write
// tool does (its call names the file, then the write, then its result), and
// { type: 'bash', files, command } as a shell command does.
// { live: true, blocks }: a message sent during the turn joins it before its
// next block, and an interrupt ends it there, both recorded as Claude Code does.
// With $CLAUDE_CONFIG_DIR set (never the real ~/.claude), each user message is
// also appended to the session's transcript there, as Claude Code does, so the
// conversation reloads with it. FAKE_CLAUDE_SESSION=unique: each new
// conversation gets its own id. rewind_conversation goes back to before a
// message of the transcript, as in Claude Code. A message with "resized" keeps
// its images there as other files than it was sent (large photos are scaled).
// Context usage: $FAKE_CLAUDE_CONTEXT names a JSON file { used, max }; while
// it exists, get_context_usage answers from it (else: unsupported), and a
// /compact message brings `used` down to a tenth of `max`.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const log = (obj) => { if (process.env.FAKE_CLAUDE_LOG) fs.appendFileSync(process.env.FAKE_CLAUDE_LOG, `${JSON.stringify(obj)}\n`); };
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
const args = process.argv.slice(2);
if (args.includes('--help')) {
  process.stdout.write('  --permission-mode <mode>  (choices: "acceptEdits", "auto", "bypassPermissions", "manual", "dontAsk", "plan")\n  --replay-user-messages\n');
  process.exit(0);
}
if (args[0] === 'auth') {
  process.stdout.write(`${JSON.stringify({ loggedIn: true, authMethod: 'test' })}\n`);
  process.exit(0);
}
log({ argv: args });
const at = args.indexOf('--permission-mode');
let mode = at >= 0 ? args[at + 1] : 'default';
const launchedBypass = mode === 'bypassPermissions';
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null;
// FAKE_CLAUDE_SESSION=cwd: a new conversation's id names its folder (several repositories in one test).
const sessionId = resume || (process.env.FAKE_CLAUDE_SESSION === 'cwd' ? `fake-${process.cwd().split('/').pop()}`
  : process.env.FAKE_CLAUDE_SESSION === 'unique' ? `fake-${process.pid}-${Date.now().toString(36)}` : 'fake-session-1');
let lastUuid = null;
// A resumed conversation goes on from its transcript's last entry.
if (resume && process.env.CLAUDE_CONFIG_DIR) {
  try {
    const lines = fs.readFileSync(path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), `${resume}.jsonl`), 'utf8').trim().split('\n');
    lastUuid = JSON.parse(lines[lines.length - 1]).uuid || null;
  } catch { /* none yet */ }
}
/** Append an entry to the transcript (only with $CLAUDE_CONFIG_DIR). */
function record(entry) {
  if (!process.env.CLAUDE_CONFIG_DIR) return;
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const uuid = crypto.randomUUID();
  fs.appendFileSync(path.join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ ...entry, uuid, parentUuid: lastUuid, sessionId, cwd: process.cwd(), timestamp: new Date().toISOString() })}\n`);
  lastUuid = uuid;
}
/** The next message follows the one before `uuid`: whether the transcript has that message. */
function rewind(uuid) {
  const f = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'), `${sessionId}.jsonl`);
  const at = fs.readFileSync(f, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).find((e) => e.uuid === uuid);
  if (!at) return false;
  lastUuid = at.parentUuid;
  fs.appendFileSync(f, `${JSON.stringify({ type: 'last-prompt', rewound: true, leafUuid: lastUuid, sessionId })}\n`);
  return true;
}
const resized = (c) => (c.type === 'image' ? { ...c, source: { ...c.source, data: Buffer.concat([Buffer.from(c.source.data, 'base64'), Buffer.from('smaller')]).toString('base64') } } : c);
const open = new Map(); // request id -> tool
const contextFile = () => { try { return process.env.FAKE_CLAUDE_CONTEXT ? JSON.parse(fs.readFileSync(process.env.FAKE_CLAUDE_CONTEXT, 'utf8')) : null; } catch { return null; } };
let turn = 0;

/** The next scripted turn (consumed), or null. */
function nextScript() {
  const f = process.env.FAKE_CLAUDE_LIMITS;
  if (!f) return null;
  let list = [];
  try { list = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
  if (!Array.isArray(list) || !list.length) return null;
  const [head, ...rest] = list;
  fs.writeFileSync(f, JSON.stringify(rest));
  return head;
}

let suggestion = null; // the scripted turn's next-message suggestion, sent after its result
function endTurnIfDone() {
  if (open.size) return;
  out({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: sessionId });
  if (suggestion) { out({ type: 'prompt_suggestion', suggestion, session_id: sessionId }); suggestion = null; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let joined = null; // a live turn: { sent: the messages that wait to join it, stopped }
function join() {
  for (const m of joined.sent.splice(0)) {
    out({ type: 'user', uuid: m.uuid, message: m.message, isReplay: true, session_id: sessionId, parent_tool_use_id: null });
    record({ type: 'attachment', attachment: { type: 'queued_command', prompt: m.message.content, source_uuid: m.uuid, commandMode: 'prompt', timestamp: new Date().toISOString() } });
  }
}

/** One assistant message, block by block (see the header). */
const answered = new Map(); // a scripted request → what waits for its answer
async function reply(blocks, pause, model = 'fake') {
  const id = `msg_fake_${turn}_${Date.now().toString(36)}`;
  const stream = (event) => out({ type: 'stream_event', event, session_id: sessionId, parent_tool_use_id: null });
  stream({ type: 'message_start', message: { id, role: 'assistant', model, content: [], usage: { input_tokens: 1, output_tokens: 0 } } });
  let place = 0;
  for (const [step, b0] of blocks.entries()) {
    if (joined && joined.stopped) return;
    if (joined && joined.sent.length) { join(); await reply(blocks.slice(step), pause, model); return; }
    if (b0.type === 'write') { for (const [rel, content] of Object.entries(b0.files)) fs.writeFileSync(rel, content); continue; }
    if (b0.type === 'edit' || b0.type === 'bash') {
      const calls = b0.type === 'bash' ? [['Bash', { command: b0.command || 'sh edit.sh' }, Object.entries(b0.files)]]
        : Object.entries(b0.files).map(([rel, content]) => ['Write', { file_path: path.resolve(rel), content: String(content).slice(0, 200) }, [[rel, content]]]);
      for (const [k, [name, input, files]] of calls.entries()) {
        const b = { type: 'tool_use', id: `toolu_fake_${turn}_${step}_${k}_${Date.now().toString(36)}`, name, input };
        const index = place++;
        stream({ type: 'content_block_start', index, content_block: { ...b, input: {} } });
        stream({ type: 'content_block_stop', index });
        const message = { id, type: 'message', role: 'assistant', model, content: [b], usage: { input_tokens: 1, output_tokens: 1 } };
        out({ type: 'assistant', message, session_id: sessionId, parent_tool_use_id: null });
        record({ type: 'assistant', message });
        await sleep(15);
        for (const [rel, content] of files) {
          if (content === null) fs.rmSync(rel, { force: true });
          else { fs.mkdirSync(path.dirname(path.resolve(rel)), { recursive: true }); fs.writeFileSync(rel, typeof content === 'string' ? content : Buffer.from(content.base64, 'base64')); }
        }
        const content = [{ type: 'tool_result', tool_use_id: b.id, content: 'ok' }];
        out({ type: 'user', message: { role: 'user', content }, session_id: sessionId, parent_tool_use_id: null });
        record({ type: 'user', message: { role: 'user', content } });
      }
      continue;
    }
    if (b0.type === 'sleep') { for (let ms = b0.ms; ms > 0 && !(joined && joined.stopped); ms -= 50) await sleep(Math.min(50, ms)); continue; }
    // Permission requests, all at once; the turn goes on when each is answered.
    if (b0.type === 'ask') {
      await Promise.all(b0.requests.map((r, k) => new Promise((done) => {
        const rid = `ask-${turn}-${step}-${k}`;
        open.set(rid, r.tool); answered.set(rid, done);
        out({ type: 'control_request', request_id: rid, request: { subtype: 'can_use_tool', tool_name: r.tool, input: r.input || {}, ...(r.description ? { description: r.description } : {}), ...(r.suggestions ? { permission_suggestions: r.suggestions } : {}) } });
      })));
      continue;
    }
    const index = place++; // (its number among the message's blocks: the writes, waits and requests between are none)
    const b = b0.pieces ? { type: 'text', text: b0.pieces.join('') } : b0.type === 'tool_use' ? { id: `toolu_fake_${turn}_${index}`, input: {}, ...b0 } : b0.type === 'thinking' ? { signature: 'fake', ...b0 } : b0;
    stream({ type: 'content_block_start', index, content_block: b.type === 'text' ? { type: 'text', text: '' } : b.type === 'thinking' ? { type: 'thinking', thinking: '' } : { ...b, input: {} } });
    if (b.type === 'text') {
      // In two pieces, as streamed text arrives.
      const half = Math.ceil(b.text.length / 2);
      for (const piece of b0.pieces || [b.text.slice(0, half), b.text.slice(half)]) { stream({ type: 'content_block_delta', index, delta: { type: 'text_delta', text: piece } }); if (b0.every) await sleep(b0.every); }
    } else if (b.type === 'thinking') stream({ type: 'content_block_delta', index, delta: { type: 'thinking_delta', thinking: b.thinking } });
    stream({ type: 'content_block_stop', index });
    if (pause) await sleep(pause / 2);
    const message = { id, type: 'message', role: 'assistant', model, content: [b], usage: { input_tokens: 1, output_tokens: 1 } };
    out({ type: 'assistant', message, session_id: sessionId, parent_tool_use_id: null });
    record({ type: 'assistant', message });
    if (b.type === 'tool_use') {
      const content = [{ type: 'tool_result', tool_use_id: b.id, content: 'ok' }];
      out({ type: 'user', message: { role: 'user', content }, session_id: sessionId, parent_tool_use_id: null });
      record({ type: 'user', message: { role: 'user', content } });
    }
    if (pause) await sleep(pause / 2);
  }
  stream({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 3 } });
  stream({ type: 'message_stop' });
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  log({ in: m });
  if (m.type === 'control_request') {
    const r = m.request || {};
    const ok = (response) => out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    if (r.subtype === 'initialize') ok({ current_permission_mode: mode, commands: [{ name: 'compact' }, { name: 'goal' }] });
    else if (r.subtype === 'get_context_usage' && contextFile()) {
      const c = contextFile();
      ok({ totalTokens: c.used, maxTokens: c.max, rawMaxTokens: c.max, percentage: Math.round((c.used / c.max) * 100), categories: [] });
    }
    else if (r.subtype === 'get_settings') ok({ effective: {}, applied: {} });
    else if (r.subtype === 'set_permission_mode') {
      if (r.mode === 'bypassPermissions' && !launchedBypass) {
        out({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'Cannot set permission mode to bypassPermissions because the session was not launched with --dangerously-skip-permissions' } });
      } else if (process.env.FAKE_CLAUDE_REFUSE === r.mode) {
        out({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: `refused ${r.mode}` } });
      } else { mode = r.mode; ok({ mode }); }
    } else if (r.subtype === 'rewind_conversation') ok({ rewound: rewind(r.target_message_uuid) });
    else if (r.subtype === 'interrupt' && joined) {
      joined.stopped = true;
      record({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: '[Request interrupted by user]' }] } });
      ok({});
    } else if (r.subtype === 'interrupt') { open.clear(); answered.clear(); ok({}); endTurnIfDone(); }
    else out({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'unsupported' } });
    return;
  }
  if (m.type === 'control_response') {
    const id = m.response && m.response.request_id;
    if (open.has(id)) { open.delete(id); const go = answered.get(id); if (go) { answered.delete(id); go(); } else endTurnIfDone(); }
    return;
  }
  if (m.type === 'user' && joined) { joined.sent.push(m); return; }
  if (m.type === 'user') {
    turn += 1;
    out({ type: 'system', subtype: 'init', session_id: sessionId, permissionMode: mode });
    const text = (m.message.content || []).map((c) => c.text || '').join(' ');
    if (text.trim() === '/compact') {
      const c = contextFile();
      if (c) fs.writeFileSync(process.env.FAKE_CLAUDE_CONTEXT, JSON.stringify({ ...c, used: Math.round(c.max / 10) }));
      log({ compacted: true });
      out({ type: 'system', subtype: 'compact_boundary', session_id: sessionId, compact_metadata: { trigger: 'manual' } });
      out({ type: 'result', subtype: 'success', is_error: false, result: '', session_id: sessionId });
      return;
    }
    record({ type: 'user', message: { role: 'user', content: /resized/.test(text) ? m.message.content.map(resized) : m.message.content } });
    const script = nextScript();
    if (script && script.waitFile && !fs.existsSync(script.waitFile)) {
      const timer = setInterval(() => { if (fs.existsSync(script.waitFile)) { clearInterval(timer); runScript(script, text); } }, 100);
      return;
    }
    runScript(script, text);
  }
});

/** The rest of a turn, once its waitFile (if any) exists. */
function runScript(script, text) {
  suggestion = (script && typeof script.suggestion === 'string' && script.suggestion) || null;
  if (script && script.write) {
    for (const [rel, content] of Object.entries(script.write)) fs.writeFileSync(rel, content);
  }
  if (script && script.blocks) {
    if (script.live) joined = { sent: [], stopped: false };
    reply(script.blocks, script.pause || 0, script.model).then(() => { if (joined) { if (!joined.stopped) join(); joined = null; } endTurnIfDone(); });
    return;
  }
  if (script && script.limit) {
    if (script.limit === 'after') out({ type: 'assistant', message: { id: `msg-${turn}`, role: 'assistant', model: 'fake', content: [{ type: 'text', text: 'Started on it.' }] }, session_id: sessionId });
    if (script.limit !== 'notime') out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: script.resetsAt, rateLimitType: script.type || 'five_hour' }, session_id: sessionId });
    out({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your limit · resets 11:50pm", session_id: sessionId });
    return;
  }
  const tools = /tools:\s*([\w ]+)/.exec(text);
  for (const [i, tool] of (tools ? tools[1].trim().split(/\s+/) : []).entries()) {
    // bypassPermissions and dontAsk decide by themselves, except for questions.
    if (tool !== 'AskUserQuestion' && (mode === 'bypassPermissions' || mode === 'dontAsk')) continue;
    const id = `perm-${turn}-${i}`;
    open.set(id, tool);
    out({ type: 'control_request', request_id: id, request: { subtype: 'can_use_tool', tool_name: tool, input: { command: 'true' } } });
  }
  endTurnIfDone();
}
