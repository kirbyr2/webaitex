// The page's address (update39): the open repository and the document shown,
// as shared/links.js writes them (/#/papers/algebra//sections/intro.tex).
// Here: what is shown now, showing an entry of the browser's history again,
// and following an address, a link or a desktop app's request. places.js
// keeps the history in step with it.
import { api } from './api.js';
import { getState, setState } from './store.js';
import { t } from './i18n.js';
import { isLoopbackHost, parseAddress, parseLink, parseServerAddress, serverFromUrl, writeAddress } from '../shared/links.js';
import { desktop } from './desktop.js';
import { rememberRootState, rootCheck, rootState, urlRepo } from './links.js';
import {
  activateTab, chooseRepo, closeRepo, endOpening, isChosen, openDirectoryWorkspace, openPath, openPdfAsPaper, openRepo, startOpening, toast, updateTab, validSplit,
} from './actions.js';
import { inOnePlace, pausePlaces, savedPlace, startPlaces } from './places.js';
import { returnToChat } from './filerefs.js';
import { backInChat } from './mobile/chattrail.js';
import { chatAgain, documentPlace, interrupted, putBack } from './mobile/linktrip.js';

// ---------------------------------------------------------------------------
// What is shown.

/** The side of a paper that is shown, in a split view the one last clicked (or opened): its PDF or its source. */
const sideOf = (tab) => (tab.view === 'tex' ? 'src' : tab.view === 'split' ? (tab.side === 'pdf' ? 'pdf' : 'src') : 'pdf');

/**
 * What is shown, as the address and the history know it: { place, visible }.
 * place: {} for the repository list, { folder } for an ordinary folder (it
 * has no address), else { repo, tab, type, path, file, … }; `file` is what
 * the address names. visible: the tabs shown beside each other. Null while a
 * comparison is shown: it has no place, the last one stays.
 */
export function shownPlace(s = getState()) {
  const { repo } = s;
  if (!repo) return { place: {}, visible: [] };
  if (repo.directoryOnly) return { place: { folder: repo.path }, visible: [] };
  const tab = (s.tabs || []).find((x) => x.id === s.activeTabId);
  if (!tab) return { place: { repo: repo.path }, visible: [] };
  if (tab.type === 'compare') return null;
  const split = validSplit(s);
  const visible = split ? [split.left, split.right] : [tab.id];
  const place = { repo: repo.path, tab: tab.id, type: tab.type, path: tab.path, file: tab.path, view: tab.view || null };
  if (tab.type === 'paper') {
    const kind = sideOf(tab);
    const src = tab.texFile || tab.root;
    Object.assign(place, { path: tab.root, kind, src, file: kind === 'src' ? src : ((s.paperStatus || {})[tab.root] || {}).pdfRel || tab.root });
  }
  return { place, visible };
}

const asked = new Set();
/** A place's address, with the rest of the page's URL. A repository is relative to the server root, as in links. */
function addressOf(place) {
  const page = `${location.origin}${location.pathname}`;
  if (!place.repo) return parseAddress(location.hash) ? page : `${page}${location.hash}`;
  // (The server root changed meanwhile: ask again, once; until then its absolute path, which works as well.)
  if (!rootState(place.repo) && !asked.has(place.repo)) { asked.add(place.repo); rootCheck([place.repo]).then(() => setState({})); }
  return `${page}${writeAddress({ repo: urlRepo(place.repo), file: place.file })}`;
}

/**
 * What the desktop app's title bar names: { name, repo, file, url }. The file
 * is what the address names, while its changes are compared as well; an
 * ordinary folder has no url.
 */
export function titlePlace(s = getState()) {
  const { repo } = s;
  if (!(s.auth && s.auth.authenticated)) return { name: 'WebAiTeX', url: location.href };
  if (!repo) return { name: 'WebAiTeX', url: `${location.origin}/` };
  if (repo.directoryOnly) return { name: repo.name || repo.path };
  const now = shownPlace(s);
  const { file = '' } = now ? now.place : (s.tabs || []).find((x) => x.id === s.activeTabId) || {};
  return { name: repo.name, repo: repo.path, file, url: addressOf({ repo: repo.path, file }) };
}

/** What lies over the document on a phone, as functions that close it (the topmost last). */
function overlays(s = getState()) {
  if (!s.mobile) return [];
  const { repo } = s;
  const chat = !!repo && (!!s.mobileDrawer || !!repo.directoryOnly);
  return [
    // (With no document the chat or the files are what is shown: Back leaves them.)
    repo && !repo.directoryOnly && s.activeTabId && s.mobileDrawer && (() => setState({ mobileDrawer: false })),
    ...Array(chat ? (s.chatTrail || []).length : 0).fill(backInChat),
    // (A folder without Git shows its chat; an interactive page lies over it: update46.)
    repo && repo.directoryOnly && s.activeTabId && (() => setState({ activeTabId: null })),
    s.mobileSheet && (() => setState({ mobileSheet: null })),
  ].filter(Boolean);
}

// The side of a split paper last clicked.
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    const pane = e.target.closest && e.target.closest('[data-tab-pane]');
    const tab = pane && (getState().tabs || []).find((x) => x.id === pane.dataset.tabPane);
    if (!tab || tab.type !== 'paper' || tab.view !== 'split') return;
    const side = e.target.closest('.tex-pane') ? 'src' : e.target.closest('.pdf-pane, .pdf-viewer') ? 'pdf' : null;
    if (side && side !== sideOf(tab)) updateTab(tab.id, { side });
  }, true);
}

// ---------------------------------------------------------------------------
// Following a link.

/** A link's problem, in words (shared/links.js reasons). */
export function linkProblem(reason, extra = {}) {
  return {
    'not-a-link': t('This is not a WebAiTeX link. A direct link looks like https://server/#/papers/algebra//main.tex.'),
    'share-link': t('This is a share link: it lets anyone read one file. Open it in a browser.'),
    'too-long': t('This link is too long.'),
    'bad-host': t('The server in this link is not a valid host name or address.'),
    'bad-port': t('The port in this link is not valid (1–65535).'),
    'unknown-action': t('This link asks for something other than opening a repository; WebAiTeX links only open things.'),
    'unknown-parameter': t('This link has a parameter WebAiTeX does not know: {p}', { p: extra.parameter || '' }),
    'no-repo': extra.file ? t('This link names the file {f} but no repository. Choose the repository that contains it.', { f: extra.file }) : t('This link names no repository.'),
    'bad-repo': t('The repository path in this link is not valid.'),
    'bad-file': t('The file in a link must be a path relative to the repository.'),
  }[reason] || t('This link cannot be opened.');
}

/** A link's repository can't be opened: above the repository list, at its folder; in an open repository, which stays, as a notice. */
function cannotOpen(message, path = null) {
  if (getState().repo) toast(message, 'error', 9000);
  else setState({ deepLinkError: message, ...(path ? { browserPath: path.slice(0, path.lastIndexOf('/')) || '/' } : {}) });
}
/** …with whether trying again later can help (the server was not reached). */
const failed = (e) => { cannotOpen(e.message, e.data && e.data.path); return e.status ? false : 'later'; };

/**
 * Open a link's target on this server: `repo` relative to the root (or
 * absolute, for a repository outside it), an optional repository-relative
 * file and a place in it ({ line, endLine, column } or { page }). Direct
 * links, webaitex:// links handed over by a desktop app and its File → Open
 * Link… all end here. Unavailable targets show a message.
 */
export async function openTarget(repo, file = null, place = null) {
  const choice = chooseRepo();
  startOpening(choice);
  let r;
  try { r = await api.get('/api/fs/resolve', file ? { repo, file } : { repo }); } catch (e) { endOpening(choice); return isChosen(choice) ? failed(e) : false; }
  if (!isChosen(choice)) return false;
  rememberRootState(r.repo, r);
  return openResolved(r, { choice, place });
}

/**
 * Open a resolved target ({ repo, file, fileStatus, paperRoot } from
 * /api/fs/resolve or /api/entry/resolve): its repository, with its tabs as
 * they were, then its document. A document that is missing or outside the
 * repository leaves the repository open with a message. True when the
 * repository is open.
 */
export async function openResolved(r, { choice = chooseRepo(), place = null } = {}) {
  const cur = getState().repo;
  if (cur && !cur.directoryOnly && cur.path === r.repo) { endOpening(choice); return inOnePlace(() => openDocument(r, place, activeOf())); }
  return openRepo(r.repo, { choice, then: () => openDocument(r, place) });
}
const activeOf = (s = getState()) => (s.tabs || []).find((x) => x.id === s.activeTabId) || null;

/** The document of a resolved target, in its repository (open by now). shown: the tab in front when the link was followed there. */
async function openDocument(r, place = null, shown = null) {
  setState({ deepLinkError: null, missingFile: null, missingFileNote: null });
  if (!r.file) return true;
  if (r.fileStatus === 'dir') {
    // A folder's link: the repository with the folder expanded and selected in its tree.
    const parts = r.file.split('/');
    const expanded = {};
    for (let i = 1; i <= parts.length; i++) expanded[parts.slice(0, i).join('/')] = true;
    setState((s) => ({ expandedDirs: { ...s.expandedDirs, ...expanded }, selectedDir: r.file, activity: 'files', ...(s.mobile ? { mobileFolder: `${r.repo}/${r.file}` } : {}) }));
    return true;
  }
  if (r.fileStatus !== 'ok') {
    setState({ missingFile: r.file, missingFileNote: r.fileStatus === 'outside' ? t('The document {p} is outside this repository, so only the repository was opened.', { p: r.file }) : null });
    return true;
  }
  const at = place || {};
  if (r.paperRoot) { await openPdfAsPaper(r.paperRoot, at); return true; }
  // A plain open: the view from Settings → Reader defaults, or the tab's. Asked for the source of the PDF in front, the source.
  const view = shown && shown.type === 'paper' && shown.root === r.file && shown.view === 'pdf' ? 'tex' : undefined;
  await openPath(r.file, { ...at, view });
  return true;
}

/** Follow an address ({ repo, file, place }, or its problem): the page's own, or one typed by hand. */
function followAddress(a) {
  if (!a.ok) { cannotOpen(linkProblem(a.reason, a)); return false; }
  return a.repo ? openTarget(a.repo, a.file, a.place) : closeRepo();
}

const sameHere = (a, b) => Number(a.port) === Number(b.port) && (a.host === b.host || (isLoopbackHost(a.host) && isLoopbackHost(b.host)));

/**
 * The desktop app's address field: go to an address or a webaitex:// link, as a
 * browser's address bar does (so Back returns); another server's goes to the
 * app. { ok }, or the problem ({ ok: false, reason, … }).
 */
export function goToAddress(text) {
  let s = String(text || '').trim();
  if (/^\/?#\//.test(s)) s = `${location.origin}/${s.replace(/^\//, '')}`;
  // (tex.example.org/#/papers/algebra, as a browser takes it)
  else if (/^[^\s/:]+(:\d+)?\/(#\/|$)/.test(s)) s = `${s.startsWith(`${location.host}/`) ? location.protocol : 'https:'}//${s}`;
  const server = parseServerAddress(s);
  const a = server ? { ok: true, server, repo: '' } : parseLink(s);
  if (!a.ok) return a;
  if (!sameHere(a.server, serverFromUrl(location.origin))) { desktop.openLink(s); return { ok: true }; }
  const hash = a.repo ? writeAddress(a) : '#/';
  if (hash !== location.hash) location.hash = hash; // places.js follows it
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Back and Forward.

/**
 * Show an entry's place again; false (or 'later') when that isn't possible,
 * and what is shown stays. On a phone, chat: with the chat over it that a link
 * left; doc: where its document was read then ({ id, pos }).
 */
function showPlace(p, chat = null, doc = null) {
  if (chat && getState().mobile) return withChat(p, chat);
  const choice = chooseRepo();
  if (p.folder) return openDirectoryWorkspace(p.folder, null, { choice });
  if (!p.repo) return closeRepo({ choice });
  const cur = getState().repo;
  if (cur && !cur.directoryOnly && cur.path === p.repo) return showTab(p, doc).catch(failed);
  return openRepo(p.repo, { choice, then: () => showTab(p, doc), failed });
}
/** The chat first, so that the document changes behind it. */
async function withChat(p, chat) {
  const cur = getState().repo;
  const here = cur && cur.path === p.repo;
  if (here) await chatAgain(chat);
  try {
    const ok = await showPlace(p, null, chat.doc);
    if (ok === true && !here) await chatAgain(chat);
    return ok;
  } finally { setState({ drawerHeld: false }); }
}

async function showTab(p, doc = null) {
  const s = getState();
  setState({ missingFile: null, missingFileNote: null });
  const chat = s.chatReturn && s.chatReturn.tabId === s.activeTabId ? s.chatReturn : null;
  let tab = null;
  if (p.file) {
    tab = s.tabs.find((x) => x.id === p.tab && x.type === p.type)
      || s.tabs.find((x) => x.type === p.type && !x.independent && (x.type === 'paper' ? x.root : x.path) === p.path);
    if (!tab) {
      // Closed since: opened again, at its reading position. A paper opens as the paper it was, whichever of its files was shown.
      const r = await api.get('/api/fs/resolve', { repo: p.repo, file: p.path });
      if (r.fileStatus !== 'ok') return openDocument(r);
      tab = await openPath(p.path, { view: p.view || undefined });
      if (!tab) return false;
    }
    if (tab.type === 'paper') {
      // The side it showed, unless both are visible; its source file.
      const { view } = tab;
      updateTab(tab.id, {
        side: p.kind, ...(p.kind === 'src' ? { texFile: p.src } : {}),
        ...(p.kind === 'pdf' && view === 'tex' ? { view: p.view === 'split' ? 'split' : 'pdf' } : {}),
        ...(p.kind === 'src' && view !== 'tex' && view !== 'split' ? { view: p.view === 'split' ? 'split' : 'tex' } : {}),
      });
    }
    activateTab(tab.id);
    if (doc && getState().mobile) putBack(tab.id, doc.pos);
  } else setState({ activeTabId: null, docSplit: null });
  // It was left by a link in the chat: the chat is again at that message, too.
  if (chat && (chat.fromTabId || null) === (tab ? tab.id : null)) returnToChat();
  return true;
}

// ---------------------------------------------------------------------------
// The page starts (or signs in again).

const PAGE = {
  // Signed out, or a link handed to the desktop app: the address stays as it is.
  ready: (s = getState()) => !!(s.auth && s.auth.authenticated) && !(s.handoff && !s.repo),
  shown: shownPlace, address: addressOf, overlays, where: () => (getState().mobile ? documentPlace() : null), interrupted, parse: parseAddress, show: showPlace, follow: followAddress,
};

/**
 * Follow the address the page was opened with, before anything else changes
 * it: the place a reload shows again, or a link's target; then the address
 * follows the page. first(): what else the address may ask for (a
 * notification's link).
 */
export async function followPageAddress(first = null) {
  pausePlaces();
  if (!getState().handoff && !(first && await first())) {
    const saved = savedPlace();
    const a = parseAddress(location.hash);
    if (saved && (saved.repo || !a)) { if (saved.repo) await showPlace(saved); } else if (a) await followAddress(a);
  }
  startPlaces(PAGE);
}
