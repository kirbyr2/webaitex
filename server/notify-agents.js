// Agent events → notifications and the per-task settings of running tasks,
// on the server so they keep working when every workbench tab is closed:
//  - aiWaiting: one timer per approval or input request; it notifies once if
//    the request is still pending after the delay and is cancelled when the
//    request is resolved, withdrawn or expires (its turn ends).
//  - Continuous tasks: from the message (or the agent's own goal turn) until
//    execution actually stops; native goal continuation across turns is the
//    same task. Its active time excludes the time spent waiting for the user.
//    One timer per task (in this process's event loop, no polling) fires at
//    the next due point of its active time:
//      · 5 min: the ongoing-task notice in the workbench (once), and the
//        task's own notification settings take effect (completion
//        notification on, one running notification at 1 h);
//      · the scheduled running notification (one at a time, set again only
//        by the user);
//      · the automatic stop duration.
//    The cumulative token limit is checked against the agents' usage reports.
//    Reaching a limit runs the same native stop as the Stop button.
//    Settings and timers belong to the task and are released when it ends.
//  - longTask: the completion notification of a task (see taskEnded).
import path from 'node:path';
import { deliver, notificationConfig, SECOND_MS, MINUTE_MS } from './notify.js';
import { conversationMeta } from './conversations.js';

export const NOTICE_MS = 5 * MINUTE_MS;
export const DEFAULT_REMINDER_MS = 60 * MINUTE_MS;
/** Running notification: delays from now that the user can choose (minutes). */
export const REMINDER_CHOICES = [5, 10, 30, 60, 120, 300];
/** Automatic stop after this much active time (minutes); null = unlimited. */
export const STOP_DURATIONS = [30, 60, 120, 300, 600];

const AGENT = { codex: 'Codex', claude: 'Claude Code' };

export function watchAgents(agents) {
  const waits = new Map(); // `${agent}|${requestId}` -> { timer, sessionId, taskId }
  const tasks = new Map(); // `${agent}|${taskId}` -> task state
  const listeners = new Set();

  const changed = (t, extra = {}) => { for (const f of listeners) f(publicTask(t), extra); };

  const activeMs = (t, now = Date.now()) => Math.max(0, now - t.startedAt - t.waited - (t.open.size && t.since ? now - t.since : 0));

  const taskOf = (agent, task, ev = {}) => {
    if (!task || !task.id) return null;
    const k = `${agent}|${task.id}`;
    let t = tasks.get(k);
    if (!t) {
      t = {
        key: k, agent, repo: ev.repo || null, sessionId: ev.sessionId || null, taskId: task.id, startedAt: task.startedAt || Date.now(),
        open: new Set(), since: 0, waited: 0, text: new Map(), last: '', lastItem: null,
        tokens: 0, tokensReported: false, noticeShown: false, noticeDismissed: false,
        // The task's own notification settings (see the header). `explicit`: the user changed completion.
        settings: { completion: true, completionExplicit: false, reminderAt: DEFAULT_REMINDER_MS, durationLimit: null, tokenLimit: null },
        reminders: 0, stopping: null, stopError: null, timer: null, title: task.title || '',
      };
      tasks.set(k, t);
      schedule(t);
      changed(t);
    }
    if (ev.sessionId && t.sessionId !== ev.sessionId) { t.sessionId = ev.sessionId; changed(t); }
    if (ev.repo && !t.repo) t.repo = ev.repo;
    return t;
  };

  /** The next due point of the task's active time; no timer while it waits for the user. */
  function schedule(t) {
    clearTimeout(t.timer);
    t.timer = null;
    if (t.open.size || t.stopping || !tasks.has(t.key)) return;
    const due = [];
    if (!t.noticeShown) due.push(NOTICE_MS);
    if (t.settings.reminderAt != null) due.push(t.settings.reminderAt);
    if (t.settings.durationLimit != null) due.push(t.settings.durationLimit);
    if (!due.length) return;
    const wait = Math.max(0, Math.min(...due) - activeMs(t));
    t.timer = setTimeout(() => fire(t), Math.min(wait, 2 ** 31 - 1) + 5);
    t.timer.unref?.();
  }

  function fire(t) {
    t.timer = null;
    if (!tasks.has(t.key)) return;
    const a = activeMs(t);
    if (!t.noticeShown && a >= NOTICE_MS) {
      t.noticeShown = true;
      changed(t, { notice: true });
    }
    if (t.settings.reminderAt != null && a >= t.settings.reminderAt) {
      t.settings.reminderAt = null; // one at a time
      t.reminders += 1;
      deliver('taskRunning', {
        id: `${t.taskId}-running-${t.reminders}`,
        repo: t.repo, repoName: path.basename(t.repo || ''), agent: t.agent, sessionId: t.sessionId, taskId: t.taskId,
        activeMin: Math.round((a / MINUTE_MS) * 10) / 10, title: conversationTitle(t),
      }).catch((e) => console.error('notify', e));
      changed(t);
    }
    if (t.settings.durationLimit != null && a >= t.settings.durationLimit) autoStop(t, 'duration');
    schedule(t);
  }

  /** The conversation's WebAiTeX title, else the start of the message that began the task. */
  const conversationTitle = (t) => ((t.sessionId && (conversationMeta()[`${t.agent}:${t.sessionId}`] || {}).title) || t.title || '');

  /** A stop condition was reached: the same native stop as the Stop button. */
  async function autoStop(t, reason) {
    if (t.stopping || !t.sessionId) return;
    t.stopping = reason;
    t.stopError = null;
    clearTimeout(t.timer);
    changed(t);
    try {
      await agents.stop(t.agent, t.sessionId, reason);
    } catch (e) {
      t.stopError = e.message;
      t.stopping = null;
      if (tasks.has(t.key)) { schedule(t); changed(t); }
      deliver('taskStopFailed', {
        repo: t.repo, repoName: path.basename(t.repo || ''), agent: t.agent, sessionId: t.sessionId, taskId: t.taskId, reason, error: e.message, title: conversationTitle(t),
      }).catch((err) => console.error('notify', err));
    }
  }

  function publicTask(t) {
    const now = Date.now();
    return {
      agent: t.agent, repo: t.repo, sessionId: t.sessionId, taskId: t.taskId, startedAt: t.startedAt, at: now,
      activeMs: activeMs(t, now), waiting: t.open.size > 0, noticeShown: t.noticeShown, noticeDismissed: t.noticeDismissed,
      settings: {
        completion: t.settings.completion, reminderAt: t.settings.reminderAt, durationLimit: t.settings.durationLimit, tokenLimit: t.settings.tokenLimit,
      },
      reminders: t.reminders, tokens: { used: t.tokens, reported: t.tokensReported }, stopping: t.stopping, stopError: t.stopError,
      ended: !tasks.has(t.key), minuteMs: MINUTE_MS,
    };
  }

  const stopWaiting = (t, requestId, now) => {
    if (!t || !t.open.delete(requestId)) return;
    if (!t.open.size && t.since) { t.waited += now - t.since; t.since = 0; schedule(t); }
  };
  const cancel = (agent, requestId) => {
    const k = `${agent}|${requestId}`;
    const w = waits.get(k);
    if (w) { clearTimeout(w.timer); waits.delete(k); }
  };

  agents.on('taskStart', ({ agent, repo, sessionId, task }) => { taskOf(agent, task, { repo, sessionId }); });

  agents.on('event', (ev) => {
    const { agent, repo, sessionId, task } = ev;
    const now = Date.now();
    const t = taskOf(agent, task, { repo, sessionId });
    switch (ev.type) {
      case 'approval_request': {
        if (t) { if (!t.open.size) t.since = now; t.open.add(ev.requestId); schedule(t); changed(t); }
        cancel(agent, ev.requestId);
        const delay = Math.max(1, Number(notificationConfig().events.aiWaiting.delaySec) || 15) * SECOND_MS;
        const timer = setTimeout(() => {
          if (!waits.has(`${agent}|${ev.requestId}`)) return;
          waits.delete(`${agent}|${ev.requestId}`);
          deliver('aiWaiting', {
            repo, repoName: path.basename(repo || ''), agent, sessionId: sessionId || null, requestId: ev.requestId,
            kind: ev.kind === 'question' ? 'question' : 'approval', title: ev.title || '', waitedSec: Math.round(delay / SECOND_MS),
          }).catch((e) => console.error('notify', e));
        }, delay);
        timer.unref?.();
        waits.set(`${agent}|${ev.requestId}`, { timer, sessionId, taskId: task && task.id });
        break;
      }
      case 'approval_resolved':
        cancel(agent, ev.requestId);
        if (t && t.open.has(ev.requestId)) { stopWaiting(t, ev.requestId, now); changed(t); }
        break;
      case 'usage':
        if (t && ev.tokens > 0) {
          t.tokens += ev.tokens;
          t.tokensReported = true;
          if (t.settings.tokenLimit != null && t.tokens >= t.settings.tokenLimit) autoStop(t, 'tokens');
          // Usage is shown with the task settings; report it at most every few seconds.
          if (!t.usageAt || now - t.usageAt > 3000) { t.usageAt = now; changed(t); }
        }
        break;
      case 'text_delta':
        if (t) { t.text.set(ev.itemId, (t.text.get(ev.itemId) || '') + (ev.text || '')); t.last = t.text.get(ev.itemId); t.lastItem = ev.itemId || t.lastItem; }
        break;
      case 'item':
        if (t && ev.item && ev.item.kind === 'assistant' && ev.item.text) { t.last = ev.item.text; t.lastItem = ev.item.id || t.lastItem; }
        break;
      case 'turn_completed':
        if (t && ev.result && typeof ev.result === 'string') t.last = ev.result;
        if (!ev.continues) {
          // Requests of a finished turn can no longer be answered.
          for (const [k, w] of [...waits]) if (k.startsWith(`${agent}|`) && (w.taskId === (task && task.id) || (sessionId && w.sessionId === sessionId))) { clearTimeout(w.timer); waits.delete(k); }
        }
        break;
      default: break;
    }
  });

  agents.on('taskEnd', ({ agent, repo, sessionId, task, status, stopReason }) => {
    if (!task || !task.id) return;
    const k = `${agent}|${task.id}`;
    const t = tasks.get(k);
    tasks.delete(k);
    for (const [wk, w] of [...waits]) if (w.taskId === task.id) { clearTimeout(w.timer); waits.delete(wk); }
    const end = Date.now();
    let waited = t ? t.waited : 0;
    if (t && t.open.size && t.since) waited += end - t.since;
    const active = end - (task.startedAt || end) - waited;
    if (t) { clearTimeout(t.timer); t.timer = null; changed(t, { ended: true }); }
    // Tasks that reached five minutes follow their own setting (on unless the
    // user turned it off); shorter ones the global long-task threshold.
    const reached = (t && t.noticeShown) || active >= NOTICE_MS;
    const threshold = (Number(notificationConfig().events.longTask.thresholdMin) || 10) * MINUTE_MS;
    const send = t && t.settings.completionExplicit ? t.settings.completion : reached ? (t ? t.settings.completion : true) : active >= threshold;
    if (!send) return;
    const outcome = status === 'completed' ? 'success' : /interrupt|cancel|abort/i.test(String(status || '')) ? 'interrupted' : 'failure';
    deliver('longTask', {
      repo, repoName: path.basename(repo || ''), agent, sessionId: sessionId || null, taskId: task.id, outcome,
      stopReason: stopReason && stopReason !== 'user' ? stopReason : null, title: t ? conversationTitle(t) : '',
      tokenLimit: t ? t.settings.tokenLimit : null, durationLimitMin: t && t.settings.durationLimit != null ? Math.round(t.settings.durationLimit / MINUTE_MS) : null,
      activeMin: Math.round((active / MINUTE_MS) * 10) / 10, final: t ? t.last : '', itemId: (t && t.lastItem) || null,
    }).catch((e) => console.error('notify', e));
  });

  const find = (agent, sessionId, taskId) => [...tasks.values()].find((t) => t.agent === agent && ((taskId && t.taskId === taskId) || (sessionId && t.sessionId === sessionId))) || null;

  return {
    pendingWaits: () => waits.size,
    onChange: (f) => { listeners.add(f); return () => listeners.delete(f); },
    list: (repo) => [...tasks.values()].filter((t) => !repo || t.repo === repo).map(publicTask),
    get: (agent, sessionId, taskId) => { const t = find(agent, sessionId, taskId); return t ? publicTask(t) : null; },
    /**
     * Change the running task's settings: completion (boolean), reminderMin
     * (a REMINDER_CHOICES delay from now; null cancels the next reminder),
     * durationMin (STOP_DURATIONS or null), tokenLimit (positive integer or null).
     */
    update(agent, sessionId, taskId, patch = {}) {
      const t = find(agent, sessionId, taskId);
      if (!t) throw new Error('The task has already ended');
      if (typeof patch.completion === 'boolean') { t.settings.completion = patch.completion; t.settings.completionExplicit = true; }
      if ('reminderMin' in patch) {
        if (patch.reminderMin === null) t.settings.reminderAt = null;
        else if (REMINDER_CHOICES.includes(Number(patch.reminderMin))) t.settings.reminderAt = activeMs(t) + Number(patch.reminderMin) * MINUTE_MS;
        else throw new Error('Choose one of the offered reminder delays');
      }
      if ('durationMin' in patch) {
        if (patch.durationMin === null) t.settings.durationLimit = null;
        else if (STOP_DURATIONS.includes(Number(patch.durationMin))) t.settings.durationLimit = Number(patch.durationMin) * MINUTE_MS;
        else throw new Error('Choose one of the offered durations');
      }
      if ('tokenLimit' in patch) {
        const n = patch.tokenLimit === null ? null : Number(patch.tokenLimit);
        if (n !== null && !(Number.isInteger(n) && n > 0)) throw new Error('The token limit must be a positive whole number');
        t.settings.tokenLimit = n;
      }
      schedule(t);
      changed(t);
      if (t.settings.durationLimit != null && activeMs(t) >= t.settings.durationLimit) autoStop(t, 'duration');
      else if (t.settings.tokenLimit != null && t.tokens >= t.settings.tokenLimit) autoStop(t, 'tokens');
      return publicTask(t);
    },
    dismissNotice(agent, sessionId, taskId) {
      const t = find(agent, sessionId, taskId);
      if (!t) return null;
      t.noticeDismissed = true;
      changed(t);
      return publicTask(t);
    },
  };
}

export { AGENT as AGENT_NAMES };
