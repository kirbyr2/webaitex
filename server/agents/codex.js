// Codex integration through `codex app-server` (JSON-RPC over stdio).
//
// One app-server process serves all repositories. Each conversation is a
// native Codex thread whose cwd is the repository root. Writes are confined
// with Codex's native workspace-write sandbox whose only writable root is the
// repository, unless the conversation chose Full access (danger-full-access).
import { spawn } from 'node:child_process';
import { plainLinks } from '../../shared/fileref.js';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import readline from 'node:readline';
import fs from 'node:fs';
import { loadConfig } from '../config.js';
import { sessionTempDir, releaseSessionTempDir } from '../sandbox.js';
import { FULL_ACCESS, autoDecision, nativeValue, networkOn } from '../../shared/permission-modes.js';
import { codexLimitError, codexReset } from './ratelimit.js';
import { environmentText } from './instructions.js';
import { isBuildCommand } from '../agentbuild.js';
import { TurnTimes, readTimes, saveTimes, copyTimes } from './turntimes.js';
import { addTook } from '../../shared/chattimes.js';

function cli() { return loadConfig().codexPath || 'codex'; }

const ALL_SOURCES = ['cli', 'vscode', 'exec', 'appServer', 'unknown'];
let sampleUnsupported = false; // the installed app-server has no thread/sample
// The thread stays loaded (and the terminal cannot resume it) while a
// suggestion is sampled; give up after this long and release it.
const SAMPLE_LIMIT_MS = 10_000;
// A goal still active when its turn ends: Codex starts the next turn itself
// (within milliseconds). Without one after this long, the run has ended.
const GOAL_GAP_MS = 20_000;
// Stop: turns that start while stopping are interrupted; it is confirmed once
// no turn runs, the goal is not active and nothing started for this long.
const STOP_SETTLE_MS = 1500;
const STOP_LIMIT_MS = 45_000;

/** The native goal (thread/goal/*), as WebAiTeX shows it. */
export function codexGoal(g) {
  if (!g) return null;
  return {
    agent: 'codex', condition: g.objective || '', status: g.status || 'active', tokensUsed: g.tokensUsed ?? null, timeUsedSeconds: g.timeUsedSeconds ?? null,
    tokenBudget: g.tokenBudget ?? null, createdAt: g.createdAt ? g.createdAt * 1000 : null, updatedAt: g.updatedAt ? g.updatedAt * 1000 : null,
  };
}

/** Tokens of one usage report: input without cache reads, plus output (Codex counts goal tokens the same way). */
export const codexTokens = (u) => (u ? Math.max(0, (u.inputTokens || 0) - (u.cachedInputTokens || 0)) + (u.outputTokens || 0) : 0);

// WEBAITEX_CODEX_TRACE=<file>: append the app-server protocol (both directions), stderr and exits.
function trace(dir, text) {
  const f = process.env.WEBAITEX_CODEX_TRACE;
  if (!f) return;
  try { fs.appendFileSync(f, `${new Date().toISOString()} ${dir} ${String(text).slice(0, 2000).replace(/\n$/, '')}\n`); } catch { /* ignore */ }
}

class CodexServer extends EventEmitter {
  constructor(env = {}) {
    super();
    this.env = env;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.ready = null;
    this.models = { models: [], fetchedAt: 0, error: null };
    this.approvalModes = ['untrusted', 'on-request', 'never'];
  }

  /**
   * The running process (started on first use). While an old process is
   * shutting down, nothing is written to it: a new one starts once it has
   * exited.
   */
  start() {
    if (this.ready) return this.ready;
    if (this.closing) return this.closing.then(() => this.start());
    const ready = new Promise((resolve, reject) => {
      let p;
      try {
        p = spawn(cli(), ['app-server'], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...this.env } });
      } catch (e) { this.ready = null; reject(e); return; }
      this.proc = p;
      this.generation = (this.generation || 0) + 1;
      // A failed write (the process is gone) rejects its request; it must never crash the service.
      p.stdin.on('error', (e) => trace('stdin', e.message));
      // The end of stderr, for the error when the process exits under a request.
      this.stderrTail = '';
      p.stderr.on('data', (d) => { this.stderrTail = (this.stderrTail + d).slice(-2000); trace('stderr', String(d)); });
      p.on('error', (e) => { if (this.proc === p) { this.ready = null; this.proc = null; } reject(e); });
      p.on('close', (code, signal) => {
        if (this.proc === p) { this.proc = null; if (this.ready === ready) this.ready = null; }
        const how = signal ? `signal ${signal}` : `code ${code}`;
        const err = (this.stderrTail || '').trim().split('\n').slice(-3).join(' | ');
        trace('exit', how);
        for (const [id, w] of this.pending) {
          if (w.proc !== p) continue;
          this.pending.delete(id);
          const e = new Error(this.stopRequested ? 'Codex app-server exited' : `Codex app-server exited (${how}) during ${w.method}${err ? `: ${err}` : ''}`);
          e.exit = { code, signal, method: w.method, stderr: err, stopped: !!this.stopRequested };
          w.reject(e);
        }
        this.stopRequested = false;
        this.emit('exit');
      });
      const rl = readline.createInterface({ input: p.stdout, crlfDelay: Infinity });
      rl.on('line', (l) => { trace('<', l); this.onLine(l); });
      this.rawRequest('initialize', { clientInfo: { name: 'webaitex', title: 'WebAiTeX', version: '0.1.0' }, capabilities: { experimentalApi: true } })
        .then((r) => { this.write({ jsonrpc: '2.0', method: 'initialized' }); this.info = r; resolve(r); })
        .catch((e) => { if (this.ready === ready) this.ready = null; reject(e); });
    });
    this.ready = ready;
    return ready;
  }

  /** Terminate the process; resolves once it has exited. */
  stop() {
    const p = this.proc;
    if (!p) return this.closing || Promise.resolve();
    if (this.closing) return this.closing;
    this.stopRequested = true;
    // From now on requests wait for the exit and start a new process.
    this.ready = null;
    this.closing = new Promise((resolve) => {
      p.once('close', () => { this.closing = null; resolve(); });
      try { p.stdin.end(); } catch { /* closed */ }
      try { p.kill('SIGTERM'); } catch { this.closing = null; resolve(); }
    });
    return this.closing;
  }

  /** Whether `proc` is the live process (not exited, not shutting down). */
  writable(p = this.proc) { return !!(p && p === this.proc && !this.closing && p.stdin.writable && !p.stdin.writableEnded); }

  /** Write one message to the live process; false (nothing written) once it is gone or shutting down. */
  write(obj) {
    if (!this.writable()) return false;
    const l = JSON.stringify(obj);
    trace('>', l);
    try { this.proc.stdin.write(`${l}\n`); return true; } catch (e) { trace('stdin', e.message); return false; }
  }

  rawRequest(method, params, { onId } = {}) {
    const id = this.nextId++;
    if (onId) onId(id);
    return new Promise((resolve, reject) => {
      if (!this.writable()) { reject(new Error(`Codex app-server is not running (${method} not sent)`)); return; }
      this.pending.set(id, { resolve, reject, method, proc: this.proc });
      if (!this.write({ jsonrpc: '2.0', id, method, params })) { this.pending.delete(id); reject(new Error(`Codex app-server is not running (${method} not sent)`)); return; }
      setTimeout(() => {
        if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(`Codex ${method} timed out`)); }
      }, method === 'turn/start' ? 120000 : 60000).unref();
    });
  }

  async request(method, params) {
    await this.start();
    return this.rawRequest(method, params);
  }

  onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.id != null && (m.result !== undefined || m.error !== undefined) && !m.method) {
      const w = this.pending.get(m.id);
      if (!w) return;
      this.pending.delete(m.id);
      if (m.error) w.reject(new Error(m.error.message || JSON.stringify(m.error)));
      else w.resolve(m.result);
      return;
    }
    if (m.method && m.id != null) { this.emit('serverRequest', m); return; }
    if (m.method) this.emit('notification', m);
  }

  respond(id, result) { this.write({ jsonrpc: '2.0', id, result }); }
  respondError(id, message) { this.write({ jsonrpc: '2.0', id, error: { code: -32601, message } }); }

  async fetchModels() {
    try {
      const all = [];
      let cursor = null;
      do {
        const r = await this.request('model/list', { cursor, limit: 100 });
        all.push(...r.data);
        cursor = r.nextCursor;
      } while (cursor);
      const models = all.filter((m) => !m.hidden).map((m) => ({
        id: m.model || m.id, displayName: m.displayName, description: m.description,
        efforts: (m.supportedReasoningEfforts || []).map((e) => e.reasoningEffort), defaultEffort: m.defaultReasoningEffort, isDefault: m.isDefault,
        images: (m.inputModalities || []).includes('image'), audio: (m.inputModalities || []).includes('audio'),
        // Native service tiers, e.g. { id: 'priority', name: 'Fast', description: '1.5x speed' }.
        speeds: (m.serviceTiers || []).map((t) => ({ id: t.id, name: t.name || t.id, description: t.description || '' })),
        defaultSpeed: m.defaultServiceTier || 'standard',
      }));
      let config = {};
      try { config = (await this.request('config/read', {})).config || {}; } catch { /* model list defaults */ }
      this.models = { models, nativeDefaults: codexNativeDefaults(models, config), fetchedAt: Date.now(), error: null };
    } catch (e) {
      this.models.error = e.message;
    }
    return this.models;
  }

  async authStatus() {
    try {
      const r = await this.request('account/read', {});
      if (r.account) return { signedIn: true, detail: r.account.email || r.account.type || 'signed in' };
      return { signedIn: !r.requiresOpenaiAuth, detail: r.requiresOpenaiAuth ? 'Not signed in' : 'No sign-in required' };
    } catch (e) {
      return { signedIn: false, detail: e.message };
    }
  }
}

export const codexServer = new CodexServer();

/** The model, effort and speed Codex uses when WebAiTeX passes none (config.toml, then the model list). */
export function codexNativeDefaults(models, config = {}) {
  const model = models.find((m) => m.id === config.model) || models.find((m) => m.isDefault) || null;
  return {
    model: config.model || (model && model.id) || null,
    modelName: model ? model.displayName : config.model || null,
    effort: config.model_reasoning_effort || (model && model.defaultEffort) || null,
    speed: config.service_tier || (model && model.defaultSpeed) || 'standard',
    approvalPolicy: config.approval_policy || null,
  };
}

/**
 * The turn's sandbox: Plan is read-only and offline whatever else is set;
 * Full access has no sandbox; otherwise workspace-write, with network access
 * as the conversation's switch says (on unless turned off).
 */
export function sandboxPolicy(repo, plan, extraRoots = [], { fullAccess = false, network = true } = {}) {
  if (plan) return { type: 'readOnly', networkAccess: false };
  if (fullAccess) return { type: 'dangerFullAccess' };
  let roots = [repo, ...extraRoots];
  try { const real = fs.realpathSync(repo); if (real !== repo) roots.push(real); } catch { /* keep */ }
  return { type: 'workspaceWrite', writableRoots: roots, networkAccess: !!network, excludeTmpdirEnvVar: true, excludeSlashTmp: true };
}

/** How a Codex request is named in an automatic-answer record. */
const REQUEST_NAMES = { command: 'shell command', fileChange: 'file changes', permissions: 'additional permissions' };

// ---------------------------------------------------------------------------

export class CodexSession extends EventEmitter {
  constructor({ repo, sessionId = null, settings = {} }) {
    super();
    this.agent = 'codex';
    this.repo = repo;
    this.sessionId = sessionId;
    this.settings = { ...settings };
    this.running = false;
    this.turnId = null;
    this.loaded = false;
    this.approvals = new Map();
    // A process of its own: stopping it after a turn releases the thread at
    // once, so the native CLI can resume the conversation (Codex allows one
    // writer per thread, and an unsubscribed thread stays loaded for a minute).
    // Temporary files (plots and the like) go to a private, writable directory
    // that WebAiTeX can preview; /tmp itself stays read-only for Codex.
    this.tmpDir = sessionTempDir('codex');
    this.server = new CodexServer({ TMPDIR: this.tmpDir });
    this.stopping = false;
    this.lastMode = null;
    this.overridden = {};
    // Automatic decisions (Allow all / Deny all), for the chat (newest last).
    this.autoLog = [];
    this.turnMode = null;
    this.onNotif = (m) => this.handleNotification(m);
    this.onReq = (m) => this.handleServerRequest(m);
    this.server.on('notification', this.onNotif);
    this.server.on('serverRequest', this.onReq);
    this.onExit = () => {
      this.loaded = false;
      this.loadedIn = null;
      if (this.stopping) return;
      if (this.running) { this.running = false; this.emit('event', { type: 'turn_completed', ...this.endTimes(), status: 'failed', error: 'Codex app-server exited' }); }
    };
    this.server.on('exit', this.onExit);
  }

  mine(params) { return params && params.threadId && params.threadId === this.sessionId; }

  /** The turn is over: its times are kept (turntimes.js). */
  endTimes() {
    const times = this.times;
    if (!times) return {};
    this.times = null;
    const end = times.end();
    saveTimes(this.sessionId, times.rec);
    return end;
  }

  hostPath(p) { return p; }

  /** Plan uses the read-only sandbox and native planning mode under every approval policy. */
  planMode() { return this.settings.workMode === 'plan'; }

  /**
   * Release the thread between turns by stopping this session's app-server.
   * A thread with an active goal stays loaded: Codex keeps working on it.
   */
  release() {
    // Not while the thread is being loaded and used (a message being sent, a
    // rewind, a goal operation): loading it reports the goal, whose handler
    // releases it; stopping the process then would lose the thread.
    if (!this.loaded || this.running || this.goalActive || this.sampling || this.busy || this.stopState) return this.releasing;
    this.loaded = false;
    this.loadedIn = null;
    this.stopping = true;
    this.releasing = this.server.stop().finally(() => { this.stopping = false; this.releasing = null; });
    return this.releasing;
  }

  /** Keep the thread loaded while `fn` loads it and sends requests to it. */
  async hold(fn) {
    this.busy = (this.busy || 0) + 1;
    try { return await fn(); } finally { this.busy -= 1; }
  }

  /** The thread is loaded in the app-server process that is running now. */
  threadLoaded() { return !!(this.sessionId && this.loaded && this.loadedIn && this.loadedIn === this.server.generation && this.server.writable()); }

  /** A request to the thread; `thread not found` marks it as not loaded, so the next attempt reloads it. */
  async call(method, params) {
    try {
      return await this.server.request(method, params);
    } catch (e) {
      if (/thread not found/i.test(e.message || '')) { this.loaded = false; this.loadedIn = null; e.threadNotFound = true; }
      throw e;
    }
  }

  async ensureThread() {
    for (let attempt = 0; ; attempt += 1) {
      if (this.releasing) await this.releasing;
      if (this.threadLoaded()) return;
      if (attempt >= 3) throw new Error('Codex could not keep the conversation loaded; try again');
      if (this.sessionId) {
        // (Codex 0.180 keeps the developer instructions a thread was started with; these are for one that takes them.)
        const r = await this.server.request('thread/resume', { threadId: this.sessionId, cwd: this.repo, excludeTurns: true, developerInstructions: environmentText(this.repo) });
        this.loaded = true;
        this.loadedIn = this.server.generation;
        this.reportSettings(r);
        await this.readGoal().catch(() => {});
      } else {
        const r = await this.server.request('thread/start', { cwd: this.repo, sandbox: 'workspace-write', developerInstructions: environmentText(this.repo) });
        this.sessionId = r.thread.id;
        this.loaded = true;
        this.loadedIn = this.server.generation;
        this.emit('event', { type: 'session', sessionId: this.sessionId });
        this.reportSettings(r);
      }
      // Confirmed on the next pass: the process that loaded it may have stopped meanwhile.
    }
  }

  /**
   * Rewind before the turn that holds a user message (pencil edit, Retry):
   * an active turn is interrupted first and must end; thread/revert drops
   * that turn and every later one. Files on disk are not touched.
   */
  async rewindTo(target) {
    if (!target || !target.turnId) throw new Error('This message has no native turn id; reload the conversation and try again');
    try {
      await this.hold(() => this.rewindLoaded(target));
    } catch (e) {
      this.release();
      throw e;
    }
    // The revision follows at once (send() reloads the thread if it was released meanwhile); its turn releases it when it ends.
  }

  async rewindLoaded(target) {
    await this.cancelSample();
    await this.ensureThread();
    if (this.running && this.turnId) {
      await this.call('turn/interrupt', { threadId: this.sessionId, turnId: this.turnId });
      const t0 = Date.now();
      while (this.running && Date.now() - t0 < 30_000) await new Promise((r) => setTimeout(r, 100));
      if (this.running) throw new Error('The running turn did not stop; nothing was rewound');
      // The ended turn released the thread (its app-server stops): load it again.
      await this.ensureThread();
    }
    await this.call('thread/revert', { threadId: this.sessionId, beforeTurnId: target.turnId });
  }

  /**
   * Branch conversation: make this (new) session a fork of `sourceId` with the
   * history through `lastTurnId` (inclusive). The fork reads the original's
   * saved history, so the original may be loaded or busy elsewhere; it is not
   * changed. The new thread is released at once (its app-server stops) and
   * resumed by its first message. It has the original's model and effort:
   * asked for none, Codex gives a fork those of its configuration.
   */
  async forkFrom(sourceId, lastTurnId) {
    if (this.releasing) await this.releasing;
    const { thread: from = {} } = await this.server.request('thread/read', { threadId: sourceId, includeTurns: false });
    const r = await this.server.request('thread/fork', {
      threadId: sourceId, lastTurnId, cwd: this.repo, excludeTurns: true, developerInstructions: environmentText(this.repo),
      ...(from.model ? { model: from.model } : {}), ...(from.reasoningEffort ? { config: { model_reasoning_effort: from.reasoningEffort } } : {}),
    });
    this.sessionId = r.thread.id;
    this.loaded = true;
    this.loadedIn = this.server.generation;
    this.reportSettings(r);
    copyTimes(sourceId, this.sessionId);
    await this.release();
    return this.sessionId;
  }

  /** The thread's own model, effort, speed and approval policy, as Codex reports them. */
  reportSettings(r) {
    if (!r) return;
    this.native = {
      model: r.model || null, effort: r.reasoningEffort || null, speed: r.serviceTier || 'standard',
      approvalPolicy: typeof r.approvalPolicy === 'string' ? r.approvalPolicy : null,
      workMode: r.collaborationMode && r.collaborationMode.mode ? r.collaborationMode.mode : null,
    };
    this.emit('event', { type: 'native_settings', settings: this.native });
  }

  applySettings(settings) { this.settings = { ...this.settings, ...settings }; }

  /**
   * A settings change from the menu or a permission card (any time). The
   * approval policy, sandbox and network apply from the next turn; Allow all
   * and Deny all are WebAiTeX's own answers and apply at once: to the
   * requests open now and to every later one (switching away takes effect at
   * the next request).
   */
  async changeSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    for (const [id, m] of [...this.approvals]) {
      const kind = this.requestKind(m.method);
      const d = kind && autoDecision('codex', this.settings.permissionMode, { question: kind === 'question' });
      if (d) this.answerAuto(id, kind, d);
    }
    this.emitPermState();
    return this.permState();
  }

  requestKind(method) {
    if (method === 'item/commandExecution/requestApproval' || method === 'execCommandApproval') return 'command';
    if (method === 'item/fileChange/requestApproval' || method === 'applyPatchApproval') return 'fileChange';
    if (method === 'item/permissions/requestApproval') return 'permissions';
    if (method === 'item/tool/requestUserInput') return 'question';
    return null;
  }

  answerAuto(requestId, kind, decision) {
    if (!this.respondApproval(requestId, decision === 'allow' ? 'accept' : 'decline')) return;
    const entry = { id: `auto-${crypto.randomBytes(5).toString('hex')}`, at: Date.now(), type: 'auto_answer', requestId, decision, tool: REQUEST_NAMES[kind] || kind, mode: this.settings.permissionMode };
    this.autoLog.push(entry);
    if (this.autoLog.length > 200) this.autoLog.shift();
    this.emit('event', { ...entry, noteId: entry.id });
  }

  /** The mode in effect now: Allow all and Deny all at once, everything else as the running turn started. */
  activeMode() {
    const sel = this.settings.permissionMode || null;
    if (sel === 'allowAll' || sel === 'never') return sel;
    return this.running ? this.turnMode : sel;
  }

  permState() { return { running: !!this.running, active: this.activeMode(), sandboxed: this.turnMode !== FULL_ACCESS }; }

  emitPermState() { this.emit('event', { type: 'permission_state', state: this.permState() }); }

  /**
   * After a completed turn: ask the thread for a short next-user-message
   * suggestion with thread/sample (no visible turn, no tools), then release
   * the thread as usual. A new message cancels a sample still in flight.
   */
  afterTurn(turn) {
    const enabled = (loadConfig().predictNext || {}).codex !== false;
    if (!enabled || sampleUnsupported || !turn || turn.status !== 'completed' || !turn.id || this.goalActive) { this.release(); return; }
    let requestId = null;
    const req = this.server.rawRequest('thread/sample', {
      threadId: this.sessionId, expectedTurnId: turn.id, disableMcp: true, effort: 'low',
      prompt: 'Suggest the single most likely next message the user will send in this conversation, written as the user. Reply with only that message, at most 20 words, no quotes. Do not call any tools.',
    }, { onId: (id) => { requestId = id; } });
    const sampling = req.then((r) => {
      const text = String((r && r.text) || '').trim().replace(/^["“'](.*)["”']$/s, '$1').trim();
      if (text && text.length <= 400 && this.sampling === sampling && (loadConfig().predictNext || {}).codex !== false) {
        this.emit('event', { type: 'suggestion', text, turnId: turn.id });
      }
    }).catch((e) => {
      if (/method|unknown|not found|unsupported/i.test(e.message || '')) sampleUnsupported = true;
    }).finally(() => {
      clearTimeout(limit);
      if (this.sampling === sampling) { this.sampling = null; this.samplingId = null; this.release(); }
    });
    const limit = setTimeout(() => {
      if (this.sampling !== sampling) return;
      if (requestId != null) this.server.rawRequest('thread/sample/cancel', { requestId }).catch(() => {});
      // Release even if the cancellation is never acknowledged.
      setTimeout(() => { if (this.sampling === sampling) { this.sampling = null; this.samplingId = null; this.release(); } }, 1500).unref();
    }, SAMPLE_LIMIT_MS);
    limit.unref();
    this.sampling = sampling;
    this.samplingId = () => requestId;
  }

  /** Cancel a suggestion still being sampled (the user is sending a message). */
  async cancelSample() {
    const sampling = this.sampling;
    if (!sampling) return;
    this.sampling = null;
    const id = this.samplingId && this.samplingId();
    this.samplingId = null;
    if (id != null) this.server.rawRequest('thread/sample/cancel', { requestId: id }).catch(() => {});
    await Promise.race([sampling, new Promise((r) => setTimeout(r, 1500))]);
  }

  /**
   * Start a turn. The session is busy from the start until turn/start has
   * returned or failed, so nothing releases the thread in between.
   */
  /** Context usage: { used, max, percent } (tokens of the model's window), reported to the conversation. */
  setContext({ used, max }) {
    this.context = { used, max, percent: Math.round((used / max) * 1000) / 10, at: Date.now() };
    this.emit('event', { type: 'context', context: this.context });
  }

  /**
   * Native compaction in the same conversation (thread/compact/start): Codex
   * runs it as a turn and reports new context usage; resolves when that turn
   * has completed.
   */
  async compact() {
    if (this.running || this.turnOpen) throw new Error('Codex is working; wait until it finishes');
    if (this.compacting) throw new Error('The conversation is already being compacted');
    if (!this.sessionId) throw new Error('This conversation has no messages yet');
    this.compacting = true;
    this.emit('event', { type: 'compacting', active: true });
    try {
      await this.hold(async () => {
        await this.ensureThread();
        const done = new Promise((resolve, reject) => { this.compactWait = { resolve, reject }; });
        await this.call('thread/compact/start', { threadId: this.sessionId });
        let timer;
        await Promise.race([done, new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Codex did not finish compacting within 15 minutes')), 15 * 60_000); })]).finally(() => clearTimeout(timer));
      });
    } finally {
      this.compactWait = null;
      this.compacting = false;
      this.emit('event', { type: 'compacting', active: false, context: this.context || null });
      if (!this.running) this.release();
    }
    return this.context || null;
  }

  async send(parts, { at = null } = {}) {
    if (this.compacting) throw new Error('The conversation is being compacted; send when it finishes');
    if (this.running) throw new Error('A task is already running in this conversation');
    try {
      return await this.hold(() => this.sendLoaded(parts, at));
    } finally {
      // Nothing runs (turn/start failed): free the thread for the native CLI.
      if (!this.running) this.release();
    }
  }

  async sendLoaded(parts, at) {
    await this.cancelSample();
    await this.ensureThread();
    const input = userInput(parts);
    if (!input.length) input.push({ type: 'text', text: '', text_elements: [] });
    const plan = this.planMode();
    const mode = this.settings.permissionMode || null;
    const params = { threadId: this.sessionId, input, cwd: this.repo, sandboxPolicy: sandboxPolicy(this.repo, plan, [this.tmpDir], { fullAccess: mode === FULL_ACCESS, network: networkOn(this.settings, 'codex') }) };
    // Model, effort and service tier are sticky on a thread. Values the user
    // set are sent; a value cleared after an override in this session goes
    // back to Codex's own default instead of keeping the old override.
    // After "Set default" (useDefaults) the CLI defaults are sent wherever the
    // thread currently uses something else.
    const native = codexServer.models.nativeDefaults || {};
    const current = this.native || {};
    const pick = (key, value, fallback) => {
      if (value) { this.overridden[key] = true; return value; }
      if (this.overridden[key] || (this.settings.useDefaults && fallback !== undefined && (current[key] || undefined) !== fallback)) {
        this.overridden[key] = false;
        return fallback;
      }
      return undefined;
    };
    const model = pick('model', this.settings.model, native.model || undefined);
    const effort = pick('effort', this.settings.effort, native.effort || undefined);
    if (model) params.model = model;
    if (effort) params.effort = effort;
    const speed = pick('speed', this.settings.speed, native.speed || 'standard');
    if (speed) params.serviceTier = speed === 'standard' ? null : speed;
    if (mode) params.approvalPolicy = nativeValue('codex', mode);
    this.turnMode = mode;
    // Native planning mode lasts for later turns, so leaving it is explicit.
    const collab = plan ? 'plan' : (this.settings.workMode === 'default' && this.lastMode !== 'default' ? 'default' : null);
    if (collab) {
      if (!this.settings.model && !codexServer.models.models.length) await codexServer.fetchModels();
      const model = this.settings.model || (codexServer.models.models.find((m) => m.isDefault) || {}).id;
      if (model) params.collaborationMode = { mode: collab, settings: { model, reasoning_effort: this.settings.effort || null, developer_instructions: null } };
    }
    this.running = true;
    this.turnOpen = true;
    this.times = new TurnTimes(at || Date.now());
    try {
      let r;
      try {
        r = await this.call('turn/start', { ...params, threadId: this.sessionId });
      } catch (e) {
        // The thread was not loaded after all (no turn started): load it again and start the turn once more.
        if (!e.threadNotFound) throw e;
        await this.ensureThread();
        r = await this.call('turn/start', { ...params, threadId: this.sessionId });
      }
      this.turnId = r.turn && r.turn.id;
      if (this.times) this.times.rec.turn = this.turnId;
      if (params.collaborationMode) this.lastMode = params.collaborationMode.mode;
      // The thread now uses what this turn sent; report it like thread/resume does.
      const n = { ...(this.native || {}) };
      if (params.model) n.model = params.model;
      if (params.effort) n.effort = params.effort;
      if ('serviceTier' in params) n.speed = params.serviceTier || 'standard';
      if (params.approvalPolicy) n.approvalPolicy = params.approvalPolicy;
      if (params.collaborationMode) n.workMode = params.collaborationMode.mode;
      this.native = n;
      this.emit('event', { type: 'native_settings', settings: n });
    } catch (e) {
      this.running = false;
      this.turnOpen = false;
      this.times = null;
      throw e;
    }
    const { input: _omit, ...shown } = params;
    return { agent: 'codex', cwd: this.repo, sessionId: this.sessionId, model: this.settings.model || '(native default)', effort: this.settings.effort || '(native default)', speed: this.settings.speed || '(native default)', permissionMode: this.settings.permissionMode || '(native default)', workMode: plan ? 'plan (read-only)' : 'default', rpc: { method: 'turn/start', params: shown } };
  }

  /**
   * Steer: deliver a follow-up to the running turn (app server turn/steer).
   * The active turn takes it as an instruction and keeps working.
   */
  async steer(parts, clientId) {
    if (!this.running || !this.turnId || !this.sessionId) throw new Error('No reply is running to steer');
    const input = userInput(parts);
    if (!input.length) throw new Error('The message is empty');
    await this.call('turn/steer', { threadId: this.sessionId, expectedTurnId: this.turnId, input });
    const when = this.times ? this.times.steer() : {};
    if (this.times) saveTimes(this.sessionId, this.times.rec);
    this.emit('event', { type: 'user_message', ...when, clientId, mode: 'active', text: parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n\n') });
    return { status: 'delivered' };
  }

  /** The thread's goal from the loaded app-server (thread/goal/get). */
  async readGoal() {
    const r = await this.call('thread/goal/get', { threadId: this.sessionId });
    this.setGoalState(r && r.goal);
    return this.goal;
  }

  setGoalState(g) {
    this.goal = codexGoal(g);
    this.goalActive = !!(this.goal && this.goal.status === 'active');
    this.emit('event', { type: 'goal', goal: this.goal });
  }

  /**
   * The official /goal operations: set (a new objective, active), edit (the
   * objective only), pause, resume and clear, all user-originated. An active
   * goal on an idle thread makes Codex start working by itself; that turn is
   * reported as an automatic turn.
   */
  async goalAction(action, objective) {
    if (!this.sessionId && action !== 'set') throw new Error('No goal is set in this conversation');
    // The thread stays loaded during the operation (resuming it reports the goal, which may release it).
    try {
      return await this.hold(() => this.goalActionLoaded(action, objective));
    } finally {
      if (!this.goalActive) this.release();
    }
  }

  async goalActionLoaded(action, objective) {
    await this.cancelSample();
    await this.ensureThread();
    const threadId = this.sessionId;
    if (action === 'get') return await this.readGoal();
    if (action === 'clear') {
      await this.call('thread/goal/clear', { threadId, origin: 'user' });
      this.setGoalState(null);
    } else {
      const params = { threadId, origin: 'user' };
      if (action === 'set') { params.objective = objective; params.status = 'active'; }
      else if (action === 'edit') params.objective = objective;
      else if (action === 'pause') params.status = 'paused';
      else if (action === 'resume') params.status = 'active';
      else throw new Error('Unknown goal operation');
      const r = await this.call('thread/goal/set', params);
      this.setGoalState(r && r.goal);
    }
    return this.goal;
  }

  /**
   * Stop the whole execution, as the official client's interrupt does: an
   * active goal is paused (so Codex starts no further turn), the running turn
   * is interrupted, and a turn starting meanwhile (an automatic goal turn at a
   * transition) is interrupted too. Resolves once no turn runs, the goal is
   * not active and nothing started for a moment; rejects with the reason
   * otherwise. History and files stay as they are.
   */
  async stop() {
    if (this.stopState) return this.stopState.promise;
    if (!this.running && !this.goalActive) return { stopped: true, goal: this.goal || null, already: true };
    const st = { lastStart: Date.now() };
    this.stopState = st;
    st.promise = (async () => {
      try {
        await this.cancelSample();
        if (this.goalActive || (this.goal && this.goal.status === 'active')) {
          const r = await this.server.request('thread/goal/set', { threadId: this.sessionId, status: 'paused', origin: 'user' });
          this.setGoalState(r && r.goal);
        }
        if (this.running && this.turnId) await this.server.request('turn/interrupt', { threadId: this.sessionId, turnId: this.turnId }).catch(() => {});
        const t0 = Date.now();
        for (;;) {
          if (!this.running && !this.goalActive && Date.now() - st.lastStart >= STOP_SETTLE_MS) break;
          if (Date.now() - t0 > STOP_LIMIT_MS) {
            throw new Error(this.goalActive ? 'The goal is still active after pausing it' : 'The running turn did not end after the interrupt');
          }
          await new Promise((r) => setTimeout(r, 100));
        }
        return { stopped: true, goal: this.goal || null };
      } finally {
        this.stopState = null;
        this.endGoalGap();
        this.release();
      }
    })();
    return st.promise;
  }

  /** The goal's run continues: wait for Codex's next turn (see GOAL_GAP_MS). */
  startGoalGap() {
    this.endGoalGap();
    this.goalGap = setTimeout(() => {
      this.goalGap = null;
      if (!this.running || this.turnOpen) return;
      // No next turn: the run ended with the goal still active.
      this.running = false;
      this.emit('event', { type: 'turn_completed', status: 'completed', error: null, goalIdle: true });
      this.release();
    }, GOAL_GAP_MS);
    this.goalGap.unref?.();
  }

  endGoalGap() { if (this.goalGap) { clearTimeout(this.goalGap); this.goalGap = null; } }

  handleNotification(m) {
    const p = m.params || {};
    // The account's rate limits (no thread): the reset time of a usage limit comes from here.
    if (m.method === 'account/rateLimits/updated' || (m.method && /rate_?limits/i.test(m.method))) { this.rateSnap = p.rateLimits || p.rate_limits || p; return; }
    if (!this.mine(p)) return;
    switch (m.method) {
      case 'turn/started': {
        this.turnId = p.turn && p.turn.id;
        this.turnWork = false;
        this.turnLimitError = false;
        // send() opens its own turn before turn/start; any other turn is Codex continuing a goal.
        // A compaction (compact()) runs as a turn of its own: not a reply.
        const auto = !this.turnOpen && !this.compacting;
        this.turnOpen = true;
        if (auto) this.times = new TurnTimes();
        if (this.times) this.times.rec.turn = this.turnId;
        this.endGoalGap();
        if (this.stopState) {
          // Stopping: a turn that starts now (a goal turn at a transition) ends at once.
          this.stopState.lastStart = Date.now();
          this.server.request('turn/interrupt', { threadId: this.sessionId, turnId: this.turnId }).catch(() => {});
        }
        // A turn WebAiTeX did not start: Codex continues a goal by itself.
        // (Each goal turn is announced; the first one also marks the conversation running.)
        if (auto) { this.running = true; this.emit('event', { type: 'turn_started', auto: true, turnId: this.turnId }); }
        break;
      }
      case 'thread/tokenUsage/updated': {
        // Deltas of the thread's running total (each report counted once);
        // a fresh app-server restarts its total, then the last response counts.
        const u = p.tokenUsage || {};
        const total = codexTokens(u.total);
        const delta = this.usageTotal != null && total >= this.usageTotal ? total - this.usageTotal : codexTokens(u.last);
        this.usageTotal = total;
        if (delta > 0) this.emit('event', { type: 'usage', tokens: delta });
        // Context usage (update28): the last request's tokens in the model's window, as Codex reports them.
        if (u.modelContextWindow > 0 && u.last && u.last.totalTokens >= 0) this.setContext({ used: u.last.totalTokens, max: u.modelContextWindow });
        break;
      }
      case 'item/agentMessage/delta': if (this.times) this.times.work(); this.emit('event', { type: 'text_delta', itemId: p.itemId, text: p.delta }); break;
      case 'item/started':
      case 'item/completed': {
        const it = convertItem(p.item, m.method === 'item/completed');
        if (this.times && it) this.times.work();
        else if (this.times && m.method === 'item/completed' && p.item && p.item.type === 'userMessage') this.times.user();
        // An agent's own TeX build: WebAiTeX's builds wait for it.
        if (p.item && p.item.type === 'commandExecution' && (m.method === 'item/completed' || isBuildCommand(p.item.command))) this.emit('event', { type: 'build_command', id: p.item.id, running: m.method === 'item/started' });
        const w = itemWrites(p.item);
        if (w) this.emit('event', { type: 'writes', id: p.item.id, running: m.method === 'item/started', ...w });
        // The turn did work before any limit: its continuation is queued, not the message again.
        if (it && m.method === 'item/completed' && (it.kind === 'tool' || (it.kind === 'assistant' && it.text))) this.turnWork = true;
        if (p.rateLimits || p.rate_limits) this.rateSnap = p.rateLimits || p.rate_limits;
        if (it) this.emit('event', { type: 'item', item: { ...it, turnId: p.turnId || this.turnId || null } });
        break;
      }
      case 'turn/completed': {
        const t = p.turn || {};
        this.turnOpen = false;
        if (this.compactWait) {
          const w = this.compactWait;
          this.compactWait = null;
          if (t.status === 'failed' || t.error) w.reject(new Error((t.error && t.error.message) || 'Codex could not compact the conversation'));
          else w.resolve();
          break;
        }
        const status = t.status === 'completed' ? 'completed' : (t.status || 'completed');
        // An active goal continues in Codex's next turn: the task goes on.
        // A usage limit ends the run here (WebAiTeX holds the queue until the reset).
        const limited = codexLimitError(t.error) || this.turnLimitError;
        const limit = limited ? (codexReset(t.rateLimits || t.rate_limits || this.rateSnap) || { resetAt: null, type: null }) : null;
        const continues = this.goalActive && !this.stopState && status !== 'interrupted' && !limit;
        if (!continues) this.running = false;
        this.emit('event', { type: 'turn_completed', ...this.endTimes(), status: limit && status === 'completed' ? 'failed' : status, error: t.error ? t.error.message : limit ? 'Usage limit reached' : null, continues, goalTurn: !!this.goal, limit, didWork: !!this.turnWork });
        if (continues) this.startGoalGap();
        else this.afterTurn(t);
        break;
      }
      case 'thread/goal/cleared':
        this.setGoalState(null);
        this.goalEnded();
        break;
      case 'thread/goal/updated':
        this.setGoalState(p.goal);
        if (!this.goalActive) this.goalEnded();
        break;
      case 'thread/closed':
        this.loaded = false;
        this.loadedIn = null;
        break;
      case 'serverRequest/resolved': {
        // Answered elsewhere, cancelled or expired: dismiss the prompt.
        const requestId = `codex-${p.requestId}`;
        if (this.approvals.delete(requestId)) this.emit('event', { type: 'approval_resolved', requestId });
        break;
      }
      case 'error':
        if (codexLimitError(p.error)) this.turnLimitError = true;
        if (p.rateLimits || p.rate_limits) this.rateSnap = p.rateLimits || p.rate_limits;
        this.emit('event', { type: 'error', message: (p.error && p.error.message) || 'Codex error' });
        break;
      default: break;
    }
  }

  handleServerRequest(m) {
    const p = m.params || {};
    if (!this.mine(p) && !(p.conversationId && p.conversationId === this.sessionId)) return;
    const requestId = `codex-${m.id}`;
    this.approvals.set(requestId, m);
    let ev;
    switch (m.method) {
      case 'item/commandExecution/requestApproval':
      case 'execCommandApproval':
        ev = { kind: 'command', title: 'Run command?', target: p.command ? (Array.isArray(p.command) ? p.command.join(' ') : p.command) : '', reason: p.reason || '', detail: [p.command && (Array.isArray(p.command) ? p.command.join(' ') : p.command), p.reason].filter(Boolean).join('\n'), options: [{ id: 'accept', label: 'Allow' }, { id: 'acceptForSession', label: 'Allow for session' }, { id: 'decline', label: 'Deny' }] };
        break;
      case 'item/fileChange/requestApproval':
      case 'applyPatchApproval':
        ev = { kind: 'fileChange', title: 'Apply file changes?', target: p.grantRoot ? `Grant write access to ${p.grantRoot}` : '', reason: p.reason || '', detail: [p.reason, p.grantRoot ? `Grant write access to ${p.grantRoot}` : ''].filter(Boolean).join('\n'), options: [{ id: 'accept', label: 'Allow' }, { id: 'acceptForSession', label: 'Allow for session' }, { id: 'decline', label: 'Deny' }] };
        break;
      case 'item/permissions/requestApproval':
        ev = { kind: 'permissions', title: 'Grant additional permissions?', target: JSON.stringify(p.permissions, null, 2) || '', reason: p.reason || '', detail: [p.reason, JSON.stringify(p.permissions, null, 2)].filter(Boolean).join('\n'), options: [{ id: 'accept', label: 'Allow' }, { id: 'acceptForSession', label: 'Allow for session' }, { id: 'decline', label: 'Deny' }] };
        break;
      case 'item/tool/requestUserInput':
        ev = { kind: 'question', title: 'Codex asks', questions: (p.questions || []).map((q) => ({ id: q.id, question: q.question || q.header, header: q.header, options: (q.options || []).map((o) => ({ label: o.label, description: o.description })) })), options: [] };
        break;
      default:
        this.server.respondError(m.id, `WebAiTeX does not support ${m.method}`);
        this.approvals.delete(requestId);
        return;
    }
    // Allow all / Deny all: WebAiTeX answers (never a question to the user).
    const d = autoDecision('codex', this.settings.permissionMode, { question: ev.kind === 'question' });
    if (d) { this.answerAuto(requestId, ev.kind, d); return; }
    this.emit('event', { type: 'approval_request', requestId, ...ev });
  }

  respondApproval(requestId, decision, answers) {
    const m = this.approvals.get(requestId);
    if (!m) return false;
    this.approvals.delete(requestId);
    switch (m.method) {
      case 'item/commandExecution/requestApproval':
      case 'item/fileChange/requestApproval':
        this.server.respond(m.id, { decision: ['accept', 'acceptForSession'].includes(decision) ? decision : 'decline' });
        break;
      case 'execCommandApproval':
      case 'applyPatchApproval':
        this.server.respond(m.id, { decision: decision === 'accept' ? 'approved' : decision === 'acceptForSession' ? 'approved_for_session' : 'denied' });
        break;
      case 'item/permissions/requestApproval': {
        const granted = {};
        const asked = (m.params && m.params.permissions) || {};
        if (['accept', 'acceptForSession'].includes(decision)) {
          if (asked.network) granted.network = asked.network;
          if (asked.fileSystem) granted.fileSystem = asked.fileSystem;
        }
        this.server.respond(m.id, { permissions: granted, scope: decision === 'acceptForSession' ? 'session' : 'turn' });
        break;
      }
      case 'item/tool/requestUserInput': {
        const out = {};
        for (const [k, v] of Object.entries(answers || {})) out[k] = { answers: [String(v)] };
        this.server.respond(m.id, { answers: out });
        break;
      }
      default: break;
    }
    this.emit('event', { type: 'approval_resolved', requestId });
    return true;
  }

  /** The goal stopped being active: a run waiting for its next turn has ended. */
  goalEnded() {
    if (this.goalGap && this.running && !this.turnOpen) {
      this.endGoalGap();
      this.running = false;
      this.emit('event', { type: 'turn_completed', status: 'completed', error: null, goalIdle: true });
    }
    this.release();
  }

  close() {
    this.endGoalGap();
    this.goalActive = false;
    this.stopping = true;
    this.server.off('notification', this.onNotif);
    this.server.off('serverRequest', this.onReq);
    this.server.off('exit', this.onExit);
    const dir = this.tmpDir;
    this.server.stop().finally(() => releaseSessionTempDir(dir));
  }
}

/** What an item may write: { files } it names, { files: null } anything (a command, an MCP tool, another agent), null nothing. */
export function itemWrites(item) {
  if (!item) return null;
  if (item.type === 'fileChange') return { files: (item.changes || []).flatMap((c) => [c.path, c.kind && c.kind.move_path]).filter((f) => typeof f === 'string' && f) };
  return ['commandExecution', 'mcpToolCall', 'dynamicToolCall', 'collabAgentToolCall', 'collabToolCall'].includes(item.type) ? { files: null } : null;
}

export function convertItem(item, completed) {
  if (!item) return null;
  switch (item.type) {
    case 'agentMessage': return completed ? { id: item.id, kind: 'assistant', text: item.text } : null;
    case 'reasoning': return completed && item.summary && item.summary.length ? { id: item.id, kind: 'reasoning', text: item.summary.join('\n') } : null;
    case 'commandExecution': return { id: item.id, kind: 'tool', title: `$ ${item.command}`, output: (item.aggregatedOutput || '').slice(0, 20000), status: completed ? (item.exitCode === 0 ? 'completed' : 'failed') : 'running' };
    case 'fileChange': return { id: item.id, kind: 'tool', title: `Edit ${(item.changes || []).map((c) => c.path).join(', ')}`, output: (item.changes || []).map((c) => c.diff).join('\n').slice(0, 20000), status: completed ? (item.status === 'completed' ? 'completed' : item.status) : 'running' };
    case 'mcpToolCall': return { id: item.id, kind: 'tool', title: `${item.server}.${item.tool}`, detail: JSON.stringify(item.arguments, null, 2), status: completed ? 'completed' : 'running' };
    case 'webSearch': return { id: item.id, kind: 'tool', title: `Web search ${item.query || ''}`, status: completed ? 'completed' : 'running' };
    case 'plan': return completed ? { id: item.id, kind: 'plan', text: item.text } : null;
    // Viewing an existing image (often one the user submitted) is a tool step, not image output.
    case 'imageView': return item.path ? { id: item.id, kind: 'tool', title: `View image ${item.path}`, status: completed ? 'completed' : 'running' } : null;
    case 'imageGeneration':
      if (!completed) return null;
      if (item.result) return { id: item.id, kind: 'image', mime: 'image/png', data: item.result };
      return { id: item.id, kind: 'image', path: item.savedPath || null, unavailable: !item.savedPath };
    default: return null;
  }
}

// ---------------------------------------------------------------------------
// Native history.

export async function listSessions(repo) {
  const params = { limit: 100, sourceKinds: ALL_SOURCES, sortKey: 'updated_at' };
  if (repo) {
    const cwds = [repo];
    try { const real = fs.realpathSync(repo); if (real !== repo) cwds.push(real); } catch { /* keep */ }
    params.cwd = cwds;
  }
  let r;
  try { r = await codexServer.request('thread/list', params); } catch (e) {
    try { delete params.sortKey; r = await codexServer.request('thread/list', params); } catch { return { sessions: [], error: e.message }; }
  }
  return { sessions: dedupeThreads(r.data || []) };
}

/**
 * thread/list reports a thread once per rollout file, and a rewound thread
 * (thread/revert) has two. One entry per thread: its latest activity, its
 * name if it has one, else the preview of its original (earliest) rollout.
 */
export function dedupeThreads(list) {
  const byId = new Map();
  for (const t of list) {
    const cur = byId.get(t.id);
    if (!cur) { byId.set(t.id, { ...t }); continue; }
    const first = (t.createdAt || Infinity) < (cur.createdAt || Infinity) ? t : cur;
    byId.set(t.id, {
      ...cur,
      name: cur.name || t.name || null,
      preview: first.preview || cur.preview || t.preview,
      createdAt: Math.min(cur.createdAt || Infinity, t.createdAt || Infinity),
      updatedAt: Math.max(cur.updatedAt || cur.createdAt || 0, t.updatedAt || t.createdAt || 0),
    });
  }
  return [...byId.values()].map((t) => ({ id: t.id, agent: 'codex', title: (t.name || plainLinks(t.preview) || '(untitled)').slice(0, 200), cwd: t.cwd, updatedAt: (t.updatedAt || t.createdAt) * 1000 }));
}

/** A message as Codex takes it. Images and recordings go as their content: of a file it would remember only the path. */
function userInput(parts) {
  return (parts || []).map((p) => (p.type === 'text' ? { type: 'text', text: p.text, text_elements: [] }
    : p.type === 'image' || p.type === 'audio' ? { type: p.type, url: `data:${p.mime || (p.type === 'audio' ? 'audio/wav' : 'image/png')};base64,${p.data}` } : null)).filter(Boolean);
}

function userInputToParts(content) {
  const parts = [];
  for (const c of content || []) {
    if (c.type === 'text') parts.push({ type: 'text', text: c.text });
    else if (c.type === 'image') {
      const m = /^data:([^;]+);base64,(.*)$/.exec(c.url || '');
      parts.push(m ? { type: 'image', mime: m[1], data: m[2] } : { type: 'image', url: c.url });
    } else if (c.type === 'localImage') parts.push({ type: 'image', path: c.path, name: c.path });
    else if (c.type === 'audio') {
      const m = /^data:([^;]+);base64,(.*)$/.exec(c.url || '');
      parts.push(m ? { type: 'audio', mime: m[1], data: m[2] } : { type: 'audio', unavailable: true });
    } else if (c.type === 'localAudio') parts.push({ type: 'audio', name: String(c.path || '').split('/').pop() || undefined, unavailable: true });
  }
  return parts;
}

/**
 * The last finished reply of a conversation (its turn's id, or null), to
 * branch from (update39): as saved now, also by another program that uses it.
 * before: of the turns before this one (an earlier message is rewritten).
 * failed: a turn cut off by an error counts too (a limit; "continue" follows it).
 */
export async function lastFinishedTurn(id, { before = null, failed = false } = {}) {
  const { thread = {} } = await codexServer.request('thread/read', { threadId: id, includeTurns: true });
  const turns = thread.turns || [];
  const end = before ? turns.findIndex((x) => x.id === before) : -1;
  const last = (end < 0 ? turns : turns.slice(0, end)).filter((x) => x.status === 'completed' || (failed && x.status === 'failed')).pop();
  return last ? last.id : null;
}

/** Give a turn's messages their times: those recorded here (turntimes.js), else the turn's own from Codex (its start and end, in seconds). */
function turnTimes(turn, messages, rec) {
  // (A turn Codex started by itself has no prompt.)
  const prompt = messages.length && messages[0].role === 'user' && !(rec && rec.sent == null) ? messages[0] : null;
  const steered = messages.filter((m) => m.role === 'user' && m !== prompt);
  // (Another program may have sent messages into the reply too: then which is whose is not known.)
  const known = rec && rec.steers.length === steered.length;
  if (prompt) prompt.at = (rec && rec.sent) || (turn.startedAt ? turn.startedAt * 1000 : null);
  steered.forEach((m, i) => {
    if (!known) return;
    m.at = rec.steers[i];
    const before = messages[messages.indexOf(m) - 1];
    if (before.role === 'assistant' && rec.replies[i]) before.doneAt = rec.replies[i];
  });
  const last = messages[messages.length - 1];
  const done = (rec && rec.done) || (turn.completedAt && turn.status !== 'inProgress' ? turn.completedAt * 1000 : null);
  if (last && last.role === 'assistant' && done) last.doneAt = done;
  addTook(messages, (m) => m === prompt);
}

export async function readSession(id) {
  const r = await codexServer.request('thread/read', { threadId: id, includeTurns: true });
  const t = r.thread || {};
  const messages = [];
  const times = new Map(readTimes(id).map((x) => [x.turn, x]));
  for (const turn of t.turns || []) {
    let assistant = null;
    const from = messages.length;
    for (const item of turn.items || []) {
      if (item.type === 'userMessage') {
        const parts = userInputToParts(item.content);
        messages.push({ id: item.id, turnId: turn.id, role: 'user', parts, text: parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n\n'), at: null, params: { model: t.model, effort: t.reasoningEffort } });
        assistant = null;
      } else {
        const it = convertItem(item, true);
        if (!it) continue;
        if (!assistant) { assistant = { id: `${turn.id}-a`, turnId: turn.id, role: 'assistant', items: [] }; messages.push(assistant); }
        assistant.items.push({ ...it, turnId: turn.id });
      }
    }
    if (turn.error && turn.error.message) {
      if (!assistant) { assistant = { id: `${turn.id}-a`, role: 'assistant', items: [] }; messages.push(assistant); }
      assistant.items.push({ kind: 'error', text: turn.error.message });
    }
    turnTimes(turn, messages.slice(from), times.get(turn.id));
  }
  let goal = null;
  try { goal = codexGoal((await codexServer.request('thread/goal/get', { threadId: id })).goal); } catch { /* unavailable */ }
  return { messages, cwd: t.cwd, goal };
}
