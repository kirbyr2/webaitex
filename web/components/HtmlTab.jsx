// Static HTML files: Source, Preview and Split in one tab.
//
// The preview is the browser's own rendering of the file in a sandboxed frame
// (no scripts; same origin so the reader can read selections and positions;
// modals only so that Print… can print the frame's own document).
// Every start tag carries its source line (data-wl), which Notes, navigation
// in both directions and Find use. Relative images, styles and pages load
// through signed /r/ links bound to this session and repository; "Open HTML
// in browser" opens the same link in a new tab, sandboxed away from the
// workbench.
import { useMidKept } from '../midpos.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { NoteMarks, sourceNotesOf } from './NoteMarks.jsx';
import { markerOffsets } from '../notemarks.js';
import { api } from '../api.js';
import { loadText } from '../doccache.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { flushPosition, updateTab, openPath, openIndependentPreview, updateNote, toast, getDraft } from '../actions.js';
import { noteKey } from '../notekeys.js';
import { editorApis, previewApis } from '../panes.js';
import { previewDocument } from '../../shared/htmlannotate.js';
import { rectangleHandle, dragRectangle } from '../pdf/rectangle.js';
import { usePreviewGestures, caretAt, selectFromLink } from '../gestures.js';
import { quoteInRect } from '../rectquote.js';
import { noteColor } from '../pdf/PdfViewer.jsx';
import { createSourceNote, locateNote } from '../notes.js';
import { TextFilePane } from './TextFilePane.jsx';
import { NoteEditor } from './NoteEditor.jsx';
import { Toolbar, SplitBody } from './DocToolbar.jsx';
import { PagePane } from './PageFrames.jsx';
import { goToAnchor, htmlView, isPage, pageOf, runPage, startPage, stopPage } from '../pages.js';
import { hasScripts, isExplainPage } from '../../shared/explain.js';
import { DocFind } from './DocFind.jsx';
import { lastZone } from '../focuszone.js';
import { openContextMenu } from './ContextMenu.jsx';
import { keyBinding, matchesKey, isMac } from '../prefs.js';
import { forwardFrameButton, forwardFrameKey } from '../shortcuts.js';
import { toggleElementSelection } from '../drafts.js';
import { captureBlock, blockScrollTop, explicitNavigation, backToTopOffered, handledRequests, doneRequest } from '../readpos.js';
import { notInPreview } from '../linkplace.js';
import { ReturnButton } from './ReturnButton.jsx';
import { getReturn, setReturn, useReturn, useSwapper } from '../returnpos.js';
import { BackToTop } from './BackToTop.jsx';
import { NotePopup } from './NotePopup.jsx';
import { useNoTouchPan } from '../touchpan.js';
import { usePageZoom } from '../pagezoom.js';
import { onTwoFingers, onZoomGesture } from '../pinchzoom.js';
import { anchorContent, anchoredRect, nodePath, resolvePath } from '../rectanchor.js';
import { PageZoomBadge } from './PageZoomBadge.jsx';
import { askPeek, closePeek, openPeek } from '../peek.js';
import { wholeReading } from '../peekread.js';
import { dropIds, fewBlocks, quietCopy } from '../peekpaper.js';

const PREVIEW_STYLE = `
html { overflow-y: hidden !important; touch-action: manipulation; }
::highlight(doc-find) { background-color: rgba(255, 213, 79, .55); }
::highlight(doc-find-current) { background-color: rgba(255, 140, 0, .75); }
::highlight(html-note) { background-color: rgba(26, 95, 240, .22); }
::highlight(html-note-dim) { background-color: rgba(26, 95, 240, .09); }
a { -webkit-user-drag: none; }
[data-webaitex-anchor-preview] { position: fixed; z-index: 2147483647; box-sizing: border-box; width: 460px; max-width: 100%; overflow: hidden; background: #fff; color: #111; border: 1px solid #c8ccd4; border-radius: 8px; box-shadow: 0 8px 28px rgba(15,23,42,.22); padding: 10px 12px; font-size: 0.9em; }
[data-webaitex-anchor-preview] > div { overflow: hidden; }
[data-webaitex-anchor-preview] > div > div { position: relative; }
[data-webaitex-anchor-preview].peek-read .peek-mark { background-color: rgba(255, 213, 79, .28); }
`;

// Resource bases per repository (signed, renewed before they expire).
const bases = new Map(); // repo -> { base, until }
async function resourceBase(repo) {
  const c = bases.get(repo);
  if (c && Date.now() < c.until) return c.base;
  const r = await api.post('/api/html/token', { repo });
  bases.set(repo, { base: r.base, until: Date.now() + Math.max(60_000, r.ttlMs - 3600_000) });
  return r.base;
}
const encPath = (p) => p.split('/').map(encodeURIComponent).join('/');
const dirOf = (p) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/') + 1) : '');

/** Open the file as a standalone page (relative resources resolved, scripts sandboxed). */
export async function openHtmlInBrowser(path) {
  const repo = getState().repo;
  try { window.open(`${await resourceBase(repo.path)}${encPath(path)}`, '_blank', 'noopener'); }
  catch (e) { toast(e.message, 'error'); }
}

const lineOf = (node) => {
  const el = node && (node.nodeType === 1 ? node : node.parentElement);
  const w = el && el.closest('[data-wl]');
  return w ? Number(w.getAttribute('data-wl')) : null;
};
/**
 * The source line of one character of the rendered page: the end line of the
 * nearest preceding start tag plus the line breaks of the text and comments
 * between that tag and the character (text nodes keep the source's breaks).
 */
export function charLine(node, offset = 0) {
  if (!node) return null;
  if (node.nodeType !== 3) return lineOf(node);
  const doc = node.ownerDocument;
  const count = (x) => { let k = 0; for (let i = 0; i < x.length; i += 1) if (x.charCodeAt(i) === 10) k += 1; return k; };
  let nl = count(node.nodeValue.slice(0, offset));
  const w = doc.createTreeWalker(doc.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT | NodeFilter.SHOW_COMMENT);
  w.currentNode = node;
  for (let p = w.previousNode(); p; p = w.previousNode()) {
    if (p.nodeType === 1) {
      if (!p.hasAttribute('data-wl')) continue; // implied by the parser (tbody, body, …)
      return Number(p.getAttribute('data-wle') || p.getAttribute('data-wl')) + nl;
    }
    nl += p.nodeType === 8 ? count(p.data) : count(p.nodeValue);
  }
  return lineOf(node);
}
const isSkipped = (el) => !!(el && el.closest && el.closest('[data-webaitex-anchor-preview], head, script, style, noscript, template'));

/** The first selected non-whitespace character of a range: its text node and offset. */
function firstInkOf(range) {
  const doc = range.startContainer.ownerDocument;
  const root = range.commonAncestorContainer.nodeType === 1 ? range.commonAncestorContainer : range.commonAncestorContainer.parentNode;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!range.intersectsNode(n) || isSkipped(n.parentElement)) continue;
    const from = n === range.startContainer ? range.startOffset : 0;
    const to = n === range.endContainer ? range.endOffset : n.nodeValue.length;
    for (let i = from; i < to; i += 1) if (!/\s/.test(n.nodeValue[i])) return { node: n, offset: i };
  }
  return null;
}

/** Text characters inside a rectangle of the frame (see rectquote.js). */
export const charactersInRect = (doc, rect) => quoteInRect(doc.body, rect, isSkipped);

export function HtmlPreview({ tab, text }) {
  const repo = useStore((s) => s.repo);
  const notes = useStore((s) => getDraft(s).notes) || [];
  const activeId = useStore((s) => s.activeNoteId);
  const popupId = useStore((s) => s.popupNoteId);
  const scrollRef = useRef();
  const frameRef = useRef();
  const [base, setBase] = useState(null);
  const [height, setHeight] = useState(400);
  const [loaded, setLoaded] = useState(0);
  const [drag, setDrag] = useState(null);
  const [geom, setGeom] = useState(null);
  const [others, setOthers] = useState([]); // [{ note, box }]: the other Notes of this file (update29)
  const [flash, setFlash] = useState(null);
  const saved = useReturn(tab.id); // the one return position of this tab: { top } (returnpos.js)
  const start = useRef(null);
  // Two factors (update39): the text size makes everything larger within the same width, which breaks the lines
  // anew (the frame is laid out narrower and drawn larger); the page zoom draws that page larger.
  const textZoom = tab.mdZoom || 1;
  const pageRef = useRef();
  const widthRef = useRef(); // as wide as the page is by itself
  const [width, setWidth] = useState(0);
  const page = usePageZoom({ tab, scrollRef, frameRef: pageRef, fit: () => {}, onScrolled: () => { programmaticAt.current = performance.now() + 250; restore.current.user = true; },
    leftOf: (w, view) => 44 + Math.max(0, (view - 72 - w) / 2), onPinch: () => { start.current = null; setDrag(null); } }); // (its margins: .html-page)
  const zoom = textZoom * page.k;
  useLayoutEffect(() => {
    const measure = () => { const w = widthRef.current ? widthRef.current.getBoundingClientRect().width : 0; if (w) setWidth(w); };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(widthRef.current);
    return () => ro.disconnect();
  }, []);
  const tool = tab.tool || 'normal';
  useNoTouchPan(scrollRef, tool === 'rect');
  const numbered = notes.map((n, i) => ({ ...n, num: i + 1 }));
  const active = numbered.find((n) => n.id === activeId && n.origin === 'source' && n.source?.file === tab.path) || null;

  useEffect(() => { (tab.source ? tab.source.base() : resourceBase(repo.path)).then(setBase).catch((e) => toast(e.message, 'error')); }, [tab.source ? tab.path : repo.path]);
  // Refresh after edits (debounced while typing); the reading position is kept.
  const [shownText, setShownText] = useState(text);
  useEffect(() => { const id = setTimeout(() => setShownText(text), shownText == null ? 0 : 350); return () => clearTimeout(id); }, [text]);
  // An absolute <base>: Chrome's preload scanner resolves a srcdoc frame's
  // relative URLs against the parent page unless the base is absolute, which
  // costs a failed request per stylesheet and image.
  const srcdoc = useMemo(() => (base && shownText != null ? previewDocument(shownText, { base: new URL(`${base}${encPath(dirOf(tab.path))}`, location.href).href, style: PREVIEW_STYLE }) : null), [base, shownText, tab.path]);
  const keepTop = useRef(null);
  useLayoutEffect(() => { if (scrollRef.current) keepTop.current = scrollRef.current.scrollTop; }, [srcdoc]);

  const doc = () => frameRef.current && frameRef.current.contentDocument;
  const frameRect = () => frameRef.current.getBoundingClientRect();
  // Reading position: the paragraph at the top of the viewport (see readpos.js).
  const posTimer = useRef(null);
  const restore = useRef({ done: false, user: false });
  const blockTop = (el) => { const s = scrollRef.current; return frameRect().top - s.getBoundingClientRect().top + s.scrollTop + el.getBoundingClientRect().top * zoom; };
  const savePosition = () => {
    clearTimeout(posTimer.current);
    posTimer.current = setTimeout(() => {
      posTimer.current = null;
      const d = doc();
      if (!scrollRef.current || !d || !d.body || tab.readOnly) return;
      const pos = captureBlock(d.body, scrollRef.current.scrollTop, blockTop, zoom);
      const live = getState().tabs.find((x) => x.id === tab.id);
      if (pos && live && JSON.stringify(live.readPos) !== JSON.stringify(pos)) updateTab(tab.id, { readPos: pos });
    }, 150);
  };
  // Closing the tab saves a pending position at once.
  useEffect(() => {
    const flush = (e) => {
      if ((e.detail != null && e.detail !== tab.id) || !posTimer.current) return;
      clearTimeout(posTimer.current);
      posTimer.current = null;
      const d = doc();
      if (!scrollRef.current || !d || !d.body || tab.readOnly) return;
      const pos = captureBlock(d.body, scrollRef.current.scrollTop, blockTop, zoom);
      if (pos) updateTab(tab.id, { readPos: pos });
    };
    window.addEventListener('webaitex:flush-position', flush);
    return () => window.removeEventListener('webaitex:flush-position', flush);
  });
  const [topAt, setTopAt] = useState(null); // Back to top after a restored position
  const programmaticAt = useRef(0);
  const applySaved = () => {
    const d = doc();
    if (!scrollRef.current || !d || !d.body || restore.current.user || !tab.readPos) return;
    const top = blockScrollTop(d.body, tab.readPos, blockTop, zoom);
    if (top == null) return;
    programmaticAt.current = performance.now() + 250;
    scrollRef.current.scrollTop = top;
  };
  useMidKept(scrollRef, pageRef, () => { const d = doc(); return d && d.body; }, blockTop, zoom, () => { programmaticAt.current = performance.now() + 250; restore.current.user = true; }, !!srcdoc && !!loaded);
  const toContent = (clientX, clientY) => { const r = frameRect(); return { x: (clientX - r.left) / zoom, y: (clientY - r.top) / zoom }; };
  // Frame client coordinates → content coordinates (the frame is as tall as its content).
  const frameContent = (x, y) => { const d = doc(); const se = d && d.scrollingElement; return { x: x + (se ? se.scrollLeft : 0), y: y + (se ? se.scrollTop : 0) }; };
  const contentSize = () => { const d = doc(); return { w: d ? d.documentElement.scrollWidth : 800, h: height }; };
  const scrollToY = (y, center = true) => {
    const el = scrollRef.current;
    if (!el) return;
    restore.current.user = true;
    el.scrollTop = Math.max(0, y * zoom - (center ? el.clientHeight / 2 : 24));
  };
  // Another text size: the passage at the top stays there (also once the frame has its new height).
  const sizeShown = useRef({ z: textZoom, at: 0 });
  useLayoutEffect(() => {
    const s = sizeShown.current;
    if (s.z !== textZoom) { s.z = textZoom; s.at = performance.now(); }
    const d = doc();
    if (!d || !d.body || !tab.readPos || !s.at || performance.now() - s.at > 600) return;
    const top = blockScrollTop(d.body, tab.readPos, blockTop, zoom);
    if (top == null) return;
    programmaticAt.current = performance.now() + 250;
    scrollRef.current.scrollTop = top;
  }, [textZoom, height]);
  const elementForLine = (line) => {
    const d = doc();
    if (!d) return null;
    let best = null; let bestLine = -1;
    for (const el of d.body ? d.body.querySelectorAll('[data-wl]') : []) {
      const l = Number(el.getAttribute('data-wl'));
      if (l <= line && l > bestLine && el.getClientRects().length) { best = el; bestLine = l; }
    }
    return best;
  };
  const revealSource = (line) => updateTab(tab.id, { view: tab.view === 'preview' ? 'split' : tab.view, reveal: { file: tab.path, line, at: Date.now() } });

  // Jump within the page; the position left is the return position.
  const jumpTo = (el) => {
    setReturn(tab.id, page.place());
    const b = el.getBoundingClientRect();
    scrollToY(b.top, false);
    revealStart(el);
    setFlash({ y: b.top, h: Math.max(18, b.height), at: Date.now() });
    setTimeout(() => setFlash(null), 1400);
  };
  const swapReturn = () => {
    const r = getReturn(tab.id);
    const s = scrollRef.current;
    if (!r || !s || !s.offsetParent) return false;
    const cur = page.place();
    page.goTo(r.pos);
    setReturn(tab.id, cur, { swapped: true });
    return true;
  };
  const swapRef = useRef(null);
  swapRef.current = swapReturn;
  useSwapper(tab.id, swapRef);
  const anchorTarget = (id) => {
    const d = doc();
    if (!d || !id) return null;
    return d.getElementById(id) || d.getElementsByName(id)[0] || null;
  };

  // A page zoomed wider than the view: sideways too. (From the page's left edge, on screen.)
  const revealAcross = (left, right) => {
    const s = scrollRef.current; const r = s.getBoundingClientRect(); const o = frameRect().left - r.left;
    if (o + left < 0 || o + right > s.clientWidth) s.scrollLeft += o + left - Math.max(20, (s.clientWidth - (right - left)) / 2);
  };
  // A place gone to, at the left of such a page: where its text begins too.
  const revealStart = (el) => {
    const s = scrollRef.current;
    if (page.k === 1 || s.scrollWidth <= s.clientWidth) return;
    const r = el.ownerDocument.createRange();
    r.selectNodeContents(el);
    const b = r.getBoundingClientRect();
    revealAcross(b.left * zoom, Math.min(b.right * zoom, b.left * zoom + s.clientWidth - 40));
  };
  const api0 = {
    findRoot: () => doc() && doc().body,
    findWin: () => frameRef.current && frameRef.current.contentWindow,
    revealRange: (range) => {
      const b = range.getBoundingClientRect();
      const s = scrollRef.current;
      const top = b.top * zoom; const bottom = b.bottom * zoom;
      if (top < s.scrollTop + 20 || bottom > s.scrollTop + s.clientHeight - 20) s.scrollTop = Math.max(0, top - s.clientHeight / 2);
      revealAcross(b.left * zoom, b.right * zoom);
    },
    scrollToLine(line, { flash: doFlash = true, endLine = null } = {}) {
      const el = elementForLine(line);
      if (!el) return false;
      const b = el.getBoundingClientRect();
      const bottom = Math.max(b.bottom, endLine > line ? elementForLine(endLine).getBoundingClientRect().bottom : 0);
      scrollToY(b.top + Math.min(b.height, 40) / 2);
      if (doFlash) revealStart(el);
      if (doFlash) { setFlash({ y: b.top, h: Math.max(16, bottom - b.top), at: Date.now() }); setTimeout(() => setFlash(null), 1600); }
      return true;
    },
    selectionLine() {
      const d = doc();
      const sel = d && d.getSelection();
      if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
      const n = firstInkOf(sel.getRangeAt(0));
      return n ? charLine(n.node, n.offset) : lineOf(sel.anchorNode);
    },
    centerLine() {
      const d = doc();
      const s = scrollRef.current;
      if (!d || !s) return null;
      const y = (s.scrollTop + s.clientHeight / 2) / zoom;
      const el = d.elementFromPoint(Math.min(40, d.documentElement.clientWidth / 2), y);
      return el ? lineOf(el) : null;
    },
    swapReturn,
    anchor(id) { const el = anchorTarget(id); if (el) jumpTo(el); return !!el; },
  };
  useEffect(() => { previewApis.set(tab.id, { current: api0 }); return () => previewApis.delete(tab.id); });

  // Source → preview reveal requests and anchors from other tabs.
  useEffect(() => {
    const req = tab.previewReveal;
    if (!req || !loaded) return undefined;
    if (req.noteId) return undefined; // handled with the Note's geometry below
    if (doneRequest(req)) return undefined;
    const id = setTimeout(() => {
      handledRequests.add(req);
      if (req.block) { restore.current.user = false; applySaved(); restore.current.user = true; scrollRef.current.scrollLeft = req.left || 0; return; } // (where it was read before)
      if (req.anchor) { api0.anchor(req.anchor); return; }
      if (req.line && !api0.scrollToLine(req.line, { flash: req.flash !== false, endLine: req.endLine }) && req.link && tab.view === 'preview') notInPreview(tab, req);
    }, 40);
    return () => clearTimeout(id);
  }, [tab.previewReveal && tab.previewReveal.at, loaded]);
  // A Note located from its card: scroll to its annotation once its geometry is known.
  useEffect(() => {
    const req = tab.previewReveal;
    if (!req || !req.noteId || !geom || !active || active.id !== req.noteId) return undefined;
    const id = setTimeout(() => { scrollToY(geom.y + geom.h / 2); revealAcross(geom.x * zoom, (geom.x + geom.w) * zoom); }, 50);
    return () => clearTimeout(id);
  }, [tab.previewReveal && tab.previewReveal.at, geom && geom.y, active && active.id]);

  const create = (info, existingId) => {
    if (tab.readOnly) return null;
    if (existingId) {
      updateNote(existingId, { kind: info.kind, quote: info.quote, source: { file: tab.path, startLine: info.line, endLine: info.line }, preview: info.preview });
      setState({ activeNoteId: existingId, popupNoteId: existingId });
      return;
    }
    const id = createSourceNote(tab, tab.path, { kind: info.kind, quote: info.quote, startLine: info.line, endLine: info.line }, true);
    updateNote(id, { pane: 'preview', preview: info.preview });
  };

  /** A Note for the selection in the frame; false when there is none. */
  const textNote = () => {
    const d = doc();
    const sel = d && d.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    const r = sel.getRangeAt(0);
    let quote = sel.toString().replace(/[ \t]+\n/g, '\n').trim();
    let line = null;
    const ink = firstInkOf(r);
    if (ink) line = charLine(ink.node, ink.offset);
    if (!quote) {
      // An image-only selection: the image's line.
      const img = [...d.images].find((im) => r.intersectsNode(im));
      if (!img) return false;
      quote = `[image: ${img.getAttribute('alt') || img.getAttribute('src') || ''}]`;
      line = lineOf(img);
    }
    if (!line) line = lineOf(r.startContainer) || 1;
    const saved = { start: { path: nodePath(d, r.startContainer), offset: r.startOffset }, end: { path: nodePath(d, r.endContainer), offset: r.endOffset } };
    sel.removeAllRanges();
    create({ kind: 'text', quote, line, preview: { sel: saved } });
    return true;
  };

  // What a box holds, to surround it again when the lines break elsewhere (rectanchor.js).
  const anchorOf = (rect) => { const d = doc(); const a = anchorContent(d, rect, { skip: isSkipped }); return a && { ...a, at: { w: d.documentElement.clientWidth } }; };
  const rectOf = (d, n) => {
    const { rect, anchor } = n.preview;
    if (!anchor || anchor.at.w === d.documentElement.clientWidth) return rect;
    return anchoredRect(d, anchor) || rect;
  };

  /** A rectangle Note: only the characters inside the box (re-evaluated after a move, resize or zoom). */
  const rectNote = (rect, existingId) => {
    const d = doc();
    if (!d) return;
    const { text: quote0, first } = charactersInRect(d, rect);
    let quote = quote0;
    let line = first ? charLine(first.node, first.offset) : null;
    if (!quote) {
      const img = [...d.images].find((im) => { const b = im.getBoundingClientRect(); return b.right > rect.x && b.left < rect.x + rect.w && b.bottom > rect.y && b.top < rect.y + rect.h; });
      if (!img && !existingId) return;
      if (img) { quote = `[image: ${img.getAttribute('alt') || img.getAttribute('src') || ''}]`; line = lineOf(img); }
    }
    if (!line) { const el = d.elementFromPoint(rect.x + 2, rect.y + 2); line = (el && lineOf(el)) || 1; }
    create({ kind: 'rect', quote, line, preview: { rect, anchor: anchorOf(rect) } }, existingId);
  };

  /** An insertion Note at a point of the frame (a Create Note click outside a selection). */
  const pointNote = (x, y) => {
    const d = doc();
    if (!d) return;
    const c = caretAt(d.body || d.documentElement, x, y);
    if (!c) return;
    const text = c.node.nodeValue || '';
    const a = Math.max(0, c.offset - 30);
    const quote = `${text.slice(a, c.offset)}▏${text.slice(c.offset, c.offset + 30)}`.replace(/\s+/g, ' ').trim();
    const line = charLine(c.node, c.offset) || 1;
    const at = { path: nodePath(d, c.node), offset: c.offset };
    create({ kind: 'point', quote, line, preview: { sel: { start: at, end: at } } });
  };

  // Pointer-mode gestures in the frame: the same bindings, enabled state,
  // threshold and click-versus-drag rules as the PDF (see gestures.js).
  const frameRoot = useRef(null);
  usePreviewGestures(frameRoot, {
    active: () => getToolRef.current() === 'normal' && !tab.readOnly,
    textCommit: () => { textNote(); },
    rectUpdate: (g, x, y) => setDrag(dragRectangle(frameContent(g.x0, g.y0), frameContent(x, y), contentSize())),
    rectCommit: (g, x, y) => {
      setDrag(null);
      const rect = dragRectangle(frameContent(g.x0, g.y0), frameContent(x, y), contentSize());
      if (rect.w >= 2 && rect.h >= 2) rectNote(rect);
    },
    cancel: () => setDrag(null),
    note: (e, { inSelection }) => {
      // A middle click on a link follows it (ordinary click behaviour).
      if (e.button === 1 && e.target.closest && e.target.closest('a[href]')) return;
      if (inSelection && textNote()) return;
      pointNote(e.clientX, e.clientY);
    },
  });

  // Geometry of a Note in the frame's coordinates: { box, range }.
  const noteGeom = (d, n) => {
    const p = n.preview;
    let box = null;
    let range = null;
    if (p && p.sel) {
      const a = resolvePath(d, p.sel.start.path);
      const b = resolvePath(d, p.sel.end.path);
      if (a && b) {
        try {
          const r = d.createRange();
          r.setStart(a, Math.min(p.sel.start.offset, a.length ?? a.childNodes.length));
          r.setEnd(b, Math.min(p.sel.end.offset, b.length ?? b.childNodes.length));
          range = r;
          const bb = r.getBoundingClientRect();
          box = { x: bb.left, y: bb.top, w: bb.width, h: bb.height };
        } catch { /* stale */ }
      }
    }
    if (p && p.rect) box = rectOf(d, n);
    if (!box && n.source) {
      const el = elementForLine(n.source.startLine);
      if (el) { const bb = el.getBoundingClientRect(); box = { x: 0, y: bb.top - 2, w: d.documentElement.scrollWidth, h: bb.height + 4, lines: true }; }
    }
    return { box, range };
  };
  // Every Note of this file (update29): the current one as before, the others lighter.
  const fileNotes = numbered.filter((n) => n.origin === 'source' && n.source?.file === tab.path);
  const marksKey = JSON.stringify([activeId, fileNotes.map((n) => [n.id, n.num, n.preview, n.source && n.source.startLine])]);
  useLayoutEffect(() => {
    const d = doc();
    const w = frameRef.current && frameRef.current.contentWindow;
    const reg = w && w.CSS && w.CSS.highlights;
    if (!d) { setGeom(null); setOthers([]); if (reg) { reg.delete('html-note'); reg.delete('html-note-dim'); } return; }
    const rest = [];
    const dim = [];
    let mine = null;
    for (const n of fileNotes) {
      const g = noteGeom(d, n);
      if (n.id === (active && active.id)) { mine = g; continue; }
      if (g.range) dim.push(g.range);
      if (g.box) rest.push({ note: n, box: g.box });
    }
    if (reg && w.Highlight) {
      if (mine && mine.range) reg.set('html-note', new w.Highlight(mine.range)); else reg.delete('html-note');
      if (dim.length) reg.set('html-note-dim', new w.Highlight(...dim)); else reg.delete('html-note-dim');
    }
    setGeom(mine ? mine.box : null);
    setOthers(rest);
  }, [marksKey, loaded, textZoom, width, height]);

  // The frame: size, events (links, Notes, keys), the zone for Find. Its listeners outlive this drawing: what they do is asked of the last one (its zoom, view and Notes).
  const now = useRef({});
  now.current = { jumpTo, textNote, revealSource, swapReturn, api0 };
  const onLoad = () => {
    const f = frameRef.current;
    const d = f && f.contentDocument;
    if (!d) return;
    frameRoot.current = d.documentElement;
    const fit = () => { const h = Math.max(d.documentElement.scrollHeight, d.body ? d.body.scrollHeight : 0, 200); setHeight(h); };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(d.documentElement);
    if (d.body) ro.observe(d.body);
    for (const img of d.images) img.addEventListener('load', fit);
    if (keepTop.current != null && scrollRef.current) { const top = keepTop.current; requestAnimationFrame(() => { if (scrollRef.current) scrollRef.current.scrollTop = top; }); }
    // First load: the saved reading position, after layout (and again as images load).
    if (!restore.current.done) {
      restore.current.done = true;
      if (!tab.readPos || explicitNavigation(tab)) { restore.current.user = true; backToTopOffered.add(tab.id); }
      else {
        const again = () => requestAnimationFrame(() => requestAnimationFrame(applySaved));
        again();
        // Back to top, once per tab, when the restored position lies away from the top.
        if (!backToTopOffered.has(tab.id) && !tab.guest) {
          backToTopOffered.add(tab.id);
          setTopAt(Date.now());
        }
        for (const img of d.images) img.addEventListener('load', again);
        setTimeout(() => { restore.current.user = true; }, 4000);
      }
    }
    // A pinch or Ctrl/Cmd + wheel over the frame, at its place in the window.
    const inWindow = (x, y) => { const r = f.getBoundingClientRect(); const k = r.width / f.offsetWidth; return { x: r.left + x * k, y: r.top + y * k }; };
    onZoomGesture(d, (k, x, y) => { const p = inWindow(x, y); page.step(k, p.x, p.y); });
    onTwoFingers(d, page.fingers, inWindow);
    let down = null;
    const hidePreview = () => closePeek(peeks.current);
    // Every press is remembered (also after its release) with the link it started on and
    // whether it crossed the drag threshold: a drag never follows a link.
    let press = null;
    const onPeek = (e) => !!e.target.closest?.('[data-peek]'); // (a press in the hover preview is its own: a scroll bar)
    d.addEventListener('pointerdown', (e) => {
      if (onPeek(e)) { down = null; press = null; return; }
      window.dispatchEvent(new CustomEvent('webaitex:zone', { detail: { kind: 'doc', pane: 'preview', tabId: tab.id } }));
      down = { x: e.clientX, y: e.clientY, button: e.button };
      press = { x: e.clientX, y: e.clientY, link: e.altKey ? null : (e.target.closest && e.target.closest('a[href]')) || null, dragged: false };
      const onLink = e.target.closest && e.target.closest('a[href]');
      const tl = getToolRef.current();
      if (onLink && e.button === 0 && !e.shiftKey && !(e.metaKey || e.ctrlKey) && (tl === 'normal' || tl === 'text') && d.body) selectFromLink(d.body, e);
      hidePreview();
      if (getState().popupNoteId) setState({ popupNoteId: null });
    }, true);
    d.addEventListener('pointermove', (e) => { if (press && e.buttons && !press.dragged && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) { press.dragged = true; hidePreview(); } }, true);
    const moved = (e) => (press ? press.dragged || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4 : false);
    // Plain click: follow here (an anchor of this page) or open the project document's tab.
    // newTab (middle-click, Cmd/Ctrl+click; Shift for the foreground): an independent preview.
    const follow = (a, { newTab = false, background = false } = {}) => {
      const href = a.getAttribute('href') || '';
      let u;
      try { u = new URL(href, `http://repo.invalid/${encPath(tab.path)}`); } catch { return; }
      if (u.host !== 'repo.invalid') { window.open(a.href, '_blank', 'noopener,noreferrer'); return; }
      const rel = href.startsWith('#') ? tab.path : decodeURIComponent(u.pathname.slice(1));
      const anchor = u.hash ? decodeURIComponent(u.hash.slice(1)) : null;
      hidePreview();
      if (rel === tab.path && !newTab) { if (anchor) { const el = anchorTarget(anchor); if (el) now.current.jumpTo(el); } return; }
      if (tab.readOnly) { if (tab.guest && tab.onDenied && rel !== tab.path) tab.onDenied(rel); return; } // a single shared or previewed page
      if (newTab) openIndependentPreview(rel, { anchor, background });
      else openPath(rel, { anchor });
    };
    d.addEventListener('click', (e) => {
      const a = (e.target.closest && e.target.closest('a[href]')) || (press && press.link);
      const mod = isMac ? e.metaKey : e.ctrlKey;
      if (a && !e.altKey) {
        e.preventDefault();
        if (moved(e)) return; // a drag across a link selects text or draws instead
        follow(a, { newTab: mod || e.shiftKey, background: mod && !e.shiftKey });
        return;
      }
      // Option / Alt ignores links: no navigation and no browser download; the off-link action applies.
      if (a) e.preventDefault();
      if (mod && !moved(e)) { const l = lineOf(e.target); if (l) now.current.revealSource(l); }
    }, true);
    d.addEventListener('auxclick', (e) => {
      if (e.button !== 1 || e.altKey) return;
      const a = (press && press.link) || (e.target.closest && e.target.closest('a[href]'));
      if (!a) return;
      e.preventDefault();
      if (moved(e)) return; // a middle drag across a link selects or draws instead
      follow(a, { newTab: true, background: !e.shiftKey });
    }, true);
    d.addEventListener('mousedown', (e) => { if (e.button === 1 && e.target.closest && e.target.closest('a[href]')) e.preventDefault(); }, true);
    d.addEventListener('pointerup', (e) => {
      if (onPeek(e)) return;
      if (e.button === 0 && getToolRef.current() === 'normal') window.dispatchEvent(new CustomEvent('webaitex:preview-action', { detail: tab.id }));
      if (getToolRef.current() !== 'text' || !moved(e)) { down = null; return; }
      down = null;
      setTimeout(() => now.current.textNote(), 0);
    }, true);
    d.addEventListener('contextmenu', (e) => {
      const sel = d.getSelection();
      if (!sel || sel.isCollapsed) return;
      e.preventDefault();
      const r = f.getBoundingClientRect();
      openContextMenu({ x: r.left + e.clientX * zoomRef.current, y: r.top + e.clientY * zoomRef.current }, [
        { label: t('Create Note'), onClick: () => now.current.textNote() },
        { label: t('Show source'), onClick: () => { const l = now.current.api0.selectionLine(); if (l) now.current.revealSource(l); } },
      ]);
    });
    // Same-page anchors preview on hover, and scrolling there the whole page (update42): in the frame, with the page's own styles.
    const visible = () => { // what is seen of the frame, in its own pixels
      const r = f.getBoundingClientRect(); const z = zoomRef.current;
      const box = (scrollRef.current || f).getBoundingClientRect();
      return { left: Math.max(0, box.left - r.left) / z, top: Math.max(0, box.top - r.top) / z, right: Math.min(r.width, box.right - r.left) / z, bottom: Math.min(r.height, box.bottom - r.top) / z };
    };
    d.addEventListener('mouseover', (e) => {
      const a = e.target.closest && e.target.closest('a[href^="#"]');
      if (!a || e.altKey || e.buttons) return;
      askPeek({
        key: a, owner: peeks.current, doc: d, over: (x) => a.contains(x.target), delay: 350, open: (ask) => {
          const from = anchorTarget(decodeURIComponent(a.getAttribute('href').slice(1)));
          if (!from) return;
          const until = fewBlocks(from);
          from.setAttribute('data-peek-from', ''); until.setAttribute('data-peek-until', '');
          const doc = quietCopy(d.body, 'script, style, noscript, template, [data-webaitex-anchor-preview]');
          from.removeAttribute('data-peek-from'); until.removeAttribute('data-peek-until');
          const page = d.createElement('div');
          page.append(...doc.childNodes);
          const target = page.querySelector('[data-peek-from]');
          const last = page.querySelector('[data-peek-until]') || target;
          dropIds(page);
          const el = d.createElement('div');
          el.setAttribute('data-webaitex-anchor-preview', '');
          el.setAttribute('aria-hidden', 'true');
          const view = d.createElement('div');
          el.append(view);
          const whole = wholeReading(view, page, target, { height: 238, until: last });
          const peek = openPeek({ ask, el, view, rects: () => [a.getBoundingClientRect()], room: visible, reading: () => whole });
          whole.show();
          peek.ready();
        },
      });
    });
    // Keys inside the frame: Find, the return swap and the sync shortcut.
    d.addEventListener('keydown', (e) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); window.dispatchEvent(new CustomEvent('webaitex:find', { detail: tab.id })); return; }
      if (matchesKey(e, keyBinding('returnSwap'))) { e.preventDefault(); now.current.swapReturn(); return; }
      if (matchesKey(e, keyBinding('sync'))) { e.preventDefault(); const l = now.current.api0.selectionLine() || now.current.api0.centerLine(); if (l) now.current.revealSource(l); return; }
      forwardFrameKey(e);
    });
    d.addEventListener('mouseup', forwardFrameButton);
    setLoaded((x) => x + 1);
  };
  const getToolRef = useRef(() => tool);
  const peeks = useRef({});
  useEffect(() => () => closePeek(peeks.current), []);
  getToolRef.current = () => tool;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // The return shortcut after a click in this preview (outside the frame).
  useEffect(() => {
    const onKey = (e) => {
      const z = lastZone();
      if (z.kind !== 'doc' || z.tabId !== tab.id || z.pane !== 'preview') return;
      if (matchesKey(e, keyBinding('returnSwap'))) { e.preventDefault(); swapReturn(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Rectangle tool: a capture layer over the frame.
  const onPointerDown = (e) => {
    if (e.button !== 0 || tool !== 'rect' || e.target.closest('.note-popup, .md-marker, .pdf-return')) return;
    const pt = toContent(e.clientX, e.clientY);
    const r = active && active.preview && active.preview.rect && geom;
    const handle = r ? rectangleHandle(r, pt, 5 / zoom) : null;
    start.current = { x: e.clientX, y: e.clientY, pt, pointer: e.pointerId, hit: handle ? { note: active, handle } : null };
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e) => {
    const s0 = start.current;
    const pt = toContent(e.clientX, e.clientY);
    if (s0 && s0.pointer === e.pointerId) { setDrag(dragRectangle(s0.pt, pt, contentSize(), s0.hit ? geom : undefined, s0.hit?.handle)); return; }
    const r = active && active.preview && active.preview.rect && geom;
    const handle = r ? rectangleHandle(r, pt, 5 / zoom) : null;
    e.currentTarget.style.cursor = handle ? (handle === 'move' ? 'move' : `${handle}-resize`) : 'crosshair';
  };
  const onPointerUp = (e) => {
    const s0 = start.current;
    if (!s0 || s0.pointer !== e.pointerId) return;
    start.current = null;
    setDrag(null);
    const movedBy = Math.hypot(e.clientX - s0.x, e.clientY - s0.y) > 4;
    if (!movedBy) { if (s0.hit) setState({ activeNoteId: s0.hit.note.id, popupNoteId: s0.hit.note.id }); return; }
    const rect = dragRectangle(s0.pt, toContent(e.clientX, e.clientY), contentSize(), s0.hit ? geom : undefined, s0.hit?.handle);
    if (!s0.hit && (rect.w < 2 || rect.h < 2)) return;
    rectNote(rect, s0.hit?.note.id);
  };

  const shown = active && geom;
  const offsets = markerOffsets([...(shown ? [{ id: active.id, y: geom.y * zoom }] : []), ...others.map((o) => ({ id: o.note.id, y: o.box.y * zoom }))]);
  return (
    <div class={`md-preview html-preview tool-${tool}`} data-find-pane="preview">
      <div class="md-scroll html-scroll" ref={scrollRef} tabIndex={0} style={{ overflowX: page.k > 1 ? 'auto' : 'hidden' }} onScroll={() => { if (performance.now() > programmaticAt.current) restore.current.user = true; savePosition(); page.seen(); }}>
        <div class="html-width" ref={widthRef} />
        <div class="html-page" ref={pageRef} style={{ height: `${height * zoom}px`, ...(page.k === 1 ? {} : { width: `${width * page.k}px`, marginLeft: `${44 + Math.max(0, (width - width * page.k) / 2)}px` }) }}>
          {srcdoc && <iframe ref={frameRef} class="html-frame" title={tab.title} sandbox="allow-same-origin allow-modals" srcdoc={srcdoc} onLoad={onLoad}
            style={{ width: width ? `${Math.floor(width / textZoom)}px` : `${100 / textZoom}%`, height: `${height}px`, transform: `scale(${zoom})` }} />}
          {!srcdoc && <div class="pane-message">{t('Loading…')}</div>}
          {tool === 'rect' && <div class="html-capture" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
            onPointerCancel={() => { start.current = null; setDrag(null); }} />}
          <div class="md-overlay html-overlay">
            {flash && <div class="md-flash" style={{ top: `${flash.y * zoom}px`, height: `${flash.h * zoom}px` }} />}
            {shown && geom.lines && <div class="md-note-lines" style={{ top: `${geom.y * zoom}px`, height: `${geom.h * zoom}px`, borderColor: noteColor(active.num) }} />}
            {shown && active.preview?.rect && <div class="md-note-rect" style={{ left: `${geom.x * zoom}px`, top: `${geom.y * zoom}px`, width: `${geom.w * zoom}px`, height: `${geom.h * zoom}px`, borderColor: noteColor(active.num), background: `${noteColor(active.num)}22` }} />}
            <NoteMarks items={others} zoom={zoom} offsets={offsets} />
            {shown && <button class="md-marker" data-note-id={active.id} style={{ top: `${geom.y * zoom}px`, background: noteColor(active.num), ...offsets(active.id) }}
              onPointerDown={(e) => { if (!(isMac ? e.metaKey : e.ctrlKey)) e.stopPropagation(); }}
              onClick={(e) => { if (isMac ? e.metaKey : e.ctrlKey) { toggleElementSelection(active.id, { enter: true }); return; } setState({ popupNoteId: active.id }); }}>{active.num}</button>}
            {drag && <div class="pdf-rubber" style={{ left: `${drag.x * zoom}px`, top: `${drag.y * zoom}px`, width: `${drag.w * zoom}px`, height: `${drag.h * zoom}px` }} />}
            {shown && popupId === active.id && (active.pane === 'preview' || tab.view === 'preview') && (
              <NotePopup key={noteKey(active.id)} noteId={active.id} class="md-popup" sel={{ x: geom.x * zoom, y: geom.y * zoom, w: geom.w * zoom, h: geom.h * zoom }} areaRef={scrollRef} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
                <NoteEditor note={active} mode="popup" onLocate={(n, o) => locateNote(n, o)} />
              </NotePopup>
            )}
          </div>
        </div>
      </div>
      <PageZoomBadge badge={page.badge} />
      {topAt && !saved && <div class="return-corner"><BackToTop key={topAt} scroller={() => scrollRef.current} moved={() => restore.current.user} onTop={() => { restore.current.user = true; programmaticAt.current = performance.now() + 250; if (scrollRef.current) scrollRef.current.scrollTop = 0; setTopAt(null); }} onDone={() => setTopAt(null)} /></div>}
      {saved && saved.button && <div class="return-corner"><ReturnButton tabId={tab.id} button={saved.button} /></div>}
    </div>
  );
}

function HtmlSource({ tab, onText }) {
  const notes = useStore((s) => getDraft(s).notes);
  const popupId = useStore((s) => s.popupNoteId);
  const activeId = useStore((s) => s.activeNoteId);
  const current = notes?.find((n) => n.id === activeId && n.origin === 'source' && n.source.file === tab.path);
  const apiRef = useRef(null);
  useEffect(() => { editorApis.set(tab.id, apiRef); return () => { if (editorApis.get(tab.id) === apiRef) editorApis.delete(tab.id); }; }, [tab.id]);
  const noteMode = tab.sourceTool === 'note';
  return (
    <div class="tex-pane md-source html-source" data-tab={tab.id} data-find-pane="source">
      <TextFilePane key={tab.path} path={tab.path} sourceTools={tab} sourceAnchor={current?.source} sourceNotes={sourceNotesOf(notes, tab.path, activeId)}
        onSourceNote={noteMode ? (info, writable) => createSourceNote(tab, tab.path, info, writable) : null}
        onGestureNote={!noteMode ? (info, writable) => createSourceNote(tab, tab.path, info, writable) : null}
        onFontSize={(texFontSize) => updateTab(tab.id, { texFontSize })} apiRef={apiRef}
        reveal={tab.reveal && tab.reveal.file === tab.path ? tab.reveal : null} onText={onText} />
      {current && popupId === current.id && current.pane !== 'preview' && tab.view !== 'preview' && <div class="source-note-editor">
        <NoteEditor note={{ ...current, num: notes.indexOf(current) + 1 }} mode="popup"
          onLocate={(n, opts) => locateNote(n, opts)} />
      </div>}
    </div>
  );
}

export function HtmlTab({ tab }) {
  const repo = useStore((s) => s.repo);
  const fsChange = useStore((s) => s.fsChange);
  const [text, setText] = useState(null);
  const [error, setError] = useState(null);
  // A page of .webaitex-local/explain/ runs by itself; another HTML file with scripts after Run (update46, pages.js).
  const explain = isExplainPage(tab.path);
  const live = useStore((s) => isPage(tab, s));
  const running = useStore((s) => !!(pageOf(tab.id, s) || {}).on);
  useEffect(() => { if (explain) startPage(tab); }, [tab.id, tab.path]);
  const view = live ? htmlView(tab) : tab.view || 'split';
  const showSource = view !== 'preview';
  const showPreview = view !== 'source';
  // From the memory cache while the file is unchanged (a tab shown again loads nothing).
  const load = () => loadText(repo.path, tab.path).then((r) => { setText(r.text); setError(null); }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, [tab.path]);
  useEffect(() => { if (!showSource && fsChange && fsChange.paths.includes(tab.path)) load(); }, [fsChange]);
  // An anchor requested when the tab was opened from a link.
  useEffect(() => {
    if (!tab.openAnchor) return;
    if (live) goToAnchor(tab.id, tab.openAnchor);
    updateTab(tab.id, { ...(live ? {} : { previewReveal: { anchor: tab.openAnchor, at: Date.now() } }), openAnchor: null });
  }, [tab.openAnchor]);
  const scripted = useMemo(() => !explain && hasScripts(text), [explain, text]);
  const run = () => { flushPosition(tab.id); setFind(null); runPage(getState().tabs.find((x) => x.id === tab.id) || tab); };
  const stop = () => { const back = stopPage(tab); if (back) updateTab(tab.id, { view: back }); };

  const [find, setFind] = useState(null);
  const findPane = () => {
    if (!showPreview) return 'source';
    if (!showSource) return 'preview';
    const z = lastZone();
    if (z.kind === 'doc' && (z.tabId === tab.id || !z.tabId) && (z.pane === 'source' || z.pane === 'preview')) return z.pane;
    return 'preview';
  };
  const lookInside = !live || showSource; // a running page can't be looked into
  const openFind = () => { if (lookInside) setFind({ at: Date.now(), pane: findPane() }); };
  useEffect(() => {
    const h = (e) => { if (e.detail === tab.id) openFind(); };
    window.addEventListener('webaitex:find', h);
    return () => window.removeEventListener('webaitex:find', h);
  });

  return (
    <div class="paper-tab md-tab html-tab" data-tab-pane={tab.id}>
      <Toolbar tab={live ? { ...tab, view } : tab} kind="html" pageInfo={{}} onFind={lookInside ? openFind : null}
        live={live} run={showPreview && !explain && (running ? { on: true, toggle: stop } : scripted && { on: false, toggle: run })} />
      {find && lookInside && <DocFind pane={find.pane} focusAt={find.at} version={text} onClose={() => setFind(null)}
        source={{ editor: () => editorApis.get(tab.id)?.current?.editor?.() }}
        preview={{ root: () => previewApis.get(tab.id)?.current?.findRoot(), win: () => previewApis.get(tab.id)?.current?.findWin(), reveal: (r) => previewApis.get(tab.id)?.current?.revealRange(r) }} />}
      <SplitBody tab={tab} showSource={showSource} showRendered={showPreview}
        source={<HtmlSource tab={tab} onText={setText} />}
        rendered={live ? <PagePane tab={tab} /> : text == null ? <div class={`pane-message ${error ? 'error' : ''}`}>{error || t('Loading…')}</div> : <HtmlPreview tab={tab} text={text} />} />
    </div>
  );
}

/** The sync shortcut in an HTML tab: source → preview, or preview → source. */
export function syncHtml(tab) {
  if (isPage(tab)) return; // (a running page has no lines)
  const el = document.activeElement;
  const ed = editorApis.get(tab.id)?.current?.editor?.();
  const pv = previewApis.get(tab.id)?.current;
  if (el && el.closest && el.closest('.html-source') && ed) {
    const cur = ed.cursor();
    if (!cur) return;
    if (tab.view === 'source') { updateTab(tab.id, { view: 'split', previewReveal: { line: cur.line, at: Date.now() } }); return; }
    pv && pv.scrollToLine(cur.line);
    return;
  }
  const line = pv && (pv.selectionLine() || pv.centerLine());
  if (line) updateTab(tab.id, { view: tab.view === 'preview' ? 'split' : tab.view, reveal: { file: tab.path, line, at: Date.now() } });
}
