// A navigation rail (update31; the document's too since update41): a narrow
// strip of marks, one per entry, all the same length. Its button stands
// elsewhere (RailButton: at the top of the scroll bar, or in the row of
// conversation tabs and the document's toolbar) and expands and collapses it.
// Hovering previews the entry under
// the pointer (↑ ↓ step, Enter jumps). Pressing lists the entries beside the
// rail; releasing without moving jumps to the pressed one, dragging scrubs
// (an entry not loaded yet is gone to once the pointer rests on it, or on
// release). Pressing the button and dragging onto the rail does all that in
// one press (update38) and leaves the rail as it was, open or closed
// (update44). A line marks the reading position. Dense rails get step arrows. What the entries are is the caller's: ChatRail, DocRail.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { railLayout, turnAt, railMarks, isDense, labelledTurns, ranked, REST_MS, LINE_PX, MIN_GAP } from '../chatrail.js';
import { RAIL_W, keepRoom, quietOthers, registerRail, roomBeside } from '../rails.js';
import { useStore } from '../store.js';
import { closePeek, leaver, openPeek } from '../peek.js';
import { IconOutline } from './icons.jsx';

const ARROW = 18; // a step arrow
const COLUMN_W = 220; // the list while pressing (update33)
const PREVIEW_W = 300;
const READ_W = 560; // the preview once it is scrolled
const HOLD_MS = 400; // holding a step arrow: the first repeat
const REPEAT_MS = 160;
const IN_FIND = '.findbar, .doc-find, .chat-find';

const Chevron = ({ up }) => (
  <svg viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d={up ? 'M3 7.5L6 4.5l3 3' : 'M3 4.5L6 7.5l3-3'} />
  </svg>
);

const within = (r, e) => !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
/** The text field (Find's, the composer's) keeps the focus. */
const keepFocus = (e) => e.preventDefault();

/**
 * The button (rails.js useRailOpen). A click expands or collapses the rail.
 * control: the ref a Rail fills with what a press that goes on from the button
 * to the rail does: a closed rail shows as the press begins (onHold), and once
 * it is over the rail is as it was. Released on the button without having been
 * on the rail it is a click; released elsewhere, nothing. inBar: at the
 * top of a scroll bar (BarColumn.jsx), as wide as that. Its tooltip stands
 * above it: below and beside it are the rail and what is being read.
 */
export function RailButton({ which, expanded, onToggle, onHold, control, title, inBar = false }) {
  const bar = useStore((s) => s.scrollBar);
  const press = useRef(null); // 'held', then 'over' when its click doesn't count
  const over = (e, cancelled) => {
    if (press.current !== 'held') return;
    const was = control.current?.end(e, cancelled);
    const click = !was && !cancelled && within(e.currentTarget.getBoundingClientRect(), e);
    press.current = click ? null : 'over';
    // (After a click it shows on without a gap: the click comes right after this.)
    if (click) setTimeout(() => { if (!press.current) onHold(false); }, 0); else onHold(false);
  };
  return (
    <button type="button" class={`rail-btn${expanded ? ' on' : ''}`} data-action={`${which}-rail-toggle`} aria-expanded={expanded ? 'true' : 'false'} title={title} aria-label={title} data-tip-above
      onMouseDown={keepFocus}
      onPointerDown={(e) => {
        press.current = null;
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        press.current = 'held';
        onHold(true);
      }}
      onPointerMove={(e) => { if (press.current === 'held') control.current?.move(e); }}
      onPointerUp={(e) => over(e, false)} onPointerCancel={(e) => over(e, true)} onLostPointerCapture={(e) => over(e, false)}
      onClick={(e) => {
        const counts = press.current !== 'over' || e.detail === 0; // (0: the keyboard)
        press.current = null;
        if (counts) onToggle();
      }}>
      <IconOutline size={inBar ? Math.max(8, Math.min(12, bar - 3)) : 15} />
    </button>
  );
}

/**
 * which: 'chat' | 'doc'; id: this rail's among those on screen; n entries;
 * placeOf() → { x, top, height, toward: 'right' | 'left' } in the viewport or
 * null, asked for every frame while shown; onFrame() likewise; position(layout)
 * → { i, y, start } where the reader is (start: at the entry's beginning).
 * line(i), preview(i): what the list and the preview show; look(i): an
 * entry's { level, kind, rank } (rank: kept first when not all fit).
 * isLoaded(i); onGo(i, { flash, drag }) goes to entry i; onDrag(bool) while
 * the pointer holds the rail; reading(i, width) → a promise of what scrolling
 * the preview shows (peek.js); head: what stands on its top, headH px high.
 */
export function Rail({ which, id = which, n, placeOf, onFrame, position, line, preview, look, isLoaded, onGo, onDrag, reading = null, control, head = null, headH = 0, tips }) {
  const [place, setPlace] = useState(null);
  const [hover, setHover] = useState(null); // { i, y } the entry previewed and where
  const [column, setColumn] = useState(null); // pressing (update33): 'on', then 'leaving' while it fades
  const columnT = useRef(0);
  const drag = useRef(null);
  const hold = useRef(null);
  const leave = useRef(null); // the pointer on its way to the preview, or gone
  if (!leave.current) leave.current = leaver(() => setHover(null));
  const [read, setRead] = useState(false); // the preview is being scrolled: a window of its own (peek.js)
  const ready = useRef(null); // { i, promise } what scrolling will show
  const previewRef = useRef(null);
  const trail = useRef([]); // where the pointer was in the last moments: heading for the preview, it keeps its entry
  const restT = useRef(0);
  const trackRef = useRef(null);
  const wrapRef = useRef(null);
  const live = useRef({});
  live.current = { placeOf, onFrame };
  // Follow what it stands beside (resizing, sliding in, swapping) frame by frame.
  useLayoutEffect(() => {
    let raf = 0;
    let last = '';
    const tick = () => {
      const p = live.current.placeOf();
      const k = p ? `${Math.round(p.x)},${Math.round(p.top)},${Math.round(p.height)},${p.toward}` : '';
      if (k !== last) { last = k; setPlace(p); }
      const b = p && p.beside;
      keepRoom(id, b ? b.el : null, b ? b.side : null);
      if (p) live.current.onFrame?.();
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => { cancelAnimationFrame(raf); keepRoom(id, null); };
  }, []);
  const quiet = () => { if (!drag.current) { leave.current.stay(); closePeek(railKey); setHover(null); } };
  const railKey = useRef({}).current;
  useEffect(() => registerRail(id, { rect: () => wrapRef.current && wrapRef.current.getBoundingClientRect(), quiet }), [id]);

  const dense = isDense(n, place ? place.height - headH - 2 * ARROW : 0);
  const px = place ? Math.max(0, place.height - headH - (dense ? 2 * ARROW : 0)) : 0;
  const layout = railLayout(n, px);
  const pos = position(layout);
  const cur = pos ? pos.i : -1;
  const midOf = (i) => (layout[i] ? layout[i].top + Math.min(layout[i].h / 2, 10) : 0);

  // ↑ ↓ step one entry while a preview shows, Enter jumps, Esc closes it (Find's field keeps its keys).
  useEffect(() => {
    if (!hover) return undefined;
    const key = (e) => {
      if (e.target.closest && e.target.closest(IN_FIND)) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault(); e.stopPropagation();
        closePeek(railKey);
        setHover((p) => { if (!p) return p; const i = Math.max(0, Math.min(n - 1, p.i + (e.key === 'ArrowUp' ? -1 : 1))); return { i, y: midOf(i) }; });
      } else if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        closePeek(railKey);
        onGo(hover.i, { flash: true });
      } else if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        setHover(null);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [hover && hover.i, n, px]);
  useEffect(() => () => { stopHold(); leave.current.stay(); clearTimeout(restT.current); closePeek(railKey); forget(); clearTimeout(columnT.current); if (drag.current) { clearTimeout(drag.current.rest); drag.current = null; onDrag?.(false); } }, []);

  // The pointer between the rail and the preview: on its way as long as it comes nearer.
  useEffect(() => {
    if (!hover || read || column) return undefined;
    const move = (e) => {
      const b = previewRef.current && previewRef.current.getBoundingClientRect();
      if (!b || drag.current || within(trackRef.current && trackRef.current.getBoundingClientRect(), e)) return;
      if (within(b, e)) leave.current.stay(); else leave.current.at(e.clientX, e.clientY, b);
    };
    document.addEventListener('pointermove', move, true);
    return () => document.removeEventListener('pointermove', move, true);
  }, [!!hover, read, !!column]);

  // Scrolling the preview (update42): what it names opens below it, prepared since the pointer came onto it.
  const widthFor = () => Math.min(READ_W, roomBeside(id, place) - 22);
  const forget = () => { const r = ready.current; ready.current = null; r?.promise.then((x) => x?.close?.()); };
  const prepare = (i) => {
    if (!reading || (ready.current && ready.current.i === i)) return;
    forget();
    ready.current = { i, promise: Promise.resolve().then(() => reading(i, widthFor())).catch(() => null) };
  };
  const scroll = (ev, p) => {
    const from = previewRef.current;
    if (!reading || !from || Math.abs(ev.deltaY) < Math.abs(ev.deltaX)) return;
    prepare(p.i);
    const { promise } = ready.current;
    ready.current = null; // (the window closes it)
    const box = from.getBoundingClientRect();
    const el = document.createElement('div');
    el.className = `${from.className} reading`;
    el.dataset.railPreview = p.i;
    el.style.width = `${box.width}px`;
    el.append(...[...from.childNodes].map((c) => c.cloneNode(true)));
    const side = place.toward === 'right' ? { left: box.left, right: box.left + roomBeside(id, place) } : { left: box.right - roomBeside(id, place), right: box.right };
    const go = () => { closePeek(railKey); onGo(p.i, { flash: true }); };
    el.addEventListener('click', go);
    const peek = openPeek({
      ask: { key: el, owner: railKey, over: (e) => !!trackRef.current && trackRef.current.contains(e.target) }, el, view: el, below: true, side: place.toward === 'right' ? 'right' : 'left',
      spot: { left: box.left, top: box.top }, rects: () => [], room: () => ({ ...side, top: 0, bottom: window.innerHeight }),
      reading: () => promise, onClose: () => { setRead(false); setHover((h) => (h && h.i === p.i ? null : h)); },
    });
    setRead(true);
    leave.current.stay();
    peek.wheel(ev);
  };

  const yIn = (e) => {
    const r = trackRef.current.getBoundingClientRect();
    return Math.max(0, Math.min(px - 0.01, e.clientY - r.top));
  };
  const show = (i, y) => { leave.current.stay(); quietOthers(id); if (hover && hover.i !== i) closePeek(railKey); setHover((p) => (p && p.i === i && Math.abs(p.y - y) < 0.5 ? p : { i, y })); };
  // Dragging: a loaded entry shows at once; one not loaded waits until the pointer rests on it.
  const scrub = (i) => {
    const d = drag.current;
    clearTimeout(d.rest);
    if (i === d.shown) return;
    if (isLoaded(i)) { d.shown = i; onGo(i, { flash: false, drag: true }); return; }
    d.rest = setTimeout(() => { if (drag.current === d && d.target === i) { d.shown = i; onGo(i, { flash: false, drag: true }); } }, REST_MS);
  };
  /** The press is over; whether there was one on the rail. */
  const end = (e, cancelled) => {
    const d = drag.current;
    if (!d) return false;
    drag.current = null;
    clearTimeout(d.rest);
    if (!cancelled) {
      if (!d.moved) onGo(d.target, { flash: true });
      else onGo(d.target, { flash: false, again: d.shown === d.target });
    }
    if (!within(trackRef.current && trackRef.current.getBoundingClientRect(), e)) setHover(null);
    setColumn('leaving'); clearTimeout(columnT.current); columnT.current = setTimeout(() => setColumn(null), 160);
    onDrag?.(false);
    return true;
  };
  const press = (e) => {
    const y = yIn(e);
    const i = turnAt(y, layout);
    if (i < 0) return;
    drag.current = { startY: e.clientY, moved: false, target: i, shown: -1, rest: 0 };
    clearTimeout(columnT.current);
    setColumn('on');
    onDrag?.(true);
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
      if (!trackRef.current || !n) return;
      const y = yIn(e);
      const i = turnAt(y, layout);
      const d = drag.current;
      clearTimeout(restT.current);
      // Slantwise towards the preview: across other entries it stays, unless the pointer rests there.
      const now = performance.now();
      trail.current = [...trail.current.filter((p) => now - p.t < 250), { t: now, x: e.clientX, y: e.clientY }];
      const [from] = trail.current;
      const towards = (e.clientX - from.x) * (place.toward === 'right' ? 1 : -1);
      if (!d && hover && hover.i !== i && !column && towards >= 3 && towards >= Math.abs(e.clientY - from.y) * 0.6) { leave.current.stay(); restT.current = setTimeout(() => show(i, y), 200); return; }
      show(i, y);
      if (!d) return;
      if (!d.moved && Math.abs(e.clientY - d.startY) > 3) d.moved = true;
      d.target = i;
      if (d.moved) scrub(i);
    },
    onPointerUp: (e) => end(e, false),
    onPointerCancel: (e) => end(e, true),
    onLostPointerCapture: (e) => end(e, false),
    // A moment to reach the preview (a click there jumps too).
    onPointerLeave: () => { clearTimeout(restT.current); if (!drag.current && !read) leave.current.away(); },
  };
  // A press on the button, dragged onto the rail, goes on as one begun there.
  if (control) {
    control.current = {
      move: (e) => { if (drag.current) track.onPointerMove(e); else if (within(trackRef.current && trackRef.current.getBoundingClientRect(), e)) press(e); },
      end,
    };
  }
  // The step arrows: from the entry being read to its beginning (when past it), the one above or the next; held, they keep stepping.
  const atStart = !!(pos && pos.start);
  const stepFrom = (from, d, fromReading) => (d < 0 ? (fromReading && !atStart ? from : from - 1) : from + 1);
  const canUp = cur > 0 || (cur === 0 && !atStart);
  const canDown = cur >= 0 ? cur < n - 1 : n > 0;
  const startHold = (d) => {
    stopHold();
    const h = { at: cur, timer: 0, alive: true };
    hold.current = h;
    const step = async (first) => {
      if (!h.alive) return;
      const i = stepFrom(h.at < 0 && d < 0 ? n : h.at, d, first);
      if (i < 0 || i >= n) { stopHold(); return; }
      h.at = i;
      await onGo(i, { flash: true });
      if (h.alive) h.timer = setTimeout(() => step(false), first ? HOLD_MS : REPEAT_MS);
    };
    step(true);
  };
  function stopHold() { if (hold.current) { hold.current.alive = false; clearTimeout(hold.current.timer); hold.current = null; } }
  if (!place) return null;
  const arrow = (d) => {
    const can = d < 0 ? canUp : canDown;
    const tip = d < 0 ? tips.previous : tips.next;
    return (
      <button type="button" class={`nav-rail-step ${d < 0 ? 'up' : 'down'}`} data-rail-step={d < 0 ? 'up' : 'down'} disabled={!can} title={tip} aria-label={tip}
        style={d < 0 ? { top: `${headH}px` } : undefined}
        onMouseDown={keepFocus}
        onPointerDown={(e) => { if (e.button !== 0 || !can) return; e.preventDefault(); startHold(d); }}
        onPointerUp={stopHold} onPointerLeave={stopHold} onPointerCancel={stopHold}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); startHold(d); setTimeout(stopHold, 0); } }}>
        <Chevron up={d < 0} />
      </button>
    );
  };

  const p = hover && hover.i < n ? hover : null;
  const rank = look ? (i) => look(i).rank : null;
  const marks = look && dense ? ranked(layout, MIN_GAP, rank).map((i) => ({ i, y: layout[i].top })) : railMarks(layout);
  const trackTop = headH + (dense ? ARROW : 0);
  const right = place.toward === 'right';
  const beside = (width) => (right ? { left: `${place.x + RAIL_W + 6}px`, width: `${width}px` } : { left: `${place.x - 6 - width}px`, width: `${width}px` });
  const room = p || column ? roomBeside(id, place) : 0;
  const list = () => {
    // The entries beside their marks, on the document side; narrower when that side is short.
    const width = Math.max(40, Math.min(COLUMN_W, room));
    const pointed = p ? p.i : -1;
    return (
      <div class={`nav-rail-column toward-${place.toward}${look ? ' leveled' : ''}${column === 'leaving' ? ' leaving' : ''}`} data-rail-column aria-hidden="true" style={{ ...beside(width), top: `${place.top + trackTop}px`, height: `${px}px` }}>
        {(look ? ranked(layout, LINE_PX, rank, pointed) : labelledTurns(n, px, pointed)).map((i) => (
          <span key={i} class={`nav-rail-line${i === pointed ? ' on' : ''}${look ? ` kind-${look(i).kind}` : ''}`} data-rail-line={i} style={{ top: `${layout[i].top + 1}px`, '--level': look ? look(i).level : 0 }}>{line(i)}</span>
        ))}
      </div>
    );
  };
  return createPortal(
    <div class="nav-rail-wrap" ref={wrapRef} {...{ [`data-${which}-rail`]: 'expanded' }} data-toward={place.toward} onMouseDown={keepFocus}
      style={{ left: `${place.x}px`, top: `${place.top}px`, height: `${place.height}px`, width: `${RAIL_W}px` }}>
      {head}
      {dense && arrow(-1)}
      <div class="nav-rail" ref={trackRef} role="navigation" aria-label={tips.nav} style={{ top: `${trackTop}px`, height: `${px}px` }} {...track}>
        {p && layout[p.i] && <span class="nav-rail-band" style={{ top: `${layout[p.i].top}px`, height: `${Math.max(2, layout[p.i].h)}px` }} />}
        {marks.map((m) => (
          <span key={m.i} class={`nav-rail-mark${look ? ` kind-${look(m.i).kind} level-${Math.min(3, look(m.i).level)}` : ''}${m.i === cur ? ' current' : ''}${p && m.i === p.i ? ' hover' : ''}`} data-rail-mark={m.i} style={{ top: `${m.y}px` }} />
        ))}
        {pos && <span class="nav-rail-pos" data-rail-pos={pos.i} style={{ top: `${pos.y}px` }} />}
      </div>
      {dense && arrow(1)}
      {/* While pressing, the list stands in for the single preview. */}
      {column && list()}
      {p && !column && !read && (
        <button type="button" ref={previewRef} class={`nav-rail-preview toward-${place.toward}`} data-rail-preview={p.i}
          style={{ ...beside(Math.max(60, Math.min(PREVIEW_W, room))), top: `${Math.max(8, Math.min(window.innerHeight - 8, place.top + trackTop + p.y))}px` }}
          onPointerEnter={() => { leave.current.stay(); prepare(p.i); }} onPointerLeave={() => { if (!drag.current) leave.current.away(); }} onWheel={(ev) => scroll(ev, p)}
          onPointerDown={(ev) => ev.stopPropagation()} onClick={() => onGo(p.i, { flash: true })}>
          {preview(p.i)}
        </button>
      )}
    </div>,
    document.body,
  );
}
