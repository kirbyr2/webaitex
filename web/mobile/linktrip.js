// A link in the chat on a phone (update40): the document goes to its place
// behind the chat, which then slides away to it, already drawn. When that
// takes longer than a second the chat goes anyway and the document says that
// it is loading. The chat keeps its entry in the history (places.js), with
// what it showed: Back opens it again as it was, over the document where that
// had been read.
import { getState, setState, subscribe } from '../store.js';
import { flushPosition, readingKey, selectConversation, shownConversation, updateTab } from '../actions.js';
import { goBack, holdPlaces, leaveChatEntry } from '../places.js';
import { chatList, readChatPlace } from '../chatplace.js';
import { viewerApis } from '../panes.js';
import { handledRequests } from '../readpos.js';
import { forgetPlaces } from '../linkplace.js';
import { showInChat } from './chattrail.js';
import { isTextField } from './viewport.js';

const PATIENCE = 1000; // ms the chat waits for the document
const KEYBOARD = 350; // ms a keyboard may take to go
const OPENING = 200; // ms the chat takes to cover the document (m-drawer-in)

const activeTab = (s = getState()) => (s.tabs || []).find((x) => x.id === s.activeTabId) || null;
const viewerOf = (id) => (viewerApis.get(id) || {}).current || null;
const frame = () => new Promise((r) => { requestAnimationFrame(() => r()); setTimeout(r, 60); });

/** Where the document shown is read: { id, pos }, or null. */
export function documentPlace() {
  const tab = activeTab();
  if (!readingKey(tab)) return null;
  flushPosition(tab.id);
  const now = activeTab();
  const viewer = viewerOf(tab.id);
  return { id: tab.id, pos: (viewer && viewer.capturePosition && viewer.capturePosition()) || (now.readPos ? { block: now.readPos, left: document.querySelector('.m-doc .md-scroll')?.scrollLeft || 0 } : { page: now.page || 1, frac: now.pageFrac || 0 }) };
}
/** Bring a document back to where it was read (documentPlace). */
export function putBack(id, pos) {
  if (!pos) return;
  const at = Date.now();
  if (pos.block) updateTab(id, { readPos: pos.block, previewReveal: { block: pos.block, left: pos.left, at } });
  else updateTab(id, { ...(pos.zoom ? { zoom: pos.zoom } : {}), scrollRequest: { page: pos.page, frac: pos.frac, left: pos.left, at, smooth: false, waits: true } });
}

/** The document in front shows what was asked of it, drawn. */
function shows(id) {
  const tab = activeTab();
  if (!tab || tab.id !== id) return false;
  if (tab.type === 'paper' || tab.type === 'pdf') { const viewer = viewerOf(id); return !!viewer && viewer.shows(tab.scrollRequest); }
  const el = document.querySelector('.m-doc');
  if (!el || !el.firstElementChild || el.querySelector('.pane-message:not(.error)')) return false;
  const req = tab.previewReveal;
  return !req || handledRequests.has(req) || req.at < performance.timeOrigin;
}

let trip = null; // { from, closed, tab, wait }: the link being followed
subscribe((s = getState()) => {
  const me = trip;
  if (!me) return;
  if (!s.mobile || !s.repo || s.repo.path !== me.repo) stop();
  else if (!me.closed && !s.mobileDrawer) close(me); // closed by hand meanwhile
  else if (me.closed && (s.mobileDrawer || (me.tab && s.activeTabId !== me.tab))) stop(); // the reader went on
});

function stop() {
  const me = trip;
  if (!me) return;
  trip = null;
  forgetPlaces();
  clearTimeout(me.timer);
  if (me.el) me.el.classList.remove('going');
  setState({ drawerHeld: false, documentLoading: false });
  me.release();
}

/** The mark of the place starts to fade when it is seen. */
function markAgain(id) {
  const tab = activeTab();
  if (!tab || tab.id !== id) return;
  const at = Date.now();
  if (tab.syncHighlight && at - tab.syncHighlight.at < 5000) updateTab(id, { syncHighlight: { ...tab.syncHighlight, at } });
  if (tab.previewReveal && tab.previewReveal.link && at - tab.previewReveal.at < 60_000) updateTab(id, { previewReveal: { ...tab.previewReveal, at } });
}

/** The chat slides away. ready: the document is at its place. */
function close(me, ready = false) {
  if (me.closed) return;
  me.closed = true;
  clearTimeout(me.timer);
  leaveChatEntry(me.from);
  setState((s) => ({ mobileDrawer: false, drawerLeaving: !!s.mobileDrawer, drawerHeld: false, documentLoading: !ready }));
}

/** What to come back to: the conversation and where it is read, and the document behind it. */
function leaving() {
  const panel = document.querySelector('.m-drawer .agent-panel');
  const agent = panel ? panel.dataset.agent : getState().activity;
  const conversation = shownConversation(agent);
  const list = panel && panel.querySelector('.messages');
  return { agent, conversation, place: list ? readChatPlace(list) : null, trail: getState().chatTrail || [], doc: documentPlace() };
}

/**
 * Follow a link of the chat: run(wanted) opens its document and goes to its
 * place, and resolves to { tab, went } or null (not possible, said so);
 * wanted(): false once the reader does something else.
 */
export async function followOnPhone(el, run) {
  const s = getState();
  if (!s.mobile || !s.repo || s.repo.directoryOnly || !s.mobileDrawer || s.mobilePane === 'files') return run(() => true);
  const from = trip && !trip.closed ? trip.from : leaving();
  if (trip) stop();
  const me = { from, el, repo: s.repo.path, closed: false, tab: null, release: holdPlaces() };
  trip = me;
  const wanted = () => trip === me;
  const before = s.activeTabId;
  el.classList.add('going');
  const typing = isTextField(document.activeElement);
  const height = document.documentElement.clientHeight + (window.visualViewport ? window.visualViewport.height : 0);
  if (typing) document.activeElement.blur();
  const tapped = performance.now();
  setState({ drawerHeld: true });
  me.timer = setTimeout(() => close(me), PATIENCE);
  let r = null;
  try { r = await run(wanted); } catch (e) { console.error(e); }
  if (!wanted()) return r;
  if (!r || !r.tab || (!r.went && r.tab.id === before)) { // nothing to show there: the chat stays
    const gone = me.closed;
    stop();
    if (gone) goBack();
    return r;
  }
  me.tab = r.tab.id;
  if (typing) {
    // The keyboard goes first: the document is as high as it will stay, and at its place in that height.
    while (wanted() && performance.now() - tapped < KEYBOARD && height === document.documentElement.clientHeight + (window.visualViewport ? window.visualViewport.height : 0)) await frame();
    await frame(); await frame();
    const tab = activeTab();
    if (wanted() && tab && tab.id === me.tab && tab.scrollRequest) updateTab(tab.id, { scrollRequest: { ...tab.scrollRequest, at: Date.now() } });
  }
  while (wanted() && !shows(me.tab)) await frame();
  await frame(); await frame();
  if (!wanted()) return r;
  markAgain(me.tab);
  await frame();
  if (!wanted()) return r;
  close(me, true);
  stop();
  return r;
}

let opening = null; // resolves the wait for the chat to cover the document
/** Back or Forward meanwhile: what waits is done at once. Where the document was read before a link still being followed, or null. */
export function interrupted() {
  if (opening) opening();
  const me = trip;
  stop();
  return me ? { doc: me.from.doc, closed: me.closed } : null;
}

/** The chat as it was when a link of it was followed (leaving), over the document, which changes once it is covered. */
export async function chatAgain({ agent, conversation, place, trail }) {
  setState({ activity: agent, lastAgent: agent, mobilePane: 'agent', mobileDrawer: true, drawerLeaving: false, drawerHeld: true, chatTrail: trail || [] });
  if (shownConversation(agent) !== conversation) selectConversation(agent, null, conversation);
  showInChat(agent, conversation, place);
  await new Promise((r) => { opening = r; setTimeout(r, OPENING); });
  opening = null;
}
