// Antigravity integration through `agy acp` (update33): the Agent Client
// Protocol, JSON-RPC 2.0 over stdio (protocol version 1).
//
// Each live conversation runs in a process of its own, started in the
// repository (its cwd); the launch flags follow the permission mode (Allow
// all: --sandbox; Full access: --dangerously-skip-permissions), so a change
// there starts a new process that resumes the conversation. One more process
// (in the configuration directory) lists conversations, reads their history
// (session/load replays it) and reads the models, efforts and modes the
// account offers (from a probe conversation of its own).
//
// The CLI's own sign-in and configuration (~/.gemini/antigravity-cli) are
// used as they are. WebAiTeX advertises no file system or terminal
// capability: Antigravity edits files and runs commands itself, in the
// repository, and the review workflow sees the edits on disk.
import { spawn, execFile } from 'node:child_process';
import { plainLinks } from '../../shared/fileref.js';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig, CONFIG_DIR, writeJsonAtomic } from '../config.js';
import { sessionTempDir, releaseSessionTempDir } from '../sandbox.js';
import { FULL_ACCESS, autoDecision, nativeValue } from '../../shared/permission-modes.js';
import { markedEnvironment, withoutEnvironment } from './instructions.js';
import { recordSent, noteSent, mergeSent, REPLY_CHARS } from './agysent.js';
import { ReplyNames, nameReplies } from './replynames.js';
import { agyLimitError, agyLimitText } from './ratelimit.js';
import { isBuildCommand } from '../agentbuild.js';

export function cli() { return loadConfig().antigravityPath || 'agy'; }

/** ACP error codes Antigravity uses. */
export const AUTH_REQUIRED = -32000;
export const SESSION_NOT_FOUND = -32002;
const NOT_SIGNED_IN = 'Antigravity is not signed in. Sign in with `agy login` (Settings → Agents → Antigravity), then send again.';
const VERSION = (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version; } catch { return '0'; } })();

// WEBAITEX_AGY_TRACE=<file>: append the protocol (both directions), stderr and exits.
function trace(dir, text) {
  const f = process.env.WEBAITEX_AGY_TRACE;
  if (!f) return;
  try { fs.appendFileSync(f, `${new Date().toISOString()} ${dir} ${String(text).slice(0, 2000).replace(/\n$/, '')}\n`); } catch { /* ignore */ }
}

const rpcError = (e, method) => {
  const err = new Error(e && e.message ? e.message : `Antigravity ${method} failed`);
  err.code = e && e.code;
  err.data = e && e.data;
  if (err.code === AUTH_REQUIRED || /authenticat|sign.?in|log.?in required/i.test(err.message)) { err.auth = true; err.message = NOT_SIGNED_IN; }
  if (err.code === SESSION_NOT_FOUND) err.notFound = true;
  return err;
};

/** One `agy acp` process: requests, notifications and the agent's own requests. */
export class AcpConnection extends EventEmitter {
  constructor({ cwd, args = [], env = {} } = {}) {
    super();
    this.cwd = cwd;
    this.args = args;
    this.env = env;
    this.proc = null;
    this.nextId = 1;
    this.pending = new Map();
    this.ready = null;
    this.info = null;
  }

  start() {
    if (this.ready) return this.ready;
    const ready = new Promise((resolve, reject) => {
      let p;
      try {
        p = spawn(cli(), ['acp', ...this.args], { cwd: this.cwd, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...this.env } });
      } catch (e) { this.ready = null; reject(e); return; }
      this.proc = p;
      this.stderrTail = '';
      p.stdin.on('error', (e) => trace('stdin', e.message));
      p.stderr.on('data', (d) => { this.stderrTail = (this.stderrTail + d).slice(-2000); trace('stderr', String(d)); });
      p.on('error', (e) => {
        if (this.proc === p) { this.proc = null; this.ready = null; }
        reject(e.code === 'ENOENT' ? Object.assign(new Error('Antigravity CLI (agy) is not installed on this server'), { notInstalled: true }) : e);
      });
      p.on('close', (code, signal) => {
        if (this.proc === p) { this.proc = null; if (this.ready === ready) this.ready = null; }
        trace('exit', signal ? `signal ${signal}` : `code ${code}`);
        const tail = (this.stderrTail || '').trim().split('\n').slice(-3).join(' | ');
        for (const [id, w] of this.pending) {
          if (w.proc !== p) continue;
          this.pending.delete(id);
          w.reject(new Error(this.stopping ? 'Antigravity exited' : `Antigravity exited (${signal || code}) during ${w.method}${tail ? `: ${tail}` : ''}`));
        }
        this.emit('exit', { code, signal, stopped: !!this.stopping });
      });
      const rl = readline.createInterface({ input: p.stdout, crlfDelay: Infinity });
      rl.on('line', (l) => { trace('<', l); this.onLine(l); });
      this.raw('initialize', {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
        clientInfo: { name: 'webaitex', title: 'WebAiTeX', version: VERSION },
      }).then((r) => { this.info = r || {}; resolve(this.info); })
        .catch((e) => { if (this.ready === ready) this.ready = null; reject(e); });
    });
    this.ready = ready;
    return ready;
  }

  writable() { const p = this.proc; return !!(p && p.stdin.writable && !p.stdin.writableEnded); }

  write(obj) {
    if (!this.writable()) return false;
    const l = JSON.stringify(obj);
    trace('>', l);
    try { this.proc.stdin.write(`${l}\n`); return true; } catch (e) { trace('stdin', e.message); return false; }
  }

  raw(method, params, { timeoutMs = 60_000 } = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      if (!this.writable()) { reject(new Error(`Antigravity is not running (${method} not sent)`)); return; }
      const w = { resolve, reject, method, proc: this.proc };
      this.pending.set(id, w);
      if (!this.write({ jsonrpc: '2.0', id, method, params })) { this.pending.delete(id); reject(new Error(`Antigravity is not running (${method} not sent)`)); return; }
      if (timeoutMs) {
        setTimeout(() => { if (this.pending.get(id) === w) { this.pending.delete(id); reject(new Error(`Antigravity ${method} timed out`)); } }, timeoutMs).unref();
      }
    });
  }

  async request(method, params, opts) {
    await this.start();
    return this.raw(method, params, opts);
  }

  notify(method, params) { return this.write({ jsonrpc: '2.0', method, params }); }

  onLine(line) {
    let m;
    try { m = JSON.parse(line); } catch { return; }
    if (m.id != null && !m.method) {
      const w = this.pending.get(m.id);
      if (!w) return;
      this.pending.delete(m.id);
      if (m.error) w.reject(rpcError(m.error, w.method));
      else w.resolve(m.result);
      return;
    }
    if (m.method && m.id != null) { this.emit('request', m); return; }
    if (m.method) this.emit('notification', m);
  }

  respond(id, result) { this.write({ jsonrpc: '2.0', id, result }); }
  respondError(id, message, code = -32601) { this.write({ jsonrpc: '2.0', id, error: { code, message } }); }

  /** Whether the agent offers a session method (ACP's agentCapabilities). */
  can(what) {
    const c = (this.info && this.info.agentCapabilities) || {};
    if (what === 'load') return !!c.loadSession;
    const s = c.sessionCapabilities || {};
    return !!s[what];
  }

  stop() {
    const p = this.proc;
    if (!p) return Promise.resolve();
    this.stopping = true;
    this.ready = null;
    return new Promise((resolve) => {
      const done = () => { clearTimeout(kill); resolve(); };
      const kill = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 3000);
      p.once('close', done);
      try { p.stdin.end(); } catch { /* closed */ }
      try { p.kill('SIGTERM'); } catch { done(); }
    });
  }
}

// ---------------------------------------------------------------------------
// Content and transcripts.

const textOf = (c) => {
  if (!c) return '';
  if (typeof c === 'string') return c;
  if (c.type === 'text') return c.text || '';
  if (c.type === 'resource_link') return c.uri || c.name || '';
  if (c.type === 'resource' && c.resource) return c.resource.text || c.resource.uri || '';
  return '';
};

/** A select config option's choices, flattened ({ value, name, description }); options may come in groups. */
export function optionChoices(o) {
  const out = [];
  for (const x of (o && o.options) || []) {
    if (x && Array.isArray(x.options)) out.push(...x.options);
    else if (x) out.push(x);
  }
  return out.map((x) => ({ value: String(x.value ?? x.id ?? ''), name: x.name || String(x.value ?? ''), description: x.description || '' })).filter((x) => x.value);
}

/** The session's model and effort options (config options; the older `models` field as a fallback for the model). */
export function sessionOptions(r) {
  const opts = (r && (r.configOptions || r.config_options)) || [];
  const find = (id) => opts.find((o) => o && (o.category === id || o.id === id));
  const model = find('model');
  const effort = find('thought_level');
  const mode = find('mode');
  const modes = (r && r.modes) || null;
  return {
    model: model ? { id: model.id, current: model.currentValue != null ? String(model.currentValue) : null, choices: optionChoices(model) }
      : r && r.models ? { id: null, current: r.models.currentModelId || null, choices: (r.models.availableModels || []).map((m) => ({ value: m.modelId, name: m.name || m.modelId, description: m.description || '' })) } : null,
    effort: effort ? { id: effort.id, current: effort.currentValue != null ? String(effort.currentValue) : null, choices: optionChoices(effort) } : null,
    mode: modes ? { id: null, current: modes.currentModeId || null, choices: (modes.availableModes || []).map((m) => ({ value: m.id, name: m.name || m.id, description: m.description || '' })) }
      : mode ? { id: mode.id, current: mode.currentValue != null ? String(mode.currentValue) : null, choices: optionChoices(mode) } : null,
  };
}

const TOOL_STATUS = { pending: 'running', in_progress: 'running', completed: 'completed', failed: 'failed' };

/** A tool call as a chat item (merged with its updates). */
export function toolItem(tc) {
  const out = [];
  for (const c of tc.content || []) {
    if (!c) continue;
    if (c.type === 'content') out.push(textOf(c.content));
    else if (c.type === 'diff') out.push(`--- ${c.path}\n+++ ${c.path}\n${String(c.newText || '').split('\n').map((l) => `+${l}`).join('\n')}`);
  }
  const raw = tc.rawInput && typeof tc.rawInput === 'object' ? tc.rawInput : null;
  const command = raw && (raw.command || raw.cmd || raw.commandLine);
  const title = tc.title || (command ? `$ ${Array.isArray(command) ? command.join(' ') : command}` : tc.kind || 'Tool');
  return { id: tc.toolCallId, kind: 'tool', title, output: out.join('\n').slice(0, 20000), detail: !out.length && raw ? JSON.stringify(raw, null, 2).slice(0, 4000) : undefined, status: TOOL_STATUS[tc.status] || 'running' };
}

/** What a tool call may write: { files } it names, { files: null } anything, null nothing (it reads, searches or thinks). */
export function callWrites(tc) {
  if (['read', 'search', 'fetch', 'think', 'switch_mode'].includes(tc.kind)) return null;
  const files = [...(tc.content || []).filter((c) => c && c.type === 'diff').map((c) => c.path), ...(tc.locations || []).map((l) => l && l.path)].filter((f) => typeof f === 'string' && f);
  if (['edit', 'delete', 'move'].includes(tc.kind) && files.length) return { files };
  return { files: null };
}

const commandOf = (tc) => {
  const raw = tc && tc.rawInput && typeof tc.rawInput === 'object' ? tc.rawInput : null;
  const c = raw && (raw.command || raw.cmd || raw.commandLine);
  return c ? (Array.isArray(c) ? c.join(' ') : String(c)) : '';
};

/** An image or a recording of a user message: its data, or (some histories) only the file it is kept in. */
function attachedPart(c) {
  if (c.type === 'audio') return { type: 'audio', mime: c.mimeType || 'audio/wav', ...(c.data ? { data: c.data } : {}) };
  const mime = c.mimeType || (c.type === 'image' ? 'image/png' : null);
  if (c.type === 'image') return { type: 'image', mime, ...(c.data ? { data: c.data } : { uri: c.uri || null, name: c.uri ? path.basename(c.uri) : undefined }) };
  if (c.type === 'resource_link' && (/^image\//.test(mime || '') || /\.(?:png|jpe?g|gif|webp)$/i.test(c.uri || ''))) return { type: 'image', mime: mime || 'image/png', uri: c.uri, name: c.name || path.basename(c.uri || '') };
  return null;
}

/**
 * Build WebAiTeX's messages from session/update notifications (a replayed
 * history): user chunks make user messages, the rest the assistant's items.
 */
export class Transcript {
  constructor() { this.messages = []; this.tools = new Map(); this.open = null; this.n = 0; }

  /** The user message being replayed; mid: the chunk's messageId, where the CLI sends one. */
  user(mid = null) {
    const last = this.messages[this.messages.length - 1];
    if (last && last.role === 'user' && this.open === 'user' && (!mid || !this.userMid || mid === this.userMid)) return last;
    this.userMid = mid;
    const m = { id: `agy-u${this.n++}`, role: 'user', parts: [], text: '' };
    this.messages.push(m);
    this.sent = []; // its content as it was sent, which may come in pieces
    this.open = 'user';
    return m;
  }

  assistant() {
    const last = this.messages[this.messages.length - 1];
    if (last && last.role === 'assistant') return last;
    const m = { id: `agy-a${this.n++}`, role: 'assistant', items: [] };
    this.messages.push(m);
    return m;
  }

  add(u) {
    if (!u) return;
    switch (u.sessionUpdate) {
      case 'user_message_chunk': {
        const m = this.user(u.messageId || null);
        const c = u.content || {};
        const attached = attachedPart(c);
        const last = this.sent[this.sent.length - 1];
        if (attached) this.sent.push(attached);
        else if (last && last.type === 'text') last.text += textOf(c);
        else this.sent.push({ type: 'text', text: textOf(c) });
        m.parts = this.sent.map((p) => (p.type === 'text' ? { type: 'text', text: withoutEnvironment(p.text) } : p)).filter((p) => p.type !== 'text' || p.text);
        m.text = m.parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n\n');
        break;
      }
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const kind = u.sessionUpdate === 'agent_message_chunk' ? 'assistant' : 'reasoning';
        const m = this.assistant();
        const c = u.content || {};
        if (c.type === 'image' && c.data) { m.items.push({ id: `agy-i${this.n++}`, kind: 'image', mime: c.mimeType || 'image/png', data: c.data }); this.open = null; break; }
        const last = m.items[m.items.length - 1];
        if (last && last.kind === kind && this.open === kind) last.text += textOf(c);
        else { m.items.push({ id: `agy-t${this.n++}`, kind, text: textOf(c), ...(u.messageId ? { mid: u.messageId } : {}) }); this.open = kind; }
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        const prev = this.tools.get(u.toolCallId);
        const tc = { ...(prev ? prev.tc : {}), ...u };
        const item = toolItem(tc);
        if (prev) Object.assign(prev.item, item, { id: prev.item.id });
        else { const m = this.assistant(); m.items.push(item); this.tools.set(u.toolCallId, { tc, item }); }
        if (prev) prev.tc = tc;
        this.open = null;
        break;
      }
      case 'plan': {
        const text = (u.entries || []).map((e) => `${e.status === 'completed' ? '☑' : '☐'} ${e.content}`).join('\n');
        const m = this.assistant();
        const last = m.items[m.items.length - 1];
        if (last && last.kind === 'plan') last.text = text; else m.items.push({ id: `agy-p${this.n++}`, kind: 'plan', text });
        this.open = null;
        break;
      }
      default: break;
    }
  }

  result() {
    for (const m of this.messages) if (m.role === 'assistant') m.items = m.items.filter((i) => i.kind !== 'reasoning' || i.text.trim()).map((i) => (i.kind === 'tool' ? { ...i, status: i.status === 'running' ? 'completed' : i.status } : i));
    return this.messages.filter((m) => (m.role === 'user' ? m.parts.length : m.items.length));
  }
}

// ---------------------------------------------------------------------------
// The shared process: conversations, history and the account's models.

const PROBE_DIR = path.join(CONFIG_DIR, 'antigravity');
const PROBE_FILE = path.join(PROBE_DIR, 'probe.json');
const MODELS_FILE = path.join(PROBE_DIR, 'models.json');

/** A reader process asks nothing of the user: refuse any request. */
function refuseRequests(c) {
  c.on('request', (m) => {
    if (m.method === 'session/request_permission') c.respond(m.id, { outcome: { outcome: 'cancelled' } });
    else c.respondError(m.id, `WebAiTeX does not support ${m.method}`);
  });
}

class AcpShared {
  constructor() {
    this.conn = null;
    this.cwds = new Map(); // sessionId -> cwd (from the lists)
    this.models = { models: [], fetchedAt: 0, error: null, modes: [], nativeDefaults: null };
    try { const m = JSON.parse(fs.readFileSync(MODELS_FILE, 'utf8')); if (m && Array.isArray(m.models)) this.models = { ...this.models, ...m, error: null }; } catch { /* none yet */ }
  }

  connection() {
    if (this.conn && (this.conn.ready || this.conn.proc)) return this.conn;
    fs.mkdirSync(PROBE_DIR, { recursive: true, mode: 0o700 });
    const c = new AcpConnection({ cwd: PROBE_DIR });
    refuseRequests(c);
    c.on('exit', () => { if (this.conn === c) this.conn = null; });
    this.conn = c;
    return c;
  }

  async stop() { const c = this.conn; this.conn = null; if (c) await c.stop(); }

  /**
   * Run fn(connection) in a fresh `agy acp` process, stopped afterwards
   * (update36): a long-lived process answers from what it loaded before.
   */
  async fresh(fn, onUpdate = null) {
    fs.mkdirSync(PROBE_DIR, { recursive: true, mode: 0o700 });
    const c = new AcpConnection({ cwd: PROBE_DIR });
    if (onUpdate) c.on('notification', (m) => { if (m.method === 'session/update') onUpdate(m.params || {}); });
    refuseRequests(c);
    try {
      await c.start();
      return await fn(c);
    } finally {
      await c.stop();
    }
  }

  /**
   * The conversations (of a repository): in a fresh process too, like
   * read(), so conversations started or continued since (by WebAiTeX's live
   * processes or `agy` in a terminal) are listed; lists of the same scope in
   * flight together share one process.
   */
  list(repo) {
    this.listing = this.listing || new Map();
    const key = repo || '';
    if (this.listing.has(key)) return this.listing.get(key);
    const run = this.fresh((c) => this.listIn(c, repo));
    this.listing.set(key, run);
    const clear = () => { if (this.listing.get(key) === run) this.listing.delete(key); };
    run.then(clear, clear);
    return run;
  }

  async listIn(c, repo) {
    if (!c.can('list')) return { sessions: [], error: 'This Antigravity CLI cannot list its conversations; update it with agy update' };
    const cwds = repo ? [repo] : [null];
    if (repo) { try { const real = fs.realpathSync(repo); if (real !== repo) cwds.push(real); } catch { /* keep */ } }
    const all = [];
    for (const cwd of cwds) {
      let cursor = null;
      for (let page = 0; page < 10; page++) {
        const r = await c.request('session/list', { ...(cwd ? { cwd } : {}), ...(cursor ? { cursor } : {}) });
        for (const s of (r && r.sessions) || []) all.push(s);
        cursor = r && r.nextCursor;
        if (!cursor || all.length >= 300) break;
      }
    }
    const seen = new Set();
    const sessions = [];
    for (const s of all) {
      if (!s || !s.sessionId || seen.has(s.sessionId)) continue;
      seen.add(s.sessionId);
      if (s.cwd) this.cwds.set(s.sessionId, s.cwd);
      if (repo && s.cwd && !cwds.includes(s.cwd)) continue;
      const at = Date.parse(s.updatedAt || '') || 0;
      sessions.push({ id: s.sessionId, agent: 'antigravity', title: plainLinks(withoutEnvironment(s.title || '') || '(untitled)').slice(0, 200), cwd: s.cwd || repo, updatedAt: at });
    }
    sessions.sort((a, b) => b.updatedAt - a.updatedAt);
    return { sessions };
  }

  /**
   * A conversation's history: session/load replays it, in a fresh `agy acp`
   * process (start, load, close, stop) each time (update36). Antigravity keeps
   * a conversation in memory once a process has loaded it, and a later load
   * in the same process replays that first copy, even after session/close
   * (agy 2026-12-15): a long-lived reader would never see later turns, from
   * WebAiTeX's live processes or `agy` in a terminal. A fresh process starts
   * in about 0.15 s. Reads of the same conversation in flight together share
   * one load.
   */
  async read(id, cwd) {
    if (this.reading && this.reading.has(id)) return this.reading.get(id);
    this.reading = this.reading || new Map();
    const run = (async () => {
      let dir = cwd || this.cwds.get(id) || null;
      if (!dir) { await this.list(null).catch(() => {}); dir = this.cwds.get(id) || PROBE_DIR; }
      const transcript = new Transcript();
      await this.fresh(async (c) => {
        if (!c.can('load')) throw new Error('This Antigravity CLI cannot load conversations; update it with agy update');
        await c.request('session/load', { sessionId: id, cwd: dir, mcpServers: [] }, { timeoutMs: 120_000 });
        if (c.can('close')) await c.request('session/close', { sessionId: id }, { timeoutMs: 5000 }).catch(() => {});
      }, (p) => { if (p.sessionId === id) transcript.add(p.update); });
      return { messages: nameReplies(mergeSent(id, transcript.result())), cwd: dir, goal: null };
    })();
    this.reading.set(id, run);
    try { return await run; } finally { this.reading.delete(id); }
  }

  /**
   * The account's models (and each one's efforts), modes and defaults, read
   * from a probe conversation of WebAiTeX's own (kept and resumed, in the
   * configuration directory, so probing doesn't add conversations).
   */
  async fetchModels() {
    try {
      const c = this.connection();
      await c.start();
      let probe = null;
      try { probe = JSON.parse(fs.readFileSync(PROBE_FILE, 'utf8')).sessionId || null; } catch { /* none */ }
      let r = null;
      if (probe && (c.can('resume') || c.can('load'))) {
        try { r = await c.request(c.can('resume') ? 'session/resume' : 'session/load', { sessionId: probe, cwd: PROBE_DIR, mcpServers: [] }); } catch (e) { if (e.auth) throw e; r = null; }
      }
      if (!r) {
        r = await c.request('session/new', { cwd: PROBE_DIR, mcpServers: [] });
        probe = r.sessionId;
        writeJsonAtomic(PROBE_FILE, { sessionId: probe });
      }
      const o = sessionOptions(r);
      const takes = ((c.info || {}).agentCapabilities || {}).promptCapabilities || {};
      const images = !!takes.image;
      // (Only its Gemini models listen.)
      const audio = (ch) => !!takes.audio && /gemini/i.test(`${ch.value} ${ch.name}`);
      const efforts = {};
      const effortNames = {};
      const note = (model, opts) => {
        if (!opts.effort) { efforts[model] = { list: [], current: null }; return; }
        efforts[model] = { list: opts.effort.choices.map((x) => x.value), current: opts.effort.current };
        for (const x of opts.effort.choices) effortNames[x.value] = x.name;
      };
      if (o.model) {
        note(o.model.current, o);
        // Each model's efforts (they depend on the model), in the probe conversation only; then back.
        if (o.model.id && o.model.choices.length <= 40) {
          for (const ch of o.model.choices) {
            if (ch.value === o.model.current) continue;
            try {
              const x = await c.request('session/set_config_option', { sessionId: probe, configId: o.model.id, value: ch.value });
              note(ch.value, sessionOptions(x));
            } catch { /* unknown */ }
          }
          if (o.model.current) await c.request('session/set_config_option', { sessionId: probe, configId: o.model.id, value: o.model.current }).catch(() => {});
        }
      }
      const models = o.model ? o.model.choices.map((ch) => ({
        id: ch.value, displayName: ch.name, description: ch.description, isDefault: ch.value === o.model.current, images, audio: audio(ch),
        efforts: (efforts[ch.value] || {}).list || [], defaultEffort: (efforts[ch.value] || {}).current || null, effortNames, speeds: [],
      })) : [];
      const cur = models.find((m) => m.isDefault);
      this.models = {
        models, modes: o.mode ? o.mode.choices.map((x) => x.value) : [], modeNames: o.mode ? Object.fromEntries(o.mode.choices.map((x) => [x.value, x.name])) : {},
        nativeDefaults: { model: cur ? cur.id : null, modelName: cur ? cur.displayName : null, effort: cur ? cur.defaultEffort : null, speed: null, permissionMode: o.mode ? o.mode.current : null },
        fetchedAt: Date.now(), error: null,
      };
      if (c.can('close')) c.request('session/close', { sessionId: probe }).catch(() => {});
      try { writeJsonAtomic(MODELS_FILE, { ...this.models, error: undefined }); } catch { /* cache only */ }
    } catch (e) {
      this.models = { ...this.models, error: e.message };
    }
    return this.models;
  }
}

export const shared = new AcpShared();

/** Whether the CLI is installed and signed in: `agy login --status` (0: signed in). */
export function authStatus({ timeoutMs = 15000 } = {}) {
  return new Promise((resolve) => {
    try {
      execFile(cli(), ['login', '--status'], { timeout: timeoutMs, env: process.env }, (err, stdout, stderr) => {
        if (err && err.code === 'ENOENT') { resolve({ signedIn: false, installed: false, detail: 'Not installed' }); return; }
        const text = String(stdout || stderr || '').trim().split('\n').filter(Boolean).slice(-1)[0] || '';
        if (!err) resolve({ signedIn: true, installed: true, detail: text.slice(0, 200) || 'Signed in' });
        else resolve({ signedIn: false, installed: true, detail: text.slice(0, 200) || 'Not signed in' });
      });
    } catch (e) { resolve({ signedIn: false, installed: false, detail: e.message }); }
  });
}

export const listSessions = (repo) => shared.list(repo).catch((e) => ({ sessions: [], error: e.message }));

// The live conversations' history changes: a marker for the history cache (server.js historyStamp).
const changes = new Map();
// Also every 30 s, as the native CLI may add to a conversation.
export const historyStamp = (id) => `${changes.get(id) || 0}:${Math.floor(Date.now() / 30_000)}`;
const changed = (id) => { if (id) changes.set(id, (changes.get(id) || 0) + 1); };

export async function readSession(id, cwd = null) {
  return shared.read(id, cwd);
}

// ---------------------------------------------------------------------------
// A live conversation.

const LAUNCH = { allowAll: ['--sandbox'], [FULL_ACCESS]: ['--dangerously-skip-permissions'] };
const REQUEST_NAMES = { command: 'shell command', fileChange: 'file changes', tool: 'tool' };
const requestKind = (tc) => {
  const k = tc && tc.kind;
  if (k === 'execute') return 'command';
  if (k === 'edit' || k === 'delete' || k === 'move') return 'fileChange';
  return 'tool';
};

export class AntigravitySession extends EventEmitter {
  constructor({ repo, sessionId = null, settings = {} }) {
    super();
    this.agent = 'antigravity';
    this.repo = repo;
    this.sessionId = sessionId;
    this.settings = { ...settings };
    this.running = false;
    this.prompts = 0; // session/prompt requests in flight (a steer adds one)
    this.approvals = new Map();
    this.autoLog = [];
    this.tmpDir = sessionTempDir('antigravity');
    this.conn = null;
    this.launch = null;
    this.loaded = false;
    this.options = null;
    this.stream = null; // { id, kind, text }: the item being streamed
    this.names = new ReplyNames();
    this.tools = new Map();
    this.overridden = {};
  }

  hostPath(p) { return p; }

  launchKey() { return (LAUNCH[this.settings.permissionMode] || []).join(' '); }

  /** The process for this conversation's launch flags; another one (a different permission level) is stopped first. */
  async connection() {
    const key = this.launchKey();
    if (this.conn && this.launch === key && (this.conn.ready || this.conn.proc)) return this.conn;
    if (this.conn) { const old = this.conn; this.conn = null; this.loaded = false; old.removeAllListeners(); await old.stop(); }
    const c = new AcpConnection({ cwd: this.repo, args: LAUNCH[this.settings.permissionMode] || [], env: { TMPDIR: this.tmpDir } });
    c.on('notification', (m) => this.onNotification(m));
    c.on('request', (m) => this.onRequest(m));
    c.on('exit', (x) => {
      if (this.conn !== c) return;
      this.conn = null;
      this.loaded = false;
      if (this.running) this.finish({ status: 'failed', error: x.stopped ? null : 'Antigravity exited' });
    });
    this.conn = c;
    this.launch = key;
    await c.start();
    return c;
  }

  /** The conversation, open in this session's process: new, else resumed (or loaded, its replay ignored). */
  async ensureSession() {
    const c = await this.connection();
    if (this.loaded) return c;
    let r;
    if (!this.sessionId) {
      r = await c.request('session/new', { cwd: this.repo, mcpServers: [] });
      this.sessionId = r.sessionId;
      this.fresh = true;
      this.emit('event', { type: 'session', sessionId: this.sessionId });
    } else {
      this.replaying = true;
      try {
        r = await c.request(c.can('resume') ? 'session/resume' : 'session/load', { sessionId: this.sessionId, cwd: this.repo, mcpServers: [] }, { timeoutMs: 120_000 });
      } finally { this.replaying = false; }
    }
    this.loaded = true;
    this.options = sessionOptions(r);
    this.reportSettings();
    return c;
  }

  reportSettings() {
    const o = this.options || {};
    this.native = { model: o.model ? o.model.current : null, effort: o.effort ? o.effort.current : null, speed: null, permissionMode: o.mode ? o.mode.current : null };
    this.emit('event', { type: 'native_settings', settings: this.native });
  }

  applySettings(settings) { this.settings = { ...this.settings, ...settings }; }

  /** Model, effort and mode for the next prompt (only what differs from the session's own). */
  async applyOptions(c) {
    const o = this.options || {};
    const defaults = shared.models.nativeDefaults || {};
    const set = async (opt, value) => {
      if (!opt || value == null || value === opt.current) return;
      if (opt.id) {
        const r = await c.request('session/set_config_option', { sessionId: this.sessionId, configId: opt.id, value });
        if (r && (r.configOptions || r.config_options)) this.options = { ...this.options, ...Object.fromEntries(Object.entries(sessionOptions(r)).filter(([k, v]) => v && k !== 'mode')) };
        else opt.current = value;
      } else if (opt === o.model) {
        await c.request('session/set_model', { sessionId: this.sessionId, modelId: value });
        opt.current = value;
      }
    };
    // A value cleared after an override here goes back to the CLI's default; "Set default" does too.
    const pick = (key, value, fallback) => {
      if (value) { this.overridden[key] = true; return value; }
      if (this.overridden[key] || this.settings.useDefaults) { this.overridden[key] = false; return fallback || null; }
      return null;
    };
    await set(o.model, pick('model', this.settings.model, defaults.model));
    const eff = this.options.effort;
    const effort = pick('effort', this.settings.effort, null);
    if (eff && effort && eff.choices.some((x) => x.value === effort)) await set(eff, effort);
    const m = this.options.mode;
    const mode = nativeValue('antigravity', this.settings.permissionMode, m ? m.choices.map((x) => x.value) : []);
    if (m && mode && mode !== m.current && m.choices.some((x) => x.value === mode)) {
      if (m.id) await c.request('session/set_config_option', { sessionId: this.sessionId, configId: m.id, value: mode });
      else await c.request('session/set_mode', { sessionId: this.sessionId, modeId: mode });
      m.current = mode;
    }
    this.reportSettings();
  }

  input(parts, first) {
    const out = [];
    // The environment instructions go first in a new conversation's first message (ACP has no system prompt); history and titles leave them out.
    if (first) out.push({ type: 'text', text: markedEnvironment(this.repo) });
    for (const p of parts || []) {
      if (p.type === 'text' && p.text) out.push({ type: 'text', text: p.text });
      else if (p.type === 'image' && p.data) out.push({ type: 'image', mimeType: p.mime || 'image/png', data: p.data });
      else if (p.type === 'audio' && p.data) out.push({ type: 'audio', mimeType: p.mime || 'audio/wav', data: p.data });
    }
    if (out.length === (first ? 1 : 0)) out.push({ type: 'text', text: '' });
    return out;
  }

  async send(parts, { at = Date.now() } = {}) {
    if (this.running) throw new Error('A task is already running in this conversation');
    this.running = true;
    this.turnWork = false;
    this.turnLimit = null;
    this.textLimit = null;
    this.asked = (parts || []).filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n');
    this.names.message(this.asked);
    let c;
    try {
      c = await this.ensureSession();
      await this.applyOptions(c);
    } catch (e) {
      this.running = false;
      throw e;
    }
    this.turnMode = this.settings.permissionMode || null;
    this.emitPermState();
    const first = !!this.fresh;
    this.fresh = false;
    this.sent = recordSent(this.sessionId, parts, { at });
    this.replyAt = null;
    this.workAt = null; // when the last of the reply arrived
    this.prompt(c, this.input(parts, first));
    return { agent: 'antigravity', cwd: this.repo, sessionId: this.sessionId, model: this.settings.model || '(native default)', effort: this.settings.effort || '(native default)', permissionMode: this.settings.permissionMode || '(native default)', rpc: { method: 'session/prompt', launch: ['acp', ...(LAUNCH[this.settings.permissionMode] || [])] } };
  }

  /** One session/prompt: the turn ends when every prompt in flight has answered (a steer joins the turn). */
  prompt(c, prompt) {
    this.prompts += 1;
    c.request('session/prompt', { sessionId: this.sessionId, prompt }, { timeoutMs: 0 }).then((r) => {
      this.prompts -= 1;
      const u = r && r.usage;
      if (u) {
        const tokens = Math.max(0, (u.inputTokens || 0) - (u.cachedReadTokens || 0)) + (u.outputTokens || 0) + (u.thoughtTokens || 0);
        if (tokens > 0) this.emit('event', { type: 'usage', tokens });
      }
      if (this.prompts > 0) return;
      const reason = r && r.stopReason;
      this.finish({ status: reason === 'cancelled' || this.stopRequested ? 'interrupted' : reason === 'refusal' ? 'failed' : 'completed', error: reason === 'refusal' ? 'Antigravity refused to continue' : reason === 'max_tokens' ? 'The reply reached the token limit' : null });
    }, (e) => {
      this.prompts -= 1;
      if (e.notFound) this.loaded = false;
      // Out of quota: the first error's time counts (each request in flight reports it).
      if (!this.turnLimit) this.turnLimit = agyLimitError(e);
      if (this.prompts > 0) return;
      this.finish({ status: this.stopRequested ? 'interrupted' : 'failed', error: this.stopRequested ? null : e.message });
    });
  }

  finish({ status, error }) {
    if (!this.running) return;
    this.flush();
    for (const [id, t] of this.tools) if (t.item.status === 'running') this.emit('event', { type: 'item', item: { ...t.item, status: status === 'completed' ? 'completed' : 'failed' } });
    this.tools.clear();
    for (const id of this.approvals.keys()) this.emit('event', { type: 'approval_resolved', requestId: id });
    this.approvals.clear();
    this.running = false;
    this.prompts = 0;
    this.stopRequested = false;
    // The quota ran out: the queue holds until the reset (agentqueue.js), as for Claude Code.
    const limit = status === 'interrupted' ? null : this.turnLimit || this.textLimit;
    if (limit && status === 'completed') { status = 'failed'; error = 'Usage limit reached'; }
    // Refused before any reply: Antigravity doesn't keep the message.
    const at = Date.now();
    noteSent(this.sessionId, this.sent, !this.replyAt && status === 'failed' && !this.turnWork ? { dropped: true } : { done: at });
    this.sent = null;
    changed(this.sessionId);
    this.emit('event', { type: 'turn_completed', at, status, error, limit: limit || null, didWork: !!this.turnWork });
    this.emitPermState();
    if (this.stopWait) { this.stopWait(); this.stopWait = null; }
  }

  /** The item being streamed is complete (another kind of update came, or the turn ended). */
  flush() {
    const s = this.stream;
    if (!s) return;
    this.stream = null;
    if (s.kind === 'assistant' && s.text.trim()) this.replyStarts({ mid: s.mid, text: s.text.replace(/\s+/g, ' ').trim().slice(0, REPLY_CHARS) });
    if (s.kind === 'assistant') this.emit('event', { type: 'item', item: { id: s.id, kind: 'assistant', text: s.text, ...(s.text.trim() ? { ref: this.names.reply(s.text) } : {}) } });
    else if (s.text.trim()) this.emit('event', { type: 'item', item: { id: s.id, kind: 'reasoning', text: s.text } });
    if (s.kind === 'assistant' && s.text.trim()) {
      // A quota warning that ends the reply is no work of the turn's.
      const w = agyLimitText(s.text, { at: s.at, asked: this.asked });
      this.textLimit = w ? this.textLimit || w.limit : null;
      if (!w || w.rest.trim()) this.turnWork = true;
    }
  }

  /** Where the reply to the recorded message starts, to find its place in a history that leaves the message out. */
  replyStarts(at) {
    if (!this.sent || this.replyAt) return;
    this.replyAt = at;
    noteSent(this.sessionId, this.sent, { reply: at });
  }

  onNotification(m) {
    if (m.method !== 'session/update') return;
    const p = m.params || {};
    if (p.sessionId !== this.sessionId || this.replaying) return;
    const u = p.update || {};
    if (['agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update', 'plan'].includes(u.sessionUpdate)) this.workAt = Date.now();
    switch (u.sessionUpdate) {
      case 'agent_message_chunk':
      case 'agent_thought_chunk': {
        const kind = u.sessionUpdate === 'agent_message_chunk' ? 'assistant' : 'reasoning';
        const c = u.content || {};
        if (c.type === 'image' && c.data) { this.flush(); this.emit('event', { type: 'item', item: { id: `agy-i${crypto.randomBytes(4).toString('hex')}`, kind: 'image', mime: c.mimeType || 'image/png', data: c.data } }); break; }
        const text = textOf(c);
        if (!this.stream || this.stream.kind !== kind) { this.flush(); this.stream = { id: `agy-${kind[0]}${crypto.randomBytes(4).toString('hex')}`, kind, text: '', mid: u.messageId }; }
        this.stream.text += text;
        this.stream.at = Date.now();
        if (kind === 'assistant' && text) this.emit('event', { type: 'text_delta', itemId: this.stream.id, text });
        break;
      }
      case 'tool_call':
      case 'tool_call_update': {
        this.flush();
        this.textLimit = null; // the turn went on
        this.replyStarts({ tool: u.toolCallId });
        const prev = this.tools.get(u.toolCallId);
        const tc = { ...(prev ? prev.tc : {}), ...u };
        const item = toolItem(tc);
        this.tools.set(u.toolCallId, { tc, item });
        const cmd = commandOf(tc);
        // An agent's own TeX build: WebAiTeX's builds wait for it.
        if (cmd && isBuildCommand(cmd)) {
          if (!prev || prev.item.status !== 'running' || item.status !== 'running') this.emit('event', { type: 'build_command', id: u.toolCallId, running: item.status === 'running' });
        }
        const w = callWrites(tc);
        if (w) this.emit('event', { type: 'writes', id: u.toolCallId, running: item.status === 'running', ...w });
        if (item.status !== 'running') { this.turnWork = true; this.tools.delete(u.toolCallId); }
        this.emit('event', { type: 'item', item });
        break;
      }
      case 'plan': {
        this.flush();
        const text = (u.entries || []).map((e) => `${e.status === 'completed' ? '☑' : '☐'} ${e.content}`).join('\n');
        this.emit('event', { type: 'item', item: { id: `agy-plan-${this.sessionId}`, kind: 'plan', text } });
        break;
      }
      case 'current_mode_update':
        if (this.options && this.options.mode) { this.options.mode.current = u.currentModeId || null; this.reportSettings(); }
        break;
      case 'config_option_update':
      case 'config_options_update': {
        const o = sessionOptions(u);
        this.options = { ...(this.options || {}), ...Object.fromEntries(Object.entries(o).filter(([, v]) => v)) };
        this.reportSettings();
        break;
      }
      case 'usage_update':
        // Context usage: the tokens in the model's window, as Antigravity reports them.
        if (u.size > 0 && u.used >= 0) this.setContext({ used: u.used, max: u.size });
        break;
      default: break;
    }
  }

  setContext({ used, max }) {
    this.context = { used, max, percent: Math.round((used / max) * 1000) / 10, at: Date.now() };
    this.emit('event', { type: 'context', context: this.context });
  }

  onRequest(m) {
    const c = this.conn;
    if (!c) return;
    if (m.method !== 'session/request_permission') { c.respondError(m.id, `WebAiTeX does not support ${m.method}`); return; }
    const p = m.params || {};
    if (p.sessionId !== this.sessionId) { c.respond(m.id, { outcome: { outcome: 'cancelled' } }); return; }
    const tc = p.toolCall || {};
    const kind = requestKind(tc);
    const requestId = `agy-${m.id}`;
    const options = (p.options || []).map((o) => ({ id: String(o.optionId), label: o.name || o.optionId, kindOf: o.kind }));
    this.approvals.set(requestId, { id: m.id, options });
    const cmd = commandOf(tc);
    const title = kind === 'command' ? 'Run command?' : kind === 'fileChange' ? 'Apply file changes?' : 'Allow this tool?';
    const detail = [cmd || tc.title || '', ...(tc.locations || []).map((l) => l && l.path).filter(Boolean)].filter(Boolean).join('\n');
    const d = autoDecision('antigravity', this.settings.permissionMode, {});
    if (d) { this.answerAuto(requestId, kind, d); return; }
    this.emit('event', { type: 'approval_request', requestId, kind, title, detail, options: options.map(({ id, label }) => ({ id, label })) });
  }

  /**
   * The option of a decision: an option id, or allow / deny (WebAiTeX's own
   * answers). Allow is for this request; an "always" option only when nothing
   * else is offered and its name says it ends with the conversation.
   */
  pick(entry, decision) {
    const byId = entry.options.find((o) => o.id === decision);
    if (byId) return byId;
    const of = (k) => entry.options.find((x) => x.kindOf === k);
    if (decision === 'allow' || decision === 'accept') return of('allow_once') || entry.options.find((x) => x.kindOf === 'allow_always' && /\b(?:this|the) (?:conversation|session)\b/i.test(x.label)) || null;
    return of('reject_once') || of('reject_always') || null;
  }

  respondApproval(requestId, decision) {
    const e = this.approvals.get(requestId);
    if (!e || !this.conn) return false;
    this.approvals.delete(requestId);
    const o = this.pick(e, decision);
    this.conn.respond(e.id, o ? { outcome: { outcome: 'selected', optionId: o.id } } : { outcome: { outcome: 'cancelled' } });
    this.emit('event', { type: 'approval_resolved', requestId });
    return true;
  }

  pendingApproval() { return this.approvals.size > 0; }

  answerAuto(requestId, kind, decision) {
    if (!this.respondApproval(requestId, decision)) return;
    const entry = { id: `auto-${crypto.randomBytes(5).toString('hex')}`, at: Date.now(), type: 'auto_answer', requestId, decision, tool: REQUEST_NAMES[kind] || kind, mode: this.settings.permissionMode };
    this.autoLog.push(entry);
    if (this.autoLog.length > 200) this.autoLog.shift();
    this.emit('event', { ...entry, noteId: entry.id });
  }

  /** A settings change: Allow all and Deny all answer open requests at once; the rest applies from the next message. */
  async changeSettings(patch) {
    this.settings = { ...this.settings, ...patch };
    for (const [id, e] of [...this.approvals]) {
      const d = autoDecision('antigravity', this.settings.permissionMode, {});
      if (d) this.answerAuto(id, 'tool', d);
      else if (!e) this.approvals.delete(id);
    }
    this.emitPermState();
    return this.permState();
  }

  activeMode() {
    const sel = this.settings.permissionMode || null;
    if (sel === 'allowAll' || sel === 'denyAll') return sel;
    return this.running ? this.turnMode : sel;
  }

  permState() { return { running: !!this.running, active: this.activeMode(), sandboxed: this.turnMode !== FULL_ACCESS }; }

  emitPermState() { this.emit('event', { type: 'permission_state', state: this.permState() }); }

  /** A message during a reply joins the running turn (Antigravity steers it). */
  async steer(parts, clientId) {
    if (!this.running || !this.conn || !this.loaded) throw new Error('No reply is running to steer');
    const prompt = this.input(parts, false);
    if (!prompt.some((b) => b.type !== 'text' || b.text)) throw new Error('The message is empty');
    this.flush();
    const more = (parts || []).filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n');
    this.asked += `\n${more}`;
    this.names.message(more);
    const at = Date.now();
    const doneAt = this.workAt; // the reply so far ends here
    if (doneAt) noteSent(this.sessionId, this.sent, { done: doneAt });
    this.sent = recordSent(this.sessionId, parts, { at, steer: true });
    this.replyAt = null;
    this.workAt = null;
    this.prompt(this.conn, prompt);
    this.emit('event', { type: 'user_message', at, doneAt, clientId, mode: 'active', text: (parts || []).filter((p) => p.type === 'text').map((p) => p.text).join('\n\n') });
    return { status: 'delivered' };
  }

  /** Stop: session/cancel; open permission requests are answered cancelled; resolves once the turn has ended. */
  async stop() {
    if (!this.running) return { stopped: true, already: true };
    this.stopRequested = true;
    const done = new Promise((resolve) => { this.stopWait = resolve; });
    for (const [id, e] of [...this.approvals]) {
      this.approvals.delete(id);
      if (this.conn) this.conn.respond(e.id, { outcome: { outcome: 'cancelled' } });
      this.emit('event', { type: 'approval_resolved', requestId: id });
    }
    if (this.conn) this.conn.notify('session/cancel', { sessionId: this.sessionId });
    let timer;
    const limit = new Promise((resolve) => { timer = setTimeout(resolve, 30_000, 'timeout'); });
    const r = await Promise.race([done, limit]);
    clearTimeout(timer);
    if (r === 'timeout' && this.running) {
      // It did not answer the cancellation: end the process (the conversation resumes from its history).
      const c = this.conn;
      this.conn = null;
      this.loaded = false;
      if (c) await c.stop();
      this.finish({ status: 'interrupted', error: null });
    }
    return { stopped: true };
  }

  async rewindTo() { throw new Error('Antigravity cannot rewind a conversation'); }

  async compact() { throw new Error('Antigravity cannot compact a conversation from WebAiTeX'); }

  close() {
    const c = this.conn;
    this.conn = null;
    const dir = this.tmpDir;
    if (c) { c.removeAllListeners(); c.stop().finally(() => releaseSessionTempDir(dir)); } else releaseSessionTempDir(dir);
  }
}
