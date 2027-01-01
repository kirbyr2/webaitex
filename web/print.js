// Print… for the current tab (see printdoc.js for what each type prints).
import { getState } from './store.js';
import { api } from './api.js';
import { t } from './i18n.js';
import { toast, errorToast } from './actions.js';
import { desktop } from './desktop.js';
import { targetTab } from './shortcuts.js';
import { printability, lastBuiltOnly, pdfTarget, markdownPrintDocument } from './printdoc.js';
import { renderMarkdownDocument, resolveRelative } from './mdrender.js';
import { drawForPrint } from './diagrams.js';
import { flushPendingSaves } from './components/TextFilePane.jsx';
import { loadText } from './doccache.js';
import { isPage } from './pages.js';

const statusOf = (tab, s = getState()) => (tab && tab.type === 'paper' ? (s.paperStatus || {})[tab.root] || null : null);

/** Whether the tab (default: the one the keys target) can be printed now. */
export function canPrint(tab = targetTab(), s = getState()) {
  return !!(s.repo && !isPage(tab, s) && printability(tab, statusOf(tab, s)).ok);
}

/** The tooltip of a disabled Print…, or undefined. */
export function printTip(tab, s = getState()) {
  if (isPage(tab, s)) return t('A page that runs its scripts can be printed after Open in browser');
  const p = printability(tab, statusOf(tab, s));
  if (p.ok) return undefined;
  if (p.reason === 'djvu') return t('Download the file to print it');
  if (p.reason === 'no-pdf') return t('No PDF yet. Press Build to compile.');
  return undefined;
}

/** Print the tab (default: the one the keys target); nothing when it can't be printed. */
export async function printTab(tab = targetTab()) {
  const s = getState();
  const status = statusOf(tab, s);
  const p = printability(tab, status);
  if (!p.ok || !s.repo || isPage(tab, s)) return false;
  try {
    if (p.kind === 'pdf') await printPdf(tab, status, s.repo.path);
    else if (p.kind === 'markdown') await printMarkdown(tab, s.repo.path);
    else if (p.kind === 'html') await printHtml(tab);
  } catch (e) { errorToast(e); }
  return true;
}

/** PDF: the original file in the browser's PDF viewer, or the system's PDF app in the desktop app. */
async function printPdf(tab, status, repo) {
  const target = pdfTarget(tab, status, repo);
  const url = api.url(target.endpoint, target.params);
  if (tab.type === 'paper' && lastBuiltOnly(status)) toast(t('A build is running: the last built PDF is opened.'));
  if (desktop) {
    // The app downloads the file through this window's session and opens the copy.
    const r = await desktop.openPdf({ url: new URL(url, location.href).href, name: target.name });
    if (r && r.ok === false) throw new Error(r.error || t('The PDF could not be opened.'));
    return;
  }
  window.open(url, '_blank', 'noopener');
}

/** KaTeX's rules from the app's stylesheet (fonts resolve against that stylesheet). */
function mathStyles() {
  let css = '';
  let base = '';
  for (const sheet of document.styleSheets) {
    let rules;
    try { rules = sheet.cssRules; } catch { continue; }
    let any = false;
    for (const r of rules) {
      const text = r.cssText;
      if (/katex/i.test(text)) { css += `${text}\n`; any = true; }
    }
    if (any && sheet.href && !base) base = sheet.href;
  }
  return { css, base };
}

/** Markdown: the rendered document in a hidden frame, printed with the file name as its title. */
async function printMarkdown(tab, repo) {
  await flushPendingSaves(tab.path);
  const { text } = await loadText(repo, tab.path);
  const body = renderMarkdownDocument(text || '', {
    resolveImage: (u) => {
      if (!u) return '';
      if (/^https?:\/\//i.test(u)) return u;
      const rel = u.startsWith('/') ? u : resolveRelative(tab.path, decodeURI(u));
      if (rel == null) return '';
      return new URL(tab.source ? tab.source.raw(rel) : api.rawUrl({ repo, path: rel }), location.href).href;
    },
  });
  const { css, base } = mathStyles();
  const title = tab.path.split('/').pop();
  const frame = document.createElement('iframe');
  frame.className = 'print-frame';
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  frame.srcdoc = markdownPrintDocument({ title, body, mathCss: css, base });
  document.body.appendChild(frame);
  await new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  const w = frame.contentWindow;
  await drawForPrint(w.document);
  // Images and fonts first, so the pages are complete.
  await Promise.all([...w.document.images].map((img) => (img.complete ? null : new Promise((r) => { img.onload = r; img.onerror = r; }))));
  try { await w.document.fonts.ready; } catch { /* no font loading API */ }
  // Some browsers name the print job (and "Save as PDF") after the top page's title.
  const before = document.title;
  document.title = title;
  const done = () => { document.title = before; setTimeout(() => frame.remove(), 1000); };
  w.addEventListener('afterprint', done, { once: true });
  w.focus();
  w.print();
  // print() blocks until the dialog closes in most browsers; afterprint may not fire everywhere.
  setTimeout(() => { if (frame.isConnected) done(); }, 60000);
}

/** HTML: the preview frame's own document; else the page alone in a new tab, printed from there. */
async function printHtml(tab) {
  const frame = document.querySelector(`[data-tab-pane="${CSS.escape(tab.id)}"] iframe.html-frame`);
  const w = frame && frame.contentWindow;
  if (w) {
    try { w.focus(); w.print(); return; } catch { /* sandboxed or another origin */ }
  }
  const { openHtmlInBrowser } = await import('./components/HtmlTab.jsx');
  await openHtmlInBrowser(tab.path);
  toast(t('The page opened in a new tab: print it there.'));
}
