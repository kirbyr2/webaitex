// The frame around a page that runs (server/pages.js). The page can't be
// stopped from leaving for another address by its own rules, only by those of
// the document that holds it: this one. It passes on what the page's first
// script (inside.js) tells: to the workbench around it, or, in a browser tab
// of its own, to WebAiTeX in a new one.
/* global PAGE */
(function around({ key, src, go }) {
  let set = {};
  try { set = JSON.parse(decodeURIComponent(location.hash.slice(1))) || {}; } catch { /* none */ }
  const words = { blocked: 'Something from the internet was blocked: this page runs without network access.', leave: 'This link leads to another site:', open: 'Open', close: 'Close', ...set.words };
  if (set.dark) document.documentElement.className = 'dark';
  const app = window.parent === window ? null : window.parent;
  const say = (m) => { if (app) app.postMessage({ webaitexPage: m }, '*'); };
  let frame = document.querySelector('iframe');
  let port = null;
  let top = 0;
  let version = 0;
  let anchor = set.anchor || null;

  const bars = document.getElementById('bars');
  const bar = (kind, text, button = null) => {
    bars.querySelector(`.${kind}`)?.remove();
    const el = document.createElement('div');
    el.className = `bar ${kind}`;
    el.setAttribute('role', 'status');
    const say1 = document.createElement('span');
    say1.textContent = text;
    el.append(say1);
    const add = (label, run, name) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.dataset.action = name; b.addEventListener('click', () => { el.remove(); run?.(); }); el.append(b); return b; };
    if (button) add(words.open, button, 'open-site');
    const x = add('×', null, 'close-bar');
    x.setAttribute('aria-label', words.close);
    bars.append(el);
  };

  let told = false; // (one line, once for each version of the page)
  const heard = (e) => {
    const m = e.data;
    if (typeof m === 'number') { say({ pong: m }); return; }
    if (typeof m.top === 'number') { top = m.top; return; }
    if (m.blocked) { if (!told) { told = true; bar('blocked', words.blocked); } return; }
    if (typeof m.link !== 'string' || (navigator.userActivation && !navigator.userActivation.isActive)) return;
    const to = m.link.startsWith('//') ? `https:${m.link}` : m.link;
    if (/^(https?|mailto):/i.test(to)) { bar('leave', `${words.leave} ${to}`, () => window.open(to, '_blank', 'noopener,noreferrer')); return; }
    if (app) say({ link: to, background: !!m.background });
    else window.open(`${go}?to=${encodeURIComponent(to)}`, '_blank', 'noopener');
  };

  const show = () => {
    const next = frame.cloneNode(false);
    next.src = `${src}${version ? `?v=${version}` : ''}`;
    frame.replaceWith(next); // (a new frame each time: no step in the browser's history)
    frame = next;
    port = null;
    told = false;
    bars.textContent = '';
  };
  window.addEventListener('message', (e) => {
    if (e.source === frame.contentWindow) {
      if (!e.data || e.data.webaitexPage !== key || !e.ports[0]) return;
      port = e.ports[0];
      port.onmessage = heard;
      if (anchor) port.postMessage({ anchor }); else if (version && top) port.postMessage({ top });
      anchor = null;
      say({ ready: true });
      return;
    }
    const m = app && e.source === app && e.data && e.data.webaitexPage;
    if (!m) return;
    if (typeof m.ping === 'number') { if (port) port.postMessage(m.ping); else say({ pong: m.ping }); } // (while the page is loading, this one answers)
    if (m.reload) { version += 1; show(); }
    if (m.anchor) { if (port) port.postMessage({ anchor: m.anchor }); else anchor = m.anchor; }
    if (m.focus) frame.contentWindow.focus();
  });
  say({ here: true });
  show();
}(PAGE));
