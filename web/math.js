// TeX math in Markdown (agent replies and the Markdown preview), typeset with
// KaTeX. Code spans are handled by the callers before math is looked for;
// an unclosed formula stays as source text (e.g. while a reply streams).
import katex from 'katex';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const cache = new Map();

/** HTML for one formula; the original source rides along for copying. */
export function renderTex(tex, display, source = null) {
  const key = `${display ? 'D' : 'I'}${tex}`;
  let html = cache.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: 'ignore', trust: false, output: 'htmlAndMathml', maxExpand: 500 });
    } catch {
      html = null;
    }
    if (cache.size > 500) cache.clear();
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

/**
 * A display block starting at lines[i] ($$ or \[ on its own or opening a
 * line, or \begin{equation|align|…}): { html, next } or null when it is not
 * closed (it then stays as text).
 */
const ENV_RE = /^\s*\\begin\{(equation|align|gather|multline|alignat|flalign|eqnarray|displaymath)(\*?)\}/;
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
    // Single line: only a block when nothing follows the closing delimiter.
    if (rest.slice(at + close.length).trim()) return null;
    const body = open ? rest.slice(0, at) : rest.slice(0, at + close.length);
    return { html: renderTex(body, true, t), next: i + 1 };
  }
  const buf = [rest];
  for (let k = i + 1; k < lines.length; k += 1) {
    const l = lines[k];
    const e = l.indexOf(close);
    if (e >= 0) {
      if (l.slice(e + close.length).trim()) return null;
      buf.push(open ? l.slice(0, e) : l.slice(0, e + close.length));
      const src = lines.slice(i, k + 1).join('\n');
      return { html: renderTex(buf.join('\n'), true, src.trim()), next: k + 1 };
    }
    if (!open && /^\s*$/.test(l)) return null;
    buf.push(l);
  }
  return null; // unclosed: shown as source
}

/** Copy handler: a selection that includes typeset math copies its TeX source. */
export function copyMathSource(e) {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const frag = sel.getRangeAt(0).cloneContents();
  // A folded quote copies its full original text (the hidden lines too).
  const folded = [...frag.querySelectorAll('.quote-fold:not(.expanded)')];
  if (!frag.querySelector('.math, .katex') && !folded.length) return;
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
