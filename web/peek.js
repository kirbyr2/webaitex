// Hover previews as small windows onto the real document (update42). One is
// open at a time, whatever it was opened from: a link in a PDF, in Markdown,
// in the source or in the chat, an entry of a rail.
//
// askPeek: the pointer is on a link; its preview opens after a delay unless
// the pointer leaves first. While another preview is open and the pointer may
// be on its way to it, the new one waits. openPeek: the window. It stays
// while the pointer is on the link, on it, or moving towards it, and closes a
// moment after that, with Esc, a press or the wheel elsewhere.
//
// It shows an excerpt first (`view` as the caller filled it). At the first
// turn of the wheel it takes a reading (peekread.js, peekpdf.js: the document
// around the excerpt, prepared meanwhile) and grows, the text under the
// pointer staying where it is. The wheel is taken here, never by the page:
// sideways it moves the block under the pointer that scrolls by itself (long
// code, a long formula: peekside.js), else the whole preview.
import { hold, pin } from './peekread.js';
import { sideBlock, dragSideBars } from './peekside.js';

const NEAR = 2; // px around the link and the preview that count as on them
const LEFT_MS = 250; // the pointer is elsewhere: this long until it closes
const COMING_MS = 400; // … when it was coming nearer (a short rest on the way)
const EDGE = 8; // px kept between the preview and the window's edges
const GAP = 6; // px between the link and the preview
const READ_H = 440; // a comfortable reading height
const TURN_MS = 200; // the wheel turned again within this goes on moving what it moved

let now = null; // the open preview
let wanted = null; // the link the pointer is on: { key, over, open, delay, timer, on }

const inBox = (r, x, y) => x >= r.left - NEAR && x <= r.right + NEAR && y >= r.top - NEAR && y <= r.bottom + NEAR;
const distance = (r, x, y) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));

function drop() {
  if (!wanted) return;
  clearTimeout(wanted.timer);
  wanted.on = false;
  wanted = null;
}
function start(w) {
  w.timer = setTimeout(() => { if (w.on) w.open(w); }, w.delay);
}

/**
 * The pointer is on a link. key: which one; over(event): whether an event is
 * still on it; doc: its document; open(ask): shows the preview (openPeek with
 * `ask`), perhaps after loading something, if ask.on still.
 */
export function askPeek({ key, owner = null, over, doc = document, delay = 0, open }) {
  if (now && now.key === key) { drop(); return; }
  if (wanted && wanted.key === key) return;
  drop();
  wanted = { key, owner, over, doc, delay, open, on: true, timer: 0 };
  listen(doc);
  if (!now) start(wanted);
}
/** Close the preview, or don't open it; owner: only one of what askPeek was told is its. */
export function closePeek(owner = null) {
  if (wanted && (!owner || wanted.owner === owner)) drop();
  if (now && (!owner || now.owner === owner)) now.close();
}
export const peekOpen = (key = null) => !!now && (key == null || now.key === key);

/** Whether the pointer may still be coming: at(x, y, box) for each move off the link and the preview (box). */
export function leaver(close) {
  let timer = 0;
  let far = Infinity; // how far from the preview it was last
  const later = (ms) => { clearTimeout(timer); timer = setTimeout(close, ms); };
  return {
    stay() { clearTimeout(timer); timer = 0; far = Infinity; },
    away() { if (!timer) later(LEFT_MS); },
    at(x, y, box) {
      const d = distance(box, x, y);
      if (d < far - 0.5) { later(COMING_MS); far = d; } else { if (!timer) later(LEFT_MS); if (d > far + 3) far = d; } // (slowly too)
    },
  };
}

// ---- where the pointer is

const heard = new WeakSet();
function listen(doc) {
  if (heard.has(doc)) return;
  heard.add(doc);
  const moved = (e) => {
    if (e.pointerType === 'touch') return;
    if (wanted && wanted.doc === doc && !wanted.over(e)) drop();
    now?.at(e, doc);
  };
  doc.addEventListener('pointermove', moved, true);
  doc.addEventListener('pointerover', moved, true); // (what is under a resting pointer changed)
  doc.documentElement.addEventListener('pointerleave', () => now?.away());
  const elsewhere = (e) => { drop(); if (now && !now.el.contains(e.target)) now.close(); };
  doc.addEventListener('pointerdown', elsewhere, true);
  doc.addEventListener('wheel', elsewhere, { capture: true, passive: true });
  doc.defaultView.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !now) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    drop();
    now.close();
  }, true);
}
let pressed = -Infinity; // the open preview, last: in an HTML page's frame the window loses the focus to it
if (typeof window !== 'undefined') window.addEventListener('blur', () => { drop(); if (performance.now() - pressed > 300) now?.close(); });

// ---- the window

const wholeWindow = () => ({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });

/**
 * ask: what askPeek gave (or { key }); el: the preview, not in the page yet;
 * view: the part of it that scrolls;
 * rects(): the link's boxes; room(): what of the window it may use; above: it
 * prefers to stand above the link; spot: { left, top } to stand at instead;
 * reading: a promise of what scrolling shows, or a function that makes it,
 * called once the excerpt is there; below: the reading opens under the
 * excerpt instead of in its place, growing towards `side`; onClose().
 */
export function openPeek({ ask, el, view, rects, room = wholeWindow, above = false, gap = GAP, spot = null, side = 'right', parent = null, reading = null, below = false, height = READ_H, onClose = null }) {
  now?.close();
  if (wanted === ask) wanted = null;
  const doc = el.ownerDocument;
  const win = doc.defaultView;
  listen(doc);
  listen(document);
  const me = { key: ask.key, owner: ask.owner || null, el, view, read: null, grown: false, open: true };
  now = me;
  let placed = false; // it grew: it stays where it is
  let owed = { x: 0, y: 0 }; // what the wheel asked for and hasn't happened yet
  let raf = 0;
  let small = false; // … in a trackpad's small steps
  let point = null; // where the wheel is turned
  let across = null; // what moves sideways: { el (a block of its own, or null: the preview), x, y, at }
  el.setAttribute('data-peek', '');
  el.style.position = 'fixed';
  (parent || doc.body).appendChild(el);

  me.close = () => {
    if (now !== me) return;
    now = null;
    me.open = false;
    leave.stay();
    cancelAnimationFrame(raf);
    sizes.disconnect();
    el.remove();
    me.read?.close?.();
    onClose?.();
    if (wanted) start(wanted); // the link the pointer rests on now
  };

  // ---- staying and leaving
  const leave = leaver(() => me.close());
  me.away = leave.away;
  me.at = (e, from) => {
    if (from !== doc && doc !== document) { me.away(); return; }
    let { clientX: x, clientY: y } = e;
    if (from !== doc) { const f = from.defaultView.frameElement?.getBoundingClientRect(); if (f) { x += f.left; y += f.top; } } // (an HTML page's frame, unzoomed: near enough to leave)
    const on = el.contains(e.target) || (from === doc && ask.over?.(e)) || (e.isTrusted && (inBox(el.getBoundingClientRect(), x, y) || (!ask.over && rects().some((r) => inBox(r, x, y)))));
    if (on) leave.stay(); else leave.at(x, y, el.getBoundingClientRect());
  };

  // ---- its place
  const place = () => {
    if (placed || now !== me) return;
    if (spot) { el.style.left = `${spot.left}px`; el.style.top = `${spot.top}px`; return; }
    const boxes = rects();
    if (!boxes.length) return;
    const r = room();
    el.style.left = `${r.left}px`; // (as wide as it wants to be)
    const w = el.offsetWidth; const h = el.offsetHeight;
    const top = boxes[0]; const last = boxes[boxes.length - 1];
    const over = top.top - gap - h; const under = last.bottom + gap;
    const fitsOver = over >= r.top + EDGE; const fitsUnder = under + h <= r.bottom - EDGE;
    const up = above ? fitsOver || (!fitsUnder && top.top > (r.top + r.bottom) / 2) : !fitsUnder && (fitsOver || top.top > (r.top + r.bottom) / 2);
    me.up = up;
    put(top.left, up ? over : under, w, h, r);
  };
  const put = (left, top, w, h, r) => {
    el.style.left = `${Math.max(r.left + EDGE, Math.min(r.right - w - EDGE, left))}px`;
    el.style.top = `${Math.max(r.top + EDGE, Math.min(r.bottom - h - EDGE, top))}px`;
  };
  me.place = place;
  place();

  // ---- what scrolling shows
  let asked = false;
  const prepare = () => {
    if (asked || !reading) return;
    asked = true;
    Promise.resolve(typeof reading === 'function' ? reading(me) : reading).then((r) => {
      if (now !== me) { r?.close?.(); return; }
      if (!r) { reading = null; return; } // (nothing more than the excerpt: it scrolls if it is larger than its place)
      me.read = r;
      r.el.setAttribute('inert', '');
      if (owed.x || owed.y) grow();
    }).catch(() => { reading = null; });
  };
  /** The excerpt is there: get the rest ready. */
  me.ready = () => { place(); setTimeout(() => { if (now === me) prepare(); }, 30); };

  const sizes = new win.ResizeObserver(() => { if (me.grown) { hold(view, me.read); me.read.near?.(view); } else place(); });
  sizes.observe(el);

  /** The reading takes the excerpt's place, as high as is comfortable; what is under the pointer stays there. */
  function grow() {
    const { read } = me;
    if (me.grown || !read) return;
    const r = room();
    const box = el.getBoundingClientRect();
    if (below) { view = doc.createElement('div'); me.view = view; el.appendChild(view); }
    const old = view.getBoundingClientRect(); // (under the excerpt: empty)
    const frame = { w: below ? box.width - el.clientWidth + ['paddingLeft', 'paddingRight'].reduce((n, k) => n + parseFloat(win.getComputedStyle(el)[k]), 0) : box.width - old.width, h: el.getBoundingClientRect().height - old.height };
    const px = below ? 0 : Math.max(0, Math.min(old.width, (point ? point.x : old.left) - old.left));
    const py = below ? 0 : Math.max(0, Math.min(old.height, (point ? point.y : old.top) - old.top));
    const ex = px + view.scrollLeft; const ey = py + view.scrollTop;
    if (!below) read.before?.(view); // (what it measures of the excerpt)
    const wide = Math.max(below ? 0 : old.width, Math.min(read.width || 0, r.right - r.left - 2 * EDGE - frame.w));
    el.classList.add('peek-read');
    view.classList.add('peek-view');
    view.style.width = `${wide}px`;
    el.style.boxSizing = 'border-box';
    for (const x of [el, view]) { x.style.maxWidth = 'none'; x.style.maxHeight = 'none'; }
    view.style.flex = 'none';
    el.style.width = `${wide + frame.w}px`;
    if (read.el.parentNode !== view || view.childNodes.length > 1) view.replaceChildren(read.el); // (else it stands there: its blocks stay where they were scrolled)
    const all = view.scrollHeight;
    const target = Math.min(r.bottom - r.top - 2 * EDGE - frame.h, Math.max(old.height, height));
    const roomOver = Math.max(0, box.top - r.top - EDGE); const roomUnder = Math.max(0, r.bottom - EDGE - box.bottom);
    let up; let down; let y0; // y0: what of the reading is at the view's top edge as it is now
    if (below) {
      y0 = read.start();
      const h = Math.min(target, all);
      down = Math.min(h, roomUnder); up = h - down;
    } else {
      y0 = read.at(ey, view) - py;
      const under = all - y0 - old.height; const more = target - old.height; // (beyond the reading's ends there is nothing to show: smaller there)
      if (me.up) { up = Math.min(more - Math.min(0, under), roomOver, y0); down = Math.min(more - up, roomUnder, under); }
      else { down = Math.min(more - Math.min(0, y0), roomUnder, under); up = Math.min(more - down, roomOver, y0); }
    }
    view.style.height = `${old.height + up + down}px`;
    el.style.top = `${box.top - up}px`;
    // Sideways: a PDF's text column, what is under the pointer kept.
    const x0 = below ? read.edge || 0 : read.left ? read.left(ex) - px : 0;
    const leftwards = below ? (side === 'left' ? wide + frame.w - box.width : 0) : Math.max(0, Math.min(wide - old.width, x0 - (read.edge || 0)));
    el.style.left = `${below ? box.left - leftwards : Math.max(r.left + EDGE, Math.min(box.left - leftwards, r.right - EDGE - wide - frame.w))}px`;
    placed = true;
    me.grown = true;
    view.scrollTop = below ? y0 : y0 - up;
    view.scrollLeft = below ? x0 : x0 - (box.left - el.getBoundingClientRect().left);
    pin(view, read);
    sizes.observe(read.el);
    if (across) aim(across.at);
    step();
  }
  /** What the pointer is on moves sideways. */
  const aim = (at) => { across = { el: sideBlock(view, point.x, point.y), x: point.x, y: point.y, at }; };

  // The wheel, eased as the browser does it; a trackpad's small steps as they come.
  function step() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (now !== me) return;
    const { read } = me;
    if (read) hold(view, read);
    const part = (v) => (small || Math.abs(v) < 4 ? Math.trunc(v) : Math.sign(v) * Math.ceil(Math.abs(v) * 0.3));
    const d = { x: part(owed.x), y: part(owed.y) };
    const wide = across?.el || view;
    const was = { x: wide.scrollLeft, y: view.scrollTop };
    wide.scrollLeft += d.x; view.scrollTop += d.y;
    const went = { x: wide.scrollLeft - was.x, y: view.scrollTop - was.y };
    owed.x = Math.abs(went.x - d.x) > 1 ? 0 : owed.x - d.x;
    if (Math.abs(went.y - d.y) > 1) { owed.y -= went.y; if (!read || !read.more?.(d.y < 0 ? -1 : 1)) owed.y = 0; } else owed.y -= d.y; // at an end, unless there is more on its way
    if (read) { pin(view, read); read.near?.(view, point && point.y - view.getBoundingClientRect().top); }
    if (Math.abs(owed.x) >= 1 || Math.abs(owed.y) >= 1) raf = requestAnimationFrame(step);
  }
  me.wheel = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.ctrlKey) return; // (a pinch: the preview has no zoom)
    const unit = e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? view.clientHeight : 1;
    let [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
    point = { x: e.clientX, y: e.clientY };
    if (Math.abs(dx) > Math.abs(dy)) {
      const was = across;
      if (was && e.timeStamp - was.at < TURN_MS && Math.hypot(point.x - was.x, point.y - was.y) < 8) was.at = e.timeStamp;
      else { aim(e.timeStamp); if (was && was.el !== across.el) owed.x = 0; }
      if (across.el) dy = 0;
    } else if (across?.el) { across = null; owed.x = 0; dx = 0; }
    if (Math.sign(dy) !== Math.sign(owed.y)) owed.y = 0;
    const limit = 4 * Math.max(300, view.clientHeight); // (what is still loading isn't run past)
    small = e.deltaMode === 0 && Math.abs(dy) < 50 && Math.abs(dx) < 50;
    owed.x += dx * unit;
    owed.y = Math.max(-limit, Math.min(limit, owed.y + dy * unit));
    if (reading && !me.grown) { prepare(); grow(); return; }
    if (!raf) step();
  };
  el.addEventListener('wheel', me.wheel, { passive: false });
  el.addEventListener('pointerdown', () => { pressed = performance.now(); }, true);
  dragSideBars(el, () => view);
  // It is not a place to work in: the selection, the cursor and the keyboard stay where they are.
  el.addEventListener('mousedown', (e) => e.preventDefault());
  return me;
}
