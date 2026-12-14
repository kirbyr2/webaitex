// Update checks (update28): the notices after a sign-in (WebAiTeX, the CLIs,
// and Reload after a CLI update), "Check for updates now" in About Server,
// in Settings → Agents and in the model list, and Reload of a CLI.
import { useEffect, useState } from 'preact/hooks';
import { desktop } from '../desktop.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { setState, useStore, getState, subscribe } from '../store.js';
import { copyText, errorToast } from '../actions.js';
import { IconRefresh, IconCopy } from './icons.jsx';

const lang = () => (getState().settings && getState().settings.language) || 'en';
export const updateGuideUrl = () => {
  const l = ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de'].includes(lang()) ? lang() : 'en';
  return `https://github.com/kirbyr2/webaitex/blob/main/docs/install/${l}.md#update`;
};

/** Reload a CLI: its processes restart (busy ones once idle), then its model list; the pickers follow. */
export async function reloadCli(agent) {
  const r = await api.post('/api/agents/reload', { agent });
  setState({ caps: r.capabilities });
  return r;
}

/** One check, now (bypassing the 6-hour schedule): 'webaitex', 'codex' or 'claude'. */
export function useUpdateCheck(target) {
  const [st, setSt] = useState({ phase: 'idle' });
  const run = async () => {
    setSt({ phase: 'checking' });
    try {
      const r = await api.post('/api/updates/check', { target });
      if (!r.ok) setSt({ phase: r.error === 'not-installed' ? 'missing' : 'error', error: r.error, status: r.status || null });
      else setSt({ phase: 'done', ...r });
    } catch (e) { setSt({ phase: 'error', error: e.message }); }
  };
  return [st, run, setSt];
}

/** The result in place: Up to date, the update available, a Reload, or Retry on failure. */
export function UpdateCheckResult({ target, st, retry, onChange }) {
  const [shown, setShown] = useState(false);
  const [reloading, setReloading] = useState(false);
  if (st.phase === 'idle' || st.phase === 'checking') return null;
  if (st.phase === 'error') return <span class="update-result bad small" data-update-result="error">{t('The check failed.')} <button class="linkish" onClick={retry}>{t('Retry')}</button></span>;
  if (st.phase === 'missing') return <span class="update-result muted small" data-update-result="missing">{t('Not installed')}</span>;
  if (target === 'webaitex') {
    const l = st.latest;
    if (l && l.newer) {
      return (
        <span class="update-result small" data-update-result="update">{t('A new version {v} is available.', { v: l.version })}{' '}
          <a href={l.url} target="_blank" rel="noopener noreferrer">{t('Release notes')}</a>{' · '}
          <a href={updateGuideUrl()} target="_blank" rel="noopener noreferrer">{t('Update guide')}</a>
        </span>
      );
    }
    return <span class="update-result ok small" data-update-result="current">{t('Up to date')}</span>;
  }
  const s = st.status || {};
  if (s.reload) {
    return (
      <span class="update-result small" data-update-result="reload">
        {t('{name} has been updated. Reload it to refresh the model list.', { name: s.name })}{' '}
        <button class="btn small primary" disabled={reloading} onClick={async () => {
          setReloading(true);
          try { const r = await reloadCli(target); onChange && onChange({ phase: 'done', ok: true, status: r.status }); } catch (e) { errorToast(e); } finally { setReloading(false); }
        }}>{reloading ? t('Reloading…') : t('Reload')}</button>
      </span>
    );
  }
  if (s.update) {
    return (
      <span class="update-result small" data-update-result="update">
        {t('{name} {latest} is available (installed: {installed}).', { name: s.name, latest: s.latest, installed: s.installed })}{' '}
        <button class="linkish" onClick={() => setShown(!shown)}>{t('View update command')}</button>
        {shown && <span class="update-command"><code>{s.command}</code><button class="btn icon tiny" title={t('Copy')} aria-label={t('Copy')} onClick={() => copyText(s.command)}><IconCopy size={12} /></button></span>}
      </span>
    );
  }
  return <span class="update-result ok small" data-update-result="current">{t('Up to date')}{s.installed ? ` (${s.installed})` : ''}</span>;
}

/** A "Check for updates now" button with its result beside it (About Server, Settings → Agents). */
export function CheckForUpdatesButton({ target }) {
  const [st, run, setSt] = useUpdateCheck(target);
  return (
    <span class="update-check" data-update-check={target}>
      <button class="btn small" data-action="check-updates" disabled={st.phase === 'checking'} onClick={run}>
        <IconRefresh size={13} /> {st.phase === 'checking' ? t('Checking…') : t('Check for updates now')}
      </button>
      <UpdateCheckResult target={target} st={st} retry={run} onChange={setSt} />
    </span>
  );
}

/** The model list header's refresh icon: spins while checking; the result shows in the popover. */
export function ModelListUpdateCheck({ agent }) {
  const [st, run, setSt] = useUpdateCheck(agent);
  return (
    <>
      <button class={`model-update-check${st.phase === 'checking' ? ' spinning' : ''}`} data-action="model-check-updates" title={t('Check for updates now')} aria-label={t('Check for updates now')} disabled={st.phase === 'checking'} onClick={run}>
        <IconRefresh size={14} />
      </button>
      {st.phase !== 'idle' && st.phase !== 'checking' && <div class="model-update-result" data-model-update-result><UpdateCheckResult target={agent} st={st} retry={run} onChange={setSt} /></div>}
    </>
  );
}

/** After a sign-in: fetch the notices once, after the passkey reminder has closed. */
export function checkUpdateNotices() {
  const fetchNow = () => api.get('/api/updates/notices').then(async (r) => {
    let notices = r.notices || [];
    // The desktop app's compatibility dialog already asked to update this server: not again here.
    const d = desktop;
    if (d && d.serverUpdateShown && notices.some((n) => n.type === 'webaitex')) {
      try { if (await d.serverUpdateShown()) notices = notices.filter((n) => n.type !== 'webaitex'); } catch { /* keep it */ }
    }
    if (notices.length) setState({ updateNotices: notices });
  }).catch(() => {});
  if (!getState().passkeyReminder) {
    // The reminder may still be on its way: give it a moment, then wait for it to close.
    setTimeout(() => {
      if (!getState().passkeyReminder) { fetchNow(); return; }
      const off = subscribe(() => { if (!getState().passkeyReminder) { off(); fetchNow(); } });
    }, 1500);
    return;
  }
  const off = subscribe(() => { if (!getState().passkeyReminder) { off(); fetchNow(); } });
}

/** The notices in one dialog: Reload first, then WebAiTeX, then the CLIs; Remind me later defers to the next sign-in. */
export function UpdateNoticesDialog() {
  const notices = useStore((s) => s.updateNotices);
  const [busy, setBusy] = useState(null);
  const [shown, setShown] = useState({});
  const [done, setDone] = useState({});
  useEffect(() => {
    if (!notices) return undefined;
    const esc = (e) => { if (e.key === 'Escape') setState({ updateNotices: null }); };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [notices]);
  if (!notices || !notices.length) return null;
  const remaining = notices.filter((n, i) => !done[i]);
  if (!remaining.length) { setTimeout(() => setState({ updateNotices: null }), 0); return null; }
  const later = (i) => setDone({ ...done, [i]: true });
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setState({ updateNotices: null }); }}>
      <div class="modal update-notices" role="dialog" aria-label={t('Updates')} data-update-notices>
        <div class="modal-title">{t('Updates')}</div>
        {notices.map((n, i) => (done[i] ? null : (
          <div class="update-notice" key={i} data-notice={n.type} data-agent={n.agent || null}>
            {n.type === 'reload' && <>
              <p>{t('{name} has been updated. Reload it to refresh the model list.', { name: n.name })}</p>
              <p class="muted small">{t('Running: {a} · Installed: {b}', { a: n.running, b: n.installed })}</p>
              <div class="row-actions">
                <button class="btn small primary" disabled={busy === i} onClick={async () => { setBusy(i); try { await reloadCli(n.agent); later(i); } catch (e) { errorToast(e); } finally { setBusy(null); } }}>{busy === i ? t('Reloading…') : t('Reload')}</button>
                <button class="btn small" onClick={() => later(i)}>{t('Remind me later')}</button>
              </div>
            </>}
            {n.type === 'webaitex' && <>
              <p>{t('WebAiTeX {v} is available.', { v: n.latest })}</p>
              <p class="muted small">{t('This server runs {v}.', { v: n.running })}</p>
              <div class="row-actions">
                <a class="btn small" href={n.url} target="_blank" rel="noopener noreferrer">{t('Release notes')}</a>
                <a class="btn small" href={updateGuideUrl()} target="_blank" rel="noopener noreferrer">{t('Update guide')}</a>
                <button class="btn small" onClick={() => later(i)}>{t('Remind me later')}</button>
              </div>
            </>}
            {n.type === 'cli' && <>
              <p>{t('{name} {latest} is available (installed: {installed}).', { name: n.name, latest: n.latest, installed: n.installed })}</p>
              {shown[i] && <div class="update-command"><code>{n.command}</code><button class="btn icon tiny" title={t('Copy')} aria-label={t('Copy')} onClick={() => copyText(n.command)}><IconCopy size={12} /></button></div>}
              <div class="row-actions">
                <button class="btn small" onClick={() => setShown({ ...shown, [i]: !shown[i] })}>{t('View update command')}</button>
                <button class="btn small" onClick={() => later(i)}>{t('Remind me later')}</button>
              </div>
            </>}
          </div>
        )))}
      </div>
    </div>
  );
}
