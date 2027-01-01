// TeX math in Markdown (agent replies and the Markdown preview), typeset with
// KaTeX. Code spans are handled by the callers before math is looked for;
// an unclosed formula stays as source text (e.g. while a reply streams).
// What KaTeX gets is prepared for display by texdisplay.js (the paper's
// macros, package and layout commands, numbers and reference links); the
// source rides along in data-tex, so copying and quoting give it unchanged.
import katex from 'katex';
import { DRAWN, drawnAt, diagramSource } from './diagramblock.js';
import { texContext, prepareTex, missingMacros, TRUST } from './texdisplay.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const cache = new Map();
const CACHE_MAX = 3000;

/** HTML for one formula; the original source rides along for copying. */
export function renderTex(tex, display, source = null) {
  const ctx = texContext();
  const prepared = prepareTex(tex, display, ctx);
  // The tables' versions are part of the key: a build or a macro edit invalidates exactly what changed.
  const key = `${display ? 'D' : 'I'}${ctx.key}\u0001${prepared}`;
  let html = cache.get(key);
  if (html === undefined) {
    missingMacros(ctx, prepared);
    try {
      html = katex.renderToString(prepared, { displayMode: display, throwOnError: false, strict: 'ignore', trust: TRUST, output: 'htmlAndMathml', maxExpand: 500, macros: { ...ctx.macros } });
    } catch {
      html = null;
    }
    if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, html);
  }
  const src = esc(source == null ? tex : source);
  if (html == null) return `<code class="math-error" data-tex="${src}">${src}</code>`;
  return display ? `<div class="math math-display" data-tex="${src}">${html}</div>` : `<span class="math math-inline" data-tex="${src}">${html}</span>`;
}

/**
 * Replace inline formulas in raw (unescaped) text: $…$, \(…\), and one-line
 * $$…$$ / \[…\]. `hold(html)` stores rendered HTML and returns a placeholder.
 * Dollar rules follow Pandoc: no space just inside the dollars, and a closing
 * dollar not followed by a digit, so "$5 and $10" stays text.
 */
export function replaceMath(s, hold) {
  let out = '';
  let i = 0;
  const n = s.length;
  while (i < n) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '$') { out += '\\$'; i += 2; continue; }
    if (c === '\\' && (s[i + 1] === '(' || s[i + 1] === '[')) {
      const close = s[i + 1] === '(' ? '\\)' : '\\]';
      const e = s.indexOf(close, i + 2);
      if (e > i + 2) {
        const src = s.slice(i, e + 2);
        out += hold(renderTex(s.slice(i + 2, e), s[i + 1] === '[', src));
        i = e + 2;
        continue;
      }
    }
    if (c === '$') {
      if (s[i + 1] === '$') {
        const e = s.indexOf('$$', i + 2);
        if (e > i + 2) {
          out += hold(renderTex(s.slice(i + 2, e), true, s.slice(i, e + 2)));
          i = e + 2;
          continue;
        }
        out += '$$';
        i += 2;
        continue;
      }
      if (s[i + 1] && !/\s/.test(s[i + 1])) {
        let j = i + 1;
        let found = -1;
        while (j < n) {
          if (s[j] === '\\') { j += 2; continue; }
          if (s[j] === '$') { found = j; break; }
          j += 1;
        }
        if (found > i + 1 && !/\s/.test(s[found - 1]) && !/\d/.test(s[found + 1] || '')) {
          out += hold(renderTex(s.slice(i + 1, found), false, s.slice(i, found + 1)));
          i = found + 1;
          continue;
        }
      }
    }
    out += c;
    i += 1;
  }
  return out;
}

/** A line of plain text with its formulas typeset (the navigation rail's entries): HTML. */
export function mathLine(s) {
  const held = [];
  const out = replaceMath(String(s), (html) => { held.push(html); return `\u0000${held.length - 1}\u0000`; });
  return esc(out).replace(/\u0000(\d+)\u0000/g, (_, k) => held[k]);
}

/**
 * A display block starting at lines[i] ($$ or \[ on its own or opening a
 * line, or \begin{equation|align|…}): { html, next, tail } or null when it is
 * not closed (it then stays as text). It may hold empty lines (they don't
 * reach KaTeX); tail: text after the closing on its last line, which the
 * caller renders as a new paragraph (lines[next - 1] = tail).
 */
const ENVS = 'equation|align|gather|multline|alignat|flalign|eqnarray|displaymath|subequations|numcases|subnumcases|empheq|IEEEeqnarray|IEEEeqnarraybox';
const ENV_RE = new RegExp(String.raw`^\s*\\begin\{(${ENVS})(\*?)\}`);
export function displayBlock(lines, i) {
  const first = lines[i];
  const t = first.trim();
  let open; let close;
  const env = ENV_RE.exec(first);
  if (t.startsWith('$$')) { open = '$$'; close = '$$'; }
  else if (t.startsWith('\\[')) { open = '\\['; close = '\\]'; }
  else if (env) { open = ''; close = `\\end{${env[1]}${env[2]}}`; }
  else return null;
  const rest = open ? t.slice(open.length) : t;
  const at = rest.indexOf(close);
  if (at >= 0) {
    // Single line: only a block when nothing follows the closing delimiter (else inline, as before).
    if (rest.slice(at + close.length).trim()) return null;
    const body = open ? rest.slice(0, at) : rest.slice(0, at + close.length);
    return { html: renderTex(body, true, t), next: i + 1, tail: '' };
  }
  const buf = [rest];
  for (let k = i + 1; k < lines.length; k += 1) {
    const l = lines[k];
    const e = l.indexOf(close);
    if (e >= 0) {
      buf.push(open ? l.slice(0, e) : l.slice(0, e + close.length));
      const src = [...lines.slice(i, k), l.slice(0, e + close.length)].join('\n');
      const body = buf.filter((x) => x.trim()).join('\n');
      return { html: renderTex(body, true, src.trim()), next: k + 1, tail: l.slice(e + close.length).trim() };
    }
    buf.push(l);
  }
  return null; // unclosed: shown as source
}

const OPEN_RE = new RegExp(String.raw`\$\$|\\\[|\\begin\{(?:${ENVS})\*?\}`, 'g');
/**
 * Where a display formula opens after other text on lines[i] and closes on a
 * later line: its offset in the line (the caller splits the line there), or
 * -1. Code spans don't count; an opening closed on the same line stays inline.
 */
export function displayOpenAt(lines, i) {
  const l = lines[i];
  if (!l || (!l.includes('$$') && !l.includes('\\[') && !l.includes('\\begin'))) return -1;
  const masked = l.replace(/`[^`]*`/g, (m) => ' '.repeat(m.length));
  OPEN_RE.lastIndex = 0;
  for (let m = OPEN_RE.exec(masked); m; m = OPEN_RE.exec(masked)) {
    const p = m.index;
    if (masked[p - 1] === '\\') continue; // \\[2pt] is a line break, \$$ an escaped dollar
    const close = m[0] === '$$' ? '$$' : m[0] === '\\[' ? '\\]' : `\\end{${m[0].slice(7, -1)}}`;
    const end = masked.indexOf(close, p + m[0].length);
    if (end >= 0) { OPEN_RE.lastIndex = end + close.length; continue; }
    if (!l.slice(0, p).trim()) return -1; // at the start: displayBlock's
    return displayBlock([l.slice(p), ...lines.slice(i + 1)], 0) ? p : -1;
  }
  return -1;
}

/** Copy handler: a selection that includes typeset math copies its TeX source. */
export function copyMathSource(e) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const frag = sel.getRangeAt(0).cloneContents();
  // A folded quote copies its full original text (the hidden lines too).
  const folded = [...frag.querySelectorAll('.quote-fold:not(.expanded)')];
  const at = sel.getRangeAt(0).commonAncestorContainer;
  const link = (at.nodeType === 1 ? at : at.parentElement)?.closest('a.file-ref[data-tex]');
  // A file link shown by its name (update37): all of it selected copies the link.
  if (link && sel.toString().trim() === link.textContent) { e.clipboardData.setData('text/plain', link.dataset.tex); e.preventDefault(); return; }
  // A drawn diagram copies its source, whole.
  const drawnIn = drawnAt(at);
  if (drawnIn) { e.clipboardData.setData('text/plain', diagramSource(drawnIn)); e.preventDefault(); return; }
  // (Times and dates in the chat are no part of the text.)
  for (const el of frag.querySelectorAll('diagram-view, .msg-time, .chat-day')) el.remove();
  // An explanation cut to its line copies whole, without its buttons (update46).
  const notes = [...frag.querySelectorAll('.mark-note, .mark-piece')];
  for (const el of frag.querySelectorAll('.mark-more, .mark-less')) el.remove();
  for (const el of notes) el.classList.remove('off', 'cut');
  const drawn = [...frag.querySelectorAll(DRAWN)];
  for (const el of drawn) el.classList.remove('drawn');
  if (!frag.querySelector('.math, .katex, .tex-refs, .file-ref[data-tex]') && !folded.length && !drawn.length && !notes.length) return;
  if (folded.length) {
    for (const q of folded) q.replaceWith(document.createTextNode(`${q.getAttribute('data-quote-src') || q.textContent}\n`));
    for (const m of frag.querySelectorAll('[data-tex]')) m.replaceWith(document.createTextNode(m.getAttribute('data-tex')));
    const box = document.createElement('div');
    box.appendChild(frag);
    box.style.cssText = 'position:fixed;left:-9999px;white-space:pre-wrap';
    document.body.appendChild(box);
    const out = box.innerText;
    box.remove();
    e.clipboardData.setData('text/plain', out);
    e.preventDefault();
    return;
  }
  // A selection inside one formula copies the whole formula's source.
  const anc = sel.getRangeAt(0).commonAncestorContainer;
  const host = (anc.nodeType === 1 ? anc : anc.parentElement)?.closest('[data-tex]');
  let text;
  if (host) text = host.getAttribute('data-tex');
  else {
    for (const m of frag.querySelectorAll('[data-tex]')) m.replaceWith(document.createTextNode(m.getAttribute('data-tex')));
    for (const k of frag.querySelectorAll('.katex')) k.replaceWith(document.createTextNode(k.querySelector('annotation')?.textContent || k.textContent));
    const div = document.createElement('div');
    div.appendChild(frag);
    div.style.cssText = 'position:fixed;left:-9999px;white-space:pre-wrap';
    document.body.appendChild(div);
    text = div.innerText;
    div.remove();
  }
  e.clipboardData.setData('text/plain', text);
  e.preventDefault();
}
