// A direct link opened in a browser: a small floating prompt offers to open
// it in the WebAiTeX desktop app (its webaitex:// form). A web page cannot
// tell whether the app is installed, so the prompt always offers it, built
// from the page's own address with no request to the server: it also shows
// on the sign-in screen, where the desktop app may already be signed in. The
// link's target stays in the address bar through a browser sign-in.
//
// Never on phones and tablets, inside the desktop app, or for anything but a
// link opened from outside (update39): not after a reload, on Back, in a
// window this app opened, or while moving between files. "Always open in the app"
// hands later direct links to the app at once; the tab then says so and
// offers to stay in the browser.
import { useEffect, useRef, useState } from 'preact/hooks';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { desktop } from '../desktop.js';
import { parseDirectLink, writeAddress, writeWebaitexLink } from '../../shared/links.js';
import { followPageAddress } from '../address.js';
import { openedByUs } from '../links.js';
import { savedPlace } from '../places.js';

const PREF = 'webaitex-open-in-app'; // 'always' | 'never' | absent
const INSTALL_GUIDE = 'https://github.com/kirbyr2/webaitex/blob/main/README.md#desktop-apps';
const DISMISS_MS = 10000;
const NO_RESPONSE_MS = 2500;

const pref = () => { try { return localStorage.getItem(PREF); } catch { return null; } };
const setPref = (v) => { try { if (v) localStorage.setItem(PREF, v); else localStorage.removeItem(PREF); } catch { /* private window */ } };

/** Phones and tablets (no desktop app can open the link there). */
function handheld() {
  const ua = navigator.userAgent || '';
  if (/Android|iPhone|iPad|iPod|Mobile|Silk|Kindle/i.test(ua)) return true;
  if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return true; // iPadOS
  return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches && !window.matchMedia('(any-pointer: fine)').matches);
}

/**
 * The webaitex:// form of the address this page was opened with, or null when
 * it is not a direct link (also for a notification's link: its repository).
 */
export function appLinkForPage(href = location.href) {
  const u = new URL(href);
  const notice = u.searchParams.has('notify') ? u.searchParams.get('repo') : null;
  const p = parseDirectLink(notice ? `${u.origin}/${writeAddress({ repo: notice })}` : href);
  return p.ok ? writeWebaitexLink({ server: p.server, repo: p.repo, file: p.file, rel: p.repo }, null) : null;
}

/** Opened from outside: a link clicked elsewhere, or an address typed in a new tab. */
function fromOutside() {
  const [nav] = performance.getEntriesByType('navigation');
  return !openedByUs() && !savedPlace() && (!nav || nav.type === 'navigate');
}

/** Launch the app's link, and report whether the page lost focus (the app, or the browser's own prompt, took over). */
function launch(link) {
  return new Promise((resolve) => {
    let left = false;
    const away = () => { left = true; };
    window.addEventListener('blur', away);
    document.addEventListener('visibilitychange', away);
    const a = document.createElement('a');
    a.href = link;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => {
      window.removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', away);
      resolve(left);
    }, NO_RESPONSE_MS);
  });
}

// Decided once per page load, before the first render.
let decided = null;
function decide() {
  if (decided) return decided;
  decided = { kind: null };
  if (desktop || handheld() || !fromOutside() || pref() === 'never') return decided;
  let link = null;
  try { link = appLinkForPage(); } catch { link = null; }
  if (!link) return decided;
  decided = { kind: pref() === 'always' ? 'handoff' : 'prompt', link };
  // Always open in the app: the browser does not open the target unless the user stays.
  if (decided.kind === 'handoff') setState({ handoff: { link } });
  return decided;
}

/** Call before the page opens its link target (main.jsx). */
export function decideOpenInApp() { return decide(); }

export function OpenInAppPrompt() {
  const d = decide();
  const [phase, setPhase] = useState(d.kind === 'prompt' ? 'offer' : d.kind === 'handoff' ? 'handoff' : null); // offer | waiting | install | handoff | handoff-silent | null
  const [hover, setHover] = useState(false);
  const ref = useRef();
  const handoff = useStore((s) => s.handoff || null);

  // The prompt goes away by itself (paused while the pointer is over it) and as soon as the user works in the page.
  useEffect(() => {
    if (phase !== 'offer' || hover) return undefined;
    const h = setTimeout(() => setPhase(null), DISMISS_MS);
    return () => clearTimeout(h);
  }, [phase, hover]);
  useEffect(() => {
    if (phase !== 'offer' && phase !== 'install') return undefined;
    const work = (e) => { if (ref.current && !ref.current.contains(e.target)) setPhase(null); };
    const t0 = setTimeout(() => { document.addEventListener('pointerdown', work, true); document.addEventListener('keydown', work, true); }, 300);
    return () => { clearTimeout(t0); document.removeEventListener('pointerdown', work, true); document.removeEventListener('keydown', work, true); };
  }, [phase]);
  // Always open in the app: hand off at once.
  useEffect(() => {
    if (phase !== 'handoff') return;
    launch(d.link).then((left) => { if (!left) setPhase('handoff-silent'); });
  }, []);

  const stay = () => { setState({ handoff: null }); setPhase(null); if (getState().auth && getState().auth.authenticated) followPageAddress(); };
  if (!phase) return null;
  if (phase === 'handoff' || phase === 'handoff-silent') {
    if (!handoff) return null;
    return (
      <div class="open-in-app handoff" role="status" data-open-in-app="handoff">
        <div class="oia-title">{t('Opened in the WebAiTeX app')}</div>
        {phase === 'handoff-silent' && <div class="small">{t('The app did not respond. If it is not installed on this computer, turn this off and keep working in the browser.')}</div>}
        <div class="oia-actions">
          <button class="btn small primary" data-action="stay-in-browser" onClick={stay}>{t('Stay in the browser')}</button>
          <button class="btn small" data-action="stop-open-in-app" onClick={() => { setPref(null); stay(); }}>{t('Stop opening links in the app')}</button>
        </div>
      </div>
    );
  }
  return (
    <div class="open-in-app" role="dialog" aria-label={t('Open with the WebAiTeX app on this computer')} ref={ref} data-open-in-app={phase}
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <div class="oia-title">{t('Open with the WebAiTeX app on this computer')}</div>
      {phase === 'install' && <div class="small">{t('Nothing happened?')} <a href={INSTALL_GUIDE} target="_blank" rel="noopener">{t('Install the WebAiTeX desktop app')}</a></div>}
      <div class="oia-actions">
        <button class="btn small primary" data-action="open-in-app" disabled={phase === 'waiting'}
          onClick={async () => { setPhase('waiting'); const left = await launch(d.link); setPhase(left ? null : 'install'); }}>{t('Open in app')}</button>
        <button class="btn small linkish" data-action="always-open-in-app" onClick={async () => { setPref('always'); setPhase('waiting'); const left = await launch(d.link); setPhase(left ? null : 'install'); }}>{t('Always open in the app')}</button>
        <button class="btn small linkish muted" data-action="never-open-in-app" onClick={() => { setPref('never'); setPhase(null); }}>{t('Don’t show again')}</button>
      </div>
    </div>
  );
}
