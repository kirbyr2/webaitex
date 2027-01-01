// The first script of a page that runs (server/pages.js puts it before
// everything the file itself has). It gives the page what its sandbox takes
// away but pages expect (localStorage, for as long as the page is shown),
// takes away what the browser's rules leave open (WebRTC, frames of its own),
// and tells the frame around it three things: that the page still answers,
// which link the user clicked, and what was blocked. `key` proves that it is
// this script that speaks: the page's own scripts never see it.
/* global RTCPeerConnection */
(function inside(key) {
  const me = document.currentScript;
  if (me) me.remove();
  const line = new MessageChannel();
  const tell = line.port1.postMessage.bind(line.port1);
  const dataOf = Object.getOwnPropertyDescriptor(MessageEvent.prototype, 'data').get;
  const apply = Reflect.apply;

  // ---- Storage, in memory.
  const storage = () => {
    const items = new Map();
    const api = {
      getItem: (k) => (items.has(String(k)) ? items.get(String(k)) : null),
      setItem: (k, v) => { items.set(String(k), String(v)); },
      removeItem: (k) => { items.delete(String(k)); },
      clear: () => { items.clear(); },
      key: (i) => [...items.keys()][i] ?? null,
    };
    return new Proxy(api, {
      get: (o, k) => (k === 'length' ? items.size : k in o ? o[k] : typeof k === 'string' && items.has(k) ? items.get(k) : undefined),
      set: (o, k, v) => { items.set(String(k), String(v)); return true; },
      has: (o, k) => k in o || items.has(String(k)),
      deleteProperty: (o, k) => { items.delete(String(k)); return true; },
      ownKeys: () => [...items.keys()],
      getOwnPropertyDescriptor: (o, k) => (items.has(String(k)) ? { value: items.get(String(k)), writable: true, enumerable: true, configurable: true } : undefined),
    });
  };
  const give = (on, name, get, set) => { try { Object.defineProperty(on, name, { configurable: true, get, set }); } catch { /* as it is */ } };
  const local = storage();
  const session = storage();
  give(window, 'localStorage', () => local);
  give(window, 'sessionStorage', () => session);
  give(document, 'cookie', () => '', () => {});

  // ---- Ways out that the content security policy does not close.
  for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'WebTransport']) { try { delete window[name]; } catch { /* as it is */ } if (window[name]) give(window, name, () => undefined); }
  // A frame of the page's own would have them again: it goes before it loads.
  const FRAMES = 'iframe, frame, object, embed';
  const watch = new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) clear(n); });
  const clear = (n) => {
    if (n.nodeType !== 1) return;
    if (n.shadowRoot) look(n.shadowRoot);
    for (const e of n.querySelectorAll('*')) { if (e.shadowRoot) look(e.shadowRoot); if (e.matches(FRAMES)) e.remove(); }
    if (n.matches(FRAMES)) n.remove();
  };
  const look = (root) => { watch.observe(root, { childList: true, subtree: true }); for (const e of [...root.children]) clear(e); };
  watch.observe(document, { childList: true, subtree: true });
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function attachShadow(...args) { const root = apply(attach, this, args); watch.observe(root, { childList: true, subtree: true }); return root; };

  // ---- Links. One within the page is the browser's; every other goes to the frame, and only a click of the user's.
  const follow = (e) => {
    if (e.type === 'click' ? e.button !== 0 : e.button !== 1) return;
    const a = e.composedPath().find((n) => n.nodeType === 1 && /^(a|area)$/i.test(n.localName));
    const href = a && (a.getAttribute('href') ?? a.getAttributeNS('http://www.w3.org/1999/xlink', 'href'));
    if (href == null || a.hasAttribute('download')) return;
    const to = href.trim();
    if (!to || to.startsWith('#') || /^javascript:/i.test(to)) return;
    if (!e.isTrusted) { e.preventDefault(); return; } // (the script's own: it would only lead the page into the wall)
    let own = false; // the page does something else with the click
    e.preventDefault();
    e.preventDefault = () => { own = true; };
    Object.defineProperty(e, 'defaultPrevented', { get: () => own });
    const background = e.type === 'auxclick' || (/Mac|iP/.test(navigator.platform) ? e.metaKey : e.ctrlKey);
    setTimeout(() => { if (!own) tell({ link: to, background: background && !e.shiftKey }); }, 0);
  };
  window.addEventListener('click', follow, true);
  window.addEventListener('auxclick', follow, true);

  // ---- Forms lead nowhere (the page's own handlers still run): sent, one would only put an error in the page's place.
  window.addEventListener('submit', (e) => e.preventDefault());
  HTMLFormElement.prototype.submit = function submit() {};

  // ---- What was blocked, if it is on the internet.
  document.addEventListener('securitypolicyviolation', (e) => {
    if (!e.isTrusted) return;
    try { const u = new URL(e.blockedURI); if (/^(https?|wss?):$/.test(u.protocol) && u.host !== location.host) tell({ blocked: true }); } catch { /* inline, eval, data */ }
  }, true);

  // ---- Where the page is read, for when a new version of it is shown.
  let last = 0;
  window.addEventListener('scroll', () => { const now = Date.now(); if (now - last > 200) { last = now; setTimeout(() => tell({ top: window.scrollY }), 250); } }, { passive: true });
  const ready = (fn) => { if (document.readyState === 'complete') fn(); else window.addEventListener('load', () => setTimeout(fn, 0), { once: true }); };
  line.port1.onmessage = (e) => {
    const m = apply(dataOf, e, []);
    if (typeof m === 'number') tell(m);
    else if (m.top) ready(() => window.scrollTo(0, m.top));
    else if (m.anchor) ready(() => { const el = document.getElementById(m.anchor) || document.getElementsByName(m.anchor)[0]; if (el) el.scrollIntoView(); });
  };
  window.parent.postMessage({ webaitexPage: key }, '*', [line.port2]);
}('KEY'));
