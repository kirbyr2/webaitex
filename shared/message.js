// The outgoing message of a draft, shared by the browser (Send preview) and
// the server (what the agent receives).
//
// buildMessage(draft) takes a resolved draft (shared/draftmodel.js
// resolveDraft) and returns { text, images }:
//   - text: the Markdown body, or null when the draft holds only standalone
//     images (then no text block is sent at all);
//   - images: the images in submission order ({ id, mime, name, ext, … }).
// The body has one section per Note (its location, quotation and comment),
// then the general prompt; adjacent sections are separated by a thematic
// break. Images are referenced from the section that owns them ("See the
// image.", "See image 2.", "See images 1–3.") by their submission position;
// Note numbers, labels and image names are not part of the message.
//
// Chat units: a unit is one input box (a document Note, an agent-reply Note or
// the general prompt) with all its captures and image attachments; the
// general prompt's images belong to it, and an entirely empty general prompt
// (no text, no images) is no unit. When the message holds exactly one unit,
// that unit owns every image sent, so no image reference is generated;
// otherwise each unit references its images to show which are its own.

import { noteUsesCapture, noteQuoteAs } from './draftmodel.js';
import { sentText, sentLines } from './texquote.js';

export const EN_DASH = '–';
export const SECTION_BREAK = '\n\n---\n\n';

/** The location line of a Note: file:line(s), a PDF page, or its agent reply. */
export function formatLocation(note) {
  if (note.reply && note.reply.ref) return note.reply.ref;
  // A PDF Note quoting the TeX source: the lines of the part that is sent.
  const sent = note.texSource && note.source && note.source.file ? sentLines(note) : null;
  const s = sent ? { file: note.source.file, ...sent } : note.source;
  if (s && s.file && s.startLine) {
    const end = s.endLine && s.endLine !== s.startLine ? `${EN_DASH}${s.endLine}` : '';
    return `${s.file}:${s.startLine}${end}`;
  }
  const pdf = note.pdfPath || 'document.pdf';
  const page = `${pdf}#page=${note.page || 1}`;
  // A Note on a Beamer slide (update29): the page, and the lines of the slide's frame in the source.
  const f = note.beamer && note.frame;
  if (f && f.file && f.startLine) return `${page} (frame ${f.file}:${f.startLine}${f.endLine && f.endLine !== f.startLine ? `${EN_DASH}${f.endLine}` : ''})`;
  return page;
}

const LOCATION = /^(.+\.[A-Za-z][A-Za-z0-9]{0,7}):(\d+)(?:[-\u2013](\d+))?$/;
/**
 * What a Note's first line names: { file, start, end, pdf } (a source file
 * with its lines, a PDF, or both), or null when the line is no location.
 * Read from its link targets, or from the plain text of earlier messages.
 */
export function noteSource(line) {
  const l = String(line || '').trim();
  const targets = [...l.matchAll(/\[(?:\\.|[^\]\\])*\]\((?:<([^<>\n]+)>|([^)\s]+))\)/g)];
  let parts;
  if (targets.length) {
    if (l.replace(/\[(?:\\.|[^\]\\])*\]\((?:<[^<>\n]+>|[^)\s]+)\)/g, '').replace(/[\s\u00b7]/g, '')) return null;
    parts = targets.map((m) => m[1] || m[2]);
  } else {
    const frame = /^(.+#page=\d+) \(frame (.+)\)$/.exec(l);
    parts = frame ? [frame[1], frame[2]] : [l];
  }
  const out = { file: null, start: 0, end: 0, pdf: null };
  for (const p of parts) {
    const pdf = /^(.+\.pdf)#page=\d+$/i.exec(p);
    const src = LOCATION.exec(p);
    if (pdf) out.pdf = pdf[1];
    else if (src && !out.file) { out.file = src[1]; out.start = Number(src[2]); out.end = Number(src[3] || src[2]); } else return null;
  }
  return out.file || out.pdf ? out : null;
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

/** "See the image.", "See image 2.", "See images 1–3." or "See images 1, 3." */
export function imageReference(positions, total) {
  if (!positions.length) return '';
  if (total === 1) return 'See the image.';
  if (positions.length === 1) return `See image ${positions[0]}.`;
  const consecutive = positions.every((p, i) => i === 0 || p === positions[i - 1] + 1);
  return consecutive ? `See images ${positions[0]}${EN_DASH}${positions[positions.length - 1]}.` : `See images ${positions.join(', ')}.`;
}

/** A Note's images in submission order: its capture (when used), then its attachments. */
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
  const owned = notes.map((n) => noteImages(n).map((img) => { images.push(img); return images.length; }));
  const generalPositions = standalone.map((img) => { images.push(img); return images.length; });
  const total = images.length;
  if (!notes.length && !general.trim()) return { text: null, images };
  const units = notes.length + (general.trim() || standalone.length ? 1 : 0);
  const reference = (positions) => (units > 1 ? imageReference(positions, total) : '');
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
