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
import { setState } from './store.js';

const local = new Map(); // attachment id → object URL of the file it was added from
const heic = new Set(); // … of those that are HEIC
const ids = new Map(); // content → attachment id
const contents = new Map(); // attachment id → content
const loaded = new Map(); // content → the address it was loaded from
const drawn = new Set(); // addresses that have been shown

/** The local file of an attachment added on this page. */
export function keepLocal(id, file) { const u = URL.createObjectURL(file); local.set(id, u); if (/hei[cf]/i.test(`${file.type} ${file.name}`)) heic.add(u); return u; }
/** The server has an attachment: what its content is called. */
export function knownAs(id, sha) { if (!id || !sha) return; if (!ids.has(sha)) ids.set(sha, id); contents.set(id, sha); }
/** What the content of a picture or a recording is called, if it is known. */
export const contentOf = (p) => p.sha || contents.get(p.id) || null;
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
  heic.delete(u);
  local.delete(id);
  setState((s) => ({ pictures: (s.pictures || 0) + 1 }));
  return true;
}

const localOf = (p) => local.get(p.id) || local.get(ids.get(p.sha)) || null;
const ownOf = (p) => p.url || (p.data ? `data:${p.mime || 'image/png'};base64,${p.data}` : null);
/** The address to show a picture from now, or null. */
export const pictureSrc = (p) => localOf(p) || (p.sha && !p.data && loaded.get(p.sha)) || ownOf(p);

/** The address to save a picture from: the one it shows from, or for a HEIC photo the JPEG the server made of it, once there is one. */
export const pictureToSave = (p) => (heic.has(localOf(p)) && ownOf(p)) || pictureSrc(p);

/** A picture could not be loaded from src: whether there is another place to load it from. */
export function pictureLost(p, src) {
  if (src === local.get(p.id)) return dropLocal(p.id);
  if (src === local.get(ids.get(p.sha))) return dropLocal(ids.get(p.sha));
  if (src === loaded.get(p.sha)) { loaded.delete(p.sha); if (src !== ownOf(p)) { setState((s) => ({ pictures: (s.pictures || 0) + 1 })); return true; } }
  return false;
}

/** Whether a name (an id or a content) is this recording's: it has both as soon as its upload is in. */
export const isCalled = (p, name) => name === p.sha || name === p.id || (!!p.id && name === contents.get(p.id)) || (!!p.sha && name === ids.get(p.sha));
/** The local copy of a recording made on this page (its address), or null. */
export const localCopy = (p) => localOf(p);

/** Whether a picture shows from its local file, and whether an address has been shown (it can be drawn at once). */
export const isLocal = (p) => !!localOf(p);
export const wasDrawn = (src) => drawn.has(src);
/** A picture has loaded from src. */
export function pictureShown(p, src) { drawn.add(src); if (!localOf(p) && p.sha && !p.data && !loaded.has(p.sha)) loaded.set(p.sha, src); }
