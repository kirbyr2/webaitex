// PDF viewer built on pdf.js: lazy page rendering, text layer, selection and
// rectangle tools, note anchors, highlights, zoom and position preservation.
import { toggleElementSelection } from '../drafts.js';
import { isMac, gesturesEnabled } from '../prefs.js';
import { getState } from '../store.js';
import { Fragment } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState, useCallback } from 'preact/hooks';
import { handledRequests } from '../readpos.js';
import { textInBoxes } from './recttext.js';
import { pdfjsLib, loadDocument, getTextContent, itemBox, lineAcrossColumn, pageString, rangeToItems, charsBox, escapeRegExp, textInRect, renderRegion, pageRules, cachedPage, storePage } from './pdf.js';

import { rectangleHandle, dragRectangle, framePages, settleFrame } from './rectangle.js';
import { bindTextLayer, dropTextLayer, released, pageDivs, caretOver, selectedEnds, markBetween, selectFromPress } from './textlayer.js';
import { readPage, bodySize, taken, pick, flowText, dividedWord } from './reading.js';
import { pdfReading, passageAt, pageCorner } from './peekpdf.js';
import { askPeek, closePeek, openPeek } from '../peek.js';
import { followTrim, pageBox, dragEdge, withMargins, marginsRecord, shouldAutoAlign } from './trim.js';
import { hintAt, clearHint } from '../hint.js';
import { t } from '../i18n.js';
import { usePreviewGestures, usePopupDismissOnPress, heldGestureMode, gestureKeyOf, gestureModeForKey } from '../gestures.js';
import { edgeHit } from './edgehit.js';
import { useNoTouchPan } from '../touchpan.js';

const GUTTER = 44; // left margin for note markers
const PAGE_GAP = 12;
export const NOTE_COLORS = ['#f7c948', '#5aa9f8', '#c084fc', '#4ade80', '#fb923c', '#f472b6', '#2dd4bf'];
export const noteColor = (n) => NOTE_COLORS[(n - 1) % NOTE_COLORS.length];

/** CSS transform that turns a w×h page (scaled) by rot degrees clockwise inside its rotated box. */
export function rotationTransform(rot, w, h) {
  if (rot === 90) return `translate(${h}px, 0) rotate(90deg)`;
  if (rot === 180) return `translate(${w}px, ${h}px) rotate(180deg)`;
  if (rot === 270) return `translate(0, ${w}px) rotate(270deg)`;
  return undefined;
}
import { NotePopup } from '../components/NotePopup.jsx';
import { noteKey } from '../notekeys.js';
import { pinchAt, pinchTransform, pinchDirection, handoff, zoomed, MIN_ZOOM, MAX_ZOOM } from './pinch.js';
import { onPhone } from '../midpos.js';
/** Page point (unrotated, y down) → display point in the rotated box. */
export function toDisplay(rot, size, x, y) {
  if (rot === 90) return { x: size.h - y, y: x };
  if (rot === 180) return { x: size.w - x, y: size.h - y };
  if (rot === 270) return { x: y, y: size.w - x };
  return { x, y };
}
/** Display point in the rotated box → page point. */
export function fromDisplay(rot, size, X, Y) {
  if (rot === 90) return { x: Y, y: size.h - X };
  if (rot === 180) return { x: size.w - X, y: size.h - Y };
  if (rot === 270) return { x: size.w - Y, y: X };
  return { x: X, y: Y };
}
/** A page rectangle → its display rectangle (and back with inverse). */
export function rectToDisplay(rot, size, r, inverse = false) {
  const f = inverse ? fromDisplay : toDisplay;
  const a = f(rot, size, r.x, r.y);
  const b = f(rot, size, r.x + r.w, r.y + r.h);
  return { ...r, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
export const normRotation = (r) => ((Math.round((Number(r) || 0) / 90) * 90) % 360 + 360) % 360;

// How long a page shown at a new scale waits before it is drawn again (ms).
const REDRAW_DELAY = 300;

/**
 * One page. crop: the part shown, in display coordinates (rotated, unscaled);
 * the page itself keeps its page coordinates inside (.pdf-page-inner).
 */
function PdfPage({ doc, num, size, crop, box, scale, visible, onScreen, children, flat, rotation = 0, onTextReady, onLinks }) {
  const hostRef = useRef();
  const textRef = useRef();
  const renderTask = useRef(null);
  const rendered = useRef({ doc: null, scale: 0 });
  // The scale shown now: a render begun at an older one may still lay out its text (its
  // cancellation, a passive effect's cleanup, comes after paint) and is stretched to this.
  const shownScale = useRef(scale);

  // Near the view, a page is drawn. At another scale (the view got narrower or
  // wider) its canvas and text are scaled with CSS at once, and only a page on
  // the screen is drawn again; the others when they are scrolled to. What was
  // stopped halfway (the page came on the screen meanwhile) goes on from there:
  // the canvas, the text, the links.
  useEffect(() => {
    if (!visible || !doc) return undefined;
    const drawn = rendered.current.doc === doc;
    const same = drawn && rendered.current.scale === scale;
    if (same ? rendered.current.done : drawn && !onScreen) return undefined;
    let cancelled = false;
    let wait = null;
    (async () => {
      // A page shown at another scale is drawn again a moment later, when the
      // browser is idle: what caused the change (a split view and the jump
      // to its code) goes first. pdf.js paints on this thread.
      if (drawn && !same) {
        await new Promise((r) => { wait = { timer: setTimeout(r, REDRAW_DELAY) }; });
        if (cancelled) return;
        await new Promise((r) => { wait = { idle: typeof requestIdleCallback === 'function' ? requestIdleCallback(r, { timeout: 600 }) : setTimeout(r, 0) }; });
        wait = null;
        if (cancelled) return;
      }
      const page = await doc.getPage(num);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const dpr = window.devicePixelRatio || 1;
      // A page rendered before (this document, scale and resolution) comes from memory.
      let canvas = same ? null : cachedPage(doc, num, scale, dpr, rotation);
      if (!canvas && !same) {
        canvas = document.createElement('canvas');
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        const ctx = canvas.getContext('2d');
        if (renderTask.current) { try { renderTask.current.cancel(); } catch { /* done */ } }
        const task = page.render({ canvas, canvasContext: ctx, viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null });
        renderTask.current = task;
        try { await task.promise; } catch { return; }
        storePage(doc, num, scale, dpr, rotation, canvas);
      }
      if (cancelled || !hostRef.current) return;
      if (canvas) {
        hostRef.current.replaceChildren(canvas);
        rendered.current = { doc, scale };
      }
      // Text layer.
      if (!rendered.current.text) {
        const content = await getTextContent(doc, num);
        if (cancelled || !textRef.current) return;
        // Not under a selection being dragged: the text it started on would go.
        await released(textRef.current);
        if (cancelled || !textRef.current) return;
        dropTextLayer(textRef.current);
        textRef.current.replaceChildren();
        // The text is laid out at this scale; at another, it is stretched (below).
        textRef.current.style.setProperty('--total-scale-factor', scale);
        textRef.current.style.setProperty('--scale-factor', scale);
        rendered.current.textScale = scale;
        textRef.current.style.transform = shownScale.current !== scale ? `scale(${shownScale.current / scale})` : '';
        const tl = new pdfjsLib.TextLayer({ textContentSource: content, container: textRef.current, viewport });
        await tl.render().catch(() => {});
        if (cancelled || !textRef.current) return;
        bindTextLayer(textRef.current, tl.textDivs);
        rendered.current.text = true;
        if (onTextReady) onTextReady(num);
      }
      if (onLinks) {
        try {
          const annots = await page.getAnnotations({ intent: 'display' });
          const [vx, vy, , vy1] = page.view;
          const H = vy1 - vy;
          const links = annots.filter((a) => a.subtype === 'Link' && a.rect && (a.dest || a.url || a.unsafeUrl)).map((a) => ({
            x: Math.min(a.rect[0], a.rect[2]) - vx, y: H - (Math.max(a.rect[1], a.rect[3]) - vy),
            w: Math.abs(a.rect[2] - a.rect[0]), h: Math.abs(a.rect[3] - a.rect[1]),
            dest: a.dest || null, url: a.url || null,
            // A link to another file (GoToR, Launch, a relative URI): not followed here.
            file: !a.dest && !a.url ? (a.unsafeUrl || a.filename || 'file') : null,
          }));
          if (!cancelled) onLinks(num, links);
        } catch { /* no annotations */ }
      }
      if (!cancelled) rendered.current.done = true;
    })();
    return () => {
      cancelled = true;
      if (!wait) return;
      if (wait.timer != null) clearTimeout(wait.timer);
      if (wait.idle != null) (typeof cancelIdleCallback === 'function' ? cancelIdleCallback(wait.idle) : clearTimeout(wait.idle));
    };
  }, [doc, num, scale, visible, onScreen]);
  useEffect(() => { const layer = textRef.current; return () => dropTextLayer(layer); }, []);
  // Until a page is drawn again at a new scale, its text layer keeps the scale
  // it was laid out at and is stretched: no page's text is laid out again.
  useLayoutEffect(() => {
    shownScale.current = scale;
    const el = textRef.current;
    const at = rendered.current.textScale;
    if (el) el.style.transform = at && at !== scale ? `scale(${scale / at})` : '';
  }, [scale]);

  return (
    <div class={`pdf-page${box && box.trimmed ? ' trimmed' : ''}`} data-page={num} data-rotation={rotation} data-box={box && box.trimmed ? [box.x, box.y, box.w, box.h].map((v) => Math.round(v * 10) / 10).join(',') : undefined}
      style={{ width: `${crop.w * scale}px`, height: `${crop.h * scale}px` }}>
      <div class="pdf-clip">
        <div class="pdf-page-inner" style={{ width: `${size.w * scale}px`, height: `${size.h * scale}px`, transform: [crop.x || crop.y ? `translate(${-crop.x * scale}px, ${-crop.y * scale}px)` : '', rotationTransform(rotation, size.w * scale, size.h * scale) || ''].join(' ').trim() || undefined }}>
          <div class="pdf-canvas" ref={hostRef} />
          <div class="textLayer" ref={textRef} style={{ '--scale-round-x': '1px', '--scale-round-y': '1px' }} />
          <div class="pdf-overlay">{children}</div>
        </div>
      </div>
      {flat && <div class="pdf-overlay pdf-overlay-flat">{flat}</div>}
    </div>
  );
}

function rectStyle(r, scale) {
  return { left: `${r.x * scale}px`, top: `${r.y * scale}px`, width: `${Math.max(1, r.w * scale)}px`, height: `${Math.max(1, r.h * scale)}px` };
}

/** Where a Note is on its (first) page. */
export function noteBounds(note) {
  if (note.kind === 'text' && note.pieces) return note.pieces[0];
  if (note.kind === 'text' && note.rects && note.rects.length) {
    const rs = note.rects.filter((r) => r.page === note.page);
    const x = Math.min(...rs.map((r) => r.x)); const y = Math.min(...rs.map((r) => r.y));
    const x2 = Math.max(...rs.map((r) => r.x + r.w)); const y2 = Math.max(...rs.map((r) => r.y + r.h));
    return { x, y, w: x2 - x, h: y2 - y };
  }
  if (note.kind === 'rect' && note.rect) return note.rect;
  if (note.kind === 'point' && note.point) return { x: note.point.x - 1, y: note.point.y - 8, w: 2, h: 16 };
  return null;
}

export function PdfViewer({
  url, version, zoom = 'fit-width', onZoom, initialPage = 1, onPage, tool = 'text', notes = [], popupNoteId,
  renderPopup, onCreateNote, onNoteClick, onReverse, onPopupDismiss, highlights = [], scrollRequest, apiRef, className = '', emptyMessage, onUserScroll,
  onLinkJump, onFileLink, onLinkNewTab, notesDraggable = false, pickedIds = [], rotation = 0, initialFrac = 0, onPosition, positionId = null,
  trim = false, margins = null, marginsReady = false, onMargins = null, onLoadResult = null, renderError = null,
  marks = null, // a reply's marks (update46): { url: the PDF they were found in, spots, on(id), bubbles(items, room) } (DocMarks.jsx)
  layoutOf = null, // (page) → a compiled page's head, foot and floats (server/pagelayout.js)
  bar = null, // on its scroll bar: the navigation rail's button (BarColumn.jsx)
}) {
  const rot = normRotation(rotation);
  /** A page's displayed size (rotated by a quarter turn: width and height swap). */
  const dsize = (sz) => (rot % 180 ? { w: sz.h, h: sz.w } : sz);
  const scrollRef = useRef();
  const [doc, setDoc] = useState(null);
  const [sizes, setSizes] = useState([]);
  const [width, setWidth] = useState(800);
  const [height, setHeight] = useState(600);
  const [visible, setVisible] = useState(() => new Set([1, 2]));
  const [onScreen, setOnScreen] = useState(() => new Set([1]));
  const [error, setError] = useState(null);
  const [drag, setDrag] = useState(null);
  const [textTick, setTextTick] = useState(0);
  const [links, setLinks] = useState({}); // page → internal and external link areas
  const anchorRef = useRef(null); // position to restore after reload / zoom
  const mouseRef = useRef(null);
  const pageRef = useRef(initialPage);
  const docUrlRef = useRef(null);
  const programmatic = useRef(0); // scroll events before this time were caused by WebAiTeX
  const applied = useRef({ at: null, scale: 0, userScrolled: false });
  const ourTop = useRef(null); // the offset last set here: its scroll event may come late (a slow phone), and is not the reader's
  const setScrollTop = (el, top) => { programmatic.current = performance.now() + 200; el.scrollTop = top; ourTop.current = el.scrollTop; };

  // Load (or reload) the document, preserving the reading position.
  useEffect(() => {
    if (!url) { setDoc(null); setSizes([]); return undefined; }
    let cancelled = false;
    if (doc && scrollRef.current) anchorRef.current = captureAnchor();
    else if (!doc) anchorRef.current = { page: initialPage, frac: initialFrac || 0 };
    loadDocument(url).then(async (d) => {
      if (cancelled) return;
      const s = [];
      for (let i = 1; i <= d.numPages; i += 1) {
        const p = await d.getPage(i);
        const [x0, y0, x1, y1] = p.view;
        s.push({ w: x1 - x0, h: y1 - y0 });
      }
      if (cancelled) return;
      docUrlRef.current = url;
      setError(null);
      if (onLoadResult) onLoadResult(url, null);
      setLinks({});
      hideLinkPreview();
      setSizes(s);
      setDoc(d);
    }).catch((e) => {
      if (cancelled) return;
      setError(e.message || String(e));
      if (onLoadResult) onLoadResult(url, e);
    });
    return () => { cancelled = true; };
  }, [url]);

  // Track container size.
  const sizeRef = useRef({ w: 0, h: 0 });
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => {
      const last = sizeRef.current;
      if (el.clientWidth === last.w && el.clientHeight === last.h) return;
      // Restored at the next layout (see below), so the anchor is never left over.
      const m = midRef.current;
      if (doc && onPhone() && last.w) {
        // A phone turned: the middle stays the middle, from the point last scrolled to, also when
        // the height follows later (the browser's bars, a keyboard closing).
        if (!m.pos) m.pos = captureMid(laidOut.current.layout || undefined, last);
        if (Math.abs(el.clientWidth - last.w) > 40) m.turned = true;
        if (m.turned && m.pos) anchorRef.current = { ...m.pos };
      }
      m.until = performance.now() + 250;
      if (!anchorRef.current && doc) anchorRef.current = captureAnchor(laidOut.current.layout || undefined);
      sizeRef.current = { w: el.clientWidth, h: el.clientHeight };
      setWidth(el.clientWidth); setHeight(el.clientHeight);
    });
    ro.observe(el);
    sizeRef.current = { w: el.clientWidth, h: el.clientHeight };
    setWidth(el.clientWidth); setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, [doc]);

  // ---- Trimmed reading (trim.js). Everything keeps page coordinates; only
  // the part of each page shown changes, and disp/undisp/rectView convert.
  const [analysis, setAnalysis] = useState(null); // also without trimming: where the running heads are
  const trimRes = trim ? analysis : null;
  const [reveal, setReveal] = useState({}); // page → { top, bottom, full }: shown for now
  const revealRef = useRef(reveal);
  const revealTarget = useRef(null); // the page a target was revealed on, until the reader scrolls
  revealRef.current = reveal;
  const [dragModel, setDragModel] = useState(null);
  const edgeDrag = useRef(null); // the edge being pressed or dragged (see edgePress)
  useEffect(() => {
    if (!trim) setReveal({});
    if (!doc || !url || !(trim || onCreateNote)) return undefined;
    return followTrim(doc, url, setAnalysis); // the previous result stays until the new one (a rebuild)
  }, [trim, doc, !!onCreateNote]);
  const autoModel = trim && trimRes && trimRes.model ? trimRes.model : null;
  // The sides as set for this PDF ('whole' unless asked), then the edges set by hand.
  const model = autoModel ? (dragModel || withMargins(autoModel, margins)) : null;
  /** Page i + 1's side group (0, or 1: mirrored in a two-sided layout). */
  const groupOf = (i) => (trimRes && trimRes.groups ? trimRes.groups[i] || 0 : 0);
  const views = sizes.map((sz, i) => (model
    ? pageBox({ model, group: groupOf(i), body: trimRes.bodies[i], full: trimRes.full[i], size: sz, reveal: reveal[i + 1] })
    : { x: 0, y: 0, w: sz.w, h: sz.h, trimmed: false }));
  // A two-sided document is aligned by itself, once (its sides never set):
  // only the excess of the wider side margin goes, and a notice offers Undo.
  const [alignNotice, setAlignNotice] = useState(null);
  const aligned = useRef(null);
  useEffect(() => {
    if (!trim || !onMargins || !marginsReady || !trimRes || aligned.current === url) return;
    if (!shouldAutoAlign(trimRes, margins)) return;
    aligned.current = url;
    onMargins(marginsRecord(withMargins(trimRes.model, margins), 'align'));
    setAlignNotice(Date.now());
  }, [trim, trimRes, margins, marginsReady, url]);
  useEffect(() => {
    if (!alignNotice) return undefined;
    const h = setTimeout(() => setAlignNotice(null), 5000);
    return () => clearTimeout(h);
  }, [alignNotice]);
  const undoAlign = () => {
    setAlignNotice(null);
    if (onMargins) onMargins(marginsRecord(model, 'whole'));
  };
  /** The part of page p shown, in display coordinates (rotated): { x, y, w, h }. */
  const shown = (p) => rectToDisplay(rot, sizes[p - 1], views[p - 1]);
  const layoutKey = views.map((v) => `${v.x},${v.y},${v.w},${v.h}`).join('|');

  const maxW = sizes.length ? Math.max(...sizes.map((s, i) => shown(i + 1).w)) : 612;
  // Trimmed, the pages fit by their usual width (the median trimmed one): a
  // page that shows more (a wide figure, a page left whole) has the same
  // scale, so the same text size, and is wider, centred (scrolls sideways).
  const trimmedW = views.map((v, i) => (v.trimmed ? shown(i + 1).w : null)).filter((w) => w != null).sort((a, b) => a - b);
  const fitW = trimmedW.length ? trimmedW[Math.floor((trimmedW.length - 1) / 2)] : maxW;
  const firstH = sizes.length ? shown(1).h : 792;
  let scale;
  if (zoom === 'fit-width') scale = Math.max(0.2, (width - GUTTER * 2) / fitW);
  else if (zoom === 'fit-page') scale = Math.max(0.2, Math.min((width - GUTTER * 2) / fitW, (height - PAGE_GAP * 2) / firstH));
  else scale = Number(zoom) || 1;
  // While an edge is dragged the scale stays (fit width would rescale the page under the pointer).
  if (dragModel && edgeDrag.current && edgeDrag.current.scale) scale = edgeDrag.current.scale;

  const pageTops = [];
  { let y = PAGE_GAP; sizes.forEach((s, i) => { pageTops.push(y); y += shown(i + 1).h * scale + PAGE_GAP; }); }
  /** A page's left in the scrolled content (pages are centred; the widest sets its width). */
  const pageLeft = (p) => {
    const cw = Math.max(scrollRef.current ? scrollRef.current.clientWidth : width, maxW * scale + GUTTER * 2);
    return GUTTER + (cw - GUTTER * 2 - shown(p).w * scale) / 2;
  };
  /** Page point → offset inside the part of the page shown (unscaled, display orientation). */
  const disp = (page, x, y) => { const d = toDisplay(rot, sizes[page - 1], x, y); const c = shown(page); return { x: d.x - c.x, y: d.y - c.y }; };
  /** Offset inside the part shown → page point. */
  const undisp = (page, X, Y) => { const c = shown(page); return fromDisplay(rot, sizes[page - 1], X + c.x, Y + c.y); };
  /** A page rectangle → its rectangle in the part shown (inverse: back to the page). */
  const rectView = (page, r, inverse = false) => {
    const c = shown(page);
    if (inverse) return rectToDisplay(rot, sizes[page - 1], { ...r, x: r.x + c.x, y: r.y + c.y }, true);
    const d = rectToDisplay(rot, sizes[page - 1], r);
    return { ...d, x: d.x - c.x, y: d.y - c.y };
  };
  // The layout as laid out (for an anchor taken after it changed).
  const layout = { pageTops, scale, top: sizes.map((s, i) => shown(i + 1).y), full: sizes.map((s) => dsize(s).h) };

  /**
   * The reading position: the page at the top of the viewport and how far
   * down the whole page (not the part shown) it is, so that it survives
   * trimming, revealing and adjusting margins.
   */
  function captureAnchor(L = layout, at = null) {
    const el = scrollRef.current;
    if (!el || !sizes.length || !L.pageTops.length) return null;
    const top = at != null ? at : el.scrollTop;
    let p = 0;
    while (p + 1 < L.pageTops.length && L.pageTops[p + 1] <= top + 1) p += 1;
    return { page: p + 1, frac: ((top - L.pageTops[p]) / L.scale + L.top[p]) / L.full[p] };
  }
  /** The point in the middle of the view: a page, how far down the whole page, how far from its centre across. */
  function captureMid(L = layout, size = null) {
    const el = scrollRef.current;
    if (!el) return null;
    const top = L.pageTops === layout.pageTops ? el.scrollTop : (laidOut.current.top ?? el.scrollTop);
    const a = captureAnchor(L, top + (size ? size.h : el.clientHeight) / 2);
    return a && { ...a, mid: true, dx: (el.scrollLeft + el.clientWidth / 2 - el.scrollWidth / 2) / L.scale };
  }
  const midRef = useRef({ pos: null, turned: false, until: 0 });
  /** The scroll offset of a page and fraction (captureAnchor). */
  const fracTop = (p, frac) => pageTops[p - 1] + (frac * dsize(sizes[p - 1]).h - shown(p).y) * scale;

  // A change of the parts shown keeps the reading position. The scroll offset
  // is the last one seen with the previous layout: shorter pages may already
  // have clamped the element's (a phone, untrimmed to trimmed).
  const laidOut = useRef({ key: null, layout: null, top: null });
  useLayoutEffect(() => {
    const prev = laidOut.current;
    if (prev.key != null && prev.key !== layoutKey && !anchorRef.current && prev.layout) anchorRef.current = captureAnchor(prev.layout, prev.top);
    laidOut.current = { key: layoutKey, layout, top: prev.key === layoutKey ? prev.top : null };
  });

  // A rotation keeps the page and the relative position within it.
  const lastRot = useRef(rot);
  const lastPos = useRef(null);
  useLayoutEffect(() => {
    if (lastRot.current === rot) return;
    lastRot.current = rot;
    if (lastPos.current) anchorRef.current = { ...lastPos.current };
  }, [rot]);

  // Fitted pages wider than the view (trimmed reading: a wide figure) overflow
  // on both sides: the others stay centred in the view.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || (zoom !== 'fit-width' && zoom !== 'fit-page') || edgeDrag.current) return;
    el.scrollLeft = Math.max(0, (el.scrollWidth - el.clientWidth) / 2);
  }, [scale, layoutKey, width, zoom, sizes.length]);

  // Restore position after layout changes.
  useLayoutEffect(() => {
    const a = anchorRef.current;
    const el = scrollRef.current;
    if (!a || !el || !sizes.length) return;
    const p = Math.min(Math.max(1, a.page), sizes.length);
    const dp = a.point ? disp(p, a.point.x, a.point.y) : null;
    const target = a.point
      ? pageTops[p - 1] + dp.y * scale - a.point.offsetY
      : fracTop(p, a.frac) - (a.mid ? el.clientHeight / 2 : 0);
    if (a.mid) midRef.current.until = performance.now() + 250;
    setScrollTop(el, target);
    laidOut.current.top = el.scrollTop;
    if (a.point) el.scrollLeft = Math.max(0, pageLeft(p) + dp.x * scale - a.point.offsetX);
    else if (a.mid) el.scrollLeft = Math.max(0, el.scrollWidth / 2 + a.dx * scale - el.clientWidth / 2);
    anchorRef.current = null;
    updateVisible();
  }, [doc, scale, sizes.length, rot, layoutKey, width, height]);

  const updateVisible = useCallback(() => {
    const el = scrollRef.current;
    if (!el || !sizes.length) return;
    const top = el.scrollTop - 800;
    const bottom = el.scrollTop + el.clientHeight + 800;
    const vis = new Set();
    const screen = new Set();
    sizes.forEach((s, i) => {
      const a = pageTops[i]; const b = a + shown(i + 1).h * scale;
      if (b >= top && a <= bottom) vis.add(i + 1);
      if (b >= el.scrollTop && a <= el.scrollTop + el.clientHeight) screen.add(i + 1);
    });
    const same = (old, n) => old.size === n.size && [...n].every((x) => old.has(x));
    setVisible((old) => (same(old, vis) ? old : vis));
    setOnScreen((old) => (same(old, screen) ? old : screen));
    // Edges shown for now are hidden again once their page is out of reach.
    // (Not the page a target is being shown on: it may still be far away.)
    const gone = Object.keys(revealRef.current).filter((p) => !vis.has(Number(p)) && Number(p) !== revealTarget.current);
    if (gone.length) setReveal((r) => { const n = { ...r }; for (const p of gone) delete n[p]; return n; });
    // Current page: the page covering 30% from the top of the viewport.
    const probe = el.scrollTop + el.clientHeight * 0.3;
    let cur = 1;
    for (let i = 0; i < pageTops.length; i += 1) if (pageTops[i] <= probe) cur = i + 1;
    if (cur !== pageRef.current) { pageRef.current = cur; if (onPage) onPage(cur, sizes.length); }
  }, [sizes, scale, rot, layoutKey]);

  useEffect(() => { if (onPage && sizes.length) onPage(pageRef.current, sizes.length); }, [sizes.length]);

  /**
   * A target in a part of its page that is not shown (a running head found,
   * a Note in the margin): the page is shown whole. True when it was hidden.
   */
  function revealFor(page, x, y) {
    const v = views[page - 1];
    if (!v || !v.trimmed || y == null) return false;
    const inside = y >= v.y - 1 && y <= v.y + v.h + 1 && (x == null || (x >= v.x - 1 && x <= v.x + v.w + 1));
    if (inside) return false;
    revealTarget.current = page;
    setReveal((r) => ({ ...r, [page]: { top: true, bottom: true, full: true } }));
    return true;
  }
  const pendingReveal = useRef(null);

  // Scroll requests from outside (SyncTeX, notes, search, page navigation).
  // A viewer that has just mounted (for example TeX → Split for a forward
  // search) settles its width and zoom over several renders; the request is
  // applied again whenever the scale or the layout (trimmed reading's boxes
  // arriving) changes until the user scrolls. One that waits (a link of the
  // agent panel followed while the PDF isn't shown) is applied whenever the
  // PDF is shown next.
  useLayoutEffect(() => {
    if (!scrollRequest || !sizes.length || !scrollRef.current) return;
    const el = scrollRef.current;
    // Hidden (another tab in front, or opened in the background): applied once shown (its height changes).
    if (!el.clientHeight) return;
    const st = applied.current;
    const fresh = st.at !== scrollRequest.at;
    const revealing = pendingReveal.current === scrollRequest.at;
    if (fresh && st.at == null && !revealing && (handledRequests.has(scrollRequest) || (scrollRequest.waits ? scrollRequest.at < performance.timeOrigin : Date.now() - scrollRequest.at > 5000))) { applied.current = { at: scrollRequest.at, scale, userScrolled: false }; return; }
    handledRequests.add(scrollRequest);
    if (!fresh && (st.userScrolled || (st.scale === scale && st.layoutKey === layoutKey) || Date.now() - (st.since || scrollRequest.at) > 3000)) return;
    const p = Math.min(Math.max(1, scrollRequest.page), sizes.length);
    // A page's start (page navigation) is the start of the part shown.
    const pageStart = scrollRequest.top && !scrollRequest.y;
    if (!revealing && !pageStart && scrollRequest.frac == null && scrollRequest.y != null && revealFor(p, scrollRequest.x, scrollRequest.y)) { pendingReveal.current = scrollRequest.at; return; }
    applied.current = { at: scrollRequest.at, since: fresh ? Date.now() : st.since, scale, layoutKey, userScrolled: false };
    anchorRef.current = null;
    // Where it was read before (Back to the chat on a phone).
    if (scrollRequest.frac != null) {
      programmatic.current = performance.now() + 200;
      el.scrollTop = fracTop(p, scrollRequest.frac);
      if (scrollRequest.left != null && zoom !== 'fit-width' && zoom !== 'fit-page') el.scrollLeft = scrollRequest.left;
      setTimeout(updateVisible, 30);
      return;
    }
    let y = pageTops[p - 1];
    const rq = scrollRequest.y != null ? disp(p, scrollRequest.x ?? 0, scrollRequest.y) : null;
    if (rq && pageStart) rq.y = Math.max(0, rq.y);
    if (rq) y += (rot === 90 || rot === 270 ? (scrollRequest.x != null ? rq.y : 0) : rq.y) * scale - (scrollRequest.top ? 40 : scrollRequest.center ? el.clientHeight / 2 : el.clientHeight * 0.35);
    programmatic.current = performance.now() + (scrollRequest.smooth ? 800 : 200);
    el.scrollTo({ top: Math.max(0, y), behavior: scrollRequest.smooth && !fresh ? 'auto' : (scrollRequest.smooth ? 'smooth' : 'auto') });
    if (scrollRequest.x != null && rq) {
      const x = pageLeft(p) + rq.x * scale;
      if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, x - el.clientWidth / 2);
    }
    setTimeout(updateVisible, 30);
  }, [scrollRequest && scrollRequest.at, sizes.length, scale, height, layoutKey]);

  // The reading position (page and fraction of it) is reported when scrolling settles.
  const posTimer = useRef(null);
  // Closing the tab reports a pending position at once (webaitex:flush-position).
  useEffect(() => {
    if (!positionId) return undefined;
    const flush = (e) => {
      if ((e.detail != null && e.detail !== positionId) || !posTimer.current) return;
      clearTimeout(posTimer.current);
      posTimer.current = null;
      const a = captureAnchor();
      if (a && onPosition) onPosition(a.page, Math.round(a.frac * 10000) / 10000);
    };
    window.addEventListener('webaitex:flush-position', flush);
    return () => window.removeEventListener('webaitex:flush-position', flush);
  });
  const onScroll = () => {
    if (scrollRef.current) laidOut.current.top = scrollRef.current.scrollTop;
    updateVisible();
    lastPos.current = captureAnchor();
    // The view's new size, not yet laid out here, may have moved it as well.
    const el = scrollRef.current;
    const ours = !!el && (Math.abs(el.scrollTop - (ourTop.current ?? -9)) < 1 || el.clientWidth !== sizeRef.current.w || el.clientHeight !== sizeRef.current.h);
    if (!ours) ourTop.current = null;
    if (!ours && performance.now() > midRef.current.until) Object.assign(midRef.current, { pos: onPhone() ? captureMid() : null, turned: false });
    clearTimeout(posTimer.current);
    posTimer.current = setTimeout(() => { posTimer.current = null; const a = captureAnchor(); if (a && onPosition) onPosition(a.page, Math.round(a.frac * 10000) / 10000); }, 150);
    if (ours || performance.now() <= programmatic.current) return;
    anchorRef.current = null; // the reader moved: a pending anchor is out of date
    revealTarget.current = null;
    applied.current.userScrolled = true;
    if (onUserScroll) onUserScroll();
  };

  // Ctrl/Cmd + wheel zoom around the pointer.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      if (!(e.ctrlKey || e.metaKey) || !onZoom) return;
      e.preventDefault();
      const hit = pointFromClient(e.clientX, e.clientY);
      const factor = Math.exp(-e.deltaY * 0.0025);
      const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale * factor));
      if (hit) {
        const rect = el.getBoundingClientRect();
        anchorRef.current = { page: hit.page, point: { x: hit.x, y: hit.y, offsetY: e.clientY - rect.top, offsetX: e.clientX - rect.left } };
      }
      onZoom(Math.round(next * 1000) / 1000);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [scale, onZoom, sizes, layoutKey]);

  // Two fingers on the PDF (phones, update29): pinch zooms around their
  // midpoint, moving them scrolls; the page itself never zooms (mobile/viewport.js).
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !onZoom) return undefined;
    let g = null;
    const pts = (tl) => [{ x: tl[0].clientX, y: tl[0].clientY }, { x: tl[1].clientX, y: tl[1].clientY }];
    const reset = () => { if (g && g.pages) { g.pages.style.transform = ''; g.pages.style.transformOrigin = ''; } g = null; };
    const start = (e) => {
      if (e.touches.length !== 2) { if (e.touches.length > 2) reset(); return; }
      const pages = el.querySelector('.pdf-pages');
      if (!pages) return;
      // A second finger ends what the first one began (a selection, a rectangle).
      mouseRef.current = null;
      setDrag(null);
      window.getSelection()?.removeAllRanges();
      const p0 = pts(e.touches);
      const m0 = { x: (p0[0].x + p0[1].x) / 2, y: (p0[0].y + p0[1].y) / 2 };
      const whole = wholeScale();
      handoff.on = scale <= whole * 1.005;
      g = { start: p0, pages, pagesRect: pages.getBoundingClientRect(), rect: el.getBoundingClientRect(), hit: pointFromClient(m0.x, m0.y), sl: el.scrollLeft, st: el.scrollTop, now: null, scale, whole };
    };
    const move = (e) => {
      if (!g || e.touches.length !== 2) return;
      if (handoff.on) {
        // The page is whole already: an inward pinch is the browser's from here on.
        const dir = pinchDirection(g.start, pts(e.touches));
        if (dir === 'in') { reset(); return; }
        if (!dir) return;
        handoff.on = false;
      }
      if (e.cancelable) e.preventDefault();
      g.now = pinchAt(g.start, pts(e.touches), g.scale, g.whole);
      const tf = pinchTransform(g.now, g.pagesRect);
      g.pages.style.transformOrigin = tf.origin;
      g.pages.style.transform = tf.transform;
    };
    const end = (e) => {
      if (e.touches.length < 2) handoff.on = false;
      if (!g || e.touches.length >= 2) return;
      const { now, hit, rect, sl, st } = g;
      reset();
      if (!now) return;
      if (!zoomed(now)) {
        // Two fingers moved together: a scroll.
        el.scrollLeft = sl - now.dx;
        el.scrollTop = st - now.dy;
        return;
      }
      // The content under the fingers at the start stays under them where they were released.
      if (hit) anchorRef.current = { page: hit.page, point: { x: hit.x, y: hit.y, offsetY: now.mid.y - rect.top, offsetX: now.mid.x - rect.left } };
      onZoom(now.next);
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end, { passive: true });
    el.addEventListener('touchcancel', end, { passive: true });
    return () => {
      reset();
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [scale, onZoom, sizes, layoutKey]);

  /** The zoom at which the whole current page is in view. */
  function wholeScale() {
    const el = scrollRef.current;
    const c = shown(Math.min(pageRef.current, sizes.length) || 1);
    return Math.floor(Math.min((el.clientWidth - GUTTER * 2) / c.w, (el.clientHeight - PAGE_GAP * 2) / c.h) * 1000) / 1000;
  }

  // ---- The reading order (reading.js): what each page's text is, once loaded.
  const read = useRef({ doc: null, pages: new Map() });
  if (read.current.doc !== doc) read.current = { doc, pages: new Map() };
  const cutsRef = useRef(null);
  cutsRef.current = analysis && analysis.cuts;
  function loadReading(p) {
    const { pages } = read.current;
    if (!pages.has(p)) {
      const e = { args: null, value: null, cuts: null, text: '' };
      pages.set(p, e);
      e.loading = (async () => {
        const near = [p - 1, p, p + 1].filter((n) => n >= 1 && n <= sizes.length);
        const [texts, layout, page] = await Promise.all([Promise.all(near.map((n) => getTextContent(doc, n))), layoutOf ? layoutOf(p).catch(() => null) : null, doc.getPage(p)]);
        const { items } = texts[near.indexOf(p)];
        const args = { items, W: sizes[p - 1].w, H: sizes[p - 1].h, vx: page.view[0], vy: page.view[1], layout, body: bodySize(texts.map((x) => x.items)) };
        if (readPage(args).ask) args.rules = await pageRules(doc, p).catch(() => []);
        e.text = items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : '')).join('');
        e.args = args;
      })().catch(() => { pages.delete(p); });
    }
    return pages.get(p).loading;
  }
  /** Page p's text in reading order, or null while it isn't loaded. */
  function reading(p) {
    const e = read.current.pages.get(p);
    if (!e || !e.args) return null;
    const cuts = (cutsRef.current && cutsRef.current[p - 1]) || null;
    if (!e.value || e.cuts !== cuts) { e.cuts = cuts; e.value = readPage({ ...e.args, cuts }); }
    return e.value;
  }
  const flow = (lines) => flowText(lines, [...read.current.pages.values()].map((e) => e.text).join('\n'));
  /** What is selected, from its first word to its last, or null. */
  function selected() {
    const ends = selectedEnds(scrollRef.current);
    return ends && { ends, ...pick(reading, ends.from, ends.to) };
  }
  // What only stands between the selected words isn't shown selected, and copying gives a Note's text.
  const markSelection = () => {
    const ends = selectedEnds(scrollRef.current);
    markBetween(scrollRef.current, ends, ends && taken(reading, ends.from, ends.to));
  };
  const selectionRef = useRef({});
  selectionRef.current = { mark: markSelection, text: () => { const got = selected(); return got && got.runs.length ? flow(got.lines) : ''; } };
  useEffect(() => {
    if (!onCreateNote) return undefined;
    const change = () => selectionRef.current.mark();
    const copy = (e) => {
      const text = selectionRef.current.text();
      if (!text) return;
      e.clipboardData.setData('text/plain', text);
      e.preventDefault();
    };
    document.addEventListener('selectionchange', change);
    document.addEventListener('copy', copy);
    return () => { document.removeEventListener('selectionchange', change); document.removeEventListener('copy', copy); };
  }, [!!onCreateNote]);
  useEffect(() => {
    if (!onCreateNote || !doc) return;
    const near = [...visible].filter((p) => p <= sizes.length && !read.current.pages.get(p)?.args);
    if (near.length) Promise.all(near.map(loadReading)).then(() => selectionRef.current.mark());
  }, [visible, doc, sizes]);

  /**
   * Page p's text as laid out: { divs: one element per text item, toPage: a
   * client rectangle in page points }, or null while it has none.
   */
  function laidText(p) {
    const el = scrollRef.current?.querySelector(`.pdf-page[data-page="${p}"]`);
    const divs = el && pageDivs(scrollRef.current, p);
    if (!divs) return null;
    const b = el.getBoundingClientRect();
    return { divs, toPage: (c) => rectView(p, { x: (c.left - b.left) / scale, y: (c.top - b.top) / scale, w: c.width / scale, h: c.height / scale }, true) };
  }
  /** Run fn(text) with the text of some pages in reading order and laid out (text(p)): at once when it is there. A page never drawn is laid out aside. */
  function withPages(pages, fn) {
    if (pages.every((p) => reading(p) && laidText(p))) return fn(laidText);
    return (async () => {
      await Promise.all(pages.map(loadReading));
      const aside = new Map();
      for (const p of pages) {
        if (laidText(p)) continue;
        const layer = document.createElement('div');
        layer.className = 'textLayer';
        layer.style.cssText = `--total-scale-factor:1;--scale-factor:1;--scale-round-x:1px;--scale-round-y:1px;position:fixed;inset:auto;left:0;top:0;width:${sizes[p - 1].w}px;height:${sizes[p - 1].h}px;visibility:hidden;pointer-events:none`;
        document.body.append(layer);
        const tl = new pdfjsLib.TextLayer({ textContentSource: await getTextContent(doc, p), container: layer, viewport: (await doc.getPage(p)).getViewport({ scale: 1 }) });
        await tl.render().catch(() => {});
        const b = layer.getBoundingClientRect();
        aside.set(p, { layer, divs: tl.textDivs, toPage: (c) => ({ x: c.left - b.left, y: c.top - b.top, w: c.width, h: c.height }) });
      }
      try { return await fn((p) => aside.get(p) || laidText(p)); } finally { for (const { layer } of aside.values()) layer.remove(); }
    })();
  }

  // ---- Boxes over the pages, in pixels of the scrolled content.
  const pageFrames = () => sizes.map((_, i) => ({ page: i + 1, x: pageLeft(i + 1), y: pageTops[i], w: shown(i + 1).w * scale, h: shown(i + 1).h * scale }));
  const toContent = (clientX, clientY) => { const el = scrollRef.current; const b = el.getBoundingClientRect(); return { x: clientX - b.left + el.scrollLeft, y: clientY - b.top + el.scrollTop }; };
  /** The frame around rectangles on pages ([{ page, x, y, w, h }] in page points). */
  const frameOf = (rects) => {
    const v = rects.map((q) => { const d = rectView(q.page, q); return { x: pageLeft(q.page) + d.x * scale, y: pageTops[q.page - 1] + d.y * scale, w: d.w * scale, h: d.h * scale }; });
    const x = Math.min(...v.map((q) => q.x)), y = Math.min(...v.map((q) => q.y));
    return { x, y, w: Math.max(...v.map((q) => q.x + q.w)) - x, h: Math.max(...v.map((q) => q.y + q.h)) - y };
  };
  /** A box Note's rectangle on each of its pages. */
  const boxParts = (n) => n.parts || [{ ...n.rect, page: n.page }];
  /** The heights of a page between which its text stands: a box over a page break colors no margins, running heads or feet. */
  const textHeights = (p) => {
    const m = analysis && analysis.model;
    const v = views[p - 1];
    const b = m ? pageBox({ model: { ...m, l: 0, r: 0 }, body: analysis.bodies[p - 1], full: analysis.full[p - 1], size: sizes[p - 1] }) : v;
    return { top: Math.max(b.y, v.y), bottom: Math.min(b.y + b.h, v.y + v.h) };
  };
  /** The colored part of a box Note on page p, or null. */
  const coloredPart = (q) => {
    const t = textHeights(q.page);
    const y = Math.max(q.y, t.top), y1 = Math.min(q.y + q.h, t.bottom);
    return y1 > y ? { ...q, y, h: y1 - y } : null;
  };
  /** A frame's or selection's place relative to page p's corner on the screen. */
  const fromPage = (p, f) => ({ x: f.x - pageLeft(p), y: f.y - pageTops[p - 1], w: f.w, h: f.h });

  function pageElAt(clientX, clientY) {
    const pages = scrollRef.current ? scrollRef.current.querySelectorAll('.pdf-page') : [];
    for (const p of pages) {
      const r = p.getBoundingClientRect();
      if (clientX >= r.left - GUTTER && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) return { el: p, r };
    }
    return null;
  }

  function pointFromClient(clientX, clientY) {
    const hit = pageElAt(clientX, clientY);
    if (!hit) return null;
    const page = Number(hit.el.dataset.page);
    return { page, ...undisp(page, (clientX - hit.r.left) / scale, (clientY - hit.r.top) / scale) };
  }

  async function insertionContext(page, x, y) {
    const content = await getTextContent(doc, page);
    const H = sizes[page - 1].h;
    let best = null;
    content.items.forEach((it, i) => {
      if (!it.str) return;
      const b = itemBox(it, H);
      const dy = y < b.y ? b.y - y : y > b.y + b.h ? y - (b.y + b.h) : 0;
      const dx = x < b.x ? b.x - x : x > b.x + b.w ? x - (b.x + b.w) : 0;
      const d = dy * 3 + dx;
      if (!best || d < best.d) best = { d, i, it, b };
    });
    if (!best || best.d > 60) return { quote: '', near: '' };
    const { s, map } = pageString(content);
    const n = best.it.str.length;
    let ci = Math.round(((x - best.b.x) / Math.max(1, best.b.w)) * n);
    ci = Math.min(n, Math.max(0, ci));
    // Snap to a word boundary.
    const str = best.it.str;
    if (ci > 0 && ci < n && /\S/.test(str[ci - 1]) && /\S/.test(str[ci])) {
      let l = ci; while (l > 0 && /\S/.test(str[l - 1])) l -= 1;
      let r = ci; while (r < n && /\S/.test(str[r])) r += 1;
      ci = ci - l < r - ci ? l : r;
    }
    const off = map[best.i] + ci;
    const flat = s.replace(/\n/g, ' ');
    let a = Math.max(0, off - 90);
    const sentStart = flat.lastIndexOf('. ', off - 1);
    if (sentStart >= a) a = sentStart + 2;
    let b = Math.min(flat.length, off + 90);
    const sentEnd = flat.indexOf('.', off);
    if (sentEnd >= 0 && sentEnd < b) b = sentEnd + 1;
    const left = flat.slice(a, off).replace(/\s+/g, ' ').trimStart();
    const right = flat.slice(off, b).replace(/\s+/g, ' ').trimEnd();
    const quote = `${left.replace(/\s+$/, '')} ▏ ${right.replace(/^\s+/, '')}`.trim();
    const line = lineAcrossColumn(content.items.map((it) => (it.str ? itemBox(it, H) : null)), best.i);
    return { quote, caret: { x: best.b.x + (best.b.w * ci) / Math.max(1, n), y: best.b.y, h: best.b.h }, line };
  }

  /** The boxes of a part's words, joined along each line, in page points. */
  function runRects(runs, text) {
    const range = document.createRange();
    const rects = [];
    for (const { item, a, b } of runs) {
      const div = text.divs[item];
      const n = div && div.firstChild;
      if (!n || !div.isConnected) continue;
      let c = div;
      if (a > 0 || b < n.length) { range.setStart(n, Math.min(a, n.length)); range.setEnd(n, Math.min(b, n.length)); c = range; }
      c = c.getBoundingClientRect();
      if (c.width >= 1 && c.height >= 1) rects.push(text.toPage(c));
    }
    rects.sort((a, b) => (Math.abs(a.y - b.y) > 2 ? a.y - b.y : a.x - b.x));
    const merged = [];
    for (const r of rects) {
      const last = merged[merged.length - 1];
      if (last && Math.abs(last.y - r.y) < 2 && r.x <= last.x + last.w + 6) {
        const x2 = Math.max(last.x + last.w, r.x + r.w);
        last.h = Math.max(last.h, r.h);
        last.w = x2 - last.x;
      } else merged.push({ x: r.x, y: r.y, w: r.w, h: r.h });
    }
    return merged;
  }
  /** What the picture of a Note over a break is put together from (pdf.js renderPieces). items: a piece's words. */
  const pieceOf = (page, box, items, left) => {
    const size = Math.max(...items.map((o) => o.size));
    const bases = items.filter((o) => o.size >= size * 0.9).map((o) => o.base);
    return { page, x: box.x, y: box.y, w: box.w, h: box.h, left, top: Math.min(...bases), base: Math.max(...bases) };
  };
  const bounds = (rects) => { const x = Math.min(...rects.map((q) => q.x)), y = Math.min(...rects.map((q) => q.y)); return { x, y, w: Math.max(...rects.map((q) => q.x + q.w)) - x, h: Math.max(...rects.map((q) => q.y + q.h)) - y }; };

  /** The source place of the selection's first word ({ page, x, y }), or null. */
  function selectionStart() {
    const got = selected();
    const run = got && got.runs[0];
    const text = run && laidText(run.page);
    const [q] = text ? runRects([run], text) : [];
    return q ? { page: run.page, x: q.x + 1, y: q.y + q.h / 2 } : null;
  }

  /** Select a text Note's words again ({ from, to }). */
  function restoreSelection(saved) {
    const at = (e) => { const divs = e && pageDivs(scrollRef.current, e.page); const n = divs && divs[e.item] && divs[e.item].firstChild; return n && { n, o: Math.min(e.offset, n.length) }; };
    const a = at(saved?.from), b = at(saved?.to);
    if (!a || !b) return;
    scrollRef.current.focus({ preventScroll: true });
    window.getSelection().setBaseAndExtent(a.n, a.o, b.n, b.o);
  }

  /** The box Note at a point over the pages (toContent), and what of it is there. */
  function rectAt(at, only = () => true, by = 5) {
    for (const note of notes) {
      if (note.kind !== 'rect' || note.pdfVersion !== version || !only(note)) continue;
      const handle = rectangleHandle(frameOf(boxParts(note)), at, by);
      if (handle) return { note, handle };
    }
    return null;
  }

  /**
   * An edge or corner of the selected rectangle Note (its popup open, or the
   * active Note) at a point: draggable with any tool (update28).
   */
  function selectedRectHandle(at) {
    const active = getState().activeNoteId;
    const hit = rectAt(at, (note) => note.id === popupNoteId || note.id === active, 6);
    return hit && hit.handle !== 'move' ? hit : null;
  }

  /** The frame of a box being drawn, moved or resized. start: { at, page, hit }. */
  function frameForEvent(start, e) {
    const pages = pageFrames();
    const { x, w } = pages[start.page - 1];
    const last = pages[pages.length - 1];
    const rel = (q) => ({ ...q, x: q.x - x });
    const f = dragRectangle(rel(start.at), rel(toContent(e.clientX, e.clientY)), { w, h: last.y + last.h }, start.hit && rel(frameOf(boxParts(start.hit.note))), start.hit?.handle);
    return { ...f, x: f.x + x };
  }
  /** Show the frame being drawn. */
  const drawFrame = (start, e) => setDrag({ page: start.page, ...fromPage(start.page, frameForEvent(start, e)) });

  /**
   * The text items of a page as its rendered text layer shows them, with the
   * measured box of every character (pdf.js scales each span to its glyphs);
   * null while the page has no text layer.
   */
  function measuredItems(text) {
    if (!text) return null;
    const range = document.createRange();
    const items = [];
    for (const [i, div] of text.divs.entries()) {
      const node = div.firstChild;
      if (!node || node.nodeType !== 3 || !div.isConnected) continue;
      const chars = [];
      let off = 0;
      let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
      for (const ch of Array.from(node.nodeValue)) {
        range.setStart(node, off);
        range.setEnd(node, off + ch.length);
        off += ch.length;
        const c = text.toPage(range.getBoundingClientRect());
        chars.push({ x: c.x, w: c.w });
        x0 = Math.min(x0, c.x); x1 = Math.max(x1, c.x + c.w); y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y + c.h);
      }
      if (!(x1 > x0) || !(y1 > y0)) continue;
      items.push({ i, str: node.nodeValue, x: x0, y: y0, w: x1 - x0, h: y1 - y0, base: y1, chars });
    }
    return items.length ? items : null;
  }

  /** The rectangle Note for a drag from start ({ at, page, hit }) to a client point. */
  async function createRectNote(start, e) {
    let frame = frameForEvent(start, e);
    if (!start.hit && (frame.w < scale || frame.h < scale)) return;
    const pages = pageFrames();
    const min = 8 * scale; // points: less than that on a page is no part of the box
    if (start.hit?.handle === 'move') frame = settleFrame(frame, pages, min);
    const parts = framePages(frame, pages, min).map((q) => ({ page: q.page, ...rectView(q.page, { x: q.x / scale, y: q.y / scale, w: q.w / scale, h: q.h / scale }, true) }));
    if (parts.length > 1) { withPages(parts.map((q) => q.page), (text) => boxOverPages(parts, text, start.hit?.note.id)); return; }
    if (!parts.length) return;
    const { page, ...rect } = parts[0];
    const content = await getTextContent(doc, page);
    // Real character positions from the text layer; the estimate only without one.
    const measured = measuredItems(laidText(page));
    const quote = measured ? textInBoxes(measured, rect) : textInRect(content, sizes[page - 1].h, rect);
    const { x, y, w, h } = rect;
    const dx = Math.min(2, w / 2), dy = Math.min(2, h / 2);
    // SyncTeX lookups at the text inside the box are more precise than its corners.
    const inside = [];
    for (const it of content.items) {
      if (!it.str || !it.str.trim()) continue;
      const b = itemBox(it, sizes[page - 1].h);
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      if (cx >= x && cx <= x + w && cy >= y && cy <= y + h) inside.push({ page, x: cx, y: cy });
    }
    const step = Math.max(1, Math.ceil(inside.length / 8));
    const samples = inside.filter((_, i) => i % step === 0 || i === inside.length - 1);
    onCreateNote?.({ kind: 'rect', page, rect, quote, samples,
      startPoint: { page, x: x + dx, y: y + dy }, endPoint: { page, x: x + w - dx, y: y + h - dy } }, start.hit?.note.id);
  }

  /**
   * A box over a page break: from the first word seen inside it to the last,
   * without what only stands between them (reading.js).
   */
  function boxOverPages(parts, text, id) {
    const inside = []; // { page, it, o: what it is in its page's text, x, end: its characters inside }
    for (const q of parts) {
      const v = views[q.page - 1];
      const y = Math.max(q.y, v.y), x = Math.max(q.x, v.x);
      const seen = { x, y, w: Math.min(q.x + q.w, v.x + v.w) - x, h: Math.min(q.y + q.h, v.y + v.h) - y };
      for (const it of measuredItems(text(q.page)) || []) {
        if (!textInBoxes([it], seen)) continue;
        const chars = it.chars.filter((c) => c.x + c.w / 2 >= seen.x && c.x + c.w / 2 <= seen.x + seen.w);
        inside.push({ page: q.page, seen, it, o: reading(q.page).items[it.i], x: chars[0].x, end: chars[chars.length - 1].x + chars[chars.length - 1].w });
      }
    }
    const [first, last] = [inside[0], inside[inside.length - 1]];
    const take = first ? taken(reading, { page: first.page, item: first.it.i }, { page: last.page, item: last.it.i }) : () => false;
    const kept = inside.filter((w) => take(w.page, w.it.i));
    let quote = '';
    const pieces = [];
    parts.forEach((q, k) => {
      const words = kept.filter((w) => w.page === q.page);
      const t = words.length ? textInBoxes(words.map((w) => w.it), words[0].seen) : '';
      const m = /(\p{L}+)-$/u.exec(quote);
      const next = m && /^\p{L}+/u.exec(t);
      if (t) quote = next && dividedWord(m[1], next[0], [...read.current.pages.values()].map((p) => p.text).join('\n')) ? quote.slice(0, -1) + t : quote ? `${quote}\n${t}` : t;
      // Its piece of the picture: whole lines at a break, and none of what is left out.
      const c = coloredPart(q);
      const out = inside.filter((w) => w.page === q.page && !take(w.page, w.it.i));
      if (!words.length) { if (c && !out.length) pieces.push({ page: q.page, x: c.x, y: c.y, w: c.w, h: c.h, left: c.x, top: c.y + 10, base: c.y + c.h - 2 }); return; }
      const rows = words.sort((a, b) => a.it.y - b.it.y);
      const groups = [[]];
      rows.forEach((w, i) => {
        if (i && out.some((o) => o.it.y > rows[i - 1].it.y && o.it.y < w.it.y && !rows.some((z) => z.it.y < o.it.y + o.it.h && z.it.y + z.it.h > o.it.y))) groups.push([]);
        groups[groups.length - 1].push(w);
      });
      groups.forEach((g, i) => {
        const y = k || i ? Math.min(...g.map((w) => w.it.y)) : q.y;
        const end = k < parts.length - 1 || i < groups.length - 1 ? Math.max(...g.map((w) => w.it.y + w.it.h)) : q.y + q.h;
        pieces.push(pieceOf(q.page, { x: q.x, y, w: q.w, h: end - y }, g.map((w) => w.o), q.x));
      });
    });
    const words = kept.filter((w) => w.it.str.trim());
    const step = Math.max(1, Math.ceil(words.length / 8));
    const point = (w, x) => ({ page: w.page, x, y: w.it.y + w.it.h / 2 });
    const { page, ...rect } = parts[0];
    onCreateNote?.({ kind: 'rect', page, rect, parts, pieces: pieces.length ? pieces : null, skip: reading(page).skip, quote,
      samples: words.filter((_, i) => i % step === 0 || i === words.length - 1).map((w) => point(w, (w.x + w.end) / 2)),
      startPoint: words.length ? point(words[0], words[0].x + 1) : { page, x: rect.x + 2, y: rect.y + 2 }, endPoint: words.length ? point(words[words.length - 1], words[words.length - 1].end - 1) : null }, id);
  }

  /** The text Note for the current selection in the PDF; false when nothing is selected. */
  function createTextNote() {
    const ends = selectedEnds(scrollRef.current);
    if (!ends) return false;
    window.getSelection().removeAllRanges();
    const pages = [];
    for (let p = ends.from.page; p <= ends.to.page; p += 1) pages.push(p);
    withPages(pages, (text) => {
      const got = pick(reading, ends.from, ends.to);
      const quote = flow(got.lines);
      const rects = [];
      const pieces = [];
      for (const part of got.parts) {
        const { page } = part[0];
        const own = runRects(part, text(page));
        if (!own.length) continue;
        rects.push(...own.map((q) => ({ page, ...q })));
        const { items, left } = reading(page);
        const words = part.map((q) => items[q.item]).filter((o) => !o.blank);
        pieces.push(pieceOf(page, bounds(own), words, left[words[0].col] ?? own[0].x));
      }
      if (!rects.length) return;
      const [a] = runRects(got.runs.slice(0, 1), text(got.from.page));
      const [b] = runRects(got.runs.slice(-1), text(got.to.page));
      const point = (page, q, x) => ({ page, x, y: q.y + q.h / 2 });
      onCreateNote?.({ kind: 'text', page: rects[0].page, rects, quote, selection: ends, ...(pieces.length > 1 ? { pieces, skip: reading(got.from.page).skip } : {}),
        startPoint: a ? point(got.from.page, a, a.x + 1) : point(rects[0].page, rects[0], rects[0].x + 1),
        endPoint: b ? point(got.to.page, b, b.x + b.w - 1) : null });
    });
    return true;
  }

  /** An insertion Note at a page point. */
  async function createPointNote(pt) {
    const { page, x, y } = pt;
    const ctx = await insertionContext(page, x, y);
    const caret = ctx.caret || { x, y: y - 6, h: 12 };
    const point = { x: caret.x, y: caret.y + caret.h / 2, h: caret.h };
    onCreateNote?.({ kind: 'point', page, point, quote: ctx.quote, pointLine: ctx.line || null, startPoint: { page, x: point.x, y: point.y }, endPoint: null });
  }

  // A press outside the open Note popup hides it first (see gestures.js).
  usePopupDismissOnPress(scrollRef, !!popupNoteId, () => onPopupDismiss?.());
  // Pointer-mode gestures (see gestures.js).
  usePreviewGestures(scrollRef, {
    noSpacePaging: true, // Space never pages (0.4.0 §6)
    active: () => tool === 'normal' && !!doc,
    caret: (x, y) => caretOver(scrollRef.current, x, y),
    inSelection: (x, y) => {
      const got = selected();
      return !!got && got.runs.some(({ page, item }) => { const c = pageDivs(scrollRef.current, page)[item].getBoundingClientRect(); return x >= c.left - 2 && x <= c.right + 2 && y >= c.top - 2 && y <= c.bottom + 2; });
    },
    textCommit: () => { createTextNote(); },
    rectUpdate: (d, x, y) => {
      if (!d.rectStart) {
        const pt = pointFromClient(d.x0, d.y0);
        if (!pt) return;
        const at = toContent(d.x0, d.y0);
        d.rectStart = { page: pt.page, at: { ...at, x: Math.max(pageLeft(pt.page), at.x) } };
      }
      drawFrame(d.rectStart, { clientX: x, clientY: y });
    },
    rectCommit: (d, x, y) => { setDrag(null); if (d.rectStart) createRectNote(d.rectStart, { clientX: x, clientY: y }); },
    cancel: () => setDrag(null),
    note: (e, { inSelection }) => {
      if (inSelection && createTextNote()) return;
      const pt = pointFromClient(e.clientX, e.clientY);
      if (pt) createPointNote({ ...pt, x: Math.max(0, pt.x) });
    },
  });

  // ---- Internal links: hover preview, click to jump (with a return point).

  async function resolveDest(dest) {
    let explicit = dest;
    if (typeof dest === 'string') explicit = await doc.getDestination(dest);
    if (!Array.isArray(explicit)) return null;
    const ref = explicit[0];
    const page = Number.isInteger(ref) ? ref + 1 : (await doc.getPageIndex(ref)) + 1;
    const p = await doc.getPage(page);
    const [vx, vy, , vy1] = p.view;
    const H = vy1 - vy;
    const kind = explicit[1] && explicit[1].name;
    let top = null; let left = null;
    if (kind === 'XYZ') { left = explicit[2]; top = explicit[3]; }
    else if (kind === 'FitH' || kind === 'FitBH') top = explicit[2];
    else if (kind === 'FitR') { left = explicit[2]; top = explicit[5]; }
    else if (kind === 'FitV' || kind === 'FitBV') left = explicit[2];
    return { page, y: top == null ? 0 : Math.max(0, H - (top - vy)), x: left == null ? null : left - vx };
  }

  function capturePosition() {
    const el = scrollRef.current;
    const a = captureAnchor();
    return a ? { ...a, zoom, left: el ? el.scrollLeft : 0 } : null;
  }

  function goToPoint(target) {
    const el = scrollRef.current;
    if (!el || !sizes.length) return;
    const p = Math.min(Math.max(1, target.page), sizes.length);
    if (revealFor(p, target.x, target.y)) {
      // Laid out again with the page whole, then shown (see the anchor above).
      anchorRef.current = { page: p, point: { x: target.x ?? 0, y: target.y, offsetY: 24, offsetX: target.x != null ? 40 : el.scrollLeft } };
      applied.current.userScrolled = true;
      return;
    }
    const tp = disp(p, target.x ?? 0, target.y);
    setScrollTop(el, Math.max(0, pageTops[p - 1] + tp.y * scale - 24));
    if (target.x != null) {
      const x = pageLeft(p) + tp.x * scale;
      if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth) el.scrollLeft = Math.max(0, x - 40);
    }
    applied.current.userScrolled = true;
    updateVisible();
  }

  /** Hovering a link to a place of this PDF: that part of its page, and scrolling there the whole PDF (update42). */
  const peeks = useRef({});
  async function showLinkPreview(link, a, ask) {
    try {
      const target = await resolveDest(link.dest);
      if (!target || !ask.on) return;
      const size = sizes[target.page - 1];
      const bandH = Math.min(size.h, Math.max(150, size.h * 0.3));
      const y0 = Math.max(0, Math.min(size.h - bandH, target.y - 24));
      const rect = { x: 0, y: y0, w: size.w, h: bandH };
      const width = Math.min(680, window.innerWidth - 32);
      const src = await renderRegion(doc, target.page, rect, Math.min(4, (width / size.w) * (window.devicePixelRatio || 1)));
      if (!ask.on) return; // the pointer left meanwhile
      const el = document.createElement('div');
      el.className = 'link-preview';
      el.setAttribute('aria-hidden', 'true');
      const view = document.createElement('div');
      const img = Object.assign(new Image(width, (bandH / size.w) * width), { src, alt: '' });
      view.append(img);
      el.append(view);
      const label = pageCorner(el);
      label(target.page);
      openPeek({
        ask, el, view, gap: 8, rects: () => [a.getBoundingClientRect()],
        reading: () => pdfReading(doc, { page: target.page, y: y0, scale: width / size.w, mark: passageAt(doc, target), label }),
      }).ready();
    } catch { /* unresolvable destination: no preview */ }
  }
  const hideLinkPreview = () => closePeek(peeks.current);
  useEffect(() => hideLinkPreview, []);

  // Links take no pointer events: the reader hit-tests them, so a press on a
  // link that turns into a drag acts on the PDF content below in every tool
  // (select text, quote it, draw a box), anchored at the press. A press and
  // release on the same link within the drag threshold follows it once.
  // Hovering an internal link previews its destination; Option / Alt ignores links.
  const hoverLink = useRef(null);
  function linkAt(x, y) {
    const el = scrollRef.current;
    if (!el) return null;
    for (const a of el.querySelectorAll('.pdf-page:not(.djvu-page) .pdf-link')) {
      const r = a.getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return a;
    }
    return null;
  }
  const linkOf = (a) => (a ? (links[Number(a.dataset.linkPage)] || [])[Number(a.dataset.linkIndex)] || null : null);
  function setHoverLink(a) {
    if (a === hoverLink.current) return;
    if (hoverLink.current) hoverLink.current.classList.remove('hover');
    hoverLink.current = a;
    scrollRef.current?.classList.toggle('over-link', !!a);
    if (!a) return;
    a.classList.add('hover');
    const l = linkOf(a);
    if (l && !l.url && !l.file) askPeek({ key: a, owner: peeks.current, over: (e) => linkAt(e.clientX, e.clientY) === a, open: (ask) => showLinkPreview(l, a, ask) });
  }

  /**
   * Follow a link: in this reader, or — newTab (middle-click, Cmd/Ctrl+click;
   * with Shift in the foreground) — in an independent preview tab at the
   * destination page, this reader keeping its position.
   */
  async function followLink(link, e, { newTab = false, background = true } = {}) {
    e.preventDefault();
    e.stopPropagation();
    hideLinkPreview();
    if (link.url) { window.open(link.url, '_blank', 'noopener,noreferrer'); return; }
    if (link.file) { onFileLink?.(link.file); return; }
    if (newTab && onLinkNewTab) {
      const target = await resolveDest(link.dest).catch(() => null);
      const h = target && sizes[target.page - 1] ? sizes[target.page - 1].h : 0;
      if (target) onLinkNewTab({ page: target.page, frac: h ? Math.min(0.95, Math.max(0, (target.y - 24) / h)) : 0 }, { background });
      return;
    }
    const before = capturePosition();
    const target = await resolveDest(link.dest).catch(() => null);
    if (!target) return;
    goToPoint(target);
    onLinkJump?.(before);
  }

  // ---- Trimmed edges. A blue line marks a page break whose margins or page
  // headers are hidden: a click (a tap) shows them for now; a plain drag of a
  // page's edge (on a phone: long-press, then drag) adjusts the margins of
  // every page, snapping to the automatic position and to the page's edge.
  // Twoside documents mirror left and right between odd and even pages.

  /** Whether the break below page p hides something. */
  const breakBelow = (p) => {
    if (p >= sizes.length) return false;
    const a = views[p - 1], b = views[p];
    return (a.trimmed && a.y + a.h < sizes[p - 1].h - 0.5) || (b.trimmed && b.y > 0.5);
  };
  /** Whether the break below page p was clicked open (it would hide something). */
  const openBelow = (p) => {
    if (!model || p >= sizes.length || !(reveal[p]?.bottom || reveal[p + 1]?.top)) return false;
    const box = (i) => pageBox({ model, group: groupOf(i), body: trimRes.bodies[i], full: trimRes.full[i], size: sizes[i] });
    const a = box(p - 1), b = box(p);
    return (a.trimmed && a.y + a.h < sizes[p - 1].h - 0.5) || (b.trimmed && b.y > 0.5);
  };
  /** The quick hint (hint.js) of a page edge under the pointer: { key, text } or null. */
  function edgeHint(hit) {
    if (!hit) return null;
    if (hit.side === 'left' || hit.side === 'right') {
      return onMargins ? { key: `pdf-side:${hit.page}:${hit.side}`, text: t('Drag: {a}', { a: t('trim the side margins (mirrored on facing pages in a two-sided layout)') }) } : null;
    }
    const above = hit.side === 'top' ? hit.page - 1 : hit.page;
    if (above < 1 || above >= sizes.length) return null;
    if (breakBelow(above)) {
      return { key: `pdf-break:${above}:hidden`, text: [t('Margins and page headers are hidden here'), t('Click: {a}', { a: t('show them here') }), ...(onMargins ? [t('Drag up or down: {a}', { a: t('adjust the top and bottom margins (every page)') })] : [])].join('\n') };
    }
    if (openBelow(above)) return { key: `pdf-break:${above}:open`, text: t('Click: {a}', { a: t('hide them again') }) };
    return null;
  }
  const hintKey = useRef(null);
  /** Show the hint of the edge under the pointer (the same hit test as the cursor), or hide it. */
  function edgeHover(hit) {
    const h = edgeHint(hit);
    if (hintKey.current && (!h || h.key !== hintKey.current)) clearHint(hintKey.current);
    hintKey.current = h ? h.key : null;
    if (h) hintAt(h.key, h.text);
  }
  // The side line near the pointer (a faint one where nothing is trimmed).
  const [nearSide, setNearSide] = useState(null);
  /** While a side edge is dragged, the same edge on every page (mirrored on the other group) shows its line. */
  const dragSide = (i, side) => {
    const d = edgeDrag.current;
    if (!dragModel || !d || !d.moved || (d.side !== 'left' && d.side !== 'right')) return false;
    const key = (g, s) => ((s === 'left') !== (model.twoside && g === 1) ? 'l' : 'r');
    return key(groupOf(d.page - 1), d.side) === key(groupOf(i), side);
  };
  /**
   * The page edge at a client point: { page, side, el } or null. In Text Note
   * and Rectangle Note modes (update29) the area is smaller: a break only
   * about 2 px around the line in the middle of the gap, a side only about
   * 3 px outside the page, so a drag on the page's first line is a Note.
   */
  function edgeAt(clientX, clientY, touch = false) {
    if (!model || !scrollRef.current) return null;
    const narrow = tool !== 'normal'; // (a finger too: a box begins at the text beside a trimmed edge)
    for (const el of scrollRef.current.querySelectorAll('.pdf-page.trimmed')) {
      const side = edgeHit(el.getBoundingClientRect(), clientX, clientY, { touch, narrow, gap: PAGE_GAP, sides: rot === 0 });
      if (side === undefined) continue;
      if (!side) return null;
      return { page: Number(el.dataset.page), side, el };
    }
    return null;
  }
  /** A margin drag given up for a Note gesture: the margins as before, nothing saved. */
  function cancelEdgeDrag() {
    const d = edgeDrag.current;
    if (!d) return;
    edgeDrag.current = null;
    clearTimeout(d.timer);
    scrollRef.current?.classList.remove('edge-dragging');
    setDragModel(null);
  }
  // A gesture key pressed during a margin drag (Pointer mode): the margin goes
  // back and the gesture (web/gestures.js) previews from the original press.
  useEffect(() => {
    const kd = (e) => {
      const d = edgeDrag.current;
      if (!d || d.touch || tool !== 'normal' || !gesturesEnabled()) return;
      if (gestureModeForKey(gestureKeyOf(e))) cancelEdgeDrag();
    };
    window.addEventListener('keydown', kd, true);
    return () => window.removeEventListener('keydown', kd, true);
  }, [tool]);
  /** Show (or hide again) what a page break hides: page p's foot and the next page's head. */
  function toggleBreak(page, side) {
    const [a, b] = side === 'top' ? [page - 1, page] : [page, page + 1];
    if (a < 1 || b > sizes.length) return;
    const open = reveal[a]?.bottom || reveal[b]?.top;
    setReveal((r) => {
      const n = { ...r };
      if (open) { delete n[a]; delete n[b]; } else { n[a] = { ...n[a], bottom: true }; n[b] = { ...n[b], top: true }; }
      return n;
    });
  }
  /** A press on a page edge: true when it is handled here. */
  function edgePress(e) {
    const touch = e.pointerType === 'touch';
    const hit = edgeAt(e.clientX, e.clientY, touch);
    if (!hit) return false;
    const v = views[hit.page - 1];
    const v0 = hit.side === 'top' ? v.y : hit.side === 'bottom' ? v.y + v.h : hit.side === 'left' ? v.x : v.x + v.w;
    // auto: the edges as set for the sides, without those set by hand (a drag back there snaps to it).
    const sides = margins && 'sides' in margins ? margins.sides : null;
    const d = { ...hit, pointer: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, active: !touch, base: model, auto: withMargins(autoModel, { sides, fixed: [] }), sides, touch, scale, v0 };
    if (hintKey.current) { clearHint(hintKey.current); hintKey.current = null; }
    edgeDrag.current = d;
    if (touch) {
      // A long press starts the drag; moving first scrolls as usual.
      d.timer = setTimeout(() => {
        if (edgeDrag.current !== d) return;
        d.active = true;
        try { scrollRef.current.setPointerCapture(d.pointer); } catch { /* gone */ }
        scrollRef.current.classList.add('edge-dragging');
        navigator.vibrate?.(10);
      }, 450);
    } else {
      e.preventDefault();
      scrollRef.current.setPointerCapture(e.pointerId);
    }
    return true;
  }
  function edgeMove(e) {
    const d = edgeDrag.current;
    if (!d || d.pointer !== e.pointerId) return false;
    const far = Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > (d.touch ? 8 : 4);
    if (!d.active) { if (far) { clearTimeout(d.timer); edgeDrag.current = null; } return !!edgeDrag.current; }
    if (!far && !d.moved) return true;
    d.moved = true;
    if (!onMargins) return true;
    const el = scrollRef.current.querySelector(`.pdf-page[data-page="${d.page}"]`);
    if (!el) return true;
    const r = el.getBoundingClientRect();
    const c = shown(d.page);
    // The edge moves as far as the pointer (the scale stays while dragging).
    const v = d.v0 + (d.side === 'top' || d.side === 'bottom' ? e.clientY - d.y0 : e.clientX - d.x0) / d.scale;
    if (d.side === 'left' || d.side === 'right') d.opposite ??= d.side === 'right' ? r.left : r.right;
    const sz = sizes[d.page - 1];
    const edge = d.side === 'top' || d.side === 'left' ? 0 : d.side === 'bottom' ? sz.h : sz.w;
    // Back at the page's automatic edge, the edge is automatic again.
    const a = pageBox({ model: d.auto, group: groupOf(d.page - 1), body: trimRes.bodies[d.page - 1], full: trimRes.full[d.page - 1], size: sz });
    const autoAt = d.side === 'top' ? a.y : d.side === 'bottom' ? a.y + a.h : d.side === 'left' ? a.x : a.x + a.w;
    const next = dragEdge(d.base, groupOf(d.page - 1), d.side, v, { snaps: [edge], tol: 8 / scale, auto: d.auto, autoAt });
    // The dragged page stays where it is on the screen (its edge follows the pointer).
    const box = scrollRef.current.getBoundingClientRect();
    const mid = { x: c.x + c.w / 2, y: c.y + c.h / 2 };
    anchorRef.current = { page: d.page, point: { ...undisp(d.page, mid.x - c.x, mid.y - c.y), offsetY: r.top + (c.h / 2) * scale - box.top, offsetX: r.left + (c.w / 2) * scale - box.left } };
    d.model = next;
    setDragModel(next);
    return true;
  }
  function edgeRelease(e, cancel = false) {
    const d = edgeDrag.current;
    if (!d || d.pointer !== e.pointerId) return false;
    edgeDrag.current = null;
    clearTimeout(d.timer);
    scrollRef.current?.classList.remove('edge-dragging');
    if (cancel) { setDragModel(null); return true; }
    if (!d.moved) {
      if (d.side === 'top' || d.side === 'bottom') toggleBreak(d.page, d.side);
      setDragModel(null);
      return true;
    }
    // The scale fits again: what is at the top of the view stays there.
    anchorRef.current = captureAnchor();
    if (d.model && onMargins) {
      // A side dragged decides the sides (whole unless set before); a top or bottom edge doesn't.
      const side = d.side === 'left' || d.side === 'right';
      onMargins(marginsRecord(d.model, d.sides || (side ? 'whole' : null)));
    }
    setDragModel(null);
    return true;
  }
  // A horizontal drag keeps the opposite edge where it is on the screen (pages
  // are centered, so a narrower page would move both of its edges).
  useLayoutEffect(() => {
    const d = edgeDrag.current;
    const pagesEl = scrollRef.current?.querySelector('.pdf-pages');
    if (!pagesEl) return;
    if (!dragModel || !d || d.opposite == null) { pagesEl.style.transform = ''; return; }
    const el = scrollRef.current.querySelector(`.pdf-page[data-page="${d.page}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const now = d.side === 'right' ? r.left : r.right;
    d.shift = (d.shift || 0) + d.opposite - now;
    pagesEl.style.transform = d.shift ? `translateX(${d.shift}px)` : '';
  });

  // The Rectangle Note tool: a one-finger drag draws, it never pans.
  useNoTouchPan(scrollRef, tool === 'rect');

  // A phone's drag on an edge must not scroll the page.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const stop = (e) => { if (edgeDrag.current?.active) e.preventDefault(); };
    el.addEventListener('touchmove', stop, { passive: false });
    return () => el.removeEventListener('touchmove', stop);
  }, [doc]);

  async function handleMouseUp(e) {
    if (edgeRelease(e)) return;
    const start = mouseRef.current;
    if (!start || start.pointer !== e.pointerId) return;
    mouseRef.current = null;
    setDrag(null);
    if (!doc) return;
    const moved = Math.hypot(e.clientX - start.x, e.clientY - start.y) > 4 || !!start.dragged;
    if (start.link && !moved && linkAt(e.clientX, e.clientY) === start.link) {
      const l = linkOf(start.link);
      if (l) {
        if (start.captured) try { scrollRef.current.releasePointerCapture(e.pointerId); } catch { /* released */ }
        window.getSelection()?.removeAllRanges();
        const newTab = start.mod || start.shift;
        await followLink(l, e, { newTab, background: !start.shift });
        return;
      }
    }
    if (start.mod) {
      if (!moved && start.pt) onReverse?.(start.pt);
      return;
    }
    // A resized rectangle Note: the same Note takes the new area.
    if (start.resize) {
      if (moved) await createRectNote(start, e);
      else onNoteClick?.(start.hit.note.id);
      return;
    }
    if (tool === 'normal') return;
    if (tool === 'rect') {
      if (moved) { await createRectNote(start, e); return; }
      if (start.hit) { onNoteClick?.(start.hit.note.id); return; }
    } else {
      if (createTextNote()) return;
    }
    if (moved || !start.pt || start.pt.x < 0) return;
    await createPointNote(start.pt);
  }

  // Middle-click on a link: a new tab (background; with Shift, the foreground). A middle drag does not follow it.
  const middle = useRef(null);
  async function handleMiddleClick(e) {
    if (e.button !== 1 || e.altKey) return;
    const m = middle.current;
    middle.current = null;
    const a = linkAt(e.clientX, e.clientY);
    if (!a || !m || Math.hypot(e.clientX - m.x, e.clientY - m.y) > 4) return;
    const l = linkOf(a);
    if (l) await followLink(l, e, { newTab: true, background: !e.shiftKey });
  }

  function handleMouseDown(e) {
    if (e.button !== 0 || !e.isPrimary || e.target.closest('.pdf-marker, .note-popup')) return;
    // macOS Control-click is a secondary click, not inverse SyncTeX.
    if (e.ctrlKey && !e.metaKey && /Mac/.test(navigator.platform)) return;
    // A drag with a Note gesture key held is only the gesture, also on a page break or edge (update29).
    const gestureHeld = tool === 'normal' && gesturesEnabled() && !!heldGestureMode(e);
    if (!e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && !gestureHeld && edgePress(e)) return;
    const rectTool = tool === 'rect' && !(e.ctrlKey || e.metaKey);
    // The selected rectangle's edges and corners resize it whatever tool is active.
    if (!rectTool && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) {
      const at = toContent(e.clientX, e.clientY);
      const rh = selectedRectHandle(at);
      if (rh) {
        e.preventDefault();
        window.getSelection()?.removeAllRanges();
        scrollRef.current.setPointerCapture(e.pointerId);
        mouseRef.current = { at, page: rh.note.page, x: e.clientX, y: e.clientY, pointer: e.pointerId, hit: rh, resize: true, captured: true };
        return;
      }
    }
    if (!rectTool && e.target.closest('.pdf-note-anchor')) return;
    const at = toContent(e.clientX, e.clientY);
    const hit = rectTool ? rectAt(at) : null;
    const pt = pointFromClient(e.clientX, e.clientY);
    if (!hit && (!pt || pt.x < 0)) return;
    const start = { pt, at, page: hit ? hit.note.page : pt.page, x: e.clientX, y: e.clientY, mod: e.ctrlKey || e.metaKey, shift: e.shiftKey, pointer: e.pointerId };
    // A press on a link (Option / Alt ignores links): plain follows it here;
    // Cmd/Ctrl or Shift opens it in a new tab. Off links, Cmd/Ctrl+click stays inverse SyncTeX.
    start.link = !e.altKey ? linkAt(e.clientX, e.clientY) : null;
    if (!rectTool && !start.link && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && !e.defaultPrevented && e.pointerType !== 'touch') selectFromPress(scrollRef.current, e);
    if (rectTool) {
      start.hit = hit;
      e.preventDefault();
      scrollRef.current.setPointerCapture(e.pointerId);
      start.captured = true;
    }
    mouseRef.current = start;
  }

  function handleMouseMove(e) {
    if (edgeMove(e)) return;
    if (!e.buttons && e.pointerType === 'mouse') {
      const hit = edgeAt(e.clientX, e.clientY);
      scrollRef.current?.classList.toggle('edge-ns', !!hit && (hit.side === 'top' || hit.side === 'bottom'));
      scrollRef.current?.classList.toggle('edge-ew', !!hit && (hit.side === 'left' || hit.side === 'right'));
      // The hint and the faint side line follow the same hit test as the cursor.
      edgeHover(hit);
      const near = hit && (hit.side === 'left' || hit.side === 'right') ? `${hit.page}:${hit.side}` : null;
      if (near !== nearSide) setNearSide(near);
    }
    const press = mouseRef.current && mouseRef.current.pointer === e.pointerId ? mouseRef.current : null;
    // Crossing the drag threshold turns a press on a link into a drag on the content: no preview.
    if (press && !press.dragged && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4) press.dragged = true;
    setHoverLink(press || e.altKey || e.buttons ? null : linkAt(e.clientX, e.clientY));
    if (press && press.resize) { drawFrame(press, e); return; }
    if (tool !== 'rect') {
      const rh = !e.buttons ? selectedRectHandle(toContent(e.clientX, e.clientY)) : null;
      scrollRef.current?.classList.toggle('rect-resize-hover', !!rh);
      if (rh) scrollRef.current?.style.setProperty('--rect-cursor', `${rh.handle}-resize`);
      return;
    }
    const start = mouseRef.current;
    if (start && start.pointer === e.pointerId && start.captured) {
      drawFrame(start, e);
      return;
    }
    // Set on the scroll container so the page and the Note overlays above it share the cursor.
    const hit = rectAt(toContent(e.clientX, e.clientY));
    scrollRef.current?.style.setProperty('--rect-cursor', hit ? (hit.handle === 'move' ? 'move' : hit.handle + '-resize') : 'crosshair');
  }

  function handleKeyDown(e) {
    const el = scrollRef.current;
    if (!el || !sizes.length) return;
    if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault();
      const cur = pageRef.current;
      const next = Math.min(sizes.length, Math.max(1, cur + (e.key === 'PageDown' ? 1 : -1)));
      const a = captureAnchor();
      const target = a && e.key === 'PageUp' && a.frac > 0.02 ? cur : next;
      el.scrollTop = pageTops[target - 1] - (target === 1 ? PAGE_GAP : 0) + (zoom === 'fit-page' ? -PAGE_GAP / 2 : 0);
      applied.current.userScrolled = true;
    }
  }

  // Public API.
  if (apiRef) {
    apiRef.current = {
      doc: () => doc,
      scale: () => scale,
      scroller: () => scrollRef.current,
      /** How far down in the view's content a place of a page is, or null. */
      topOf: (page, x, y) => (sizes[page - 1] ? pageTops[page - 1] + disp(page, x, y).y * scale : null),
      /** A place near the top of the view, without user-scroll side effects. */
      scrollToPlace({ page, x, y }) {
        const el = scrollRef.current;
        if (!el || !sizes[page - 1]) return;
        anchorRef.current = null;
        setScrollTop(el, Math.max(0, pageTops[page - 1] + disp(page, x, y).y * scale - 40));
        updateVisible();
      },
      numPages: () => sizes.length,
      pageSize: (p) => sizes[p - 1],
      rotation: () => rot,
      currentPage: () => pageRef.current,
      screenshot: (page, rect) => renderRegion(doc, page, rect, 2),
      textContent: (page) => getTextContent(doc, page),
      selectionStart,
      restoreSelection,
      capturePosition,
      /** Restore a position from capturePosition(): page, zoom and scroll. */
      restorePosition(pos) {
        if (!pos) return;
        const el = scrollRef.current;
        if (String(pos.zoom) !== String(zoom) && onZoom) {
          anchorRef.current = { page: pos.page, frac: pos.frac };
          onZoom(pos.zoom);
          setTimeout(() => { if (scrollRef.current) scrollRef.current.scrollLeft = pos.left || 0; }, 60);
          return;
        }
        if (!el || !sizes.length) return;
        const p = Math.min(Math.max(1, pos.page), sizes.length);
        setScrollTop(el, fracTop(p, pos.frac));
        el.scrollLeft = pos.left || 0;
        updateVisible();
      },
      /** The whole rendered page as a PNG blob. */
      async pageImage(page) {
        const sz = sizes[page - 1];
        if (!doc || !sz) return null;
        const url2 = await renderRegion(doc, page, { x: 0, y: 0, w: sz.w, h: sz.h }, 2);
        return (await fetch(url2)).blob();
      },
      /** The body text nearest the centre of the viewport, in page coordinates. */
      async centerPoint() {
        const el = scrollRef.current;
        if (!el || !doc || !sizes.length) return null;
        const r = el.getBoundingClientRect();
        const pt = pointFromClient(r.left + r.width / 2, r.top + el.clientHeight / 2);
        if (!pt) return null;
        const content = await getTextContent(doc, pt.page);
        const H = sizes[pt.page - 1].h;
        let best = null;
        for (const it of content.items) {
          if (!it.str || !it.str.trim() || it.str.trim().length < 2) continue;
          const b = itemBox(it, H);
          if (b.h > 30) continue; // titles and large symbols are poor anchors
          const d = Math.abs(b.y + b.h / 2 - pt.y);
          if (!best || d < best.d) best = { d, b };
        }
        if (!best) return { page: pt.page, x: sizes[pt.page - 1].w / 2, y: pt.y };
        return { page: pt.page, x: best.b.x + Math.min(4, best.b.w / 2), y: best.b.y + best.b.h / 2 };
      },
      /** Put a page position at the vertical centre without user-scroll side effects. */
      scrollToPoint(page, y) {
        const el = scrollRef.current;
        if (!el || !sizes.length) return;
        const p = Math.min(Math.max(1, page), sizes.length);
        setScrollTop(el, Math.max(0, pageTops[p - 1] + disp(p, sizes[p - 1].w / 2, y).y * scale - el.clientHeight / 2));
        updateVisible();
      },
      async searchText(query, { caseSensitive = false, wholeWord = false } = {}) {
        if (!doc || !query) return [];
        let src = escapeRegExp(query).replace(/\s+/g, '\\s*');
        if (wholeWord) src = `(?<![\\p{L}\\p{N}])${src}(?![\\p{L}\\p{N}])`;
        const re = new RegExp(src, `gu${caseSensitive ? '' : 'i'}`);
        const out = [];
        for (let p = 1; p <= sizes.length; p += 1) {
          const content = await getTextContent(doc, p);
          const { s, map } = pageString(content);
          let m;
          re.lastIndex = 0;
          while ((m = re.exec(s))) {
            if (!m[0].length) { re.lastIndex += 1; continue; }
            const parts = rangeToItems(content, map, m.index, m.index + m[0].length);
            const rects = parts.map((x) => charsBox(x.item, sizes[p - 1].h, x.a, x.b));
            if (rects.length) out.push({ page: p, rects, text: m[0] });
          }
        }
        return out;
      },
      async findWordNear(page, box, word, { caseSensitive = false } = {}) {
        if (!doc || !word) return null;
        const content = await getTextContent(doc, page);
        const H = sizes[page - 1].h;
        const re = new RegExp(escapeRegExp(word.trim()).replace(/\s+/g, '\\s*'), `gu${caseSensitive ? '' : 'i'}`);
        let best = null;
        for (const it of content.items) {
          if (!it.str) continue;
          const b = itemBox(it, H);
          const cy = b.y + b.h / 2;
          if (cy < box.y - 4 || cy > box.y + box.h + 4) continue;
          let m;
          re.lastIndex = 0;
          while ((m = re.exec(it.str))) {
            const r = charsBox(it, H, m.index, m.index + m[0].length);
            const d = Math.abs(r.x - (box.cx ?? r.x));
            if (!best || d < best.d) best = { d, r };
            if (!m[0].length) re.lastIndex += 1;
          }
        }
        return best ? best.r : null;
      },
      pointFromClient,
      /** Whether a scroll request (or none) is done and every page on the screen drawn; also when there is nothing to draw. */
      shows(req) {
        if (!url || error) return true;
        const el = scrollRef.current;
        if (!doc || !sizes.length || !el || !el.clientHeight || (trim && !trimRes)) return false;
        if (req && (applied.current.at !== req.at || applied.current.layoutKey !== undefined && applied.current.layoutKey !== layoutKey)) return false;
        return pageTops.every((top, i) => top + shown(i + 1).h * scale <= el.scrollTop || top >= el.scrollTop + el.clientHeight || !!el.querySelector(`.pdf-page[data-page="${i + 1}"] .pdf-canvas canvas`));
      },
      /** Trimmed reading: the margins in use, the automatic ones and each page's part shown (page coordinates). */
      trim: () => ({ model, auto: autoModel, views }),
    };
  }

  const byPage = (p) => highlights.filter((h) => h.page === p);
  const pageNotes = (p) => notes.filter((n) => (n.page === p || (n.parts || n.rects)?.some((r) => r.page === p)) && n.pdfVersion === version);
  /** Where a Note is, for its popup, relative to its first page's corner on the screen. */
  const notePlace = (n) => {
    const all = n.parts || n.pieces;
    const f = fromPage(n.page, frameOf(all && all.length > 1 ? all : [{ page: n.page, ...(noteBounds(n) || { x: 40, y: 40, w: 10, h: 10 }) }]));
    if (n.pieces && n.kind === 'text') {
      // The highest gap between its parts: a page break's margins.
      let end = Infinity;
      for (const q of n.pieces.map((r) => fromPage(n.page, frameOf([r]))).sort((a, b) => a.y - b.y)) {
        if (q.y - end > (f.gap ? f.gap.h : 0)) f.gap = { y: end - f.y, h: q.y - end };
        end = Math.max(end === Infinity ? q.y : end, q.y + q.h);
      }
    }
    return f;
  };
  /** The gaps a box over a page break colors: those between two pages it colors to their edges. */
  const coloredGaps = (n) => {
    const f = fromPage(n.page, frameOf(n.parts));
    return n.parts.slice(1).map((q, i) => {
      const a = n.parts[i], [ca, cq] = [coloredPart(a), coloredPart(q)];
      const v = views[a.page - 1];
      if (!ca || !cq || ca.y + ca.h < v.y + v.h - 0.5 || cq.y > views[q.page - 1].y + 0.5) return null;
      return { left: `${f.x}px`, width: `${f.w}px`, top: `${pageTops[q.page - 1] - PAGE_GAP - pageTops[n.page - 1]}px`, height: `${PAGE_GAP}px`, background: `${noteColor(n.num)}22` };
    }).filter(Boolean);
  };
  // A Note rebuilt after its code was edited has no place on this PDF any more (no box, no marker).
  const markerNotes = (p) => notes.filter((n) => n.page === p && !n.pdfRebuilt);

  // A reply's marks: of the PDF that is drawn, until a new build's are found.
  const spots = marks && doc && marks.url === docUrlRef.current ? marks.spots : [];
  /** The bubbles of the marks that begin on a page, in its margin, clear of the Notes' numbers and of a navigation rail. */
  const pageBubbles = (p) => {
    const own = spots.filter((s) => s.rows[0].page === p);
    if (!own.length) return null;
    const size = marks.size;
    const css = scrollRef.current ? getComputedStyle(scrollRef.current) : null;
    const rail = (side) => (css && parseFloat(css.getPropertyValue(`--rail-${side}`))) || 0;
    const left = pageLeft(p);
    const all = Math.max(scrollRef.current ? scrollRef.current.clientWidth : width, maxW * scale + GUTTER * 2);
    const room = Math.min(38, left - rail('l') - 2);
    const items = own.map((s) => {
      const lines = fromPage(p, frameOf(s.rows.map((r) => ({ page: r.page, x: r.x, y: r.top, w: r.w, h: r.bottom - r.top }))));
      const first = rectView(p, { x: s.beside.x, y: s.rows[0].top, w: 0, h: s.rows[0].bottom - s.rows[0].top });
      const edge = Math.max(0, Math.min(shown(p).w, first.x)) * scale;
      return { id: s.id, i: s.i, side: s.beside.side, lines, x: s.beside.side === 'left' ? edge - 7 - size : edge + 7, y: (first.y + first.h / 2) * scale - size / 2 };
    });
    return marks.bubbles(items, {
      taken: markerNotes(p).map((n) => noteBounds(n)).filter(Boolean).map((b) => ({ x: -room, y: rectView(p, b).y * scale, w: Math.max(14, Math.min(26, room - 2)), h: 24 })),
      min: rail('l') + 3 - left, max: all - left - Math.max(rail('r'), 2) - size - 1, areaRef: scrollRef,
    });
  };

  if (!url) return <div class={`pdf-viewer empty ${className}`}><div class="pdf-empty">{emptyMessage || ''}</div>{bar}</div>;

  return (
    <div class={`pdf-viewer ${className} tool-${tool}`}>
      {error && (renderError ? renderError(error) : <div class="pdf-error">{error}</div>)}
      <div class="pdf-scroll" ref={scrollRef} tabIndex={0} onScroll={onScroll} onPointerDown={handleMouseDown} onPointerUp={handleMouseUp} onPointerMove={handleMouseMove} onPointerCancel={(e) => { edgeRelease(e, true); mouseRef.current = null; setDrag(null); }} onPointerLeave={() => { setHoverLink(null); edgeHover(null); if (nearSide) setNearSide(null); }} onKeyDown={handleKeyDown}
        onPointerDownCapture={(e) => {
          // A middle press on a link, seen before the preview gestures (which stop the
          // event for bound buttons and cancel its compatibility mouse events).
          if (e.button === 1) middle.current = !e.altKey && linkAt(e.clientX, e.clientY) ? { x: e.clientX, y: e.clientY } : null;
        }}
        onMouseDown={(e) => { if (e.button === 1 && middle.current) e.preventDefault(); /* no autoscroll from a link */ }}
        onAuxClick={handleMiddleClick}>
        <div class="pdf-pages" style={{ paddingLeft: `${GUTTER}px`, paddingRight: `${GUTTER}px` }}>
          {sizes.map((sz, i) => {
            const p = i + 1;
            return (
              <PdfPage key={p} doc={doc} num={p} size={sz} crop={shown(p)} box={views[i]} scale={scale} rotation={rot} visible={visible.has(p)} onScreen={onScreen.has(p)}
                flat={<>
                {breakBelow(p) ? <div class="pdf-break" data-break={p} /> : openBelow(p) && <div class="pdf-break open" data-break={p} />}
                {views[i].trimmed && model && rot === 0 && onMargins && ['left', 'right'].map((side) => {
                  const v = views[i];
                  const cut = side === 'left' ? v.x > 0.5 : v.x + v.w < sizes[i].w - 0.5;
                  return <div key={side} class={`pdf-edge ${side}${cut ? ' cut' : ''}${nearSide === `${p}:${side}` || dragSide(i, side) ? ' near' : ''}`} data-side={side} />;
                })}
                {drag && drag.page === p && <div class="pdf-rubber" style={{ left: `${drag.x}px`, top: `${drag.y}px`, width: `${Math.max(1, drag.w)}px`, height: `${Math.max(1, drag.h)}px` }} />}
                {pageNotes(p).filter((n) => n.kind === 'rect' && n.parts && n.page === p).map((n) => {
                  const f = fromPage(p, frameOf(n.parts));
                  return <Fragment key={`f${n.id}`}>
                    {coloredGaps(n).map((style, k) => <div key={k} class="pdf-note-anchor" style={style} onClick={() => onNoteClick && onNoteClick(n.id)} />)}
                    <div class="pdf-note-frame" style={{ left: `${f.x}px`, top: `${f.y}px`, width: `${f.w}px`, height: `${f.h}px`, borderColor: noteColor(n.num) }} />
                  </Fragment>;
                })}
                {markerNotes(p).map((n) => {
                  const b0 = noteBounds(n);
                  if (!b0) return null;
                  const b = rectView(p, b0);
                  const stale = n.pdfVersion !== version;
                  return (
                    <button key={`m${n.id}`} data-note-id={n.id} class={`pdf-marker${stale ? ' stale' : ''}${pickedIds.includes(n.id) ? ' picked' : ''}`} title={stale ? 'The PDF has changed since this note was made' : ''} style={{ top: `${b.y * scale}px`, '--gap': `${pageLeft(p)}px`, background: noteColor(n.num) }}
                      onPointerDown={(e) => { if (!(isMac ? e.metaKey : e.ctrlKey)) e.stopPropagation(); }}
                      onClick={(e) => { if (notesDraggable && (isMac ? e.metaKey : e.ctrlKey)) { e.preventDefault(); toggleElementSelection(n.id, { enter: true }); return; } if (onNoteClick) onNoteClick(n.id); }}>{n.num}</button>
                  );
                })}
                {pageBubbles(p)}
                {notes.filter((n) => n.id === popupNoteId && n.page === p).map((n) => {
                  return <NotePopup key={`p${noteKey(n.id)}`} noteId={n.id} sel={notePlace(n)} areaRef={scrollRef} onMouseDown={(e) => e.stopPropagation()} onMouseUp={(e) => e.stopPropagation()}>{renderPopup && renderPopup(n)}</NotePopup>;
                })}
                </>}
                onTextReady={() => setTextTick((x) => x + 1)}
                onLinks={(n, l) => setLinks((m) => (m[n] && m[n].length === l.length ? m : { ...m, [n]: l }))}>
                {(links[p] || []).map((l, k) => (
                  <a key={`l${k}`} class={`pdf-link ${l.url ? 'external' : 'internal'}`} href={l.url || '#'} style={rectStyle(l, scale)}
                    title={l.url || undefined} aria-label={l.url ? l.url : 'Internal link'} data-link-page={p} data-link-index={k} tabIndex={-1} draggable={false}
                    onClick={(e) => e.preventDefault()} />
                ))}
                {spots.map((s) => s.rows.map((r, k) => r.page === p && <div key={`${s.id}:${k}`} class={`doc-mark${marks.on(s.id) ? ' on' : ''}`} data-doc-mark={s.i} style={rectStyle({ x: r.x, y: r.top, w: r.w, h: r.y - r.top }, scale)} />))}
                {byPage(p).map((h, k) => <div key={`h${h.at || ''}:${k}`} class={`pdf-hl pdf-hl-${h.kind || 'sync'}`} style={rectStyle(h, scale)} />)}
                {pageNotes(p).map((n) => {
                  const color = noteColor(n.num);
                  if (n.kind === 'text') return (n.rects || []).filter((r) => r.page === p).map((r, k) => <div key={`${n.id}-${k}`} class="pdf-note-anchor" style={{ ...rectStyle(r, scale), background: `${color}66` }} onClick={() => onNoteClick && onNoteClick(n.id)} />);
                  if (n.kind === 'rect' && n.parts) return n.parts.filter((q) => q.page === p).map(coloredPart).filter(Boolean).map((q) => <div key={n.id} class="pdf-note-anchor part" style={{ ...rectStyle(q, scale), background: `${color}22` }} onClick={() => onNoteClick && onNoteClick(n.id)} />);
                  if (n.kind === 'rect') return <div key={n.id} class="pdf-note-anchor rect" style={{ ...rectStyle(n.rect, scale), borderColor: color, background: `${color}22` }} onClick={() => onNoteClick && onNoteClick(n.id)} />;
                  if (n.kind === 'point') return <div key={n.id} class="pdf-note-anchor caret" style={{ left: `${n.point.x * scale - 1}px`, top: `${(n.point.y - (n.point.h || 12) / 2) * scale}px`, height: `${(n.point.h || 12) * scale}px`, background: color }} onClick={() => onNoteClick && onNoteClick(n.id)} />;
                  return null;
                })}
              </PdfPage>
            );
          })}
        </div>
      </div>
      {alignNotice && <div class="pdf-notice" role="status" data-notice="align">
        <span>{t('Two-sided layout detected: the sides are trimmed so the text lines up from page to page.')}</span>
        <button class="btn small" data-action="undo-align" onClick={undoAlign}>{t('Undo')}</button>
      </div>}
      {bar}
    </div>
  );
}
