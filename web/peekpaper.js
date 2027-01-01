// The excerpts of hover previews that come from files, and what scrolling
// them shows (update42): a region of a paper's PDF with the PDF around it,
// lines of a file with the whole file, a Markdown file.
import { api } from './api.js';
import { fileParams } from './doccache.js';
import { preWidth, textReading } from './peekread.js';
import { renderMarkdownDocument, resolveRelative } from './mdrender.js';

const K = 1.3; // CSS px per point

/** A region { page, x, y, w, h, version } of a paper's PDF: { node, reading(peek) }. */
export async function regionPart(repo, root, pdf, { width = 620, alt = '', className = '' } = {}) {
  const [{ loadDocument, renderRegion }, { pdfReading, pageCorner }] = await Promise.all([import('./pdf/pdf.js'), import('./pdf/peekpdf.js')]);
  const doc = await loadDocument(api.url('/api/paper/pdf', { repo, root, v: pdf.version }));
  const node = new Image();
  node.alt = alt;
  node.className = `peek-region ${className}`;
  node.src = await renderRegion(doc, pdf.page, pdf, 2 * Math.min(2, window.devicePixelRatio || 1));
  const w = Math.min(width, pdf.w * K);
  node.style.width = `${w}px`;
  return { node, reading: (peek) => pdfReading(doc, { page: pdf.page, x: pdf.x, y: pdf.y, scale: w / pdf.w, mark: pdf, label: numberWhenRead(peek, pageCorner) }) };
}
/** The corner's page number, from the first scroll on (these excerpts have none). */
export const numberWhenRead = (peek, pageCorner) => { let say = null; return (n) => { if (!say) say = pageCorner(peek.el); say(n); }; };

/** A page of a PDF file, whole: { node, reading(peek) }. */
export async function pagePart(doc, page, width) {
  const [{ renderRegion }, { pdfReading, pageCorner }] = await Promise.all([import('./pdf/pdf.js'), import('./pdf/peekpdf.js')]);
  const n = Math.min(Math.max(1, page), doc.numPages);
  const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
  const w = Math.min(width, vp.width);
  const node = new Image();
  node.alt = '';
  node.className = 'peek-region';
  node.src = await renderRegion(doc, n, { x: 0, y: 0, w: vp.width, h: vp.height }, (w / vp.width) * Math.min(2, window.devicePixelRatio || 1));
  node.style.width = `${w}px`;
  return { node, reading: (peek) => pdfReading(doc, { page: n, scale: w / vp.width, label: numberWhenRead(peek, pageCorner) }) };
}

export const fileText = async (repo, file) => String((await api.get('/api/repo/file', fileParams(repo, file))).text || '');

/** Lines of a text: { node: a <pre> of `count` lines from `line`, reading }. mark: [first, last]. */
export function linesPart(text, line, count, { mark = null, className = '' } = {}) {
  const lines = text.split('\n');
  const node = document.createElement('pre');
  node.className = className;
  node.textContent = lines.slice(line - 1, line - 1 + count).join('\n');
  node.style.setProperty('--chars', preWidth(lines, line, line + count));
  return { node, wide: true, reading: () => textReading(text, { line, mark, pre: node }) };
}
/** The source the server found for a place: { file, line, begin, text }; the whole file when it can be read. */
export async function sourcePart(repo, source, { className = '' } = {}) {
  const count = source.text.split('\n').length;
  const from = source.begin || source.line;
  const text = await fileText(repo, source.file).catch(() => null);
  if (text != null && text.split('\n').slice(from - 1, from - 1 + count).join('\n') === source.text) return linesPart(text, from, count, { mark: source.begin && !source.env && source.begin !== source.line ? [source.line, source.line] : [from, from + count - 1], className });
  const node = document.createElement('pre');
  node.className = className;
  node.textContent = source.text;
  return { node, wide: true, reading: null };
}

// ---- Markdown

/** A copy of rendered Markdown (or HTML) for a preview: nothing in it is found by its id. */
export function quietCopy(from, drop = null) {
  const el = from.cloneNode(true);
  if (drop) for (const n of el.querySelectorAll(drop)) n.remove();
  return el;
}
export const dropIds = (el) => { for (const n of el.querySelectorAll('[id]')) n.removeAttribute('id'); };
/** The end of what a preview of a heading shows at first: a few blocks. */
export function fewBlocks(target) {
  let last = target; let size = (target.textContent || '').length;
  for (let k = 1; k < 6 && size < 700 && last.nextElementSibling; k += 1) { last = last.nextElementSibling; size += (last.textContent || '').length; }
  return last;
}

/** A Markdown file at a line (to endLine) or a heading's anchor: { whole: what wholeReading takes }. */
export function markdownPart(repo, file, text, { line = null, endLine = null, anchor = null, count = 14 }) {
  const el = document.createElement('div');
  el.className = 'md';
  el.innerHTML = renderMarkdownDocument(text, { resolveImage: (u) => { const p = /^(?:[a-z][\w+.-]*:|\/\/|#)/i.test(u) ? null : resolveRelative(file, u); return p ? api.rawUrl({ repo, path: p }) : u; } });
  const spans = (n, l) => Number(n.dataset.line) <= l && Number(n.dataset.lineEnd) >= l;
  const heading = anchor && el.querySelector(`[id="${CSS.escape(anchor)}"]`);
  dropIds(el);
  const blocks = [...el.querySelectorAll('[data-line]')];
  let target = heading || null; let marks = target ? [target] : [];
  let from = line;
  if (target && target.closest('[data-line]')) from = Number(target.closest('[data-line]').dataset.line);
  if (!target && line) {
    target = blocks.filter((n) => spans(n, line)).pop() || blocks.find((n) => Number(n.dataset.line) >= line) || blocks[blocks.length - 1];
    const last = endLine || line;
    marks = !target ? [] : [target, ...blocks.filter((n) => Number(n.dataset.line) > line && Number(n.dataset.line) <= last && !target.contains(n))];
    marks = marks.filter((n) => !marks.some((m) => m !== n && m.contains(n)));
    // A line within a long block (code, a paragraph): that part of it.
    const a = target && Number(target.dataset.line); const b = target && Number(target.dataset.lineEnd);
    if (target && line > a && b > a) {
      const fence = target.matches('pre') || target.querySelector(':scope > pre') ? 1 : 0;
      const n = b - a + 1 - 2 * fence;
      const p = (l) => Math.max(0, Math.min(1, (l - a - fence) / n));
      const box = document.createElement('div');
      box.className = 'peek-box';
      Object.assign(box.style, { left: 0, right: 0, top: `${p(line) * 100}%`, height: `${(p(Math.min(last, b) + 1) - p(line)) * 100}%` });
      if (!target.matches('tr, tbody, table')) { target.style.position = 'relative'; target.append(box); marks = marks.filter((m) => m !== target); target = box; }
    }
  }
  const until = from ? blocks.filter((n) => Number(n.dataset.line) <= from + count - 1).pop() || null : blocks.filter((n) => Number(n.dataset.line) <= count).pop() || null;
  return { whole: { el, target, until, marks } };
}

/** An HTML file's text, as its excerpt shows it, from line `line` on: { whole }. */
export function htmlTextPart(text, line, { count = 14, mark = false } = {}) {
  const lines = text.split('\n');
  const say = (from, to) => {
    const doc = new DOMParser().parseFromString(lines.slice(from, to).join('\n'), 'text/html');
    for (const n of doc.querySelectorAll('script, style, title')) n.remove();
    const d = document.createElement('div');
    d.style.whiteSpace = 'pre-line';
    d.textContent = (doc.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim();
    return d;
  };
  const el = document.createElement('div');
  const at = say(line - 1, line - 1 + count);
  el.append(say(0, line - 1), at, say(line - 1 + count, lines.length));
  return { whole: { el, target: at, until: at, marks: mark ? [at] : [] } };
}
