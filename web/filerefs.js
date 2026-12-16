// Links to repository files in agent replies (rendered by markdown.js as
// <a class="file-ref" data-file-ref="path[:line][#L12|#page=N|#anchor]">).
//
// Left-click opens and focuses the destination; middle-click or Cmd/Ctrl+click
// opens it in the background; adding Shift focuses it. TeX files show the
// paper's PDF at the line (SyncTeX) when not already open; Markdown and HTML
// open their preview at the line or anchor; other files open the editor at
// the line. An open file reuses its tab and view. Back (mouse button 4) or the
// reading-position shortcut returns to the chat message and its position.
// Hovering shows an excerpt: the PDF region or rendered preview when possible.
import { api } from './api.js';
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { openPath, activateTab, updateTab, toast, openPaperOfPdf } from './actions.js';
import { isMac, matchesKey, keyBinding } from './prefs.js';
import { hasReturn } from './returnpos.js';
import { renderMarkdownDocument } from './mdrender.js';
import { docVersion } from './doccache.js';
import { decodeTexRef, texContext } from './texdisplay.js';
import { selectFromLink } from './gestures.js';

/** "dir/a.tex:12", "/abs/b.md#L5-L9", "c.html#intro", "x.pdf#page=11" → { path, line, anchor, page }. */
export function parseFileRef(target) {
  let s = String(target || '').trim();
  try { s = decodeURI(s); } catch { /* keep */ }
  if (!s || /^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(mailto|javascript|data):/i.test(s)) return null;
  let line = null;
  let anchor = null;
  let page = null;
  const hash = s.indexOf('#');
  if (hash >= 0) {
    const h = s.slice(hash + 1);
    s = s.slice(0, hash);
    const m = /^L(\d+)(?:C\d+)?(?:-L?\d+)?$/i.exec(h);
    const pg = /^page=(\d+)(?:&|$)/i.exec(h);
    if (m) line = Number(m[1]); else if (pg && Number(pg[1]) > 0) page = Number(pg[1]); else if (h) anchor = h;
  }
  const lc = /:(\d+)(?::\d+)?(?:-\d+)?$/.exec(s);
  if (lc && !line) { line = Number(lc[1]); s = s.slice(0, lc.index); }
  if (!s) return null;
  return { path: s, line, anchor, page };
}

const normalize = (p) => {
  const out = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') { if (!out.length) return null; out.pop(); } else out.push(seg);
  }
  return out.join('/');
};

/** The repository-relative path, or null for a file outside the repository. */
export function repoRelative(p, repoPath, cwd = repoPath) {
  if (!repoPath) return null;
  const root = repoPath.replace(/\/+$/, '');
  let abs = p;
  if (abs.startsWith('~/')) return null;
  if (!abs.startsWith('/')) abs = `${(cwd || root).replace(/\/+$/, '')}/${abs}`;
  const n = normalize(abs);
  if (n == null) return null;
  const full = `/${n}`;
  if (full === root) return '.';
  return full.startsWith(`${root}/`) ? full.slice(root.length + 1) : null;
}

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

/** Open a file link. background: open without focusing it. */
export async function openFileRef(anchorEl, { background = false } = {}) {
  const ref = parseFileRef(anchorEl.dataset.fileRef);
  const s = getState();
  const fromTabId = s.activeTabId;
  if (!ref || !s.repo) return;
  const spot = chatSpot(anchorEl);
  const chatCwd = anchorEl.closest('[data-chat-cwd]')?.dataset.chatCwd || s.repo.path;
  const rel = repoRelative(ref.path, s.repo.path, chatCwd);
  if (!rel || rel === '.') { toast(t('{p} is not a file of this repository', { p: ref.path }), 'error'); return; }
  // A folder ([figures/](figures/)): shown in the Files tree.
  if (/\/$/.test(ref.path)) {
    const parts = rel.split('/');
    const dirs = {};
    for (let i = 1; i <= parts.length; i += 1) dirs[parts.slice(0, i).join('/')] = true;
    setState((st) => ({ activity: 'files', expandedDirs: { ...st.expandedDirs, ...dirs }, selectedDir: rel, selectedFile: null }));
    return;
  }
  const kind = kindOf(rel);
  const open = existingTab(rel);
  let tab = null;
  if (kind === 'tex') {
    if (open) {
      // Reuse its tab and view: the PDF at the line when the PDF is shown, else the source.
      tab = open;
      const shows = open.view === 'tex' ? 'tex' : 'pdf';
      if (ref.line && shows === 'pdf') { const { forwardSync } = await import('./components/DocumentArea.jsx'); await forwardSync(open, rel, ref.line); }
      if (ref.line && open.view !== 'pdf') updateTab(open.id, { texFile: rel, reveal: { file: rel, line: ref.line, at: Date.now() } });
      if (!background) activateTab(open.id);
    } else {
      tab = await openPath(rel, { view: 'pdf', background });
      if (tab && ref.line) {
        const st = getState().paperStatus?.[tab.root];
        if (st && st.pdf) { const { forwardSync } = await import('./components/DocumentArea.jsx'); await forwardSync(getState().tabs.find((x) => x.id === tab.id) || tab, rel, ref.line); }
        else updateTab(tab.id, { view: 'split', texFile: rel, reveal: { file: rel, line: ref.line, at: Date.now() } });
      }
    }
  } else if (kind === 'md' || kind === 'html') {
    if (open) {
      tab = open;
      const patch = {};
      if (ref.line || ref.anchor) patch.previewReveal = { line: ref.line || undefined, anchor: ref.anchor || undefined, at: Date.now() };
      if (ref.line && open.view !== 'preview') patch.reveal = { file: rel, line: ref.line, at: Date.now() };
      if (Object.keys(patch).length) updateTab(open.id, patch);
      if (!background) activateTab(open.id);
    } else {
      tab = await openPath(rel, { view: 'preview', anchor: kind === 'html' ? ref.anchor : null, background });
      if (tab && (ref.line || ref.anchor)) updateTab(tab.id, { previewReveal: { line: ref.line || undefined, anchor: ref.anchor || undefined, at: Date.now() } });
    }
  } else {
    // (A compiled PDF opens as its paper: openPath.)
    tab = await openPath(rel, { line: ref.line || undefined, page: ref.page || undefined, background });
  }
  if (tab && !background) {
    rememberChat(spot, tab.id, fromTabId);
    // Focus moves to the destination (keys go to the reader, not the composer).
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.agent-panel')) document.activeElement.blur();
  }
}

// ---------------------------------------------------------------------------
// References into the paper (update35): \ref, \eqref, \cite… shown as the
// PDF's numbers, in prose (<a class="tex-ref">) or inside a formula (an
// element with data-texref). Click opens the paper's PDF at the labelled
// place or the bibliography entry, located like the source editor's hover
// previews (SyncTeX from the \label or \bibitem line, else the .aux's page).

/** The reference a link stands for: { kind: 'ref' | 'cite', key, paper }, or null. */
export function texRefOf(el) {
  const a = el && el.closest && el.closest('a.tex-ref[data-ref-key], [data-texref]');
  if (!a) return null;
  if (a.dataset.texref) { const r = decodeTexRef(a.dataset.texref); return r && r.key ? { el: a, kind: r.kind === 'cite' ? 'cite' : 'ref', key: r.key, paper: r.paper || null } : null; }
  return { el: a, kind: a.dataset.refKind === 'cite' ? 'cite' : 'ref', key: a.dataset.refKey, paper: a.dataset.refPaper || null };
}

const refLookup = (repo, ref) => api.post('/api/paper/ref-preview', { repo, root: ref.paper, kind: ref.kind, key: ref.key });

/** Open the paper's PDF at the reference's place. */
export async function openTexRef(ref, { background = false } = {}) {
  const s = getState();
  if (!s.repo || !ref.paper) return;
  const spot = chatSpot(ref.el);
  const fromTabId = s.activeTabId;
  let r = null;
  try { r = await refLookup(s.repo.path, ref); } catch { r = null; }
  let tab = s.tabs.find((x) => x.type === 'paper' && x.root === ref.paper) || null;
  if (tab) { if (!background) activateTab(tab.id); } else tab = await openPath(ref.paper, { view: 'pdf', background });
  if (!tab) return;
  const cur = getState().tabs.find((x) => x.id === tab.id) || tab;
  const view = cur.view === 'tex' ? 'split' : cur.view;
  if (r && r.pdf) {
    const box = { page: r.pdf.page, x: r.pdf.x, y: r.pdf.y, w: r.pdf.w, h: r.pdf.h };
    updateTab(tab.id, { view, syncHighlight: { boxes: [box], at: Date.now() }, scrollRequest: { page: box.page, y: box.y, x: box.x, at: Date.now(), smooth: false } });
  } else {
    // No SyncTeX region: the page the .aux names.
    const l = texContext().labels.get(ref.key);
    const page = ref.kind === 'ref' && l ? Number(l.v[1]) : 0;
    if (page > 0) updateTab(tab.id, { view, scrollRequest: { page, y: 0, x: 0, at: Date.now(), smooth: false } });
    else if (r && r.found && r.source) updateTab(tab.id, { view: 'split', texFile: r.source.file, reveal: { file: r.source.file, line: r.source.line, at: Date.now() } });
    else toast(t('No PDF location for this line'), 'error');
  }
  // Back returns to the message (a link in the chat).
  if (!background && ref.el.closest('.msg')) {
    rememberChat(spot, tab.id, fromTabId);
    if (document.activeElement && document.activeElement.closest && document.activeElement.closest('.agent-panel')) document.activeElement.blur();
  }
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
  const a = e.target.closest && e.target.closest('a.file-ref[data-file-ref]');
  if (!a) return false;
  e.preventDefault();
  e.stopPropagation();
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const bg = e.button === 1 || mod;
  openFileRef(a, { background: bg && !e.shiftKey });
  return true;
}

// ---------------------------------------------------------------------------
// Hover excerpts.

const HOVER_MS = 400;
let hover = null; // { a, timer, el }

function hideExcerpt() {
  if (!hover) return;
  clearTimeout(hover.timer);
  if (hover.el) hover.el.remove();
  hover = null;
}

const escHtml = (x) => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

async function excerptHtml(rel, ref) {
  const s = getState();
  const kind = kindOf(rel);
  if (kind === 'tex') {
    const r = await api.post('/api/paper/line-preview', { repo: s.repo.path, file: rel, line: ref.line || 1 });
    if (r.pdf) {
      const { loadDocument, renderRegion } = await import('./pdf/pdf.js');
      const doc = await loadDocument(api.url('/api/paper/pdf', { repo: s.repo.path, root: r.root, v: r.pdf.version }));
      const src = await renderRegion(doc, r.pdf.page, r.pdf, 2 * Math.min(2, window.devicePixelRatio || 1));
      return `<img alt="" src="${src}" style="width:${Math.min(540, r.pdf.w * 1.3)}px">`;
    }
    return r.source ? `<pre>${escHtml(r.source.text)}</pre>` : null;
  }
  // A PDF is never read as text: its page (#page=N, else 1) rendered as an image.
  if (kind === 'pdf') {
    const { loadDocument, renderRegion } = await import('./pdf/pdf.js');
    try {
      const doc = await loadDocument(api.rawUrl({ repo: s.repo.path, path: rel, v: docVersion(s.repo.path, rel) }));
      const n = Math.min(Math.max(1, ref.page || 1), doc.numPages);
      const vp = (await doc.getPage(n)).getViewport({ scale: 1 });
      const w = Math.min(540, vp.width);
      const src = await renderRegion(doc, n, { x: 0, y: 0, w: vp.width, h: vp.height }, (w / vp.width) * Math.min(2, window.devicePixelRatio || 1));
      return `<img alt="" src="${src}" style="width:${w}px">`;
    } catch {
      return `<div class="muted small">${escHtml(t('Preview unavailable'))}</div>`;
    }
  }
  const f = await api.get('/api/repo/file', { repo: s.repo.path, path: rel });
  const lines = String(f.text || '').split('\n');
  let a = 0;
  if (ref.line) a = Math.max(0, ref.line - 1);
  else if (ref.anchor) {
    const needle = ref.anchor.toLowerCase();
    const k = lines.findIndex((l) => (kind === 'html' ? l.includes(`id="${ref.anchor}"`) || l.includes(`name="${ref.anchor}"`) : /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, '').toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s+/g, '-') === needle));
    if (k >= 0) a = k;
  }
  const slice = lines.slice(a, a + 14).join('\n');
  if (kind === 'md') return `<div class="md">${renderMarkdownDocument(slice)}</div>`;
  if (kind === 'html') {
    const tmp = new DOMParser().parseFromString(slice, 'text/html');
    return `<div>${escHtml((tmp.body.textContent || '').replace(/\n{3,}/g, '\n\n').trim()).replace(/\n/g, '<br>')}</div>`;
  }
  return `<pre>${escHtml(slice)}</pre>`;
}

/** A reference's excerpt: the region cropped from the PDF, else its source (as the source editor's hover). */
async function texRefExcerpt(ref) {
  const s = getState();
  const r = await refLookup(s.repo.path, ref);
  if (!r || !r.found) return null;
  if (r.pdf) {
    const { loadDocument, renderRegion } = await import('./pdf/pdf.js');
    const doc = await loadDocument(api.url('/api/paper/pdf', { repo: s.repo.path, root: ref.paper, v: r.pdf.version }));
    const src = await renderRegion(doc, r.pdf.page, r.pdf, 2 * Math.min(2, window.devicePixelRatio || 1));
    return `<img alt="" src="${src}" style="width:${Math.min(620, r.pdf.w * 1.3)}px">`;
  }
  return r.source ? `<div class="muted small">${escHtml(`${r.source.file}:${r.source.line}`)}</div><pre>${escHtml(r.source.text)}</pre>` : null;
}

function showExcerpt(a) {
  const tref = texRefOf(a);
  if (tref) {
    if (!tref.paper || !getState().repo) return;
    const el = document.createElement('div');
    el.className = 'file-ref-preview';
    el.setAttribute('role', 'tooltip');
    el.innerHTML = `<div class="frp-head">${escHtml(`${tref.kind === 'cite' ? t('Citation') : t('Reference')} ${tref.key}`)}</div><div class="muted small">${escHtml(t('Loading…'))}</div>`;
    document.body.appendChild(el);
    const place = () => {
      const r = a.getBoundingClientRect();
      let top = r.top - el.offsetHeight - 6;
      if (top < 4) top = r.bottom + 6;
      el.style.left = `${Math.max(4, Math.min(window.innerWidth - el.offsetWidth - 4, r.left))}px`;
      el.style.top = `${Math.max(4, Math.min(window.innerHeight - el.offsetHeight - 4, top))}px`;
    };
    place();
    hover.el = el;
    const mine = hover;
    texRefExcerpt(tref).then((html) => {
      if (hover !== mine) return;
      el.lastElementChild.outerHTML = html ? `<div class="frp-body">${html}</div>` : `<div class="muted small">${escHtml(t('No preview'))}</div>`;
      const img = el.querySelector('img');
      if (img) img.addEventListener('load', place);
      place();
    }).catch(() => { if (hover === mine && el.lastElementChild) el.lastElementChild.textContent = t('No preview'); });
    return;
  }
  const ref = parseFileRef(a.dataset.fileRef);
  const s = getState();
  if (!ref || !s.repo) return;
  const rel = repoRelative(ref.path, s.repo.path, a.closest('[data-chat-cwd]')?.dataset.chatCwd || s.repo.path);
  if (!rel || rel === '.') return;
  const el = document.createElement('div');
  el.className = 'file-ref-preview';
  el.setAttribute('role', 'tooltip');
  el.innerHTML = `<div class="frp-head">${escHtml(rel)}${ref.line ? `:${ref.line}` : ref.page ? `#page=${ref.page}` : ref.anchor ? `#${escHtml(ref.anchor)}` : ''}</div><div class="muted small">${escHtml(t('Loading…'))}</div>`;
  document.body.appendChild(el);
  const place = () => {
    const r = a.getBoundingClientRect();
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    let top = r.top - h - 6;
    if (top < 4) top = r.bottom + 6;
    el.style.left = `${Math.max(4, Math.min(window.innerWidth - w - 4, r.left))}px`;
    el.style.top = `${Math.max(4, Math.min(window.innerHeight - h - 4, top))}px`;
  };
  place();
  hover.el = el;
  const mine = hover;
  excerptHtml(rel, ref).then((html) => {
    if (hover !== mine) return;
    el.lastElementChild.outerHTML = html ? `<div class="frp-body">${html}</div>` : `<div class="muted small">${escHtml(t('No preview'))}</div>`;
    const img = el.querySelector('img');
    if (img) img.addEventListener('load', place);
    place();
  }).catch(() => { if (hover === mine && el.lastElementChild) el.lastElementChild.textContent = t('No preview'); });
}

if (typeof document !== 'undefined') {
  document.addEventListener('pointerover', (e) => {
    const a = e.target.closest && (e.target.closest('a.file-ref[data-file-ref]') || texRefOf(e.target)?.el || null);
    if (hover && hover.a === a) return;
    if (hover && hover.el && hover.el.contains(e.target)) return;
    hideExcerpt();
    if (!a) return;
    hover = { a, timer: setTimeout(() => showExcerpt(a), HOVER_MS), el: null };
  }, true);
  document.addEventListener('pointerdown', (e) => { if (hover && !(hover.el && hover.el.contains(e.target))) hideExcerpt(); }, true);
  window.addEventListener('blur', hideExcerpt);
  // Back: the mouse Back button or the reading-position shortcut while the opened tab is shown.
  // A tab with a return position from an internal link swaps reading positions first (shortcuts.js).
  const fresh = () => { const r = getState().chatReturn; return r && getState().activeTabId === r.tabId ? r : null; };
  const keyFresh = () => { const r = fresh(); return r && !hasReturn(r.tabId) ? r : null; };
  window.addEventListener('mouseup', (e) => { if (e.button === 3 && fresh()) { e.preventDefault(); returnToChat(); } }, true);
  window.addEventListener('keydown', (e) => {
    if (!keyFresh()) return;
    if (matchesKey(e, keyBinding('returnSwap')) || (e.altKey && e.key === 'ArrowLeft' && !e.metaKey && !e.ctrlKey)) { e.preventDefault(); e.stopPropagation(); returnToChat(); }
  }, true);
}
