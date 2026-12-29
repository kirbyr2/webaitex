// The browser's history, in one place (update39). Each place shown (a
// repository's document, a repository without one, an ordinary folder, the
// repository list) has an entry, so Back and Forward go through them. On a
// phone, what lies over the document (the agent chat or the files, the
// conversations left by a link to a reply, Settings) has an entry of its own
// in front of its place's: Back closes it first; closed another way, its
// entry goes too. Only a chat left by a link to a document keeps its entry
// (update40), with what it showed (`chat`): Back opens it again; the document
// has the next one (`link`), also when it is the one that was behind the chat.
//
// Nothing here knows what a place is: web/address.js says what is shown now
// (shown), how to show an entry's place again (show) and what an address
// typed by hand asks for (follow). The page changes as it always did; after
// each change of the store the entry is compared with what is shown.
import { subscribe } from './store.js';

/**
 * What becomes of the history when `b` is shown where `a` was: 'none',
 * 'replace' (the entry names it now) or 'push' (an entry of its own). Places:
 * { repo, folder, tab, type, path, file, kind, … }, see shownPlace().
 */
export function historyStep(a, b, visible = []) {
  if (!a) return 'replace';
  if (samePlace(a, b)) return 'none';
  if ((a.repo || null) !== (b.repo || null) || (a.folder || null) !== (b.folder || null)) return 'push';
  // The same file again: another tab of it, or its other view.
  if (a.file === b.file) return 'replace';
  // Within a tab: its PDF and its source are one place, and a renamed file is the same one; only another source file is another.
  if (a.tab && a.tab === b.tab) return a.type === 'paper' && a.kind === 'src' && b.kind === 'src' ? 'push' : 'replace';
  // The other half of a side-by-side view was shown already.
  if (b.tab && visible.includes(b.tab)) return 'replace';
  return 'push';
}
const sorted = (p) => JSON.stringify(p, Object.keys(p || {}).sort());
export const samePlace = (a, b) => sorted(a) === sorted(b);

let page = null; // { ready, shown, address, overlays, show, follow }
// The entry the browser is at: { i: its number from this window's first, over: what lies over its place, place, chat, link }.
let cur = null;
let visible = []; // the tabs shown beside each other with it
let own = null; // a history.go() of ours still to be answered: { i, timer }
let held = 0; // a place is being shown in several steps: one change when they are done
let turn = 0; // the last Back, Forward or address typed wins
let correct = false; // the next change is no new place
let queued = false;
const readAt = new Map(); // where the document of a `link` entry was read when it was left: i -> page.where()

const read = () => { const e = history.state && history.state.webaitex; return e && Number.isInteger(e.i) ? e : null; };
const base = (e) => e.i - e.over;
function write(how, e) {
  cur = e;
  history[how === 'push' ? 'pushState' : 'replaceState']({ webaitex: e }, '', e.place ? page.address(e.place) : location.href);
}
/** Go to the entry `n` before (or after) this one ourselves; what follows waits for the browser. */
function travel(n) {
  own = { i: cur.i + n, timer: setTimeout(() => { own = null; cur = read() || cur; settle(); }, 1500) };
  history.go(n);
}

/** Bring the history in step with what is shown. */
function settle() {
  queued = false;
  if (!page || held || own || !page.ready()) return;
  const now = page.shown();
  if (now) { // (null: a comparison, which has no place of its own)
    const how = correct ? (samePlace(cur.place, now.place) ? 'none' : 'replace') : historyStep(cur.place, now.place, visible);
    if (how === 'push' && cur.over === 1) write('replace', { i: cur.i, over: 0, place: now.place }); // its overlay closed as it was shown: that entry is free
    else if (how !== 'none' && cur.over && !(correct && cur.chat)) { travel(-cur.over); return; } // below what lies over it first
    else if (how === 'push') write('push', { i: cur.i + 1, over: 0, place: now.place });
    else if (how === 'replace' || page.address(cur.place) !== location.href) write('replace', { ...cur, place: now.place });
    visible = now.visible;
  }
  correct = false;
  const over = page.overlays().length;
  while (cur.over < over) write('push', { i: cur.i + 1, over: cur.over + 1, place: cur.place });
  if (cur.over > over) travel(over - cur.over);
}
function queue() {
  if (queued || !page) return;
  queued = true;
  queueMicrotask(settle);
}

/** Show something in several steps (another repository, then its file): one change of the history, at the end. */
export async function inOnePlace(run) {
  held += 1;
  try { return await run(); } finally { held -= 1; queue(); }
}
/** The same without an end known yet: until the function returned is called. */
export function holdPlaces() {
  held += 1;
  let done = false;
  return () => { if (done) return; done = true; held -= 1; correct = true; queue(); };
}
/** A link in the chat over the document was followed: the chat stays at its entry, and what is shown now has the next one. */
export function leaveChatEntry(chat) {
  if (!page || !page.ready()) return;
  const now = page.shown();
  write('replace', { ...cur, chat });
  write('push', { i: cur.i + 1, over: 0, place: now ? now.place : cur.place, link: true });
  if (now) visible = now.visible;
}
/** What changes next is no new place (a file renamed, a repository's tabs restored). */
export function correctPlace() { correct = true; queue(); }

/** The browser moved: Back, Forward, an address typed by hand (or a link to one). */
function moved() {
  if (!page) return;
  const e = read();
  if (own && e && e.i === own.i) { clearTimeout(own.timer); own = null; cur = e; settle(); return; }
  if (!page.ready()) return; // signed out: followed once signed in
  if (!e) { typed(); return; }
  if (e.i === cur.i) return; // (hashchange after popstate)
  const from = cur;
  const dir = Math.sign(e.i - from.i);
  const stopped = page.interrupted(); // a link still being followed: the document may have moved already
  if (from.link) readAt.set(from.i, page.where());
  cur = e;
  const same = base(e) === base(from);
  // At once, the topmost first: another Back may come before the page has been drawn again.
  const over = page.overlays();
  while (over.length > (same ? e.over : 0)) over.pop()();
  const again = e.chat && (!same || dir > 0) ? e.chat : null; // a chat left by a link
  if (same && !again) {
    if (stopped) go(() => page.show(e.place, null, stopped.doc)); else queue();
    return;
  }
  if (!e.place) { follow(); return; } // (typed, and the page was reloaded before it had been followed)
  const now = page.shown();
  if (now && samePlace(now.place, e.place) && !again && !e.link) {
    // Nothing would change (an address typed for what was shown, a file closed and opened): one further, but not out of the page.
    if (dir > 0 || base(e) > 0) history.go(dir);
    return;
  }
  go(() => page.show(e.place, again, e.link ? readAt.get(e.i) : null), from.i - e.i);
}

/** An address the browser itself went to: its entry is the next one. */
function typed() {
  write('replace', { i: cur.i + 1, over: 0, place: null });
  follow();
}
function follow() {
  const a = page.parse(location.hash);
  if (a) go(() => page.follow(a)); else correctPlace(); // another fragment asks for nothing
}

/** Show what an entry says. When that isn't possible the entry names what stays shown; back: to where we were instead, to try again. */
async function go(run, back = 0) {
  const mine = ++turn;
  held += 1;
  let ok;
  try { ok = await run(); } catch (e) { console.error(e); ok = false; } finally { held -= 1; }
  if (mine !== turn) { queue(); return; }
  if (ok === 'later' && back) { travel(back); return; }
  correct = true;
  settle();
}

let listening = false;
/** The page has followed the address it was opened with: from now on the address follows the page. */
export function startPlaces(p) {
  page = p;
  if (!listening) {
    listening = true;
    window.addEventListener('popstate', moved);
    window.addEventListener('hashchange', moved);
    subscribe(queue);
  }
  own = null;
  const e = read();
  cur = e || { i: cur ? cur.i + 1 : 0, over: 0, place: null };
  correct = true;
  settle();
}
/** The address is about to be followed (the page starts, or signs in again): leave it alone until startPlaces. */
export function pausePlaces() { page = null; }

/** The place this window's entry holds: a reload shows it again. Null for an address opened anew. */
export function savedPlace() {
  const e = read();
  return e ? e.place : null;
}

/** Back and Forward, as the browser's buttons do them (the shortcuts; the menu and the mouse in the desktop app). */
export const goBack = () => history.back();
export const goForward = () => history.forward();
