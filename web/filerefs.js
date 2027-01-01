// Links to repository files in agent replies (rendered by markdown.js as
// <a class="file-ref" data-file-ref="path[:line][#L12|#page=N|#anchor]">).
//
// Left-click opens and focuses the destination; middle-click or Cmd/Ctrl+click
// opens it in the background; adding Shift focuses it. An open document keeps
// its view and goes to the place in it (linkplace.js, update40); another opens
// as from Files; only a page of a paper's PDF shows the PDF when the source
// alone is shown. Other files open the editor at the line. Back (mouse button 4) or the
// reading-position shortcut returns to the chat message and its position.
// Hovering shows an excerpt: the PDF region or rendered preview when possible,
// and scrolling there the document around it (peek.js, update42).
import { parseFileRef, repoRelative } from '../shared/fileref.js';
import { api } from './api.js';
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { openPath, activateTab, toast, openPaperOfPdf, paperOfPdf, isOpen } from './actions.js';
import { goToLines, goToReference, goInDocument } from './linkplace.js';
import { isMac, matchesKey, keyBinding } from './prefs.js';
import { hasReturn } from './returnpos.js';
import { docVersion } from './doccache.js';
import { decodeTexRef } from './texdisplay.js';
import { selectFromLink } from './gestures.js';
import { followOnPhone } from './mobile/linktrip.js';
import { askPeek, closePeek, openPeek } from './peek.js';
import { passageReading, wholeReading } from './peekread.js';
import { isExplainPage, titleOf } from '../shared/explain.js';
import { fileText, htmlTextPart, linesPart, markdownPart, pagePart, regionPart, sourcePart } from './peekpaper.js';

export { parseFileRef, repoRelative };

const kindOf = (rel) => {
  const l = rel.toLowerCase();
  if (l.endsWith('.tex')) return 'tex';
  if (/\.(md|markdown)$/.test(l)) return 'md';
  if (/\.html?$/.test(l)) return 'html';
  if (l.endsWith('.pdf')) return 'pdf';
  return 'file';
};

function existingTab(rel) {
  const s = getState();
  const k = kindOf(rel);
  if (k === 'tex') return s.tabs.find((x) => x.type === 'paper' && (x.root === rel || x.texFile === rel)) || null;
  if (k === 'md') return s.tabs.find((x) => x.type === 'markdown' && x.path === rel) || null;
  if (k === 'html') return s.tabs.find((x) => x.type === 'html' && x.path === rel) || null;
  const paper = /\.pdf$/i.test(rel) && openPaperOfPdf(rel, s.tabs, s.paperStatus);
  if (paper) return s.tabs.find((x) => x.type === 'paper' && x.root === paper) || null;
  return s.tabs.find((x) => (x.type === 'file' || x.type === 'pdf' || x.type === 'djvu') && x.path === rel) || null;
}

/** Remember where in the chat the link was, for Back / the reading-position shortcut. */
/**
 * Where the clicked reference sits in the chat, read before the file opens:
 * opening it can switch the panel to another conversation and detach the
 * message.
 */
function chatSpot(anchorEl) {
  const list = anchorEl.closest('.chat-list, .chat-history, [data-chat-list]') || anchorEl.closest('.agent-panel')?.querySelector('.chat-scroll, .messages');
  const msg = anchorEl.closest('.msg');
  const all = msg && msg.parentElement ? [...msg.parentElement.querySelectorAll(':scope > .msg')] : [];
  return { scrollTop: list ? list.scrollTop : null, msgIndex: msg ? all.indexOf(msg) : -1, agent: getState().activity };
}
function rememberChat(spot, tabId, fromTabId) {
  // Conversations belong to the document tab that was active: remember it to show that conversation again.
  setState({ chatReturn: { tabId, fromTabId, agent: spot.agent, scrollTop: spot.scrollTop, msgIndex: spot.msgIndex, at: Date.now() } });
}

export function returnToChat() {
  const r = getState().chatReturn;
  if (!r) return false;
  setState({ chatReturn: null, activity: r.agent });
  if (r.fromTabId && r.fromTabId !== getState().activeTabId && getState().tabs.some((x) => x.id === r.fromTabId)) activateTab(r.fromTabId);
  setTimeout(() => {
    const panel = document.querySelector('.agent-panel');
    const msgs = panel ? panel.querySelectorAll('.msg') : [];
    const msg = r.msgIndex >= 0 ? msgs[r.msgIndex] : null;
    const scroller = msg && (function up(el) { for (let e = el.parentElement; e; e = e.parentElement) if (e.scrollHeight > e.clientHeight + 4 && getComputedStyle(e).overflowY !== 'visible') return e; return null; }(msg));
    if (scroller && r.scrollTop != null) scroller.scrollTop = r.scrollTop;
    else if (msg) msg.scrollIntoView({ block: 'center' });
    if (msg) { msg.classList.add('flash'); setTimeout(() => msg.classList.remove('flash'), 1200); }
    const input = panel && panel.querySelector('.general-input');
    if (input) input.focus({ preventScroll: true });
  }, 60);
  return true;
}

/** The document a link leads to: its tab as it is, or opened as from Files (update40). */
async function shownTab(open, rel, background) {
  if (!open) return openPath(rel, { background, link: true });
  if (!background) activateTab(open.id);
  return open;
}

/** A file's document in front: its tab as it is, or opened as from Files. */
export const openDocument = (rel) => shownTab(existingTab(rel), rel, false);

/** Open a file link. background: open without focusing it. */
export const openFileRef = (anchorEl, { background = false } = {}) => followOnPhone(anchorEl, (wanted) => goToFile(anchorEl, background, wanted));
/** Resolves to { tab, went: whether it shows the link's place } or null. */
async function goToFile(anchorEl, background, wanted) {
  const ref = parseFileRef(anchorEl.dataset.fileRef);
  const s = getState();
  const fromTabId = s.activeTabId;
  if (!s.repo) return null;
  if (!ref) { toast(t('This link can’t be opened here: {p}', { p: anchorEl.dataset.fileRef }), 'error'); return null; }
  const spot = chatSpot(anchorEl);
  const chatCwd = anchorEl.closest('[data-chat-cwd]')?.dataset.chatCwd || s.repo.path;
  const rel = repoRelative(ref.path, s.repo.path, chatCwd);
  if (!rel || rel === '.') { toast(t('{p} is not a file of this repository', { p: ref.path }), 'error'); return null; }
  const r = await goToPlace({ ...ref, words: anchorEl.dataset.words || null }, rel, background, wanted);
  if (r && !background) arrived(spot, r.tab.id, fromTabId);
  return r;
}
/** Show a file of the repository at a link's place (shared/fileref.js; words: those the link quotes, update46). */
async function goToPlace(ref, rel, background, wanted) {
  const s = getState();
  // A folder without Git has the interactive pages only (update46); its other files are not opened in WebAiTeX.
  if (s.repo.directoryOnly && !isExplainPage(rel)) { toast(t('This link can’t be opened here: {p}', { p: ref.path }), 'error'); return null; }
  // A folder ([figures/](figures/)): shown in the Files tree.
  if (/\/$/.test(ref.path)) {
    const parts = rel.split('/');
    const dirs = {};
    for (let i = 1; i <= parts.length; i += 1) dirs[parts.slice(0, i).join('/')] = true;
    setState((st) => ({ activity: 'files', expandedDirs: { ...st.expandedDirs, ...dirs }, selectedDir: rel, selectedFile: null }));
    return null;
  }
  const kind = kindOf(rel);
  const open = existingTab(rel);
  // A file that isn't there says so instead of opening an empty tab.
  if (!open) {
    const there = await api.post('/api/repo/exists', { repo: s.repo.path, directoryOnly: s.repo.directoryOnly, paths: [rel] }).catch(() => null);
    if (!isOpen(s.repo) || !wanted()) return null;
    if (there && there.exists && there.exists[rel] === false) { toast(t('{p} does not exist', { p: rel }), 'error'); return null; }
  }
  let tab = null;
  let went = true;
  const paper = kind === 'pdf' && ref.line ? await paperOfPdf(rel) : null; // (a line on a paper's PDF is one of its main TeX file)
  if (!isOpen(s.repo) || !wanted()) return null;
  if (kind === 'tex' || paper) {
    const file = paper || rel;
    tab = await shownTab(open, file, background);
    const line = ref.line || (tab && file !== tab.root ? 1 : null);
    if (tab && (line || ref.words)) went = goToLines(tab.id, { file, line: line || 1, endLine: ref.endLine, words: ref.words, near: ref.line });
  } else if (kind === 'md' || kind === 'html') {
    tab = await shownTab(open, rel, background);
    if (tab) goInDocument(tab.id, ref);
  } else {
    // (A compiled PDF opens as its paper: openPath.)
    tab = await openPath(rel, { line: ref.line || undefined, page: ref.page || undefined, background });
  }
  return tab && { tab, went: await went };
}
/**
 * A link the user clicked in an interactive page (update46): as in a reply the
 * path starts at the project's root; a file that isn't there, beside the page.
 */
export async function openPageLink(page, href, background = false) {
  const { repo } = getState();
  const ref = parseFileRef(href);
  const rels = !repo || !ref ? [] : [...new Set([repo.path, `${repo.path}/${page.slice(0, page.lastIndexOf('/') + 1)}`].map((cwd) => repoRelative(ref.path, repo.path, cwd)))].filter((p) => p && p !== '.');
  if (!rels.length) { toast(t('This link can’t be opened here: {p}', { p: href }), 'error'); return; }
  const r = rels.length > 1 && await api.post('/api/repo/exists', { repo: repo.path, directoryOnly: repo.directoryOnly, paths: rels }).catch(() => null);
  if (!isOpen(repo)) return;
  await goToPlace(ref, (r && r.exists && rels.find((p) => r.exists[p])) || rels[0], background, () => true);
}
/** The way back to the message, and the focus at the destination (keys go to the reader, not the composer). */
function arrived(spot, tabId, fromTabId) {
  if (!getState().mobile) rememberChat(spot, tabId, fromTabId); // (a phone goes back through its history: mobile/linktrip.js)
  if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.agent-panel')) document.activeElement.blur();
}

// ---------------------------------------------------------------------------
// References into the paper (update35): \ref, \eqref, \cite… shown as the
// PDF's numbers, in prose (<a class="tex-ref">) or inside a formula (an
// element with data-texref). Click goes to the labelled place or the
// bibliography entry in the paper, in the view it has, located like the source editor's hover
// previews (SyncTeX from the \label or \bibitem line, else the .aux's page).

/** The reference a link stands for: { kind: 'ref' | 'cite', key, paper }, or null. */
export function texRefOf(el) {
  const a = el && el.closest && el.closest('a.tex-ref[data-ref-key], [data-texref]');
  if (!a) return null;
  if (a.dataset.texref) { const r = decodeTexRef(a.dataset.texref); return r && r.key ? { el: a, kind: r.kind === 'cite' ? 'cite' : 'ref', key: r.key, paper: r.paper || null } : null; }
  return { el: a, kind: a.dataset.refKind === 'cite' ? 'cite' : 'ref', key: a.dataset.refKey, paper: a.dataset.refPaper || null };
}

const refLookup = (repo, ref) => api.post('/api/paper/ref-preview', { repo, root: ref.paper, kind: ref.kind, key: ref.key });

/** Go to the reference's place in its paper. */
export const openTexRef = (ref, { background = false } = {}) => followOnPhone(ref.el, () => goToRef(ref, background));
async function goToRef(ref, background) {
  const s = getState();
  if (!s.repo || !ref.paper) return null;
  const spot = chatSpot(ref.el);
  const fromTabId = s.activeTabId;
  const lookup = refLookup(s.repo.path, ref);
  lookup.catch(() => {});
  const tab = await shownTab(s.tabs.find((x) => x.type === 'paper' && x.root === ref.paper), ref.paper, background);
  if (!tab || !isOpen(s.repo)) return null;
  const went = goToReference(tab.id, ref, lookup);
  // Back returns to the message (a link in the chat or in the suggested next message).
  if (!background && ref.el.closest('.msg, .suggestion')) arrived(spot, tab.id, fromTabId);
  return { tab, went: await went };
}

/** Click / middle-click handlers for a container of chat messages. */
// Links in the chat's messages behave as in the Markdown preview (update36):
// a left press on a link selects text like a press elsewhere (Option / Alt
// too), Option-click never opens a link, and a press that turned into a drag
// doesn't open the link it started or ended on. chatLinkDown goes on the
// messages' pointerdown; fileRefClick asks it.
let chatPress = null; // { x, y, dragged }
export function chatLinkDown(e) {
  const press = { x: e.clientX, y: e.clientY, dragged: false };
  chatPress = press;
  const move = (ev) => { if (!press.dragged && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > 4) press.dragged = true; };
  const stop = () => { document.removeEventListener('pointermove', move, true); document.removeEventListener('pointerup', stop, true); document.removeEventListener('pointercancel', stop, true); };
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', stop, true);
  document.addEventListener('pointercancel', stop, true);
  const a = e.target.closest && e.target.closest('a');
  // A Note tool or gesture that claimed the press keeps it.
  if (!a || e.defaultPrevented || e.button !== 0 || e.shiftKey || e.metaKey || e.ctrlKey) return;
  const root = a.closest('.md, .user-md, .msg') || a.parentElement;
  if (root) selectFromLink(root, e);
}
/** Whether a click on a chat link is to be ignored (Option, or the end of a drag); the link's default is prevented. */
function chatLinkIgnored(e) {
  const press = chatPress;
  chatPress = null;
  const dragged = !!(press && press.dragged && e.detail !== 0);
  if (!e.altKey && !dragged) return false;
  if (e.target.closest && e.target.closest('a, [data-texref]')) { e.preventDefault(); e.stopPropagation(); }
  return true;
}

export function fileRefClick(e) {
  if (chatLinkIgnored(e)) return false;
  const ref = texRefOf(e.target);
  if (ref) {
    e.preventDefault();
    e.stopPropagation();
    const mod = isMac ? e.metaKey : e.ctrlKey;
    openTexRef(ref, { background: (e.button === 1 || mod) && !e.shiftKey });
    return true;
  }
  const a = e.target.closest && e.target.closest('a.file-ref[data-file-ref], a.reply-link');
  if (!a) return false;
  e.preventDefault();
  e.stopPropagation();
  if (a.dataset.replyLink) { closePeek(); import('./replynotes.jsx').then((m) => m.openReplyLink(a.dataset.replyLink)); return !a.classList.contains('gone'); }
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const bg = e.button === 1 || mod;
  openFileRef(a, { background: bg && !e.shiftKey });
  return true;
}

// ---------------------------------------------------------------------------
// Hover excerpts.

const HOVER_MS = 400;

const escHtml = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** What the card of a link to a file shows (peekpaper.js): { node or html, reading } or { whole }, or null. */
async function excerptOf(rel, ref) {
  const repo = getState().repo.path;
  const kind = kindOf(rel);
  if (kind === 'tex') {
    const r = await api.post('/api/paper/line-preview', { repo, file: rel, line: ref.line || 1, endLine: ref.endLine || undefined });
    if (r.pdf) return regionPart(repo, r.root, r.pdf, { width: 540 });
    return r.source ? sourcePart(repo, r.source) : null;
  }
  // A PDF is never read as text: its page (#page=N, else 1) rendered as an image.
  if (kind === 'pdf') {
    const { loadDocument } = await import('./pdf/pdf.js');
    try {
      return await pagePart(await loadDocument(api.rawUrl({ repo, path: rel, v: docVersion(repo, rel) })), ref.page || 1, 540);
    } catch {
      return { html: `<div class="muted small">${escHtml(t('Preview unavailable'))}</div>` };
    }
  }
  const text = await fileText(repo, rel);
  // An interactive page: what it is called; its content would be a page without life (update46).
  if (isExplainPage(rel)) return { html: `<div class="frp-page">${escHtml(titleOf(text) || rel.split('/').pop())}</div>` };
  if (kind === 'md') return markdownPart(repo, rel, text, ref);
  let line = ref.line || 1;
  if (!ref.line && ref.anchor && kind === 'html') line = Math.max(0, text.split('\n').findIndex((l) => l.includes(`id="${ref.anchor}"`) || l.includes(`name="${ref.anchor}"`))) + 1;
  if (kind === 'html') return htmlTextPart(text, line, { mark: !!(ref.line || ref.anchor) });
  return linesPart(text, line, 14, { mark: ref.line ? [ref.line, ref.endLine || ref.line] : null });
}

/** A reference's excerpt: the region cropped from the PDF, else its source (as the source editor's hover). */
async function texRefExcerpt(ref) {
  const repo = getState().repo.path;
  const r = await refLookup(repo, ref);
  if (!r || !r.found) return null;
  if (r.pdf) return regionPart(repo, ref.paper, r.pdf, { width: 620 });
  return r.source ? { ...await sourcePart(repo, r.source), caption: `${r.source.file}:${r.source.line}` } : null;
}

const CARD_H = 320; // what a card shows of a document at first

/** The card beside a link: its heading, then what `load` gives, or "No preview". */
function showCard(ask, a, head, load, tail = '') {
  const el = document.createElement('div');
  el.className = 'file-ref-preview';
  el.setAttribute('role', 'tooltip');
  el.innerHTML = `<div class="frp-head">${escHtml(head)}</div><div class="frp-wait muted small">${escHtml(t('Loading…'))}</div>${tail ? `<div class="frp-ref">${escHtml(tail)}</div>` : ''}`;
  const body = el.children[1];
  let got = null;
  const peek = openPeek({ ask, el, view: body, above: true, rects: () => [a.getBoundingClientRect()], reading: () => (got && got.reading ? got.reading(peek) : null) });
  load().catch(() => null).then((r) => {
    if (!peek.open) return;
    got = r;
    if (!got) { body.textContent = t('No preview'); peek.place(); return; }
    body.className = 'frp-body';
    if (got.caption) body.before(Object.assign(document.createElement('div'), { className: 'muted small', textContent: got.caption }));
    if (got.wide) el.classList.add('wide');
    if (got.whole) {
      const { el: doc, target, ...how } = got.whole;
      const w = wholeReading(body, doc, target, { height: CARD_H, ...how });
      w.show();
      got.reading = () => w;
    } else if (got.html) body.innerHTML = got.html; else body.replaceChildren(got.node);
    peek.ready();
  });
}

function showExcerpt(ask, a) {
  const s = getState();
  const roots = [s.repo && s.repo.path, a.closest('[data-chat-cwd]')?.dataset.chatCwd];
  // A reply (update39): the full label, the passage with a few sentences around it, the full reference.
  if (a.dataset.replyLink) {
    showCard(ask, a, a.dataset.label, async () => {
      const r = await (await import('./replynotes.jsx')).replyPassage(a.dataset.replyLink, { roots });
      if (r.status === 'gone') return { html: `<div class="muted small">${escHtml(t('This reply can no longer be found'))}</div>` };
      return r.el && { node: r.el, reading: () => passageReading(r.whole, r.el) };
    }, a.dataset.replyLink);
    return;
  }
  const tref = texRefOf(a);
  if (tref) {
    if (tref.paper && s.repo) showCard(ask, a, `${tref.kind === 'cite' ? t('Citation') : t('Reference')} ${tref.key}`, () => texRefExcerpt(tref));
    return;
  }
  const ref = parseFileRef(a.dataset.fileRef);
  if (!ref || !s.repo) return;
  const rel = repoRelative(ref.path, s.repo.path, roots[1] || s.repo.path);
  if (!rel || rel === '.') return;
  if (isExplainPage(rel)) { showCard(ask, a, rel.split('/').pop(), () => excerptOf(rel, ref)); return; }
  showCard(ask, a, `${rel}${ref.line ? `:${ref.line}${ref.endLine ? `-${ref.endLine}` : ''}` : ref.page ? `#page=${ref.page}` : ref.anchor ? `#${ref.anchor}` : ''}`, () => excerptOf(rel, ref));
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType === 'touch') return;
    const a = e.target.closest && (e.target.closest('a.file-ref[data-file-ref], a.reply-link') || texRefOf(e.target)?.el || null);
    if (a) askPeek({ key: a, over: (x) => a.contains(x.target), delay: HOVER_MS, open: (ask) => showExcerpt(ask, a) });
  }, true);
  // Back to the chat: the reading-position shortcut while the opened tab is shown (Back does it too, address.js).
  // A tab with a return position from an internal link swaps reading positions first (shortcuts.js).
  window.addEventListener('keydown', (e) => {
    const r = getState().chatReturn;
    if (!r || getState().activeTabId !== r.tabId || hasReturn(r.tabId) || !matchesKey(e, keyBinding('returnSwap'))) return;
    e.preventDefault();
    e.stopPropagation();
    returnToChat();
  }, true);
}
