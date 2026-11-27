// Source-editor assistance: \ref / \cite completion for the current paper and
// hover bubbles with the typeset formula or the referenced image.
import { autocompletion } from '@codemirror/autocomplete';
import { hoverTooltip } from '@codemirror/view';
import { api } from './api.js';
import { t } from './i18n.js';
import { pdfjsLib } from './pdf/pdf.js';
import { refContext, mathAt, graphicAt, markdownImageAt, refKeyAt } from '../shared/texrefs.js';
import { loadDocument, renderRegion } from './pdf/pdf.js';
import { renderTex } from './math.js';
import { resolveRelative } from './mdrender.js';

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
 * A hover tooltip whose content is produced asynchronously; content that
 * arrives after the tooltip closed (the pointer moved off) is dropped.
 */
function asyncTooltip(from, to, produce) {
  return {
    pos: from, end: to, above: false,
    create() {
      const dom = document.createElement('div');
      dom.className = 'hover-bubble';
      dom.textContent = t('Rendering…');
      let alive = true;
      produce().then((node) => {
        if (!alive) return;
        dom.replaceChildren();
        if (!node) { dom.textContent = t('Nothing to preview'); return; }
        dom.appendChild(node);
      }).catch((e) => { if (alive) { dom.textContent = e.message || String(e); dom.classList.add('error'); } });
      return { dom, destroy() { alive = false; } };
    },
  };
}

function errorNode(msg) {
  const d = document.createElement('div');
  d.className = 'hover-error';
  d.textContent = msg;
  return d;
}

/**
 * \ref{key} / \cite{key}: the compiled formula, theorem or bibliography entry
 * from the paper's PDF, else its source; no popup when the key is unknown.
 * The lookup happens before the tooltip exists, so nothing shows for an
 * unknown key (hovering never moves the caret or the selection).
 */
async function refTooltip(ctx, rk) {
  let r;
  try { r = await api.post('/api/paper/ref-preview', { repo: ctx.repo, root: ctx.root, kind: rk.kind, key: rk.key }); } catch { return null; }
  if (!r || !r.found) return null;
  return {
    pos: rk.from, end: rk.to, above: false,
    create() {
      const dom = document.createElement('div');
      dom.className = 'hover-bubble ref-preview';
      dom.dataset.refKey = rk.key;
      dom.dataset.refMode = r.pdf ? 'pdf' : 'source';
      const head = document.createElement('div');
      head.className = 'ref-preview-head';
      head.textContent = `${rk.kind === 'cite' ? t('Citation') : t('Reference')} ${rk.key}${r.number ? ` (${rk.kind === 'cite' ? `[${r.number}]` : r.number})` : ''}`;
      dom.appendChild(head);
      const showSource = () => {
        const cap = document.createElement('div');
        cap.className = 'ref-preview-src muted';
        cap.textContent = `${r.reason === 'not-in-pdf' ? t('Not in the compiled PDF yet; source') : r.reason === 'no-pdf' ? t('No compiled PDF; source') : t('Source')} · ${r.source.file}:${r.source.line}`;
        const pre = document.createElement('pre');
        pre.className = 'ref-preview-code';
        pre.textContent = r.source.text;
        dom.append(cap, pre);
      };
      let alive = true;
      if (r.pdf) {
        const wait = document.createElement('div');
        wait.className = 'muted';
        wait.textContent = t('Rendering…');
        dom.appendChild(wait);
        (async () => {
          const doc = await loadDocument(api.url('/api/paper/pdf', { repo: ctx.repo, root: ctx.root, v: r.pdf.version }));
          const scale = 2 * Math.min(2, window.devicePixelRatio || 1);
          const src = await renderRegion(doc, r.pdf.page, r.pdf, scale);
          if (!alive) return;
          const img = document.createElement('img');
          img.className = 'ref-preview-img';
          img.alt = rk.key;
          img.src = src;
          img.style.width = `${Math.min(620, r.pdf.w * 1.3)}px`;
          wait.replaceWith(img);
        })().catch(() => { if (alive) { wait.remove(); showSource(); } });
      } else showSource();
      return { dom, destroy() { alive = false; } };
    },
  };
}

/** TeX: formulas typeset with the paper's preamble; \includegraphics resolved like the paper. */
export function texHover(getCtx) {
  return hoverTooltip((view, pos) => {
    const ctx = getCtx();
    if (!ctx) return null;
    const text = view.state.doc.toString();
    const g = graphicAt(text, pos);
    if (g) {
      return asyncTooltip(g.from, g.to, async () => {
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
    if (rk) return refTooltip(ctx, rk);
    const m = mathAt(text, pos);
    if (!m) return null;
    return asyncTooltip(m.from, m.to, async () => {
      const r = await api.post('/api/paper/math-preview', { repo: ctx.repo, root: ctx.root || null, tex: m.tex, display: m.display });
      if (r.error) return errorNode(r.error);
      return croppedPdf(r.pdf);
    });
  }, { hideOnChange: true, hoverTime: 350 });
}

/** Markdown: math as in the preview (KaTeX); images resolved relative to the file. */
export function markdownHover(getCtx) {
  return hoverTooltip((view, pos) => {
    const ctx = getCtx();
    if (!ctx) return null;
    const text = view.state.doc.toString();
    const img = markdownImageAt(text, pos);
    if (img) {
      return asyncTooltip(img.from, img.to, async () => {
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
    return asyncTooltip(m.from, m.to, async () => {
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
  }, { hideOnChange: true, hoverTime: 300 });
}
