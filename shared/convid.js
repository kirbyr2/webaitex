// A new conversation before its agent has given it an id (update39): it is
// called new-<the task of its first message> from the moment that message is
// sent, so several new conversations, also of one agent, never share a queue,
// settings or their place on the page. Once the agent reports its own id, that
// one takes its place everywhere.
export const newConversationId = (taskId) => `new-${taskId}`;
export const isNewConversation = (id) => typeof id === 'string' && /^new-[\w-]{1,64}$/.test(id);
/** The agent's own id of a conversation; null for one that has none yet. */
export const startedId = (id) => (id && !isNewConversation(id) ? id : null);
