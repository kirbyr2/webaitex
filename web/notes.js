// Creating, locating and capturing PDF notes.
import { api } from './api.js';
import { getState, setState, subscribe } from './store.js';
import { keepLocal, knownAs } from './pictures.js';
import { t } from './i18n.js';
import { addNote, findNote, updateNote, activateTab, updateTab, tabKey, openNoteAgent, openPath, isOpen, toolActionDone, writeStore } from './actions.js';
import { onFileEdit, holdFile, releaseHold } from './edithistory.js';
import { loadDocument, renderRegion, renderPieces } from './pdf/pdf.js';
import { noteBounds, noteColor } from './pdf/PdfViewer.jsx';
import { locatePoint } from '../shared/texquote.js';
import { noteSourceQuote, isBeamerSource, frameAt } from '../shared/mathquote.js';
import { followEdit } from '../shared/notefollow.js';
import { uuid, noteQuoteAs, isMarkdownRect } from '../shared/draftmodel.js';
import { viewerApis, previewApis } from './panes.js';

async function reverse(repo, root, pt) {
  if (!pt) return null;
  try {
    const r = await api.post('/api/paper/reverse', { repo, root, page: pt.page, x: pt.x, y: pt.y });
    return r.found ? r : { error: r.reason };
  } catch (e) { return { error: e.message }; }
}

/**
 * Whether a paper is a Beamer document (its root's class is beamer): its
 * Notes quote only the PDF text or a screenshot (update29). Read once per
 * root and page load.
 */
const beamerRoots = new Map(); // repo\nroot -> Promise<boolean>
function isBeamerPaper(repo, root) {
  const k = `${repo}\n${root}`;
  if (!beamerRoots.has(k)) {
    beamerRoots.set(k, api.post('/api/paper/snippet', { repo, file: root, from: 1, to: 400, context: 0 })
      .then((sn) => isBeamerSource((sn.lines || []).join('\n')))
      .catch(() => { beamerRoots.delete(k); return false; }));
  }
  return beamerRoots.get(k);
}

/** Whether a source file belongs to this paper and to no other (update39): its Notes then need not name the PDF too. */
const onlyPaper = (repo, file, root) => api.post('/api/paper/of-source', { repo, file }).then((r) => r.roots.length === 1 && r.roots[0] === root).catch(() => false);

const STRUCTURAL = /^\s*(?:(?:\\(?:begin|end)\{(?!equation|align|gather|multline|flalign|eqnarray|displaymath|math)[^}]*\}(?:\[[^\]]*\])?|\\label\{[^}]*\})\s*)+(?:%.*)?$/;
const isStructural = (line) => STRUCTURAL.test(line);

/** Create a note from a PDF selection in a tab and attach its source location. */
export async function createNote(tab, info, { pdfUrl, version, pdfPath }, existingId) {
  const doc = tabKey(tab);
  const geometry = {
    kind: info.kind, page: info.page, rects: info.rects, point: info.point, rect: info.rect, parts: info.parts || null, pieces: info.pieces || null, skip: info.skip || null, quote: info.quote || '', pointLine: info.pointLine || null,
    pdfVersion: version, pdfUrl, pdfPath, tabId: tab.id, selection: info.selection,
    source: null, onePaper: false, sourceError: null, sourceWritable: false, texFragment: '', texSource: null, texRange: null, texPoint: null, quoteDefault: null, mapping: tab.type === 'paper',
  };
  const id = existingId || addNote(doc, geometry);
  if (!existingId) toolActionDone(tab.id); // a temporary tool did its one action
  if (existingId) {
    // An adjusted rectangle: the user's choice (quoteAs) stays; the old capture
    // no longer shows the region, and is taken again when a screenshot is sent.
    updateNote(id, { ...geometry, capture: null });
    setState({ activeNoteId: id, popupNoteId: id });
  }
  // A second resize can finish while the mapping request for the first is still running.
  const saveMapping = (patch) => {
    const note = findNote(id);
    if (note && note.rect === info.rect) updateNote(id, patch);
  };
  if (tab.type !== 'paper') {
    saveMapping({ mapping: false });
    // Standalone PDF and DjVu: a box without text sends a capture of exactly that box.
    await refreshCapture(id, info.rect);
    return id;
  }
  const repo = getState().repo.path;
  if (info.kind === 'text' || info.kind === 'rect') {
    if (await isBeamerPaper(repo, tab.root)) { await beamerNote(id, info, repo, tab.root, saveMapping); return id; }
  }
  const [a, b] = await Promise.all([reverse(repo, tab.root, info.startPoint), reverse(repo, tab.root, info.endPoint)]);
  let okA = a && a.found ? a : null;
  let okB = b && b.found ? b : null;
  if (info.samples && info.samples.length) {
    // A rectangle: use the lines of the text it contains, in the file most of it comes from.
    const hits = (await Promise.all(info.samples.map((p) => reverse(repo, tab.root, p)))).filter((r) => r && r.found);
    if (hits.length) {
      const count = new Map();
      for (const h of hits) count.set(h.file, (count.get(h.file) || 0) + 1);
      const file0 = [...count.entries()].sort((p, q) => q[1] - p[1])[0][0];
      let same = hits.filter((h) => h.file === file0);
      const lo = Math.min(...same.map((h) => h.line));
      const hi = Math.max(...same.map((h) => h.line));
      // Inside a display SyncTeX reports neighbouring lines too. Keep the
      // lines whose typeset boxes (forward search) actually meet the box.
      if (hi - lo <= 60) {
        const parts = info.parts || [{ ...info.rect, page: info.page }];
        const meets = await Promise.all(Array.from({ length: hi - lo + 1 }, (_, i) => lo + i).map(async (line) => {
          try {
            const f = await api.post('/api/paper/forward', { repo, root: tab.root, file: file0, line, column: 0 });
            return (f.results || []).some((x) => parts.some((r) => x.page === r.page && x.v > r.y + 1 && x.v - x.H < r.y + r.h - 1 && x.h < r.x + r.w && x.h + x.W > r.x)) ? line : null;
          } catch { return null; }
        }));
        const lines = meets.filter((x) => x != null);
        if (lines.length) {
          same = [{ ...same[0], line: Math.min(...lines) }, { ...same[0], line: Math.max(...lines) }];
        } else {
          try {
            const sn = await api.post('/api/paper/snippet', { repo, file: file0, from: lo, to: hi, context: 0 });
            const content = same.filter((h) => !isStructural(sn.lines[h.line - sn.from] || ''));
            if (content.length) same = content;
          } catch { /* keep every hit */ }
        }
      }
      okA = same.reduce((m, h) => (h.line < m.line ? h : m));
      okB = same.reduce((m, h) => (h.line > m.line ? h : m));
    }
  }
  if (!okA && !okB) {
    saveMapping({ mapping: false, sourceError: t('Source location unavailable ({r}). The page and extracted text are kept; inline source editing is disabled.', { r: (a && a.error) || (b && b.error) || t('no SyncTeX match') }) });
    await refreshCapture(id, info.rect);
    return id;
  }
  let file; let startLine; let endLine; let writable;
  if (okA && okB && okA.file === okB.file) {
    file = okA.file; startLine = Math.min(okA.line, okB.line); endLine = Math.max(okA.line, okB.line); writable = okA.writable;
  } else {
    const o = okA || okB;
    file = o.file; startLine = o.line; endLine = o.line; writable = o.writable;
  }
  // (Far apart on one page, one of the two is wrong; over several pages, or with a figure's code between them, they may be.)
  if (!info.pieces && endLine - startLine > 60) endLine = startLine;
  const patch = { mapping: false, source: { file, startLine, endLine }, sourceWritable: writable, texSource: null, texRange: null };
  if (info.kind === 'rect' || info.kind === 'text') {
    // The quotation is the TeX source of the selected words (shared/texquote.js);
    // displayed math is quoted as Code only when exactly the selection is found
    // (shared/mathquote.js, update28).
    try {
      const sn = await api.post('/api/paper/snippet', { repo, file, from: startLine, to: endLine, context: 1e7 });
      const q = noteSourceQuote({ file, lines: sn.lines, base: sn.from, from: startLine, to: endLine, quote: info.quote || '', rect: info.kind === 'rect' });
      if (q) {
        patch.texSource = q.texSource;
        patch.source = { file, startLine: q.startLine, endLine: q.endLine };
        patch.quoteDefault = q.quoteDefault === 'pdf' ? 'pdf' : null;
      }
    } catch { /* keep the PDF text */ }
  }
  patch.onePaper = await onlyPaper(repo, file, tab.root);
  if (info.kind === 'point') {
    // The click's place in the source: the text before and after it meeting at exactly one place (Code).
    try {
      const sn = await api.post('/api/paper/snippet', { repo, file, from: Math.max(1, startLine - 1), to: endLine + 1, context: 0 });
      const p = locatePoint({ lines: sn.lines, base: sn.from, from: startLine, to: endLine, quote: info.quote || '' });
      if (p) {
        patch.texPoint = { file, line: p.line, column: p.column, text: p.text };
        patch.source = { file, startLine: p.line, endLine: p.line };
      }
    } catch { /* PDF text only */ }
  }
  saveMapping(patch);
  await refreshCapture(id, info.rect);
  return id;
}

/**
 * A text or rectangle Note on a Beamer slide (update29): PDF or Screenshot
 * only, no source quote. SyncTeX still names the slide's frame, whose lines
 * (\begin{frame} to \end{frame}) go into the message's location with the
 * page; a [fragile] frame, which SyncTeX places in the build's .vrb file,
 * has the page only.
 */
async function beamerNote(id, info, repo, root, saveMapping) {
  const patch = { mapping: false, beamer: true, quoteDefault: 'pdf', source: null, texSource: null, texRange: null, sourceError: null };
  try {
    const pts = [info.startPoint, info.endPoint, ...(info.samples || [])].filter(Boolean);
    const hits = (await Promise.all(pts.slice(0, 6).map((p) => reverse(repo, root, p)))).filter((r) => r && r.found && !/\.vrb$/i.test(r.file));
    const hit = hits[0];
    if (hit) {
      const sn = await api.post('/api/paper/snippet', { repo, file: hit.file, from: hit.line, to: hit.line, context: 1e7 });
      const fr = frameAt(sn.lines, sn.from, hit.line, hit.line);
      if (fr) { patch.frame = { file: hit.file, startLine: fr.from, endLine: fr.to }; patch.onePaper = await onlyPaper(repo, hit.file, root); }
    }
  } catch { /* the page only */ }
  saveMapping(patch);
  await refreshCapture(id, info.rect);
}

// ---------------------------------------------------------------------------
// Notes follow the code they quote (0.4.0 §7). A Note keeps where its quote
// is, not a copy that goes stale: each change of a file's text the page makes
// or learns of (the TeX editor, a Note's quote editor, an agent; see
// edithistory.js onFileEdit) moves the quote, its lines and a point Note's
// place. Text typed at either end of a quote belongs to it. A quote deleted
// whole leaves a point Note there ("(The quoted text was deleted)"). A change
// within the quote marks the Note edited; once its paper is rebuilt after that
// (applyPaperStatus), its box is gone from the PDF and it sends Code only.

const paperVersion = (n, s) => {
  const root = typeof n.doc === 'string' && n.doc.startsWith('paper:') ? n.doc.slice(6) : null;
  const st = root && (s.paperStatus || {})[root];
  return st && st.version != null ? st.version : null;
};

/** Notes follow every edit of the files they quote; holds those files' documents while Notes quote them. Call once. */
export function followNoteSources() {
  onFileEdit(({ repo, path, changes, startDoc, doc }) => {
    const s = getState();
    if (!s.repo || s.repo.path !== repo) return;
    const els = (s.draftStore && s.draftStore.elements) || {};
    const patches = {};
    for (const [id, el] of Object.entries(els)) {
      if (el.type !== 'note') continue;
      const p = followEdit(el, path, changes, startDoc, doc, paperVersion(el, s));
      if (p) patches[id] = p;
    }
    if (!Object.keys(patches).length) return;
    writeStore((st) => {
      const elements = { ...st.elements };
      for (const [id, p] of Object.entries(patches)) if (elements[id]) elements[id] = { ...elements[id], ...p };
      return { ...st, elements };
    });
  });
  // Agents' edits of a quoted file are followed while no tab shows it too.
  let held = new Map(); // key → { repo, path }
  const sync = () => {
    const s = getState();
    const repo = s.repo && !s.repo.directoryOnly ? s.repo.path : null;
    const want = new Map();
    for (const el of Object.values((s.draftStore && s.draftStore.elements) || {})) {
      if (!repo || el.type !== 'note') continue;
      const file = (el.texSource && el.texSource.file) || (el.kind === 'point' && el.texPoint && el.texPoint.file);
      if (file) want.set(`${repo}\n${file}`, { repo, path: file });
    }
    for (const [k, f] of held) if (!want.has(k)) releaseHold(f.repo, f.path, 'notes');
    for (const [k, f] of want) if (!held.has(k)) holdFile(f.repo, f.path, 'notes');
    held = want;
  };
  let lastStore = null;
  let lastRepo = null;
  subscribe(() => {
    const s = getState();
    if (s.draftStore === lastStore && s.repo === lastRepo) return;
    lastStore = s.draftStore;
    lastRepo = s.repo;
    sync();
  });
  sync();
}

/** Capture a Note's region and store it as an attachment original: { uuid, mime, ext } or null. */
export async function captureNote(note) {
  const md = isMarkdownRect(note);
  const r = getState().repo;
  if (!r) return null;
  const dataUrl = md ? await markdownScreenshot(note) : await screenshotNote(note);
  if (!dataUrl) return null;
  const blob = await (await fetch(dataUrl)).blob();
  const id = uuid();
  const { sha } = await api.attachment({ repo: r.path, directoryOnly: r.directoryOnly ? 'true' : '', id, mime: 'image/png' }, blob);
  keepLocal(id, blob);
  knownAs(id, sha);
  return { uuid: id, sha, mime: 'image/png', ext: 'png', name: md ? 'preview-selection.png' : `page-${note.page}-selection.png` };
}

/** A Markdown preview's box as rendered (update25), from the open preview of its document; null when none is open. */
async function markdownScreenshot(note) {
  const s = getState();
  const tab = s.tabs.find((x) => x.id === note.tabId && tabKey(x) === note.doc) || s.tabs.find((x) => tabKey(x) === note.doc);
  const api = tab && previewApis.get(tab.id)?.current;
  return api && api.capture ? api.capture(note) : null;
}

/**
 * Keep a Note's capture current: when it sends a screenshot (chosen, or the
 * default for a region with no text), capture the region if it has no
 * capture yet. `rect`: the geometry the capture belongs to (a later
 * adjustment wins).
 */
export async function refreshCapture(id, rect) {
  const note = findNote(id);
  if (!note || (note.origin === 'source' && !isMarkdownRect(note))) return;
  if (noteQuoteAs(note) !== 'screenshot' || (note.capture && note.capture.uuid)) return;
  try {
    const cap = await captureNote(note);
    const now = findNote(id);
    if (!now || (rect && (now.rect || (now.preview && now.preview.rect)) !== rect) || !cap) return;
    updateNote(id, { capture: cap });
  } catch { /* sent as text until captured */ }
}

/** Anchor a note directly to the editor buffer, including uncompiled source. */
export function createSourceNote(tab, file, info, writable) {
  const { kind, quote, ...range } = info;
  openNoteAgent();
  const id = addNote(tabKey(tab), {
    origin: 'source', kind, quote, tabId: tab.id,
    source: { file, ...range }, sourceWritable: writable,
  });
  toolActionDone(tab.id);
  return id;
}

/** Open the document of a Note's tab key (paper:root, pdf:path, md:path, …) in a tab. */
export async function openNoteDocument(doc) {
  const i = doc ? doc.indexOf(':') : -1;
  if (i < 0) return null;
  const type = doc.slice(0, i);
  const rel = doc.slice(i + 1);
  if (type === 'paper') return openPath(rel, { view: 'pdf' });
  return openPath(rel);
}

/**
 * Jump to a Note's passage: activate the tab of its document (reopening the
 * document when its tab was closed) and show the annotation. The selected
 * draft stays selected. keepFocus keeps keyboard focus where it is.
 */
export async function locateNote(note, { keepFocus = false } = {}) {
  const focused = document.activeElement;
  setState({ activeNoteId: note.id });
  let s = getState();
  let tab = s.tabs.find((x) => x.id === note.tabId && (!note.doc || tabKey(x) === note.doc)) || (note.doc ? s.tabs.find((x) => tabKey(x) === note.doc) : null);
  if (!tab && note.doc) {
    const { repo } = s;
    await openNoteDocument(note.doc);
    if (!isOpen(repo)) return;
    s = getState();
    tab = s.tabs.find((x) => tabKey(x) === note.doc);
  }
  if (!tab) return;
  if (tab.id !== s.activeTabId) activateTab(tab.id);
  tab = getState().tabs.find((x) => x.id === tab.id) || tab;
  setState({ popupNoteId: note.id, activeNoteId: note.id });
  if (note.origin === 'source' && note.source) {
    const { file, startLine, startColumn } = note.source;
    const patch = { reveal: { file, line: startLine, column: startColumn, at: Date.now(), flash: false } };
    if (tab.type === 'paper') { patch.texFile = file; patch.view = tab.view === 'pdf' ? 'split' : tab.view; }
    // A preview Note: the preview scrolls to its annotation (the source follows the line).
    if (note.preview && (tab.type === 'markdown' || tab.type === 'html')) patch.previewReveal = { noteId: note.id, line: startLine, flash: false, at: Date.now() };
    updateTab(tab.id, patch);
    if (keepFocus && focused) setTimeout(() => focused.focus && focused.focus(), 0);
    return;
  }
  const b = noteBounds(note);
  const patch = { scrollRequest: { page: note.page, y: b ? b.y : null, x: b ? b.x : null, at: Date.now() }, flashNote: { id: note.id, at: Date.now() } };
  if (tab.type === 'paper' && tab.view === 'tex') patch.view = 'split';
  if (tab.changesOpen) patch.changesOpen = false;
  updateTab(tab.id, patch);
  if (keepFocus && focused) setTimeout(() => focused.focus && focused.focus(), 0);
}

export async function screenshotNote(note) {
  const b = noteBounds(note);
  if (!b || !note.pdfUrl) return null;
  if (/\.djvu?$/i.test(note.pdfPath || '')) {
    const { djvuRegion } = await import('./djvu/engine.js');
    return djvuRegion(note.pdfUrl, note.page, note.kind === 'rect' ? note.rect : { x: Math.max(0, b.x - 4), y: Math.max(0, b.y - 4), w: b.w + 8, h: b.h + 8 });
  }
  const pad = 4;
  const doc = await loadDocument(note.pdfUrl);
  if (note.pieces) return renderPieces(doc, note.pieces, note.skip, SHOT_SCALE, pad);
  const page = await doc.getPage(note.page);
  const [, , w, h] = page.view;
  const rect = { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), w: Math.min(w, b.w + pad * 2), h: Math.min(h, b.h + pad * 2) };
  if (note.kind === 'point') return pointScreenshot(note, doc, w, h);
  return renderRegion(doc, note.page, rect, 2.5);
}

const SHOT_SCALE = 2.5;
/**
 * A point Note's screenshot: the text line at the click across its column
 * (pointLine, found when the Note was made), with a bar in the Note's colour
 * at the click, the height of the line, drawn onto the image.
 */
async function pointScreenshot(note, doc, pageW, pageH) {
  const pad = 4;
  const pt = note.point;
  const lh = (pt && pt.h) || 12;
  const line = note.pointLine || { x: pt.x - 120, y: pt.y - lh / 2, w: 240, h: lh };
  const x = Math.max(0, line.x - pad);
  const y = Math.max(0, line.y - pad);
  const rect = { x, y, w: Math.min(pageW - x, line.w + pad * 2), h: Math.min(pageH - y, line.h + pad * 2) };
  const url = await renderRegion(doc, note.page, rect, SHOT_SCALE);
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext('2d');
  ctx.drawImage(img, 0, 0);
  ctx.fillStyle = noteColor(note.num || 1);
  const bw = Math.max(2, Math.round(SHOT_SCALE));
  const top = (pt.y - lh / 2 - rect.y) * SHOT_SCALE;
  ctx.fillRect(Math.round((pt.x - rect.x) * SHOT_SCALE - bw / 2), Math.round(top), bw, Math.round(lh * SHOT_SCALE));
  return canvas.toDataURL('image/png');
}

/**
 * After deleting a text note with ×, give the reader back the selection the
 * note was made from so it can be copied. The restored selection does not
 * create a note: notes are only made on pointer release in the viewer.
 */
export function restoreNoteSelection(note, { root, resolve } = {}) {
  if (!note || note.kind !== 'text') return false;
  if (note.preview && note.preview.sel && root && resolve) {
    const r = resolve(root, note.preview.sel);
    if (!r) return false;
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    return true;
  }
  if (!note.selection) return false;
  const api0 = viewerApis.get(note.tabId);
  if (!api0 || !api0.current) return false;
  api0.current.restoreSelection(note.selection);
  return true;
}
