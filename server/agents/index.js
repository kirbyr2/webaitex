// Agent service: live sessions for Codex, Claude Code and Antigravity, model lists,
// native history and rounds of edits for the review workflow.
import { plainLinks } from '../../shared/fileref.js';
import { isNewConversation, newConversationId } from '../../shared/convid.js';
import { EventEmitter } from 'node:events';
import crypto from 'node:crypto';
import path from 'node:path';
import * as claude from './claude.js';
import * as codex from './codex.js';
import { codexServer } from './codex.js';
import * as antigravity from './antigravity.js';
import { AGENT_IDS } from '../../shared/activity.js';
import { FEATURES } from '../../shared/agentfeatures.js';
import { newTurn, addToTurn, turnSnapshot } from '../../shared/liveturn.js';
import { canHear } from '../../shared/agentmodel.js';
import { CANT_LISTEN, VOICE_TITLE } from '../../shared/recording.js';
import { CLIS } from '../updates.js';
import { settleType } from '../repotype.js';
import { cliProgram, findExecutable, installCommand, signInCommand } from '../cliinstall.js';

export { FEATURES };

export const AGENTS = AGENT_IDS;

const ENDED_KEEP = 100;

class AgentService extends EventEmitter {
  constructor() {
    super();
    this.sessions = new Map(); // key -> { session, repo, agent, task }
    this.models = { claude: claude.cachedModels(), codex: { models: [], fetchedAt: 0 }, antigravity: antigravity.shared.models };
    this.ended = [];
    this.permissionModes = { claude: [], codex: ['untrusted', 'on-request', 'never'] };
    // Close idle native processes; a later message resumes the session from history.
    this.reaper = setInterval(() => this.reapIdle(), 60_000);
    this.reaper.unref();
  }

  reapIdle(maxIdleMs = 20 * 60_000) {
    const now = Date.now();
    for (const [k, e] of this.sessions) {
      // Reload (a CLI updated): a session that was busy closes once idle; its next message resumes it on the new version.
      if (e.reloadWhenIdle && !e.session.running && !(e.session.pendingApproval && e.session.pendingApproval())) {
        try { e.session.close(); } catch { /* already closed */ }
        this.sessions.delete(k);
        continue;
      }
      if (e.session.running || now - (e.lastActive || 0) < maxIdleMs) continue;
      try { e.session.close(); } catch { /* already closed */ }
      this.sessions.delete(k);
    }
  }

  async refreshModels(agent) {
    if (!agent || agent === 'claude') {
      this.models.claude = await claude.fetchModels();
      this.permissionModes.claude = await claude.fetchPermissionModes();
    }
    if (!agent || agent === 'codex') {
      this.models.codex = await codexServer.fetchModels();
    }
    if (!agent || agent === 'antigravity') {
      this.models.antigravity = await antigravity.shared.fetchModels();
    }
    this.emit('models', this.capabilities());
    return this.capabilities();
  }

  /**
   * Reload (update28): the CLI was updated while WebAiTeX's processes of it
   * still run. Codex: the shared app-server (which lists the models) restarts
   * first. Idle sessions close now and resume from history with their next
   * message; sessions running a task or awaiting approval switch once idle.
   * Conversations and queues are kept.
   */
  async reloadCli(agent) {
    if (agent === 'codex') await codexServer.stop();
    if (agent === 'antigravity') await antigravity.shared.stop();
    for (const [k, e] of this.sessions) {
      if (e.agent !== agent) continue;
      const busy = e.session.running || e.session.goalActive || (e.session.pendingApproval && e.session.pendingApproval());
      if (busy) { e.reloadWhenIdle = true; continue; }
      try { e.session.close(); } catch { /* already closed */ }
      this.sessions.delete(k);
    }
    // The reaper looks for the busy ones again soon.
    if ([...this.sessions.values()].some((e) => e.reloadWhenIdle)) {
      const timer = setInterval(() => { this.reapIdle(); if (![...this.sessions.values()].some((e) => e.reloadWhenIdle)) clearInterval(timer); }, 5000);
      timer.unref();
    }
    return this.refreshModels(agent);
  }

  capabilities() {
    return {
      claude: {
        models: this.models.claude.models || [], error: this.models.claude.error || null, fetchedAt: this.models.claude.fetchedAt,
        nativeDefaults: this.models.claude.nativeDefaults || null,
        nativePermissionMode: this.models.claude.permissionMode, permissionModes: this.permissionModes.claude,
        // Allow all (in sandbox) needs WebAiTeX's sandbox and a policy that permits bypassPermissions.
        allowAll: !claude.deps.bwrapAvailable() ? 'no-sandbox' : this.models.claude.bypassDisabled ? 'policy' : 'ok',
        plan: this.permissionModes.claude.includes('plan'), goal: true,
      },
      codex: {
        models: this.models.codex.models || [], error: this.models.codex.error || null, fetchedAt: this.models.codex.fetchedAt,
        nativeDefaults: this.models.codex.nativeDefaults || null,
        permissionModes: this.permissionModes.codex, workModes: ['default', 'plan'], plan: true, goal: true,
      },
      antigravity: {
        models: this.models.antigravity.models || [], error: this.models.antigravity.error || null, fetchedAt: this.models.antigravity.fetchedAt,
        nativeDefaults: this.models.antigravity.nativeDefaults || null,
        nativePermissionMode: (this.models.antigravity.nativeDefaults || {}).permissionMode || null,
        permissionModes: this.models.antigravity.modes || [], modeNames: this.models.antigravity.modeNames || {},
        plan: (this.models.antigravity.modes || []).includes('plan'), goal: false,
      },
    };
  }

  async authStatus() {
    const one = async (agent, status) => {
      const executable = CLIS[agent].path();
      const st = findExecutable(executable) ? await status() : { signedIn: false, installed: false, detail: 'Not installed' };
      return {
        ...st, program: await cliProgram(agent, executable), signInCommand: await signInCommand(agent, executable),
        // Missing: how to install it, unless Settings names a path of its own (nothing installs there).
        ...(st.installed !== false ? {} : executable.includes('/') ? { missingPath: executable } : { install: await installCommand(agent, CLIS[agent]) }),
      };
    };
    const [c, x, g] = await Promise.all([one('claude', () => claude.authStatus()), one('codex', () => codexServer.authStatus()), one('antigravity', () => antigravity.authStatus())]);
    return { claude: c, codex: x, antigravity: g };
  }

  key(agent, id) { return `${agent}:${id}`; }

  /** Get or create a live session. A null id creates a new conversation. */
  getSession(agent, repo, id, settings) {
    if (id) {
      const s = this.sessions.get(this.key(agent, id));
      if (s) { s.lastActive = Date.now(); if (settings) s.session.applySettings(settings); return s; }
    }
    const Cls = agent === 'claude' ? claude.ClaudeSession : agent === 'antigravity' ? antigravity.AntigravitySession : codex.CodexSession;
    return this.adopt(agent, repo, new Cls({ repo, sessionId: id || null, settings: settings || {} }));
  }

  /** Before a new conversation's first message: a repository without a type gets it (it decides what the agent is told). */
  async newConversation(repo) {
    if (await settleType(repo).catch((e) => { console.warn(`WebAiTeX: project type: ${e.message}`); return false; })) this.emit('repoType', { repo });
  }

  /** Register a live session object (new conversations get a temporary key until their id is known). */
  adopt(agent, repo, session) {
    const id = session.sessionId;
    const entry = { session, repo, agent, task: null, builds: new Set(), approvals: new Map(), lastActive: Date.now(), tempKey: id ? null : `new-${crypto.randomBytes(4).toString('hex')}` };
    const k = id ? this.key(agent, id) : entry.tempKey;
    this.sessions.set(k, entry);
    session.on('event', (ev) => {
      entry.lastActive = Date.now();
      if (ev.type === 'session' && ev.sessionId && entry.tempKey) {
        this.sessions.delete(entry.tempKey);
        this.sessions.set(this.key(agent, ev.sessionId), entry);
        entry.tempKey = null;
      }
      if (ev.type === 'goal') entry.goal = ev.goal;
      // The requests that wait, for a page that connects later.
      if (ev.type === 'approval_request') entry.approvals.set(ev.requestId, ev);
      if (ev.type === 'approval_resolved') entry.approvals.delete(ev.requestId);
      if (ev.type === 'turn_completed') entry.approvals.clear();
      // The times its bubbles show, one for every page (update43).
      if (ev.type === 'user_message' || ev.type === 'turn_completed') ev = { at: Date.now(), ...ev };
      if (entry.turn) addToTurn(entry.turn, ev);
      if (agent === 'claude') delete ev.took; // (its transcript, read next, has it to the second)
      // An agent's build command (server/agentbuild.js): it ends with its result or with the turn.
      if (ev.type === 'build_command') {
        const key = `${agent}:${ev.id}`;
        if (ev.running) entry.builds.add(key);
        else if (!entry.builds.delete(key)) return;
        this.emit('agentBuild', { repo, id: key, running: ev.running });
        return;
      }
      // A tool that writes files (undo.js): files, the ones it names, or null when it may write any.
      if (ev.type === 'writes') {
        const files = ev.files && ev.files.map((f) => path.resolve(repo, session.hostPath ? session.hostPath(f) : f));
        this.emit('writes', { repo, agent, sessionId: session.sessionId, task: entry.task, id: ev.id, files, running: ev.running, background: !!ev.background });
        return;
      }
      if (ev.type === 'turn_completed') {
        for (const key of entry.builds) this.emit('agentBuild', { repo, id: key, running: false });
        entry.builds.clear();
      }
      // A turn the agent started by itself (a goal it continues) without a
      // task of WebAiTeX's: it is a task of its own, from now until it stops.
      if (ev.type === 'turn_started' && ev.auto && !entry.task) {
        entry.task = { id: crypto.randomBytes(6).toString('hex'), paper: null, startedAt: Date.now(), rounds: null, auto: true };
        entry.turn = newTurn({ id: entry.task.id });
        this.emit('taskStart', { agent, repo, sessionId: session.sessionId, task: entry.task });
      }
      this.emit('event', { agent, repo, sessionId: session.sessionId, task: entry.task, ...ev });
      if (ev.type === 'turn_completed' && !ev.continues) {
        const task = entry.task;
        entry.task = null;
        entry.turn = null;
        if (task) this.ended = [...this.ended, { agent, repo, sessionId: session.sessionId, task: { id: task.id } }].slice(-ENDED_KEEP);
        // A turn the user (or a stop condition) stopped ends as interrupted, whatever the CLI reports.
        const status = entry.interruptRequested ? 'interrupted' : ev.status;
        const stopReason = entry.interruptRequested ? (entry.stopReason || 'user') : null;
        entry.interruptRequested = false;
        entry.stopReason = null;
        // A usage limit ended it: the queue holds until the reset (agentqueue.js).
        if (task) this.emit('taskEnd', { agent, repo, sessionId: session.sessionId, task, status, stopReason, error: ev.error || null, limit: ev.limit || null, didWork: !!ev.didWork });
      }
    });
    return entry;
  }

  /** A recording goes only to a model that can listen (update46): another would answer without it. */
  checkHears(agent, session, settings, parts) {
    if (!(parts || []).some((p) => p.type === 'audio')) return;
    if (canHear(agent, this.capabilities(), settings || session.settings || {}, session.native) === false) throw new Error(CANT_LISTEN);
  }

  /**
   * Send a turn. `paper` is the paper the task targets: it keeps targeting it
   * even if the user switches papers while it runs. `fresh`: what a new
   * conversation is called until its agent names it.
   */
  async send({ agent, repo, sessionId, fresh = null, pendingKey = null, paper, parts, settings, onStart, clientTaskId, inner = false }) {
    // A rewind of this conversation in progress: deliveries wait until it settles.
    if (sessionId && !inner && this.locks && this.locks.get(this.key(agent, sessionId))) await this.locks.get(this.key(agent, sessionId));
    if (!sessionId && !pendingKey) await this.newConversation(repo);
    // A Claude Code branch that starts with this message.
    const pending = !sessionId && pendingKey ? this.sessions.get(pendingKey) : null;
    if (!sessionId && pendingKey && !pending) throw new Error('The branch is no longer available; branch the conversation again');
    const entry = pending || this.getSession(agent, repo, sessionId, settings);
    if (pending && settings) pending.session.applySettings(settings);
    if (entry.session.running) throw new Error('A task is already running in this conversation');
    this.checkHears(agent, entry.session, settings, parts);
    const firstLine = plainLinks((parts || []).filter((p) => p.type === 'text' && p.text).map((p) => p.text).join(' ')).replace(/\s+/g, ' ').trim().slice(0, 80);
    const task = { id: (typeof clientTaskId === 'string' && /^[\w-]{1,64}$/.test(clientTaskId)) ? clientTaskId : crypto.randomBytes(6).toString('hex'), paper: paper || null, startedAt: Date.now(), rounds: null, title: firstLine || ((parts || []).some((p) => p.type === 'audio') ? VOICE_TITLE : '') };
    // A new conversation's name until it has its id: the page's, else this task's (shared/convid.js).
    if (!sessionId) task.fresh = isNewConversation(fresh) ? fresh : newConversationId(task.id);
    // The message itself, for sending it again after a usage limit refused it (never broadcast).
    Object.defineProperty(task, 'input', { value: parts, enumerable: false });
    if (onStart) task.rounds = await onStart(task);
    entry.task = task;
    // What the turn shows, from its message on, for a page that connects later.
    entry.turn = newTurn({ id: task.id, parts: parts || [], at: task.startedAt });
    this.emit('taskStart', { agent, repo, sessionId: entry.session.sessionId, task, turn: turnSnapshot(entry.turn) });
    let details;
    try {
      details = await entry.session.send(parts, { at: task.startedAt });
    } catch (e) {
      entry.task = null;
      entry.turn = null;
      this.emit('taskEnd', { agent, repo, sessionId: entry.session.sessionId, task, status: 'failed', error: e.message, refused: true });
      throw e;
    }
    return { sessionId: entry.session.sessionId, tempKey: entry.tempKey, task, details };
  }

  /** One rewind-and-resubmit at a time per conversation; queued deliveries wait for it. */
  serial(agent, sessionId, fn) {
    this.locks = this.locks || new Map();
    const k = this.key(agent, sessionId);
    const prev = this.locks.get(k) || Promise.resolve();
    const run = prev.catch(() => {}).then(fn);
    const tail = run.catch(() => {});
    this.locks.set(k, tail);
    tail.then(() => { if (this.locks.get(k) === tail) this.locks.delete(k); });
    return run;
  }

  busy(agent, sessionId) { return !!(this.locks && this.locks.get(this.key(agent, sessionId))); }

  /**
   * Rewrite a conversation from a user message: rewind natively before it,
   * then submit `parts` (the revision, or the original input for Retry) on
   * the same conversation. Errors carry stage 'rewind' (nothing changed) or
   * 'send' (rewound; the submission alone can be retried).
   */
  async rewindSend({ agent, repo, sessionId, target, parts, settings, onStart, clientTaskId }) {
    if (!FEATURES[agent] || !FEATURES[agent].rewind) throw new Error('This agent cannot rewrite a conversation');
    if (!sessionId) throw new Error('The conversation has not started yet');
    return this.serial(agent, sessionId, async () => {
      const entry = this.getSession(agent, repo, sessionId, settings);
      try { this.checkHears(agent, entry.session, settings, parts); await entry.session.rewindTo(target); } catch (e) { e.stage = 'rewind'; throw e; }
      this.emit('event', { agent, repo, sessionId, type: 'rewound', target });
      try {
        return { ...(await this.send({ agent, repo, sessionId, parts, settings, onStart, clientTaskId, inner: true })), rewound: true };
      } catch (e) {
        e.stage = 'send';
        // Nothing runs now: let the session go (Codex frees the thread for other clients).
        if (entry.session.release && !entry.session.running) entry.session.release();
        throw e;
      }
    });
  }

  /**
   * Branch conversation at a reply: Codex forks the thread through that turn
   * (thread/fork); Claude Code forks the session at that entry when the new
   * conversation's first message starts it (--fork-session). last: at the
   * last finished reply instead (codex.js lastFinishedTurn's options).
   */
  async branch({ agent, repo, sessionId, at, last = null }) {
    if (!FEATURES[agent] || !FEATURES[agent].branch) throw new Error('This agent cannot branch a conversation');
    if (last && agent === 'codex' && sessionId) {
      const turnId = await codex.lastFinishedTurn(sessionId, last);
      if (!turnId) throw new Error('This conversation has no finished reply to branch from');
      at = { turnId };
    }
    if (!sessionId || !at) throw new Error('This reply has no native id; reload the conversation and try again');
    if (agent === 'codex') {
      // The fork runs on the branch's own app-server (the original's may be
      // busy or hold its thread): the new thread's only writer is the branch,
      // which releases it until its first message resumes it there.
      const s = new codex.CodexSession({ repo, sessionId: null, settings: {} });
      const id = await s.forkFrom(sessionId, at.turnId);
      this.adopt(agent, repo, s);
      return { sessionId: id };
    }
    const s = new claude.ClaudeSession({ repo, sessionId: null, settings: {} });
    s.forkFrom = { sessionId, at: at.uuid };
    const entry = this.adopt(agent, repo, s);
    return { pendingKey: entry.tempKey };
  }

  /** A side question (/btw) to a running Claude Code conversation. */
  async sideQuestion({ agent, sessionId, question }) {
    if (agent !== 'claude') throw new Error('Side questions are available for Claude Code');
    const e = sessionId ? this.find(agent, sessionId) : null;
    if (!e) throw new Error('The conversation is not running here');
    if (!e.session.sideQuestion) throw new Error('Side questions are unavailable');
    return e.session.sideQuestion(question);
  }

  /** Deliver a queued follow-up to the running turn of a conversation. */
  async steer({ agent, sessionId, parts, clientId }) {
    const e = sessionId ? this.find(agent, sessionId) : null;
    if (!e || !e.session.running) throw new Error('The reply has already finished');
    if (!e.session.steer) throw new Error('This agent cannot take a message during a reply');
    this.checkHears(agent, e.session, null, parts);
    e.lastActive = Date.now();
    return e.session.steer(parts, clientId);
  }

  /**
   * Native goal operations. Codex: thread/goal/* (set, edit, pause, resume,
   * clear, get) at any time. Claude Code: /goal clear and /goal (status) on an
   * idle conversation; setting a goal is a message (/goal <condition>) sent
   * like any other, see the send route.
   */
  async goalAction({ agent, repo, sessionId, action, objective, settings }) {
    if (!FEATURES[agent] || !FEATURES[agent].goal) throw new Error('This agent has no goals');
    if (agent === 'codex') {
      if (!sessionId && action !== 'set') throw new Error('No goal is set in this conversation');
      if (!sessionId) await this.newConversation(repo);
      const entry = this.getSession(agent, repo, sessionId, settings);
      const goal = await entry.session.goalAction(action, objective);
      return { goal, sessionId: entry.session.sessionId };
    }
    if (!sessionId) throw new Error('No goal is set in this conversation');
    const entry = this.getSession(agent, repo, sessionId, settings);
    if (action === 'get') return { goal: await entry.session.goalStatus(), sessionId };
    if (action === 'clear') return { goal: await entry.session.goalClear(), sessionId };
    throw new Error('Claude Code sets a goal with a /goal message');
  }

  /** Native compaction of a conversation (update28): Codex thread/compact/start, Claude Code /compact. */
  async compact({ agent, repo, sessionId, settings }) {
    if (!FEATURES[agent] || !FEATURES[agent].compact) throw new Error('This agent cannot compact a conversation');
    if (!sessionId) throw new Error('This conversation has no messages yet');
    const entry = this.getSession(agent, repo, sessionId, settings);
    entry.lastActive = Date.now();
    const context = await entry.session.compact();
    return { context };
  }

  /** The context usage last reported in a live conversation, or null (unavailable: no reminder). */
  async contextUsage(agent, sessionId) {
    const e = sessionId ? this.find(agent, sessionId) : null;
    if (!e) return null;
    if (e.session.context) return e.session.context;
    return e.session.refreshContext ? e.session.refreshContext() : null;
  }

  /**
   * A conversation's goal as its native record holds it: the live session's
   * state, else Codex's thread/goal/get or Claude Code's transcript.
   */
  async goalState(agent, sessionId) {
    if (!sessionId || !FEATURES[agent] || !FEATURES[agent].goal) return null;
    const e = this.find(agent, sessionId);
    if (e && e.goal !== undefined) return e.goal;
    if (agent === 'codex') {
      const r = await codexServer.request('thread/goal/get', { threadId: sessionId });
      return codex.codexGoal(r && r.goal);
    }
    return claude.transcriptGoal(sessionId);
  }

  /** Host path of a file an agent reported (its sandbox may remap /tmp). */
  hostPath(agent, sessionId, p) {
    const e = sessionId ? this.find(agent, sessionId) : null;
    return e && e.session.hostPath ? e.session.hostPath(p) : p;
  }

  /** A conversation by its id, or a new one without an id by the name its page gave it (new-…, shared/convid.js). */
  find(agent, sessionId) {
    if (isNewConversation(sessionId)) return [...this.sessions.values()].find((e) => e.agent === agent && e.task && e.task.fresh === sessionId) || null;
    return this.sessions.get(this.key(agent, sessionId)) || [...this.sessions.values()].find((e) => e.agent === agent && e.session.sessionId === sessionId) || null;
  }

  /**
   * Stop the whole ongoing execution (Stop, and the automatic stop
   * conditions): the agent's native stop, confirmed before it resolves —
   * Codex pauses an active goal and interrupts every turn until none runs;
   * Claude Code interrupts its query (its goal stays set, idle until the next
   * message). `reason`: 'user' | 'duration' | 'tokens'.
   */
  async stop(agent, sessionId, reason = 'user') {
    const e = this.find(agent, sessionId);
    if (!e) return { stopped: true, already: true };
    if (e.session.running || e.goal?.status === 'active') { e.interruptRequested = true; e.stopReason = e.stopReason && e.stopReason !== 'user' ? e.stopReason : reason; }
    try {
      return await e.session.stop();
    } catch (err) {
      e.interruptRequested = e.session.running;
      throw err;
    }
  }

  /**
   * A conversation's settings changed (the menus, a permission card): the
   * live session follows at once where it can (see changeSettings of each
   * driver). A new conversation is found by its running task.
   */
  async changeSettings({ agent, sessionId, taskId, settings }) {
    const e = (sessionId && this.find(agent, sessionId))
      || (taskId ? [...this.sessions.values()].find((x) => x.agent === agent && x.task && x.task.id === taskId) : null);
    if (!e) return { live: false };
    return { live: true, state: await e.session.changeSettings(settings) };
  }

  respondApproval(agent, sessionId, requestId, decision, answers) {
    const e = this.find(agent, sessionId);
    return e ? e.session.respondApproval(requestId, decision, answers) : false;
  }

  running(repo) {
    return [...this.sessions.values()].filter((e) => e.session.running && (!repo || e.repo === repo)).map((e) => ({ agent: e.agent, repo: e.repo, sessionId: e.session.sessionId, task: e.task, goal: e.goal || null, approvals: [...e.approvals.values()], turn: turnSnapshot(e.turn) }));
  }

  /** The latest tasks that ended, for a page that was away meanwhile. */
  recentlyEnded(repo) { return this.ended.filter((e) => e.repo === repo); }

  /** When the turn that runs in a conversation began, or null. */
  turnSince(agent, id) { const e = this.find(agent, id); return e && e.turn ? e.turn.since : null; }

  async listSessions(agent, repo) {
    if (agent === 'claude') return { sessions: await claude.listSessions(repo) };
    if (agent === 'antigravity') return antigravity.listSessions(repo);
    return codex.listSessions(repo);
  }

  async readSession(agent, id) {
    const r = agent === 'claude' ? await claude.readSession(id) : agent === 'antigravity' ? await antigravity.readSession(id, (this.find(agent, id) || {}).repo || null) : await codex.readSession(id);
    // Automatic answers of the live session: the chat shows them after a reload too.
    const e = this.find(agent, id);
    if (e && e.session.autoLog && e.session.autoLog.length && r) r.autoNotes = e.session.autoLog;
    if (e && e.session.permState && r) r.permState = e.session.permState();
    return r;
  }

  shutdown() {
    for (const e of this.sessions.values()) e.session.close();
    antigravity.shared.stop().catch(() => {});
  }
}

export const agents = new AgentService();
