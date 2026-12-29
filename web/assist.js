// Source-editor assistance: \ref / \cite completion for the current paper and
// hover bubbles with the typeset formula or the referenced image.
import { autocompletion } from '@codemirror/autocomplete';
import { ViewPlugin } from '@codemirror/view';
import { api } from './api.js';
import { t } from './i18n.js';
import { pdfjsLib } from './pdf/pdf.js';
import { refContext, mathAt, graphicAt, markdownImageAt, refKeyAt } from '../shared/texrefs.js';
import { renderTex } from './math.js';
import { resolveRelative } from './mdrender.js';
import { askPeek, closePeek, openPeek, peekOpen } from './peek.js';
import { regionPart, sourcePart } from './peekpaper.js';

// ---------------------------------------------------------------------------
// Completion.

const completionCache = new Map(); // repo|root → { at, promise }

function paperCompletions(repo, root) {
  const key = `${repo}|${root}`;
  const c = completionCache.get(key);
  if (c && Date.now() - c.at < 8000) return c.promise;
  const promise = api.post('/api/paper/completions', { repo, root }).catch(() => ({ labels: [], cites: [] }));
  completionCache.set(key, { at: Date.now(), promise });
  return promise;
}

/** Completion for \ref{, \eqref{ (labels) and \cite{ (bibliography keys). */
export function texCompletion(getCtx) {
  const source = async (context) => {
    const ctx = getCtx();
    if (!ctx || !ctx.root) return null;
    const line = context.state.doc.lineAt(context.pos);
    const before = line.text.slice(0, context.pos - line.from);
    const rc = refContext(before);
    if (!rc) return null;
    const data = await paperCompletions(ctx.repo, ctx.root);
    if (context.aborted) return null;
    const from = line.from + rc.from;
    // The rest of the key under the cursor is replaced too; braces and other keys stay.
    const after = line.text.slice(context.pos - line.from);
    const rest = /^[^,}\s]*/.exec(after)[0];
    const closed = /^[^,}]*[,}]/.test(after) || /^[^{\\]*\}/.test(after);
    const apply = (key) => (view, completion, f, to) => {
      const insert = key + (closed ? '' : '}');
      view.dispatch({ changes: { from: f, to: to + rest.length, insert }, selection: { anchor: f + key.length + (closed ? 0 : 1) } });
    };
    const options = rc.kind === 'ref'
      ? (data.labels || []).map((l) => ({ label: l.key, detail: `${l.file}:${l.line}`, info: l.context || undefined, type: 'variable', apply: apply(l.key) }))
      : (data.cites || []).map((c) => ({
        label: c.key,
        detail: [c.author && c.author.split(/\s+and\s+/i).map((a) => a.split(',')[0].trim()).slice(0, 3).join(', '), c.year].filter(Boolean).join(' · '),
        info: c.title || undefined, type: 'text', apply: apply(c.key),
      }));
    if (!options.length) return null;
    return { from, to: context.pos, options, validFor: /^[^,}\s]*$/, filter: true };
  };
  return autocompletion({ override: [source], activateOnTyping: true, icons: false, maxRenderedOptions: 200 });
}

// ---------------------------------------------------------------------------
// Hover bubbles.

/** Render a one-page PDF (base64) and crop it to its ink, as a canvas. */
async function croppedPdf(base64, maxWidth = 640) {
  const data = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  // pdf.js 6: the loading task, not the document proxy, owns destroy().
  const task = pdfjsLib.getDocument({ data, isEvalSupported: false, cMapUrl: '/assets/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/assets/pdfjs/standard_fonts/', wasmUrl: '/assets/pdfjs/wasm/' });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const dpr = window.devicePixelRatio || 1;
    const scale = 1.6 * dpr;
    const vp = page.getViewport({ scale });
    const full = document.createElement('canvas');
    full.width = Math.ceil(vp.width); full.height = Math.ceil(vp.height);
    const ctx = full.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, full.width, full.height);
    await page.render({ canvas: full, canvasContext: ctx, viewport: vp }).promise;
    const { data: px } = ctx.getImageData(0, 0, full.width, full.height);
    let x0 = full.width; let y0 = full.height; let x1 = -1; let y1 = -1;
    for (let y = 0; y < full.height; y += 1) {
      for (let x = 0; x < full.width; x += 1) {
        const i = (y * full.width + x) * 4;
        if (px[i] < 235 || px[i + 1] < 235 || px[i + 2] < 235) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      }
    }
    if (x1 < 0) return null;
    const pad = Math.round(6 * dpr);
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(full.width - 1, x1 + pad); y1 = Math.min(full.height - 1, y1 + pad);
    const out = document.createElement('canvas');
    out.width = x1 - x0 + 1; out.height = y1 - y0 + 1;
    out.getContext('2d').drawImage(full, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
    const w = Math.min(maxWidth, out.width / dpr);
    out.style.width = `${w}px`;
    out.style.height = `${(out.height / out.width) * w}px`;
    return out;
  } finally { task.destroy(); }
}

function imageEl(src, alt) {
  const img = document.createElement('img');
  img.src = src;
  img.alt = alt || '';
  img.className = 'hover-image';
  return img;
}

async function pdfFigure(url) {
  const task = pdfjsLib.getDocument({ url, withCredentials: true, isEvalSupported: false, cMapUrl: '/assets/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/assets/pdfjs/standard_fonts/', wasmUrl: '/assets/pdfjs/wasm/' });
  try {
    const doc = await task.promise;
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const maxW = Math.min(560, window.innerWidth * 0.6); const maxH = window.innerHeight * 0.6;
    const s = Math.min(maxW / base.width, maxH / base.height);
    const dpr = window.devicePixelRatio || 1;
    const vp = page.getViewport({ scale: s * dpr });
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    c.style.width = `${vp.width / dpr}px`; c.style.height = `${vp.height / dpr}px`;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
    return c;
  } finally { task.destroy(); }
}

/**
 * Previews of what the pointer rests on in the text (peek.js): find(view,
 * pos) → { from, to, open(show) } or null, or a promise of it, open filling
 * the preview's el and view and giving what scrolling shows. The caret and
 * the selection stay; typing closes it.
 */
function hoverPeek(find, delay) {
  return ViewPlugin.define((view) => {
    const owner = {};
    let at = null; let timer = 0; let last = null;
    const rects = (hit) => {
      const from = Math.max(hit.from, view.viewport.from); const to = Math.min(hit.to, view.viewport.to);
      if (from >= to) return [];
      const a = view.domAtPos(from); const b = view.domAtPos(to);
      const r = document.createRange();
      try { r.setStart(a.node, a.offset); r.setEnd(b.node, b.offset); } catch { return []; }
      return [...r.getClientRects()].filter((x) => x.width > 0);
    };
    const on = (hit, e) => rects(hit).some((r) => e.clientX >= r.left - 1 && e.clientX <= r.right + 1 && e.clientY >= r.top - 3 && e.clientY <= r.bottom + 3);
    const check = async () => {
      const pos = at && view.posAtCoords(at);
      const c = pos != null && view.coordsAtPos(pos);
      const w = view.defaultCharacterWidth;
      if (!c || at.y < c.top || at.y > c.bottom || at.x < c.left - w || at.x > c.right + w) return;
      const hit = find(view, pos);
      if (!hit || (last && last.from === hit.from && last.to === hit.to && peekOpen(last))) return;
      last = hit;
      askPeek({
        key: hit, owner, over: (e) => on(hit, e), open: async (ask) => {
          const got = await hit.open();
          if (!got || !ask.on) return;
          const el = document.createElement('div');
          el.className = `hover-bubble ${got.className || ''}`;
          const body = document.createElement('div');
          if (got.head) el.append(got.head);
          el.append(body);
          let part = null;
          const peek = openPeek({ ask, el, view: body, gap: 2, rects: () => rects(hit).slice(0, 1), reading: () => (part && part.reading ? part.reading(peek) : null) });
          body.textContent = t('Rendering…');
          got.fill().then((p) => {
            if (!peek.open) return;
            part = p;
            body.replaceChildren();
            if (!p) { body.textContent = t('Nothing to preview'); peek.place(); return; }
            if (p.caption) body.before(p.caption);
            if (p.wide) el.classList.add('wide');
            body.append(p.node);
            peek.ready();
          }).catch((e) => { if (peek.open) { body.textContent = e.message || String(e); el.classList.add('error'); peek.place(); } });
        },
      });
    };
    const events = {
      mousemove: (e) => { clearTimeout(timer); if (e.buttons) return; at = { x: e.clientX, y: e.clientY }; timer = setTimeout(check, delay); },
      mouseleave: () => { clearTimeout(timer); at = null; },
    };
    for (const k of Object.keys(events)) view.contentDOM.addEventListener(k, events[k]);
    return {
      update(u) { if (u.docChanged || u.selectionSet) { clearTimeout(timer); closePeek(owner); } },
      destroy() { clearTimeout(timer); closePeek(owner); for (const k of Object.keys(events)) view.contentDOM.removeEventListener(k, events[k]); },
    };
  });
}
const nodePreview = (from, to, produce) => ({ from, to, open: () => ({ fill: async () => { const node = await produce(); return node && { node }; } }) });

function errorNode(msg) {
  const d = document.createElement('div');
  d.className = 'hover-error';
  d.textContent = msg;
  return d;
}

/**
 * \ref{key} / \cite{key}: the compiled formula, theorem or bibliography entry
 * from the paper's PDF, else its source; no preview when the key is unknown.
 * The lookup happens before anything shows (hovering never moves the caret or
 * the selection).
 */
async function refPreview(ctx, rk) {
  let r;
  try { r = await api.post('/api/paper/ref-preview', { repo: ctx.repo, root: ctx.root, kind: rk.kind, key: rk.key }); } catch { return null; }
  if (!r || !r.found) return null;
  const head = document.createElement('div');
  head.className = 'ref-preview-head';
  head.dataset.refKey = rk.key;
  head.dataset.refMode = r.pdf ? 'pdf' : 'source';
  head.textContent = `${rk.kind === 'cite' ? t('Citation') : t('Reference')} ${rk.key}${r.number ? ` (${rk.kind === 'cite' ? `[${r.number}]` : r.number})` : ''}`;
  const source = async () => {
    const caption = document.createElement('div');
    caption.className = 'ref-preview-src muted';
    caption.textContent = `${r.reason === 'not-in-pdf' ? t('Not in the compiled PDF yet; source') : r.reason === 'no-pdf' ? t('No compiled PDF; source') : t('Source')} · ${r.source.file}:${r.source.line}`;
    return { ...await sourcePart(ctx.repo, r.source, { className: 'ref-preview-code' }), caption };
  };
  return { className: 'ref-preview', head, fill: () => (r.pdf ? regionPart(ctx.repo, ctx.root, r.pdf, { width: 620, alt: rk.key, className: 'ref-preview-img' }).catch(source) : source()) };
}

/** TeX: formulas typeset with the paper's preamble; \includegraphics resolved like the paper. */
export function texHover(getCtx) {
  return hoverPeek((view, pos) => {
    const ctx = getCtx();
    if (!ctx) return null;
    const text = view.state.doc.toString();
    const g = graphicAt(text, pos);
    if (g) {
      return nodePreview(g.from, g.to, async () => {
        const r = await api.post('/api/paper/graphic', { repo: ctx.repo, root: ctx.root || null, file: ctx.file, name: g.name });
        if (!r.found) return errorNode(r.reason || t('Image not found'));
        if (!r.inRepo) return errorNode(t('The image is outside the repository: {p}', { p: r.path }));
        const url = api.rawUrl({ repo: ctx.repo, path: r.path });
        if (r.kind === 'pdf') return pdfFigure(url);
        if (r.kind === 'eps') return errorNode(t('EPS images cannot be previewed: {p}', { p: r.path }));
        return imageEl(url, g.name);
      });
    }
    const rk = ctx.root ? refKeyAt(text, pos) : null;
    if (rk) return { from: rk.from, to: rk.to, open: () => refPreview(ctx, rk) };
    const m = mathAt(text, pos);
    if (!m) return null;
    return nodePreview(m.from, m.to, async () => {
      const r = await api.post('/api/paper/math-preview', { repo: ctx.repo, root: ctx.root || null, tex: m.tex, display: m.display });
      if (r.error) return errorNode(r.error);
      return croppedPdf(r.pdf);
    });
  }, 350);
}

/** Markdown: math as in the preview (KaTeX); images resolved relative to the file. */
export function markdownHover(getCtx) {
  return hoverPeek((view, pos) => {
    const ctx = getCtx();
    if (!ctx) return null;
    const text = view.state.doc.toString();
    const img = markdownImageAt(text, pos);
    if (img) {
      return nodePreview(img.from, img.to, async () => {
        let src = img.url;
        if (!/^https?:\/\//i.test(src)) {
          const rel = src.startsWith('/') ? src : resolveRelative(ctx.file, decodeURI(src)); // as the preview resolves it
          if (rel == null) return errorNode(t('Image not found'));
          src = api.rawUrl({ repo: ctx.repo, path: rel });
        }
        return imageEl(src, img.alt);
      });
    }
    const m = mathAt(text, pos, { comments: false });
    if (!m) return null;
    return nodePreview(m.from, m.to, async () => {
      let body = m.tex;
      let display = m.display;
      if (body.startsWith('$$')) body = body.slice(2, -2);
      else if (body.startsWith('$')) body = body.slice(1, -1);
      else if (body.startsWith('\\(') || body.startsWith('\\[')) body = body.slice(2, -2);
      else display = true; // environments
      const d = document.createElement('div');
      d.className = 'hover-math md-preview';
      d.innerHTML = renderTex(body, display);
      return d;
    });
  }, 300);
}
