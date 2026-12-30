// What the two navigation rails share (update41): the chat's beside the
// sidebar and the document's on the other side. Each stands between the page
// and the edge of the document area, on that side's scroll bar never; the
// page beside it leaves room by --rail-l and --rail-r (styles.css), and a
// preview or list ends before the other rail. Their buttons stand at the top
// of the scroll bars (update43, BarColumn), or in the bars above.
import { useEffect, useRef } from 'preact/hooks';
import { getState, setState } from './store.js';
import { settingsInUse } from './prefs.js';

export const RAIL_W = 22;
const GAP = 4; // from the edge on the left (clear of the sidebar's resize handle)
const BAR_GAP = 2; // from the scroll bar on the right
const EDGE = 6; // the margin at the top and the bottom
const OVERLAY_BAR = 12; // a scroll bar that shows only while scrolling (Mac)

/** The sidebar is on the right. */
export const sidebarRight = (s = getState()) => (s.sessionSwap != null ? s.sessionSwap : !!settingsInUse(s).swapPanels);

/**
 * Follow the width of the system's scroll bars: state.scrollBar and
 * --scroll-bar, 0 where they lie over the content and show only while
 * scrolling. On a Mac a setting or a mouse plugged in changes it, elsewhere
 * the browser's zoom.
 */
export function watchScrollBars() {
  const d = document.createElement('div');
  d.style.cssText = 'position:absolute;top:-99px;left:0;width:50px;height:50px;overflow:scroll;visibility:hidden;';
  const inside = document.createElement('div');
  inside.style.height = '100%';
  d.append(inside);
  document.body.append(d);
  const read = () => {
    const w = Math.max(0, Math.round((d.getBoundingClientRect().width - inside.getBoundingClientRect().width) * 100) / 100);
    if (getState().scrollBar === w) return;
    document.documentElement.style.setProperty('--scroll-bar', `${w}px`);
    document.documentElement.classList.toggle('bars-beside', w > 0);
    setState({ scrollBar: w });
  };
  read();
  new ResizeObserver(read).observe(inside);
}
/** The width kept free for a scroll bar. */
export const scrollBarWidth = () => getState().scrollBar || OVERLAY_BAR;

/** Whether the document's navigation button stands at the top of its scroll bar (update43), else in the toolbar. */
export const docButtonInBar = (s = getState()) => s.scrollBar > 0 && !sidebarRight(s);
/** The same for the chat's; else in the row of conversation tabs. */
export const chatButtonInBar = (s = getState()) => s.scrollBar > 0 && (!sidebarRight(s) || !documentShown(s));
const documentShown = (s) => !!s.repo && !s.repo.directoryOnly && !s.docHidden;

// ---- place

const BODIES = '.code-editor, .pdf-viewer, .md-scroll, .html-preview, .media-body, .doc-empty';
const shown = (r) => r.width > 0 && r.height > 0;
/** The part of an area (the document area, or one document in it) at its left or right edge: its rectangle, clear of its bars. */
export function edgeBody(area, side) {
  const a = area.getBoundingClientRect();
  let best = null;
  for (const el of area.querySelectorAll(BODIES)) {
    if (el.closest('.split-prepared')) continue;
    const r = el.getBoundingClientRect();
    if (!shown(r) || r.height < 60) continue;
    const off = side === 'left' ? r.left - a.left : a.right - r.right;
    if (!best || off < best.off - 1) best = { off, r, el };
  }
  const r = best ? best.r : a;
  let { top } = r;
  // Document full screen: the bars laid over the document while the pointer is at the top.
  const bars = area.closest('.doc-area.revealed');
  if (bars) for (const b of bars.querySelectorAll('.toolbar')) { const x = b.getBoundingClientRect(); if (shown(x) && x.right > r.left && x.left < r.right) top = Math.max(top, x.bottom); }
  return { el: best && best.el, left: r.left, right: r.right, top, bottom: r.bottom };
}

/** Where a rail stands at that side of a body: { x, top, height, toward, beside }. */
export function railAt(body, side) {
  const top = body.top + EDGE;
  const height = Math.min(body.bottom, window.innerHeight) - EDGE - top;
  const beside = { el: body.el || null, side };
  return side === 'left' ? { x: body.left + GAP, top, height, toward: 'right', beside }
    : { x: body.right - scrollBarWidth() - BAR_GAP - RAIL_W, top, height, toward: 'left', beside };
}

// ---- the rails on screen

const rails = new Map(); // id → { rect(), quiet() }
export function registerRail(id, r) { rails.set(id, r); return () => { if (rails.get(id) === r) rails.delete(id); }; }
/** Only the rail under the pointer shows a preview or its list. */
export const quietOthers = (id) => { for (const [k, r] of rails) if (k !== id) r.quiet(); };
/** How much room a preview has beside a rail, up to the next rail or the window's edge. */
export function roomBeside(id, place) {
  let end = place.toward === 'right' ? window.innerWidth : 0;
  for (const [k, o] of rails) {
    const r = k !== id && o.rect();
    if (!r) continue;
    if (place.toward === 'right' && r.left > place.x) end = Math.min(end, r.left);
    if (place.toward === 'left' && r.right < place.x) end = Math.max(end, r.right);
  }
  return Math.max(0, (place.toward === 'right' ? end - (place.x + RAIL_W) : place.x - end) - 12);
}

const rooms = new Map(); // id → { el, side } the body that leaves room for the rail
/** The part of the page a body is in (a side of Split); at the right edge of the document area also that ("Back to chat"). */
function holders(el, at) {
  const pane = el.closest('.doc-pane');
  const area = at === 'r' && pane && pane.parentElement.querySelector(':scope > .doc-pane:last-of-type') === pane ? pane.parentElement : null;
  return [[el.closest('.split-a, .split-b') || el, '--rail'], [area, '--area-rail']];
}
/**
 * The body beside a rail leaves room for it: --rail-l or --rail-r on its part
 * of the page, --area-rail-r on the document area (styles.css). A source view
 * keeps the line being read in place meanwhile (CodeEditor). null: no rail.
 */
export function keepRoom(id, el, side) {
  const was = rooms.get(id);
  if (was ? was.el === el && was.side === side && (!el || el.isConnected) : !el) return;
  const change = (body, at, px) => {
    const set = () => { for (const [h, name] of holders(body, at)) if (h) { if (px) h.style.setProperty(`${name}-${at}`, `${px}px`); else h.style.removeProperty(`${name}-${at}`); } if (body.dataset) body.toggleAttribute(`data-rail-${at}`, !!px); };
    if (body.dispatchEvent(new CustomEvent('railroom', { detail: set, cancelable: true }))) set();
  };
  // (Another rail may have come to the same place already: two documents swapped.)
  if (was && ![...rooms].some(([k, r]) => k !== id && r.el === was.el && r.side === was.side)) change(was.el, was.side === 'left' ? 'l' : 'r', 0);
  if (el) { rooms.set(id, { el, side }); change(el, side === 'left' ? 'l' : 'r', side === 'left' ? GAP + RAIL_W + 2 : BAR_GAP + RAIL_W + 2); } else rooms.delete(id);
}

// ---- this device's choices

const read = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage blocked: this page only */ } };
const noFind = {}; // (kept for the page too, where storage is blocked)
const findKey = (which) => `webaitex.railFind.${which}`;
/** Whether Find expands this rail ('chat' or 'doc'). */
export const findExpands = (which) => (which in noFind ? !noFind[which] : read(findKey(which)) !== '0');
export function setFindExpands(which, on) { noFind[which] = !on; write(findKey(which), on ? null : '0'); }

const KINDS = 'webaitex.railKinds';
/** The kinds of entries a paper's rail shows. */
export function railKinds() {
  const v = read(KINDS);
  const on = v == null ? ['section', 'theorem'] : v.split(',');
  return { section: on.includes('section'), theorem: on.includes('theorem'), formula: on.includes('formula') };
}
export function setRailKinds(kinds) { write(KINDS, Object.keys(kinds).filter((k) => kinds[k]).join(',')); setState({ railKinds: kinds }); }

/**
 * Find open or closed (open): opening expands the rail, closing puts it back
 * as it was. Returns what the button does: collapsing it while Find is open
 * is remembered, until it is expanded there again.
 */
export function useRailWithFind(which, open, expanded, setExpanded) {
  const before = useRef(null);
  const set = useRef(null);
  set.current = setExpanded;
  useEffect(() => {
    if (!open) return undefined;
    before.current = !!expanded;
    if (findExpands(which)) set.current(true);
    return () => { const was = before.current; before.current = null; if (was != null) set.current(was); };
  }, [!!open]);
  return {
    toggle: (on) => { if (open) setFindExpands(which, on); setExpanded(on); },
    /** What was before no longer counts (a message sent, another conversation). */
    forget: () => { if (before.current != null) before.current = false; },
  };
}
