// The outgoing message of a draft, shared by the browser (Send preview) and
// the server (what the agent receives).
//
// buildMessage(draft) takes a resolved draft (shared/draftmodel.js
// resolveDraft) and returns { text, images }:
//   - text: the Markdown body, or null when the draft holds only standalone
//     images and recordings (then no text block is sent at all);
//   - images: the images and recordings in submission order ({ id, type,
//     mime, name, ext, … }).
// The body has one section per Note (its location, quotation and comment),
// then the general prompt; adjacent sections are separated by a thematic
// break. Images are referenced from the section that owns them ("See the
// image.", "See image 2.", "See images 1–3.") by their position among the
// images, and recordings by theirs among the recordings ("Listen to the
// recording.", "Listen to recordings 1–3."); Note numbers, labels and file
// names are not part of the message.
//
// Chat units: a unit is one input box (a document Note, an agent-reply Note or
// the general prompt) with all its captures and image attachments; the
// general prompt's images belong to it, and an entirely empty general prompt
// (no text, no images) is no unit. When the message holds exactly one unit,
// that unit owns everything sent, so no reference is generated; otherwise
// each unit references its images and recordings to show which are its own.

import { noteUsesCapture, noteQuoteAs } from './draftmodel.js';
import { sentText, sentLines } from './texquote.js';
import { fileLinkSource, parseFileRef } from './fileref.js';
import { replyLinkSource } from './replyref.js';
import { MODEL_NAMES } from './agentnames.js';

export const EN_DASH = '–';
export const SECTION_BREAK = '\n\n---\n\n';

/** The PDF pages a Note is on: [first] or [first, last]. */
export function notePages(note) {
  const last = Math.max(note.page, ...(note.parts || note.rects || []).map((r) => r.page || 0));
  return last > note.page ? [note.page, last] : [note.page];
}

/**
 * The first line of a Note (update39): a Markdown link to its source lines;
 * without them, to its PDF page; or to its agent reply, labelled as it was
 * when the message was sent (reply.label, web/replylabel.js). A label is the
 * file's name with the lines or the page, the target the full path. The PDF
 * link stays beside the source's when the source belongs to more than one
 * paper, or it is not known to belong to this one only (note.onePaper): it
 * tells which paper the Note is about.
 */
export function formatLocation(note) {
  if (note.reply && note.reply.ref) return replyLinkSource(note.reply.label || `${MODEL_NAMES[note.reply.agent] || 'Agent'}’s reply`, note.reply.ref);
  const at = (s) => `${s.file}:${s.startLine}${s.endLine && s.endLine !== s.startLine ? `-${s.endLine}` : ''}`;
  // A PDF Note quoting the TeX source: the lines of the part that is sent.
  const sent = note.texSource && note.source && note.source.file ? sentLines(note) : null;
  // A Note on a Beamer slide (update29): the lines of the slide's frame.
  const src = [sent ? { file: note.source.file, ...sent } : note.source, note.beamer && note.frame].find((s) => s && s.file && s.startLine);
  const links = [];
  if (src) links.push(fileLinkSource(at(src)));
  if (note.pdfPath && note.page && !(src && note.onePaper)) links.push(fileLinkSource(`${note.pdfPath}#page=${note.page}`, `${note.pdfPath}#page=${notePages(note).join('-')}`));
  return links.length ? links.join(' · ') : `document.pdf#page=${note.page || 1}`;
}

/**
 * What a Note's first line links to: { file, start, end, pdf } (a source
 * file with its lines, a PDF, or both), or null when the line is no location.
 */
export function noteSource(line) {
  const link = /\[(?:\\.|[^\]\\])*\]\((?:<([^<>\n]+)>|([^)\s]+))\)/g;
  const l = String(line || '').trim();
  const targets = [...l.matchAll(link)].map((m) => m[1] || m[2]);
  if (!targets.length || l.replace(link, '').replace(/[\s·]/g, '')) return null;
  const out = { file: null, start: 0, end: 0, pdf: null };
  for (const x of targets) {
    const r = parseFileRef(x);
    if (r && r.page && !out.pdf) out.pdf = r.path;
    else if (r && r.line && !out.file) Object.assign(out, { file: r.path, start: r.line, end: r.endLine || r.line });
    else return null;
  }
  return out;
}

/**
 * The quotation of a Note (without the `> ` prefix); empty when its capture
 * replaces it. A Note on a PDF sends what noteQuoteAs gives: Code, the TeX
 * source between the handles; PDF, the text as typeset (also while a chosen
 * screenshot is still being captured).
 */
export function noteQuote(note) {
  if (noteUsesCapture(note)) return '';
  if (note.reply) return note.reply.quote || note.quote || '';
  const as = noteQuoteAs(note);
  if (as === 'code') return sentText(note);
  if (as) return note.quote || '';
  if (note.kind === 'rect') {
    const fragment = note.texFragment && note.texFragment.trim();
    const meaningful = fragment && fragment.replace(/\\(?:begin|end)\{[^}]+\}|\\[[\]()]|[\s${}]/g, '');
    if (meaningful) return note.texFragment.trimEnd();
    if (note.quote && note.quote.trim()) return note.quote;
    return '';
  }
  return note.quote || '';
}

function quoteBlock(text) {
  if (!text) return '';
  return text.split('\n').map((l) => (l.length ? `> ${l}` : '>')).join('\n');
}

/** "See the image.", "See image 2.", "See images 1–3." or "See images 1, 3."; verb and noun: for recordings. */
export function imageReference(positions, total, verb = 'See', noun = 'image') {
  if (!positions.length) return '';
  if (total === 1) return `${verb} the ${noun}.`;
  if (positions.length === 1) return `${verb} ${noun} ${positions[0]}.`;
  const consecutive = positions.every((p, i) => i === 0 || p === positions[i - 1] + 1);
  return consecutive ? `${verb} ${noun}s ${positions[0]}${EN_DASH}${positions[positions.length - 1]}.` : `${verb} ${noun}s ${positions.join(', ')}.`;
}

/** A Note's images and recordings in submission order: its capture (when used), then its attachments. */
export function noteImages(note) {
  const out = [];
  if (noteUsesCapture(note)) out.push({ ...note.capture, id: note.capture.uuid, name: note.capture.name || 'selection.png', capture: true });
  for (const img of note.images || []) out.push(img);
  return out;
}

/**
 * Build the message of a resolved draft (see the module comment).
 * draft: { notes, prompt: { text } | null, images }
 */
export function buildMessage(draft) {
  const notes = (draft.notes || []).filter(Boolean);
  const general = ((draft.prompt && draft.prompt.text) || '').replace(/\s+$/, '');
  const standalone = draft.images || [];
  const images = [];
  const count = { image: 0, audio: 0 };
  /** Takes these into the message: their positions among its images, and among its recordings. */
  const take = (list) => {
    const at = { image: [], audio: [] };
    for (const x of list) { images.push(x); const kind = x.type === 'audio' ? 'audio' : 'image'; at[kind].push(count[kind] += 1); }
    return at;
  };
  const owned = notes.map((n) => take(noteImages(n)));
  const generalPositions = take(standalone);
  if (!notes.length && !general.trim()) return { text: null, images };
  const units = notes.length + (general.trim() || standalone.length ? 1 : 0);
  const reference = (at) => (units > 1 ? [imageReference(at.image, count.image), imageReference(at.audio, count.audio, 'Listen to', 'recording')].filter(Boolean).join(' ') : '');
  const sections = notes.map((note, i) => {
    const lines = [formatLocation(note)];
    const q = quoteBlock(noteQuote(note));
    if (q) lines.push(q);
    let text = lines.join('\n');
    const ref = reference(owned[i]);
    const comment = (note.comment || '').replace(/\s+$/, '');
    const tail = [ref, comment].filter(Boolean).join(' ');
    if (tail) text += `\n\n${tail}`;
    return text;
  });
  const ref = reference(generalPositions);
  const tail = [ref, general.trim() ? general : ''].filter(Boolean).join(' ');
  if (tail) sections.push(tail);
  return { text: sections.join(SECTION_BREAK), images };
}

/** Redact things that look like credentials from message details. */
export function redact(value) {
  const s = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return s
    .replace(/\b(sk-[A-Za-z0-9_-]{10,})/g, '[redacted]')
    .replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{10,}/gi, '$1[redacted]')
    .replace(/("(?:api[_-]?key|token|access_token|refresh_token|password|secret|authorization|cookie)"\s*:\s*)"[^"]*"/gi, '$1"[redacted]"');
}
