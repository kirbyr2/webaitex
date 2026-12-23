// The chat's navigation rail (update31). It floats just outside the sidebar's
// edge facing the document area (left of it when the sidebar is on the right;
// inside the chat at its right edge when the document area is hidden), from
// the chat history's top down to the window's bottom (to the chat history's
// bottom inside the chat), clear of the chat and of the resize handle; its
// preview opens toward the document area. It appears collapsed (only the
// Expand button at its top); expanded it shows the conversation by prompt,
// every prompt the same length. Hovering previews the turn under the pointer
// (↑ ↓ step, Enter jumps). Pressing lists every prompt's first line beside
// the rail (update33); releasing without moving jumps to the pressed prompt,
// dragging scrubs the chat (a turn not loaded yet loads once the pointer
// rests on it, or on release). Pressing the Expand button and dragging onto
// the rail does all that in one press (update38). A line marks the reading position.
// Dense rails get step arrows.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { t, fmtOpened } from '../i18n.js';
import { turnLayout, turnAt, railMarks, isDense, positionOf, labelledTurns, REST_MS } from '../chatrail.js';
import { IconOutline } from './icons.jsx';

const W = 22; // the rail's width
const GAP = 4; // from the sidebar's edge (clear of its resize handle)
const EDGE = 6; // the margin at the top and the bottom
const BTN = 26; // the Expand / Collapse button
const ARROW = 18; // a step arrow
const COLUMN_W = 220; // the prompt lines while pressing (update33)
const HOLD_MS = 400; // holding a step arrow: the first repeat
const REPEAT_MS = 160;

const timeOf = (at) => {
  const ms = typeof at === 'number' ? at : Date.parse(at || '');
  return Number.isFinite(ms) && ms > 0 ? fmtOpened(ms) : '';
};

const Chevron = ({ up }) => (
  <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={up ? 'M3 7.5L6 4.5l3 3' : 'M3 4.5L6 7.5l3-3'} />
  </svg>
);

/** Where the rail goes: { x, top, height, toward: 'right' | 'left' } in the viewport, or null when the sidebar is hidden. */
function placeOf(list) {
  if (!list || !list.isConnected) return null;
  const r = list.getBoundingClientRect();
  if (r.height < 60 || r.width < 40) return null;
  const wb = list.closest('.workbench');
  const side = list.closest('.sidebar');
  if (!wb || !side) return null;
  const c = wb.classList;
  if (c.contains('sidebar-auto') && !c.contains('sidebar-peek')) return null;
  const top = r.top + EDGE;
  if (c.contains('doc-hidden') && !c.contains('sidebar-auto')) {
    const bar = list.offsetWidth - list.clientWidth;
    return { x: r.right - bar - W - 4, top, height: r.height - 2 * EDGE, toward: 'left' };
  }
  // Over the document area it reaches down to the window's bottom (update33), clear of the prompt box.
  const height = window.innerHeight - EDGE - top;
  const s = side.getBoundingClientRect();
  if (c.contains('swapped')) return { x: s.left - GAP - W, top, height, toward: 'left' };
  return { x: s.right + GAP, top, height, toward: 'right' };
}

/**
 * turns: [{ seq, id, at, text, ws }]; expanded, onToggle; leaving (fading
 * out); listRef: the chat's list; reading: { seq, frac } at the top of the
 * view; isLoaded(i); onGo(i, { flash }) scrolls to turn i's prompt (loading
 * its batch); onDrag(bool) while the pointer holds the rail.
 */
export function ChatRail({ turns, expanded, onToggle, leaving, listRef, reading, isLoaded, onGo, onDrag }) {
  const [place, setPlace] = useState(null);
  const [preview, setPreview] = useState(null); // { i, y } the turn previewed and where
  const [column, setColumn] = useState(null); // pressing (update33): 'on', then 'leaving' while it fades
  const columnT = useRef(0);
  const drag = useRef(null);
  const opening = useRef(false); // a press that opened the rail: 'held', then 'released' until its click
  const hold = useRef(null);
  const leaveT = useRef(0);
  const trackRef = useRef(null);
  const n = turns.length;
  // Follow the sidebar's edge (resizing, sliding in, swapping) frame by frame while shown.
  useLayoutEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const p = placeOf(listRef.current);
      const k = p ? `${Math.round(p.x)},${Math.round(p.top)},${Math.round(p.height)},${p.toward}` : '';
      if (k !== last) { last = k; setPlace(p); }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, []);
  const dense = isDense(n, place ? place.height - BTN - 2 * ARROW : 0);
  const px = place ? Math.max(0, place.height - BTN - (dense ? 2 * ARROW : 0)) : 0;
  const layout = turnLayout(turns, px);
  const pos = reading ? positionOf(turns, layout, reading.seq, reading.frac) : null;
  const cur = pos ? pos.i : -1;
  const midOf = (i) => (layout[i] ? layout[i].top + Math.min(layout[i].h / 2, 10) : 0);

  // ↑ ↓ step one prompt while a preview shows, Enter jumps (Esc is left to whatever else uses it).
  useEffect(() => {
    if (!preview) return undefined;
    const key = (e) => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation();
        setPreview((p) => { const i = Math.max(0, Math.min(n - 1, p.i + (e.key === 'ArrowUp' ? -1 : 1))); return { i, y: midOf(i) }; });
      } else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        onGo(preview.i, { flash: true });
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [preview && preview.i, n, px]);
  useEffect(() => () => { clearTimeout(hold.current && hold.current.timer); clearTimeout(leaveT.current); clearTimeout(columnT.current); if (drag.current) clearTimeout(drag.current.rest); }, []);
  if (!place || !n) return null;

  const yIn = (e) => {
    const r = trackRef.current.getBoundingClientRect();
    return Math.max(0, Math.min(px - 0.01, e.clientY - r.top));
  };
  const show = (i, y) => clearTimeout(leaveT.current) || setPreview((p) => (p && p.i === i && Math.abs(p.y - y) < 0.5 ? p : { i, y }));
  // Dragging: a loaded turn shows at once; one not loaded waits until the pointer rests on it.
  const scrub = (i) => {
    const d = drag.current;
    clearTimeout(d.rest);
    if (i === d.shown) return;
    if (isLoaded(i)) { d.shown = i; onGo(i, { flash: false }); return; }
    d.rest = setTimeout(() => { if (drag.current === d && d.target === i) { d.shown = i; onGo(i, { flash: false }); } }, REST_MS);
  };
  const end = (e, cancelled) => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    clearTimeout(d.rest);
    if (!cancelled) {
      if (!d.moved) onGo(d.target, { flash: true });
      else if (d.shown !== d.target) onGo(d.target, { flash: false });
    }
    const r = trackRef.current && trackRef.current.getBoundingClientRect();
    if (!r || e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) setPreview(null);
    setColumn('leaving'); clearTimeout(columnT.current); columnT.current = setTimeout(() => setColumn(null), 160);
    onDrag(false);
  };
  const press = (e) => {
    const y = yIn(e);
    const i = turnAt(y, layout);
    drag.current = { startY: e.clientY, moved: false, target: i, shown: -1, rest: 0 };
    clearTimeout(columnT.current);
    setColumn('on');
    onDrag(true);
    show(i, y);
  };
  const track = {
    onPointerDown: (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); // no text selection while dragging
      e.currentTarget.setPointerCapture?.(e.pointerId);
      press(e);
    },
    onPointerMove: (e) => {
      if (!trackRef.current) return;
      const y = yIn(e);
      const i = turnAt(y, layout);
      show(i, y);
      const d = drag.current;
      if (!d) return;
      if (!d.moved && Math.abs(e.clientY - d.startY) > 3) d.moved = true;
      d.target = i;
      if (d.moved) scrub(i);
    },
    onPointerUp: (e) => end(e, false),
    onPointerCancel: (e) => end(e, true),
    onLostPointerCapture: (e) => end(e, false),
    // A moment to reach the preview (a click there jumps too).
    onPointerLeave: () => { if (!drag.current) { clearTimeout(leaveT.current); leaveT.current = setTimeout(() => setPreview(null), 250); } },
  };
  // The collapsed rail's button opens it as the press begins (update38);
  // dragged onto the track, that press goes on as one begun there. The click
  // that ends it doesn't toggle again.
  const toggle = {
    onPointerDown: (e) => {
      opening.current = false;
      if (e.button !== 0 || expanded) return;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      opening.current = 'held';
      setPreview(null);
      onToggle(true);
    },
    onPointerMove: (e) => {
      if (opening.current !== 'held') return;
      if (drag.current) { track.onPointerMove(e); return; }
      const r = trackRef.current && trackRef.current.getBoundingClientRect();
      if (r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) press(e);
    },
    onPointerUp: (e) => { if (opening.current) { opening.current = 'released'; end(e, false); } },
    onPointerCancel: (e) => { if (opening.current) { opening.current = 'released'; end(e, true); } },
    onLostPointerCapture: (e) => { if (opening.current === 'held') { opening.current = 'released'; end(e, false); } },
    onClick: (e) => {
      const opened = opening.current && e.detail !== 0; // (0: the keyboard)
      opening.current = false;
      if (opened) return;
      setPreview(null); stopHold(); onToggle(!expanded);
    },
  };
  // The step arrows: from the turn being read to the prompt above (its own, when past it) or the next; held, they keep stepping.
  const atPrompt = !!(pos && reading && turns[cur] && reading.seq === turns[cur].seq && reading.frac < 0.05);
  const stepFrom = (from, d, fromReading) => (d < 0 ? (fromReading && !atPrompt ? from : from - 1) : from + 1);
  const canUp = cur > 0 || (cur === 0 && !atPrompt);
  const canDown = cur >= 0 ? cur < n - 1 : n > 0;
  const startHold = (d) => {
    stopHold();
    const h = { at: cur, timer: 0, alive: true };
    hold.current = h;
    const step = async (first) => {
      if (!h.alive) return;
      const i = stepFrom(h.at < 0 ? (d < 0 ? n : -1) : h.at, d, first);
      if (i < 0 || i >= n) { stopHold(); return; }
      h.at = i;
      await onGo(i, { flash: true });
      if (h.alive) h.timer = setTimeout(() => step(false), first ? HOLD_MS : REPEAT_MS);
    };
    step(true);
  };
  function stopHold() { if (hold.current) { hold.current.alive = false; clearTimeout(hold.current.timer); hold.current = null; } }
  const arrow = (d) => {
    const can = d < 0 ? canUp : canDown;
    return (
      <button type="button" class={`chat-rail-step ${d < 0 ? 'up' : 'down'}`} data-rail-step={d < 0 ? 'up' : 'down'} disabled={!can}
        title={d < 0 ? t('Previous prompt') : t('Next prompt')} aria-label={d < 0 ? t('Previous prompt') : t('Next prompt')}
        onPointerDown={(e) => { if (e.button !== 0 || !can) return; e.preventDefault(); startHold(d); }}
        onPointerUp={stopHold} onPointerLeave={stopHold} onPointerCancel={stopHold}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startHold(d); setTimeout(stopHold, 0); } }}>
        <Chevron up={d < 0} />
      </button>
    );
  };

  const marks = expanded ? railMarks(layout) : [];
  const p = preview && expanded && turns[preview.i] ? preview : null;
  // While pressing, the column of prompt lines stands in for the single preview.
  const e = p && !column ? turns[p.i] : null;
  const trackTop = BTN + (dense ? ARROW : 0);
  const previewTop = p ? place.top + trackTop + p.y : 0;
  const side = place.toward === 'right' ? { left: `${place.x + W + 6}px` } : { right: `${window.innerWidth - place.x + 6}px` };
  return createPortal(
    <div class={`chat-rail-wrap${expanded ? ' expanded' : ' collapsed'}${leaving ? ' leaving' : ''}`} data-chat-rail={expanded ? 'expanded' : 'collapsed'} data-toward={place.toward}
      style={{ left: `${place.x}px`, top: `${place.top}px`, height: expanded ? `${place.height}px` : `${BTN}px`, width: `${W}px` }}>
      <button type="button" class={`chat-rail-toggle${expanded ? ' on' : ''}`} data-action="chat-rail-toggle" aria-expanded={expanded ? 'true' : 'false'}
        title={expanded ? t('Collapse the message navigation') : t('Expand the message navigation')}
        aria-label={expanded ? t('Collapse the message navigation') : t('Expand the message navigation')}
        {...toggle}>
        <IconOutline size={14} />
      </button>
      {expanded && dense && arrow(-1)}
      {expanded && (
        <div class="chat-rail" ref={trackRef} role="navigation" aria-label={t('Prompts in this conversation')} style={{ top: `${trackTop}px`, height: `${px}px` }} {...track}>
          {p && layout[p.i] && <span class="chat-rail-band" style={{ top: `${layout[p.i].top}px`, height: `${Math.max(2, layout[p.i].h)}px` }} />}
          {marks.map((m) => (
            <span key={m.i} class={`chat-rail-mark${m.i === cur ? ' current' : ''}${p && m.i === p.i ? ' hover' : ''}`} data-rail-mark={m.i} style={{ top: `${m.y}px` }} />
          ))}
          {pos && <span class="chat-rail-pos" data-rail-pos={pos.i} style={{ top: `${pos.y}px` }} />}
        </div>
      )}
      {expanded && dense && arrow(1)}
      {column && expanded && (() => {
        // Every prompt's first line beside its mark, on the document side; narrower when that side is short.
        const room = place.toward === 'right' ? window.innerWidth - (place.x + W + 6) - 6 : place.x - 6 - 6;
        const width = Math.max(60, Math.min(COLUMN_W, room));
        const pointed = p ? p.i : -1;
        const pos0 = place.toward === 'right' ? { left: `${place.x + W + 6}px` } : { left: `${place.x - 6 - width}px` };
        return (
          <div class={`chat-rail-column toward-${place.toward}${column === 'leaving' ? ' leaving' : ''}`} data-rail-column aria-hidden="true"
            style={{ ...pos0, width: `${width}px`, top: `${place.top + trackTop}px`, height: `${px}px` }}>
            {labelledTurns(n, px, pointed).map((i) => (
              <span key={i} class={`chat-rail-line${i === pointed ? ' on' : ''}`} data-rail-line={i} style={{ top: `${layout[i].top + 1}px` }}>
                {String(turns[i].text || '…').split('\n')[0]}
              </span>
            ))}
          </div>
        );
      })()}
      {e && (
        <button type="button" class={`chat-rail-preview toward-${place.toward}`} data-rail-preview={p.i}
          style={{ ...side, top: `${Math.max(8, Math.min(window.innerHeight - 8, previewTop))}px` }}
          onPointerEnter={() => clearTimeout(leaveT.current)} onPointerLeave={() => { if (!drag.current) setPreview(null); }}
          onPointerDown={(ev) => ev.stopPropagation()} onClick={() => onGo(p.i, { flash: true })}>
          <span class="chat-rail-meta">{t('Prompt {i} of {n}', { i: p.i + 1, n })}{timeOf(e.at) ? ` · ${timeOf(e.at)}` : ''}</span>
          <span class="chat-rail-text">{e.text || '…'}</span>
        </button>
      )}
    </div>,
    document.body,
  );
}
