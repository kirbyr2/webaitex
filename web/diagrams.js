// Mermaid diagrams (update40): Mermaid itself, loaded when the first diagram
// is shown (scripts/build.js puts it in assets/mermaid/), the drawings it has
// made, and <diagram-view>, which draws the code block it stands in
// (diagramblock.js) wherever that is shown: a preview, the chat, a shared page.
//
// A drawing is an SVG without scripts and without anything from elsewhere:
// Mermaid runs with its strict security level, and what it returns is cleaned
// once more (clean). Its colors are the light or the dark theme's, whatever
// theme the source names; colors the source gives to its parts are kept.
import { t } from './i18n.js';
import { setState } from './store.js';
import { isDark, onSchemeChange, themeColor } from './colorscheme.js';
import { copyText } from './actions.js';
import { diagramSource, drawingOf } from './diagramblock.js';

const KEEP = 150; // drawings remembered
const engines = {}; // 'light' | 'dark' → Promise<Mermaid instance>
let library = null;

function loadLibrary() {
  if (!library) {
    const url = `/assets/mermaid/mermaid.js?v=${typeof MERMAID_BUILD === 'undefined' ? '' : MERMAID_BUILD}`;
    library = import(/* webpackIgnore: true */ url);
    library.catch(() => { library = null; });
  }
  return library;
}

function engine(scheme) {
  if (!engines[scheme]) {
    engines[scheme] = loadLibrary().then(async ({ createMermaid, math }) => {
      const m = createMermaid();
      await m.registerPlugins([math]);
      m.initialize({
        startOnLoad: false, securityLevel: 'strict', theme: scheme === 'dark' ? 'dark' : 'default',
        secure: ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'theme', 'output'], output: { cssVariables: false },
      });
      return m;
    });
    engines[scheme].catch(() => { delete engines[scheme]; });
  }
  return engines[scheme];
}

const drawings = new Map(); // `${scheme} ${source}` → { svg, width, height } | { line, reason }
const drawing = new Map(); // the same → Promise, while it is being drawn
let count = 0;
let turn = Promise.resolve(); // one after the other

const keyOf = (source, scheme) => `${scheme} ${source}`;
/** A diagram drawn before, or null. */
const known = (source, scheme) => {
  const key = keyOf(source, scheme);
  const r = drawings.get(key);
  if (r) { drawings.delete(key); drawings.set(key, r); }
  return r || null;
};

/** Draw a source: { svg (an element to copy), width, height }, or { line, reason } when it can't be drawn. */
export function drawDiagram(source, scheme = isDark() ? 'dark' : 'light') {
  const key = keyOf(source, scheme);
  if (drawings.has(key)) return Promise.resolve(known(source, scheme));
  if (!drawing.has(key)) {
    const run = turn.then(() => draw(source, scheme)).then((r) => {
      drawing.delete(key);
      if (r.again) return r; // (Mermaid did not load: tried again with the next diagram)
      drawings.set(key, r);
      if (drawings.size > KEEP) drawings.delete(drawings.keys().next().value);
      return r;
    });
    drawing.set(key, run);
    turn = run;
  }
  return drawing.get(key);
}

async function draw(source, scheme) {
  let m;
  try { m = await engine(scheme); } catch { return { again: true, line: null, reason: t('Mermaid could not be loaded.') }; }
  try {
    count += 1;
    const r = await m.render(`diagram-${count}`, source);
    const svg = clean(r.svg, scheme);
    const box = (svg.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
    const width = r.width || box[2]; const height = r.height || box[3];
    if (!(width > 0 && height > 0)) return { line: null, reason: t('The diagram is empty.') };
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    return { svg, width, height };
  } catch (e) {
    const reason = String((e && (e.shortMessage || e.message)) || e).split('\n')[0].slice(0, 300);
    return { line: (e && e.line) || null, reason };
  }
}

const NEVER = 'script, style, foreignObject, iframe, object, embed, audio, video, animate, animateMotion, animateTransform, set, handler, listener';
const TEXT_ATTR = /^(?:data-|aria-|id$|class$|role$|xmlns)/;
/** Whether an attribute names something outside the drawing (an escape may hide it). */
const reachesOut = (v) => v.includes('\\') || /(?:url|src|image|image-set)\s*\(/i.test(v.replace(/url\(\s*(["']?)(?:#[^"')]*|data:image\/[^"')]*)\1\s*\)/gi, ''));

/** The SVG text as an element that runs nothing and loads nothing; its links are like the page's other links. */
export function clean(text, scheme = 'light') {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const svg = doc.documentElement;
  if (svg.localName !== 'svg') throw new Error(t('The diagram is empty.'));
  for (const el of svg.querySelectorAll(NEVER)) el.remove();
  svg.removeAttribute('style');
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      const name = a.localName.toLowerCase();
      if (name.startsWith('on')) el.removeAttributeNode(a);
      else if (name === 'href') { if (el.localName !== 'a' && !/^\s*(?:#|data:image\/)/i.test(a.value)) el.removeAttributeNode(a); }
      else if (!TEXT_ATTR.test(a.name) && reachesOut(a.value)) el.removeAttributeNode(a);
    }
    if (el.localName === 'a') link(el);
  }
  for (const el of svg.querySelectorAll('image:not([href]), feImage:not([href])')) if (!el.getAttributeNS('http://www.w3.org/1999/xlink', 'href')) el.remove();
  // Areas the source gives a light color, under the dark theme's light text.
  if (scheme === 'dark') for (const r of svg.querySelectorAll('.rects > .rect[fill]')) r.setAttribute('fill-opacity', '0.2');
  // Its names mean nothing here, or something else (a sequence diagram has .messages, as the chat does).
  for (const el of svg.querySelectorAll('*')) for (const a of [...el.attributes]) if ((a.name === 'class' && a.value !== 'file-ref') || (a.name.startsWith('data-') && !/^data-(?:href|file-ref)$/.test(a.name))) el.removeAttributeNode(a);
  return document.importNode(svg, true);
}

/** A link of a drawing: to the web in a new tab; to a file as the preview (data-href) and the chat (data-file-ref) follow theirs. */
function link(a) {
  const to = (a.getAttribute('href') || a.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '').trim();
  for (const n of ['href', 'target', 'rel']) a.removeAttribute(n);
  a.removeAttributeNS('http://www.w3.org/1999/xlink', 'href');
  if (/^(?:https?:|mailto:)/i.test(to)) { a.setAttribute('href', to); a.setAttribute('target', '_blank'); a.setAttribute('rel', 'noopener noreferrer'); return; }
  if (!to || /^[a-z][a-z\d+.-]*:/i.test(to.replace(/[\s\0]/g, '')) || to.startsWith('//')) return;
  a.setAttribute('href', '#');
  a.setAttribute('data-href', to);
  if (!to.startsWith('#')) { a.setAttribute('class', 'file-ref'); a.setAttribute('data-file-ref', to); }
}

/** Why a diagram isn't drawn, with its line. */
export const reasonOf = (r) => (r.line ? t('Line {n}: {reason}', { n: r.line, reason: r.reason }) : r.reason);

const PAD = 16;
/** A drawing by itself, as a file: with its background, as large as it is. */
export function drawingFile({ svg, width, height }, background) {
  const copy = svg.cloneNode(true);
  const [x, y, w, h] = (copy.getAttribute('viewBox') || `0 0 ${width} ${height}`).trim().split(/[\s,]+/).map(Number);
  const box = [x - PAD, y - PAD, w + 2 * PAD, h + 2 * PAD];
  copy.setAttribute('viewBox', box.join(' '));
  copy.setAttribute('width', box[2]);
  copy.setAttribute('height', box[3]);
  const back = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  for (const [k, v] of [['x', box[0]], ['y', box[1]], ['width', box[2]], ['height', box[3]], ['fill', background]]) back.setAttribute(k, v);
  copy.insertBefore(back, copy.firstChild);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(copy))}`;
}

/** Print (print.js): the diagrams of a document, drawn in the light theme; one that can't be drawn keeps its source, with the reason. */
export async function drawForPrint(root) {
  for (const pre of [...root.querySelectorAll('pre.diagram')]) {
    const r = await drawDiagram(diagramSource(pre), 'light');
    const doc = pre.ownerDocument;
    pre.querySelector('diagram-view')?.remove();
    const el = doc.createElement(r.svg ? 'figure' : 'p');
    el.className = r.svg ? 'diagram' : 'diagram-error';
    if (r.svg) { el.append(doc.importNode(r.svg, true)); pre.replaceWith(el); } else { el.textContent = reasonOf(r); pre.before(el); }
  }
}

// ---------------------------------------------------------------------------
// The diagrams of a document (or a message) whose HTML is written anew: by a
// key typed in Split, by each piece of a streamed reply. A diagram goes on as
// it was shown: its drawing at once when its source is the same; else the last
// one that could be drawn until the new one is there.

const places = new WeakMap(); // document element → { entries, fresh }
/** The entry of a view: { source, shown: 'drawing' | 'source', good (the last source that was drawn), seen }. */
function entryOf(view, container) {
  let place = places.get(container);
  if (!place) places.set(container, place = { entries: [], fresh: null });
  if (!place.fresh) {
    // All of them are in the page when the first one is connected.
    const old = [...place.entries];
    const views = [...container.querySelectorAll('diagram-view')];
    const sources = views.map((v) => diagramSource(v.parentElement));
    const take = (k) => (k < 0 ? null : old.splice(k, 1)[0]);
    const found = sources.map((s) => take(old.findIndex((x) => x.source === s)));
    // (The others in their order: the one being written or edited.)
    place.entries = sources.map((source, i) => ({ shown: 'drawing', good: null, seen: false, ...(found[i] || old.shift() || {}), source }));
    place.fresh = new Map(views.map((v, i) => [v, place.entries[i]]));
    queueMicrotask(() => { place.fresh = null; });
  }
  return place.fresh.get(view) || { source: diagramSource(view.parentElement), shown: 'drawing', good: null, seen: false };
}

const scrollerOf = (el) => { for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p; return null; };
/** Change a block's height so that the text being read, at the middle of the view, stays: what is below the block, unless that comes lower down (or this is the top of the document). */
function inPlace(pre, change) {
  const sc = scrollerOf(pre);
  const before = pre.getBoundingClientRect();
  const scrolled = sc && sc.scrollTop > 0;
  change();
  if (!sc) return;
  const view = sc.getBoundingClientRect();
  if (before.bottom <= view.top + view.height / 2 ? !scrolled : before.top >= view.top) return;
  const by = pre.getBoundingClientRect().bottom - before.bottom;
  if (Math.abs(by) < 0.5) return;
  sc.dispatchEvent(new Event('webaitex:kept')); // (not the reader's scrolling)
  sc.scrollTop += by;
}

const views = new Set();
let following = false; // the light or dark theme

class DiagramView extends (typeof HTMLElement === 'undefined' ? Object : HTMLElement) {
  connectedCallback() {
    const pre = this.parentElement;
    if (!pre || !pre.matches('pre.diagram')) return;
    this.pre = pre;
    // (A copy of a block that was drawn: a link's preview.)
    for (const el of this.querySelectorAll('.diagram-drawing, .diagram-error')) el.remove();
    pre.classList.remove('drawn', 'failed', 'waiting', 'outdated');
    this.entry = entryOf(this, pre.closest('.md-doc, .md') || pre);
    if (this.hasAttribute('open')) { this.entry.seen = true; return; }
    this.toggle = pre.querySelector('[data-diagram-toggle]');
    this.copy = pre.querySelector('[data-diagram-copy]');
    pre.addEventListener('pointerdown', this.down);
    pre.addEventListener('click', this.click);
    views.add(this);
    if (!following) { following = true; onSchemeChange(() => { for (const v of [...views]) v.draw(); }); }
    this.draw();
  }

  disconnectedCallback() { views.delete(this); }

  down = (e) => {
    if (e.target.closest('.diagram-toggle, [data-diagram-copy]')) { e.stopPropagation(); return; } // (not the document's tool)
    this.press = { x: e.clientX, y: e.clientY };
  };

  click = (e) => {
    const has = (b) => b && b.contains(e.target);
    if (has(this.toggle) || has(this.copy)) {
      e.preventDefault();
      e.stopPropagation();
      if (has(this.copy)) { copyText(this.entry.source, t('Code copied')); return; }
      this.entry.shown = this.pre.classList.contains('drawn') ? 'source' : 'drawing';
      this.show();
      this.changed();
      return;
    }
    const svg = drawingOf(this.pre);
    if (!svg || !svg.contains(e.target) || e.target.closest('a') || e.button !== 0 || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return;
    if (this.press && Math.hypot(e.clientX - this.press.x, e.clientY - this.press.y) > 4) return; // a drag selects text or draws a box
    if (this.closest('.tool-text, .tool-rect, .chat-tool-text, .chat-tool-rect')) return; // a Note's click
    e.stopPropagation();
    const src = drawingFile(this.shownDrawing, themeColor('--bg') || (isDark() ? '#1b1d21' : '#ffffff'));
    setState({ lightbox: { images: [{ src, download: src, file: 'diagram.svg' }], index: 0 } });
  };

  draw() {
    const { entry, pre } = this;
    const scheme = isDark() ? 'dark' : 'light';
    const now = known(entry.source, scheme);
    if (now) { const again = !!this.shownDrawing; this.result = now; this.show(); if (again) this.changed(); return; }
    this.result = null;
    // Until it is drawn: the last drawing; the source when it was shown already; else nothing for a moment.
    if (entry.good == null && !entry.seen && !this.shownDrawing) pre.classList.add('waiting');
    this.show();
    drawDiagram(entry.source, scheme).then((r) => {
      if (!this.isConnected || this.entry !== entry || (isDark() ? 'dark' : 'light') !== scheme) return;
      this.result = r;
      inPlace(pre, () => { pre.classList.remove('waiting'); this.show(); });
      this.changed();
    });
  }

  /** What is there now: the drawing (or the last good one, while the source has an error or is being drawn), or the source with the reason. */
  show() {
    const { entry, pre, result } = this;
    const scheme = isDark() ? 'dark' : 'light';
    let good = result && result.svg ? result : null;
    if (good) entry.good = entry.source;
    else if (entry.good != null) good = known(entry.good, scheme) || this.shownDrawing || known(entry.good, scheme === 'dark' ? 'light' : 'dark');
    entry.seen = true;
    const failed = !!result && !result.svg;
    const drawn = !!good && entry.shown === 'drawing';
    pre.classList.toggle('drawn', drawn);
    pre.classList.toggle('failed', failed);
    pre.classList.toggle('outdated', drawn && failed);
    pre.classList.toggle('can-draw', !!good);
    if (good !== this.shownDrawing || !drawingOf(pre)) {
      this.querySelector('.diagram-drawing')?.remove();
      if (good) {
        const box = document.createElement('span');
        box.className = 'diagram-drawing';
        box.style.setProperty('--w', `${good.svg.getAttribute('width')}px`);
        box.append(good.svg.cloneNode(true));
        this.append(box);
      }
      this.shownDrawing = good;
    }
    let why = this.querySelector('.diagram-error');
    if (!failed) why?.remove();
    else {
      if (!why) { why = document.createElement('span'); why.className = 'diagram-error'; this.prepend(why); }
      why.textContent = reasonOf(result);
    }
    this.label();
  }

  label() {
    const say = (b, text) => { if (b) { b.title = text; b.setAttribute('aria-label', text); } };
    say(this.toggle, this.pre.classList.contains('drawn') ? t('Show the source') : t('Show the diagram'));
    say(this.copy, t('Copy the source'));
  }

  /** The block has another height or other text now: marks and positions follow (MarkdownTab.jsx, replynotes.jsx). */
  changed() { this.dispatchEvent(new Event('webaitex:diagram', { bubbles: true })); }
}

if (typeof customElements !== 'undefined' && !customElements.get('diagram-view')) customElements.define('diagram-view', DiagramView);
