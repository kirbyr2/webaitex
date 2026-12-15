// The context reminder's panel (update28, update34): shown above the composer
// by itself while the agent's context usage exceeds the threshold in force
// (this conversation's Remind me at X%, else Settings → Agents), or opened
// from the Send menu's Compact conversation…. The same choices either way:
// Compact now (the agent's native compaction, same conversation) or Remind me
// at X%; opened from the menu it has Close as well. A circled question mark
// after the text explains the percentage, Compact now and Remind me (update35).
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { chatKey, contextReminderDue, contextThresholdFor, contextRemindDefault, compactConversation, remindContextAt, openContextPanel, refreshChatContext } from '../actions.js';
import { AGENT_NAMES } from '../agentnames.js';

/** The explanation of context usage, in the agent's name: one paragraph per point. */
export function contextHelpText(name) {
  return [
    t('The percentage is how much of {a}’s context window this conversation fills: the messages, tool output and files the agent rereads at every turn.', { a: name }),
    t('The fuller it is, the more tokens every new message uses, so usage limits run out faster and replies get slower. Near the limit {a} compacts on its own, at a moment you don’t choose.', { a: name }),
    t('Compact now: {a} replaces the earlier part of its context with a summary. Everything stays visible here, but from then on {a} remembers the earlier part only as that summary, so details may be lost. A good moment is between tasks.', { a: name }),
    t('Remind me at X%: hides this reminder until the conversation passes X%.'),
  ];
}

/**
 * The circled question mark: hover, keyboard focus or a tap shows the
 * explanation beside it (inside the window); leaving, Escape or a tap
 * elsewhere closes it.
 */
function ContextHelp({ name }) {
  const btn = useRef(null);
  const pop = useRef(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  useLayoutEffect(() => {
    if (!open) { setPos(null); return; }
    const b = btn.current && btn.current.getBoundingClientRect();
    const el = pop.current;
    if (!b || !el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const left = Math.max(8, Math.min(window.innerWidth - w - 8, b.left + b.width / 2 - w / 2));
    let top = b.top - h - 8;
    if (top < 8) top = Math.min(window.innerHeight - h - 8, b.bottom + 8);
    setPos({ left, top });
  }, [open]);
  useEffect(() => {
    if (!open) return undefined;
    const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    const away = (e) => { if (btn.current && !btn.current.contains(e.target) && !(pop.current && pop.current.contains(e.target))) setOpen(false); };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', away, true);
    return () => { window.removeEventListener('keydown', key, true); window.removeEventListener('pointerdown', away, true); };
  }, [open]);
  const mouse = (e) => e.pointerType === 'mouse';
  return (
    <>
      <button type="button" ref={btn} class="context-help" data-context-help aria-label={t('About context usage')} aria-expanded={open} aria-describedby={open ? 'context-help-pop' : undefined}
        onPointerEnter={(e) => { if (mouse(e)) setOpen(true); }} onPointerLeave={(e) => { if (mouse(e)) setOpen(false); }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onClick={(e) => { e.preventDefault(); setOpen(true); }}>?</button>
      {open && createPortal(
        <div ref={pop} id="context-help-pop" class="context-help-pop" role="tooltip" data-context-help-pop
          style={pos ? { left: `${pos.left}px`, top: `${pos.top}px` } : { left: '-9999px', top: '0px' }}>
          {contextHelpText(name).map((x, i) => <p key={i}>{x}</p>)}
        </div>,
        document.body,
      )}
    </>
  );
}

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
        {' '}<ContextHelp name={name} />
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
