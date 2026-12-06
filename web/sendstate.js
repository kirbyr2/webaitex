// The Send button's state (the agent panel and a Note's Send): Send, Queue
// or Send at, from the same decision sendDraft (actions.js) makes.
import { t } from './i18n.js';
import { holdWaiting, holdClock } from './holdui.js';

/** Whether a Send to this conversation queues: sendDraft's own condition (a reply running, a queue, a usage-limit hold). */
export const sendQueues = (chat) => !!(chat && (chat.running || (chat.queue || []).length || holdWaiting(chat.hold)));
/**
 * The Send button of the agent panel and of a Note, from the same decision as
 * sendDraft: { kind: 'send' | 'queue' | 'held', label, tip, iconTip }.
 *   count: the Notes it sends (Send (n), Queue (n)); agent: for iconTip (a Note's other-agent button)
 */
export function sendButtonState(chat, { count = 0, agent = null } = {}) {
  const name = agent === 'claude' ? 'Claude Code' : agent === 'codex' ? 'Codex' : '';
  const hold = chat && chat.hold;
  if (sendQueues(chat) && holdWaiting(hold) && !hold.paused) {
    const at = holdClock(hold.until);
    return { kind: 'held', label: t('Send at {t}', { t: at }), tip: t('queue this message; the queue is sent when the usage limit resets'), iconTip: t('Send to {a} at {t}', { a: name, t: at }) };
  }
  if (sendQueues(chat)) {
    return { kind: 'queue', label: count ? t('Queue ({n})', { n: count }) : t('Queue'), tip: t('queue this message; it is sent when the reply finishes'), iconTip: t('Queue for {a}', { a: name }) };
  }
  return { kind: 'send', label: count ? t('Send ({n})', { n: count }) : t('Send'), tip: t('send'), iconTip: t('Send to {a}', { a: name }) };
}
