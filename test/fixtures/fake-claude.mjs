#!/usr/bin/env node
// A stand-in for `claude -p --input-format stream-json` in tests: it answers
// initialize, get_settings and set_permission_mode like Claude Code does
// (bypassPermissions only when the process was launched in it) and, for each
// user message, asks for each tool named in the message ("tools: Bash Edit")
// with can_use_tool, then ends the turn once every request is answered.
// Every launch appends its arguments and every line it reads to $FAKE_CLAUDE_LOG.
import fs from 'node:fs';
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
const sessionId = resume || 'fake-session-1';
const open = new Map(); // request id -> tool
let turn = 0;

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
