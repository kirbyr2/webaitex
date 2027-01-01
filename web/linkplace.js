// Where a link of the agent panel leads in an open document (update40): to
// its place in the view the document has now, which stays: the PDF or the
// preview, the source, or both in Split. The other view knows the place too,
// so switching to it afterwards shows the same lines. A place this view
// can't show (a line of the preamble, a paper without a PDF) is said so, with
// a button that shows it in Split.
import { api } from './api.js';
import { getState } from './store.js';
import { t } from './i18n.js';
import { activateTab, dismissToast, isOpen, toast, updateTab } from './actions.js';
import { loadText } from './doccache.js';
import { renderMarkdownDocument } from './mdrender.js';
import { labelPage } from './texdisplay.js';
import { goToAnchor, isPage } from './pages.js';
import { wordsInMarkdown, wordsInPdf } from './markfind.js';

const tabOf = (id) => getState().tabs.find((x) => x.id === id) || null;
const outside = (file) => file.startsWith('/');

/** "Not here", with the way to where it is: { file, line } in Split (a phone has none). */
function notHere(id, message, source) {
  const split = source && !getState().mobile;
  const said = toast(message, 'info', 9000, split ? {
    action: {
      name: 'show-split', label: t('Show in Split'), onClick: () => {
        dismissToast(said);
        const tab = tabOf(id);
        if (!tab) return;
        updateTab(id, { view: 'split', ...(tab.type === 'paper' ? { texFile: source.file } : {}), reveal: { ...source, at: Date.now() } });
        activateTab(id);
      },
    },
  } : {});
}
/** For a preview that found nothing at a link's lines (HtmlTab). */
export const notInPreview = (tab, req) => notHere(tab.id, t('This place is not shown in the preview.'), { file: tab.path, line: req.line, endLine: req.endLine });

/** For an entry of the document's navigation rail that the last build didn't have. */
export const notInPdf = (id, source) => {
  const tab = tabOf(id);
  const status = tab && (getState().paperStatus || {})[tab.root];
  notHere(id, status && !status.pdf ? t('There is no PDF yet.') : t('This place is not in the PDF.'), source);
};

const asked = new Map(); // tab id → the last link followed in it: a slower answer to an earlier one is dropped
/** What is still on its way is no longer wanted (a phone's reader went back meanwhile). */
export const forgetPlaces = () => asked.clear();

/**
 * Go to a place of an open paper. source: { file, line, endLine } or null
 * when only find() knows it; find(): { source, pdf: { page, x, y, w, h } or
 * { page } } from the server. Resolves to whether the shown view went there.
 */
async function goInPaper(id, source, find) {
  const { repo } = getState();
  const mine = {};
  asked.set(id, mine);
  const goSource = (to) => {
    if (outside(to.file)) return false;
    updateTab(id, { texFile: to.file, reveal: { ...to, at: Date.now() } });
    return true;
  };
  let known = !!source && goSource(source);
  const r = await find().catch(() => null);
  const tab = tabOf(id);
  if (!isOpen(repo) || !tab || asked.get(id) !== mine) return false;
  asked.delete(id);
  const to = source || (r && r.source) || null;
  if (!known && to) known = goSource(to);
  const pdf = r && r.pdf;
  if (pdf) {
    updateTab(id, {
      syncHighlight: { boxes: pdf.boxes || (pdf.w ? [{ page: pdf.page, x: pdf.x, y: pdf.y, w: pdf.w, h: pdf.h }] : []), at: Date.now() },
      scrollRequest: { page: pdf.page, y: pdf.y || 0, x: pdf.x || 0, at: Date.now(), smooth: false, waits: true },
    });
  }
  if (tab.view === 'pdf' ? pdf : known) return true;
  if (to && outside(to.file) && tab.view !== 'pdf') toast(t('The source is outside this repository: {f}', { f: to.file }), 'error');
  else if (tab.view !== 'pdf') toast(t('No source location here'), 'error');
  else {
    const status = (getState().paperStatus || {})[tab.root];
    notHere(id, status && !status.pdf ? t('There is no PDF yet.') : t('This place is not in the PDF.'), known ? to : null);
  }
  return false;
}

/** Lines of a TeX file, in the paper of this tab; words: those among them that the link quotes (near: its line, if it names one), which are marked instead of the block. */
export function goToLines(id, { file, line, endLine = null, words = null, near = line }) {
  const { repo } = getState();
  const { root } = tabOf(id);
  return goInPaper(id, { file, line, endLine }, async () => {
    const quoted = words && Promise.race([wordsInPdf(root, { file, line: near, endLine, words }).catch(() => null), new Promise((r) => { setTimeout(r, 4000); })]);
    const block = api.post('/api/paper/line-preview', { repo: repo.path, root, file, line, endLine: endLine || line });
    block.catch(() => {});
    const boxes = await quoted;
    return boxes ? { source: null, pdf: { ...boxes[0], boxes } } : block;
  });
}

/** A reference's place: its label or bibliography entry; lookup(): the server's answer (or null). */
export function goToReference(id, ref, lookup) {
  return goInPaper(id, null, async () => {
    const r = await lookup.catch(() => null);
    const page = !(r && r.pdf) && ref.kind === 'ref' ? labelPage(ref.paper, ref.key) : 0; // (no SyncTeX region: the page the .aux names)
    return { source: r && r.source ? { file: r.source.file, line: r.source.line } : null, pdf: (r && r.pdf) || (page > 0 ? { page } : null) };
  });
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The source line of a heading or an anchor of a Markdown or HTML file, or null. */
function anchorLine(type, text, anchor) {
  if (type === 'html') {
    const m = new RegExp(`\\s(?:id|name)\\s*=\\s*(["']?)${escRe(anchor)}\\1(?=[\\s/>])`, 'i').exec(text);
    return m ? text.slice(0, m.index + 1).split('\n').length : null;
  }
  const doc = new DOMParser().parseFromString(renderMarkdownDocument(text), 'text/html');
  const el = doc.getElementById(anchor);
  return (el && Number((el.closest('[data-line]') || el).dataset.line)) || null;
}

/** Lines or an anchor of a Markdown or HTML file: its preview and its source. */
export async function goInDocument(id, { line = null, endLine = null, anchor = null, words = null }) {
  if (!line && !anchor && !words) return;
  const { repo } = getState();
  const { type, path } = tabOf(id);
  const at = Date.now();
  // An interactive page can't be looked into: a line is shown in its source, an anchor is the page's own (update46).
  if (isPage(tabOf(id))) {
    if (line) updateTab(id, { view: 'source', reveal: { file: path, line, endLine, at } }); else { updateTab(id, { view: 'preview' }); goToAnchor(id, anchor); }
    return;
  }
  const to = (n) => ({ reveal: { file: path, line: n, endLine, at } });
  updateTab(id, { previewReveal: { line: line || undefined, endLine: endLine || undefined, anchor: anchor || undefined, words: words || undefined, link: true, at }, ...(line ? to(line) : {}) });
  if (line) return;
  const f = await loadText(repo.path, path).catch(() => null);
  const tab = tabOf(id);
  if (!f || !isOpen(repo) || !tab || !tab.previewReveal || tab.previewReveal.at !== at) return;
  const text = String(f.text || '');
  const found = words && type === 'markdown' ? wordsInMarkdown(text, { words, line: null }) : null;
  const n = found && found.a != null ? text.slice(0, found.a).split('\n').length : anchor ? anchorLine(type, text, anchor) : null;
  if (n) updateTab(id, to(n));
}
