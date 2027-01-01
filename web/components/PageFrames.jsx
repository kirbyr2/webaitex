// The frames of the interactive pages that run (update46, pages.js). They lie
// over the workbench's layout, each on the place its tab's Preview keeps free
// for it (PageSlot), instead of inside the tab: a frame that is moved in the
// page starts anew, and a page keeps what was done in it while another tab or
// its Source is shown. What is inside is shut in: see server/pages.js.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useStore, getState, subscribe } from '../store.js';
import { t } from '../i18n.js';
import { api } from '../api.js';
import { isDark } from '../colorscheme.js';
import { loadText } from '../doccache.js';
import { errorToast, focusSplitPane, updateTab, validSplit } from '../actions.js';
import { isExplainPage } from '../../shared/explain.js';
import { setZone } from '../focuszone.js';
import { openPageLink } from '../filerefs.js';
import { mark, runPage, setPage, stopPage, unmark } from '../pages.js';
import { IconPlay, IconStop } from './icons.jsx';

const PING_MS = 1000;
const PATIENCE = 5; // unanswered pings until a page counts as hanging
const SANDBOX = 'allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox'; // (the page inside gets less)

const tabOf = (id) => (getState().tabs || []).find((x) => x.id === id) || null;

/** What the frame around the page is told in its address: the words of its own lines, in this language, the colors, an anchor. */
const frameSettings = (anchor = null) => `#${encodeURIComponent(JSON.stringify({
  words: {
    blocked: t('Something from the internet was blocked: this page runs without network access.'),
    leave: t('This link leads to another site:'), open: t('Open'), close: t('Close'),
  },
  ...(isDark() ? { dark: true } : {}), ...(anchor ? { anchor } : {}),
}))}`;
const openFrame = (repo, path) => api.post('/api/page/token', { repo: repo.path, path, directoryOnly: repo.directoryOnly || undefined });

/** Open in browser for a page of explain/: the same page with the same limits, in a tab of its own. */
export async function openPageInBrowser(path) {
  const r = await openFrame(getState().repo, path);
  window.open(`${r.frame}${frameSettings()}`, '_blank', 'noopener');
}

// ---------------------------------------------------------------------------
// The places.

const slots = new Map(); // tab id -> the element its page lies on
const movers = new Set();
const moved = () => { for (const fn of movers) fn(); };

function PageSlot({ id }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const el = ref.current;
    slots.set(id, el);
    moved();
    return () => { if (slots.get(id) === el) { slots.delete(id); moved(); } };
  }, [id]);
  return <div class="page-slot" ref={ref} data-page-slot={id} />;
}

/** The Preview of a page: where it runs, or why it waits. */
export function PagePane({ tab }) {
  const page = useStore((s) => (s.pages || {})[tab.id] || null);
  if (page && page.on) return <PageSlot key={tab.id} id={tab.id} />;
  if (!page || !page.ask) return <div class="pane-message">{t('Loading…')}</div>;
  return (
    <div class="page-ask" role="status">
      <p>{page.error || t('This page may have stopped responding, so it does not start by itself.')}</p>
      <button class="btn primary" data-action="run-page" onClick={() => runPage(tab)}><IconPlay size={14} /> {t('Run')}</button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The frames.

/** All running pages. Kept first in the workbench, so that no change of the layout moves it; a point without a size, so that it covers nothing but what its pages cover (a layer over the chat makes its scroll bar jump back while it is dragged). */
export function PageFrames() {
  const pages = useStore((s) => s.pages || null);
  const on = Object.entries(pages || {}).filter(([, p]) => p.on);
  return on.length > 0 && (
    <div class="page-frames">
      {on.map(([id, p]) => <PageFrame key={`${id}:${p.run}`} id={id} page={p} />)}
    </div>
  );
}

function PageFrame({ id, page }) {
  const repo = useStore((s) => s.repo);
  const fsChange = useStore((s) => s.fsChange);
  const title = useStore(() => (tabOf(id) || {}).title || '');
  const ref = useRef();
  const frame = useRef();
  const [src, setSrc] = useState(null);
  const live = useRef({ here: false, unanswered: 0, until: 0, text: null, anchor: 0 });
  const tell = (m) => { const w = frame.current && frame.current.contentWindow; if (w) w.postMessage({ webaitexPage: m }, '*'); };
  const load = () => openFrame(repo, page.path).then((r) => {
    live.current.here = false;
    live.current.until = Date.now() + r.ttlMs - 60_000;
    const { anchor } = (getState().pages || {})[id] || {};
    if (anchor) live.current.anchor = anchor.at;
    setSrc(r.frame + frameSettings(anchor && anchor.name));
  }).catch((e) => { const tab = tabOf(id); if (!tab) return; stopPage(tab, e.message); if (!isExplainPage(page.path)) errorToast(e); });
  useEffect(() => { load(); loadText(repo.path, page.path).then((r) => { if (live.current.text == null) live.current.text = r.text; }, () => {}); }, []);

  // On its place: the slot's, wherever that is now.
  useLayoutEffect(() => {
    let queued = 0;
    let seen = null;
    const put = () => {
      queued = 0;
      const el = ref.current;
      const slot = slots.get(id) || null;
      if (slot !== seen) { if (seen) ro.unobserve(seen); if (slot) ro.observe(slot); seen = slot; }
      const r = slot && slot.getBoundingClientRect();
      el.classList.toggle('away', !r || !r.width);
      if (!r || !r.width) return;
      const box = el.parentElement.getBoundingClientRect();
      Object.assign(el.style, { left: `${r.left - box.left}px`, top: `${r.top - box.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    };
    const ro = new ResizeObserver(() => put());
    const later = () => { queued ||= requestAnimationFrame(put); };
    ro.observe(ref.current.parentElement.parentElement);
    movers.add(put);
    const off = subscribe(later); // (a pane that changed sides keeps its size)
    put();
    return () => { ro.disconnect(); movers.delete(put); off(); cancelAnimationFrame(queued); };
  }, []);

  // What the frame says: it is there, the page answers, a link was clicked.
  useEffect(() => {
    const me = live.current;
    const onMessage = (e) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const m = e.data && e.data.webaitexPage;
      if (!m || typeof m !== 'object') return;
      if (m.here || m.ready || typeof m.pong === 'number') {
        me.here = true;
        me.unanswered = 0;
        if (((getState().pages || {})[id] || {}).stuck) setPage(id, { stuck: false });
        return;
      }
      // (Only a click of the user's: the browser counts one in the page as one here.)
      if (typeof m.link === 'string' && m.link.length < 4096 && (!navigator.userActivation || navigator.userActivation.isActive)) openPageLink(page.path, m.link, !!m.background);
    };
    window.addEventListener('message', onMessage);
    // The page is asked each second whether it is still there; the mark says that it was (pages.js).
    const beat = () => {
      if (document.visibilityState === 'hidden') return;
      if (me.here) { me.unanswered += 1; tell({ ping: me.unanswered }); }
      const stuck = me.unanswered > PATIENCE;
      if (stuck && !((getState().pages || {})[id] || {}).stuck) setPage(id, { stuck: true });
      mark(id, page, stuck);
    };
    const timer = setInterval(beat, PING_MS);
    const leave = () => { if (me.unanswered < 2) unmark(id); }; // (the last one may still be on its way)
    const shown = () => { if (document.visibilityState === 'hidden') leave(); else { me.unanswered = 0; beat(); } };
    document.addEventListener('visibilitychange', shown);
    window.addEventListener('pagehide', leave);
    return () => {
      clearInterval(timer);
      window.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', shown);
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, []);

  // A click in the page is one in its tab: the focused pane, and menus close. (The window only sees that its focus went there.)
  useEffect(() => {
    const onBlur = () => setTimeout(() => {
      const el = frame.current;
      if (!el || document.activeElement !== el) return;
      const split = validSplit();
      const side = split && (split.left === id ? 'left' : split.right === id ? 'right' : null);
      if (side) focusSplitPane(side);
      el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, button: 0 }));
      setZone({ kind: 'doc', pane: 'preview', tabId: id });
    }, 0);
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  // The file changed (the agent's, or edits saved in Source): the new version, where the old one was read.
  useEffect(() => {
    if (!fsChange || !fsChange.paths.includes(page.path)) return;
    const me = live.current;
    loadText(repo.path, page.path).then((r) => {
      if (r.text === me.text) return;
      me.text = r.text;
      me.unanswered = 0;
      if (((getState().pages || {})[id] || {}).stuck) setPage(id, { stuck: false });
      if (Date.now() < me.until && frame.current) tell({ reload: true }); else load();
    }, () => {});
  }, [fsChange]);
  useEffect(() => {
    if (!page.anchor || page.anchor.at === live.current.anchor || !src) return;
    live.current.anchor = page.anchor.at;
    tell({ anchor: page.anchor.name });
  }, [page.anchor, src]);

  const stop = () => { const tab = tabOf(id); const view = tab && stopPage(tab); if (view) updateTab(id, { view }); };
  return (
    <div class="page-frame away" ref={ref} data-page={id}>
      {page.stuck && <div class="file-banner warn page-stuck" role="alert"><span>{t('This page does not respond.')}</span><button class="btn small" data-action="stop-page" onClick={stop}><IconStop size={14} /> {t('Stop')}</button></div>}
      <div class="page-edge top" /><div class="page-edge side" />
      {src && <iframe key={src} ref={frame} title={title} sandbox={SANDBOX} referrerpolicy="no-referrer" src={src} />}
    </div>
  );
}
