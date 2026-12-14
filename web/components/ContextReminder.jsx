// The reminder of a long conversation (update28): shown above the composer
// while the agent's context usage exceeds the threshold set for it in
// Settings → Agents. Two choices only: Compact now (the agent's native
// compaction, same conversation) or Remind me after N more messages.
import { useEffect, useState } from 'preact/hooks';
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { chatKey, contextReminderDue, contextThreshold, compactConversation, snoozeContextReminder, refreshChatContext } from '../actions.js';
import { AGENT_NAMES } from '../agentnames.js';

const INTERVALS = [1, 3, 5, 10, 20];

export function ContextReminder({ agent, sessionId }) {
  const key = chatKey(agent, sessionId);
  const chat = useStore((s) => s.chats[key]);
  const threshold = useStore((s) => contextThreshold(agent, s));
  const due = useStore((s) => contextReminderDue(agent, s.chats[key], s));
  const [n, setN] = useState(5);
  useEffect(() => { if (sessionId) refreshChatContext(agent, sessionId); }, [agent, sessionId]);
  if (chat && chat.compacting) {
    return <div class="context-reminder working" role="status" data-context-reminder="compacting"><span class="spinner" /> {t('Compacting the conversation…')}</div>;
  }
  if (!sessionId || !due) return null;
  const c = chat.context;
  return (
    <div class="context-reminder" role="alert" data-context-reminder>
      <div class="context-reminder-text">
        {t('This conversation uses {p}% of {a}’s context (reminder above {th}%).', { p: Math.round(c.percent), a: AGENT_NAMES[agent] || agent, th: threshold })}
      </div>
      <div class="context-reminder-actions">
        <button class="btn small primary" data-action="compact-now" disabled={chat.running} title={chat.running ? t('Available when the reply has finished') : undefined}
          onClick={() => compactConversation(agent, sessionId)}>{t('Compact now')}</button>
        <span class="context-remind-later">
          <button class="btn small" data-action="remind-later" onClick={() => snoozeContextReminder(agent, sessionId, n)}>{t('Remind me after')}</button>
          <select aria-label={t('Number of messages')} value={n} onChange={(e) => setN(Number(e.currentTarget.value))} data-remind-count>
            {INTERVALS.map((k) => <option key={k} value={k}>{k}</option>)}
          </select>
          <span class="muted small">{t('more messages')}</span>
        </span>
      </div>
    </div>
  );
}
