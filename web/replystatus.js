// Whether the agent replies that messages link to are still there (update39).
// The chat asks the server once about each reply it shows a link to, in one
// request for all of them, and draws the links again when one turns out to be
// gone; the hover and the click ask again. Not known (the agent's CLI cannot
// be asked now): the link stays as it is.
import { api } from './api.js';
import { setState } from './store.js';

const RECHECK_MS = 30_000;
const known = new Map(); // base → { status: 'ok' | 'gone' | 'unknown', at, base: as its conversation names it now, texts }
let queue = null;

const bump = () => setState((s) => ({ replyLinksVersion: (s.replyLinksVersion || 0) + 1 }));

function learn(base, r) {
  const was = known.get(base);
  if (known.size > 2000) known.clear();
  known.set(base, { status: r.status, at: Date.now(), base: r.base || base, texts: r.texts || (was && r.status !== 'gone' && was.texts) || null });
  if ((was ? was.status === 'gone' : false) !== (r.status === 'gone')) bump();
}

/** For drawing a link: whether its reply is known to be gone (asked for when nothing is known). */
export function replyGone(base) {
  const k = known.get(base);
  if (k) return k.status === 'gone';
  if (typeof document === 'undefined') return false;
  known.set(base, { status: 'unknown', at: 0, base, texts: null });
  if (!queue) {
    queue = [];
    setTimeout(() => {
      const refs = queue;
      queue = null;
      api.post('/api/agents/replies', { refs }).then((r) => refs.forEach((x, i) => { if (r.replies[i]) learn(x, r.replies[i]); })).catch(() => {});
    }, 0);
  }
  queue.push(base);
  return false;
}

/** A reply as its conversation has it now: { status, base, texts }. */
export async function findReply(base) {
  const k = known.get(base);
  if (k && k.texts && k.status === 'ok' && Date.now() - k.at < RECHECK_MS) return k;
  try {
    const r = (await api.post('/api/agents/replies', { refs: [base], text: true })).replies[0];
    learn(base, r);
  } catch { learn(base, { status: 'unknown' }); }
  return known.get(base);
}
