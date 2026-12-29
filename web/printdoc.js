// Print… (⌘P / Ctrl+P, the document toolbar's File menu, the desktop app's
// File menu, the phone's file menu): what each tab prints, without the
// WebAiTeX interface. Pure, so it can be tested without a browser.
//   PDF (a TeX paper's built PDF, a PDF file): the original file, opened in
//     the browser's PDF viewer or the system's PDF app, printed there.
//   Markdown: the rendered document in a hidden print frame.
//   HTML: the user's page as authored.
//   DjVu, source files, images, diffs: not printable.

const PRINTABLE = new Set(['paper', 'pdf', 'markdown', 'html']);

/**
 * Whether a tab can be printed now: { ok, kind: 'pdf'|'markdown'|'html', reason }.
 * `status`: a paper's build status (its built PDF is printed).
 */
export function printability(tab, status = null) {
  if (!tab) return { ok: false, kind: null, reason: 'none' };
  if (tab.type === 'djvu') return { ok: false, kind: null, reason: 'djvu' };
  if (!PRINTABLE.has(tab.type)) return { ok: false, kind: null, reason: 'type' };
  if (tab.type === 'paper') return status && status.pdfRel ? { ok: true, kind: 'pdf' } : { ok: false, kind: 'pdf', reason: 'no-pdf' };
  return { ok: true, kind: tab.type === 'pdf' ? 'pdf' : tab.type };
}

/** A paper whose shown PDF is not its latest: a build is running, queued or due. */
export function lastBuiltOnly(status) {
  return !!(status && (status.state === 'building' || status.queued || status.pending));
}

/**
 * The PDF a tab shows: { rel, name, params } where rel is repository-relative
 * (the desktop app opens it from there, or downloads it) and params are the
 * query of the inline URL (the same file Download serves).
 */
export function pdfTarget(tab, status, repo) {
  if (tab.type === 'pdf') return { rel: tab.path, name: tab.path.split('/').pop(), endpoint: '/api/raw', params: { repo, path: tab.path } };
  const rel = status.pdfRel;
  return { rel, name: rel.split('/').pop(), endpoint: '/api/paper/pdf', params: { repo, root: tab.root, v: status.version } };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * The print stylesheet of a Markdown document: dark text on white in every
 * color scheme, page margins, and no breaks inside code, tables, figures or
 * display math. (Print output is paper: it does not follow the screen's theme.)
 */
export const MARKDOWN_PRINT_CSS = `
:root { color-scheme: light; }
@page { margin: 18mm 16mm; }
html, body { background: #fff; color: #000; }
body { margin: 0; font: 11pt/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", Arial, "Noto Sans", sans-serif; }
h1, h2, h3, h4, h5, h6 { line-height: 1.25; margin: 1.2em 0 .5em; break-after: avoid; page-break-after: avoid; }
h1 { font-size: 1.9em; } h2 { font-size: 1.5em; } h3 { font-size: 1.25em; }
p, ul, ol, blockquote, table, pre { margin: 0 0 .8em; }
a { color: #000; text-decoration: underline; }
img { max-width: 100%; height: auto; }
code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: .9em; }
pre { padding: 8px 10px; border: 1px solid #bbb; border-radius: 4px; white-space: pre-wrap; overflow-wrap: anywhere; }
blockquote { margin-left: 0; padding-left: 12px; border-left: 3px solid #999; color: #333; }
table { border-collapse: collapse; }
th, td { border: 1px solid #999; padding: 4px 8px; text-align: left; }
hr { border: 0; border-top: 1px solid #999; }
figure.diagram { margin: 0 0 .8em; text-align: center; }
figure.diagram svg { max-width: 100%; max-height: 240mm; height: auto; }
figure.diagram a { text-decoration: none; }
.diagram-error { margin: 0 0 .2em; font-size: .85em; color: #444; }
pre, table, figure, img, .katex-display, .math-display, .md-math, blockquote { break-inside: avoid; page-break-inside: avoid; }
.katex, .katex * { color: #000; }
`;

/**
 * The print frame's document: the rendered Markdown body alone (no WebAiTeX
 * interface), the file name as its title, KaTeX's stylesheet (`mathCss`:
 * its rules, resolved against `base`), and the print stylesheet.
 */
export function markdownPrintDocument({ title, body, mathCss = '', base = '' }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
${base ? `<base href="${esc(base)}">` : ''}
<title>${esc(title)}</title>
<style>${mathCss}</style>
<style>${MARKDOWN_PRINT_CSS}</style>
</head><body><main class="md-print">${body}</main></body></html>`;
}
