// The prompt draft model, shared by the browser and the server.
//
// A repository workspace keeps one draft store:
//
//   draftStore: {
//     v: 2,
//     order: [draftUuid, …],          the tab order of the draft strip
//     active: draftUuid,              the selected tab
//     drafts: { [draftUuid]: { members: [{ uuid, type }] } },
//     elements: { [uuid]: element },
//   }
//
// A draft is the unit of submission. Its members are its direct elements in
// order: the general Prompt text ({ type: 'prompt', text }), standalone
// attachments (an image: { type: 'image', name, mime, ext }; a recording,
// recording.js: { type: 'audio', …, seconds }) and Notes
// ({ type: 'note', comment, attachments: [{ uuid, type: 'image' | 'audio' }], … }).
// A Note's own attachments are referenced from its list, never from a draft.
// Their bytes live once in .webaitex-local/attachments/<uuid>.<ext>. Where a
// list is called `images`, recordings are in it as well: they stand, are
// dragged and are sent together, in one order.
// Every identifier is a UUIDv4 internal to WebAiTeX; none is shown to the
// user or sent to a model.
//
// A draft whose tab is not in `order` is in flight (being sent or queued);
// opening the repository puts such drafts back into the strip. The exception
// is a recently closed draft (update30): `closed: [{ id, pos }]`, newest
// first, at most MAX_CLOSED, keeps a closed draft with content (its record,
// elements and attachments) for Reopen closed tab; one dropping off the list
// goes for good.

import { isAttachment } from './recording.js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isUuid = (s) => typeof s === 'string' && UUID_RE.test(s);

/** A random UUIDv4 (crypto.randomUUID where available). */
export function uuid() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const b = new Uint8Array(16);
  if (c && c.getRandomValues) c.getRandomValues(b); else for (let i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// The image formats an attachment is stored in: those agents read (HEIC/HEIF is converted to JPEG first, update29).
export const IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
export const extForMime = (mime) => IMAGE_EXT[String(mime || '').toLowerCase()] || null;

/**
 * An image element once its upload is on the server (res: what the server
 * answered or its file says); a converted HEIC is a JPEG: its name says so.
 * One sent while it was still uploading is { type, name, pending } until then
 * (update39): it keeps its place among the message's images.
 */
export const imageElement = (name, { ext, mime, sha }) => ({ type: 'image', name: !name ? `pasted-image.${ext}` : ext === 'jpg' ? name.replace(/\.(heic|heif)$/i, '.jpg') : name, mime, ext, sha });

/** Recently closed drafts kept for reopening (update30). */
export const MAX_CLOSED = 10;

/** A store with one empty draft. */
export function emptyStore() {
  const id = uuid();
  return { v: 2, order: [id], active: id, drafts: { [id]: { members: [] } }, elements: {} };
}

/** A usable store from a saved workspace value; anything else gives a store with one empty draft. */
export function normalizeStore(v) {
  if (!v || typeof v !== 'object' || v.v !== 2 || !v.drafts || typeof v.drafts !== 'object' || !v.elements || typeof v.elements !== 'object') return emptyStore();
  const drafts = {};
  for (const [id, d] of Object.entries(v.drafts)) {
    if (!isUuid(id) || !d || !Array.isArray(d.members)) continue;
    drafts[id] = { ...d, members: d.members.filter((m) => m && isUuid(m.uuid) && v.elements[m.uuid] && (m.type === 'note' || m.type === 'prompt' || isAttachment(m.type))) };
  }
  const order = (Array.isArray(v.order) ? v.order : []).filter((id, i, a) => drafts[id] && a.indexOf(id) === i);
  const closed = (Array.isArray(v.closed) ? v.closed : [])
    .filter((c, i, a) => c && drafts[c.id] && !order.includes(c.id) && a.findIndex((x) => x && x.id === c.id) === i)
    .slice(0, MAX_CLOSED).map((c) => ({ id: c.id, pos: Number.isInteger(c.pos) && c.pos >= 0 ? c.pos : null }));
  const store = { v: 2, order, active: v.active, drafts, elements: v.elements, ...(closed.length ? { closed } : {}) };
  if (!order.length) {
    const id = uuid();
    store.drafts = { ...drafts, [id]: { members: [] } };
    store.order = [id];
  }
  if (!store.order.includes(store.active)) store.active = store.order[0];
  return store;
}

/**
 * Opening the repository: drafts that were being sent when the page went away
 * come back as tabs (after the others), so nothing is lost. Drafts in the
 * server's message queue (`queued`) stay there.
 */
export function recoverPending(store, queued = []) {
  const keep = new Set([...queued, ...(store.closed || []).map((c) => c.id)]);
  const pending = Object.keys(store.drafts).filter((id) => !store.order.includes(id) && !keep.has(id));
  if (!pending.length) return store;
  const drafts = { ...store.drafts };
  for (const id of pending) { const { queued, sending, ...rest } = drafts[id]; drafts[id] = rest; }
  return { ...store, drafts, order: [...store.order, ...pending] };
}

/**
 * Close a draft tab (update30): it leaves the strip; one with content is kept
 * at the head of `closed` with its place, the oldest past MAX_CLOSED going
 * for good; an empty one goes at once. The last tab leaves a blank draft.
 */
export function closeDraftIn(store, id, { keepEmpty = false } = {}) {
  const i = store.order.indexOf(id);
  if (i < 0) return store;
  const keep = keepEmpty || !draftIsEmpty(store, id);
  const drafts = { ...store.drafts };
  let closed = (store.closed || []).filter((c) => c.id !== id);
  if (keep) closed = [{ id, pos: i }, ...closed];
  else delete drafts[id];
  for (const c of closed.slice(MAX_CLOSED)) delete drafts[c.id];
  closed = closed.slice(0, MAX_CLOSED);
  let order = store.order.filter((x) => x !== id);
  let active = store.active;
  if (!order.length) { const nid = uuid(); drafts[nid] = { members: [] }; order = [nid]; active = nid; }
  else if (active === id || !order.includes(active)) active = order[Math.min(i, order.length - 1)];
  const { closed: _c, ...rest } = store;
  return { ...rest, drafts, order, active, ...(closed.length ? { closed } : {}) };
}

/**
 * Reopen the most recently closed draft (update30): back at its place (the
 * end if that place is gone), selected; it leaves the list. `max`: the tab
 * limit, after the selected empty draft gives way (as ＋ does). Returns
 * { store, id } or { store, id: null, full } when nothing (or no room).
 */
export function reopenClosedIn(store, { max = Infinity } = {}) {
  const head = (store.closed || [])[0];
  if (!head || !store.drafts[head.id]) return { store, id: null };
  let order = [...store.order];
  const drafts = { ...store.drafts };
  // The selected empty draft gives way (as when ＋ leaves it; also a lone blank one).
  const cur = store.active;
  if (order.includes(cur) && draftIsEmpty(store, cur)) { order = order.filter((x) => x !== cur); delete drafts[cur]; }
  if (order.length >= max) return { store, id: null, full: true };
  const pos = head.pos != null && head.pos <= order.length ? head.pos : order.length;
  order.splice(pos, 0, head.id);
  const closed = store.closed.slice(1);
  const { closed: _c, ...rest } = store;
  return { store: { ...rest, drafts, order, active: head.id, ...(closed.length ? { closed } : {}) }, id: head.id };
}

/** The element uuids a store still references (members, Note attachments and captures). */
export function referencedElements(store) {
  const out = new Set();
  if (!store || !store.drafts) return out;
  for (const d of Object.values(store.drafts)) {
    for (const m of d.members || []) {
      out.add(m.uuid);
      const el = store.elements[m.uuid];
      if (el && el.type === 'note') {
        for (const a of el.attachments || []) out.add(a.uuid);
        if (el.capture && el.capture.uuid) out.add(el.capture.uuid);
      }
    }
  }
  return out;
}

/** Attachment files (images, recordings and captures) the store references: uuid → ext. */
export function referencedFiles(store) {
  const out = new Map();
  if (!store || !store.elements) return out;
  const refs = referencedElements(store);
  for (const id of refs) {
    const el = store.elements[id];
    if (el && isAttachment(el.type)) out.set(id, el.ext || extForMime(el.mime) || 'png');
  }
  for (const id of refs) {
    const el = store.elements[id];
    if (el && el.type === 'note' && el.capture && el.capture.uuid) out.set(el.capture.uuid, el.capture.ext || 'png');
  }
  return out;
}

/** Drop element records no draft references any more. */
export function pruneElements(store) {
  const refs = referencedElements(store);
  const ids = Object.keys(store.elements);
  if (ids.every((id) => refs.has(id))) return store;
  const elements = {};
  for (const id of ids) if (refs.has(id)) elements[id] = store.elements[id];
  return { ...store, elements };
}

/** The general Prompt member of a draft ({ uuid, text }) or null. */
export function promptOf(store, draftId) {
  const d = store.drafts[draftId];
  const m = d && d.members.find((x) => x.type === 'prompt');
  return m ? { uuid: m.uuid, text: (store.elements[m.uuid] || {}).text || '' } : null;
}

/**
 * A draft resolved for display and for building the message:
 *   { id, notes: [note + { id, num, images: [image + { id }] }],
 *     prompt: { id, text } | null, images: [image + { id }], members }
 * Notes are numbered from 1 in member order; images: the recordings too.
 */
export function resolveDraft(store, draftId) {
  const d = store && store.drafts[draftId];
  const out = { id: draftId, notes: [], prompt: null, images: [], members: d ? d.members : [] };
  if (!d) return out;
  for (const m of d.members) {
    const el = store.elements[m.uuid];
    if (!el) continue;
    if (m.type === 'note') {
      const images = (el.attachments || []).map((a) => store.elements[a.uuid] && { ...store.elements[a.uuid], id: a.uuid }).filter(Boolean);
      out.notes.push({ ...el, id: m.uuid, num: out.notes.length + 1, images });
    } else if (m.type === 'prompt') out.prompt = { id: m.uuid, text: el.text || '' };
    else if (isAttachment(m.type)) out.images.push({ ...el, id: m.uuid });
  }
  return out;
}

/** Whitespace-only text and no Note, image or recording (Notes' own included). */
export function draftIsEmpty(store, draftId) {
  const d = store && store.drafts[draftId];
  if (!d) return true;
  return !d.members.some((m) => m.type !== 'prompt' || ((store.elements[m.uuid] || {}).text || '').trim());
}

/** The attachments of a draft, its Notes' included, in the order they are sent. */
const attachedIn = (v) => [...v.notes.flatMap((n) => n.images), ...v.images];
/** Whether the draft holds a recording, in a Note or outside. */
export const draftHasAudio = (store, draftId) => attachedIn(resolveDraft(store, draftId)).some((x) => x.type === 'audio');
/** Whether the draft holds any image or recording (standalone, a Note's, or a Note's capture). */
export function draftHasImage(store, draftId) {
  const v = resolveDraft(store, draftId);
  return v.images.length > 0 || v.notes.some((n) => n.images.length > 0 || noteUsesCapture(n));
}

/**
 * What a Note on a PDF can send, each true (enabled) or false (disabled):
 * { code, pdf, screenshot }. A text or rectangle Note:
 *   code: the TeX source between the handles, only on a compiled paper, once
 *     the source is found (texSource);
 *   pdf: the text as typeset (note.quote), when the selection has text;
 *   screenshot: the capture of the selection, always.
 * A point Note on a compiled paper's PDF:
 *   code: its source line with ▏ at the click, once the click's place is
 *     found in the source, at exactly one place (texPoint);
 *   pdf: the text around the click (note.quote, "before ▏ after"), when there is some;
 *   screenshot: the text line at the click across its column, marked, always.
 * A rectangle on a Markdown preview (update25):
 *   code: the Markdown source between the handles, once the box is found in
 *     the source exactly (texSource);
 *   pdf (shown as Preview): the visible text inside the box, when there is some;
 *   screenshot: the rendered region, always.
 * Text selected in a Markdown preview (update39): code and pdf alike, once its
 *   source is found exactly.
 * null for Notes with no choice: points elsewhere (a standalone PDF or DjVu),
 * Notes made in the source editor, agent-reply quotes, point Notes on a
 * Markdown preview, Notes on an HTML preview.
 */
export function noteQuoteChoices(n) {
  if (!n || n.reply) return null;
  if (isMarkdownRect(n)) return { code: !!n.texSource, pdf: !!(n.quote && n.quote.trim()), screenshot: true };
  if (isMarkdownText(n)) return n.texSource || n.quoteDeleted ? { code: !!n.texSource, pdf: !!(n.quote && n.quote.trim()) } : null;
  if (n.origin === 'source' || !n.pdfUrl) return null;
  const paper = typeof n.doc === 'string' ? n.doc.startsWith('paper:') : !!(n.mapping || n.texSource || n.texPoint || n.source || n.sourceError);
  // Rebuilt after its code was edited (0.4.0 §7): the old PDF's text and region are gone; Code only.
  if (n.pdfRebuilt) return { code: !!(n.kind === 'point' ? n.texPoint : n.texSource), pdf: false, screenshot: false };
  if (n.kind === 'point') return paper ? { code: !!n.texPoint, pdf: !!(n.quote || '').replace('▏', '').trim(), screenshot: true } : null;
  if (n.kind !== 'text' && n.kind !== 'rect') return null;
  return { ...(paper ? { code: !!n.texSource } : {}), pdf: !!(n.quote && n.quote.trim()), screenshot: true };
}

/** A rectangle Note drawn on a Markdown preview (update25). */
export function isMarkdownRect(n) {
  return !!n && n.kind === 'rect' && !n.reply && typeof n.doc === 'string' && n.doc.startsWith('md:') && !!(n.preview && n.preview.rect);
}

/** A Note on text selected in a Markdown preview (update39). */
export function isMarkdownText(n) {
  return !!n && n.kind === 'text' && !n.reply && typeof n.doc === 'string' && n.doc.startsWith('md:') && !!(n.preview && n.preview.sel);
}

/**
 * What a Note sends: 'code' | 'pdf' | 'screenshot', or null (no choice).
 * The user's choice (quoteAs) while it is available; else the default: a
 * screenshot for a box with no text, Code once the source is found (a point:
 * found at one place), else the PDF text. The default
 * is computed, never stored, so a kept choice returns when it is available again.
 */
export function noteQuoteAs(n) {
  const c = noteQuoteChoices(n);
  if (!c) return null;
  if (n.quoteAs && c[n.quoteAs]) return n.quoteAs;
  if (n.pdfRebuilt) return c.code ? 'code' : null;
  // A box with no text: a screenshot (SyncTeX still names a nearby line, which is not what was selected).
  if (n.kind === 'rect' && !c.pdf) return 'screenshot';
  // Part of a displayed formula that could not be isolated in the source: the PDF text (update28).
  if (c.code && !(n.quoteDefault === 'pdf' && c.pdf)) return 'code';
  if (c.pdf) return 'pdf';
  return 'screenshot';
}

/** A Note sends its region capture: Screenshot is chosen or is its default, and the capture is there. */
export function noteUsesCapture(n) {
  if (!n || !n.capture || !n.capture.uuid) return false;
  return noteQuoteAs(n) === 'screenshot';
}
