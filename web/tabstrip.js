// Trackpad and mouse-wheel gestures on a tab strip (document tabs, draft tabs):
//  - a vertical swipe pans an overflowing strip sideways; selection is unchanged;
//  - a horizontal swipe selects the adjacent tab once per gesture (the
//    momentum tail is ignored);
//  - a diagonal swipe follows its dominant axis;
//  - a mouse wheel: each horizontal step selects an adjacent tab, vertical
//    steps pan; sustained horizontal wheel input steps in proportion to its
//    travel without pauses, and reversing it reverses at once;
//  - when every tab fits, vertical input changes nothing.
// Settings → UI can reverse the direction of trackpad swipes (on by default)
// and of the mouse wheel (off by default), on both strips.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { getState } from './store.js';

const AXIS_PX = 6;       // movement before a trackpad gesture picks its axis
const STEP_PX = 24;      // horizontal travel that selects the adjacent tab
const QUIET_MS = 220;    // a pause this long ends a gesture (and its momentum)
const PAUSE_MS = 40;     // a shorter pause inside a gesture: what follows may be a new wheel notch
const NOTCH_PX = 40;     // a single pixel-delta event this large is a wheel notch
const STREAM_PX = 32;    // sustained wheel input: one more tab per this much travel
const STREAM_MIN = 4;    // ...when consecutive integer deltas this large repeat (momentum only decays)

/** A discrete wheel notch rather than a trackpad (pixel) event. */
function isMouseWheel(e) {
  if (e.deltaMode !== 0) return true;
  const wy = e.wheelDeltaY;
  const wx = e.wheelDeltaX;
  if (wy && !e.deltaX && Math.abs(wy) % 120 === 0) return true;
  if (wx && !e.deltaY && Math.abs(wx) % 120 === 0) return true;
  return false;
}

/**
 * Attach the gestures to a strip element. step(dir) selects the tab before
 * (-1) or after (+1) the current one.
 *
 * Every horizontal wheel notch steps from the currently selected tab, also
 * while notches follow each other without a pause (pixel-delta wheels
 * included), and a reversed notch steps back at once. A trackpad swipe
 * switches once and its momentum tail is ignored.
 */
export function attachStripGestures(el, step) {
  const h = stripWheelHandler((dir, source) => step(dir * (reversedSource(source) ? -1 : 1)), (dy) => {
    const max = el.scrollWidth - el.clientWidth;
    if (max <= 1) return; // everything fits: nothing to pan
    el.scrollLeft = Math.max(0, Math.min(max, el.scrollLeft + dy));
  });
  const onWheel = (e) => {
    if (e.ctrlKey || e.metaKey) return; // pinch zoom, browser zoom
    e.preventDefault();
    h(e);
  };
  el.addEventListener('wheel', onWheel, { passive: false });
  return () => el.removeEventListener('wheel', onWheel);
}

/** Settings → UI: is tab switching from this kind of input reversed? */
export function reversedSource(source, settings = (getState().settings || {})) {
  if (source === 'trackpad') return settings.reverseTrackpadTabs !== false;
  return settings.reverseWheelTabs === true;
}

/**
 * The wheel classification shared by both strips (exported for tests):
 * returns a handler of wheel-like events { deltaX, deltaY, deltaMode,
 * timeStamp, shiftKey, wheelDeltaX, wheelDeltaY }.
 *  - A notch (line/page deltas, ±120 wheelDelta, or a large integer pixel
 *    delta) steps once, also in a quick series, and a reversed notch steps
 *    back at once.
 *  - Other input is a gesture: it picks its axis after a few pixels and a
 *    horizontal one steps once when it has travelled STEP_PX; the rest of it
 *    (its momentum) is ignored. A pause ends a gesture (a wheel with small
 *    pixel deltas makes a pause between notches), and so does a reversal.
 *  - A notch during a gesture that has not stepped yet takes over (a small
 *    first delta does not hide the wheel).
 *  - Sustained wheel input (repeated equal integer deltas, which momentum
 *    never sends) keeps stepping, one tab per STREAM_PX of travel, and a
 *    reversal steps back at once.
 * step(dir, source): source is 'wheel' or 'trackpad' (precise fractional
 * deltas), for the direction settings.
 */
export function stripWheelHandler(step, pan) {
  let g = null; // current gesture: { notch } or { axis, ax, ay, acc, fired, last }
  return (e) => {
    const now = e.timeStamp || performance.now();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    let dx = e.deltaX * unit;
    let dy = e.deltaY * unit;
    if (e.shiftKey && !dx) { dx = dy; dy = 0; }
    const inGesture = g && now - g.last < QUIET_MS;
    const notchLike = isMouseWheel(e) || (Number.isInteger(e.deltaX) && Number.isInteger(e.deltaY) && Math.max(Math.abs(dx), Math.abs(dy)) >= NOTCH_PX);
    if (notchLike && (!inGesture || g.notch || !g.fired)) {
      g = { notch: true, last: now };
      if (Math.abs(dx) > Math.abs(dy)) step(dx > 0 ? 1 : -1, 'wheel');
      else pan(dy);
      return;
    }
    // A reversal starts a new gesture (momentum never reverses).
    const reversed = inGesture && !g.notch && g.axis === 'x' && dx && g.acc && Math.sign(dx) !== Math.sign(g.acc) && Math.abs(dx) >= Math.abs(dy);
    const paused = inGesture && !g.notch && now - g.last >= PAUSE_MS;
    const streamReversed = reversed && g.stream;
    if (!inGesture || g.notch || reversed) g = { axis: null, ax: 0, ay: 0, acc: 0, fired: false, last: now, seg: null, prev: null, stream: false, steps: 0, precise: false };
    else if (paused) g.seg = { start: Math.abs(dx), used: false };
    g.last = now;
    if (!Number.isInteger(dx) || !Number.isInteger(dy)) g.precise = true;
    // Repeated equal integer deltas: a wheel held in motion, not a swipe's momentum.
    const ad = Math.abs(dx);
    g.same = Number.isInteger(dx) && ad >= STREAM_MIN && ad >= Math.abs(dy) && g.prev === ad ? (g.same || 0) + 1 : 0;
    if (g.same >= 2) g.stream = true;
    g.prev = ad;
    if (streamReversed) {
      // Sustained wheel input turned round: step back at once and keep streaming.
      g.axis = 'x'; g.stream = true; g.fired = true; g.steps = 1; g.acc = dx;
      step(dx > 0 ? 1 : -1, 'wheel');
      return;
    }
    if (!g.axis) {
      g.ax += dx; g.ay += dy;
      if (Math.max(Math.abs(g.ax), Math.abs(g.ay)) < AXIS_PX) return;
      g.axis = Math.abs(g.ax) >= Math.abs(g.ay) ? 'x' : 'y';
      dx = g.ax; dy = g.ay;
    }
    if (g.axis === 'y') { pan(dy); return; }
    if (g.fired && g.stream) {
      g.acc += dx;
      const want = 1 + Math.floor(Math.max(0, Math.abs(g.acc) - STEP_PX) / STREAM_PX);
      while (g.steps < want) { g.steps += 1; step(g.acc > 0 ? 1 : -1, 'wheel'); }
      return;
    }
    if (g.fired) {
      // A wheel with small pixel deltas sends each notch as a short burst
      // that rises again after a pause; momentum only decays. A renewed rise
      // after a pause is the next notch.
      if (g.seg && !g.seg.used && Math.abs(dx) > g.seg.start + 2 && Math.sign(dx) === Math.sign(g.acc)) {
        g.seg.used = true;
        step(dx > 0 ? 1 : -1, 'wheel');
      }
      g.acc += dx;
      return;
    }
    g.acc += dx;
    if (Math.abs(g.acc) >= STEP_PX) {
      g.fired = true; g.steps = 1;
      step(g.acc > 0 ? 1 : -1, g.stream || !g.precise ? 'wheel' : 'trackpad');
      if (g.stream) {
        const want = 1 + Math.floor(Math.max(0, Math.abs(g.acc) - STEP_PX) / STREAM_PX);
        while (g.steps < want) { g.steps += 1; step(g.acc > 0 ? 1 : -1, 'wheel'); }
      }
    }
  };
}

/** The index one step from i in a list of n tabs, wrapping around at both ends (one tab stays). */
export function cyclicIndex(i, n, dir) {
  if (n <= 0) return -1;
  if (i < 0) return dir > 0 ? 0 : n - 1;
  return (((i + dir) % n) + n) % n;
}

/** Keep the selected tab of a strip visible. */
export function revealSelected(el, selector = '[aria-selected="true"]') {
  const tab = el && el.querySelector(selector);
  if (!tab) return;
  const a = tab.offsetLeft;
  const b = a + tab.offsetWidth;
  if (a < el.scrollLeft) el.scrollLeft = a - 8;
  else if (b > el.scrollLeft + el.clientWidth) el.scrollLeft = b - el.clientWidth + 8;
}

export function useStripGestures(ref, step, deps = []) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    return attachStripGestures(el, (dir) => { step(dir); requestAnimationFrame(() => revealSelected(el)); });
  }, deps);
}

const EDGE_PX = 36; // a dragged tab this near to an end of the strip scrolls it
/** While a tab is dragged: held at either end of a strip that doesn't fit, it scrolls. { at(clientX) with every dragover, stop() }. */
export function edgeScroll(ref) {
  let speed = 0;
  let frame = 0;
  const tick = () => {
    frame = 0;
    if (!speed || !ref.current) return;
    ref.current.scrollLeft += speed;
    frame = requestAnimationFrame(tick);
  };
  return {
    at(x) {
      const r = ref.current.getBoundingClientRect();
      const [left, right] = [r.left + EDGE_PX - x, x - (r.right - EDGE_PX)];
      const near = Math.min(1, Math.max(left, right, 0) / EDGE_PX);
      speed = near ? Math.sign(right - left) * (2 + near * 8) : 0;
      if (speed && !frame) frame = requestAnimationFrame(tick);
    },
    stop() { speed = 0; },
  };
}

// ---------------------------------------------------------------------------
// Chrome-like tab transitions shared by the document and draft strips: a new
// tab grows in, a closed tab fades out in place while its width shrinks (the
// tabs to its right slide left with it) and a reordered tab glides to its
// new place. Reduced motion turns them off.

export const TAB_MS = 160;
const EASE = 'cubic-bezier(0.2, 0, 0, 1)';
const reduced = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const noEnter = new Set();
/** The next appearance of this tab key is not animated (e.g. a drop preview that becomes the tab). */
export function skipEnterAnimation(key) { noEnter.add(key); }

/**
 * items → [{ item, key, closing, entering }]: the live tabs plus the ones
 * still fading out at their old positions. `busy` is true while any tab is
 * closing. Render each entry with data-anim-key={key} inside containerRef.
 */
export function useAnimatedTabs(items, keyOf, containerRef) {
  const [, force] = useState(0);
  const prev = useRef(null);
  const ghosts = useRef([]);
  const known = useRef(null);
  const places = useRef(new Map()); // key → offsetLeft
  const order = useRef([]);
  const keys = items.map(keyOf);
  if (known.current == null) known.current = new Set(keys);
  if (prev.current && prev.current !== items && !reduced()) {
    const live = new Set(keys);
    const now = performance.now();
    prev.current.forEach((it, i) => {
      const k = keyOf(it);
      if (!live.has(k) && !ghosts.current.some((g) => g.key === k)) ghosts.current.push({ key: k, item: it, index: i, at: now });
    });
  }
  ghosts.current = ghosts.current.filter((g) => !keys.includes(g.key));
  prev.current = items;
  const entering = new Set(keys.filter((k) => !known.current.has(k) && !noEnter.has(k)));
  for (const k of keys) { known.current.add(k); noEnter.delete(k); }
  useEffect(() => {
    if (!ghosts.current.length) return undefined;
    const h = setTimeout(() => {
      const now = performance.now();
      ghosts.current = ghosts.current.filter((g) => now - g.at < TAB_MS);
      force((x) => x + 1);
    }, TAB_MS + 30);
    return () => clearTimeout(h);
  });
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const nodes = [...el.querySelectorAll('[data-anim-key]')];
    const pos = new Map();
    for (const n of nodes) {
      if (n.classList.contains('tab-closing')) continue;
      pos.set(n.dataset.animKey, n.offsetLeft);
    }
    // A reorder (same tabs, another order): glide from the old place.
    const before = order.current;
    const now = keys;
    const sameSet = before.length === now.length && before.every((k) => now.includes(k));
    if (sameSet && before.join('\n') !== now.join('\n') && !reduced()) {
      for (const n of nodes) {
        const old = places.current.get(n.dataset.animKey);
        const cur = pos.get(n.dataset.animKey);
        if (old != null && cur != null && old !== cur && n.animate) n.animate([{ transform: `translateX(${old - cur}px)` }, { transform: 'none' }], { duration: TAB_MS, easing: EASE });
      }
    }
    places.current = pos;
    order.current = now;
  });
  const list = items.map((it) => ({ item: it, key: keyOf(it), closing: false, entering: entering.has(keyOf(it)) }));
  for (const g of [...ghosts.current].sort((a, b) => a.index - b.index)) list.splice(Math.min(g.index, list.length), 0, { item: g.item, key: g.key, closing: true, entering: false });
  return { list, busy: ghosts.current.length > 0 };
}

/** Props for an animated tab element. */
export function animProps(entry, extraClass = '') {
  return {
    'data-anim-key': entry.key,
    class: `${extraClass} ${entry.entering ? 'tab-entering' : ''} ${entry.closing ? 'tab-closing' : ''}`,
    'aria-hidden': entry.closing ? 'true' : undefined,
  };
}
