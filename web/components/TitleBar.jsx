// The desktop app's title bar (update28), drawn by the page where the app
// hides the native one (macOS keeps its traffic lights, Windows its window
// controls as an overlay). Repository name, then one button: status dot,
// server address and ▾, vertically centred side by side (update29), opening
// the Servers menu (switch this window, Manage Servers…); and ⟳ Reload
// entire page. The dot follows the kind saved in the app: the connection for
// Another server (green connected, yellow connecting, red disconnected; the
// round-trip time of one ping on demand), the backend for This computer
// (running, starting, stopped).
import { useEffect, useRef, useState } from 'preact/hooks';
import { desktop } from '../desktop.js';
import { live } from '../api.js';
import { t } from '../i18n.js';
import { useStore } from '../store.js';

export const hasTitleBar = () => !!(desktop && (desktop.titleBar === 'darwin' || desktop.titleBar === 'win32'));

if (typeof document !== 'undefined' && hasTitleBar()) {
  document.body.classList.add('has-titlebar', `titlebar-${desktop.titleBar}`);
}

const RELOAD_SVG = <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 8a5.2 5.2 0 1 1-1.6-3.75" /><path d="M13.3 2.6v3.2h-3.2" /></svg>;

/** The dot, its words (tooltip and accessible name) and the text on the right of the current server's menu row. */
export function titleStatus({ local, run, phase, conn, rtt, signedIn }) {
  if (local) {
    if (run) {
      if (phase === 'running') return { dot: 'green', text: t('Local backend running'), side: t('Running') };
      if (phase === 'starting') return { dot: 'yellow', text: t('Local backend starting'), side: t('Starting…') };
      if (phase === 'restarting') return { dot: 'yellow', text: t('Local backend restarting'), side: t('Restarting…') };
      if (phase === 'failed') return { dot: 'red', text: t('Local backend failed to start'), side: t('Failed to start') };
      return { dot: 'red', text: t('Local backend stopped'), side: t('Stopped') };
    }
    // A local-mode backend the app didn't start: whether this window reaches it.
    if (conn === 'connected' || (!signedIn && conn === 'idle')) return { dot: 'green', text: t('Local backend running'), side: t('Running') };
    if (conn === 'disconnected') return { dot: 'red', text: t('Local backend not reachable'), side: t('Not reachable') };
    return { dot: 'yellow', text: t('Connecting to the local backend'), side: t('Connecting…') };
  }
  if (conn === 'connected' || (!signedIn && conn === 'idle')) {
    const ms = rtt != null ? t('Round-trip time {ms} ms', { ms: rtt }) : null;
    return { dot: 'green', text: ms ? `${t('Connected')} · ${ms}` : t('Connected'), side: rtt != null ? `${rtt} ms` : '' };
  }
  if (conn === 'disconnected') return { dot: 'red', text: t('Disconnected'), side: t('Disconnected') };
  return { dot: 'yellow', text: conn === 'reconnecting' ? t('Reconnecting…') : t('Connecting…'), side: '' };
}

export function TitleBar() {
  const [info, setInfo] = useState(null);
  const [conn, setConn] = useState(live.state);
  const [rtt, setRtt] = useState(null);
  const [menu, setMenu] = useState(false);
  const [tip, setTip] = useState(false);
  const signedIn = useStore((s) => !!(s.auth && s.auth.authenticated));
  const barRef = useRef(null);
  const [reveal, setReveal] = useState(false);
  // macOS full screen (update30): the bar is hidden and its room goes to the workspace; the pointer at the
  // top edge of the screen shows it over the page, and it hides again once the pointer leaves it.
  const hidden = !!(info && info.fullScreen && desktop.titleBar === 'darwin');
  useEffect(() => {
    document.body.classList.toggle('titlebar-fullscreen', hidden);
    if (!hidden) { setReveal(false); return undefined; }
    const move = (e) => {
      if (e.clientY <= 3) { setReveal(true); return; }
      const bar = barRef.current;
      if (bar && e.clientY > bar.getBoundingClientRect().bottom + 8) setReveal((r) => (r && !bar.querySelector('[data-titlebar-menu]') ? false : r));
    };
    document.addEventListener('mousemove', move, true);
    return () => { document.removeEventListener('mousemove', move, true); document.body.classList.remove('titlebar-fullscreen'); };
  }, [hidden]);
  useEffect(() => {
    let alive = true;
    const load = () => desktop.titleInfo().then((v) => { if (alive) setInfo(v); }).catch(() => {});
    load();
    const off = desktop.onTitleChanged(load);
    const offLive = live.on((msg) => {
      if (msg.type === 'conn-state') { setConn(msg.state); if (msg.state !== 'connected') setRtt(null); }
    });
    return () => { alive = false; off(); offLive(); };
  }, []);
  // The menu closes on Esc and on a click elsewhere.
  useEffect(() => {
    if (!menu) return undefined;
    const down = (e) => { if (barRef.current && !barRef.current.contains(e.target)) setMenu(false); };
    const key = (e) => { if (e.key === 'Escape') setMenu(false); };
    document.addEventListener('mousedown', down, true);
    document.addEventListener('keydown', key, true);
    return () => { document.removeEventListener('mousedown', down, true); document.removeEventListener('keydown', key, true); };
  }, [menu]);
  if (!info) return <div class="app-titlebar" ref={barRef} />;
  const s = info.server;
  const local = !!(s && s.kind === 'local');
  // Remote mode only: one ping, when the tooltip or the menu opens (the value is shared, and cleared on disconnect or timeout).
  const measure = () => {
    if (local || !s) return;
    live.ping().then((ms) => setRtt(ms));
  };
  const status = s ? titleStatus({ local, run: s.run, phase: s.phase, conn, rtt, signedIn }) : null;
  const title = info.repo || info.appName || 'WebAiTeX';
  const showTip = () => { setTip(true); measure(); };
  return (
    <div class={`app-titlebar${hidden && (reveal || menu) ? ' revealed' : ''}`} ref={barRef} data-titlebar={desktop.titleBar} onDblClick={(e) => { if (e.target === e.currentTarget) e.preventDefault(); }}>
      <div class="tb-main">
        <span class="tb-title">{title}</span>
        {s && (
          <span class="tb-server" onMouseEnter={showTip} onMouseLeave={() => setTip(false)}>
            <button type="button" class="tb-address" data-action="titlebar-servers" aria-haspopup="menu" aria-expanded={menu ? 'true' : 'false'}
              aria-label={`${s.display} — ${status.text}`}
              onFocus={showTip} onBlur={() => setTip(false)}
              onClick={() => { setMenu(!menu); setTip(false); if (!menu) measure(); }}>
              <span class={`tb-dot ${status.dot}`} data-dot={status.dot} aria-hidden="true" />
              <span class="tb-address-text">{s.display}</span>
              <span class="tb-caret" aria-hidden="true">▾</span>
            </button>
            {tip && !menu && <span class="tb-tip" role="tooltip" data-titlebar-tip>{status.text}</span>}
          </span>
        )}
        {menu && (
          <div class="tb-menu" role="menu" data-titlebar-menu>
            {info.servers.map((x) => (
              <button type="button" role="menuitemcheckbox" aria-checked={x.current ? 'true' : 'false'} key={x.id} class={`tb-menu-item${x.current ? ' current' : ''}`} data-server-id={x.id}
                onClick={() => { setMenu(false); if (!x.current) desktop.switchServer(x.id); }}>
                <span class="tb-check" aria-hidden="true">{x.current ? '✓' : ''}</span>
                <span class="tb-menu-label">{x.display}</span>
                <span class="tb-menu-side" data-titlebar-side>{x.current && status ? status.side : ''}</span>
              </button>
            ))}
            <div class="tb-menu-sep" role="separator" />
            <button type="button" role="menuitem" class="tb-menu-item" data-action="manage-servers" onClick={() => { setMenu(false); desktop.manageServers(); }}>
              <span class="tb-check" aria-hidden="true" /><span class="tb-menu-label">{t('Manage Servers…')}</span><span class="tb-menu-side" />
            </button>
          </div>
        )}
      </div>
      <button type="button" class="tb-reload" data-action="titlebar-reload" title={t('Reload entire page')} aria-label={t('Reload entire page')} onClick={() => location.reload()}>{RELOAD_SVG}</button>
    </div>
  );
}
