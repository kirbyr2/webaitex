// Where a picture is shown from (update39). One added on this page shows from
// its local file everywhere until the page is reloaded: in the draft and in
// Notes, enlarged, in the message preview, in a queued and a sent message, and
// when the finished conversation is read again. The server's copy is loaded
// only without that file: after a reload, on another device, or when the
// browser can't show it (HEIC in Chrome; a file moved or deleted since).
//
// A picture is { id, sha, url, data }: id its attachment, sha its content
// (SHA-256, by which the conversation's history names it), url or data the
// server's copy. An address belongs to one content for good, so the browser
// keeps what it loaded; one loaded on this page under another address (a
// draft's attachment, another conversation) is used again.
import { setState, useStore } from './store.js';

const local = new Map(); // attachment id → object URL of the file it was added from
const ids = new Map(); // content → attachment id
const loaded = new Map(); // content → the address it was loaded from
const drawn = new Set(); // addresses that have been shown

/** The local file of an attachment added on this page. */
export function keepLocal(id, file) { const u = URL.createObjectURL(file); local.set(id, u); return u; }
/** The server has an attachment: what its content is called. */
export function knownAs(id, sha) { if (id && sha && !ids.has(sha)) ids.set(sha, id); }
/**
 * The images of messages sent from this page, found in the history just read:
 * an agent may keep them in another size or format, under another name.
 */
export function namesFromHistory(shown, history) {
  const norm = (m) => String(m.text || '').replace(/\s+/g, ' ').trim();
  const taken = new Set();
  for (const m of [...shown].reverse()) {
    if (m.role !== 'user' || !(m.images || []).some((x) => local.has(x.id))) continue;
    const at = (h) => (h.parts || []).filter((x) => x.type === 'image');
    const h = history.findLast((x) => x.role === 'user' && !taken.has(x) && norm(x) === norm(m) && at(x).length === m.images.length);
    if (!h) continue;
    taken.add(h);
    at(h).forEach((x, i) => knownAs(m.images[i].id, x.sha));
  }
}
/** An image removed before it was in, or one this browser cannot show: no longer from the local file. */
export function dropLocal(id) {
  const u = local.get(id);
  if (!u) return false;
  URL.revokeObjectURL(u);
  local.delete(id);
  setState((s) => ({ pictures: (s.pictures || 0) + 1 }));
  return true;
}

const localOf = (p) => local.get(p.id) || local.get(ids.get(p.sha)) || null;
const ownOf = (p) => p.url || (p.data ? `data:${p.mime || 'image/png'};base64,${p.data}` : null);
/** The address to show a picture from now, or null. */
export const pictureSrc = (p) => localOf(p) || (p.sha && !p.data && loaded.get(p.sha)) || ownOf(p);

/** A picture could not be loaded from src: whether there is another place to load it from. */
export function pictureLost(p, src) {
  if (src === local.get(p.id)) return dropLocal(p.id);
  if (src === local.get(ids.get(p.sha))) return dropLocal(ids.get(p.sha));
  if (src === loaded.get(p.sha)) { loaded.delete(p.sha); if (src !== ownOf(p)) { setState((s) => ({ pictures: (s.pictures || 0) + 1 })); return true; } }
  return false;
}

/**
 * An image element for a picture; onError: it cannot be shown at all. One
 * that has been shown is drawn with its element (decoding), not a moment
 * later: a message taking the place of a draft doesn't blink.
 */
export function Picture({ pic, onError = null, loading, ...rest }) {
  useStore((s) => s.pictures); // a local file was given up
  const src = pictureSrc(pic);
  const here = !!localOf(pic);
  return <img {...rest} src={src || ''} loading={here ? undefined : loading} decoding={drawn.has(src) ? 'sync' : undefined}
    onLoad={() => { drawn.add(src); if (!here && pic.sha && !pic.data && !loaded.has(pic.sha)) loaded.set(pic.sha, src); }}
    onError={() => { if (!pictureLost(pic, src) && onError) onError(); }} />;
}
