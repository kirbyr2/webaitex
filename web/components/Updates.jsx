// Updates (update28, update38): the notices after a sign-in, WebAiTeX's own
// check (About Server) and the CLI version section of each agent's settings,
// the one place where a CLI's update and Reload are.
import { useEffect, useRef, useState } from 'preact/hooks';
import { desktop } from '../desktop.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { setState, useStore, getState } from '../store.js';
import { errorToast } from '../actions.js';
import { openSettingsAt } from '../opensettings.js';
import { CopyCommand } from './CopyHelp.jsx';
import { IconRefresh, IconTerminal } from './icons.jsx';

const lang = () => (getState().settings && getState().settings.language) || 'en';
const updateGuideUrl = () => {
  const l = ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru'].includes(lang()) ? lang() : 'en';
  return `https://github.com/kirbyr2/webaitex/blob/main/docs/install/${l}.md#update`;
};

/** Reload a CLI: its processes restart (busy ones once idle), then its model list; the pickers follow. */
async function reloadCli(agent) {
  const r = await api.post('/api/agents/reload', { agent });
  setState({ caps: r.capabilities });
  return r;
}

/** WebAiTeX's own check, now (bypassing the 6-hour schedule), with its result beside it (About Server). */
export function CheckForUpdatesButton() {
  const [st, setSt] = useState({ phase: 'idle' });
  const run = async () => {
    setSt({ phase: 'checking' });
    try {
      const r = await api.post('/api/updates/check', { target: 'webaitex' });
      setSt(r.ok ? { phase: 'done', latest: r.latest } : { phase: 'error' });
    } catch { setSt({ phase: 'error' }); }
  };
  const l = st.latest;
  return (
    <span class="update-check" data-update-check="webaitex">
      <button class="btn small" data-action="check-updates" disabled={st.phase === 'checking'} onClick={run}>
        <IconRefresh size={13} /> {st.phase === 'checking' ? t('Checking…') : t('Check for updates now')}
      </button>
      {st.phase === 'error' && <span class="update-result bad small" data-update-result="error">{t('The check failed.')} <button class="linkish" onClick={run}>{t('Retry')}</button></span>}
      {st.phase === 'done' && (l && l.newer ? (
        <span class="update-result small" data-update-result="update">{t('A new version {v} is available.', { v: l.version })}{' '}
          <a href={l.url} target="_blank" rel="noopener noreferrer">{t('Release notes')}</a>{' · '}
          <a href={updateGuideUrl()} target="_blank" rel="noopener noreferrer">{t('Update guide')}</a>
        </span>
      ) : <span class="update-result ok small" data-update-result="current">{t('Up to date')}</span>)}
    </span>
  );
}

/** An agent's CLI version section: where its updates and reloads are (the notices and the model list link here). */
export const openCliVersion = (agent) => openSettingsAt(`agent:${agent}`, 'cli-version');

/**
 * Settings → Agents → CLI version: the installed, running and latest versions;
 * on computers the update command, typed into the Terminal for the user to
 * run; Reload when the running processes are of another version than the
 * installed one. Read again whenever the section or the page is returned to.
 */
export function CliVersion({ agent }) {
  const phone = useStore((s) => !!s.mobile);
  const [st, setSt] = useState(null); // the server's answer (updates.js cliStatus)
  const [busy, setBusy] = useState(null); // 'check' | 'reload'
  const [failed, setFailed] = useState(false);
  const shown = useRef(agent);
  shown.current = agent;
  const take = (r) => { if (shown.current === agent && r && r.status) setSt(r.status); };
  const read = () => api.get('/api/updates/cli', { agent }).then(take, () => {});
  useEffect(() => {
    setSt(null); setFailed(false);
    read();
    const again = () => { if (document.visibilityState === 'visible') read(); };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again); };
  }, [agent]);
  const check = async () => {
    setBusy('check'); setFailed(false);
    try { const r = await api.post('/api/updates/check', { target: agent }); take(r); setFailed(!r.ok && r.error !== 'not-installed'); } catch { setFailed(true); } finally { setBusy(null); }
  };
  const reload = async () => {
    setBusy('reload');
    try { take(await reloadCli(agent)); } catch (e) { errorToast(e); } finally { setBusy(null); }
  };
  if (!st) return <div class="muted small">…</div>;
  if (!st.installed) return <div class="muted small" data-cli-state="missing">{t('Not installed')}</div>;
  const update = st.update && !phone;
  const row = (label, v, key) => <div key={key}><span class="muted small">{label}</span> <code data-cli-version={key}>{v}</code></div>;
  return (
    <div class="cli-version" data-cli-state={st.reload ? 'reload' : update ? 'update' : 'current'}>
      <div class="cli-versions">
        {row(t('Installed'), st.installed, 'installed')}
        {st.reload && row(t('Running'), st.running, 'running')}
        {!phone && st.latest && row(t('Latest'), st.latest, 'latest')}
      </div>
      {st.reload && (
        <div class="cli-reload">
          <p class="small">{t('{name} was updated, but conversations still run the older version. Reload starts the installed one; a conversation that is working switches once it is idle.', { name: st.name })}</p>
          <button class="btn small primary" data-action="reload-cli" disabled={!!busy} onClick={reload}>{busy === 'reload' ? t('Reloading…') : t('Reload')}</button>
        </div>
      )}
      {update && (
        <div class="cli-update">
          <CopyCommand command={st.how.command} label={t('Copy the update command')} code={{ 'data-update-command': '' }} />
          {!st.how.method && <p class="muted small" data-update-unrecognized>{t('Installation method not recognized; adjust the command to how you installed it.')}</p>}
          <p class="muted small">{t('The button types this command into the Terminal panel; it runs when you press Enter there.')}</p>
        </div>
      )}
      {!phone && (
        <div class="row-actions">
          {update && <button class={`btn small ${st.reload ? '' : 'primary'}`} data-action="update-in-terminal" onClick={() => setState({ activity: 'terminal', terminalCommand: { text: st.how.command, run: false, at: Date.now() } })}><IconTerminal size={13} /> {t('Update in Terminal')}</button>}
          <button class="btn small" data-action="check-updates" disabled={!!busy} onClick={check}><IconRefresh size={13} /> {busy === 'check' ? t('Checking…') : t('Check for updates now')}</button>
          {failed ? <span class="update-result bad small" data-update-result="error">{t('The check failed.')}</span>
            : !st.update && st.latest && !st.reload && <span class="update-result ok small" data-update-result="current">{t('Up to date')}</span>}
        </div>
      )}
    </div>
  );
}

/** After a sign-in: fetch the notices once (the server gives them once per sign-in); whether any show. */
export async function checkUpdateNotices() {
  try {
    let notices = (await api.get('/api/updates/notices')).notices || [];
    // The desktop app's compatibility dialog already asked to update this server: not again here.
    const d = desktop;
    if (d && d.serverUpdateShown && notices.some((n) => n.type === 'webaitex')) {
      try { if (await d.serverUpdateShown()) notices = notices.filter((n) => n.type !== 'webaitex'); } catch { /* keep it */ }
    }
    // Phones have no terminal to update a CLI in: nothing about the CLIs there.
    if (getState().mobile) notices = notices.filter((n) => n.type === 'webaitex');
    if (notices.length) setState({ updateNotices: notices });
    return notices.length > 0;
  } catch { return false; }
}

/** The notices in one dialog: a Reload first, then WebAiTeX, then the CLIs, which only link to their settings; Remind me later defers to the next sign-in. */
export function UpdateNoticesDialog() {
  const notices = useStore((s) => s.updateNotices);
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
            {n.type === 'webaitex' && <>
              <p>{t('WebAiTeX {v} is available.', { v: n.latest })}</p>
              <p class="muted small">{t('This server runs {v}.', { v: n.running })}</p>
              <div class="row-actions">
                <a class="btn small" href={n.url} target="_blank" rel="noopener noreferrer">{t('Release notes')}</a>
                <a class="btn small" href={updateGuideUrl()} target="_blank" rel="noopener noreferrer">{t('Update guide')}</a>
                <button class="btn small" onClick={() => later(i)}>{t('Remind me later')}</button>
              </div>
            </>}
            {n.agent && <>
              <p>{n.type === 'reload' ? t('{name} was updated and needs a reload.', { name: n.name }) : t('{name} has an update.', { name: n.name })}</p>
              <div class="row-actions">
                <button class="btn small primary" data-action="open-cli-version" onClick={() => { setState({ updateNotices: null }); openCliVersion(n.agent); }}>{t('Go to settings')}</button>
                <button class="btn small" onClick={() => later(i)}>{t('Remind me later')}</button>
              </div>
            </>}
          </div>
        )))}
      </div>
    </div>
  );
}
