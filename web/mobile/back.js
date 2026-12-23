// The browser's Back (Android's button or gesture, a swipe from the left edge
// in Safari) closes what lies over the document on a phone: the agent chat or
// the files, and Settings over them. Each gets an entry in the page's history
// while it is open; closed another way, its entry goes too.

let depth = 0; // entries of ours in front of the page's own
let closers = []; // what lies over the document, the topmost last
let own = 0; // history.go() of ours still to be answered
let href = null;

function onPop() {
  if (own) {
    own -= 1;
    // (The address may have changed while the entry was open: another repository.)
    if (!own && href && href !== location.href) history.replaceState(history.state, '', href);
    href = null;
    sync();
    return;
  }
  if (!depth) return;
  depth -= 1;
  // (Off the list at once: another Back may come before the page has been drawn again.)
  while (closers.length > depth) closers.pop()();
}

function sync() {
  if (own) return;
  while (depth < closers.length) { depth += 1; history.pushState({ webaitexOver: depth }, '', location.href); }
  if (depth > closers.length) {
    const n = depth - closers.length;
    depth = closers.length;
    own = 1;
    href = location.href;
    history.go(-n);
  }
}

let listening = false;
/** What lies over the document now, as functions that close it (the topmost last). */
export function setOverlays(list) {
  if (!listening) { listening = true; window.addEventListener('popstate', onPop); }
  closers = [...list];
  sync();
}
