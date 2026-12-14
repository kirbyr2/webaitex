// The conversation tab row is never empty and always matches the chat
// (update30): one rule, applied by the store whenever `conversations`
// changes. The conversation shown for an agent (conversations.repo[agent])
// always has its tab in conversations.tabs[agent]; when none is shown, the
// row shows a "New conversation" tab (convTabRow). So a selection restored
// with a repository, or a new conversation receiving its session id, gets
// its tab at the end of the row, where the "New conversation" tab was.

export const MAX_CONV_TABS = 30;
const SEL = 'repo';

/** conversations with every shown conversation's tab open (the same object when nothing was missing). */
export function conversationsInStep(c) {
  if (!c || typeof c !== 'object') return c;
  const sel = c[SEL] && typeof c[SEL] === 'object' ? c[SEL] : {};
  let tabs = c.tabs && typeof c.tabs === 'object' ? c.tabs : {};
  let changed = false;
  for (const [agent, id] of Object.entries(sel)) {
    const list = Array.isArray(tabs[agent]) ? tabs[agent] : [];
    if (typeof id === 'string' && id && !list.includes(id)) {
      tabs = { ...tabs, [agent]: [...list, id].slice(-MAX_CONV_TABS) };
      changed = true;
    }
  }
  return changed ? { ...c, tabs } : c;
}
