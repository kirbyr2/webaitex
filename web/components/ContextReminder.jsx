// The context reminder's panel (update28, update34): shown above the composer
// by itself while the agent's context usage exceeds the threshold in force
// (this conversation's Remind me at X%, else Settings → Agents), or opened
// from the Send menu's Compact conversation…. The same choices either way:
// Compact now (the agent's native compaction, same conversation) or Remind me
// at X%; opened from the menu it has Close as well.
import { useEffect, useState } from 'preact/hooks';
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { chatKey, contextReminderDue, contextThresholdFor, contextRemindDefault, compactConversation, remindContextAt, openContextPanel, refreshChatContext } from '../actions.js';
import { AGENT_NAMES } from '../agentnames.js';

export function ContextReminder({ agent, sessionId }) {
  const key = chatKey(agent, sessionId);
  const chat = useStore((s) => s.chats[key]);
  const threshold = useStore((s) => contextThresholdFor(agent, s.chats[key], s));
  const fallback = useStore((s) => contextRemindDefault(agent, s.chats[key], s));
  const due = useStore((s) => contextReminderDue(agent, s.chats[key], s));
  const shown = !!(sessionId && (due || (chat && chat.ctxPanel)));
  // The Remind me at field: null follows the default until edited.
  const [typed, setTyped] = useState(null);
  useEffect(() => { if (!shown) setTyped(null); }, [shown]);
  useEffect(() => { if (sessionId) refreshChatContext(agent, sessionId); }, [agent, sessionId]);
  if (chat && chat.compacting) {
    return <div class="context-reminder working" role="status" data-context-reminder="compacting"><span class="spinner" /> {t('Compacting the conversation…')}</div>;
  }
  if (!shown) return null;
  const p = chat.context ? chat.context.percent : null;
  const name = AGENT_NAMES[agent] || agent;
  const at = typed == null ? fallback : Number(typed);
  const full = p != null && p >= 99;
  const valid = Number.isInteger(at) && at >= 1 && at <= 100 && (p == null || at > p);
  const lowest = p == null ? 1 : Math.min(100, Math.floor(p) + 1);
  const remind = () => { if (valid && !full) remindContextAt(agent, sessionId, at); };
  return (
    <div class="context-reminder" role={due ? 'alert' : 'dialog'} aria-label={due ? undefined : t('Compact conversation')} data-context-reminder={due ? 'due' : 'menu'}>
      <div class="context-reminder-text">
        {p == null
          ? t('This conversation’s use of {a}’s context is unknown (reminder above {th}%).', { a: name, th: threshold })
          : t('This conversation uses {p}% of {a}’s context (reminder above {th}%).', { p: Math.round(p), a: name, th: threshold })}
      </div>
      <div class="context-reminder-actions">
        <button class="btn small primary" data-action="compact-now" disabled={chat.running} title={chat.running ? t('Available when the reply has finished') : undefined}
          onClick={() => compactConversation(agent, sessionId)}>{t('Compact now')}</button>
        <span class="context-remind-later">
          <button class="btn small" data-action="remind-at" disabled={full || !valid} onClick={remind}
            title={full ? t('The context is nearly full') : valid ? undefined : t('Choose a whole number above the current usage, up to 100')}>{t('Remind me at')}</button>
          <input type="number" class={valid ? '' : 'invalid'} aria-invalid={!valid} aria-label={t('Reminder threshold (%)')} data-remind-at
            min={lowest} max="100" step="1" disabled={full} value={typed == null ? String(fallback) : typed}
            onInput={(e) => setTyped(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); remind(); } }} />
          <span class="muted small">%</span>
        </span>
        {!due && <button class="btn small" data-action="close-context-panel" onClick={() => openContextPanel(agent, sessionId, false)}>{t('Close')}</button>}
      </div>
    </div>
  );
}
