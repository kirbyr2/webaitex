// A reply found again among a conversation's messages (update46): it gets
// another id once it comes from the agent's history, and scrolling can unload
// it.

/** The texts of a reply, without empty ones (the history has none). */
export const replyTexts = (msg) => msg.items.filter((it) => it.kind === 'assistant' && (it.text || '').trim());
/** Its Markdown, all of them. */
export const replySource = (msg) => replyTexts(msg).map((it) => it.text.trim()).join('\n\n');

/** reply: { id, text, seq }. Resolves to its message, true while it is only not loaded, or null: it is gone (rewound). */
export function sameReply(chat, { id, text, seq = null }) {
  const list = (chat && chat.messages) || [];
  const same = list.find((m) => m.id === id) || list.findLast((m) => m.role !== 'user' && m.items && replySource(m) === text && (seq == null || m.seq == null || m.seq === seq));
  if (same) return same;
  return !chat || !chat.loaded || chat.start == null || (seq != null && (seq < chat.start || (chat.bottomCollapsed && seq >= chat.end))) || null;
}

/** The model of a reply without its own record: the request's model, else the conversation's current one. */
export function replyModel(msgs, k, chat) {
  for (let i = k - 1; i >= 0; i -= 1) {
    const m = msgs[i];
    if (m.role !== 'user') continue;
    const model = (m.details && m.details.model) || (m.params && m.params.model);
    if (model && !/^\(/.test(model)) return model;
    break;
  }
  return (chat.native && chat.native.model) || null;
}
