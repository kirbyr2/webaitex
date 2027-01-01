// The label of a link to an agent reply, as a Note's first line has it when it
// is sent (update39): whose reply it is, in the interface's language, and for
// a reply of another conversation that conversation's title: "GPT’s reply ·
// Tic-tac-toe fixes". The panels know the titles (state.convTitles).
import { useEffect } from 'preact/hooks';
import { api } from './api.js';
import { getState, setState, useStore } from './store.js';
import { t } from './i18n.js';
import { agentName } from './agentnames.js';
import { saidIn, titledHere } from './voicetitle.js';
import { plainLinks } from '../shared/fileref.js';

const keyOf = (agent, id) => `${agent}:${id}`;

/** Titles of an agent's conversations, from a list of them or after renaming one. */
export function noteTitles(agent, sessions) {
  const known = getState().convTitles || {};
  const news = (sessions || []).filter((x) => x && x.id && x.title && known[keyOf(agent, x.id)] !== x.title);
  if (news.length) setState((s) => ({ convTitles: { ...(s.convTitles || {}), ...Object.fromEntries(news.map((x) => [keyOf(agent, x.id), x.title])) } }));
}

/** A conversation's title as far as this page knows it, else ''. */
export function conversationTitle(agent, id, s = getState()) {
  const chat = (s.chats || {})[keyOf(agent, id)];
  const first = chat && !chat.start && (chat.messages || []).find((m) => m.role === 'user');
  return String((s.convTitles || {})[keyOf(agent, id)] || (chat && chat.title) || (first && plainLinks(saidIn(first))) || '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** The label for a message to a conversation (to: { agent, sessionId }; no sessionId: a new one). */
export function replyLabel(reply, to, s = getState()) {
  const whose = t('{a}’s reply', { a: agentName(reply.agent, s) });
  if (to && to.agent === reply.agent && to.sessionId === reply.sessionId) return whose;
  const title = conversationTitle(reply.agent, reply.sessionId, s) || reply.title;
  return title ? `${whose} · ${title}` : whose;
}

/** The titles that the reply Notes of a draft need and no panel of this page has read yet. */
export function useReplyTitles(notes) {
  const repo = useStore((s) => s.repo);
  const missing = useStore((s) => [...new Set(notes.filter((n) => n.reply && !(s.convTitles || {})[keyOf(n.reply.agent, n.reply.sessionId)]).map((n) => n.reply.agent))].sort().join(' '));
  useEffect(() => {
    if (!repo) return;
    for (const agent of missing.split(' ').filter(Boolean)) {
      api.get('/api/agents/sessions', { agent, repo: repo.path, directoryOnly: repo.directoryOnly, scope: 'repo' }).then((r) => noteTitles(agent, titledHere(r.sessions))).catch(() => {});
    }
  }, [missing, repo && repo.path]);
}
