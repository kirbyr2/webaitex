// The times the chat's bubbles show (update43): a user's message has `at`,
// when it was sent to the agent; a reply has `doneAt`, when it was finished
// (or stopped), and the last reply of a turn `took`, the time since the prompt
// that started the turn. A time that is not known is missing, never guessed.

/** A time as Unix ms (from ms or an ISO string), or null. */
export const msOf = (v) => {
  const n = typeof v === 'number' ? v : Date.parse(v || '');
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Tool cards are shown only while their tool runs (Codex and Claude Code alike). */
export const visibleItem = (it) => it.kind !== 'tool' || it.status === 'running';
const shown = (m) => (m.items || []).some(visibleItem);
/** The last reply in a list that has a bubble, or null. */
export const lastReply = (messages) => { for (let i = messages.length - 1; i >= 0; i -= 1) if (messages[i].role === 'assistant' && shown(messages[i])) return messages[i]; return null; };

/** What a message's bubble shows: ms, or null. */
export const bubbleTime = (m) => msOf(m.role === 'user' ? m.at : m.doneAt);

/** Give the last reply of each turn its `took`. starts(message, index): a user's message that starts a turn (not one sent into a running reply). */
export function addTook(messages, starts = (m) => !m.steered) {
  let from = null;
  let turn = [];
  const end = () => { const last = lastReply(turn); if (from != null && last && last.doneAt >= from) last.took = last.doneAt - from; turn = []; };
  messages.forEach((m, i) => {
    if (m.role !== 'user') turn.push(m);
    else if (starts(m, i)) { end(); from = msOf(m.at); }
  });
  end();
  return messages;
}

/** A message of a history read during a turn that began at `since`: its last reply is not finished yet. last: nothing comes after it. */
export function whileRunning(m, since, last) {
  if (m.role !== 'assistant' || !(m.doneAt > since)) return m;
  const { took: _t, doneAt, ...rest } = m;
  return last ? rest : { ...rest, doneAt };
}
