// The marks of a reply in a document (update46, item 7; docmarks.js finds
// them): a bubble with the reply's logo beside each underlined passage.
// Resting on one only emphasizes its underline; a click opens what the link
// says, until the same bubble, a click elsewhere or Esc closes it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { getState, useStore } from '../store.js';
import { t } from '../i18n.js';
import { askAbout, docOf, findInPdf, findInText } from '../docmarks.js';
import { explanation } from '../marknotes.js';
import { splitLabel } from '../marklinks.js';
import { forPaper } from '../texdisplay.js';
import { placeBubbles, placeExplanation } from '../markbubbles.js';
import { chatKey } from '../actions.js';
import { fileRefClick } from '../filerefs.js';
import { ReplyMark } from './ReplyMark.jsx';

const NONE = [];
const WIDTH = 420;
export const bubbleSize = (s = getState()) => (s.mobile ? 24 : 20);

/** Which passage is emphasized and which one's explanation is open: { key (docmarks.js's), open, hot, on(id) }; of these marks only. */
export function useMarkState() {
  const key = useStore((s) => s.marks?.key || 0);
  const [at, setAt] = useState({ key: 0, open: null, hot: null });
  const now = at.key === key ? at : { key, open: null, hot: null };
  const change = (patch) => setAt((was) => ({ ...(was.key === key ? was : { key, open: null, hot: null }), ...patch }));
  return { key, open: now.open, hot: now.hot, on: (id) => id === now.open || id === now.hot, setOpen: (open) => change({ open }), setHot: (hot) => change({ hot }) };
}

/** The marks in a paper's PDF while `url` is on the screen: [{ id, i, size, rows, beside }]. */
export function usePdfMarks(tab, url) {
  const marks = useStore((s) => s.marks || null);
  const paper = tab.type === 'paper' ? tab.root : null;
  const key = marks ? marks.key : 0;
  const d = (paper != null && marks && marks.docs[docOf(tab)]) || null;
  const known = !!d && d.shown && d.url === url;
  useEffect(() => (paper != null && key && url && !known ? findInPdf(paper, url) : undefined), [key, paper, url, known]);
  return known ? d.spots : NONE;
}

/** The marks in a Markdown text: [{ i, a, b }]. */
export function useTextMarks(tab, text) {
  const key = useStore((s) => s.marks?.key || 0);
  return useMemo(() => (key && !tab.readOnly && text != null ? findInText(tab.path, text) : NONE), [key, tab.path, text]);
}

/**
 * The bubbles of some passages, and the explanation that is open, in a layer
 * over the document: items [{ id, i, side, x, y (the bubble's place), lines:
 * { x, y, w, h } }] in the layer's pixels; taken, min, max: placeBubbles().
 */
export function MarkBubbles({ items, state, areaRef, taken, min, max, paper = null }) {
  const marks = useStore((s) => s.marks || null);
  const size = useStore((s) => bubbleSize(s));
  if (!marks || !items.length) return null;
  const at = placeBubbles(items.map((b) => ({ id: b.id, x: b.x, y: b.y, side: b.side, at: b.lines.x })), { size, taken, min, max });
  return (
    <>
      {items.map((b) => {
        const link = marks.links[b.i];
        const p = at.get(b.id);
        const open = state.open === b.id;
        return (
          <button key={b.id} type="button" class={`mark-bubble${state.on(b.id) ? ' on' : ''}`} data-mark-bubble={b.i} data-ui style={{ left: `${p.x}px`, top: `${p.y}px`, width: `${size}px`, height: `${size}px` }}
            aria-label={splitLabel(link.label).link} aria-expanded={open}
            onPointerEnter={(e) => { if (e.pointerType !== 'touch') state.setHot(b.id); }} onPointerLeave={() => state.setHot(null)}
            onPointerDown={(e) => e.stopPropagation()} onPointerUp={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => { e.stopPropagation(); state.setOpen(open ? null : b.id); }}>
            <ReplyMark agent={marks.agent} model={marks.model} quiet />
          </button>
        );
      })}
      {items.filter((b) => b.id === state.open).map((b) => <Explanation key={b.id} link={marks.links[b.i]} marks={marks} lines={b.lines} side={b.side} bubble={{ ...at.get(b.id), size }} areaRef={areaRef} paper={paper} onClose={() => state.setOpen(null)} />)}
    </>
  );
}

function Explanation({ link, marks, lines, side, bubble, areaRef, paper, onClose }) {
  const ref = useRef(null);
  const [place, setPlace] = useState(null);
  const cwd = ((getState().chats || {})[chatKey(marks.agent, marks.conversation)] || {}).cwd;
  const version = useStore((s) => s.texDisplayVersion); // the paper's macros
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    const make = () => explanation(link.label, { roots: [getState().repo.path, cwd], onAsk: () => { close.current(); askAbout(link); } });
    ref.current.replaceChildren(paper ? forPaper(paper, make) : make());
  }, [link.label, paper, version]);
  // Beside its lines, where there is room; again when its height or theirs changes.
  const key = [lines.x, lines.y, lines.w, lines.h, bubble.x, bubble.y].map(Math.round).join();
  useLayoutEffect(() => {
    const el = ref.current;
    const area = areaRef.current;
    if (!el || !area) return undefined;
    const fit = () => {
      if (!el.isConnected) return;
      const o = (el.offsetParent || el.parentElement).getBoundingClientRect();
      const a = area.getBoundingClientRect();
      const view = { left: a.left, top: a.top, right: a.left + area.clientWidth, bottom: a.top + area.clientHeight };
      const cap = Math.min(WIDTH, area.clientWidth - 16);
      el.style.maxWidth = `${cap}px`;
      el.style.maxHeight = 'none';
      const { width, height } = el.getBoundingClientRect();
      const p = placeExplanation({
        area: view, side, width, height,
        keep: { top: o.top + Math.min(lines.y, bubble.y), bottom: o.top + Math.max(lines.y + lines.h, bubble.y + bubble.size) },
        across: { left: o.left + bubble.x, right: o.left + bubble.x + bubble.size },
      });
      el.style.maxHeight = `${p.max}px`;
      setPlace((was) => { const next = { x: p.x - o.left, y: p.y - o.top, max: p.max, side: p.side, cap }; return was && JSON.stringify(was) === JSON.stringify(next) ? was : next; });
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (ref.current.firstChild) ro.observe(ref.current.firstChild);
    ro.observe(area);
    return () => ro.disconnect();
  }, [key, link.label, version]);
  useLayoutEffect(() => {
    const press = (e) => { if (e.target instanceof Element && !e.target.closest('.mark-popup, [data-mark-bubble]')) close.current(); };
    const esc = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close.current(); } };
    window.addEventListener('pointerdown', press, true);
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('pointerdown', press, true); window.removeEventListener('keydown', esc, true); };
  }, []);
  const stop = (e) => e.stopPropagation();
  return (
    <div class="mark-popup" ref={ref} role="dialog" data-mark-popup={link.i} data-side={place ? place.side : undefined} data-ui data-chat-cwd={cwd || undefined}
      style={{ ...(place ? { left: `${place.x}px`, top: `${place.y}px`, maxHeight: `${place.max}px` } : { left: 0, top: 0, visibility: 'hidden' }), maxWidth: `${place ? place.cap : WIDTH}px` }}
      onPointerDown={stop} onPointerUp={stop} onPointerMove={stop} onMouseDown={stop} onMouseUp={stop} onMouseMove={stop} onDblClick={stop} onTouchStart={stop} onTouchMove={stop} onTouchEnd={stop}
      onClick={(e) => { e.stopPropagation(); fileRefClick(e); }} />
  );
}
