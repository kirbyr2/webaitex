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
// directory) during the turn, as an agent's edits.
// With $CLAUDE_CONFIG_DIR set (never the real ~/.claude), each user message is
// also appended to the session's transcript there, as Claude Code does, so the
// conversation reloads with it. FAKE_CLAUDE_SESSION=unique: each new
// conversation gets its own id.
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
/** Append an entry to the transcript (only with $CLAUDE_CONFIG_DIR). */
function record(entry) {
  if (!process.env.CLAUDE_CONFIG_DIR) return;
  const dir = path.join(process.env.CLAUDE_CONFIG_DIR, 'projects', process.cwd().replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const uuid = `${sessionId}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  fs.appendFileSync(path.join(dir, `${sessionId}.jsonl`), `${JSON.stringify({ ...entry, uuid, parentUuid: lastUuid, sessionId, cwd: process.cwd(), timestamp: new Date().toISOString() })}\n`);
  lastUuid = uuid;
}
const open = new Map(); // request id -> tool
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

function endTurnIfDone() {
  if (open.size) return;
  out({ type: 'result', subtype: 'success', is_error: false, result: 'done', session_id: sessionId });
}

readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let m;
  try { m = JSON.parse(line); } catch { return; }
  log({ in: m });
  if (m.type === 'control_request') {
    const r = m.request || {};
    const ok = (response) => out({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response } });
    if (r.subtype === 'initialize') ok({ current_permission_mode: mode });
    else if (r.subtype === 'get_settings') ok({ effective: {}, applied: {} });
    else if (r.subtype === 'set_permission_mode') {
      if (r.mode === 'bypassPermissions' && !launchedBypass) {
        out({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'Cannot set permission mode to bypassPermissions because the session was not launched with --dangerously-skip-permissions' } });
      } else if (process.env.FAKE_CLAUDE_REFUSE === r.mode) {
        out({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: `refused ${r.mode}` } });
      } else { mode = r.mode; ok({ mode }); }
    } else if (r.subtype === 'interrupt') { open.clear(); ok({}); endTurnIfDone(); }
    else out({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: 'unsupported' } });
    return;
  }
  if (m.type === 'control_response') {
    const id = m.response && m.response.request_id;
    if (open.has(id)) { open.delete(id); endTurnIfDone(); }
    return;
  }
  if (m.type === 'user') {
    turn += 1;
    out({ type: 'system', subtype: 'init', session_id: sessionId, permissionMode: mode });
    const text = (m.message.content || []).map((c) => c.text || '').join(' ');
    record({ type: 'user', message: { role: 'user', content: m.message.content } });
    const script = nextScript();
    if (script && script.write) {
      for (const [rel, content] of Object.entries(script.write)) fs.writeFileSync(rel, content);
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
});
