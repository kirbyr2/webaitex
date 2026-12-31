// Desktop DjVu reading: the original pages (djvu-rs, loaded on demand), a
// selectable text layer when the file has one, find, the outline and internal
// links with a return position, and PDF-style Notes. Rectangle Notes follow the
// rule shared with standalone PDFs (recttext.js): the characters inside the box
// become the quotation, and a box without text sends a screenshot instead.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { docVersion } from '../doccache.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { updateTab, sendDraft, targetAgent, openNoteAgent, getDraft, activeDraftId, noteOnDoc, closePageOutline } from '../actions.js';
import { viewerApis } from '../panes.js';
import { handledRequests } from '../readpos.js';
import { loadDjvu } from './engine.js';
import { textInBoxes } from '../pdf/recttext.js';
import { rectangleHandle, dragRectangle } from '../pdf/rectangle.js';
import { noteColor, noteBounds, rotationTransform, toDisplay, fromDisplay, rectToDisplay, normRotation } from '../pdf/PdfViewer.jsx';
import { createNote, locateNote, screenshotNote } from '../notes.js';
import { NoteEditor } from '../components/NoteEditor.jsx';
import { Toolbar } from '../components/DocToolbar.jsx';
import { openContextMenu } from '../components/ContextMenu.jsx';
import { lastZone } from '../focuszone.js';
import { usePreviewGestures } from '../gestures.js';
import { keyBinding, matchesKey, isMac } from '../prefs.js';
import { getReturn, setReturn, useReturn, useSwapper } from '../returnpos.js';
import { ReturnButton } from '../components/ReturnButton.jsx';
import { toggleElementSelection } from '../drafts.js';
import { IconChevronLeft, IconChevronRight, IconClose } from '../components/icons.jsx';
import { NotePopup } from '../components/NotePopup.jsx';
import { noteKey } from '../notekeys.js';
import { useNoTouchPan } from '../touchpan.js';

const GUTTER = 44;
const GAP = 12;
const EMPTY = [];
const rectStyle = (r, s) => ({ left: `${r.x * s}px`, top: `${r.y * s}px`, width: `${Math.max(1, r.w * s)}px`, height: `${Math.max(1, r.h * s)}px` });

let measureCtx = null;
function textWidth(str, px) {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  measureCtx.font = `${px}px sans-serif`;
  return measureCtx.measureText(str).width || 1;
}

/** Page text with a map from string offsets to (zone, character): lines by vertical position. */
export function pageText(zones) {
  let s = '';
  const map = []; // per string offset: [zoneIndex, charIndex] or null
  let prev = null;
  zones.forEach((z, k) => {
    if (prev) {
      const newLine = Math.abs((z.y + z.h / 2) - (prev.y + prev.h / 2)) > 0.5 * Math.min(z.h, prev.h) || z.x < prev.x;
      s += newLine ? '\n' : ' ';
      map.push(null);
    }
    Array.from(z.str).forEach((ch, i) => { s += ch; for (let u = 0; u < ch.length; u += 1) map.push([k, i]); });
    prev = z;
  });
  return { s, map };
}

/** Boxes (points) covering string range [a, b) of a page. */
function rangeBoxes(zones, map, a, b) {
  const byZone = new Map();
  for (let o = a; o < b; o += 1) {
    const m = map[o];
    if (!m) continue;
    const e = byZone.get(m[0]) || { lo: m[1], hi: m[1] };
    e.lo = Math.min(e.lo, m[1]); e.hi = Math.max(e.hi, m[1]);
    byZone.set(m[0], e);
  }
  return [...byZone.entries()].map(([k, e]) => {
    const z = zones[k];
    const n = Math.max(1, Array.from(z.str).length);
    const cw = z.w / n;
    return { x: z.x + cw * e.lo, y: z.y, w: cw * (e.hi - e.lo + 1), h: z.h };
  });
}

function DjvuPage({ doc, index, size, scale, visible, tool, children, flat, rotation = 0 }) {
  const canvas = useRef();
  const [drawn, setDrawn] = useState(null);
  useEffect(() => {
    if (!visible || !doc) return undefined;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const key = `${scale}:${dpr}`;
    if (drawn === key) return undefined;
    const id = setTimeout(() => {
      try {
        const { w, h, pixels } = doc.render(index, scale * dpr);
        const el = canvas.current;
        if (!el) return;
        el.width = w; el.height = h;
        el.getContext('2d').putImageData(new ImageData(pixels, w, h), 0, 0);
        setDrawn(key);
      } catch (e) { console.warn('DjVu page', index + 1, e); }
    }, 0);
    return () => clearTimeout(id);
  }, [visible, scale, doc]);
  const zones = visible && doc ? doc.zones(index) : EMPTY;
  const layer = useMemo(() => {
    if (!zones.length) return null;
    const out = [];
    let prev = null;
    zones.forEach((z, k) => {
      if (prev) {
        const newLine = Math.abs((z.y + z.h / 2) - (prev.y + prev.h / 2)) > 0.5 * Math.min(z.h, prev.h) || z.x < prev.x;
        out.push(newLine ? <br key={`b${k}`} /> : <span key={`s${k}`} class="djvu-space">{' '}</span>);
      }
      const fs = Math.max(1, z.h * scale * 0.86);
      const sx = (z.w * scale) / textWidth(z.str, fs);
      out.push(<span key={k} style={{ left: `${z.x * scale}px`, top: `${z.y * scale}px`, fontSize: `${fs}px`, lineHeight: `${z.h * scale}px`, transform: `scaleX(${sx})` }}>{z.str}</span>);
      prev = z;
    });
    return out;
  }, [zones, scale]);
  return (
    <div class="pdf-page djvu-page" data-page={index + 1} data-rotation={rotation} style={{ width: `${(rotation % 180 ? size.h : size.w) * scale}px`, height: `${(rotation % 180 ? size.w : size.h) * scale}px` }}>
      <div class="pdf-page-inner" style={{ width: `${size.w * scale}px`, height: `${size.h * scale}px`, transform: rotationTransform(rotation, size.w * scale, size.h * scale) }}>
        <canvas ref={canvas} class="djvu-canvas" style={{ width: `${size.w * scale}px`, height: `${size.h * scale}px` }} />
        {layer && <div class="djvu-text" data-tool={tool}>{layer}</div>}
        {children}
      </div>
      {flat}
    </div>
  );
}

export function DjvuViewer({ tab, url, version, notes, total, popupNoteId, pickedIds, findBoxes, findCurrent, onPage }) {
  const scrollRef = useRef();
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState(null);
  const [width, setWidth] = useState(900);
  const [height, setHeight] = useState(700);
  const [visible, setVisible] = useState(new Set([0]));
  const [drag, setDrag] = useState(null);
  const saved = useReturn(tab.id); // the one return position of this tab: { top } (returnpos.js)
  // The navigation panel, opened from the document's ⋯ menu (Outline and pages); not saved.
  const nav = useStore((s) => !!s[`pageOutline:${tab.id}`]);
  const mouse = useRef(null);
  const pageRef = useRef(tab.page || 1);
  const tool = tab.tool || 'normal';
  useNoTouchPan(scrollRef, tool === 'rect');
  const rot = normRotation(tab.rotation);
  const dsize = (sz) => (rot % 180 ? { w: sz.h, h: sz.w } : sz);

  useEffect(() => {
    let live = true;
    setError(null);
    // A changed file replaces the document once loaded; one that cannot be
    // loaded (deleted) keeps the one shown.
    loadDjvu(url).then((d) => { if (live) setDoc(d); }).catch((e) => { if (live) setError(e.message || String(e)); });
    return () => { live = false; };
  }, [url]);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(() => { setWidth(el.clientWidth); setHeight(el.clientHeight); });
    ro.observe(el);
    setWidth(el.clientWidth); setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, [!!doc]);

  const sizes = doc ? doc.sizes : EMPTY;
  const maxW = sizes.reduce((m, s) => Math.max(m, dsize(s).w), 1);
  const maxH = sizes.reduce((m, s) => Math.max(m, dsize(s).h), 1);
  const zoom = tab.zoom || 'fit-width';
  const fitW = Math.max(0.1, (width - 2 * GUTTER - 16) / maxW);
  const scale = typeof zoom === 'number' ? zoom : zoom === 'fit-page' ? Math.min(fitW, (height - 2 * GAP) / maxH) : fitW;
  const tops = useMemo(() => { const out = []; let y = GAP; for (const s of sizes) { out.push(y); y += dsize(s).h * scale + GAP; } return out; }, [sizes, scale, rot]);
  const disp = (page, x, y) => toDisplay(rot, sizes[page - 1], x, y);
  /** The reading position: the page at the top of the viewport and the fraction of it scrolled past. */
  const position = () => {
    const el = scrollRef.current;
    if (!el || !sizes.length) return null;
    let i = 0;
    while (i + 1 < tops.length && tops[i + 1] <= el.scrollTop + 1) i += 1;
    return { page: i + 1, frac: Math.max(0, (el.scrollTop - tops[i]) / (dsize(sizes[i]).h * scale)) };
  };
  const scrollToFrac = (page, frac) => {
    const el = scrollRef.current;
    if (!el || !sizes.length) return;
    const i = Math.max(0, Math.min(sizes.length - 1, page - 1));
    el.scrollTop = Math.max(0, tops[i] + frac * dsize(sizes[i]).h * scale);
  };

  const updateVisible = () => {
    const el = scrollRef.current;
    if (!el || !sizes.length) return;
    const a = el.scrollTop - el.clientHeight; const b = el.scrollTop + 2 * el.clientHeight;
    const v = new Set();
    let cur = 1;
    sizes.forEach((s, i) => {
      const top = tops[i]; const bottom = top + dsize(s).h * scale;
      if (bottom >= a && top <= b) v.add(i);
      if (top <= el.scrollTop + el.clientHeight / 3) cur = i + 1;
    });
    setVisible((old) => (old.size === v.size && [...v].every((x) => old.has(x)) ? old : v));
    if (cur !== pageRef.current || !pageRef.inited) { pageRef.current = cur; pageRef.inited = true; onPage(cur, sizes.length); }
  };
  useEffect(() => { if (doc) { onPage(pageRef.current, sizes.length); updateVisible(); } }, [doc, scale]);

  const scrollToPage = (page, y = 0, { center = false } = {}) => {
    const el = scrollRef.current;
    if (!el || !sizes.length) return;
    const i = Math.max(0, Math.min(sizes.length - 1, page - 1));
    const d = y ? disp(i + 1, sizes[i].w / 2, y).y : 0;
    el.scrollTop = Math.max(0, tops[i] + d * scale - (center ? el.clientHeight / 3 : 0));
    updateVisible();
  };
  // Initial page and the toolbar's page jumps.
  const restored = useRef(false);
  // The saved position is applied until the layout can hold it (the pages get
  // their size after mounting); meanwhile no position is saved. Scrolling by
  // the user cancels it.
  const pending = useRef(null);
  const applyPending = () => {
    const p = pending.current; const el = scrollRef.current;
    if (!p || !el || !sizes.length) return;
    if (Date.now() > p.until) { pending.current = null; return; }
    const i = Math.max(0, Math.min(sizes.length - 1, p.page - 1));
    const target = Math.max(0, tops[i] + p.frac * dsize(sizes[i]).h * scale);
    el.scrollTop = target;
    updateVisible();
    if (el.clientHeight > 0 && Math.abs(el.scrollTop - target) < 2) { pending.current = null; lastPos.current = { page: p.page, frac: p.frac }; lastScale.current = scale; }
    else requestAnimationFrame(applyPending);
  };
  const cancelPending = () => { pending.current = null; };
  useLayoutEffect(() => {
    if (!doc || !sizes.length) return;
    if (!restored.current) {
      restored.current = true;
      if ((tab.page || 1) > 1 || tab.pageFrac) pending.current = { page: tab.page || 1, frac: tab.pageFrac || 0, until: Date.now() + 5000 };
    }
    applyPending();
  }, [doc, tops]);
  // A request saved with the workspace (minutes ago) does not override the restored position.
  const seenRequest = useRef(null);
  useEffect(() => {
    const r = tab.scrollRequest;
    if (!r || !doc) return;
    const first = seenRequest.current == null;
    seenRequest.current = r.at;
    if (handledRequests.has(r)) return;
    handledRequests.add(r);
    if (first && Date.now() - r.at > 5000) return;
    scrollToPage(r.page, r.top ? 0 : (r.y || 0), { center: !r.top });
  }, [tab.scrollRequest && tab.scrollRequest.at, doc]);
  // Keep the reading position when the zoom changes.
  const lastScale = useRef(scale);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || lastScale.current === scale) return;
    lastScale.current = scale;
    // The page and the fraction of it scrolled past stay put.
    if (pending.current) applyPending();
    else if (lastPos.current) { scrollToFrac(lastPos.current.page, lastPos.current.frac); updateVisible(); }
  }, [scale]);
  // Rotation keeps the page and the fraction of it scrolled past.
  const lastPos = useRef(null);
  const lastRot = useRef(rot);
  useLayoutEffect(() => {
    if (lastRot.current === rot) return;
    lastRot.current = rot;
    if (lastPos.current) { scrollToFrac(lastPos.current.page, lastPos.current.frac); updateVisible(); }
  }, [rot]);
  const posTimer = useRef(null);
  const onScroll = () => {
    updateVisible();
    lastPos.current = position();
    clearTimeout(posTimer.current);
    posTimer.current = setTimeout(() => {
      const a = position();
      if (!a || !restored.current || pending.current) return;
      const live = getState().tabs.find((x) => x.id === tab.id);
      const frac = Math.round(a.frac * 10000) / 10000;
      if (live && (live.page !== a.page || live.pageFrac !== frac)) updateTab(tab.id, { page: a.page, pageFrac: frac });
    }, 150);
  };

  const jump = (page, y = 0) => { setReturn(tab.id, { top: scrollRef.current.scrollTop }); scrollToPage(page, y); };
  const swapReturn = () => {
    const r = getReturn(tab.id);
    const el = scrollRef.current;
    if (!r || !el || !el.offsetParent) return false;
    const cur = el.scrollTop;
    el.scrollTop = r.pos.top;
    setReturn(tab.id, { top: cur }, { swapped: true });
    updateVisible();
    return true;
  };
  const swapRef = useRef(null);
  swapRef.current = swapReturn;
  useSwapper(tab.id, swapRef);
  useEffect(() => {
    const onKey = (e) => {
      const z = lastZone();
      if (z.kind !== 'doc' || (z.tabId && z.tabId !== tab.id) || getState().activeTabId !== tab.id) return;
      if (matchesKey(e, keyBinding('returnSwap'))) { e.preventDefault(); swapReturn(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const pointFrom = (e, pageEl) => {
    const b = pageEl.getBoundingClientRect();
    const page = Number(pageEl.dataset.page);
    return { page, ...fromDisplay(rot, sizes[page - 1], (e.clientX - b.left) / scale, (e.clientY - b.top) / scale) };
  };
  const quoteFor = (page, rect) => textInBoxes(doc.zones(page - 1), rect);
  const create = (info, existingId) => { if (tab.readOnly) return null; openNoteAgent(); return createNote(tab, info, { pdfUrl: url, version, pdfPath: tab.path }, existingId); };
  const textNote = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return false;
    const range = sel.getRangeAt(0);
    const pageEl = range.startContainer.parentElement && range.startContainer.parentElement.closest('.djvu-page');
    if (!pageEl || !scrollRef.current.contains(pageEl)) return false;
    const quote = sel.toString().replace(/[ \t]+/g, ' ').trim();
    if (!quote) return false;
    const pb = pageEl.getBoundingClientRect();
    const page = Number(pageEl.dataset.page);
    const rects = [...range.getClientRects()].filter((r) => r.width > 0.5 && r.height > 0.5).map((r) => ({ page, ...rectToDisplay(rot, sizes[page - 1], { x: (r.left - pb.left) / scale, y: (r.top - pb.top) / scale, w: r.width / scale, h: r.height / scale }, true) }));
    if (!rects.length) return false;
    sel.removeAllRanges();
    create({ kind: 'text', page, rects, quote });
    return true;
  };
  const activeRect = (page) => notes.find((n) => n.kind === 'rect' && n.page === page && n.pdfVersion === version && n.id === getState().activeNoteId);

  const onPointerDown = (e) => {
    if (e.button !== 0 || e.target.closest('.pdf-marker, .note-popup, .pdf-link, .djvu-nav')) return;
    if (getState().popupNoteId && !e.target.closest('.note-popup')) setState({ popupNoteId: null });
    const pageEl = e.target.closest('.djvu-page');
    if (!pageEl || tool !== 'rect') { mouse.current = { x: e.clientX, y: e.clientY, text: true }; return; }
    const pt = pointFrom(e, pageEl);
    const n = activeRect(pt.page);
    const handle = n ? rectangleHandle(n.rect, pt, 5 / scale) : null;
    mouse.current = { x: e.clientX, y: e.clientY, pt, pageEl, hit: handle ? { note: n, handle } : null, pointer: e.pointerId };
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const rectFor = (m, e) => dragRectangle(m.pt, pointFrom(e, m.pageEl), sizes[m.pt.page - 1], m.hit?.note.rect, m.hit?.handle);
  const onPointerMove = (e) => {
    const m = mouse.current;
    if (m && m.pt && m.pointer === e.pointerId) { setDrag({ page: m.pt.page, rect: rectFor(m, e) }); return; }
    if (tool !== 'rect') return;
    const pageEl = e.target.closest('.djvu-page');
    if (!pageEl) return;
    const pt = pointFrom(e, pageEl);
    const n = activeRect(pt.page);
    const h = n ? rectangleHandle(n.rect, pt, 5 / scale) : null;
    e.currentTarget.style.cursor = h ? (h === 'move' ? 'move' : `${h}-resize`) : '';
  };
  const onPointerUp = (e) => {
    const m = mouse.current;
    mouse.current = null;
    if (!m) return;
    if (m.text) {
      if (tool === 'text' && Math.hypot(e.clientX - m.x, e.clientY - m.y) > 3) setTimeout(textNote, 0);
      return;
    }
    setDrag(null);
    const moved = Math.hypot(e.clientX - m.x, e.clientY - m.y) > 4;
    if (!moved) { if (m.hit) setState({ activeNoteId: m.hit.note.id, popupNoteId: m.hit.note.id }); return; }
    const rect = rectFor(m, e);
    if (!m.hit && (rect.w < 1 || rect.h < 1)) return;
    create({ kind: 'rect', page: m.pt.page, rect, quote: quoteFor(m.pt.page, rect) }, m.hit?.note.id);
  };
  const onContextMenu = (e) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !e.target.closest('.djvu-text')) return;
    e.preventDefault();
    openContextMenu(e, [{ label: t('Create Note'), onClick: () => textNote() }]);
  };

  // Pointer-mode Note gestures (right / middle drag, Shift / Space + drag), as in the PDF reader.
  usePreviewGestures(scrollRef, {
    noSpacePaging: true, // Space never pages (0.4.0 §6)
    active: () => tool === 'normal' && !!doc,
    textCommit: () => { textNote(); },
    rectUpdate: (d, x, y) => {
      if (!d.rectStart) {
        const el = document.elementFromPoint(d.x0, d.y0);
        const pageEl = el && el.closest && el.closest('.djvu-page');
        if (!pageEl) return;
        d.rectStart = { pt: pointFrom({ clientX: d.x0, clientY: d.y0 }, pageEl), pageEl };
      }
      setDrag({ page: d.rectStart.pt.page, rect: rectFor(d.rectStart, { clientX: x, clientY: y }) });
    },
    rectCommit: (d, x, y) => {
      setDrag(null);
      if (!d.rectStart) return;
      const rect = rectFor(d.rectStart, { clientX: x, clientY: y });
      if (rect.w >= 1 && rect.h >= 1) create({ kind: 'rect', page: d.rectStart.pt.page, rect, quote: quoteFor(d.rectStart.pt.page, rect) });
    },
    cancel: () => setDrag(null),
    note: (e, { inSelection }) => { if (inSelection) textNote(); },
  });

  // The toolbar's zoom buttons and "Copy page as image".
  const apiRef = useRef(null);
  apiRef.current = {
    scale: () => scale,
    pageImage: async (page) => {
      if (!doc) return null;
      const { w, h, pixels } = doc.render(page - 1, 2);
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').putImageData(new ImageData(pixels, w, h), 0, 0);
      return new Promise((r) => c.toBlob(r, 'image/png'));
    },
    swapReturn,
  };
  useEffect(() => { viewerApis.set(tab.id, apiRef); return () => { if (viewerApis.get(tab.id) === apiRef) viewerApis.delete(tab.id); }; }, [tab.id]);

  // The current find match comes into view.
  useEffect(() => {
    if (!findCurrent || !doc) return;
    const el = scrollRef.current;
    const i = findCurrent.page - 1;
    const y = tops[i] + disp(findCurrent.page, sizes[i].w / 2, findCurrent.y).y * scale;
    if (y < el.scrollTop + 30 || y > el.scrollTop + el.clientHeight - 60) { el.scrollTop = Math.max(0, y - el.clientHeight / 3); updateVisible(); }
  }, [findCurrent, doc]);

  if (error && !doc) return <div class="pdf-viewer empty"><div class="pdf-empty error">{t('This DjVu file cannot be opened: {e}', { e: error })}</div></div>;
  const outline = doc ? doc.outline() : EMPTY;
  const onSend = (a) => sendDraft({ agent: a || targetAgent(), tab });
  const visibleNotes = notes.filter((n) => n.pdfVersion === version);

  return (
    <div class={`pdf-viewer djvu-viewer tool-${tool}`}>
      {nav && doc && (
        <aside class="pdf-nav pdf-nav-menu djvu-nav">
          <div class="pdf-nav-head">
            <span class="menu-sublabel">{t('Document outline')}</span>
            <button type="button" class="tb-btn pdf-nav-close" data-action="close-outline" title={t('Close')} aria-label={t('Close')} onClick={() => closePageOutline(tab.id)}><IconClose size={14} /></button>
          </div>
          <div class="pdf-nav-list">
            {outline.length ? <>
              {outline.map((row, i) => <button key={i} class="outline-item" data-outline-page={row.page || ''} style={{ paddingLeft: `${8 + 12 * row.depth}px` }} disabled={!row.page} onClick={() => jump(row.page)}>{row.title}</button>)}
            </> : <p class="muted small">{t('This file has no outline.')}</p>}
            <div class="menu-sublabel">{t('Pages')}</div>
            <div class="djvu-page-list">{sizes.map((_, i) => <button key={i} class={`btn small ${pageRef.current === i + 1 ? 'on' : ''}`} onClick={() => jump(i + 1)}>{i + 1}</button>)}</div>
          </div>
        </aside>
      )}
      {saved && saved.button && <div class="return-corner"><ReturnButton tabId={tab.id} button={saved.button} /></div>}
      <div class="pdf-scroll" ref={scrollRef} tabIndex={0} onScroll={onScroll} onWheel={cancelPending} onTouchStart={cancelPending} onKeyDown={cancelPending} onPointerDown={(e) => { cancelPending(); onPointerDown(e); }} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerCancel={() => { mouse.current = null; setDrag(null); }} onContextMenu={onContextMenu}>
        {!doc && <div class="pane-message">{t('Loading the DjVu decoder…')}</div>}
        <div class="pdf-pages djvu-pages" style={{ paddingLeft: `${GUTTER}px`, paddingRight: `${GUTTER}px`, paddingTop: `${GAP}px`, gap: `${GAP}px` }}>
          {sizes.map((sz, i) => {
            const p = i + 1;
            return (
              <DjvuPage key={p} doc={doc} index={i} size={sz} scale={scale} visible={visible.has(i)} tool={tool} rotation={rot}
                flat={<div class="pdf-overlay pdf-overlay-flat">
                {visibleNotes.filter((n) => n.page === p).map((n) => {
                  const b0 = noteBounds(n);
                  if (!b0) return null;
                  const b = rectToDisplay(rot, sz, b0);
                  return (
                    <button key={`m${n.id}`} data-note-id={n.id} class={`pdf-marker${pickedIds.includes(n.id) ? ' picked' : ''}`} style={{ top: `${b.y * scale}px`, '--gap': `${Math.max(GUTTER, ((scrollRef.current ? scrollRef.current.clientWidth : 0) - (rot % 180 ? sz.h : sz.w) * scale) / 2)}px`, background: noteColor(n.num) }}
                      onPointerDown={(e) => { if (!(isMac ? e.metaKey : e.ctrlKey)) e.stopPropagation(); }}
                      onClick={(e) => { if (isMac ? e.metaKey : e.ctrlKey) { e.preventDefault(); toggleElementSelection(n.id, { enter: true }); return; } setState({ popupNoteId: n.id, activeNoteId: n.id }); }}>{n.num}</button>
                  );
                })}
                {visibleNotes.filter((n) => n.id === popupNoteId && n.page === p).map((n) => {
                  const b = rectToDisplay(rot, sz, noteBounds(n) || { x: 40, y: 40, w: 10, h: 10 });
                  return <NotePopup key={`p${noteKey(n.id)}`} noteId={n.id} sel={{ x: b.x * scale, y: b.y * scale, w: b.w * scale, h: b.h * scale }} areaRef={scrollRef} onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()}>
                    <NoteEditor note={n} mode="popup" total={total} onSend={onSend} onLocate={(note, o) => locateNote(note, o)} screenshotFn={screenshotNote} />
                  </NotePopup>;
                })}
                </div>}>
                {visible.has(i) && doc.links(i).map((l, k) => (
                  <a key={`l${k}`} class={`pdf-link ${l.url ? 'external' : 'internal'}`} href={l.url || '#'} style={rectStyle(l, scale)} title={l.url || l.comment || t('Page {n}', { n: l.page + 1 })}
                    data-link-page={l.page == null ? '' : l.page + 1}
                    onClick={(e) => { e.preventDefault(); if (l.url) window.open(l.url, '_blank', 'noopener,noreferrer'); else jump(l.page + 1); }} />
                ))}
                {(findBoxes || EMPTY).filter((b) => b.page === p).map((b, k) => <div key={`f${k}`} class={`pdf-hl pdf-hl-find ${b.current ? 'current' : ''}`} style={rectStyle(b, scale)} />)}
                {visibleNotes.filter((n) => n.page === p).map((n) => {
                  const color = noteColor(n.num);
                  if (n.kind === 'text') return (n.rects || []).filter((r) => r.page === p).map((r, k) => <div key={`${n.id}-${k}`} class="pdf-note-anchor" style={{ ...rectStyle(r, scale), background: `${color}66` }} onClick={() => setState({ popupNoteId: n.id, activeNoteId: n.id })} />);
                  if (n.kind === 'rect') return <div key={n.id} class="pdf-note-anchor rect" data-note-rect={n.id} style={{ ...rectStyle(n.rect, scale), borderColor: color, background: `${color}22` }} />;
                  return null;
                })}
                {drag && drag.page === p && <div class="pdf-rubber" style={rectStyle(drag.rect, scale)} />}

              </DjvuPage>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Find in the text layer: matches across words (whitespace in the query matches any break). */
function DjvuFind({ url, focusAt, onBoxes, onClose }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [i, setI] = useState(0);
  const [doc, setDoc] = useState(null);
  const input = useRef();
  useEffect(() => { loadDjvu(url).then(setDoc).catch(() => {}); }, [url]);
  useEffect(() => { if (input.current) { input.current.focus(); input.current.select(); } }, [focusAt]);
  const show = (all, k) => onBoxes(all.flatMap((m, j) => m.boxes.map((b) => ({ ...b, page: m.page, current: j === k }))), all[k] ? { page: all[k].page, y: all[k].boxes[0].y, at: Date.now() } : null);
  useEffect(() => {
    if (!doc || !q.trim()) { setList([]); onBoxes([], null); return; }
    const re = new RegExp(escapeRe(q.trim()).replace(/\s+/g, '\\s+'), 'giu');
    const all = [];
    for (let p = 0; p < doc.numPages && all.length < 2000; p += 1) {
      const zones = doc.zones(p);
      if (!zones.length) continue;
      const { s, map } = pageText(zones);
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(s))) { all.push({ page: p + 1, boxes: rangeBoxes(zones, map, m.index, m.index + m[0].length) }); if (!m[0].length) re.lastIndex += 1; }
    }
    setList(all); setI(0); show(all, 0);
  }, [q, doc]);
  const go = (d) => { if (!list.length) return; const k = (i + d + list.length) % list.length; setI(k); show(list, k); };
  const noText = doc && !doc.hasText();
  return (
    <div class="doc-find" role="search" data-find-target="djvu">
      <input ref={input} value={q} spellcheck={false} enterkeyhint="search" autocomplete="off" autocapitalize="off" disabled={noText} placeholder={noText ? t('This file has no text layer') : t('Find in document')} aria-label={t('Find in document')}
        onInput={(e) => setQ(e.currentTarget.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }} />
      <span class="find-count muted small" aria-live="polite">{q ? (list.length ? `${i + 1} / ${list.length}` : '0 / 0') : ''}</span>
      <button class="btn icon tiny" title={t('Previous match (Shift+Enter)')} aria-label={t('Previous match')} disabled={!list.length} onClick={() => go(-1)}><IconChevronLeft size={13} /></button>
      <button class="btn icon tiny" title={t('Next match (Enter)')} aria-label={t('Next match')} disabled={!list.length} onClick={() => go(1)}><IconChevronRight size={13} /></button>
      <button class="btn icon tiny" title={t('Close (Esc)')} aria-label={t('Close find')} onClick={onClose}><IconClose size={13} /></button>
    </div>
  );
}

const desktopOnly = () => !!getState().mobile || typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (max-width: 820px)').matches;

export function DjvuTab({ tab }) {
  const repo = useStore((s) => s.repo);
  const pageInfo = useStore((s) => s[`pageInfo:${tab.id}`]) || { page: tab.page || 1, num: 0 };
  const fsChange = useStore((s) => s.fsChange);
  const draft = useStore((s) => getDraft(s));
  const activeNoteId = useStore((s) => s.activeNoteId);
  const popupNoteId = useStore((s) => s.popupNoteId);
  const picked = useStore((s) => (s.elementSelection && s.elementSelection.draftId === activeDraftId(s) ? s.elementSelection.ids : EMPTY));
  void fsChange; // re-render on file changes (docVersion follows them)
  const version = docVersion(repo.path, tab.path);
  const [find, setFind] = useState(null);
  const [boxes, setBoxes] = useState([]);
  const [current, setCurrent] = useState(null);
  useEffect(() => {
    const h = (e) => { if (e.detail === tab.id) setFind({ at: Date.now() }); };
    window.addEventListener('webaitex:find', h);
    return () => window.removeEventListener('webaitex:find', h);
  }, [tab.id]);
  const notes = useMemo(() => ((draft && draft.notes) || []).map((n, i) => ({ ...n, num: i + 1 })), [draft && draft.notes]);
  const shown = notes.filter((n) => noteOnDoc(n, tab) && n.origin !== 'source' && (n.id === activeNoteId || picked.includes(n.id)));
  const url = api.rawUrl({ repo: repo.path, path: tab.path, v: version });
  if (desktopOnly()) return <div class="paper-tab"><div class="pane-message">{t('DjVu files can be read on a desktop browser.')}</div></div>;
  return (
    <div class="paper-tab djvu-tab" data-tab-pane={tab.id}>
      <Toolbar tab={tab} kind="djvu" pdfUrl={null} pageInfo={pageInfo} onFind={() => setFind({ at: Date.now() })} />
      {find && <DjvuFind url={url} focusAt={find.at} onBoxes={(b, c) => { setBoxes(b); setCurrent(c); }} onClose={() => { setFind(null); setBoxes([]); }} />}
      <div class="paper-body">
        <div class="pdf-pane"><div class="pdf-reading-area">
          <DjvuViewer tab={tab} url={url} version={version} notes={shown} total={notes.length} popupNoteId={popupNoteId} pickedIds={picked} findBoxes={boxes} findCurrent={current}
            onPage={(p, n) => { const live = getState().tabs.find((x) => x.id === tab.id); if (live && p !== live.page) updateTab(tab.id, { page: p }); setState({ [`pageInfo:${tab.id}`]: { page: p, num: n } }); }} />
        </div></div>
      </div>
    </div>
  );
}
