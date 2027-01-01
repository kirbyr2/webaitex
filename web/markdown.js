// Minimal, safe Markdown to HTML for assistant messages, with TeX math
// ($…$, \\(…\\), $$…$$, \\[…\\]) typeset by KaTeX. Code stays literal.
// Pipe tables use the Markdown preview's recognition (mdrender.js); labeled
// links to files (relative or absolute paths, :line, #L12, #anchor) and bare
// paths of the repository become workbench links handled by filerefs.js.
import { replaceMath, displayBlock, displayOpenAt } from './math.js';
import { replaceProseRefs, forNote } from './texdisplay.js';
import { noteSource } from '../shared/message.js';
import { compactLabel } from '../shared/fileref.js';
import { parseReplyRef, shortReplyLabel } from '../shared/replyref.js';
import { replyGone } from './replystatus.js';
import { tableAt } from './mdrender.js';
import { isDiagram, diagramView, TOGGLE } from './diagramblock.js';
import { quotingLinks, splitLabel } from './marklinks.js';
import { t } from './i18n.js';

const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// A file path: absolute or relative, with an extension and an optional
// :line[:col][-end] or #L12[C3][-L20] suffix.
const PATH = String.raw`(?:\.{1,2}\/|\/)?(?:[\w.@+~-]+\/)*[\w@+~-][\w.@+~-]*\.[A-Za-z][A-Za-z0-9]{0,7}(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:C\d+)?(?:-L?\d+)?)?`;
const PATH_ONLY = new RegExp(`^${PATH}$`);
const BARE_PATH = new RegExp(`(^|[\\s(\\[{"'“‘,;])(${PATH})(?=$|[\\s)\\]}"'”’,;:!?]|\\.(?:\\s|$))`, 'g');
let roots = []; // the repository and the chat's folder while a reply renders

/**
 * Whether a bare path is a reference worth linking: an absolute path inside
 * the repository (or the chat's folder), or a relative path with a folder or a
 * line number. Labeled links are always links (an unresolvable one says so on click).
 */
function linkablePath(p) {
  const file = p.replace(/(?::\d+(?::\d+)?(?:-\d+)?|#L\d+(?:C\d+)?(?:-L?\d+)?)$/, '');
  if (file.startsWith('/')) return roots.some((r) => r && file.startsWith(`${r.replace(/\/$/, '')}/`));
  return file.includes('/') || file !== p;
}

// A link to an agent reply, as a Note's first line has it (update39); its label may hold code or a formula (a conversation's title).
const CODE = /`([^`\n]+)`/g;
const CODE_OR_REPLY = /`([^`\n]+)`|\[((?:\\[[\]\\]|[^\]\n])+)\]\(<?((?:codex|claude|antigravity)\/[^\s<>()]+)>?\)/g;
/** Its label, shortened when long; copying and quoting give the whole link (data-tex). */
function replyLink(src, label, target, ref) {
  const gone = replyGone(ref.base);
  return `<a href="#" class="file-ref reply-link${gone ? ' gone' : ''}" data-reply-link="${esc(target)}" data-label="${esc(label)}" data-tex="${esc(src)}" aria-label="${esc(label)}"${gone ? ` aria-disabled="true" title="${esc(t('This reply can no longer be found'))}"` : ''}>${esc(shortReplyLabel(label))}</a>`;
}

// Links that quote words of the document (update46, marklinks.js) are taken
// out of a text before anything in it is read, whatever their label and words
// hold, and come back in the line they stand on.
let quoting = null; // their list, while a text that has any renders
const QUOTING = /\u0001(\d+)\u0001/g;
/** A text as it was written, its links with it (what copying a table or a quote gives). */
const written = (s) => (quoting ? s.replace(QUOTING, (_, i) => quoting[Number(i)].src) : s);
/**
 * Such a link: what it leads to, then its explanation in pieces (a word, a
 * formula), so that the chat can show as many as fit on a line
 * (marknotes.js); all of them stay in the text.
 */
function quotingLink({ label, target, words, src, k }) {
  const { link, colon, note } = splitLabel(label);
  if (/^(?:javascript|data):/i.test(target)) return esc(src);
  const inner = (x) => inline(x, true);
  if (k == null) return `<a href="${esc(target)}" target="_blank" rel="noopener noreferrer">${inLink(inner(label).html)}</a>`;
  const short = compactLabel(label.replace(/^`(.*)`$/, '$1').replace(/\\([[\]\\])/g, '$1'), target); // (the path and its lines as the label: the file's name, as in other links)
  const a = `<a href="#" class="file-ref" data-file-ref="${esc(target)}" data-words="${esc(words)}" data-mark="${k}" data-label="${esc(label)}"${short ? ` data-tex="${esc(src)}" aria-label="${esc(label)}"` : ''}>${short ? esc(short) : inLink(inner(link).html)}</a>`;
  if (!note) return a;
  return `${a}<span class="mark-note" data-note="${k}" data-src="${esc(src)}">${colon === '：' ? '：' : ': '}${inner(note).pieces}<span class="mark-more" role="button" tabindex="0" data-ui data-mark-more title="${esc(t('Show all'))}" aria-label="${esc(t('Show all'))}" hidden>…</span><span class="mark-less" data-ui hidden> <button type="button" class="link-btn" data-mark-less>${esc(t('Show less'))}</button> <button type="button" class="link-btn" data-mark-ask>${esc(t('Ask a follow-up'))}</button></span></span>`;
}

/** A link's label: what would be a link of its own in it (a path, a theorem's number) isn't one. */
const inLink = (html) => html.replace(/<a\b[^>]*>/g, '<span>').replace(/<\/a>/g, '</span>');

const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}]/u;
/** HTML with placeholders, cut into pieces that stay whole: words with their formulas and punctuation. */
function inPieces(out, tokens) {
  let html = '';
  let piece = '';
  const end = () => { if (piece) html += `<span class="mark-piece">${piece}</span>`; piece = ''; };
  for (const m of out.matchAll(/(<[^>]+>)|\u0000(\d+)\u0000|(\s+)|(&[a-z]+;|[^\s<\u0000&])/gu)) {
    if (m[1]) { end(); html += m[1]; } else if (m[2]) {
      const block = tokens[Number(m[2])].replace(/^<div class="math math-display"([\s\S]*)<\/div>$/, '<span class="math math-display"$1</span>');
      if (block !== tokens[Number(m[2])]) { if (piece === ' ') { html += ' '; piece = ''; } end(); html += `<span class="mark-piece block">${block}</span>`; } else piece += block;
    } else if (m[3]) { end(); piece = ' '; } else {
      if (CJK.test(m[4]) && piece !== ' ') end();
      piece += m[4];
    }
  }
  end();
  return html;
}

function inline(src, parts = false) {
  const tokens = [];
  const hold = (html) => { tokens.push(html); return `\u0000${tokens.length - 1}\u0000`; };
  const whole = (x) => x.replace(/\u0000(\d+)\u0000/g, (_, i) => tokens[Number(i)]);
  const fileLink = (target, labelHtml) => hold(`<a href="#" class="file-ref" data-file-ref="${target}">${inLink(whole(labelHtml))}</a>`);
  // A code span holding just a path links the path (keeping the code style).
  const codeSpan = (_, c) => (PATH_ONLY.test(c.trim()) && linkablePath(c.trim()) ? fileLink(esc(c.trim()), `<code>${esc(c)}</code>`) : hold(`<code>${esc(c)}</code>`));
  if (quoting && !parts) src = String(src).replace(QUOTING, (_, i) => hold(quotingLink(quoting[Number(i)])));
  let s = String(src).replace(CODE_OR_REPLY, (m, c, l, target) => {
    if (c != null) return codeSpan(m, c);
    const ref = parseReplyRef(target);
    return ref ? hold(replyLink(m, l.replace(/\\([[\]\\])/g, '$1'), target, ref)) : m.replace(CODE, codeSpan);
  });
  s = replaceMath(s, hold);
  // \ref, \eqref, \cite… in prose: the paper's numbers as links (display only, update35).
  s = replaceProseRefs(s, hold);
  let out = esc(s);
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<em>$2</em>');
  // A Markdown image in a reply is not displayed: it becomes a link to the image (a file link inside the project).
  out = out.replace(/!\[([^\]\n]*)\]\((?:&lt;)?([^)\s]+?)(?:&gt;)?\)/g, (m, alt, target) => {
    if (/^https?:\/\//i.test(target)) return hold(`<a href="${target}" target="_blank" rel="noopener noreferrer">${alt ? inLink(whole(alt)) : target}</a>`);
    if (/^(?:javascript|data|mailto):/i.test(target)) return m;
    return fileLink(target, alt || target);
  });
  out = out.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) => hold(`<a href="${url}" target="_blank" rel="noopener noreferrer">${inLink(whole(label))}</a>`));
  // A file of the repository: [label](path), [label](/abs/path:12), [label](path#L12), [label](doc.md#anchor).
  // The angle-bracket form holds spaces and parentheses: [my file.tex](<papers/my file.tex>). Labels may escape brackets.
  const label = (l) => l.replace(/\\([[\]\\])/g, '$1');
  // A label that is the path with its line or page shows the file name only; copying and quoting give the whole link (data-tex).
  const labeled = (m, l, target) => {
    const code = /^\u0000(\d+)\u0000$/.exec(l); // `path:12` as the label
    const inCode = code && /<code>([^<]*)<\/code>/.exec(tokens[Number(code[1])]);
    const text = unesc(inCode ? inCode[1] : label(l));
    const short = !code || inCode ? compactLabel(text, unesc(target)) : null;
    if (!short) return fileLink(target, label(l));
    const src = inCode ? `[\`${text}\`](<${unesc(target)}>)` : unesc(m);
    return hold(`<a href="#" class="file-ref" data-file-ref="${target}" data-tex="${esc(src)}" aria-label="${esc(text)}">${inCode ? `<code>${esc(short)}</code>` : esc(short)}</a>`);
  };
  out = out.replace(/\[((?:\\[[\]\\]|[^\]\n])+)\]\(&lt;((?!https?:|mailto:|javascript:|data:|#)[^\n]+?)&gt;\)/g, labeled);
  out = out.replace(/\[((?:\\[[\]\\]|[^\]\n])+)\]\((?:&lt;)?((?!https?:|mailto:|javascript:|data:|#)[^)\s]+?)(?:&gt;)?\)/g, labeled);
  // Bare paths in the text: /abs/repo/file.md:12, dir/file.tex, main.tex:40.
  out = out.replace(BARE_PATH, (m, pre, p) => (linkablePath(p) ? `${pre}${fileLink(p, p)}` : m));
  if (parts) out = out.replace(/\\([[\]\\])/g, '$1');
  return parts ? { html: whole(out).replace(/<div class="math math-display"([\s\S]*?)<\/div>/g, '<span class="math math-display"$1</span>'), pieces: inPieces(out, tokens) } : whole(out);
}

const COPY_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/></svg>';
const EXPAND_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h6v6"/><path d="M10 20H4v-6"/><path d="M20 4l-7 7"/><path d="M4 20l7-7"/></svg>';
const WRAP_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18M3 12h15a3 3 0 0 1 0 6h-4"/><path d="m16 16-2 2 2 2"/><path d="M3 18h7"/></svg>';

/** The text a code block's copy button copies: its body, without fences or language tag. */
export function codeBlockText(pre) {
  const code = pre && pre.querySelector('code');
  return code ? code.textContent : '';
}

// ---------------------------------------------------------------------------
// Quotes (update28). A quote's lines are Markdown of their own, so display
// math ($$…$$, \[…\], \begin{align} …) typesets inside it as in a reply.
// In user messages (opts.foldQuotes) a quote of more than 5 source lines
// shows its first two and last two lines with "… N more lines" between them;
// a formula or code block that a shown line falls in is shown whole. The
// expanded quotes are remembered for this page only (by message and quote).

const QUOTE_FOLD_MIN = 6;
const expandedQuotes = new Set();
/** Expand or collapse a folded quote (its key: data-fold-key); returns whether it is expanded. */
export function toggleQuoteFold(key) {
  if (expandedQuotes.has(key)) expandedQuotes.delete(key); else expandedQuotes.add(key);
  return expandedQuotes.has(key);
}

/** The quote's lines in units that are never cut: a display formula or a code block, else one line. */
function quoteUnits(lines) {
  const units = [];
  let i = 0;
  while (i < lines.length) {
    const fence = /^( {0,3})(`{3,}|~{3,})/.exec(lines[i]);
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[2][0] === '`' ? '`' : '~'}{${fence[2].length},}\\s*$`);
      let k = i + 1;
      while (k < lines.length && !close.test(lines[k])) k += 1;
      const next = Math.min(lines.length, k + 1);
      units.push([i, next]);
      i = next;
      continue;
    }
    const dm = displayBlock(lines, i);
    if (dm) { units.push([i, dm.next]); i = dm.next; continue; }
    // A formula opening after text on the line: the line and the formula are one unit.
    const at = displayOpenAt(lines, i);
    const mid = at > 0 ? displayBlock([lines[i].slice(at), ...lines.slice(i + 1)], 0) : null;
    if (mid) { units.push([i, i + mid.next]); i += mid.next; continue; }
    units.push([i, i + 1]);
    i += 1;
  }
  return units;
}

/** Where a long quote folds: { head, tail } line counts, or null to show it whole. */
export function quoteFold(lines) {
  if (lines.length < QUOTE_FOLD_MIN) return null;
  const units = quoteUnits(lines);
  let a = 0; let head = 0;
  while (a < units.length && head < 2) { head = units[a][1]; a += 1; }
  let b = units.length; let tail = 0;
  while (b > a && tail < 2) { b -= 1; tail = lines.length - units[b][0]; }
  const hidden = lines.length - head - tail;
  return hidden > 0 ? { head, tail, hidden } : null;
}

function renderQuote(buf, opts, state) {
  const inner = (ls) => renderBlocks(ls, opts, state);
  const fold = opts.foldQuotes ? quoteFold(buf) : null;
  state.quotes += 1;
  if (!fold) return `<blockquote>${inner(buf)}</blockquote>`;
  const key = `${opts.foldKey || ''}#${state.quotes}`;
  const open = expandedQuotes.has(key);
  const src = written(buf.map((l) => `> ${l}`).join('\n'));
  return `<blockquote class="quote-fold${open ? ' expanded' : ''}" data-fold-key="${esc(key)}" data-quote-src="${esc(src)}">`
    + `<div class="qf-head">${inner(buf.slice(0, fold.head))}</div>`
    + `<button type="button" class="quote-more" data-quote-toggle data-ui aria-expanded="${open}"><span class="qf-more">${esc(t('… {n} more lines', { n: fold.hidden }))}</span><span class="qf-less">${esc(t('Show fewer lines'))}</span></button>`
    + `<div class="qf-mid">${inner(buf.slice(fold.head, buf.length - fold.tail))}</div>`
    + `<div class="qf-tail">${inner(buf.slice(buf.length - fold.tail))}</div></blockquote>`;
}

/**
 * opts.roots: folders whose absolute paths are linked (the repository, the
 * chat's working folder); opts.foldQuotes: fold long quotes (user messages),
 * opts.foldKey: what remembers their expansion (the message); opts.notes: a
 * message of Notes, each looked up in the paper its first line names;
 * opts.streaming: more of it is coming (a diagram is drawn once its block ends).
 */
export function renderMarkdown(src, opts = {}) {
  roots = opts.roots || [];
  const state = { quotes: 0 };
  let text = String(src || '').replace(/\r\n/g, '\n');
  const links = quotingLinks(text);
  quoting = links.length ? links.map((l) => ({ ...l, src: text.slice(l.s, l.e) })) : null;
  if (quoting) { let at = 0; text = links.map((l, i) => { const before = text.slice(at, l.s); at = l.e; return `${before}\u0001${i}\u0001`; }).join('') + text.slice(at); }
  const lines = text.split('\n');
  if (!opts.notes) return renderBlocks(lines, opts, state);
  return sections(lines).map((ls) => forNote(noteSource(ls.find((l) => l.trim())), () => renderBlocks(ls, opts, state))).join('<hr>');
}

/** The parts of a message: a --- between empty lines, outside code blocks, separates them. */
function sections(lines) {
  const out = [[]];
  let fence = null;
  lines.forEach((l, i) => {
    const f = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(l);
    if (f && !fence) fence = f[1];
    else if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
    if (!fence && l === '---' && i > 0 && !lines[i - 1].trim() && !(lines[i + 1] || '').trim()) out.push([]);
    else out[out.length - 1].push(l);
  });
  return out;
}

function renderBlocks(src, opts, state) {
  const lines = src.slice(); // a display formula's tail or opening splits lines in place
  const html = [];
  let i = 0;
  let para = [];
  const flush = () => { if (para.length) { html.push(`<p>${para.map((l) => inline(l)).join('<br>')}</p>`); para = []; } };
  while (i < lines.length) {
    const l = lines[i];
    // A fence of three or more backticks or tildes (indented up to three
    // spaces); it closes with the same character, at least as long.
    const fence = /^( {0,3})(`{3,}|~{3,})\s*([^`\s]*)[^`]*$/.exec(l);
    if (fence) {
      flush();
      const indent = fence[1].length;
      const close = new RegExp(`^ {0,3}${fence[2][0] === '`' ? '`' : '~'}{${fence[2].length},}\\s*$`);
      const buf = [];
      i += 1;
      while (i < lines.length && !close.test(lines[i])) { buf.push(indent ? lines[i].replace(new RegExp(`^ {0,${indent}}`), '') : lines[i]); i += 1; }
      const open = i >= lines.length && !!opts.streaming; // still being written
      i += 1;
      const diagram = isDiagram(fence[3]) && buf.some((x) => x.trim()); // (drawn after its code, diagrams.js)
      const lang = fence[3] ? `<span class="code-lang">${esc(fence[3])}</span>` : '';
      html.push(`<pre class="code-block${diagram ? ' diagram' : ''}">${lang}<span class="code-corner" data-ui>${diagram && !open ? TOGGLE : ''}<button type="button" class="code-wrap" data-wrap-code aria-pressed="true" title="Wrap long lines" aria-label="Wrap long lines">${WRAP_SVG}</button><button type="button" class="code-copy" data-copy-code title="Copy code" aria-label="Copy code">${COPY_SVG}</button><button type="button" class="code-expand" data-expand-code title="Expand code" aria-label="Expand code">${EXPAND_SVG}</button></span><code${fence[3] ? ` data-lang="${esc(fence[3])}"` : ''}>${esc(buf.join('\n'))}</code>${diagram ? diagramView({ open }) : ''}</pre>`);
      continue;
    }
    const dm = displayBlock(lines, i);
    if (dm) {
      flush();
      html.push(dm.html);
      // Text after the closing continues as a new paragraph.
      if (dm.tail) { lines[dm.next - 1] = dm.tail; i = dm.next - 1; } else i = dm.next;
      continue;
    }
    // A table renders once its header and complete delimiter row are there (also while streaming).
    const tbl = tableAt(lines, i, { strict: true });
    if (tbl) {
      flush();
      const cell = (tag, c, k) => `<${tag}${tbl.align[k] ? ` style="text-align:${tbl.align[k]}"` : ''}>${inline(c)}</${tag}>`;
      html.push(`<div class="chat-table" data-md="${esc(written(lines.slice(i, tbl.next).join('\n')))}"><table><thead><tr>${tbl.head.map((c, k) => cell('th', c, k)).join('')}</tr></thead><tbody>${tbl.rows.map((r) => `<tr>${tbl.head.map((_, k) => cell('td', r.cells[k] || '', k)).join('')}</tr>`).join('')}</tbody></table></div>`);
      i = tbl.next;
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) { flush(); html.push(`<h${h[1].length + 2}>${inline(h[2])}</h${h[1].length + 2}>`); i += 1; continue; }
    if (/^\s*([-*+]|\d+\.)\s+/.test(l)) {
      flush();
      const ordered = /^\s*(\d+)\./.exec(l);
      const items = [];
      while (i < lines.length && /^\s*([-*+]|\d+\.)\s+/.test(lines[i])) {
        let item = lines[i].replace(/^\s*([-*+]|\d+\.)\s+/, '');
        i += 1;
        while (i < lines.length && /^\s{2,}\S/.test(lines[i]) && !/^\s*([-*+]|\d+\.)\s+/.test(lines[i])) { item += ` ${lines[i].trim()}`; i += 1; }
        items.push(`<li>${inline(item)}</li>`);
      }
      html.push(ordered ? `<ol${Number(ordered[1]) > 1 ? ` start="${Number(ordered[1])}"` : ''}>${items.join('')}</ol>` : `<ul>${items.join('')}</ul>`);
      continue;
    }
    if (/^>\s?/.test(l)) {
      flush();
      const buf = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) { buf.push(lines[i].replace(/^>\s?/, '')); i += 1; }
      html.push(renderQuote(buf, opts, state));
      continue;
    }
    if (/^\s*$/.test(l)) { flush(); i += 1; continue; }
    if (/^(-{3,}|\*{3,})\s*$/.test(l)) { flush(); html.push('<hr>'); i += 1; continue; }
    // A display formula opening after text: the text stays in the paragraph, the formula is a block.
    const at = displayOpenAt(lines, i);
    if (at > 0) { para.push(l.slice(0, at)); lines[i] = l.slice(at); continue; }
    para.push(l);
    i += 1;
  }
  flush();
  return html.join('');
}
