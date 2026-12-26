// Goal mode and continuous tasks in the Agent panel:
//  - the Goal menu (Send dropdown → Goal, and the floating indicator): the
//    native goal's condition, state and progress, with each agent's own
//    operations (Codex: set, edit, pause, resume, clear; Claude Code: set or
//    replace with /goal <condition>, status with /goal, /goal clear);
//  - the Goal checkbox at the top of that menu (checked: the conversation has
//    a goal; checking sets one, unchecking clears it after a confirmation);
//  - the floating Goal indicator whenever the conversation has a goal:
//    "Running in Goal mode" (pulsing) while it runs with an active goal,
//    otherwise "Goal mode · <state>";
//  - the current task's notification settings and stop conditions (Send
//    dropdown, the ongoing-task notice and its button open the same dialog);
//  - the ongoing-task notice shown after five minutes of active work.
import { useEffect, useState } from 'preact/hooks';
import { useStore, getState, setState } from '../store.js';
import { t, uiLocale } from '../i18n.js';
import {
  chatKey, shownConversation, goalAction, setGoalMessage, refreshGoal, promptText, confirmDialog, taskOf, taskActiveMs, updateTask, dismissTaskNotice, openTaskSettings,
} from '../actions.js';
import { openContextMenu } from './ContextMenu.jsx';
import { openNotificationSettings } from './Notifications.jsx';
import { IconClose, IconSettings, IconBell } from './icons.jsx';
import { AGENT_NAMES } from '../agentnames.js';

const AGENT = AGENT_NAMES;
// Mirrors server/notify-agents.js.
export const REMINDER_CHOICES = [5, 10, 30, 60, 120, 300];
export const STOP_DURATIONS = [30, 60, 120, 300, 600];

/** 1:05:09, 4:07 */
export function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}
const minutesLabel = (m) => (m % 60 === 0 ? t('{n} h', { n: m / 60 }) : t('{n} min', { n: m }));
const durationLabel = (ms) => fmtElapsed(ms).replace(/^(\d+):(\d\d):\d\d$/, (_, h, m) => (Number(m) ? `${h} h ${Number(m)} min` : `${h} h`)).replace(/^(\d+):\d\d$/, (_, m) => `${m} min`);
const clock = (at) => new Date(at).toLocaleTimeString(uiLocale(), { hour: '2-digit', minute: '2-digit' });

/** Ticks once a second while mounted (live elapsed times). */
function useTick(on = true) {
  const [, set] = useState(0);
  useEffect(() => { if (!on) return undefined; const h = setInterval(() => set((x) => x + 1), 1000); return () => clearInterval(h); }, [on]);
}

export function goalStatusLabel(goal) {
  if (!goal) return t('No goal');
  const codex = {
    active: t('Pursuing goal'), paused: t('Paused'), blocked: t('Stalled'), usageLimited: t('Usage limited'), budgetLimited: t('Limited by budget'), complete: t('Achieved'),
  };
  const claude = { active: t('Active'), paused: t('Paused until your next message'), met: t('Achieved'), failed: t('Judged impossible') };
  return (goal.agent === 'claude' ? claude : codex)[goal.status] || goal.status;
}

const fmtTokens = (n) => (n == null ? '—' : Number(n).toLocaleString(uiLocale()));

/** The Goal menu's rows: the Goal checkbox, what the native record says, then the agent's operations. */
function goalItems(agent, sessionId) {
  const s = getState();
  const chat = s.chats[chatKey(agent, sessionId)] || {};
  const goal = chat.goal || null;
  const running = !!chat.running;
  const finished = goal && ['met', 'failed', 'complete'].includes(goal.status);
  // Claude Code's /goal operations run on an idle conversation only.
  const busy = agent === 'claude' && running ? t('Available when Claude Code is idle (Stop it first)') : undefined;
  const ask = async (title, value) => { const c = await promptText(title, value, { placeholder: t('e.g. The proof of Lemma 2 compiles and every step is justified') }); return c && c.trim() ? c.trim() : null; };
  // Checked: the conversation has a goal (any state, finished ones included), as the native record says.
  const items = [{
    checkbox: true, checked: !!goal, label: t('Goal'), action: 'goal-toggle', disabled: !!busy,
    title: busy || (goal ? t('Uncheck to clear the goal') : t('Check to set a goal')),
    onClick: async () => {
      if (!goal) {
        const c = await ask(t('Goal: completion condition'), '');
        if (!c) return;
        if (agent === 'codex') goalAction(agent, 'set', c); else setGoalMessage(agent, c);
        return;
      }
      const ok = await confirmDialog(t('Clear the goal?'), t('{a} stops pursuing “{c}” and the conversation has no goal afterwards. The conversation and its files are not changed.', { a: AGENT[agent], c: goal.condition }), { okLabel: t('Clear goal') });
      if (ok) goalAction(agent, 'clear');
    },
  }];
  const off = !goal;
  if (off) items.push({ note: t('No goal. Check Goal to set one.'), action: 'goal-none' });
  items.push({ info: goal ? goal.condition : '—', infoLabel: t('Condition'), action: 'goal-condition', disabled: off });
  items.push({ info: goal ? goalStatusLabel(goal) : t('No goal'), infoLabel: t('State'), action: 'goal-state', disabled: off });
  if (off) items.push({ info: '—', infoLabel: t('Progress'), action: 'goal-progress', disabled: true });
  else if (agent === 'codex') {
    if (goal.timeUsedSeconds != null) items.push({ info: durationLabel(goal.timeUsedSeconds * 1000), infoLabel: t('Time used') });
    if (goal.tokensUsed != null) items.push({ info: fmtTokens(goal.tokensUsed), infoLabel: t('Tokens used') });
    if (goal.tokenBudget != null) items.push({ info: fmtTokens(goal.tokenBudget), infoLabel: t('Token budget') });
  } else {
    items.push({ info: goal.iterations ? t('{n} turn(s) evaluated', { n: goal.iterations }) : t('Not yet evaluated'), infoLabel: t('Progress') });
    if (goal.durationMs != null) items.push({ info: durationLabel(goal.durationMs), infoLabel: t('Time used') });
    if (goal.tokens != null) items.push({ info: fmtTokens(goal.tokens), infoLabel: t('Tokens used') });
    if (goal.lastReason) items.push({ info: goal.lastReason, infoLabel: t('Last check') });
    if (goal.pausedReason) items.push({ info: goal.pausedReason, infoLabel: t('Paused because') });
  }
  items.push({ sep: true });
  // Without a goal the operations are shown greyed out (the checkbox sets one).
  const none = off ? t('No goal. Check Goal to set one.') : undefined;
  if (agent === 'codex') {
    // The official client's /goal, /goal edit, /goal pause, /goal resume and /goal clear.
    if (finished) items.push({ label: t('Set goal…'), action: 'goal-set', onClick: async () => { const c = await ask(t('Goal: completion condition'), ''); if (c) goalAction(agent, 'set', c); } });
    items.push({ label: t('Edit goal…'), action: 'goal-edit', disabled: off, title: none, onClick: async () => { const c = await ask(t('Edit the goal'), goal.condition); if (c) goalAction(agent, 'edit', c); } });
    if (!finished) {
      items.push({ label: t('Pause goal'), action: 'goal-pause', disabled: off || goal.status !== 'active', title: none, onClick: () => goalAction(agent, 'pause') });
      items.push({ label: t('Resume goal'), action: 'goal-resume', disabled: off || goal.status === 'active', title: none || t('Codex continues working toward it when idle'), onClick: () => goalAction(agent, 'resume') });
    }
    items.push({ label: t('Clear goal'), action: 'goal-clear', danger: true, disabled: off, title: none, onClick: () => goalAction(agent, 'clear') });
  } else {
    // Claude Code: /goal <condition>, /goal and /goal clear, on an idle conversation.
    items.push({ label: goal && !finished ? t('Replace goal…') : t('Set goal…'), action: 'goal-set', disabled: off || running, title: none || busy, onClick: async () => { const c = await ask(t('Goal: completion condition'), goal && !finished ? goal.condition : ''); if (c) setGoalMessage(agent, c); } });
    items.push({ label: t('Show status (/goal)'), action: 'goal-status', disabled: off || running || !startedId(sessionId), title: none || busy, onClick: () => goalAction(agent, 'get') });
    if (!finished) items.push({ label: t('Clear goal'), action: 'goal-clear', danger: true, disabled: off || running, title: none || busy, onClick: () => goalAction(agent, 'clear') });
  }
  return items;
}

/** Open the Goal menu at a point (the Send dropdown's Goal entry, the floating indicator). */
export function openGoalMenu(at, agent) {
  const conversation = shownConversation(agent);
  const sessionId = startedId(conversation);
  // Read the native record afresh (not for Claude Code while it runs: its stream keeps the state).
  const chat = getState().chats[chatKey(agent, conversation)] || {};
  if (sessionId && (agent === 'codex' || !chat.running)) refreshGoal(agent, sessionId);
  openContextMenu(at, () => goalItems(agent, shownConversation(agent)), { label: t('Goal'), className: 'goal-menu' });
}

/**
 * Floating over the conversation whenever it has a goal (any state, running
 * or not, until the goal is cleared); opens the Goal menu.
 */
export function GoalIndicator({ agent, sessionId }) {
  const chat = useStore((s) => s.chats[chatKey(agent, sessionId)]);
  if (!chat || !chat.goal) return null;
  const pursuing = !!chat.running && chat.goal.status === 'active';
  return (
    <div class="goal-float-anchor">
      <button class={`goal-indicator ${pursuing ? 'running' : 'idle'}`} data-goal-indicator={pursuing ? 'running' : chat.goal.status} aria-haspopup="menu" title={chat.goal.condition}
        onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); openGoalMenu({ x: r.left, y: r.top - 4 }, agent); }}>
        {pursuing ? <><span class="goal-pulse" aria-hidden="true" /> {t('Running in Goal mode')}</> : t('Goal mode · {s}', { s: goalStatusLabel(chat.goal) })}
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The current task's notification settings and stop conditions.

export function TaskSettingsDialog() {
  const req = useStore((s) => s.taskSettings);
  const task = useStore((s) => (req ? (req.taskId && (s.tasks || {})[req.taskId]) || taskOf(s, req.agent, req.sessionId) : null));
  const chatRunning = useStore((s) => (req ? !!(s.chats[chatKey(req.agent, req.sessionId)] || {}).running : false));
  const [tokens, setTokens] = useState('');
  useTick(!!req);
  useEffect(() => { setTokens(task && task.settings.tokenLimit ? String(task.settings.tokenLimit) : ''); }, [task && task.taskId, task && task.settings.tokenLimit]);
  if (!req) return null;
  const close = () => setState({ taskSettings: null });
  const now = Date.now();
  const active = taskActiveMs(task, now);
  const st = task ? task.settings : null;
  const untilMs = (at) => Math.max(0, at - active);
  const tokenNum = Number(tokens);
  const tokenValid = tokens === '' || (Number.isInteger(tokenNum) && tokenNum > 0);
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div class="modal task-settings" role="dialog" aria-label={t('Task notification settings')} data-task-settings onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); close(); } }}>
        <div class="modal-title">{t('Task notification settings')}</div>
        {!task && <p class="muted" data-no-task>{chatRunning ? t('Loading…') : t('No task is running in this conversation. These settings apply to a running task only.')}</p>}
        {task && <>
          <p class="muted small">{t('{a} · current task only. They are released when the task ends; the next task starts with the defaults.', { a: AGENT[task.agent] || task.agent })}</p>
          <div class="task-row"><span>{t('Active execution time')}</span><b data-task-active>{fmtElapsed(active)}</b>{task.waiting && <span class="muted small">{t('(paused while waiting for you)')}</span>}</div>
          {task.stopping && <div class="task-note warn" role="status">{t('Stopping: {r}…', { r: task.stopping === 'tokens' ? t('token limit reached') : t('automatic stop duration reached') })}</div>}
          {task.stopError && <div class="task-note bad" role="alert">{t('Automatic stop failed: {e}', { e: task.stopError })}</div>}
          <h4>{t('Notifications')}</h4>
          <div class="task-row" data-next-reminder>
            <span>{t('Next running notification')}</span>
            {st.reminderAt != null
              ? <b>{t('in {d} · about {c}', { d: fmtElapsed(untilMs(st.reminderAt)), c: clock(now + untilMs(st.reminderAt)) })}</b>
              : <b>{t('No next reminder scheduled')}</b>}
          </div>
          <div class="task-row">
            <label class="field-inline">{t('Schedule the next reminder in')}{' '}
              <select data-setting="reminder" value="" onChange={(e) => { const v = e.currentTarget.value; e.currentTarget.value = ''; if (v) updateTask(task, { reminderMin: Number(v) }); }}>
                <option value="">{t('Choose…')}</option>
                {REMINDER_CHOICES.map((m) => <option key={m} value={String(m)}>{minutesLabel(m)}</option>)}
              </select>
            </label>
            <button class="btn small" data-action="cancel-reminder" disabled={st.reminderAt == null} onClick={() => updateTask(task, { reminderMin: null })}>{t('Cancel next reminder')}</button>
          </div>
          <label class="check"><input type="checkbox" role="switch" data-setting="completion" checked={!!st.completion} onChange={(e) => updateTask(task, { completion: e.currentTarget.checked })} /> {t('Notify me when this task finishes')}</label>
          <div class="muted small">{t('Delivered through the channels enabled in Settings → Notifications (Long task finished).')} <button class="linkish" onClick={() => { close(); openNotificationSettings('longTask'); }}>{t('Open')}</button></div>
          <h4>{t('Automatic stop')}</h4>
          <div class="task-row">
            <label class="field-inline">{t('Stop after')}{' '}
              <select data-setting="duration" value={st.durationLimit == null ? '' : String(Math.round(st.durationLimit / (task.minuteMs || 60000)))}
                onChange={(e) => updateTask(task, { durationMin: e.currentTarget.value ? Number(e.currentTarget.value) : null })}>
                <option value="">{t('Unlimited')}</option>
                {STOP_DURATIONS.map((m) => <option key={m} value={String(m)}>{minutesLabel(m)}</option>)}
              </select>{' '}{t('of active time')}
            </label>
            {st.durationLimit != null && <span class="muted small" data-stop-at>{t('in {d}', { d: fmtElapsed(untilMs(st.durationLimit)) })}</span>}
          </div>
          <div class="task-row">
            <label class="field-inline">{t('Token limit')}{' '}
              <input type="number" min={1} step={1} inputMode="numeric" data-setting="tokenLimit" placeholder={t('Unlimited')} value={tokens}
                onInput={(e) => setTokens(e.currentTarget.value.trim())}
                onKeyDown={(e) => { if (e.key === 'Enter' && tokens && tokenValid) updateTask(task, { tokenLimit: tokenNum }); }} />
            </label>
            <button class="btn small" data-action="set-token-limit" disabled={!tokens || !tokenValid || tokenNum === st.tokenLimit} onClick={() => updateTask(task, { tokenLimit: tokenNum })}>{t('Set')}</button>
            <button class="btn small" data-action="remove-token-limit" disabled={st.tokenLimit == null} onClick={() => { setTokens(''); updateTask(task, { tokenLimit: null }); }}>{t('Remove')}</button>
          </div>
          {!tokenValid && <div class="task-note bad small">{t('Enter a positive whole number.')}</div>}
          <div class="muted small" data-token-usage>
            {task.tokens.reported
              ? t('Used so far in this task: {n} tokens (input without cache reads, plus output, as {a} reports them).', { n: fmtTokens(task.tokens.used), a: AGENT[task.agent] })
              : t('Usage not reported yet by {a}.', { a: AGENT[task.agent] })}
            {' '}{t('Usage arrives after each model response, so a task can pass the limit somewhat before it stops.')}
          </div>
        </>}
        <div class="modal-actions"><button class="btn primary" onClick={close}>{t('Close')}</button></div>
      </div>
    </div>
  );
}

/** The ongoing-task notice (upper right) after five minutes of active work. */
export function TaskNoticePopup({ ev }) {
  const task = useStore((s) => (s.tasks || {})[ev.taskId]);
  useTick(!!task);
  if (!task) return null;
  const open = () => openTaskSettings(task.agent, task.sessionId, task.taskId);
  return (
    <div class="notify-popup taskNotice" role="status" data-event-id={ev.id} data-event-type="taskNotice">
      <button class="notify-main" onClick={open} title={t('Task notification settings')}>
        <IconBell size={16} />
        <span class="notify-text"><b>{t('{a} is still working', { a: AGENT[task.agent] || task.agent })}</b>
          <span class="muted small">{t('Active for {d}', { d: fmtElapsed(taskActiveMs(task)) })}{task.repo ? ` · ${task.repo.split('/').pop()}` : ''}</span></span>
      </button>
      <div class="notify-actions">
        <button class="btn tiny" data-action="task-settings" onClick={open}><IconSettings size={12} /> {t('Task notification settings')}</button>
        <button class="btn icon tiny" title={t('Dismiss')} aria-label={t('Dismiss')} onClick={() => dismissTaskNotice(task)}><IconClose size={13} /></button>
      </div>
    </div>
  );
}
