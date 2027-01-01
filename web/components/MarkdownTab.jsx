// Markdown files: Source, Preview and Split, like TeX / PDF / Split for papers.
//
// The preview is rendered directly from the source (no build) with source line
// ranges on every block, which notes, navigation in both directions and
// synchronised scrolling use. Preview tools follow the PDF: Normal selection,
// Text cursor (quote / insertion point) and Rectangle (region / insertion point).
import { useMidKept } from '../midpos.js';
import { openSourceCompare } from './CompareTab.jsx';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { loadText } from '../doccache.js';
import { useStore, setState, getState } from '../store.js';
import { t, uiLocale } from '../i18n.js';
import { updateTab, openPath, openIndependentPreview, updateNote, getDraft, markMarkdownSeen } from '../actions.js';
import { noteKey } from '../notekeys.js';
import { ReturnButton } from './ReturnButton.jsx';
import { BackToTop } from './BackToTop.jsx';
import { useReturn, getReturn, setReturn, useSwapper } from '../returnpos.js';
import { sourcePlace, toSourcePlace } from '../sourceplace.js';
import { SourceReturn } from './SourceReturn.jsx';
import { useDocRail } from './DocRail.jsx';
import { askPeek, closePeek, openPeek } from '../peek.js';
import { wholeReading } from '../peekread.js';
import { dropIds, fewBlocks, quietCopy } from '../peekpaper.js';
import { editorApis, previewApis } from '../panes.js';
import { renderMarkdownDocument, resolveRelative, toggleTaskAt } from '../mdrender.js';
import { rectangleHandle, dragRectangle } from '../pdf/rectangle.js';
import { noteColor } from '../pdf/PdfViewer.jsx';
import { createSourceNote, locateNote, restoreNoteSelection, refreshCapture } from '../notes.js';
import { buildMarkdownQuote, sourceBlock } from '../../shared/mdquote.js';
import { sentRange } from '../../shared/texquote.js';
import { isMarkdownRect, isMarkdownText } from '../../shared/draftmodel.js';
import { diagramPlace, lineStart, selectionSource, shownLines, shownRange, shownText } from '../mdmap.js';
import { captureRegion } from '../domshot.js';
import { DRAWN, aroundDrawn, diagramSource, drawingOf } from '../diagramblock.js';
import { TextFilePane, flushPendingSaves } from './TextFilePane.jsx';
import { useEditHistory, editFile, onFileEdit } from '../edithistory.js';
import { usePreviewGestures, usePopupDismissOnPress, selectFromLink } from '../gestures.js';
import { quoteInRect, textBetween, lettersBefore } from '../rectquote.js';
import { copyMathSource } from '../math.js';
import { texRefOf, openTexRef } from '../filerefs.js';
import { NoteEditor } from './NoteEditor.jsx';
import { Toolbar, SplitBody } from './DocToolbar.jsx';
import { DocFind } from './DocFind.jsx';
import { lastZone } from '../focuszone.js';
import { toggleElementSelection } from '../drafts.js';
import { NoteMarks, sourceNotesOf } from './NoteMarks.jsx';
import { markerOffsets } from '../notemarks.js';
import { MarkBubbles, bubbleSize, useMarkState, useTextMarks } from './DocMarks.jsx';
import { foundInPreview } from '../docmarks.js';
import { wordsInMarkdown } from '../markfind.js';
import { isMac } from '../prefs.js';
import { captureBlock, blockScrollTop, explicitNavigation, backToTopOffered, handledRequests, doneRequest } from '../readpos.js';
import { agentName } from '../agentnames.js';
import { NotePopup } from './NotePopup.jsx';
import { useNoTouchPan } from '../touchpan.js';
import { usePageZoom } from '../pagezoom.js';
import { anchorContent, anchoredRect, sameContent, nodePath, resolvePath } from '../rectanchor.js';
import { PageZoomBadge } from './PageZoomBadge.jsx';

const BASE_FONT = 15;
// In the page but not of the document: marks, popups, copy buttons, hidden math.
const NOT_CONTENT = '.md-marker, .note-popup, .md-overlay, .katex-mathml, .code-corner, .code-copy, .code-wrap, .md-anchor-preview, diagram-view';

/** Leaf blocks: elements with a source range and no nested block. */
function leafBlocks(root) {
  return [...root.querySelectorAll('[data-line]')].filter((el) => !el.querySelector('[data-line]'));
}
const range = (el) => ({ start: Number(el.dataset.line), end: Number(el.dataset.lineEnd || el.dataset.line) });

function domRange(root, sel) {
  if (!sel || !sel.start || !sel.end) return null;
  const a = resolvePath(root, sel.start.path);
  const b = resolvePath(root, sel.end.path);
  if (!a || !b) return null;
  try {
    const r = document.createRange();
    r.setStart(a, Math.min(sel.start.offset, a.length ?? a.childNodes.length));
    r.setEnd(b, Math.min(sel.end.offset, b.length ?? b.childNodes.length));
    return aroundDrawn(r);
  } catch { return null; }
}

export function MarkdownPreview({ tab, text, onUserScroll, bar = null }) {
  const repo = useStore((s) => s.repo);
  const notes = useStore((s) => getDraft(s).notes) || [];
  const activeId = useStore((s) => s.activeNoteId);
  const popupId = useStore((s) => s.popupNoteId);
  const scrollRef = useRef();
  const docRef = useRef();
  const pageRef = useRef();
  const frameRef = useRef(); // the page's place in the scroller, at its size on screen (pagezoom.js)
  const widthRef = useRef(); // as wide as the page is by itself
  const start = useRef(null);
  const programmatic = useRef(0);
  const [drag, setDrag] = useState(null);
  const [geom, setGeom] = useState(null);
  const [others, setOthers] = useState([]); // [{ note, box }]: the other Notes of this file (update29)
  const [flash, setFlash] = useState(null);
  // The return position (per tab, see returnpos.js): { top } before the last internal-link jump, and its button; a place in the source alone needs the source beside it.
  const saved = useReturn(tab.id);
  const returnButton = saved && (saved.pos.top != null || (tab.view === 'split' && saved.pos.source)) ? saved.button : null;
  const swapRef = useRef(null);
  swapRef.current = () => {
    const r = getReturn(tab.id);
    const el = scrollRef.current;
    if (!r || !el || !el.offsetParent) return false;
    const cur = page.place();
    programmatic.current = performance.now() + 300;
    if (r.pos.top != null) page.goTo(r.pos); // (a place left in the source alone has none)
    const src = tab.view === 'preview' ? null : sourcePlace(tab.id);
    if (src && r.pos.source) toSourcePlace(tab.id, r.pos.source);
    setReturn(tab.id, { ...cur, ...(src ? { source: src } : {}) }, { swapped: true });
    return true;
  };
  useSwapper(tab.id, swapRef);
  // Two factors: the text size breaks the lines anew, the page zoom draws the page larger (update39).
  // `zoom`, both: from the content coordinates Notes are kept in to pixels on screen.
  const textZoom = tab.mdZoom || 1;
  const page = usePageZoom({ tab, scrollRef, frameRef, fit: () => fitRef.current(), onScrolled: () => { programmatic.current = performance.now() + 250; restore.current.user = true; }, onPinch: () => { start.current = null; setDrag(null); } });
  const zoom = textZoom * page.k;
  const tool = tab.tool || 'normal';
  useNoTouchPan(scrollRef, tool === 'rect');
  const texVersion = useStore((s) => s.texDisplayVersion); // the papers' macros and numbers (update35)
  const html = useMemo(() => renderMarkdownDocument(text || '', {
    resolveImage: (u) => {
      if (!u) return '';
      if (/^https?:\/\//i.test(u)) return u;
      const rel = u.startsWith('/') ? u : resolveRelative(tab.path, decodeURI(u));
      if (rel == null) return '';
      return tab.source ? tab.source.raw(rel) : api.rawUrl({ repo: repo.path, path: rel });
    },
  }), [text, tab.path, repo && repo.path, texVersion]);

  // Task-list checkboxes: clickable in a writable file (not read-only, not a
  // guest's view); a click writes the tick into that item's source line.
  const history = useEditHistory(tab);
  const canTick = !tab.readOnly && !tab.guest && !tab.source && !!history.writable;
  // A Note's quote can be edited in place only in a file this page may write (update25).
  const writable = canTick;
  useLayoutEffect(() => {
    const d = docRef.current;
    if (!d) return;
    for (const b of d.querySelectorAll('input.md-task')) {
      b.disabled = !canTick;
      if (canTick) b.removeAttribute('title'); else b.title = t('Read-only');
    }
  }, [html, canTick]);
  const toggleTask = async (box) => {
    const li = box.closest('li[data-line]');
    if (!li || !canTick) return;
    const line = Number(li.dataset.line);
    const ok = await editFile(repo.path, tab.path, (src) => toggleTaskAt(src, line)).catch(() => false);
    if (ok) await flushPendingSaves(tab.path);
    else box.checked = !box.checked; // nothing was written: back as it was
  };
  const numbered = notes.map((n, i) => ({ ...n, num: i + 1 }));
  const active = numbered.find((n) => n.id === activeId && n.origin === 'source' && n.source?.file === tab.path) || null;

  const toContent = (clientX, clientY) => {
    const r = docRef.current.getBoundingClientRect();
    return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom };
  };
  const contentSize = () => ({ w: docRef.current.offsetWidth / textZoom, h: docRef.current.offsetHeight / textZoom });
  // The page's own size; a change moves what is on it (images loading, another width).
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [drawings, setDrawings] = useState(0); // counts the diagrams drawn or turned to their source
  const fitFrame = () => {
    const f = frameRef.current; const p = pageRef.current;
    if (!f || !p) return;
    if (page.k === 1) { f.style.cssText = ''; p.style.cssText = ''; }
    else {
      const w = widthRef.current.getBoundingClientRect().width;
      p.style.cssText = `width:${w}px;transform:scale(${page.k})`;
      f.style.cssText = `max-width:none;width:${w * page.k}px;height:${p.offsetHeight * page.k}px`;
    }
    const w = docRef.current.offsetWidth; const h = docRef.current.offsetHeight;
    setSize((s) => (s.w === w && s.h === h ? s : { w, h }));
  };
  const fitRef = useRef(fitFrame);
  fitRef.current = fitFrame;
  useLayoutEffect(() => { fitFrame(); }, [page.k, textZoom, html]);
  useEffect(() => {
    const ro = new ResizeObserver(() => fitRef.current());
    ro.observe(pageRef.current);
    ro.observe(widthRef.current);
    return () => ro.disconnect();
  }, []);

  // A rectangle Note's box in this layout: as drawn, or around the same content when the lines break elsewhere now.
  const layout = () => ({ z: textZoom, w: docRef.current.offsetWidth });
  const boxes = useRef(new Map()); // Note id → its box as shown last
  const rectOf = (n) => {
    const { rect, anchor } = n.preview;
    if (!anchor || (anchor.at.z === textZoom && Math.abs(anchor.at.w - docRef.current.offsetWidth) < 1)) return rect;
    const b = anchoredRect(docRef.current, anchor, { scale: zoom });
    if (!b) return rect;
    const a = toContent(b.x, b.y); const max = contentSize();
    const x = Math.max(0, a.x); const y = Math.max(0, a.y);
    return { x, y, w: Math.min(max.w, a.x + b.w / zoom) - x, h: Math.min(max.h, a.y + b.h / zoom) - y };
  };
  const toClient = (rect) => { const o = docRef.current.getBoundingClientRect(); return { x: o.left + rect.x * zoom, y: o.top + rect.y * zoom, w: rect.w * zoom, h: rect.h * zoom }; };
  const anchorOf = (rect) => { const a = anchorContent(docRef.current, toClient(rect), { scale: zoom, skip: (el) => !!el.closest(NOT_CONTENT) }); return a && { ...a, at: layout() }; };
  // An insertion point's caret: at its character, wherever that is now.
  const caretBox = (node, offset) => {
    const r = document.createRange();
    r.setStart(node, offset); r.setEnd(node, offset);
    const b = r.getClientRects()[0] || node.parentElement.closest('[data-line]').getBoundingClientRect();
    const o = docRef.current.getBoundingClientRect();
    return { x: (b.left - o.left) / zoom, y: (b.top - o.top) / zoom, h: Math.max(12, b.height / zoom) };
  };
  const blockAt = (clientX, clientY) => {
    let best = null;
    for (const el of leafBlocks(docRef.current)) {
      const r = el.getBoundingClientRect();
      if (clientY >= r.top && clientY <= r.bottom) {
        if (!best || r.height < best.r.height) best = { el, r };
      }
    }
    if (best) return best.el;
    let near = null;
    for (const el of leafBlocks(docRef.current)) {
      const r = el.getBoundingClientRect();
      const d = clientY < r.top ? r.top - clientY : clientY - r.bottom;
      if (!near || d < near.d) near = { el, d };
    }
    return near && near.el;
  };

  // Geometry of a Note in client-independent content coordinates: { box, range }.
  /** [a, b) of a Markdown Note's stored source, as the preview shows it: a Range, or null. */
  const quoteRange = (n, [a, b]) => {
    const at = lineStart(text || '', n.texSource.line);
    return (text || '').startsWith(n.texSource.text, at) ? shownRange(docRef.current, text, at + a, at + b) : null;
  };
  /** What follows a move of a text Note's handles (or Reset): the text shown there. */
  const rangePatch = (n, next) => { const r = isMarkdownText(n) && docRef.current && quoteRange(n, next); return r ? { quote: shownText(docRef.current, r) } : {}; };
  const noteGeom = (n) => {
    const p = n.preview;
    let box = null;
    let r = null;
    let first = null;
    if (p && p.sel) {
      const boxOf = (x) => {
        const b = x.getBoundingClientRect();
        const o = docRef.current.getBoundingClientRect();
        return { x: (b.left - o.left) / zoom, y: (b.top - o.top) / zoom, w: b.width / zoom, h: b.height / zoom };
      };
      // The part of the source that is sent, as the preview shows it now (update39); else the selection it was made from.
      const all = isMarkdownText(n) && n.texSource ? [n.texSource.qs, n.texSource.qe] : null;
      if (all) { r = quoteRange(n, sentRange(n)); first = n.texRange && quoteRange(n, all); }
      r = r || domRange(docRef.current, p.sel);
      if (r) box = boxOf(r);
      first = first && boxOf(first);
    }
    if (p && p.rect) { box = rectOf(n); boxes.current.set(n.id, box); }
    if (p && p.caret) {
      const node = p.caret.at && resolvePath(docRef.current, p.caret.at.path);
      const c = node && node.nodeType === 3 && node.length >= p.caret.at.offset ? caretBox(node, p.caret.at.offset) : p.caret;
      box = { x: c.x - 1, y: c.y, w: 2, h: c.h };
    }
    if (!box && n.source) {
      // Notes written in the source pane: mark the blocks of their lines.
      const els = leafBlocks(docRef.current).filter((el) => { const g = range(el); return g.end >= n.source.startLine && g.start <= n.source.endLine; });
      if (els.length) {
        const o = docRef.current.getBoundingClientRect();
        const rs = els.map((el) => el.getBoundingClientRect());
        const top = Math.min(...rs.map((x) => x.top)); const bottom = Math.max(...rs.map((x) => x.bottom));
        box = { x: 0, y: (top - o.top) / zoom - 2, w: docRef.current.offsetWidth / textZoom, h: (bottom - top) / zoom + 4, lines: true };
      }
    }
    // first: the popup's place, which a handle doesn't move.
    return { box, first: first || box, range: r };
  };
  // The preview changed under its boxes (an edit, update25): each box's Preview text is read again,
  // and a screenshot no longer showing it is dropped (taken again when it is sent).
  const shownHtml = useRef(html);
  useLayoutEffect(() => {
    if (shownHtml.current === html || !docRef.current) return;
    shownHtml.current = html;
    for (const n of numbered) {
      if (n.doc !== `md:${tab.path}`) continue;
      if (isMarkdownText(n) && n.texSource) { const { quote } = rangePatch(n, sentRange(n)); if (quote && quote !== n.quote) updateNote(n.id, { quote }); }
      if (!isMarkdownRect(n)) continue;
      // (Where it was shown until now: its content is found anew.)
      const rect = boxes.current.get(n.id) || n.preview.rect;
      const box = boxContent(rect);
      const quote = box ? box.quote : '';
      const anchor = anchorOf(rect);
      const patch = quote !== (n.quote || '') ? { quote, capture: null } : {};
      if (!sameContent(anchor, n.preview.anchor)) patch.preview = { ...n.preview, rect, anchor };
      if (Object.keys(patch).length) updateNote(n.id, patch);
    }
  }, [html]);
  // Every Note of this file (update29): the current one as before, the others lighter.
  const fileNotes = numbered.filter((n) => n.origin === 'source' && n.source?.file === tab.path);
  const marksKey = JSON.stringify([activeId, fileNotes.map((n) => [n.id, n.num, n.preview, n.source && n.source.startLine, n.source && n.source.endLine, n.texRange, n.texSource && [n.texSource.line, n.texSource.qs, n.texSource.qe]])]);
  useLayoutEffect(() => {
    const hl = window.CSS && CSS.highlights && window.Highlight ? CSS.highlights : null;
    if (!docRef.current) { setGeom(null); setOthers([]); if (hl) { hl.delete('md-note'); hl.delete('md-note-dim'); } return; }
    const rest = [];
    const dim = [];
    let mine = null;
    for (const n of fileNotes) {
      const g = noteGeom(n);
      if (n.id === (active && active.id)) { mine = g; continue; }
      if (g.range) dim.push(g.range);
      if (g.box) rest.push({ note: n, box: g.box });
    }
    if (hl) {
      if (mine && mine.range) hl.set('md-note', new Highlight(mine.range)); else hl.delete('md-note');
      if (dim.length) hl.set('md-note-dim', new Highlight(...dim)); else hl.delete('md-note-dim');
    }
    setGeom(mine && mine.box ? { ...mine.box, first: mine.first } : null);
    setOthers(rest);
  }, [marksKey, html, textZoom, size.w, size.h, drawings]);
  // The places a reply talks about (update46): their lines, in the same coordinates.
  const markPlaces = useTextMarks(tab, text);
  const markState = useMarkState();
  const [drawnMarks, setMarked] = useState({ key: 0, list: [] }); // list: [{ id, i, rows: [{ x, y, w, h }] }]
  const marked = drawnMarks.key === markState.key ? drawnMarks.list : []; // (not those of the reply marked before)
  const linesOf = (a, b) => { const o = docRef.current.getBoundingClientRect(); return shownLines(docRef.current, text, a, b).map((r) => ({ x: (r.left - o.left) / zoom, y: (r.top - o.top) / zoom, w: (r.right - r.left) / zoom, h: (r.bottom - r.top) / zoom })); };
  useLayoutEffect(() => {
    if (!docRef.current || html == null || tab.readOnly) return;
    const next = markPlaces.map((m) => ({ id: `${m.i}`, i: m.i, rows: linesOf(m.a, m.b) })).filter((m) => m.rows.length);
    if (next.length || drawnMarks.list.length) setMarked({ key: markState.key, list: next });
    foundInPreview(tab.path, next.map((m) => m.i));
  }, [markPlaces, html, textZoom, size.w, size.h, drawings]);
  useEffect(() => () => { if (window.CSS && CSS.highlights) { CSS.highlights.delete('md-note'); CSS.highlights.delete('md-note-dim'); } }, []);

  // Reading position: saved about 150 ms after scrolling stops (the workspace
  // save follows 500 ms later); restored once the document has laid out,
  // and again as images load, until the user scrolls or navigates.
  const posTimer = useRef(null);
  const restore = useRef({ done: false, user: false });
  const blockTop = (el) => el.getBoundingClientRect().top - scrollRef.current.getBoundingClientRect().top + scrollRef.current.scrollTop;
  const savePosition = () => {
    clearTimeout(posTimer.current);
    posTimer.current = setTimeout(() => {
      posTimer.current = null;
      if (!scrollRef.current || tab.readOnly) return;
      const pos = captureBlock(docRef.current, scrollRef.current.scrollTop, blockTop, zoom);
      const live = getState().tabs.find((x) => x.id === tab.id);
      if (pos && live && JSON.stringify(live.readPos) !== JSON.stringify(pos)) updateTab(tab.id, { readPos: pos });
    }, 150);
  };
  // Closing the tab saves a pending position at once.
  useEffect(() => {
    const flush = (e) => {
      if ((e.detail != null && e.detail !== tab.id) || !posTimer.current || !scrollRef.current || tab.readOnly) return;
      clearTimeout(posTimer.current);
      posTimer.current = null;
      const pos = captureBlock(docRef.current, scrollRef.current.scrollTop, blockTop, zoom);
      if (pos) updateTab(tab.id, { readPos: pos });
    };
    window.addEventListener('webaitex:flush-position', flush);
    return () => window.removeEventListener('webaitex:flush-position', flush);
  });
  const [topAt, setTopAt] = useState(null); // Back to top after a restored position
  const applySaved = () => {
    const el = scrollRef.current;
    if (!el || restore.current.user || !tab.readPos) return;
    const top = blockScrollTop(docRef.current, tab.readPos, blockTop, zoom);
    if (top == null) return;
    programmatic.current = performance.now() + 250;
    el.scrollTop = top;
  };
  useLayoutEffect(() => {
    if (restore.current.done || !html || text == null) return undefined;
    restore.current.done = true;
    if (!tab.readPos || explicitNavigation(tab)) { restore.current.user = true; backToTopOffered.add(tab.id); return undefined; }
    applySaved();
    if (!backToTopOffered.has(tab.id) && !tab.guest) {
      backToTopOffered.add(tab.id);
      setTopAt(Date.now());
    }
    const imgs = docRef.current ? [...docRef.current.querySelectorAll('img')] : [];
    const again = () => applySaved();
    imgs.forEach((i) => i.addEventListener('load', again));
    const stop = setTimeout(() => { restore.current.user = true; }, 4000);
    return () => { clearTimeout(stop); imgs.forEach((i) => i.removeEventListener('load', again)); };
  }, [html]);

  // A diagram was drawn (or its source shown): the marks and the restored position follow.
  useEffect(() => {
    const el = scrollRef.current;
    const kept = () => { programmatic.current = performance.now() + 250; };
    const drawn = () => { applySaved(); setDrawings((n) => n + 1); };
    el.addEventListener('webaitex:kept', kept);
    el.addEventListener('webaitex:diagram', drawn);
    return () => { el.removeEventListener('webaitex:kept', kept); el.removeEventListener('webaitex:diagram', drawn); };
  });

  // Another text size: the passage at the top stays there.
  const sizeShown = useRef(textZoom);
  useLayoutEffect(() => {
    if (sizeShown.current === textZoom) return;
    sizeShown.current = textZoom;
    const top = blockScrollTop(docRef.current, tab.readPos, blockTop, zoom);
    if (top == null) return;
    programmatic.current = performance.now() + 250;
    scrollRef.current.scrollTop = top;
  }, [textZoom]);

  useMidKept(scrollRef, frameRef, () => docRef.current, blockTop, zoom, () => { programmatic.current = performance.now() + 250; restore.current.user = true; }, !!html);

  const scrollToY = (y, center = true) => {
    const el = scrollRef.current;
    restore.current.user = true;
    programmatic.current = performance.now() + 250;
    const top = el.scrollTop + docRef.current.getBoundingClientRect().top - el.getBoundingClientRect().top;
    el.scrollTop = Math.max(0, top + y * zoom - (center ? el.clientHeight / 2 : 40));
  };

  // A page zoomed wider than the view: sideways too.
  const revealAcross = (x, w) => {
    const el = scrollRef.current; const e = el.getBoundingClientRect(); const o = docRef.current.getBoundingClientRect().left - e.left;
    if (o + x * zoom < 0 || o + (x + w) * zoom > el.clientWidth) el.scrollLeft += o + x * zoom - Math.max(20, (el.clientWidth - w * zoom) / 2);
  };

  // A place gone to, at the left of such a page: where its text begins too.
  const revealStart = (el) => {
    const s = scrollRef.current;
    if (page.k === 1 || !el || s.scrollWidth <= s.clientWidth) return;
    const r = document.createRange();
    r.selectNodeContents(el);
    const b = r.getBoundingClientRect();
    revealAcross((b.left - docRef.current.getBoundingClientRect().left) / zoom, Math.min(b.width, s.clientWidth - 40) / zoom);
  };

  // Reveal requests (clicking a note in chat, navigation from the source).
  useEffect(() => {
    const req = tab.previewReveal;
    if (!req || !docRef.current) return;
    const id = setTimeout(() => {
      if (req.noteId && req.noteId === active?.id && geom) { scrollToY(geom.y + geom.h / 2); revealAcross(geom.x, geom.w); return; }
      if (req.noteId || doneRequest(req)) return; // (a Note's waits for its geometry)
      handledRequests.add(req);
      if (req.block) { restore.current.user = false; applySaved(); restore.current.user = true; scrollRef.current.scrollLeft = req.left || 0; return; } // (where it was read before)
      // The first of a reply's marks; the words of a link in the chat.
      if (req.marks) { const top = marked.filter((m) => req.marks.includes(m.i)).map((m) => m.rows[0]).sort((a, b) => a.y - b.y)[0]; if (top) { scrollToY(top.y + top.h / 2); revealAcross(top.x, top.w); } return; }
      const quoted = req.words && !tab.readOnly ? wordsInMarkdown(text || '', { words: req.words, line: req.line, endLine: req.endLine }) : null;
      const rows = quoted && !quoted.missing ? linesOf(quoted.a, quoted.b) : [];
      if (rows.length) { scrollToY(rows[0].y + rows[0].h / 2); revealAcross(rows[0].x, rows[0].w); setFlash({ rows, at: Date.now() }); setTimeout(() => setFlash(null), 1600); return; }
      if (req.anchor) {
        const el = docRef.current.querySelector(`[id="${String(req.anchor).replace(/"/g, '')}"]`);
        const l = el && Number((el.closest('[data-line]') || el).dataset.line);
        if (l) { api0.scrollToLine(l, 0, { flash: req.flash !== false }); return; }
      }
      if (req.line) api0.scrollToLine(req.line, 0, { flash: req.flash !== false, endLine: req.endLine, top: req.top });
    }, 30);
    return () => clearTimeout(id);
  }, [tab.previewReveal && tab.previewReveal.at, geom]);

  const api0 = {
    /** A PNG data URL of a box Note's area, as rendered (a Markdown box's Screenshot, update25); the page zoom changes nothing of it. */
    capture(note) {
      if (!docRef.current) return null;
      return captureRegion(docRef.current, rectOf(note), { zoom: textZoom, shown: page.k, scale: 2, skip: (el) => !!el.closest('.md-marker, .note-popup, .md-overlay, .code-corner, .code-copy, .md-anchor-preview') });
    },
    centerLine() {
      const el = scrollRef.current;
      if (!el || !docRef.current) return null;
      const r = el.getBoundingClientRect();
      const block = blockAt(r.left + r.width / 2, r.top + el.clientHeight / 2);
      if (!block) return null;
      const b = block.getBoundingClientRect();
      const g = range(block);
      const frac = b.height ? Math.min(1, Math.max(0, (r.top + el.clientHeight / 2 - b.top) / b.height)) : 0;
      const pos = g.start + frac * (g.end - g.start + 1);
      return { line: Math.floor(pos), frac: pos - Math.floor(pos) };
    },
    /** Where the reader is, for the return control. */
    position: () => (scrollRef.current ? page.place() : null),
    /** How far down in the view's content the headings at these lines are (null: none there). */
    tops(lines) {
      const at = new Map();
      if (docRef.current) for (const h of docRef.current.querySelectorAll('h1, h2, h3, h4, h5, h6')) at.set(Number((h.closest('[data-line]') || h).dataset.line), h);
      return lines.map((l) => (at.has(l) ? blockTop(at.get(l)) : null));
    },
    /** top: near the top of the view instead of its middle. */
    scrollToLine(line, frac = 0, { flash: doFlash = false, endLine = null, top = false } = {}) {
      if (!docRef.current) return;
      const blocks = leafBlocks(docRef.current);
      let target = blocks.find((el) => { const g = range(el); return line >= g.start && line <= g.end; });
      if (!target) target = blocks.filter((el) => range(el).start <= line).pop() || blocks[0];
      if (!target) return;
      const g = range(target);
      const o = docRef.current.getBoundingClientRect();
      const b = target.getBoundingClientRect();
      const within = Math.min(1, Math.max(0, (line - g.start + frac) / (g.end - g.start + 1)));
      scrollToY((b.top - o.top + b.height * within) / zoom, !top);
      if (doFlash) revealStart(target);
      const last = (endLine > line && blocks.filter((el) => { const x = range(el); return x.start > g.start && x.start <= endLine; }).pop()) || target;
      if (doFlash) { setFlash({ y: (b.top - o.top) / zoom, h: (last.getBoundingClientRect().bottom - b.top) / zoom, at: Date.now() }); setTimeout(() => setFlash(null), 1600); }
    },
    findRoot: () => docRef.current,
    scroller: () => scrollRef.current,
    selectionLine() {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !docRef.current.contains(sel.anchorNode)) return null;
      const el = (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('[data-line]');
      return el ? range(el).start : null;
    },
  };
  useEffect(() => { previewApis.set(tab.id, { current: api0 }); return () => previewApis.delete(tab.id); });

  const revealSource = (line) => {
    updateTab(tab.id, { view: tab.view === 'preview' ? 'split' : tab.view, reveal: { file: tab.path, line, at: Date.now() } });
  };

  const create = (info, existingId) => {
    if (tab.readOnly) return null;
    const lines = String(text || '').split('\n');
    let source = { file: tab.path, startLine: info.startLine, endLine: info.endLine };
    const fragment = lines.slice(info.startLine - 1, info.endLine).join('\n');
    // A box's Code (update25): its Markdown source, when the box is found there exactly; else Code is off, with why.
    // Text selected (update39): the same; without it, the text shown.
    const md = info.kind === 'rect' ? (info.md || { error: 'notfound' }) : info.md || null;
    if (md && md.texSource) source = { file: tab.path, startLine: md.startLine, endLine: md.endLine };
    const code = md
      ? { texSource: md.texSource || null, texRange: null, quoteDeleted: false, capture: null, sourceError: md.texSource ? null : t('The source of this box could not be located exactly, so Code is off. Preview and Screenshot still work.') }
      : {};
    let id = existingId;
    if (existingId) {
      updateNote(existingId, { kind: info.kind, quote: info.quote, source, preview: info.preview, texFragment: info.kind === 'rect' ? fragment : '', ...code });
      setState({ activeNoteId: existingId, popupNoteId: existingId });
    } else {
      id = createSourceNote(tab, tab.path, { kind: info.kind, quote: info.quote, startLine: source.startLine, endLine: source.endLine }, writable);
      updateNote(id, { pane: 'preview', preview: info.preview, texFragment: info.kind === 'rect' ? fragment : '', ...code });
    }
    // A box with no text sends its screenshot: taken now.
    if (info.kind === 'rect') refreshCapture(id, info.preview.rect);
  };

  const pointNote = (clientX, clientY) => {
    let node = null; let offset = 0;
    if (document.caretPositionFromPoint) { const c = document.caretPositionFromPoint(clientX, clientY); if (c) { node = c.offsetNode; offset = c.offset; } }
    else if (document.caretRangeFromPoint) { const c = document.caretRangeFromPoint(clientX, clientY); if (c) { node = c.startContainer; offset = c.startOffset; } }
    const block = (node && docRef.current.contains(node) ? (node.nodeType === 1 ? node : node.parentElement).closest('[data-line]') : null) || blockAt(clientX, clientY);
    if (!block) return;
    const g = range(block);
    let quote = '';
    let caret = null;
    // (Of a diagram, its code; the drawing has no place in it.)
    const body = block.matches('pre.diagram') ? block.querySelector('code') : block;
    if (node && node.nodeType === 3 && body.contains(node)) {
      const pre = document.createRange();
      pre.setStart(body, 0); pre.setEnd(node, offset);
      const all = body.textContent;
      const at = pre.toString().length;
      quote = `${all.slice(Math.max(0, at - 48), at).replace(/\s+/g, ' ').trimStart()}▏${all.slice(at, at + 48).replace(/\s+/g, ' ').trimEnd()}`;
      caret = { ...caretBox(node, offset), at: { path: nodePath(docRef.current, node), offset } };
    } else {
      const b = block.getBoundingClientRect();
      const o = docRef.current.getBoundingClientRect();
      quote = `▏${body.textContent.slice(0, 80).replace(/\s+/g, ' ')}`;
      caret = { x: (b.left - o.left) / zoom, y: (b.top - o.top) / zoom, h: Math.min(24, b.height / zoom) };
    }
    create({ kind: 'point', quote, startLine: g.start, endLine: g.start, preview: { caret } });
  };

  /** A rectangle Note for the blocks a content-space rectangle covers. */
  /**
   * What a content-space box holds: { quote (its visible text, images named), startLine, endLine, md
   * (its Markdown source quotation, or { error }) }, or null when it touches no block.
   */
  const boxContent = (rect) => {
    const o = docRef.current.getBoundingClientRect();
    const inside = leafBlocks(docRef.current).filter((el) => {
      const b = el.getBoundingClientRect();
      const y0 = (b.top - o.top) / zoom; const y1 = (b.bottom - o.top) / zoom;
      const x0 = (b.left - o.left) / zoom; const x1 = (b.right - o.left) / zoom;
      return y1 > rect.y && y0 < rect.y + rect.h && x1 > rect.x && x0 < rect.x + rect.w;
    });
    if (!inside.length) return null;
    // The characters inside the box, from their rendered positions (as in the HTML preview);
    // the source lines are those of their blocks. A box with no text or image quotes nothing
    // (it sends its screenshot, update25).
    const client = toClient(rect);
    const skipped = NOT_CONTENT;
    const chars = quoteInRect(docRef.current, client, (el) => !!el.closest(skipped));
    // Found in the source without formulas (their rendering isn't their source); a formula or image at an edge joins the quote.
    const bare = quoteInRect(docRef.current, client, (el) => !!el.closest(`${skipped}, .katex`));
    const lineEl = (c) => c && (c.node.parentElement.closest('[data-line]'));
    const a = lineEl(chars.first); const b = lineEl(chars.last);
    let quote = chars.text;
    let startLine = a ? range(a).start : null;
    let endLine = b ? Math.max(range(b).end, startLine || 0) : null;
    // A drawn diagram the box touches: its whole block.
    const touched = (b) => b.right > client.x && b.left < client.x + client.w && b.bottom > client.y && b.top < client.y + client.h;
    const drawn = inside.filter((el) => el.matches(DRAWN) && touched(drawingOf(el).getBoundingClientRect()));
    const images = inside.flatMap((el) => [...(el.tagName === 'IMG' ? [el] : el.querySelectorAll('img'))]).filter((im) => { const bb = im.getBoundingClientRect(); return bb.right > client.x && bb.left < client.x + client.w && bb.bottom > client.y && bb.top < client.y + client.h; });
    if (images.length) quote = [quote, ...images.map((im) => `[image: ${im.alt || im.dataset.src || im.getAttribute('src') || ''}]`)].filter(Boolean).join('\n');
    if (drawn.length) {
      const early = drawn.filter((el) => chars.first && (el.compareDocumentPosition(chars.first.node) & Node.DOCUMENT_POSITION_FOLLOWING));
      quote = [...early.map(diagramSource), quote, ...drawn.filter((el) => !early.includes(el)).map(diagramSource)].filter(Boolean).join('\n');
      startLine = Math.min(...drawn.map((el) => range(el).start), startLine || Infinity);
      endLine = Math.max(...drawn.map((el) => range(el).end), endLine || 0);
    }
    if (startLine == null) { startLine = Math.min(...inside.map((el) => range(el).start)); endLine = Math.max(...inside.map((el) => range(el).end)); }
    const inMath = (c) => !!(c && c.node.parentElement.closest('.katex'));
    const firstImg = images[0] && images[0].getBoundingClientRect();
    const lastImg = images.length && images[images.length - 1].getBoundingClientRect();
    const firstText = chars.first && (() => { const r0 = document.createRange(); r0.setStart(chars.first.node, chars.first.offset); r0.setEnd(chars.first.node, chars.first.offset + 1); return r0.getBoundingClientRect(); })();
    const lastText = chars.last && (() => { const r0 = document.createRange(); r0.setStart(chars.last.node, chars.last.offset); r0.setEnd(chars.last.node, chars.last.offset + 1); return r0.getBoundingClientRect(); })();
    // Code (update26): the box only sets a start and an end; the continuous visible text between them
    // is found in the source, at the start's position in its block (the letters before it there).
    const noMath = (el) => !!el.closest(`${skipped}, .katex`);
    const span = textBetween(docRef.current, bare.first, bare.last, noMath);
    const startBlock = lineEl(bare.first);
    const before = startBlock ? lettersBefore(startBlock, bare.first, noMath) : -1;
    const md = buildMarkdownQuote({
      file: tab.path, lines: String(text || '').split('\n'), from: startLine, to: endLine, quote: span,
      startAt: before >= 0 ? { line: range(startBlock).start, letters: before } : null,
      opaqueAtStart: inMath(chars.first) || (!!firstImg && (!firstText || firstImg.top < firstText.top)),
      opaqueAtEnd: inMath(chars.last) || (!!lastImg && (!lastText || lastImg.bottom > lastText.bottom)),
      whole: drawn.map((el) => diagramPlace(el, String(text || ''))),
    });
    return { quote, startLine, endLine, md };
  };
  const rectNote = (rect, hitId) => {
    const box = boxContent(rect);
    if (box) create({ kind: 'rect', quote: box.quote, startLine: box.startLine, endLine: box.endLine, preview: { rect, anchor: anchorOf(rect) }, md: box.md }, hitId);
  };
  /** A text Note for the current selection in the preview; false when there is none. */
  const textNote = () => {
    const sel = window.getSelection();
    if (!(sel && !sel.isCollapsed && sel.rangeCount && docRef.current.contains(sel.anchorNode) && sel.toString().trim())) return false;
    const r = sel.getRangeAt(0);
    const startEl = (r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentElement).closest('[data-line]');
    const endEl = (r.endContainer.nodeType === 1 ? r.endContainer : r.endContainer.parentElement).closest('[data-line]');
    if (!startEl || !endEl) return false;
    const saved = { start: { path: nodePath(docRef.current, r.startContainer), offset: r.startOffset }, end: { path: nodePath(docRef.current, r.endContainer), offset: r.endOffset } };
    const at = selectionSource(docRef.current, r, text || '');
    const shown = at && shownRange(docRef.current, text, at[0], at[1]);
    const quote = shown ? shownText(docRef.current, shown) : sel.toString().replace(/[ \t]+\n/g, '\n').trim();
    sel.removeAllRanges();
    create({ kind: 'text', quote, startLine: range(startEl).start, endLine: Math.max(range(startEl).start, range(endEl).end), preview: { sel: saved }, md: shown ? sourceBlock(tab.path, text, at[0], at[1]) : null });
    return true;
  };

  // A press outside the open Note popup hides it first (see gestures.js).
  usePopupDismissOnPress(scrollRef, !!popupId, () => setState({ popupNoteId: null }));
  // Pointer-mode gestures (see gestures.js).
  usePreviewGestures(scrollRef, {
    active: () => tool === 'normal' && !tab.readOnly,
    textCommit: () => { textNote(); },
    rectUpdate: (d, x, y) => setDrag(dragRectangle(toContent(d.x0, d.y0), toContent(x, y), contentSize())),
    rectCommit: (d, x, y) => {
      setDrag(null);
      const rect = dragRectangle(toContent(d.x0, d.y0), toContent(x, y), contentSize());
      if (rect.w >= 2 && rect.h >= 2) rectNote(rect);
    },
    cancel: () => setDrag(null),
    note: (e, { inSelection }) => {
      if (inSelection && textNote()) return;
      pointNote(e.clientX, e.clientY);
    },
  });

  const onPointerDown = (e) => {
    if (e.button !== 0 || !e.isPrimary || e.target.closest('.note-popup, .md-marker')) return;
    if (e.ctrlKey && !e.metaKey && /Mac/.test(navigator.platform)) return; // macOS secondary click
    const pt = toContent(e.clientX, e.clientY);
    const s0 = { x: e.clientX, y: e.clientY, pt, mod: e.ctrlKey || e.metaKey, pointer: e.pointerId, link: !e.altKey && !!e.target.closest('a') };
    if (tool === 'rect' && !s0.mod) {
      const r = active && active.preview && active.preview.rect && geom;
      const handle = r ? rectangleHandle(r, pt, 5 / zoom) : null;
      s0.hit = handle ? { note: active, handle } : null;
      e.preventDefault();
      scrollRef.current.setPointerCapture(e.pointerId);
    } else if (!s0.mod && !e.shiftKey && !e.altKey) {
      // The selected rectangle's edges and corners resize it whatever tool is active (update28).
      const r = active && active.preview && active.preview.rect && geom;
      const handle = r ? rectangleHandle(r, pt, 6 / zoom) : null;
      if (handle && handle !== 'move') {
        s0.hit = { note: active, handle };
        s0.resize = true;
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
        scrollRef.current.setPointerCapture(e.pointerId);
      }
    }
    start.current = s0;
  };
  const onPointerMove = (e) => {
    const s0 = start.current;
    if (tool !== 'rect') {
      if (s0 && s0.resize && s0.pointer === e.pointerId) { setDrag(dragRectangle(s0.pt, toContent(e.clientX, e.clientY), contentSize(), geom, s0.hit.handle)); return; }
      const r = !e.buttons && active && active.preview && active.preview.rect && geom;
      const handle = r ? rectangleHandle(r, toContent(e.clientX, e.clientY), 6 / zoom) : null;
      const edge = handle && handle !== 'move';
      scrollRef.current.classList.toggle('rect-resize-hover', !!edge);
      if (edge) scrollRef.current.style.setProperty('--rect-cursor', `${handle}-resize`);
      return;
    }
    const pt = toContent(e.clientX, e.clientY);
    if (s0 && s0.pointer === e.pointerId && !s0.mod) {
      setDrag(dragRectangle(s0.pt, pt, contentSize(), s0.hit ? geom : undefined, s0.hit?.handle));
      return;
    }
    const r = active && active.preview && active.preview.rect && geom;
    const handle = r ? rectangleHandle(r, pt, 5 / zoom) : null;
    scrollRef.current.style.setProperty('--rect-cursor', handle ? (handle === 'move' ? 'move' : `${handle}-resize`) : 'crosshair');
  };
  const onPointerUp = (e) => {
    const s0 = start.current;
    if (!s0 || s0.pointer !== e.pointerId) return;
    start.current = null;
    setDrag(null);
    const moved = Math.hypot(e.clientX - s0.x, e.clientY - s0.y) > 4;
    if (s0.mod) {
      // Cmd/Ctrl-click: on a link it opens a new tab (onClick); elsewhere it shows the source.
      if (!moved && !s0.link) { const b = blockAt(e.clientX, e.clientY); if (b) revealSource(range(b).start); }
      return;
    }
    // A resized rectangle Note: the same Note takes the new area.
    if (s0.resize) {
      if (moved) rectNote(dragRectangle(s0.pt, toContent(e.clientX, e.clientY), contentSize(), geom, s0.hit.handle), s0.hit.note.id);
      else setState({ activeNoteId: s0.hit.note.id, popupNoteId: s0.hit.note.id });
      return;
    }
    if (tool === 'normal') return;
    if (!moved && s0.link) return; // links navigate (see onClick)
    if (tool === 'rect') {
      if (moved) {
        const rect = dragRectangle(s0.pt, toContent(e.clientX, e.clientY), contentSize(), s0.hit ? geom : undefined, s0.hit?.handle);
        if (!s0.hit && (rect.w < 2 || rect.h < 2)) return;
        rectNote(rect, s0.hit?.note.id);
        return;
      }
      if (s0.hit) { setState({ activeNoteId: s0.hit.note.id, popupNoteId: s0.hit.note.id }); return; }
      pointNote(e.clientX, e.clientY);
      return;
    }
    // Text cursor.
    if (textNote()) return;
    if (moved) return;
    pointNote(e.clientX, e.clientY);
  };

  // Links. Every press is tracked (all buttons), so a press that crosses the
  // drag threshold never follows the link it started or ended on; the tool's
  // drag happens instead. Plain click: follow in this preview (a same-file
  // anchor) or open the project document's tab. Middle-click or Cmd/Ctrl+click:
  // one new background tab with an independent preview; with Shift, a
  // foreground tab. Option / Alt ignores links (no navigation, no preview, no
  // browser download). External web links keep the browser's behaviour.
  const press = useRef(null);
  const toolRef = useRef(tool);
  toolRef.current = tool;
  const peeks = useRef({});
  const hideLinkPreview = () => closePeek(peeks.current);
  useEffect(() => hideLinkPreview, []);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const down = (e) => {
      const onLink = e.target.closest && e.target.closest('a');
      press.current = { x: e.clientX, y: e.clientY, button: e.button, link: e.altKey ? null : onLink || null, dragged: false };
      hideLinkPreview();
      // A left drag from a link selects text (Pointer, Text Note) like a drag elsewhere.
      const tl = toolRef.current;
      if (onLink && e.button === 0 && !e.shiftKey && !(e.metaKey || e.ctrlKey) && (tl === 'normal' || tl === 'text')) selectFromLink(docRef.current, e);
    };
    const move = (e) => {
      const p = press.current;
      if (p && e.buttons && !p.dragged && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4) { p.dragged = true; hideLinkPreview(); }
    };
    el.addEventListener('pointerdown', down, true);
    el.addEventListener('pointermove', move, true);
    return () => { el.removeEventListener('pointerdown', down, true); el.removeEventListener('pointermove', move, true); };
  }, []);
  const anchorEl = (id) => docRef.current && docRef.current.querySelector(`[id="${CSS.escape(id)}"]`);
  /** The same-file anchor a link points to, or null. */
  const sameFileAnchor = (a) => {
    const href = a.getAttribute('data-href');
    if (href == null) return null;
    if (href.startsWith('#')) return decodeURIComponent(href.slice(1)) || null;
    const [p, hash] = href.split('#');
    return hash && resolveRelative(tab.path, decodeURI(p)) === tab.path ? decodeURIComponent(hash) : null;
  };
  const jump = (id) => {
    const el = anchorEl(id);
    if (!el) return;
    const left = page.place();
    scrollToY((el.getBoundingClientRect().top - docRef.current.getBoundingClientRect().top) / zoom, false);
    revealStart(el);
    setReturn(tab.id, left); // Return to where the link was followed (swappable)
  };
  const followLink = (a, { newTab = false, background = false } = {}) => {
    const href = a.getAttribute('data-href');
    if (href == null) { if (newTab) window.open(a.href, '_blank', 'noopener,noreferrer'); return; }
    const same = sameFileAnchor(a);
    if (same != null) {
      if (!newTab) { jump(same); return; }
      if (!tab.guest && !tab.readOnly) openIndependentPreview(tab.path, { anchor: same, background });
      return;
    }
    const [p, hash] = href.split('#');
    const rel = resolveRelative(tab.path, decodeURI(p));
    // A guest reads this one document only: other project files are not reachable.
    if (tab.guest) { tab.onDenied && tab.onDenied(rel); return; }
    if (!rel || tab.readOnly) return;
    const anchor = hash ? decodeURIComponent(hash) : null;
    if (newTab) openIndependentPreview(rel, { anchor, background });
    else openPath(rel, { anchor });
  };
  const onClick = (e) => {
    if (e.target instanceof HTMLInputElement && e.target.classList.contains('md-task')) { toggleTask(e.target); return; }
    // A reference into the paper (\ref, \cite…): its PDF at the place (update35).
    const tref = texRefOf(e.target);
    if (tref) { e.preventDefault(); if (!e.altKey) { const mod = isMac ? e.metaKey : e.ctrlKey; openTexRef(tref, { background: mod && !e.shiftKey }); } return; }
    const p = press.current;
    const a = e.target.closest('a') || (p && p.link);
    if (!a) return;
    if (e.altKey || (p && p.dragged)) { e.preventDefault(); return; } // Alt ignores links; a drag never follows
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (a.getAttribute('data-href') == null && !mod && !e.shiftKey) return; // external links open in a new tab
    e.preventDefault();
    followLink(a, { newTab: mod || e.shiftKey, background: mod && !e.shiftKey });
  };
  const onAuxClick = (e) => {
    if (e.button !== 1) return;
    const tref = texRefOf(e.target);
    if (tref) { e.preventDefault(); openTexRef(tref, { background: !e.shiftKey }); return; }
    const p = press.current;
    const a = (p && p.link) || e.target.closest('a');
    if (!a || e.altKey) return;
    e.preventDefault();
    if (p && p.dragged) return;
    followLink(a, { newTab: true, background: !e.shiftKey });
  };
  // Hovering a link to a heading or anchor of this file previews the destination, and scrolling there the whole file (update42).
  const onLinkOver = (e) => {
    const a = e.target.closest && e.target.closest('a');
    if (!a || e.altKey || e.buttons) return;
    const id = sameFileAnchor(a);
    if (id == null) return;
    askPeek({
      key: a, owner: peeks.current, over: (x) => a.contains(x.target), delay: 350, open: (ask) => {
        if (!anchorEl(id) || !a.isConnected) return;
        const doc = quietCopy(docRef.current, NOT_CONTENT.replace(' .katex-mathml,', '').replace(', diagram-view', ''));
        const target = doc.querySelector(`[id="${CSS.escape(id)}"]`);
        dropIds(doc);
        doc.removeAttribute('style');
        const el = document.createElement('div');
        el.className = 'md-anchor-preview';
        el.setAttribute('aria-hidden', 'true');
        el.style.width = `${Math.min(460, window.innerWidth - 16)}px`;
        el.style.fontSize = `${BASE_FONT * textZoom * 0.9}px`;
        const view = document.createElement('div');
        el.append(view);
        const whole = wholeReading(view, doc, target, { height: 238, until: fewBlocks(target) });
        const peek = openPeek({ ask, el, view, rects: () => [a.getBoundingClientRect()], reading: () => whole });
        whole.show();
        peek.ready();
      },
    });
  };

  // Over the document, at its size on screen.
  const overlayPlace = () => {
    const d = docRef.current; const p = pageRef.current;
    if (!d || !p) return {};
    const left = (d.offsetLeft + p.clientLeft) * page.k;
    return { left: `${left}px`, '--gap': `${(frameRef.current ? frameRef.current.offsetLeft : 0) + left}px`, top: `${(d.offsetTop + p.clientTop) * page.k}px`, width: `${d.offsetWidth * page.k}px` };
  };
  const shown = active && geom;
  /** The marks' bubbles, in the margin beside their lines. */
  const bubbles = () => {
    const size = bubbleSize();
    const right = docRef.current.offsetWidth * page.k;
    return marked.map((m) => {
      const x = Math.min(...m.rows.map((r) => r.x)) * zoom; const y = Math.min(...m.rows.map((r) => r.y)) * zoom;
      const first = m.rows[0];
      return { id: m.id, i: m.i, side: 'right', x: right + 5, y: (first.y + first.h / 2) * zoom - size / 2, lines: { x, y, w: Math.max(...m.rows.map((r) => r.x + r.w)) * zoom - x, h: Math.max(...m.rows.map((r) => r.y + r.h)) * zoom - y } };
    });
  };
  /** How far to the right they may stand: within the view, clear of a navigation rail. */
  const bubbleRoom = () => {
    const el = scrollRef.current;
    const rail = parseFloat(getComputedStyle(el).getPropertyValue('--rail-r')) || 0;
    const end = Math.max(el.clientWidth, (frameRef.current ? frameRef.current.offsetLeft + frameRef.current.offsetWidth : 0));
    return { min: 0, max: end - (parseFloat(overlayPlace()['--gap']) || 0) - Math.max(rail, 1) - bubbleSize() - 1 };
  };
  const offsets = markerOffsets([...(shown ? [{ id: active.id, y: geom.y * zoom }] : []), ...others.map((o) => ({ id: o.note.id, y: o.box.y * zoom }))]);
  return (
    <div class={`md-preview tool-${tool}`} data-find-pane="preview">
      <div class="md-scroll" ref={scrollRef} tabIndex={0}
        onScroll={() => { if (performance.now() > programmatic.current) { restore.current.user = true; onUserScroll?.(); } savePosition(); page.seen(); hideLinkPreview(); }}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerCancel={() => { start.current = null; setDrag(null); }} onClick={onClick} onAuxClick={onAuxClick} onCopy={copyMathSource}
        onMouseOver={onLinkOver}>
        <div class="md-width" ref={widthRef} />
        <div class="md-frame" ref={frameRef}>
          <div class="md-page" ref={pageRef}>
            <div class="md-doc" ref={docRef} style={{ fontSize: `${BASE_FONT * textZoom}px` }} dangerouslySetInnerHTML={{ __html: html }} />
          </div>
          <div class="md-overlay" style={overlayPlace()}>
            {flash && !flash.rows && <div class="md-flash" style={{ top: `${flash.y * zoom}px`, height: `${flash.h * zoom}px` }} />}
            {flash && flash.rows && flash.rows.map((r, k) => <div key={k} class="md-flash words" style={{ left: `${r.x * zoom - 2}px`, top: `${r.y * zoom}px`, width: `${r.w * zoom + 4}px`, height: `${r.h * zoom}px` }} />)}
            {marked.map((m) => m.rows.map((r, k) => <div key={`${m.id}:${k}`} class={`doc-mark${markState.on(m.id) ? ' on' : ''}`} data-doc-mark={m.i} style={{ left: `${r.x * zoom}px`, top: `${r.y * zoom}px`, width: `${r.w * zoom}px`, height: `${r.h * zoom}px` }} />))}
            {shown && geom.lines && <div class="md-note-lines" style={{ top: `${geom.y * zoom}px`, height: `${geom.h * zoom}px`, borderColor: noteColor(active.num) }} />}
            {shown && active.preview?.rect && <div class="md-note-rect" style={{ left: `${geom.x * zoom}px`, top: `${geom.y * zoom}px`, width: `${geom.w * zoom}px`, height: `${geom.h * zoom}px`, borderColor: noteColor(active.num), background: `${noteColor(active.num)}22` }} />}
            {shown && active.preview?.caret && <div class="md-note-caret" style={{ left: `${geom.x * zoom}px`, top: `${geom.y * zoom}px`, height: `${geom.h * zoom}px`, background: noteColor(active.num) }} />}
            <NoteMarks items={others} zoom={zoom} offsets={offsets} />
            {shown && <button class="md-marker" data-note-id={active.id} style={{ top: `${geom.y * zoom}px`, background: noteColor(active.num), ...offsets(active.id) }}
              onPointerDown={(e) => { if (!(isMac ? e.metaKey : e.ctrlKey)) e.stopPropagation(); }}
              onClick={(e) => { if (isMac ? e.metaKey : e.ctrlKey) { toggleElementSelection(active.id, { enter: true }); return; } setState({ popupNoteId: active.id }); }}>{active.num}</button>}
            {marked.length > 0 && <MarkBubbles items={bubbles()} state={markState} {...bubbleRoom()} areaRef={scrollRef} />}
            {drag && <div class="pdf-rubber" style={{ left: `${drag.x * zoom}px`, top: `${drag.y * zoom}px`, width: `${drag.w * zoom}px`, height: `${drag.h * zoom}px` }} />}
            {shown && popupId === active.id && (active.pane === 'preview' || tab.view === 'preview') && (
              <NotePopup key={noteKey(active.id)} noteId={active.id} class="md-popup" sel={{ x: geom.first.x * zoom, y: geom.first.y * zoom, w: geom.first.w * zoom, h: geom.first.h * zoom }} areaRef={scrollRef} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
                <NoteEditor note={active} mode="popup" rangePatch={rangePatch}
                  onDelete={() => restoreNoteSelection(active, { root: docRef.current, resolve: (root, s) => (active.texSource && quoteRange(active, sentRange(active))) || domRange(root, s) })}
                  onLocate={(n, o) => locateNote(n, o)} />
              </NotePopup>
            )}
          </div>
        </div>
      </div>
      <PageZoomBadge badge={page.badge} />
      {bar}
      {topAt && !returnButton && <div class="return-corner"><BackToTop key={topAt} scroller={() => scrollRef.current} moved={() => restore.current.user} onTop={() => { restore.current.user = true; programmatic.current = performance.now() + 250; if (scrollRef.current) scrollRef.current.scrollTop = 0; setTopAt(null); }} onDone={() => setTopAt(null)} /></div>}
      {returnButton && <div class="return-corner"><ReturnButton tabId={tab.id} button={returnButton} /></div>}
    </div>
  );
}

function MdSource({ tab, onText, onUserScroll, bar = null }) {
  const notes = useStore((s) => getDraft(s).notes);
  const popupId = useStore((s) => s.popupNoteId);
  const activeId = useStore((s) => s.activeNoteId);
  const current = notes?.find((n) => n.id === activeId && n.origin === 'source' && n.source.file === tab.path);
  const apiRef = useRef(null);
  useEffect(() => { editorApis.set(tab.id, apiRef); return () => { if (editorApis.get(tab.id) === apiRef) editorApis.delete(tab.id); }; }, [tab.id]);
  const noteMode = tab.sourceTool === 'note';
  const repoPath = useStore((s) => s.repo && s.repo.path);
  const assist = useMemo(() => ({ kind: 'markdown', repo: repoPath, file: tab.path }), [repoPath, tab.path]);
  return (
    <div class="tex-pane md-source" data-tab={tab.id} data-find-pane="source">
      <TextFilePane key={tab.path} path={tab.path} sourceTools={tab} sourceAnchor={current?.source} sourceNotes={sourceNotesOf(notes, tab.path, activeId)} assist={assist}
        onSourceNote={noteMode ? (info, writable) => createSourceNote(tab, tab.path, info, writable) : null}
        onGestureNote={!noteMode ? (info, writable) => createSourceNote(tab, tab.path, info, writable) : null}
        onFontSize={(texFontSize) => updateTab(tab.id, { texFontSize })} apiRef={apiRef}
        reveal={tab.reveal && tab.reveal.file === tab.path ? tab.reveal : null} onText={onText} onUserScroll={onUserScroll} />
      {current && popupId === current.id && current.pane !== 'preview' && tab.view !== 'preview' && <div class="source-note-editor">
        <NoteEditor note={{ ...current, num: notes.indexOf(current) + 1 }} mode="popup"
          onLocate={(n, opts) => locateNote(n, opts)} />
      </div>}
      {tab.view === 'source' && <SourceReturn tab={tab} />}
      {bar}
    </div>
  );
}

export function MarkdownTab({ tab }) {
  const repo = useStore((s) => s.repo);
  // The changes button: this file's changed passages in the latest Markdown round, until its comparison is opened.
  const count = useStore((s) => (s.markdownCounts?.counts || {})[tab.path] || 0);
  const fsChange = useStore((s) => s.fsChange);
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);
  const view = tab.view || 'split';
  const showSource = view !== 'preview';
  const showPreview = view !== 'source';
  // From the memory cache while the file is unchanged (a tab shown again loads nothing).
  const load = () => loadText(repo.path, tab.path).then((r) => { setText(r.text); setError(null); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [tab.path]);
  // The editor reports its own text; without it, follow changes on disk.
  useEffect(() => { if (!showSource && fsChange && fsChange.paths.includes(tab.path)) load(); }, [fsChange]);
  // Edits made elsewhere on the page (a Note's quote edited in place, update25) show at once.
  useEffect(() => onFileEdit(({ repo: r, path, doc }) => { if (r === repo.path && path === tab.path) setText(doc.toString()); }), [tab.path, repo.path]);

  // Synchronised scrolling: the pane the user scrolls drives the other one.
  const frame = useRef(0);
  const sync = tab.syncScroll && showSource && showPreview;
  useEffect(() => () => cancelAnimationFrame(frame.current), [sync]);
  const follow = (from) => {
    if (!sync) return;
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      const ed = editorApis.get(tab.id)?.current?.editor?.();
      const pv = previewApis.get(tab.id)?.current;
      if (!ed || !pv) return;
      if (from === 'source') { const c = ed.centerLine(); if (c) pv.scrollToLine(c.line, c.frac); }
      else { const c = pv.centerLine(); if (c) ed.scrollToLine(c.line, c.frac); }
    });
  };

  // Find: the source in Source, the rendered text in Preview, the last clicked pane in Split.
  const [find, setFind] = useState(null);
  const paneRef = useRef(null);
  const rail = useDocRail(tab, { kind: 'markdown', text, paneRef });
  const findPane = () => {
    if (!showPreview) return 'source';
    if (!showSource) return 'preview';
    const z = lastZone();
    if (z.kind === 'doc' && (z.tabId === tab.id || !z.tabId) && (z.pane === 'source' || z.pane === 'preview')) return z.pane;
    const el = document.activeElement;
    return el && el.closest && el.closest('.md-source') ? 'source' : 'preview';
  };
  const openFind = () => setFind({ at: Date.now(), pane: findPane() });
  useEffect(() => {
    const h = (e) => { if (e.detail === tab.id) openFind(); };
    window.addEventListener('webaitex:find', h);
    return () => window.removeEventListener('webaitex:find', h);
  });
  useEffect(() => { if (find && ((find.pane === 'source' && !showSource) || (find.pane === 'preview' && !showPreview))) setFind({ ...find, pane: showSource ? 'source' : 'preview' }); }, [view]);

  return (
    <div class="paper-tab md-tab" data-tab-pane={tab.id} ref={paneRef}>
      <Toolbar tab={tab} kind="markdown" rail={rail.button} pageInfo={{}} onFind={openFind} count={count} />
      {find && <DocFind pane={find.pane} focusAt={find.at} version={text} onClose={() => setFind(null)}
        source={{ editor: () => editorApis.get(tab.id)?.current?.editor?.() }}
        preview={{ root: () => previewApis.get(tab.id)?.current?.findRoot(), scroller: () => previewApis.get(tab.id)?.current?.scroller(), win: () => window }} />}
      <SplitBody tab={tab} showSource={showSource} showRendered={showPreview}
        source={<MdSource tab={tab} bar={rail.bar('source')} onText={setText} onUserScroll={() => { rail.moved(); follow('source'); }} />}
        rendered={text == null ? <div class={`pane-message ${error ? 'error' : ''}`}>{error || t('Loading…')}</div> : <MarkdownPreview tab={tab} bar={rail.bar('rendered')} text={text} onUserScroll={() => { rail.moved(); follow('preview'); }} />} />
      {tab.changesOpen && <MarkdownChanges tab={tab} />}
      {rail.rail}
    </div>
  );
}

/** Cmd/Ctrl+Alt+J in a Markdown tab: source → preview, or preview → source. */
export function syncMarkdown(tab) {
  const el = document.activeElement;
  const ed = editorApis.get(tab.id)?.current?.editor?.();
  const pv = previewApis.get(tab.id)?.current;
  if (el && el.closest && el.closest('.md-source') && ed) {
    const cur = ed.cursor();
    if (!cur) return;
    const go = () => previewApis.get(tab.id)?.current?.scrollToLine(cur.line, 0, { flash: true });
    if (tab.view === 'source') { updateTab(tab.id, { view: 'split', previewReveal: { line: cur.line, at: Date.now() } }); return; }
    go();
    return;
  }
  const line = pv && pv.selectionLine();
  const target = line || (pv && pv.centerLine()?.line);
  if (target) updateTab(tab.id, { view: tab.view === 'preview' ? 'split' : tab.view, reveal: { file: tab.path, line: target, at: Date.now() } });
}

/** Keep a note's quotation if the source pane rewrites the file (used by notes.js). */

/** The latest agent round's changes to this file: rendered passages side by side, then the source diff. */
function MarkdownChanges({ tab }) {
  const repo = useStore((s) => s.repo);
  const round = useStore((s) => s.markdownRound);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [showSource, setShowSource] = useState(tab.reviewFirst === 'source');
  useEffect(() => {
    api.get('/api/markdown/changes', { repo: repo.path, path: tab.path }).then((r) => {
      setData(r);
      setError(null);
      // Seen: the count on the changes button clears (every device) until a new round changes the file.
      if (r && r.change) markMarkdownSeen(tab.path);
    }).catch((e) => setError(e.message));
  }, [tab.path, round && round.at]);
  const resolveImage = (u) => {
    if (!u) return '';
    if (/^https?:\/\//i.test(u)) return u;
    const rel = u.startsWith('/') ? u : resolveRelative(tab.path, decodeURI(u));
    return rel == null ? '' : api.rawUrl({ repo: repo.path, path: rel });
  };
  const close = () => updateTab(tab.id, { changesOpen: false, reviewFirst: null });
  const head = (
    <div class="dock-head">
      <span class="dock-title">{t('Changes in the latest round')}</span>
      {data && data.round && <span class="muted small">{agentName(data.round.agent)} · {new Date(data.round.endedAt).toLocaleString(uiLocale())}</span>}
      <span class="spacer" />
      {data && data.change && <button class={`btn small ${showSource ? 'on' : ''}`} onClick={() => setShowSource(!showSource)}>{showSource ? t('Rendered first') : t('Source first')}</button>}
      <button class="btn icon tiny" title={t('Close')} aria-label={t('Close the comparison')} onClick={close}>×</button>
    </div>
  );
  if (error) return <div class="changes-dock md-changes">{head}<div class="error pad">{error}</div></div>;
  if (!data) return <div class="changes-dock md-changes">{head}<div class="muted pad">{t('Loading…')}</div></div>;
  if (!data.round) return <div class="changes-dock md-changes empty">{head}<div class="muted pad" data-empty="no-round">{t('No agent round yet. Changes appear here after an agent turn in this repository.')}</div></div>;
  if (!data.change) return <div class="changes-dock md-changes empty">{head}<div class="muted pad" data-empty="unchanged">{t('The latest round did not change this file.')}</div></div>;
  const rendered = data.change.passages.map((p, i) => (
    <div key={i} class="md-change" data-passage={i}>
      <div class="md-change-side before"><button class="md-change-label linkish" data-compare="before" title={t('Open the complete sources side by side (read-only)')} onClick={() => openSourceCompare({ kind: 'markdown', file: tab.path, side: 'before', line: p.oldStart })}>{t('Before')} · {t('line {n}', { n: p.oldStart })}</button><div class="md-doc" dangerouslySetInnerHTML={{ __html: p.before ? renderMarkdownDocument(p.before, { resolveImage }) : `<p class="muted">${t('(nothing)')}</p>` }} /></div>
      <div class="md-change-side after"><button class="md-change-label linkish" data-compare="after" title={t('Open the complete sources side by side (read-only)')} onClick={() => openSourceCompare({ kind: 'markdown', file: tab.path, side: 'after', line: p.newStart })}>{t('After')} · {t('line {n}', { n: p.newStart })}</button><div class="md-doc" dangerouslySetInnerHTML={{ __html: p.after ? renderMarkdownDocument(p.after, { resolveImage }) : `<p class="muted">${t('(removed)')}</p>` }} /></div>
    </div>
  ));
  const diff = (
    <div class="md-source-diff" data-diff>
      {data.change.passages.map((p, i) => (
        <div key={i} class="diff-hunk">
          {p.diff.map((d, k) => <div key={k} class={`diff-line ${d.type}`} onClick={() => d.type === 'ins' && updateTab(tab.id, { view: tab.view === 'preview' ? 'split' : tab.view, reveal: { file: tab.path, line: d.line, at: Date.now() } })}><span class="diff-num">{d.line}</span><span class="diff-mark">{d.type === 'del' ? '−' : '+'}</span><span class="diff-text">{d.text || ' '}</span></div>)}
        </div>
      ))}
    </div>
  );
  return (
    <div class="changes-dock md-changes">
      {head}
      <div class="md-changes-body">
        {showSource ? <>{diff}<details class="md-changes-fold"><summary>{t('Rendered comparison')}</summary>{rendered}</details></> : <>{rendered}<details class="md-changes-fold" open><summary>{t('Source diff')}</summary>{diff}</details></>}
      </div>
    </div>
  );
}
