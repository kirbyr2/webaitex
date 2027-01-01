// The message queue of every conversation, kept by the server: messages sent
// while the agent is replying, and everything held during a usage limit. It
// works with every browser closed and survives a restart (queues.json in the
// configuration directory), and every device shows the same queue.
//
// A queue item is a saved draft of the workspace (draftId; its draft stays in
// the draft store, out of the strip, until it is sent) or a message of the
// server's own: the continuation after a limit, or a message a limit refused
// before the agent did anything (its parts are kept with the item).
//
// A message sent while its images are uploading (update39) waits here too, in
// its place, idle agent or not, until the last one is in: needs names them.
// The pages that upload images say which they still have and which failed
// (uploads); an image no page has any more is gone. Such a message is "not
// sent" until it is retried, sent without the image or taken back, and goes on
// by itself when the image arrives after all. A recording (update46) is kept
// on the device that made it until it is uploaded, so it is never gone: its
// message waits, however long that device is away.
//
// A message with recordings that the agent didn't take is a draft again
// (putBack, voicesend.js), at the head of its queue with the reason.
//
// Usage limits: when a turn ends with a limit that has a reset time, the
// conversation is held until the reset plus one minute (an absolute instant).
// The continuation (the turn had done work) or the refused message goes to
// the head of the queue; at the start time the queue sends one message per
// turn, in order, each with the conversation's settings at that moment. A
// queued message refused again moves the time to the new reset; the third
// refusal in a row pauses the queue. Force send now sends at once and is not
// counted. Notices: limit hit (once per agent and reset; a limit without a
// reset time at most once per agent per hour), started and finished (each
// hold's own switches), paused. A queue emptied while held keeps the hold
// (the agent is still limited) until its time, then it ends quietly; a paused
// hold emptied is unpaused first.
import { AGENT_IDS } from '../shared/activity.js';
import { plainLinks } from '../shared/fileref.js';
import { isNewConversation } from '../shared/convid.js';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG_DIR, writeJsonAtomic } from './config.js';
import { holdStart, MAX_REJECTIONS, CONTINUE_TEXT } from '../shared/holdtime.js';
import { VOICE_TITLE } from '../shared/recording.js';

const FILE = () => path.join(CONFIG_DIR, 'queues.json');
const newId = () => `q-${crypto.randomBytes(6).toString('hex')}`;
const SENT_KEEP = 500;
const NAMED_KEEP = 200;
// A page whose connection was lost (a phone locked, a tunnel) may come back and go on uploading.
const AWAY_MS = 2 * 60_000;
const NO_RESET_NOTICE_MS = 3600 * 1000;
// Resets this close are one limit: Antigravity reports a duration, so its reset moves by a moment.
const SAME_RESET_MS = 2 * 60_000;

/** The first line of a message, for notices and titles. */
export const firstLine = (text) => plainLinks(text).split('\n').map((l) => l.trim()).find(Boolean) || '';

/** What a message is called in a notice: its first line, or that it is a recording. */
const nameOf = (text, attached) => firstLine(text) || ((attached || []).some((x) => x.type === 'audio') ? VOICE_TITLE : '');

/** The text of message parts (images are named). */
const partsText = (parts) => (parts || []).filter((p) => p.type === 'text' && p.text).map((p) => p.text).join('\n');

/**
 * @param {object} o
 * @param {object} o.agents      the AgentService (events, find)
 * @param {Function} o.sendItem  async (conv, item) → { task } : starts the turn (server.js)
 * @param {Function} o.notify    (type, ev) → delivers a notice (notify.js deliver)
 * @param {Function} o.broadcast (repo, msg)
 * @param {Function} [o.putBack] (task, end of its turn) → the messages it didn't take: [{ draftId, text, images, paper, steer }]
 * @param {Function} [o.now]
 * @param {string} [o.file]
 * @param {number} [o.awayMs]    how long images stay on their way after their page's connection was lost
 */
export function createQueues({ agents, sendItem, notify = () => {}, broadcast = () => {}, putBack = () => [], now = Date.now, file = null, startDelayMs = 3000, awayMs = AWAY_MS }) {
  const where = () => file || FILE();
  const convs = new Map(); // key -> conv
  const inflight = new Map(); // taskId -> { key, item, forced }
  const timers = new Map(); // key -> timeout
  const draining = new Set();
  let sent = []; // draft ids the server has sent: { repo, draftId }
  const named = new Map(); // agent:new-… → the id its conversation got
  const unstarted = new Set(); // tasks of first messages that ended without a conversation
  const pages = new Map(); // a page that uploads images → { images: Map(id → why it failed, or null), timer }
  // The last limitHit per agent ({ resetAt, limitType }) and the last one without a reset time (ms): one notice per limit.
  const lastLimitHit = new Map();
  const lastNoReset = new Map();

  // ---- persistence

  function load() {
    let data = null;
    try { data = JSON.parse(fs.readFileSync(where(), 'utf8')); } catch { data = null; }
    if (!data || typeof data !== 'object') return;
    for (const c of Object.values(data.conversations || {})) {
      if (!c || !AGENT_IDS.includes(c.agent) || typeof c.repo !== 'string' || !Array.isArray(c.items)) continue;
      if (!c.sessionId && !isNewConversation(c.fresh)) continue;
      // A task the server waited for is gone after a restart: such a queue starts a new conversation.
      const key = keyOf(c.agent, c.sessionId, c.fresh);
      convs.set(key, { ...c, key, taskId: null, items: c.items.map((i) => (i.status === 'steering' ? { ...i, status: 'queued' } : i)) });
    }
    // Its pages connect again and say what they still upload.
    const awaited = [...convs.values()].flatMap((c) => c.items.flatMap((i) => i.needs || []));
    if (awaited.length) { pages.set('restart', { images: new Map(awaited.map((id) => [id, null])), timer: null }); away('restart'); }
    for (const [k, id] of Object.entries(data.named || {})) if (typeof id === 'string') named.set(k, id);
    sent = Array.isArray(data.sent) ? data.sent.slice(-SENT_KEEP) : [];
    for (const [agent, l] of Object.entries(data.limits || {})) if (AGENT_IDS.includes(agent) && l && l.resetAt > now()) lastLimitHit.set(agent, { resetAt: l.resetAt, limitType: l.limitType || null });
  }
  function save() {
    const conversations = {};
    for (const [k, c] of convs) if (c.items.length || c.hold) conversations[k] = c;
    try { writeJsonAtomic(where(), { conversations, sent, named: Object.fromEntries(named), limits: Object.fromEntries(lastLimitHit) }); } catch (e) { console.error('queues', e.message); }
  }

  // ---- views

  const publicItem = (i) => ({ id: i.id, kind: i.kind, draftId: i.draftId || null, text: i.text || '', images: i.images || [], status: i.status || 'queued', error: i.error || null, needs: i.needs || [], lost: i.lost || {}, forced: !!i.forced, at: i.at, paper: i.paper || null });
  const publicHold = (h) => (h ? { until: h.until, resetAt: h.resetAt, limitType: h.limitType || null, phase: h.phase, paused: !!h.paused, rejections: h.rejections || 0, notifyStart: h.notifyStart !== false, notifyFinish: h.notifyFinish !== false } : null);
  const view = (c) => ({ key: c.key, agent: c.agent, sessionId: c.sessionId || null, fresh: c.fresh || null, taskId: c.taskId || null, repo: c.repo, directoryOnly: !!c.directoryOnly, items: c.items.map(publicItem), hold: publicHold(c.hold), starting: [...inflight.values()].some((f) => f.pending && current(f.key) === c) });
  const changed = (c, extra = {}) => { save(); broadcast(c.repo, { type: 'queue', conv: view(c), ...extra }); };

  // ---- keys

  const keyOf = (agent, sessionId, fresh) => `${agent}:${sessionId || fresh}`;
  /** A new conversation got its id (task: a turn of it): its queue goes on under that one. */
  function gotId(agent, task, sessionId) {
    if (!task || !isNewConversation(task.fresh) || !sessionId) return null;
    return rename(keyOf(agent, null, task.fresh), agent, sessionId);
  }
  function rename(from, agent, sessionId) {
    if (named.get(from) !== sessionId) {
      named.set(from, sessionId);
      for (const k of named.keys()) { if (named.size <= NAMED_KEEP) break; named.delete(k); }
    }
    const c = convs.get(from);
    if (!c) return null;
    convs.delete(from);
    const to = keyOf(agent, sessionId);
    const into = convs.get(to);
    const next = into ? { ...into, items: [...into.items, ...c.items], hold: into.hold || c.hold } : { ...c, key: to, sessionId, fresh: null, taskId: null, pendingKey: null };
    convs.set(to, next);
    changed(next, { renamedFrom: from });
    return next;
  }

  /** The conversation of a key, also one that got its id meanwhile. */
  const current = (key) => convs.get(key) || convs.get(keyOf(key.slice(0, key.indexOf(':')), named.get(key))) || null;

  const running = (c) => {
    if (c.taskId && !c.sessionId) return true; // waiting for the first task of a new conversation
    const e = c.sessionId && agents.find(c.agent, c.sessionId);
    return !!(e && (e.session.running || e.task)) || [...inflight.values()].some((f) => f.key === c.key && f.pending);
  };
  const waiting = (c, t = now()) => !!(c.hold && c.hold.phase === 'waiting' && (c.hold.paused || c.hold.until > t));

  // ---- images on their way (update39)

  /** Where an image is that a message waits for: null while a page uploads it, else why not. */
  function lostBecause(id) {
    let why = 'gone';
    for (const p of pages.values()) {
      if (!p.images.has(id)) continue;
      if (!p.images.get(id)) return null;
      why = p.images.get(id);
    }
    return why;
  }
  /** What the pages say about their images changed: the messages that wait for them show it. */
  function checkImages() {
    for (const c of convs.values()) {
      let any = false;
      c.items = c.items.map((i) => {
        if (!i.needs || !i.needs.length) return i;
        const spoken = new Set((i.images || []).filter((x) => x.type === 'audio').map((x) => x.id));
        const lost = Object.fromEntries(i.needs.map((id) => [id, lostBecause(id)]).filter(([id, why]) => why && !(why === 'gone' && spoken.has(id))));
        const status = Object.keys(lost).length ? 'failed' : 'images';
        if (status === i.status && JSON.stringify(lost) === JSON.stringify(i.lost || {})) return i;
        any = true;
        return { ...i, status, lost };
      });
      if (any) changed(c);
    }
  }
  /** A message without waiting for these images any more: with the last one it is an ordinary queued one. */
  function lessNeeds(i, ids) {
    const needs = (i.needs || []).filter((x) => !ids.includes(x));
    const lost = Object.fromEntries(Object.entries(i.lost || {}).filter(([x]) => needs.includes(x)));
    return { ...i, needs, lost, status: !needs.length ? 'queued' : Object.keys(lost).length ? 'failed' : 'images' };
  }
  /** A page's message for the queue (item.needs: its images that `page` is still uploading). */
  function message(item, page) {
    const needs = Array.isArray(item.needs) ? item.needs : [];
    if (needs.length && page) {
      if (!pages.has(page)) { pages.set(page, { images: new Map(), timer: null }); away(page); }
      for (const id of needs) if (!pages.get(page).images.has(id)) pages.get(page).images.set(id, null);
    }
    return { id: item.id && /^[\w-]{1,64}$/.test(item.id) ? item.id : newId(), kind: 'message', draftId: item.draftId, text: String(item.text || '').slice(0, 200000), images: Array.isArray(item.images) ? item.images.slice(0, 50) : [], paper: item.paper || null, locations: Array.isArray(item.locations) ? item.locations.slice(0, 200) : [], needs, status: needs.length ? 'images' : 'queued', at: new Date(now()).toISOString() };
  }
  /** A page's connection was lost: its images count as on their way for a while. */
  function away(page) {
    const p = pages.get(page);
    if (!p) return;
    clearTimeout(p.timer);
    p.timer = setTimeout(() => { pages.delete(page); checkImages(); }, awayMs);
    p.timer.unref?.();
  }

  // ---- timers

  function schedule(c) {
    clearTimeout(timers.get(c.key));
    timers.delete(c.key);
    if (!c.hold || c.hold.phase !== 'waiting' || c.hold.paused) return;
    const wait = Math.max(0, c.hold.until - now());
    const timer = setTimeout(() => { timers.delete(c.key); reachStart(c.key); }, Math.min(wait, 2 ** 31 - 1));
    timer.unref?.();
    timers.set(c.key, timer);
  }

  /**
   * The queue became empty: a held conversation stays held until its time
   * (the agent is still limited), then ends quietly; a paused hold is unpaused
   * (nothing is left to refuse) and its rejections reset.
   */
  function emptied(c) {
    if (c.items.length || !c.hold || c.hold.phase !== 'waiting') return;
    if (c.hold.paused) { c.hold.paused = false; c.hold.rejections = 0; }
    if (c.hold.until <= now()) { c.hold = null; return; }
    schedule(c);
  }

  /** The start time arrived: the queue sends, or (nothing left) the hold ends quietly. */
  function reachStart(key) {
    const c = convs.get(key);
    if (!c || !c.hold || c.hold.phase !== 'waiting' || c.hold.paused) return;
    if (c.hold.until > now()) { schedule(c); return; }
    if (!c.items.length) { c.hold = null; changed(c); return; }
    drain(key);
  }

  // ---- sending

  /** Send the head of the queue when the conversation is free (and not held, unless forced). */
  async function drain(key, { force = false } = {}) {
    const c = convs.get(key);
    if (!c || draining.has(key) || !c.items.length || running(c)) return false;
    const head = c.items[0];
    if (head.needs && head.needs.length) return false; // never without its images, forced or not
    force = force || !!head.forced;
    if (!force && waiting(c)) { schedule(c); return false; }
    if (!force && (head.status === 'steering' || head.status === 'failed')) return false;
    draining.add(key);
    try {
      c.items = c.items.slice(1);
      const fromHold = !!c.hold && c.hold.phase === 'waiting';
      if (c.hold) {
        if (force) c.hold.paused = false;
        if (fromHold) {
          c.hold.phase = 'running';
          if (!force && c.hold.notifyStart !== false && !c.hold.startedNotified) {
            c.hold.startedNotified = true;
            notify('queueStarted', noticeOf(c, { first: nameOf(head.text, head.images) }));
          }
        }
      }
      const marker = { key, item: head, forced: force, pending: true };
      const tmpId = `pending-${head.id}`;
      inflight.set(tmpId, marker);
      changed(c, { sending: publicItem(head) });
      let r;
      try { r = await sendItem(c, head); } finally { inflight.delete(tmpId); }
      // A new conversation's first message: the queue waits for its task until the conversation id is known.
      if (r && r.sessionId && c.fresh) rename(key, c.agent, r.sessionId);
      const cur = current(key) || c;
      if (r && r.task && cur.fresh) cur.taskId = r.task.id;
      if (r && r.task) inflight.set(r.task.id, { key: cur.key, item: head, forced: force });
      if (head.draftId) { sent.push({ repo: c.repo, draftId: head.draftId }); sent = sent.slice(-SENT_KEEP); }
      broadcast(c.repo, { type: 'queue-sent', agent: c.agent, sessionId: cur.sessionId || r?.sessionId || null, fresh: c.fresh || null, taskId: r?.task?.id || null, at: r?.task?.startedAt || Date.now(), item: publicItem(head) });
      save();
      return true;
    } catch (e) {
      const cur = current(key) || c;
      cur.items = [{ ...head, forced: false, status: 'failed', error: e.message }, ...cur.items];
      if (cur.hold && cur.hold.phase === 'running' && !cur.items.some((i) => i.status !== 'failed')) cur.hold.phase = 'waiting';
      changed(cur);
      return false;
    } finally { draining.delete(key); }
  }

  /** What every notice names: agent, repository, conversation and the time. */
  function noticeOf(c, extra = {}) {
    return {
      repo: c.repo, repoName: path.basename(c.repo || ''), agent: c.agent, sessionId: c.sessionId || null,
      until: c.hold ? c.hold.until : null, limitType: c.hold ? c.hold.limitType : null, ...extra,
    };
  }

  // ---- agent events

  agents.on('event', (ev) => {
    gotId(ev.agent, ev.task, ev.sessionId);
    // A steered message the agent took leaves the queue.
    if (ev.type === 'user_message' && ev.clientId) {
      for (const c of convs.values()) {
        if (c.agent !== ev.agent || !c.items.some((i) => i.id === ev.clientId)) continue;
        c.items = c.items.filter((i) => i.id !== ev.clientId);
        emptied(c);
        changed(c);
      }
    }
  });

  agents.on('taskStart', ({ agent, sessionId, task }) => { gotId(agent, task, sessionId); });

  agents.on('taskEnd', ({ agent, repo, sessionId, task, status, error = null, limit, didWork, refused = false }) => {
    gotId(agent, task, sessionId);
    const f = task ? inflight.get(task.id) : null;
    if (task) inflight.delete(task.id);
    let c = (sessionId && convs.get(`${agent}:${sessionId}`)) || (task && task.fresh && convs.get(keyOf(agent, null, task.fresh))) || (f && convs.get(f.key)) || null;
    // A new conversation's first turn ended without a conversation: the queue starts a new one.
    if (task && !sessionId) { notStarted(task.id); if (c && !convs.has(c.key)) c = null; }
    const back = task ? putBack(task, { status, limit, didWork, refused }) : [];
    if (!c && ((limit && limit.resetAt) || back.length)) {
      const fresh = sessionId ? null : (task && task.fresh) || null;
      if (!sessionId && !fresh) return;
      c = { key: keyOf(agent, sessionId, fresh), agent, sessionId: sessionId || null, fresh, taskId: null, repo, directoryOnly: !fs.existsSync(path.join(repo, '.git')), items: [], hold: null };
      convs.set(c.key, c);
    }
    if (limit && limit.resetAt) {
      onLimit(c, { limit, didWork, task, forced: !!(f && f.forced), fromQueue: !!f, item: f ? f.item : null, back });
      return;
    }
    if (back.length) {
      c.items = [...back.map((x) => again(x, { status: 'failed', error: error || 'The agent did not take this message.' })), ...c.items];
      changed(c);
    }
    if (limit && !limit.resetAt) {
      // No reset time reported: shown, nothing held; notified at most once per agent per hour.
      broadcast(repo, { type: 'usage-limit', agent, sessionId: sessionId || null, until: null });
      const last = lastNoReset.get(agent);
      if (last == null || now() - last >= NO_RESET_NOTICE_MS) {
        lastNoReset.set(agent, now());
        notify('limitHit', { repo, repoName: path.basename(repo || ''), agent, sessionId: sessionId || null, until: null, limitType: limit.type || null, title: task && task.title, first: firstLine((f && f.item && f.item.text) || partsText(task && task.input)) });
      }
    }
    if (!c) return;
    if (c.hold && c.hold.phase === 'running') {
      if (!limit) c.hold.rejections = 0;
      if (!c.items.length) {
        // The queue is empty and the last reply finished: the hold is over.
        const h = c.hold;
        c.hold = null;
        if (h.notifyFinish !== false && !limit) notify('queueFinished', noticeOf({ ...c, hold: h }, { title: task && task.title }));
        changed(c);
      }
    }
    setTimeout(() => drain(c.key), 300).unref?.();
  });

  /** The first message of a new conversation came to nothing: what is queued behind it doesn't wait for it. */
  function notStarted(taskId) {
    unstarted.add(taskId);
    if (unstarted.size > NAMED_KEEP) unstarted.delete(unstarted.values().next().value);
    for (const c of [...convs.values()]) {
      if (c.taskId !== taskId || c.sessionId) continue;
      c.taskId = null;
      changed(c);
      if (c.items.length) setTimeout(() => drain(c.key), 300).unref?.(); else if (!c.hold) convs.delete(c.key);
    }
  }

  /** A message that is a draft again, as an item. */
  const again = ({ draftId, text, images, paper = null }, more = {}) => ({ id: newId(), kind: 'message', draftId, text: String(text || '').slice(0, 200000), images: images || [], paper, status: 'queued', at: new Date(now()).toISOString(), ...more });

  function onLimit(c, { limit, didWork, task, forced, fromQueue, item, back = [] }) {
    const until = holdStart(limit.resetAt);
    const input = task && task.input;
    // The turn did work: the official continuation. Refused before doing anything: the message again.
    const spoken = back.find((x) => !x.steer);
    const next = didWork
      ? { id: newId(), kind: 'continue', text: CONTINUE_TEXT, images: [], status: 'queued', at: new Date(now()).toISOString() }
      : spoken ? again(spoken)
      : { id: newId(), kind: 'resend', text: (item && item.text) || partsText(input), images: (item && item.images) || [], parts: input || (item && item.parts) || null, paper: (item && item.paper) || (task && task.paper) || null, status: 'queued', at: new Date(now()).toISOString() };
    c.items = [next, ...back.filter((x) => x.steer).map((x) => again(x)), ...c.items];
    const fresh = !c.hold;
    if (fresh) c.hold = { notifyStart: true, notifyFinish: true, rejections: 0 };
    // A queued message refused again counts (Force send now does not); three in a row pause the queue.
    const counted = !fresh && fromQueue && !forced;
    if (counted) c.hold.rejections = (c.hold.rejections || 0) + 1;
    Object.assign(c.hold, { until, resetAt: limit.resetAt, limitType: limit.type || null, phase: 'waiting', startedNotified: false });
    // A forced send refused again waits for the new time (resumed), it does not pause again.
    if (counted && c.hold.rejections >= MAX_REJECTIONS && !c.hold.paused) {
      c.hold.paused = true;
      notify('queuePaused', noticeOf(c, { rejections: c.hold.rejections, first: nameOf(c.items[0].text, c.items[0].images) }));
    }
    // One notice per agent and reset (holds are per conversation, the limit is the account's).
    if (fresh) {
      const last = lastLimitHit.get(c.agent);
      const same = last && Math.abs(last.resetAt - limit.resetAt) <= SAME_RESET_MS && last.limitType === (limit.type || null);
      if (!same) {
        lastLimitHit.set(c.agent, { resetAt: limit.resetAt, limitType: limit.type || null });
        notify('limitHit', noticeOf(c, { first: nameOf(c.items[0].text, c.items[0].images), title: task && task.title }));
      }
    }
    schedule(c);
    changed(c, { limit: { resetAt: limit.resetAt, until, type: limit.type || null } });
  }

  // ---- API

  const api = {
    load() { load(); for (const c of convs.values()) { if (c.hold && c.hold.phase === 'running') c.hold.phase = 'waiting'; schedule(c); } setTimeout(() => { for (const k of [...convs.keys()]) drain(k); }, startDelayMs).unref?.(); },
    list(repo) { return [...convs.values()].filter((c) => !repo || c.repo === repo).map(view); },
    get(key) { const c = convs.get(key); return c ? view(c) : null; },
    /** Draft ids queued for a workspace (they stay out of the strip). */
    queuedDrafts(repo) { return [...convs.values()].filter((c) => c.repo === repo).flatMap((c) => c.items.map((i) => i.draftId).filter(Boolean)); },
    /** How many messages wait in a workspace's queues (drafts, continuations and refused messages). */
    queuedCount(repo) { return [...convs.values()].filter((c) => c.repo === repo).reduce((n, c) => n + c.items.length, 0); },
    /** Draft ids the server has already sent for a workspace (a stale page must not bring them back). */
    sentDrafts(repo) { return sent.filter((s) => s.repo === repo).map((s) => s.draftId); },
    /** A draft sent outside the queue (a direct send or steering, update36): remembered like a queued one. */
    markSent(repo, draftId) { if (!repo || !draftId) return; sent.push({ repo, draftId }); sent = sent.slice(-SENT_KEEP); save(); },
    /** A message that is a draft again and didn't go out: first in its conversation's queue, with the reason. */
    refused({ agent, sessionId, repo, directoryOnly = false, message: x, error }) {
      const key = keyOf(agent, sessionId);
      const c = convs.get(key) || { key, agent, sessionId, fresh: null, taskId: null, repo, directoryOnly: !!directoryOnly, items: [], hold: null };
      convs.set(key, c);
      c.items = [again(x, { status: 'failed', error }), ...c.items];
      changed(c);
    },
    /** The ids that new conversations got, for a page that still calls them by their first name. */
    named() { return Object.fromEntries(named); },
    /** The same for one named outside a turn (a goal set in it). */
    gotId: (agent, fresh, sessionId) => gotId(agent, { fresh }, sessionId),
    notStarted,
    /**
     * A message at the end of a conversation's queue. A new conversation:
     * fresh, its name until it has an id, and taskId, the task of its first
     * message while that one is on its way; pendingKey: the branch it starts
     * with (Claude Code). item.needs: its images that `page` is still uploading.
     * settings: the conversation's, where the server doesn't keep them.
     */
    add({ agent, sessionId = null, fresh = null, taskId = null, pendingKey = null, repo, directoryOnly = false, settings = null, page = null, item }) {
      sessionId = sessionId || named.get(keyOf(agent, null, fresh)) || null;
      const key = keyOf(agent, sessionId, fresh);
      let c = convs.get(key);
      if (!c) { c = { key, agent, sessionId, fresh: sessionId ? null : fresh, taskId: null, repo, directoryOnly: !!directoryOnly, items: [], hold: null }; convs.set(key, c); }
      if (!c.sessionId && taskId && !unstarted.has(taskId)) c.taskId = taskId;
      if (!c.sessionId && pendingKey) c.pendingKey = pendingKey;
      if (settings) c.settings = settings;
      const it = message(item, page);
      c.items.push(it);
      changed(c);
      if (it.needs.length) checkImages();
      else if (!running(c)) setTimeout(() => drain(key), 0);
      return { conv: view(c), item: publicItem(it) };
    },
    /**
     * All that waits in a conversation another program uses (update39) goes to
     * the conversation `to` (its branch, or itself: another try) and out from
     * there: its queue, a usage limit's hold with it, and the saved drafts in
     * items ({ at }: when each was refused), in the order they were sent. A
     * draft sent or queued meanwhile, by another page, is not taken again.
     */
    move({ agent, sessionId, to, repo, directoryOnly = false, settings = null, page = null, items = [] }) {
      const known = new Set([...sent.map((x) => x.draftId), ...[...convs.values()].flatMap((c) => c.items.map((i) => i.draftId))]);
      const drafts = items.filter((i) => !known.has(i.draftId)).map((i) => ({ ...message(i, page), at: String(i.at || '') }));
      const had = convs.get(keyOf(agent, sessionId));
      const from = had && had.repo === repo ? had : null;
      const list = (from ? from.items : []).filter((i) => i.status !== 'steering').map((i) => ((i.needs || []).length ? i : { ...i, status: 'queued', error: null }));
      for (const d of drafts) { const at = list.findIndex((i) => i.at > d.at); list.splice(at < 0 ? list.length : at, 0, d); }
      const key = keyOf(agent, to);
      let c = convs.get(key);
      if (!list.length) return c ? view(c) : null;
      if (!c) { c = { key, agent, sessionId: to, fresh: null, taskId: null, repo, directoryOnly: !!directoryOnly, items: [], hold: null }; convs.set(key, c); }
      if (from) {
        from.items = from.items.filter((i) => i.status === 'steering');
        if (from !== c) {
          c.hold = c.hold || from.hold;
          from.hold = null;
          schedule(from);
          changed(from);
        }
      }
      c.items = [...c.items, ...list];
      if (settings) c.settings = settings;
      schedule(c);
      changed(c);
      checkImages();
      setTimeout(() => drain(key), 0);
      return view(c);
    },
    remove(key, id) {
      const c = convs.get(key);
      const it = c && c.items.find((i) => i.id === id);
      if (!it || it.status === 'steering') return null;
      c.items = c.items.filter((i) => i.id !== id);
      emptied(c);
      changed(c);
      // A new conversation nothing is left of: it never started.
      if (c.fresh && !c.items.length && !c.hold && !running(c)) convs.delete(key);
      else if (c.items.length) setTimeout(() => drain(key), 0); // what waited behind it
      return publicItem(it);
    },
    /** An attachment is on the server: the messages that waited for it go on. known: { sha, name, mime, … }, what is known of it now (another device finds it in the conversation by sha). */
    imageIn(id, known = null) {
      for (const p of pages.values()) p.images.delete(id);
      for (const c of [...convs.values()]) {
        if (!c.items.some((i) => (i.needs || []).includes(id))) continue;
        c.items = c.items.map((i) => ((i.needs || []).includes(id) ? { ...lessNeeds(i, [id]), ...(known ? { images: (i.images || []).map((x) => (x.id === id ? { ...x, ...known } : x)) } : {}) } : i));
        changed(c);
        drain(c.key);
      }
    },
    /** The images a page still uploads: [{ id, error }], error: why one failed (it says so whenever that changes, and on every connection). */
    uploads(page, list) {
      const p = pages.get(page);
      if (p) clearTimeout(p.timer);
      if (list.length) pages.set(page, { images: new Map(list.map((x) => [x.id, x.error || null])), timer: null });
      else pages.delete(page);
      checkImages();
    },
    /** An uploading page's connection ended; closed: the page was left or reloaded, its images are gone with it. */
    pageGone(page, { closed = false } = {}) {
      if (!pages.has(page)) return;
      if (!closed) { away(page); return; }
      clearTimeout(pages.get(page).timer);
      pages.delete(page);
      checkImages();
    },
    /** Send without this image: the message as it is without the images `ids` (text and images: its preview). */
    without(key, id, ids, { text, images }) {
      const c = convs.get(key);
      if (!c || !c.items.some((i) => i.id === id && (i.needs || []).length)) return null;
      c.items = c.items.map((i) => (i.id === id ? { ...lessNeeds(i, ids), text: String(text || '').slice(0, 200000), images: Array.isArray(images) ? images.slice(0, 50) : [] } : i));
      changed(c);
      drain(key);
      return view(c);
    },
    retry(key, id) {
      const c = convs.get(key);
      const it = c && c.items.find((i) => i.id === id);
      if (!it || (it.needs && it.needs.length)) return null; // (its images go on by themselves)
      c.items = [{ ...it, status: 'queued', error: null }, ...c.items.filter((i) => i.id !== id)];
      changed(c);
      drain(key);
      return view(c);
    },
    /** The settings of a conversation changed: what waits there goes out with them (add). */
    settingsChanged(agent, sessionId, settings) {
      const c = sessionId && convs.get(keyOf(agent, sessionId));
      if (c && c.settings) { c.settings = settings; save(); }
    },
    setStatus(key, id, status, error = null) {
      const c = convs.get(key);
      if (!c || !c.items.some((i) => i.id === id)) return;
      c.items = c.items.map((i) => (i.id === id ? { ...i, status, error } : i));
      changed(c);
    },
    /** Force send now: the head goes out at once (a paused queue resumes), or as soon as its images are in; not counted as a try. */
    async force(key) {
      const c = convs.get(key);
      if (!c) return false;
      if (c.hold) c.hold.paused = false;
      const [head] = c.items;
      if (head && head.needs && head.needs.length) { c.items = [{ ...head, forced: true }, ...c.items.slice(1)]; schedule(c); changed(c); return true; }
      return drain(key, { force: true });
    },
    setHoldOptions(key, { notifyStart, notifyFinish }) {
      const c = convs.get(key);
      if (!c || !c.hold) return null;
      if (typeof notifyStart === 'boolean') c.hold.notifyStart = notifyStart;
      if (typeof notifyFinish === 'boolean') c.hold.notifyFinish = notifyFinish;
      changed(c);
      return view(c);
    },
    /** Reset WebAiTeX state: the workspace's queues go with its drafts. */
    dropRepo(repo) {
      for (const [k, c] of [...convs]) if (c.repo === repo) { clearTimeout(timers.get(k)); timers.delete(k); convs.delete(k); broadcast(repo, { type: 'queue', conv: { ...view(c), items: [], hold: null } }); }
      sent = sent.filter((s) => s.repo !== repo);
      save();
    },
    drain,
    shutdown() { for (const t of timers.values()) clearTimeout(t); timers.clear(); },
  };
  return api;
}
