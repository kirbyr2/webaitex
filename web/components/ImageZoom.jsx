// An image that zooms (update39): an image file's tab and the enlarged view of
// a draft's or the chat's images (Chrome.jsx). A trackpad's pinch or Ctrl/Cmd +
// wheel zooms around the pointer, two fingers do on a touch screen; dragging or
// scrolling moves it; double-click or -tap switches between Fit and the actual
// size; the bar at the bottom and the keys +, − and 0 do the same. Only the
// image zooms, never the page. The geometry is imagezoom.js's.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n.js';
import { placed, zoomTo, putPoint, pointAt, panBy, stepZoom, toggleZoom, MAX_IMAGE_ZOOM } from '../imagezoom.js';
import { onZoomGesture, isZoomWheel } from '../pinchzoom.js';
import { downloadUrl } from '../actions.js';
import { shareable, sharesImages } from '../saveimage.js';

const views = new Map(); // keep → the view of an image shown again (a tab)
const TAP_MS = 320; // two taps this close are a double tap …
const TAP_PX = 28; // … this near each other
const DRAG_PX = 4;

/** What a key does to an image ('in' | 'out' | 'fit'), or null. */
function zoomKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey || e.isComposing || e.keyCode === 229) return null;
  return KEYS[e.key] || null;
}
const KEYS = { '+': 'in', '=': 'in', '-': 'out', '−': 'out', _: 'out', 0: 'fit' };

/** Download in an image's bar. href: the whole image; name: the file it is saved as; src: where its bytes are here, if elsewhere. */
export function SaveImage({ href, name, src = href }) {
  const file = useRef(null); // (made beforehand: the share sheet opens only in answer to the tap)
  const share = sharesImages();
  useEffect(() => { file.current = share && src ? shareable(src, name) : null; }, [src, name, share]);
  const click = async (e) => {
    if (!file.current) return;
    e.preventDefault();
    const f = await file.current;
    if (!f) { downloadUrl(href, name); return; }
    try { await navigator.share({ files: [f] }); } catch (err) { if (err.name !== 'AbortError') downloadUrl(href, name); }
  };
  return <a class="btn small" data-action="download-image" href={href} download={name} onClick={click}>{t('Download')}</a>;
}

/**
 * keep: a name to remember the zoom by while the image is not shown.
 * keysOn(event): whether the keys are this image's now.
 * onOutside(): a click beside the image. before, after: more of the bar.
 */
export function ImageZoom({ src, alt, keep = null, keysOn = () => true, onOutside = null, onError, before = null, after = null }) {
  const stage = useRef(null);
  const bar = useRef(null);
  const [img, setImg] = useState(null); // its own size
  const [box, setBox] = useState(null);
  const [view, setViewState] = useState(() => (keep && views.get(keep)) || null);
  // What the gestures work on: several may come before the next drawing.
  const now = useRef({});
  now.current.img = img; now.current.box = box; now.current.view = view; now.current.keysOn = keysOn;
  const setView = (v) => { now.current.view = v; if (keep) views.set(keep, v); setViewState(v); };
  const at = img && box ? placed(img, box, view) : null;

  useLayoutEffect(() => {
    const el = stage.current;
    const measure = () => {
      const w = el.clientWidth; const h = el.clientHeight;
      if (!w || !h) return;
      const x = Math.round(w * 0.03); const top = Math.round(h * 0.03);
      const next = { w, h, x, top, bottom: bar.current.offsetHeight + 24 };
      const b = now.current.box;
      if (!b || Object.keys(next).some((k) => next[k] !== b[k])) setBox(next);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    ro.observe(bar.current);
    return () => ro.disconnect();
  }, []);

  const act = (what, x, y) => {
    const { img: i, box: b, view: v } = now.current;
    if (!i || !b) return;
    const p = placed(i, b, v);
    if (what === 'fit') setView(null);
    else if (what === 'toggle') { const s = toggleZoom(p); setView(s == null ? null : zoomTo(i, b, v, s, x, y)); }
    else setView(zoomTo(i, b, v, what === 'in' ? stepZoom(p.scale, 1) : what === 'out' ? stepZoom(p.scale, -1) : what, x, y));
  };

  useEffect(() => {
    const el = stage.current;
    const ready = () => now.current.img && now.current.box;
    const local = (x, y) => { const r = el.getBoundingClientRect(); return [x - r.left, y - r.top]; };
    const shown = () => placed(now.current.img, now.current.box, now.current.view);
    const move = (dx, dy) => { const { img: i, box: b, view: v } = now.current; setView(panBy(i, b, v, dx, dy)); };
    const endGesture = onZoomGesture(el, (k, x, y) => { if (ready()) act(shown().scale * k, ...local(x, y)); });
    const wheel = (e) => {
      if (isZoomWheel(e) || !ready() || shown().fit) return;
      e.preventDefault();
      const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
      move(-e.deltaX * k, -e.deltaY * k);
    };
    // Fingers: one moves a zoomed image, two zoom around their middle and move it, two quick taps switch.
    let g = null; // { n, fx, fy, d, scale } at the start of what the fingers do now
    let tap = null; // { x, y, at, moved } of the finger down; `last`: the tap before it
    let last = null;
    const mid = (l) => (l.length > 1 ? [(l[0].clientX + l[1].clientX) / 2, (l[0].clientY + l[1].clientY) / 2] : [l[0].clientX, l[0].clientY]);
    const dist = (l) => Math.hypot(l[0].clientX - l[1].clientX, l[0].clientY - l[1].clientY) || 1;
    const begin = (touches) => {
      if (!touches.length || !ready()) { g = null; return; }
      const p = shown();
      const [x, y] = local(...mid(touches));
      g = { n: Math.min(2, touches.length), ...pointAt(p, x, y), d: touches.length > 1 ? dist(touches) : 0, scale: p.scale, fit: p.fit };
    };
    const touchstart = (e) => {
      if (bar.current.contains(e.target)) return;
      const f = e.touches[0];
      tap = e.touches.length === 1 ? { x: f.clientX, y: f.clientY, at: Date.now(), moved: false } : null;
      begin(e.touches);
    };
    const touchmove = (e) => {
      if (!g) return;
      if (e.cancelable) e.preventDefault();
      e.stopPropagation(); // (nor does the interface move with it, mobile/viewport.js)
      const [x, y] = mid(e.touches);
      if (tap && Math.hypot(x - tap.x, y - tap.y) > DRAG_PX * 2) tap.moved = true;
      if (g.n === 1 && (g.fit || (tap && !tap.moved))) return;
      const { img: i, box: b } = now.current;
      setView(putPoint(i, b, g.n > 1 ? g.scale * (dist(e.touches) / g.d) : g.scale, g.fx, g.fy, ...local(x, y)));
    };
    const touchend = (e) => {
      if (!e.touches.length && tap && !tap.moved && Date.now() - tap.at < TAP_MS) {
        if (last && tap.at - last.at < TAP_MS && Math.hypot(tap.x - last.x, tap.y - last.y) < TAP_PX) {
          if (e.cancelable) e.preventDefault(); // (no click or double-click of its own)
          last = null;
          if (ready()) act('toggle', ...local(tap.x, tap.y));
        } else last = tap;
      } else if (tap || g) last = null;
      if (!e.touches.length) tap = null;
      begin(e.touches);
    };
    const cancel = () => { tap = null; last = null; g = null; };
    const list = [['wheel', wheel], ['touchstart', touchstart], ['touchmove', touchmove], ['touchend', touchend], ['touchcancel', cancel]];
    for (const [n, fn] of list) el.addEventListener(n, fn, { passive: false });
    return () => { endGesture(); for (const [n, fn] of list) el.removeEventListener(n, fn); };
  }, []);

  useEffect(() => {
    const run = (what) => { act(what); return true; };
    const onKey = (e) => { const k = zoomKey(e); if (k && now.current.keysOn(e) && run(k)) { e.preventDefault(); e.stopImmediatePropagation(); } };
    // (A character an input method has let through, typefocus.js.)
    const onTyped = (e) => { const k = KEYS[e.detail]; if (k && now.current.keysOn(e) && run(k)) e.preventDefault(); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('webaitex:typed', onTyped);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('webaitex:typed', onTyped); };
  }, []);

  // The mouse: a press beside the image that is let go without moving is a click there; a drag never is one.
  const press = useRef(null);
  const down = (e) => {
    press.current = null;
    if (e.pointerType === 'touch' || e.button !== 0 || bar.current.contains(e.target)) return;
    press.current = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, beside: e.target === stage.current, moved: false };
  };
  const moved = (e) => {
    const p = press.current;
    if (!p || e.pointerType === 'touch' || !(e.buttons & 1)) return;
    if (!p.moved) {
      if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < DRAG_PX) return;
      p.moved = true;
      try { stage.current.setPointerCapture(e.pointerId); } catch { /* released already */ }
      if (at && !at.fit) stage.current.classList.add('dragging');
    }
    const { img: i, box: b, view: v } = now.current;
    if (i && b) setView(panBy(i, b, v, e.clientX - p.lx, e.clientY - p.ly));
    p.lx = e.clientX; p.ly = e.clientY;
  };
  const up = () => { stage.current.classList.remove('dragging'); };
  const click = (e) => {
    const p = press.current;
    press.current = null;
    if (onOutside && (p ? p.beside && !p.moved : e.target === stage.current)) onOutside();
  };
  const dbl = (e) => {
    if (e.target !== e.currentTarget && bar.current.contains(e.target)) return;
    if (onOutside && e.target === stage.current) return;
    const r = stage.current.getBoundingClientRect();
    act('toggle', e.clientX - r.left, e.clientY - r.top);
  };
  const percent = at ? Math.round(at.scale * 100) : null;
  return (
    <div class={`zoom-stage ${at && !at.fit ? 'zoomed' : ''}`} ref={stage} data-zoom={percent == null ? undefined : at.fit ? 'fit' : percent}
      onPointerDown={down} onPointerMove={moved} onPointerUp={up} onPointerCancel={up} onClick={click} onDblClick={dbl}>
      <img class={`zoom-img ${at ? '' : 'loading'}`} src={src} alt={alt} draggable={false} onError={onError}
        onLoad={(e) => setImg({ w: e.currentTarget.naturalWidth || e.currentTarget.width || 300, h: e.currentTarget.naturalHeight || e.currentTarget.height || 150 })}
        style={at ? { width: `${at.w}px`, height: `${at.h}px`, transform: `translate(${at.left}px, ${at.top}px)` } : undefined} />
      <div class="zoom-bar" ref={bar}>
        {before}
        <span class="zoom-tools" role="group" aria-label={t('Zoom')}>
          <button type="button" class="btn small" data-action="image-zoom-out" disabled={!at || at.fit} title={`${t('Zoom out')} (−)`} aria-label={t('Zoom out')} onClick={() => act('out')}>−</button>
          <span class="zoom-percent" data-zoom-percent>{percent == null ? '' : `${percent}%`}</span>
          <button type="button" class="btn small" data-action="image-zoom-in" disabled={!at || at.scale >= MAX_IMAGE_ZOOM} title={`${t('Zoom in')} (+)`} aria-label={t('Zoom in')} onClick={() => act('in')}>+</button>
          <button type="button" class="btn small" data-action="image-zoom-fit" aria-pressed={!!at && at.fit} title={`${t('Show the whole image')} (0)`} onClick={() => act('fit')}>{t('Fit')}</button>
          <button type="button" class="btn small" data-action="image-zoom-actual" aria-pressed={percent === 100} title={t('Actual size (100%)')} onClick={() => act(1)}>{t('Actual size')}</button>
        </span>
        {after}
      </div>
    </div>
  );
}
