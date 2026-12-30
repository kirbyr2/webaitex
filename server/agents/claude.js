// Claude Code integration through the CLI's stream-json protocol.
//
// The CLI runs as the service user with its usual configuration directory and
// credentials. WebAiTeX adds no prompt: it forwards the user's message parts
// and lets the CLI load CLAUDE.md and settings natively.
import { spawn, execFile } from 'node:child_process';
import { plainLinks } from '../../shared/fileref.js';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { loadConfig } from '../config.js';
import { wrapForRepo, bwrapAvailable, CLAUDE_STATE_DIRS, sessionTempDir, releaseSessionTempDir } from '../sandbox.js';
import { COMPILE_INSTRUCTION } from './instructions.js';
import { isBuildCommand } from '../agentbuild.js';
import { addTook, lastReply, msOf } from '../../shared/chattimes.js';
import { FULL_ACCESS, autoDecision, modeKind, networkOn } from '../../shared/permission-modes.js';
import { claudeLimit, claudeResultLimit } from './ratelimit.js';

const PROJECTS = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

/**
 * Item ids of a message's blocks are `${message id}:${the block's index in the
 * whole message}` (thinking blocks count): the index stream events give.
 * Claude Code sends, and its transcript stores, each block as its own
 * assistant event, so the index is the number of blocks already seen for that
 * message plus the block's position in this event. The live conversation and
 * the history must agree: reply Notes and reading positions anchor to ids.
 * Returns the index of this event's first block.
 */
export function blockOffset(seen, msgId, count) {
  const base = seen.get(msgId) || 0;
  seen.set(msgId, base + count);
  return base;
}

export function projectSlug(cwd) {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

function cli() { return loadConfig().claudePath || 'claude'; }

// The sandbox, replaceable in tests (which run without bubblewrap).
export const deps = { wrapForRepo, bwrapAvailable };

/** Whether a managed or user policy turns bypassPermissions off (Claude Code's disableBypassPermissionsMode). */
export function bypassDisabledBy(settings) {
  const perms = ((settings && settings.effective) || {}).permissions || {};
  return perms.disableBypassPermissionsMode === 'disable';
}

/** Image blocks of a tool result (for example Read on a PNG). */
/**
 * The images a tool result outputs, as reply items. Images a tool merely read
 * from disk (the Read tool viewing an existing or user-submitted image) are
 * not output by the agent, so they are not shown again.
 */
export function toolResultImages(content, toolName = '') {
  if (!Array.isArray(content) || toolName === 'Read') return [];
  return content.filter((c) => c && c.type === 'image' && c.source && c.source.type === 'base64' && c.source.data)
    .map((c) => ({ mime: c.source.media_type || 'image/png', data: c.source.data }));
}

function lineReader(stream, onLine) {
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  rl.on('line', (l) => { if (l.trim()) onLine(l); });
}

// ---------------------------------------------------------------------------
// Capabilities: models, permission modes, sign-in status.

let modelCache = { models: [], fetchedAt: 0, permissionMode: null, bypassDisabled: false, account: null, error: null };

export async function fetchModels() {
  // One short-lived CLI process: its initialize response lists the models
  // (with their effort levels and fast-mode support) and get_settings reports
  // the model and effort the CLI itself would use by default.
  const res = await new Promise((resolve) => {
    let done = false;
    let p;
    let init = null;
    try {
      p = spawn(cli(), ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) { resolve({ error: e.message }); return; }
    const finish = (v) => { if (done) return; done = true; clearTimeout(timer); try { p.stdin.end(); p.kill(); } catch { /* gone */ } resolve(v); };
    const timer = setTimeout(() => finish(init || { error: 'Timed out reading the Claude Code model list' }), 30000);
    p.on('error', (e) => finish({ error: e.message }));
    lineReader(p.stdout, (l) => {
      let m; try { m = JSON.parse(l); } catch { return; }
      if (m.type !== 'control_response' || !m.response) return;
      if (m.response.request_id === 'init') {
        if (m.response.subtype !== 'success') { finish({ error: m.response.error || 'initialize failed' }); return; }
        init = m.response.response;
        p.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'settings', request: { subtype: 'get_settings' } })}\n`);
      } else if (m.response.request_id === 'settings') {
        finish({ ...init, settings: m.response.subtype === 'success' ? m.response.response : null });
      }
    });
    p.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'init', request: { subtype: 'initialize' } })}\n`);
  });
  if (res.error) { modelCache.error = res.error; return modelCache; }
  const models = (res.models || []).map((m) => ({
    id: m.value, model: m.resolvedModel || m.value, displayName: m.displayName || m.value, description: m.description || '',
    efforts: m.supportsEffort ? (m.supportedEffortLevels || []) : [], supportsAutoMode: !!m.supportsAutoMode,
    speeds: m.supportsFastMode ? [{ id: 'fast', name: 'Fast', description: '' }] : [],
  }));
  modelCache = {
    models,
    permissionMode: res.current_permission_mode || null,
    bypassDisabled: bypassDisabledBy(res.settings),
    nativeDefaults: nativeDefaults(models, res.settings, res.fast_mode_state),
    account: res.account || null,
    fetchedAt: Date.now(),
    error: null,
  };
  return modelCache;
}

/** The model, effort and speed the CLI uses when WebAiTeX passes none. */
export function nativeDefaults(models, settings, fastState) {
  const applied = (settings && settings.applied) || {};
  const effective = (settings && settings.effective) || {};
  // Prefer the entry the user's settings name (an alias such as "opus"),
  // then any entry that resolves to the applied model.
  const byAlias = effective.model && models.find((m) => m.id === effective.model && m.id !== 'default');
  const byModel = applied.model && models.find((m) => m.id !== 'default' && (m.model === applied.model || m.id === applied.model));
  const fallback = models.find((m) => m.id === 'default');
  const entry = byAlias || byModel || null;
  return {
    model: entry ? entry.id : null,
    modelName: entry ? entry.displayName : (fallback ? (fallback.description || '').split('·')[0].trim() || null : applied.model || null),
    effort: applied.effort || null,
    speed: fastState === 'on' ? 'fast' : 'standard',
  };
}

export function cachedModels() { return modelCache; }

let helpText = null;
function cliHelp() {
  if (!helpText) helpText = new Promise((resolve) => execFile(cli(), ['--help'], { timeout: 15000 }, (e, out) => resolve(String(out || ''))));
  return helpText;
}
let replayFlag = null;
/** Whether the installed CLI can echo stdin messages back (--replay-user-messages), which confirms a steer. */
export async function supportsReplay() {
  if (replayFlag === null) replayFlag = (await cliHelp()).includes('--replay-user-messages');
  return replayFlag;
}
/** What Remember this rule adds, as the CLI suggests it: "Bash(npm test:*)", a mode or folders. */
export function rulesText(list) {
  return (list || []).map((x) => (Array.isArray(x && x.rules) ? x.rules.map((r) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName)).join(', ')
    : Array.isArray(x && x.directories) ? x.directories.join(', ') : (x && x.mode) || '')).filter(Boolean).join(' · ');
}

let suggestionsFlag = null;
/** Whether the installed CLI has --prompt-suggestions (checked once). */
export async function supportsPromptSuggestions() {
  if (suggestionsFlag === null) suggestionsFlag = (await cliHelp()).includes('--prompt-suggestions');
  return suggestionsFlag;
}
const predictOn = () => (loadConfig().predictNext || {}).claude !== false;

let permissionModes = null;
export async function fetchPermissionModes() {
  if (permissionModes) return permissionModes;
  const help = await cliHelp();
  const m = /--permission-mode <mode>[\s\S]*?\(choices:([\s\S]*?)\)/.exec(help);
  const choices = m ? [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]) : ['default', 'acceptEdits', 'plan', 'bypassPermissions'];
  permissionModes = choices;
  return choices;
}

export async function authStatus() {
  return new Promise((resolve) => {
    execFile(cli(), ['auth', 'status'], { timeout: 15000 }, (err, stdout) => {
      try {
        const j = JSON.parse(String(stdout));
        resolve({ signedIn: !!j.loggedIn, method: j.authMethod || null, detail: j.email ? `${j.email}` : (j.authMethod || '') });
      } catch {
        resolve({ signedIn: false, detail: err ? err.message : 'Unknown sign-in status' });
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Goals (/goal): a session-scoped Stop hook. The CLI records each goal in the
// transcript as goal_status attachments (a sentinel when it is set or cleared,
// one entry per evaluation, met / failed when it ends) and restores the last
// unfinished one on --resume. A goal paused until the next message lives only
// in the running process (its /goal status reports it).

/** Tokens of one API message: input (cache writes included, cache reads not) plus output. */
export const claudeTokens = (u) => (u ? (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.output_tokens || 0) : 0);

/** The goal a transcript's goal_status attachments describe (the CLI's own restore rule). */
export function goalFromEntries(entries) {
  let goal = null;
  for (const e of entries) {
    const a = e && (e.type === 'attachment' || e.attachment) ? e.attachment : null;
    if (!a || a.type !== 'goal_status') continue;
    if (a.sentinel) {
      // Set (met: false) or cleared (met: true).
      goal = a.met ? null : { agent: 'claude', condition: a.condition || '', status: 'active', iterations: 0, lastReason: null, setAt: e.timestamp ? Date.parse(e.timestamp) : null };
      continue;
    }
    const base = goal && goal.condition === a.condition ? goal : { agent: 'claude', condition: a.condition || '', status: 'active', iterations: 0, lastReason: null, setAt: null };
    const iterations = Number.isInteger(a.iterations) ? a.iterations : base.iterations + 1;
    goal = { ...base, iterations, lastReason: a.reason || base.lastReason, status: a.met ? 'met' : a.failed ? 'failed' : 'active' };
    if (a.met || a.failed) Object.assign(goal, { durationMs: a.durationMs ?? null, tokens: a.tokens ?? null });
  }
  return goal;
}

export async function transcriptGoal(id) {
  const file = await findSessionFile(id);
  if (!file) return null;
  const text = await fsp.readFile(file, 'utf8');
  const entries = [];
  for (const line of text.split('\n')) { if (line.includes('goal_status')) { try { entries.push(JSON.parse(line)); } catch { /* partial */ } } }
  return goalFromEntries(entries);
}

/** The /goal status text ("Goal active: … (3 turns)\nLast check: …", "Goal paused: …", "No goal set…"). */
export function parseGoalStatus(text, prev = null) {
  const t = String(text || '');
  if (/^No goal set/.test(t)) return null;
  const m = /^Goal (active|paused): ([\s\S]*?) \((not yet evaluated|(\d+) turns?)\)/.exec(t);
  if (!m) return prev;
  const last = /\nLast check: ([\s\S]*?)(?:\nSend a message to continue|\nClaude's reason:|$)/.exec(t);
  const why = /\nClaude's reason: ([\s\S]*)$/.exec(t);
  return { agent: 'claude', condition: m[2], status: m[1], iterations: m[4] ? Number(m[4]) : 0, lastReason: last ? last[1].trim() : null, pausedReason: why ? why[1].trim() : null, setAt: prev && prev.condition === m[2] ? prev.setAt : null };
}

// ---------------------------------------------------------------------------
// Live session process.

export class ClaudeSession extends EventEmitter {
  constructor({ repo, sessionId = null, settings = {}, cli: cliPath = null }) {
    super();
    this.cliPath = cliPath; // tests: a stand-in for the CLI
    this.agent = 'claude';
    this.repo = repo;
    this.sessionId = sessionId;
    this.settings = { ...settings };
    this.proc = null;
    this.running = false;
    this.pendingControl = new Map();
    this.permissionRequests = new Map();
    this.turnItems = new Map();
    this.blocksSeen = new Map(); // message id -> blocks seen (blockOffset)
    this.spawnArgs = null;
    this.tmpDir = null;
    // Follow-ups written to the CLI during a turn, by message uuid, until it takes them.
    this.pendingSteers = new Map();
    // Tokens reported per API message (the same message repeats its usage).
    this.usageSeen = new Map();
    // The permission mode of the running process (as Claude Code reports
    // it), whether it runs in the sandbox, and WebAiTeX's own answers to tool
    // requests for the rest of the current turn ('allow' | 'deny' | null).
    this.procMode = null;
    this.procSandboxed = false;
    this.procFull = false;
    this.autoMode = null;
    this.modeSeq = 0;
    // Automatic decisions and refused mode changes, for the chat (newest last).
    this.autoLog = [];
  }

  setGoal(goal) {
    this.goal = goal;
    this.emit('event', { type: 'goal', goal });
  }

  /** Usage of one API message: report what it adds to what was already counted. */
  countUsage(id, usage) {
    if (!id || !usage) return;
    const prev = this.usageSeen.get(id) || { input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 };
    const next = {
      input_tokens: Math.max(prev.input_tokens, usage.input_tokens || 0),
      cache_creation_input_tokens: Math.max(prev.cache_creation_input_tokens, usage.cache_creation_input_tokens || 0),
      output_tokens: Math.max(prev.output_tokens, usage.output_tokens || 0),
    };
    this.usageSeen.set(id, next);
    if (this.usageSeen.size > 2000) this.usageSeen.delete(this.usageSeen.keys().next().value);
    const delta = claudeTokens(next) - claudeTokens(prev);
    if (delta > 0) this.emit('event', { type: 'usage', tokens: delta });
  }

  /** Output the CLI starts by itself (no message of ours running): a turn of its own. */
  autoTurn() {
    if (this.running || this.command) return;
    this.running = true;
    this.turnOpen = true;
    this.emit('event', { type: 'turn_started', auto: true });
  }

  /** Where a path the agent reported lives on the host (its /tmp is private). */
  hostPath(p) {
    // Inside the sandbox /tmp is this session's temporary directory, except
    // for the working directory itself, which is bound at its real path.
    const inside = (dir) => dir && (p === dir || p.startsWith(dir + path.sep));
    if (inside(this.repo)) return p;
    if (this.tmpDir && this.sandboxed && (p === '/tmp' || p.startsWith('/tmp/'))) return path.join(this.tmpDir, p.slice(5));
    return p;
  }

  /**
   * How the next process starts: its --permission-mode and whether it runs
   * in the sandbox. Full access is bypassPermissions without the sandbox;
   * Allow all (in sandbox) is bypassPermissions inside it, and falls back to
   * default (never to more) when the sandbox or the policy does not allow it.
   */
  launchPlan() {
    const mode = this.settings.permissionMode || null;
    if (mode === FULL_ACCESS) return { permissionMode: 'bypassPermissions', sandbox: false };
    if (mode === 'bypassPermissions') {
      const why = this.allowAllUnavailable();
      if (why) return { permissionMode: 'default', sandbox: true, refused: why };
    }
    return { permissionMode: mode, sandbox: true };
  }

  /** Why Allow all (in sandbox) cannot be used here, or null: 'no-sandbox' | 'policy'. */
  allowAllUnavailable() {
    if (!deps.bwrapAvailable()) return 'no-sandbox';
    if (modelCache.bypassDisabled || this.bypassDisabled) return 'policy';
    return null;
  }

  buildArgs(launch = this.launchPlan()) {
    const a = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--permission-prompt-tool', 'stdio'];
    if (this.sessionId) a.push('--resume', this.sessionId);
    // Branch conversation: the first process forks the source session at the selected reply.
    else if (this.forkFrom) a.push('--resume', this.forkFrom.sessionId, '--fork-session', '--resume-session-at', this.forkFrom.at);
    if (this.settings.model) a.push('--model', this.settings.model);
    if (this.settings.effort) a.push('--effort', this.settings.effort);
    // WebAiTeX builds the paper itself: compile checks go to the session's $TMPDIR.
    a.push('--append-system-prompt', COMPILE_INSTRUCTION);
    if (launch.permissionMode) a.push('--permission-mode', launch.permissionMode);
    // Web tools off: the model does not get WebFetch and WebSearch, in every mode.
    if (!networkOn(this.settings, 'claude')) a.push('--disallowedTools', 'WebFetch', 'WebSearch');
    // Fast mode is a setting; the flag settings layer is how a non-interactive
    // session opts in or out of it.
    if (this.settings.speed) a.push('--settings', JSON.stringify({ fastMode: this.settings.speed === 'fast' }));
    // Next-message suggestions arrive as prompt_suggestion messages after each turn.
    if (predictOn() && suggestionsFlag) a.push('--prompt-suggestions');
    // Echo stdin messages when the CLI takes them: confirms a steered follow-up.
    if (replayFlag) a.push('--replay-user-messages');
    return a;
  }

  start() {
    if (this.proc) return;
    const launch = this.launchPlan();
    const args = this.buildArgs(launch);
    if (!this.tmpDir) this.tmpDir = sessionTempDir('claude');
    const bin = this.cliPath || cli();
    const wrapped = launch.sandbox ? deps.wrapForRepo(bin, args, this.repo, { stateDirs: CLAUDE_STATE_DIRS, tmpDir: this.tmpDir }) : { cmd: bin, args, sandboxed: false };
    this.sandboxed = wrapped.sandboxed;
    this.procSandboxed = wrapped.sandboxed;
    this.procFull = !launch.sandbox;
    this.procMode = launch.permissionMode || null;
    this.autoMode = null;
    this.spawnArgs = { command: [bin, ...args].join(' '), sandboxed: wrapped.sandboxed, cwd: this.repo };
    // A usage limit ends the turn with its error (WebAiTeX holds the queue until the reset):
    // the CLI's own retry watchdog would keep the request waiting instead.
    const env = { ...process.env };
    delete env.CLAUDE_CODE_RETRY_WATCHDOG;
    const p = spawn(wrapped.cmd, wrapped.args, { cwd: this.repo, stdio: ['pipe', 'pipe', 'pipe'], env });
    this.proc = p;
    this.spawnKey = this.settingsKey();
    if (launch.refused) this.permissionError('bypassPermissions', launch.refused);
    let stderr = '';
    p.stderr.on('data', (d) => { stderr = (stderr + d).slice(-4000); });
    p.on('error', (e) => { this.emit('event', { type: 'error', message: `Could not start Claude Code: ${e.message}` }); });
    p.on('close', (code) => {
      // A process replaced after a settings change exits late; it must not
      // touch the process (and turn) that replaced it.
      if (this.proc !== p) return;
      this.proc = null;
      this.autoMode = null;
      for (const [, st] of this.pendingSteers) this.emit('event', { type: 'steer_failed', clientId: st.clientId, error: 'Claude Code exited before it took the message' });
      this.pendingSteers.clear();
      if (this.running) {
        this.running = false;
        this.emit('event', { type: 'turn_completed', status: 'failed', error: `Claude Code exited (${code}). ${stderr.trim().split('\n').slice(-3).join(' ')}`, limit: this.turnLimit || null, didWork: !!this.turnWork });
      }
      this.emit('exit', code);
    });
    lineReader(p.stdout, (l) => { if (this.proc === p) this.onLine(l); });
    this.initPromise = this.control({ subtype: 'initialize' });
    this.initPromise.catch(() => {});
    this.initPromise.then((r) => {
      if (this.proc !== p) return undefined;
      this.initInfo = r;
      if (r && r.current_permission_mode) this.procMode = r.current_permission_mode;
      this.emitPermState();
      return this.reportSettings();
    }).catch(() => {});
  }

  /** Tell the UI which model, effort, speed and permission mode this process actually uses. */
  async reportSettings() {
    const r = await this.control({ subtype: 'get_settings' });
    const applied = (r && r.applied) || {};
    this.bypassDisabled = bypassDisabledBy(r);
    this.native = {
      model: applied.model || null, effort: applied.effort || null,
      speed: this.initInfo && this.initInfo.fast_mode_state === 'on' ? 'fast' : 'standard',
      permissionMode: (this.initInfo && this.initInfo.current_permission_mode) || null,
    };
    this.emit('event', { type: 'native_settings', settings: this.native });
  }

  control(request) {
    const id = `req_${crypto.randomBytes(6).toString('hex')}`;
    return new Promise((resolve, reject) => {
      this.pendingControl.set(id, { resolve, reject });
      this.write({ type: 'control_request', request_id: id, request });
    });
  }

  write(obj) {
    if (!this.proc) this.start();
    this.proc.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.type === 'control_response') {
      const r = m.response || {};
      const w = this.pendingControl.get(r.request_id);
      if (w) { this.pendingControl.delete(r.request_id); if (r.subtype === 'success') w.resolve(r.response || {}); else w.reject(new Error(r.error || 'control request failed')); }
      return;
    }
    if (m.type === 'control_request') { this.onControlRequest(m); return; }
    if (m.type === 'control_cancel_request') {
      this.permissionRequests.delete(m.request_id);
      this.emit('event', { type: 'approval_resolved', requestId: m.request_id });
      return;
    }
    if (m.session_id && m.session_id !== this.sessionId) {
      this.sessionId = m.session_id;
      this.emit('event', { type: 'session', sessionId: m.session_id });
    }
    // A /goal status or clear command: its reply is the command's result, not a turn.
    if (this.command) {
      if (m.type === 'assistant' && m.message) this.command.text += userText(m.message.content);
      if (m.type === 'result') { const c = this.command; this.command = null; c.resolve(c.text); }
      return;
    }
    switch (m.type) {
      case 'rate_limit_event': {
        // The request was refused by a usage limit: the turn ends with it (see turn_completed).
        const l = claudeLimit(m);
        if (l) this.turnLimit = l;
        break;
      }
      case 'system':
        if (m.subtype === 'init') {
          this.forkFrom = null;
          this.emit('event', { type: 'session', sessionId: m.session_id, model: m.model, permissionMode: m.permissionMode });
        }
        break;
      case 'stream_event': {
        const ev = m.event || {};
        if (m.parent_tool_use_id) break;
        if (ev.type === 'message_start') this.autoTurn();
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
          this.emit('event', { type: 'text_delta', itemId: `${this.curMsgId || 'msg'}:${ev.index}`, text: ev.delta.text });
        } else if (ev.type === 'message_start') {
          this.curMsgId = ev.message && ev.message.id;
          this.countUsage(this.curMsgId, ev.message && ev.message.usage);
        } else if (ev.type === 'message_delta' && ev.usage) {
          this.countUsage(this.curMsgId, ev.usage);
        }
        break;
      }
      case 'assistant': {
        if (m.parent_tool_use_id) break;
        const msg = m.message || {};
        if (msg.model === '<synthetic>') {
          // Local command output: /goal set, status and clear report here.
          const text = userText(msg.content);
          if (/^Goal set: /.test(text)) this.setGoal({ agent: 'claude', condition: text.slice(10), status: 'active', iterations: 0, lastReason: null, setAt: Date.now() });
          else if (/^Goal cleared: |^No goal set/.test(text)) this.setGoal(null);
          else if (/^Goal (active|paused): /.test(text)) this.setGoal(parseGoalStatus(text, this.goal));
        } else {
          this.countUsage(msg.id, msg.usage);
          // The turn did work before any limit: its continuation is queued, not the message again.
          if ((msg.content || []).some((b) => (b.type === 'text' && b.text && b.text.trim()) || b.type === 'tool_use')) this.turnWork = true;
        }
        const first = blockOffset(this.blocksSeen, msg.id, (msg.content || []).length);
        (msg.content || []).forEach((block, i) => {
          if (block.type === 'text') this.emit('event', { type: 'item', item: { id: `${msg.id}:${first + i}`, kind: 'assistant', text: block.text } });
          else if (block.type === 'tool_use') {
            this.turnItems.set(block.id, block);
            // An agent's own TeX build: WebAiTeX's builds wait for it.
            if (block.name === 'Bash' && block.input && isBuildCommand(block.input.command)) this.emit('event', { type: 'build_command', id: block.id, running: true });
            const w = toolWrites(block.name, block.input);
            if (w) this.emit('event', { type: 'writes', id: block.id, running: true, ...w });
            this.emit('event', { type: 'item', item: { id: block.id, kind: 'tool', title: toolTitle(block.name, block.input), detail: JSON.stringify(block.input, null, 2), status: 'running' } });
          }
        });
        break;
      }
      case 'user': {
        const msg = m.message || {};
        // A steered follow-up echoed back: inside the running turn, or as the next turn after it ended.
        if (m.uuid && this.pendingSteers.has(m.uuid)) {
          const st = this.pendingSteers.get(m.uuid);
          this.pendingSteers.delete(m.uuid);
          const mode = this.turnOpen ? 'active' : 'next';
          this.turnOpen = true;
          this.running = true;
          this.emit('event', { type: 'user_message', clientId: st.clientId, mode, text: userText(msg.content) });
          break;
        }
        // A goal evaluation that found the condition unmet: the loop continues.
        if (m.isSynthetic && Array.isArray(msg.content)) {
          const fb = userText(msg.content);
          if (fb.startsWith('Stop hook feedback:\n[') && this.goal) {
            const cond = this.goal.condition;
            const head = `Stop hook feedback:\n[${cond}]: `;
            this.setGoal({ ...this.goal, status: 'active', iterations: (this.goal.iterations || 0) + 1, lastReason: fb.startsWith(head) ? fb.slice(head.length) : fb.replace(/^Stop hook feedback:\n/, '') });
          }
        }
        if (Array.isArray(msg.content)) {
          for (const b of msg.content) {
            if (b.type === 'tool_result') {
              const block = this.turnItems.get(b.tool_use_id);
              if (block && block.name === 'Bash') this.emit('event', { type: 'build_command', id: b.tool_use_id, running: false });
              if (block && toolWrites(block.name, block.input)) this.emit('event', { type: 'writes', id: b.tool_use_id, running: false });
              const out = Array.isArray(b.content) ? b.content.map((c) => c.text || '').join('\n') : String(b.content || '');
              this.emit('event', { type: 'item', item: { id: b.tool_use_id, kind: 'tool', title: block ? toolTitle(block.name, block.input) : 'Tool', detail: block ? JSON.stringify(block.input, null, 2) : '', output: out.slice(0, 20000), status: b.is_error ? 'failed' : 'completed' } });
              toolResultImages(b.content, block && block.name).forEach((img, k) => this.emit('event', { type: 'item', item: { id: `${b.tool_use_id}:image${k}`, kind: 'image', ...img } }));
            }
          }
        }
        break;
      }
      case 'prompt_suggestion':
        if (predictOn() && typeof m.suggestion === 'string' && m.suggestion.trim()) this.emit('event', { type: 'suggestion', text: m.suggestion.trim() });
        break;
      case 'result': {
        this.turnOpen = false;
        this.blocksSeen.clear();
        // A follow-up the CLI has not taken yet starts the next turn by itself: the conversation stays busy.
        const continues = this.pendingSteers.size > 0;
        this.running = continues;
        // Automatic answers belong to the turn; the next one starts in the selected mode.
        if (!continues && this.autoMode) { this.autoMode = null; this.emitPermState(); }
        const limit = this.turnLimit || claudeResultLimit(m);
        this.emit('event', {
          type: 'turn_completed', status: m.is_error || limit ? 'failed' : 'completed', error: m.is_error ? (m.result || m.subtype) : limit ? 'Usage limit reached' : null, result: m.result, usage: m.usage, costUsd: m.total_cost_usd, continues, goalTurn: !!this.goal,
          limit: limit || null, didWork: !!this.turnWork,
        });
        if (!continues) { this.turnLimit = null; this.turnWork = false; this.refreshContext(); }
        // A goal that was met or found impossible is recorded in the transcript.
        if (this.goal && this.sessionId) transcriptGoal(this.sessionId).then((g) => { if (!this.running && g && g.condition === this.goal?.condition) this.setGoal(g.status === 'active' ? { ...this.goal, ...g, status: this.goal.status } : g); }).catch(() => {});
        break;
      }
      default:
        break;
    }
  }

  onControlRequest(m) {
    const req = m.request || {};
    if (req.subtype === 'can_use_tool') {
      const requestId = m.request_id;
      this.permissionRequests.set(requestId, req);
      const isQuestion = req.tool_name === 'AskUserQuestion';
      // The conversation switched to Allow all or Deny all during this turn: WebAiTeX answers.
      const auto = this.autoFor(req);
      if (auto) { this.answerAuto(requestId, auto); return; }
      this.emit('event', {
        type: 'approval_request', requestId,
        kind: isQuestion ? 'question' : 'tool',
        title: isQuestion ? 'Claude asks' : `Allow ${req.tool_name}?`,
        detail: isQuestion ? '' : (req.decision_reason || req.description || ''),
        tool: req.tool_name,
        input: req.input,
        questions: isQuestion ? (req.input && req.input.questions) || [] : null,
        options: isQuestion ? [] : [
          { id: 'allow', label: 'Allow' },
          ...(req.permission_suggestions && req.permission_suggestions.length ? [{ id: 'always', label: 'Remember this rule', scope: rulesText(req.permission_suggestions) }] : []),
          { id: 'deny', label: 'Deny' },
        ],
      });
      return;
    }
    // Unknown host requests: report unsupported.
    this.write({ type: 'control_response', response: { subtype: 'error', request_id: m.request_id, error: `Unsupported request: ${req.subtype}` } });
  }

  respondApproval(requestId, decision, answers) {
    const req = this.permissionRequests.get(requestId);
    if (!req) return false;
    this.permissionRequests.delete(requestId);
    let response;
    if (decision === 'deny') response = { behavior: 'deny', message: 'The user denied this action.' };
    else {
      response = { behavior: 'allow', updatedInput: answers ? { ...req.input, answers } : req.input };
      if (decision === 'always' && req.permission_suggestions) response.updatedPermissions = req.permission_suggestions;
    }
    this.write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
    this.emit('event', { type: 'approval_resolved', requestId });
    return true;
  }

  /** Apply settings; restarts the idle process with --resume when they change. */
  applySettings(settings) {
    if (this.running && settings && 'permissionMode' in settings && (settings.permissionMode || null) !== (this.settings.permissionMode || null)) {
      this.changeSettings(settings).catch(() => {});
      return;
    }
    this.settings = { ...this.settings, ...settings };
    if (this.proc && !this.running && this.spawnKey !== this.settingsKey()) this.stopProcess();
  }

  /** The settings that are command-line flags of the process. */
  settingsKey() {
    return JSON.stringify([...['model', 'effort', 'speed', 'permissionMode'].map((k) => this.settings[k] || null), networkOn(this.settings, 'claude'), predictOn() && !!suggestionsFlag]);
  }

  // -------------------------------------------------------------------------
  // Permission mode changes.
  //
  // Idle: the next turn starts a process in the selected mode (--resume keeps
  // the conversation). During a turn the process keeps running, so the task,
  // its history and open requests stay:
  // - Allow all (in sandbox): WebAiTeX allows the turn's open and later tool
  //   requests, once each, if the process runs in the sandbox and policy
  //   permits bypassPermissions. The CLI still applies its own deny rules
  //   and Plan (a Plan process stays in Plan; ExitPlanMode is the user's).
  // - Deny all: dontAsk, set live; WebAiTeX denies the open requests and any
  //   later one for the rest of the turn.
  // - Full access, or leaving it: from the next turn.
  // - Any other mode: Claude Code's set_permission_mode, live.
  // Questions (AskUserQuestion) are never answered automatically. Any change,
  // the end of the turn, Stop or the process exiting ends automatic answers.

  /** A settings change from the menu or a permission card (any time). */
  async changeSettings(patch) {
    const before = this.settings.permissionMode || null;
    this.settings = { ...this.settings, ...patch };
    const after = this.settings.permissionMode || null;
    if (!this.proc || !this.running) {
      this.autoMode = null;
      if (this.proc && !this.running && this.spawnKey !== this.settingsKey()) this.stopProcess();
      this.emitPermState();
      return this.permState();
    }
    if (before !== after) {
      this.autoMode = null;
      const seq = ++this.modeSeq;
      try { await this.applyLiveMode(after, seq); } finally { if (seq === this.modeSeq) this.emitPermState(); }
    }
    return this.permState();
  }

  async applyLiveMode(mode, seq) {
    if (mode === FULL_ACCESS || this.procFull) return; // the next turn
    const kind = modeKind('claude', mode);
    if (kind === 'allow') {
      const why = !this.procSandboxed ? 'no-sandbox' : this.allowAllUnavailable();
      if (why) { this.permissionError(mode, why); return; }
      // In dontAsk the CLI denies without asking: requests must reach WebAiTeX.
      if (this.procMode === 'dontAsk' && !(await this.setLiveMode('default'))) return;
      if (seq !== this.modeSeq || !this.running) return;
      this.autoMode = 'allow';
      this.answerPending();
      return;
    }
    if (kind === 'deny') {
      this.autoMode = 'deny';
      this.answerPending();
      await this.setLiveMode('dontAsk');
      return;
    }
    await this.setLiveMode(mode || modelCache.permissionMode || 'default');
  }

  /** Claude Code's set_permission_mode on the running process; false (and an error in the chat) when it refuses. */
  async setLiveMode(mode) {
    try {
      const r = await Promise.race([
        this.control({ subtype: 'set_permission_mode', mode }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('Claude Code did not answer the permission mode change')), 10_000)),
      ]);
      this.procMode = (r && r.mode) || mode;
      return true;
    } catch (e) {
      this.permissionError(mode, e.message);
      return false;
    }
  }

  /** WebAiTeX's answer to a tool request in the current turn, or null when it waits for the user. */
  autoFor(req) {
    if (!this.autoMode || !this.running) return null;
    return autoDecision('claude', this.autoMode === 'allow' ? 'bypassPermissions' : 'dontAsk', { question: req.tool_name === 'AskUserQuestion', planExit: req.tool_name === 'ExitPlanMode' });
  }

  answerPending() {
    for (const [id, req] of [...this.permissionRequests]) {
      const d = this.autoFor(req);
      if (d) this.answerAuto(id, d);
    }
  }

  /** Answer a request on the conversation's behalf (once) and record it in the chat. */
  answerAuto(requestId, decision) {
    const req = this.permissionRequests.get(requestId);
    if (!req) return;
    this.permissionRequests.delete(requestId);
    const response = decision === 'allow'
      ? { behavior: 'allow', updatedInput: req.input }
      : { behavior: 'deny', message: 'Denied automatically: this conversation\'s permission mode is Deny all.' };
    this.write({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response } });
    this.emit('event', { type: 'approval_resolved', requestId });
    this.record({ type: 'auto_answer', requestId, decision, tool: req.tool_name, mode: decision === 'allow' ? 'bypassPermissions' : 'dontAsk' });
  }

  /** A mode the running process or the next one could not use; permissions stay as they were. */
  permissionError(mode, reason) {
    this.record({ type: 'permission_error', mode, reason, effective: this.activeMode() });
  }

  record(ev) {
    const entry = { id: `auto-${crypto.randomBytes(5).toString('hex')}`, at: Date.now(), ...ev };
    this.autoLog.push(entry);
    if (this.autoLog.length > 200) this.autoLog.shift();
    this.emit('event', { ...entry, noteId: entry.id, type: ev.type });
  }

  /** The mode the running process works in now, as a stored value (null: no process). */
  activeMode() {
    if (!this.proc) return null;
    if (this.procFull) return FULL_ACCESS;
    if (this.autoMode === 'allow') return 'bypassPermissions';
    if (this.autoMode === 'deny') return 'dontAsk';
    return this.procMode;
  }

  permState() {
    return { running: !!this.running, active: this.activeMode(), sandboxed: !!this.procSandboxed, plan: this.procMode === 'plan', allowAll: this.allowAllUnavailable() || 'ok' };
  }

  emitPermState() { this.emit('event', { type: 'permission_state', state: this.permState() }); }

  stopProcess() {
    const p = this.proc;
    this.proc = null;
    if (p) { try { p.stdin.end(); p.kill(); } catch { /* gone */ } }
  }

  /** Send a user turn. parts: [{type:'text'|'image', ...}] */
  async send(parts) {
    if (this.running) throw new Error('A task is already running in this conversation');
    await supportsPromptSuggestions();
    await supportsReplay();
    // Settings changed while a turn was running take effect now (--resume keeps the conversation).
    if (this.proc && this.spawnKey !== this.settingsKey()) this.stopProcess();
    if (!this.proc) this.start();
    this.running = true;
    const content = [];
    for (const p of parts) {
      if (p.type === 'text') { if (p.text) content.push({ type: 'text', text: p.text }); }
      else if (p.type === 'image') content.push({ type: 'image', source: { type: 'base64', media_type: p.mime || 'image/png', data: p.data } });
    }
    if (!content.length) content.push({ type: 'text', text: '' });
    this.turnOpen = true;
    this.turnLimit = null;
    this.turnWork = false;
    this.write({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null, session_id: this.sessionId || '' });
    return {
      agent: 'claude', cwd: this.repo, sessionId: this.sessionId, model: this.settings.model || '(native default)',
      effort: this.settings.effort || '(native default)', speed: this.settings.speed || '(native default)', permissionMode: this.settings.permissionMode || '(native default)',
      command: this.spawnArgs ? this.spawnArgs.command : null, sandbox: this.spawnArgs && this.spawnArgs.sandboxed ? 'bubblewrap (writes limited to the repository)' : 'none',
    };
  }

  /**
   * Context usage (update28) from the CLI itself (the get_context_usage
   * control request, as /context shows it): { used, max, percent }, reported
   * to the conversation. Unavailable (an older CLI, no process): nothing.
   */
  async refreshContext() {
    if (!this.proc) return this.context || null;
    try {
      let timer;
      const r = await Promise.race([this.control({ subtype: 'get_context_usage', detail: 'summary' }), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('timeout')), 10_000); })]).finally(() => clearTimeout(timer));
      if (r && r.maxTokens > 0 && r.totalTokens >= 0) {
        this.context = { used: r.totalTokens, max: r.maxTokens, percent: Math.round((r.totalTokens / r.maxTokens) * 1000) / 10, at: Date.now() };
        this.emit('event', { type: 'context', context: this.context });
      }
    } catch { /* unavailable: no reminder */ }
    return this.context || null;
  }

  /** /compact in the same conversation, after checking that this CLI offers it in stream-json mode. */
  async compact() {
    if (this.running) throw new Error('Claude Code is working; wait until it finishes');
    if (!this.sessionId) throw new Error('This conversation has no messages yet');
    await supportsPromptSuggestions();
    await supportsReplay();
    if (this.proc && this.spawnKey !== this.settingsKey()) this.stopProcess();
    if (!this.proc) this.start();
    const info = await this.initPromise.catch(() => null);
    if (!info || !(info.commands || []).some((c) => c && c.name === 'compact')) throw new Error('This Claude Code version does not offer /compact here');
    this.emit('event', { type: 'compacting', active: true });
    try {
      await this.goalCommand('/compact', { timeoutMs: 15 * 60_000, what: 'compact' });
    } finally {
      this.emit('event', { type: 'compacting', active: false });
    }
    return this.refreshContext();
  }

  /** A local command (/goal, /compact) on the idle process; resolves with its output text. */
  async goalCommand(text, { timeoutMs = 30_000, what = 'goal' } = {}) {
    if (this.running) throw new Error('Claude Code is working; Stop it first or wait until it finishes');
    if (this.command) throw new Error(what === 'goal' ? 'Another goal command is running' : 'Another command is running');
    await supportsPromptSuggestions();
    await supportsReplay();
    if (this.proc && this.spawnKey !== this.settingsKey()) this.stopProcess();
    if (!this.proc) this.start();
    const out = await Promise.race([
      new Promise((resolve) => {
        this.command = { text: '', resolve };
        this.write({ type: 'user', message: { role: 'user', content: [{ type: 'text', text }] }, parent_tool_use_id: null, session_id: this.sessionId || '' });
      }),
      new Promise((_, rej) => setTimeout(() => { this.command = null; rej(new Error(what === 'goal' ? 'Claude Code did not answer the goal command' : 'Claude Code did not finish compacting')); }, timeoutMs)),
    ]);
    return out;
  }

  /** /goal: the CLI's own status of the goal (condition, turns evaluated, last check, paused). */
  async goalStatus() {
    const text = await this.goalCommand('/goal');
    this.setGoal(/^No goal set/.test(text) ? null : parseGoalStatus(text, this.goal));
    return this.goal || null;
  }

  /** /goal clear */
  async goalClear() {
    const text = await this.goalCommand('/goal clear');
    if (!/^Goal cleared|^No goal set/.test(text)) throw new Error(text || 'Claude Code did not confirm clearing the goal');
    this.setGoal(null);
    return null;
  }

  /**
   * Stop: the CLI's interrupt request ends the running query, a goal loop
   * included; the goal stays set and resumes only with the next message.
   * Confirmed once the query's result arrived and nothing started again.
   */
  async stop() {
    if (this.autoMode) { this.autoMode = null; this.emitPermState(); }
    if (!this.running) return { stopped: true, goal: this.goal || null, already: true };
    if (this.stopping) return this.stopping;
    this.stopping = (async () => {
      try {
        const r = await Promise.race([this.control({ subtype: 'interrupt' }), new Promise((_, rej) => setTimeout(() => rej(new Error('Claude Code did not answer the interrupt request')), 20_000))]);
        void r;
        const t0 = Date.now();
        while (this.running && Date.now() - t0 < 30_000) await new Promise((res) => setTimeout(res, 100));
        if (this.running) throw new Error('Claude Code is still working after the interrupt');
        await new Promise((res) => setTimeout(res, 1000));
        if (this.running) throw new Error('Claude Code started working again after the interrupt');
        return { stopped: true, goal: this.goal || null };
      } finally { this.stopping = null; }
    })();
    return this.stopping;
  }

  /**
   * Steer: write the follow-up to the running CLI. It takes it into the
   * active turn at its next step (echoed back with our uuid); a turn that
   * ends first runs it as the next turn. Delivery is reported by events.
   */
  async steer(parts, clientId) {
    if (!this.running || !this.proc) throw new Error('No reply is running to steer');
    if (!(await supportsReplay()) || !this.spawnArgs || !this.spawnArgs.command.includes('--replay-user-messages')) {
      throw new Error('This Claude Code process cannot confirm a steered message; it stays queued until the reply finishes');
    }
    const content = [];
    for (const p of parts) {
      if (p.type === 'text') { if (p.text) content.push({ type: 'text', text: p.text }); }
      else if (p.type === 'image') content.push({ type: 'image', source: { type: 'base64', media_type: p.mime || 'image/png', data: p.data } });
    }
    if (!content.length) throw new Error('The message is empty');
    const uuid = crypto.randomUUID();
    this.pendingSteers.set(uuid, { clientId });
    this.write({ type: 'user', uuid, message: { role: 'user', content }, parent_tool_use_id: null, session_id: this.sessionId || '' });
    return { status: 'pending' };
  }

  /**
   * Rewind the conversation to before a user message (pencil edit, Retry):
   * a rewind_conversation control request on the session's own process,
   * interrupting a running turn. Requires rewound: true; file checkpoints
   * are left alone.
   */
  async rewindTo(target) {
    if (!target || !target.messageUuid) throw new Error('This message has no native id; reload the conversation and try again');
    if (!this.sessionId) throw new Error('The conversation has not started yet');
    if (this.proc && !this.running && this.spawnKey !== this.settingsKey()) this.stopProcess();
    // Claude Code refuses later turns it cannot tell were seen (stale_target):
    // name the newest user message, after checking that the view showed every
    // user message native history holds.
    const hist = await readSession(this.sessionId).catch(() => null);
    const users = ((hist && hist.messages) || []).filter((m) => m.role === 'user' && /^[0-9a-f-]{36}$/i.test(m.id || ''));
    if (Number.isInteger(target.seenUserCount) && users.length > target.seenUserCount) {
      throw new Error('The conversation has messages this view has not shown; reload it and edit again');
    }
    const lastSeen = users.length ? users[users.length - 1].id : null;
    if (!this.proc) this.start();
    const r = await Promise.race([
      this.control({ subtype: 'rewind_conversation', target_message_uuid: target.messageUuid, interrupt_if_running: true, ...(lastSeen ? { last_seen_user_message_uuid: lastSeen } : {}) }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Claude Code did not answer the rewind request')), 60_000)),
    ]);
    if (!r || r.rewound !== true) throw new Error((r && (r.reason || r.error || r.message)) || 'Claude Code did not rewind the conversation');
    const t0 = Date.now();
    while (this.running && Date.now() - t0 < 15_000) await new Promise((res) => setTimeout(res, 100));
    this.running = false;
    this.turnOpen = false;
    return r;
  }

  /** /btw: a side question about the conversation, answered outside its history. */
  async sideQuestion(question) {
    if (!this.sessionId && !this.proc) throw new Error('The conversation has not started yet');
    if (!this.proc) this.start();
    return Promise.race([
      this.control({ subtype: 'side_question', question }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('Claude Code did not answer the side question')), 180_000)),
    ]);
  }

  close() {
    if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch { /* gone */ } }
    this.proc = null;
    releaseSessionTempDir(this.tmpDir);
    this.tmpDir = null;
  }
}

// Tools that write nothing in the repository.
const READ_ONLY = new Set(['Read', 'Grep', 'Glob', 'LS', 'WebFetch', 'WebSearch', 'TodoWrite', 'TodoRead', 'TaskCreate', 'TaskUpdate', 'TaskList', 'TaskGet', 'TaskOutput', 'TaskStop', 'BashOutput', 'KillShell', 'AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode', 'ToolSearch', 'NotebookRead', 'ListMcpResourcesTool', 'ReadMcpResourceTool']);
/** What a tool call may write: { files } it names, { files: null } anything (a shell command, a subagent, an MCP tool), null nothing. */
export function toolWrites(name, input) {
  const i = input || {};
  if (['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(name)) { const f = i.file_path || i.notebook_path; return typeof f === 'string' && f ? { files: [f] } : null; }
  if (READ_ONLY.has(name)) return null;
  return { files: null, ...(i.run_in_background ? { background: true } : {}) };
}

function toolTitle(name, input = {}) {
  const i = input || {};
  const s = i.file_path || i.path || i.command || i.pattern || i.url || i.description || '';
  return `${name}${s ? ` ${String(s).slice(0, 120)}` : ''}`;
}

// ---------------------------------------------------------------------------
// Native history.

async function readHead(file, bytes) {
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await fh.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally { await fh.close(); }
}

function userText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.filter((b) => b.type === 'text').map((b) => b.text).join('\n\n');
}

/** Input the CLI writes into the conversation itself (a background task finished), not the user's. */
export function isCliNotice(text) {
  return /^\s*<task-notification>/.test(text || '');
}

/** What the CLI writes when a reply is stopped. */
const STOPPED = /^\s*\[Request interrupted by user/;

/** A queued follow-up the user typed (steered), as opposed to one the CLI queued itself. */
export function isUserQueued(qa) {
  if (qa.commandMode && qa.commandMode !== 'prompt') return false;
  return !isCliNotice(userText(qa.prompt));
}

function isToolResult(content) {
  return Array.isArray(content) && content.some((b) => b.type === 'tool_result');
}

function cleanCommandText(t) {
  const name = /<command-name>([^<]*)<\/command-name>/.exec(t);
  if (name) {
    const args = /<command-args>([^<]*)<\/command-args>/.exec(t);
    return `${name[1]}${args && args[1] ? ` ${args[1]}` : ''}`;
  }
  return t;
}

export async function listSessions(repo) {
  const root = PROJECTS();
  let dirs = [];
  if (repo) {
    const slugs = new Set([projectSlug(repo)]);
    try { slugs.add(projectSlug(fs.realpathSync(repo))); } catch { /* keep */ }
    dirs = [...slugs].map((s) => path.join(root, s)).filter((d) => fs.existsSync(d));
  } else {
    try { dirs = fs.readdirSync(root).map((d) => path.join(root, d)); } catch { dirs = []; }
  }
  const out = [];
  for (const d of dirs) {
    let files = [];
    try { files = fs.readdirSync(d).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
    for (const f of files) {
      const full = path.join(d, f);
      let st;
      try { st = fs.statSync(full); } catch { continue; }
      let title = null; let cwd = null; let custom = null; let count = 0;
      try {
        const head = await readHead(full, 256 * 1024);
        for (const line of head.split('\n')) {
          let e; try { e = JSON.parse(line); } catch { continue; }
          if (e.type === 'custom-title' && e.customTitle) custom = e.customTitle;
          if (e.type === 'summary' && e.summary && !title) title = e.summary;
          if (e.cwd && !cwd) cwd = e.cwd;
          if (e.type === 'user' && !e.isMeta && !e.isSidechain && e.message && !isToolResult(e.message.content)) {
            const t = cleanCommandText(userText(e.message.content));
            if (t && !t.startsWith('<local-command') && !isCliNotice(t) && !title) title = t;
            count += 1;
          }
        }
      } catch { /* unreadable */ }
      if (!count && !custom) continue;
      out.push({ id: f.replace(/\.jsonl$/, ''), agent: 'claude', title: (custom || plainLinks(title) || '(untitled)').slice(0, 200), cwd, updatedAt: st.mtimeMs });
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function findSessionFile(id) {
  if (!/^[A-Za-z0-9-]+$/.test(id)) return null;
  const root = PROJECTS();
  let dirs = [];
  try { dirs = fs.readdirSync(root); } catch { return null; }
  for (const d of dirs) {
    const f = path.join(root, d, `${id}.jsonl`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/**
 * The transcript is append-only: resuming at an earlier entry (edit and
 * resend, --resume-session-at) continues from there and leaves the later
 * entries as an abandoned branch. The conversation is the parentUuid chain of
 * the last entry; entries that branch off that chain are not part of it.
 * A rewind before the first message starts a new root: when the chain itself
 * reaches a root, another root's entries are an abandoned branch too.
 * Entries whose ancestry never meets the chain (a missing link) are kept.
 */
export function abandonedEntries(entries) {
  const parent = new Map();
  let leaf = null;
  for (const e of entries) {
    // A native rewind records its new leaf (null: before the first message) until new entries follow.
    if (e && e.type === 'last-prompt' && e.rewound === true) { leaf = e.leafUuid || null; continue; }
    if (!e || !e.uuid || e.isSidechain) continue;
    parent.set(e.uuid, e.parentUuid || e.logicalParentUuid || null);
    leaf = e.uuid;
  }
  // Rewound before the first message and nothing sent since: no entry is part of the conversation.
  if (leaf == null) return new Set(parent.keys());
  const chain = new Set();
  let top = null;
  for (let u = leaf; u && !chain.has(u); u = parent.get(u)) { chain.add(u); top = u; }
  // The chain is complete when its top entry is a recorded root (no parent).
  const rooted = top != null && parent.has(top) && parent.get(top) == null;
  const memo = new Map();
  const offChain = (u0) => {
    const path = [];
    let u = u0;
    let result = false;
    while (u) {
      if (chain.has(u)) { result = path.length > 0; break; }
      if (memo.has(u)) { result = memo.get(u); break; }
      if (!parent.has(u) || path.includes(u)) break;
      path.push(u);
      if (parent.get(u) == null) { result = rooted; break; } // another root
      u = parent.get(u);
    }
    for (const x of path) memo.set(x, result);
    return result;
  };
  const out = new Set();
  for (const u of parent.keys()) if (!chain.has(u) && offChain(u)) out.add(u);
  return out;
}

/** Read a session's messages for display. */
export async function readSession(id) {
  const file = await findSessionFile(id);
  if (!file) return { messages: [], cwd: null };
  const text = await fsp.readFile(file, 'utf8');
  const entries = [];
  for (const line of text.split('\n')) { try { entries.push(JSON.parse(line)); } catch { /* partial line */ } }
  const abandoned = abandonedEntries(entries);
  const messages = [];
  const byMsgId = new Map();
  const blocksSeen = new Map();
  const tools = new Map();
  const toolOwners = new Map();
  let cwd = null;
  let lastModel = null;
  // The times the chat shows (shared/chattimes.js), turn by turn.
  let turn = [];
  const newTurn = () => { addTook(turn); turn = []; };
  const add = (m) => { messages.push(m); turn.push(m); };
  for (const e of entries) {
    if (e.cwd && !cwd) cwd = e.cwd;
    if (e.isSidechain) continue;
    if (e.uuid && abandoned.has(e.uuid)) continue; // an edited turn's earlier version
    // A follow-up the CLI took during a running turn (steered) is stored as an attachment.
    // The CLI queues its own input the same way (background-task notifications): not the user's.
    const qa = e.type === 'attachment' || e.attachment ? e.attachment : null;
    if (qa && qa.type === 'queued_command' && !isUserQueued(qa)) continue;
    if (qa && qa.type === 'queued_command') {
      const c = qa.prompt;
      const parts = [];
      if (typeof c === 'string') parts.push({ type: 'text', text: c });
      else for (const b of c || []) {
        if (b.type === 'text') parts.push({ type: 'text', text: b.text });
        else if (b.type === 'image' && b.source) parts.push({ type: 'image', mime: b.source.media_type, data: b.source.type === 'base64' ? b.source.data : null, url: b.source.url || null });
      }
      const t = userText(c);
      if (t || parts.length) add({ id: e.uuid || qa.source_uuid, role: 'user', text: t, parts, at: qa.timestamp || e.timestamp, params: { model: lastModel }, steered: 'active' });
      continue;
    }
    if (e.type === 'user' && e.message) {
      const c = e.message.content;
      if (isToolResult(c)) {
        for (const b of c) {
          if (b.type !== 'tool_result') continue;
          const t = tools.get(b.tool_use_id);
          if (t) {
            t.output = (Array.isArray(b.content) ? b.content.map((x) => x.text || '').join('\n') : String(b.content || '')).slice(0, 20000);
            t.status = b.is_error ? 'failed' : 'completed';
            const owner = toolOwners.get(b.tool_use_id);
            toolResultImages(b.content, t.toolName).forEach((img, k) => owner.items.push({ id: `${b.tool_use_id}:image${k}`, kind: 'image', ...img }));
          }
        }
        continue;
      }
      // The summary a compaction writes for the model is not the user's message (the history before it stays shown).
      if (e.isMeta || e.isCompactSummary) continue;
      let t = userText(c);
      if (isCliNotice(t)) { newTurn(); continue; } // (what follows answers it, not the prompt before)
      if (t.startsWith('<local-command-stdout>') || t.startsWith('<local-command-caveat>')) continue;
      t = cleanCommandText(t);
      // The reply before it was stopped then.
      const stopped = STOPPED.test(t) ? lastReply(turn) : null;
      if (stopped) stopped.doneAt = msOf(e.timestamp);
      newTurn();
      const parts = [];
      if (typeof c === 'string') parts.push({ type: 'text', text: c });
      else for (const b of c || []) {
        if (b.type === 'text') parts.push({ type: 'text', text: b.text });
        else if (b.type === 'image' && b.source) parts.push({ type: 'image', mime: b.source.media_type, data: b.source.type === 'base64' ? b.source.data : null, url: b.source.url || null });
      }
      add({ id: e.uuid, parentUuid: e.parentUuid || null, role: 'user', text: t, parts, at: e.timestamp, params: { model: lastModel } });
    } else if (e.type === 'assistant' && e.message) {
      const msg = e.message;
      if (msg.model && msg.model !== '<synthetic>') lastModel = msg.model;
      let entry = byMsgId.get(msg.id);
      if (!entry) {
        entry = { id: msg.id || e.uuid, role: 'assistant', items: [], at: e.timestamp, model: msg.model };
        byMsgId.set(msg.id, entry);
        add(entry);
      }
      entry.doneAt = msOf(e.timestamp); // (of its last block)
      const first = blockOffset(blocksSeen, msg.id || e.uuid, (msg.content || []).length);
      for (const [i, b] of (msg.content || []).entries()) {
        if (b.type === 'text' && b.text) entry.items.push({ id: `${msg.id || e.uuid}:${first + i}`, kind: 'assistant', text: b.text, uuid: e.uuid });
        else if (b.type === 'tool_use') {
          const item = { id: b.id, kind: 'tool', title: toolTitle(b.name, b.input), detail: JSON.stringify(b.input, null, 2), status: 'completed' };
          Object.defineProperty(item, 'toolName', { value: b.name, enumerable: false });
          tools.set(b.id, item);
          toolOwners.set(b.id, entry);
          entry.items.push(item);
        }
      }
    }
  }
  newTurn();
  return { messages: messages.filter((m) => m.role === 'user' || m.items.length), cwd, file, goal: goalFromEntries(entries) };
}
