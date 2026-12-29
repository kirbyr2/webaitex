// Markdown → HTML for the Markdown preview, rendered directly from source.
//
// Every block element carries data-line / data-line-end (1-based source
// lines) so that notes, navigation and synchronised scrolling can map between
// the source and the rendered document. Raw HTML is escaped, never rendered.

import { replaceMath, displayBlock, displayOpenAt } from './math.js';
import { replaceProseRefs } from './texdisplay.js';
import { isDiagram, diagramView } from './diagramblock.js';
import { t } from './i18n.js';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function safeUrl(u) {
  const s = String(u || '').trim();
  if (/^(javascript|data|vbscript):/i.test(s.replace(/[\s\0]/g, ''))) return '';
  return s;
}

export function slug(text) {
  return String(text).toLowerCase().replace(/<[^>]+>/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-');
}

/** Inline Markdown: code, emphasis, links, images, autolinks, hard breaks. */
export function inline(src, ctx) {
  const tokens = [];
  const hold = (html) => { tokens.push(html); return `\u0000${tokens.length - 1}\u0000`; };
  let s = String(src);
  s = s.replace(/(`+)([\s\S]*?[^`])\1(?!`)/g, (_, _t, code) => hold(`<code>${esc(code.trim() === '' ? code : code.replace(/^ (.*) $/, '$1'))}</code>`));
  s = replaceMath(s, hold);
  s = replaceProseRefs(s, hold);
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!|~<>$])/g, (_, c) => hold(esc(c)));
  s = s.replace(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)/g, (_, alt, url, title) => {
    const src2 = ctx.resolveImage(safeUrl(url));
    return hold(src2 ? `<img src="${esc(src2)}" alt="${esc(alt)}"${title ? ` title="${esc(title)}"` : ''} data-src="${esc(url)}">` : esc(alt));
  });
  s = s.replace(/\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)/g, (_, text, url, title) => {
    const href = safeUrl(url);
    const ext = /^(https?:|mailto:)/i.test(href);
    return hold(`<a href="${esc(href)}"${ext ? ' target="_blank" rel="noopener noreferrer"' : ` data-href="${esc(href)}"`}${title ? ` title="${esc(title)}"` : ''}>${inline(text, ctx)}</a>`);
  });
  s = s.replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/g, (_, url) => hold(`<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`));
  s = esc(s);
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, (_, pre, url) => `${pre}${hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)}`);
  s = s.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '<strong>$2</strong>');
  s = s.replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/(^|[^_\w])_(?=\S)([^_]*?\S)_(?![_\w])/g, '$1<em>$2</em>');
  s = s.replace(/~~(?=\S)([\s\S]*?\S)~~/g, '<del>$1</del>');
  s = s.replace(/( {2,}|\\)\n/g, '<br>\n');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
}

const attrs = (a, b) => ` data-line="${a}" data-line-end="${b}"`;
const isBlank = (l) => /^\s*$/.test(l);
const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^`\s]*)?.*$/;
const HEADING = /^ {0,3}(#{1,6})(?:\s+(.*?))?(?:\s+#+)?\s*$/;
const HR = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const LIST = /^( {0,3})([-*+]|\d{1,9}[.)])(\s+|$)/;
const QUOTE = /^ {0,3}> ?/;
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;

/**
 * A pipe table starting at line i: a header row and a delimiter row, then its
 * body rows. Shared by the Markdown preview and chat replies. With `strict`
 * (chat, while streaming) the delimiter row must be complete: one cell per
 * header cell.
 */
export function tableAt(lines, i, { strict = false } = {}) {
  const l = lines[i];
  if (!l || !l.includes('|') || i + 1 >= lines.length || !TABLE_SEP.test(lines[i + 1]) || !lines[i + 1].includes('-')) return null;
  const head = splitRow(l);
  const seps = splitRow(lines[i + 1]);
  // Streaming: the delimiter row is complete once a line follows it.
  if (strict && (i + 2 >= lines.length || seps.length !== head.length || seps.some((c) => !/^:?-{1,}:?$/.test(c)))) return null;
  const align = seps.map((c) => (/^:-+:$/.test(c) ? 'center' : /-+:$/.test(c) ? 'right' : /^:-+/.test(c) ? 'left' : ''));
  let k = i + 2;
  const rows = [];
  while (k < lines.length && !isBlank(lines[k]) && lines[k].includes('|')) { rows.push({ cells: splitRow(lines[k]), index: k }); k += 1; }
  return { head, align, rows, next: k };
}

export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim());
}

/**
 * Render lines[from, to) whose first line is source line `base` (1-based).
 * Returns HTML. `ctx` provides resolveImage(url) and heading id bookkeeping.
 */
function blocks(lines, base, ctx) {
  const out = [];
  let i = 0;
  const lineNo = (k) => base + k;
  while (i < lines.length) {
    const l = lines[i];
    if (isBlank(l)) { i += 1; continue; }
    const fence = FENCE.exec(l);
    if (fence) {
      const start = i;
      const marker = fence[1];
      const buf = [];
      i += 1;
      while (i < lines.length && !new RegExp(`^ {0,3}${marker[0]}{${marker.length},}\\s*$`).test(lines[i])) { buf.push(lines[i]); i += 1; }
      const end = Math.min(i, lines.length - 1);
      i += 1;
      const lang = fence[2] ? ` data-lang="${esc(fence[2])}"` : '';
      const diagram = isDiagram(fence[2]) && buf.some((x) => x.trim()); // (drawn after its code, diagrams.js)
      out.push(`<pre${diagram ? ' class="diagram"' : ''}${attrs(lineNo(start), lineNo(end))}><code${lang}>${esc(buf.join('\n'))}</code>${diagram ? diagramView({ tools: true }) : ''}</pre>`);
      continue;
    }
    const dm = displayBlock(lines, i);
    if (dm) {
      out.push(`<div class="md-math"${attrs(lineNo(i), lineNo(dm.next - 1))}>${dm.html}</div>`);
      // Text after the closing continues as a new paragraph.
      if (dm.tail) { lines[dm.next - 1] = dm.tail; i = dm.next - 1; } else i = dm.next;
      continue;
    }
    const h = HEADING.exec(l);
    if (h) {
      const text = h[2] || '';
      let id = slug(text) || 'section';
      const n = ctx.ids.get(id) || 0;
      ctx.ids.set(id, n + 1);
      if (n) id = `${id}-${n}`;
      out.push(`<h${h[1].length} id="${esc(id)}"${attrs(lineNo(i), lineNo(i))}>${inline(text, ctx)}</h${h[1].length}>`);
      i += 1;
      continue;
    }
    if (HR.test(l)) { out.push(`<hr${attrs(lineNo(i), lineNo(i))}>`); i += 1; continue; }
    if (QUOTE.test(l)) {
      const start = i;
      const buf = [];
      while (i < lines.length && (QUOTE.test(lines[i]) || (!isBlank(lines[i]) && buf.length && !isBlank(buf[buf.length - 1]) && !LIST.test(lines[i]) && !FENCE.test(lines[i])))) {
        buf.push(lines[i].replace(QUOTE, ''));
        i += 1;
      }
      out.push(`<blockquote${attrs(lineNo(start), lineNo(i - 1))}>${blocks(buf, lineNo(start), ctx)}</blockquote>`);
      continue;
    }
    const li = LIST.exec(l);
    if (li) {
      const start = i;
      const ordered = /\d/.test(li[2]);
      const indent = li[1].length;
      const items = [];
      while (i < lines.length) {
        const m = LIST.exec(lines[i]);
        if (!m || m[1].length !== indent || /\d/.test(m[2]) !== ordered) break;
        const content = m[1].length + m[2].length + Math.max(1, Math.min(4, m[3].length || 1));
        const itemStart = i;
        const buf = [lines[i].slice(content)];
        i += 1;
        while (i < lines.length) {
          const cur = lines[i];
          if (isBlank(cur)) {
            const next = lines.slice(i + 1).find((x) => !isBlank(x));
            if (next !== undefined && /^\s*/.exec(next)[0].length >= content) { buf.push(''); i += 1; continue; }
            break;
          }
          const lead = /^\s*/.exec(cur)[0].length;
          const sub = LIST.exec(cur);
          if (sub && sub[1].length <= indent) break;
          if (lead >= content) { buf.push(cur.slice(content)); i += 1; continue; }
          if (sub || HEADING.test(cur) || FENCE.test(cur) || HR.test(cur) || QUOTE.test(cur)) break;
          buf.push(cur.trim()); // lazy continuation
          i += 1;
        }
        while (buf.length && isBlank(buf[buf.length - 1])) buf.pop();
        const task = /^\[([ xX])\]\s+/.exec(buf[0] || '');
        if (task) buf[0] = buf[0].slice(task[0].length);
        const tight = !buf.some(isBlank);
        let body = blocks(buf, lineNo(itemStart), ctx);
        if (tight) body = body.replace(/^<p([^>]*)>([\s\S]*?)<\/p>/, '<span class="li-text"$1>$2</span>');
        // A task's checkbox: read-only here; the Markdown tab enables it in a writable file (MarkdownTab toggleTask).
        const box = task ? `<input type="checkbox" class="md-task" disabled title="${esc(t('Read-only'))}"${task[1].trim() ? ' checked' : ''}> ` : '';
        items.push(`<li${attrs(lineNo(itemStart), lineNo(itemStart + buf.length - 1))}>${box}${body}</li>`);
        while (i < lines.length && isBlank(lines[i]) && (() => { const n = lines.slice(i + 1).find((x) => !isBlank(x)); const nm = n && LIST.exec(n); return nm && nm[1].length === indent && /\d/.test(nm[2]) === ordered; })()) i += 1;
      }
      const startNum = ordered ? parseInt(li[2], 10) : 1;
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}${ordered && startNum !== 1 ? ` start="${startNum}"` : ''}${attrs(lineNo(start), lineNo(i - 1))}>${items.join('')}</${tag}>`);
      continue;
    }
    if (/^( {4}|\t)/.test(l)) {
      const start = i;
      const buf = [];
      while (i < lines.length && (/^( {4}|\t)/.test(lines[i]) || isBlank(lines[i]))) { buf.push(lines[i].replace(/^( {4}|\t)/, '')); i += 1; }
      while (buf.length && isBlank(buf[buf.length - 1])) { buf.pop(); }
      out.push(`<pre${attrs(lineNo(start), lineNo(start + buf.length - 1))}><code>${esc(buf.join('\n'))}</code></pre>`);
      continue;
    }
    const tbl = tableAt(lines, i);
    if (tbl) {
      const start = i;
      const { head, align } = tbl;
      const rows = tbl.rows.map((r) => ({ cells: r.cells, line: lineNo(r.index) }));
      i = tbl.next;
      const cell = (tag, c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ''}>${inline(c, ctx)}</${tag}>`;
      out.push(`<table${attrs(lineNo(start), lineNo(i - 1))}><thead><tr${attrs(lineNo(start), lineNo(start))}>${head.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>${rows.map((r) => `<tr${attrs(r.line, r.line)}>${head.map((_, k) => cell('td', r.cells[k] || '', k)).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    // Paragraph (or setext heading).
    const start = i;
    const buf = [];
    while (i < lines.length && !isBlank(lines[i])) {
      const cur = lines[i];
      // Bullets and lists starting at 1 interrupt a paragraph (CommonMark).
      if (buf.length && (FENCE.test(cur) || HEADING.test(cur) || QUOTE.test(cur) || HR.test(cur) || (LIST.test(cur) && (!/^\s*\d/.test(cur) || /^\s*1[.)]/.test(cur))))) break;
      if (buf.length && /^ {0,3}(=+|-+)\s*$/.test(cur)) {
        const level = cur.trim()[0] === '=' ? 1 : 2;
        const text = buf.join('\n');
        let id = slug(text) || 'section';
        const n = ctx.ids.get(id) || 0;
        ctx.ids.set(id, n + 1);
        if (n) id = `${id}-${n}`;
        out.push(`<h${level} id="${esc(id)}"${attrs(lineNo(start), lineNo(i))}>${inline(text, ctx)}</h${level}>`);
        buf.length = 0;
        i += 1;
        break;
      }
      // A display formula interrupts the paragraph, also when it opens after text on the line.
      if (buf.length && displayBlock(lines, i)) break;
      const at = displayOpenAt(lines, i);
      if (at > 0) { buf.push(cur.slice(0, at).replace(/^ {1,3}/, '')); lines[i] = cur.slice(at); break; }
      buf.push(cur.replace(/^ {1,3}/, ''));
      i += 1;
    }
    if (buf.length) out.push(`<p${attrs(lineNo(start), lineNo(start + buf.length - 1))}>${inline(buf.join('\n'), ctx)}</p>`);
  }
  return out.join('\n');
}

/**
 * Render a Markdown document. `resolveImage(url)` maps an image URL (relative
 * to the Markdown file) to a URL the browser can load.
 */
export function renderMarkdownDocument(text, { resolveImage = (u) => u } = {}) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  return blocks(lines, 1, { resolveImage, ids: new Map() });
}

/** Resolve a path relative to the directory of `file` (both repository-relative). */
export function resolveRelative(file, rel) {
  const parts = file.split('/').slice(0, -1);
  for (const seg of rel.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (parts.length) parts.pop(); else return null; } else parts.push(seg);
  }
  return parts.join('/');
}

/**
 * The change ticking or unticking the task on (1-based) line `line`: its
 * "[ ]" becomes "[x]", "[x]" or "[X]" becomes "[ ]"; nothing else changes.
 */
export function toggleTaskAt(src, line) {
  let from = 0;
  for (let n = 1; n < line; n += 1) {
    const i = src.indexOf('\n', from);
    if (i < 0) return null;
    from = i + 1;
  }
  const end = src.indexOf('\n', from);
  const text = src.slice(from, end < 0 ? src.length : end);
  const m = /^(\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]/.exec(text);
  if (!m) return null;
  const at = from + m[1].length + 1;
  return { from: at, to: at + 1, insert: m[2] === ' ' ? 'x' : ' ' };
}
