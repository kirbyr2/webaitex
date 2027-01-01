// The Send button's state (the agent panel and a Note's Send): Send, Queue
// or Send at, from the same decision sendDraft (actions.js) makes; whether
// BTW is offered; and what the usage-limit hold line says.
import { t } from './i18n.js';
import { holdWaiting, holdClock } from './holdui.js';
import { agentName } from './agentnames.js';
import { CANT_LISTEN } from '../shared/recording.js';

/** Whether a Send to this conversation queues: sendDraft's own condition (a reply running or being rewritten, a queue, a usage-limit hold). */
export const sendQueues = (chat) => !!(chat && (chat.running || chat.rewriting || (chat.queue || []).length || holdWaiting(chat.hold)));

/**
 * BTW (a side question, Claude Code only): the conversation is running and has
 * an id, and the draft isn't empty. The panel and a Note use this one rule.
 */
export const btwAvailable = (chat, { agent, sessionId, draftEmpty }) => agent === 'claude' && !!(chat && chat.running) && !!sessionId && !draftEmpty;

/**
 * The Send button of the agent panel and of a Note, from the same decision as
 * sendDraft: { kind: 'send' | 'queue' | 'held', label, tip, iconTip, btw }.
 *   count: the Notes it sends (Send (n), Queue (n)); agent: for iconTip (a Note's other-agent button)
 *   sessionId, draftEmpty: for btw (btwAvailable)
 * A usage-limit hold with messages waiting: Queue (they go first); with an
 * empty queue: Send at {time} (the message waits for the reset).
 *   uploads: 'failed' | 'uploading' (imageuploads.js uploadBlock): an image to retry or remove first,
 *     or a rewritten message's images still on their way: { blocked: true }, labelled Uploading while they are
 *   deaf: it holds a recording, and the model can't listen: { blocked: true } too
 */
export function sendButtonState(chat, { uploads = null, deaf = false, ...o } = {}) {
  const st = conversationSendState(chat, o);
  if (!uploads && !deaf) return st;
  const tip = deaf ? deafText(o.agent) : uploadBlockText(uploads);
  return { ...st, ...(!deaf && uploads.startsWith('uploading') ? { kind: 'uploading', label: t('Uploading') } : {}), tip, iconTip: tip, blocked: true };
}

/** Why a draft with a recording can't go to this agent. */
export const deafText = (agent) => (agent === 'claude' ? t('Claude takes no recordings. Codex and Antigravity do.') : t(CANT_LISTEN));

/** Why a draft cannot be sent yet (imageuploads.js uploadBlock). */
export const uploadBlockText = (uploads) => ({
  failed: t('An image could not be uploaded. Retry or remove it before sending.'),
  'failed-recording': t('A recording could not be uploaded. Retry or delete it before sending.'),
  uploading: t('Images are still uploading. You can send once they are done.'),
  'uploading-recording': t('The recording is still uploading. You can send once it is done.'),
}[uploads]);

function conversationSendState(chat, { count = 0, agent = null, sessionId = null, draftEmpty = true } = {}) {
  const name = agent ? agentName(agent) : '';
  const btw = btwAvailable(chat, { agent, sessionId, draftEmpty });
  const hold = chat && chat.hold;
  const held = holdWaiting(hold);
  const queued = ((chat && chat.queue) || []).length;
  if (held && !hold.paused && !queued && !(chat && chat.running)) {
    const at = holdClock(hold.until);
    return { kind: 'held', label: t('Send at {t}', { t: at }), tip: t('queue this message; it is sent when the usage limit resets'), iconTip: t('Send to {a} at {t}', { a: name, t: at }), btw };
  }
  if (sendQueues(chat)) {
    const tip = held ? t('queue this message; the queue is sent when the usage limit resets') : t('queue this message; it is sent when the reply finishes');
    return { kind: 'queue', label: count ? t('Queue ({n})', { n: count }) : t('Queue'), tip, iconTip: t('Queue for {a}', { a: name }), btw };
  }
  return { kind: 'send', label: count ? t('Send ({n})', { n: count }) : t('Send'), tip: t('send'), iconTip: t('Send to {a}', { a: name }), btw };
}

/**
 * The hold line above the composer: null (no line), or { kind: 'queued' |
 * 'limited' | 'paused', queued }. Messages waiting: "N messages send at";
 * none: "Usage limit reached · resets at" (muted, nothing to force or notify);
 * past the reset with nothing waiting: no line.
 */
export function holdLineState(hold, queued, now = Date.now()) {
  if (!hold || hold.phase !== 'waiting') return null;
  if (hold.paused && queued) return { kind: 'paused', queued };
  if (queued) return { kind: 'queued', queued };
  if (hold.until > now) return { kind: 'limited', queued: 0 };
  return null;
}
