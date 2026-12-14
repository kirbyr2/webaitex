// Settings → About Server → Restart backend (update28). The server says what
// would be interrupted (agent tasks and builds in every repository) and who
// brings it back up: a service manager, or the desktop app that started it.
// After the restart the page waits for the server and reloads.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { confirmDialog, errorToast } from '../actions.js';
import { desktop } from '../desktop.js';

/** Wait for the server to answer again (up to a minute); true when it does. */
async function waitForServer() {
  await new Promise((r) => setTimeout(r, 1500));
  for (let i = 0; i < 40; i += 1) {
    try { const r = await fetch('/api/auth', { cache: 'no-store' }); if (r.ok) return true; } catch { /* still down */ }
    await new Promise((r) => setTimeout(r, 1500));
  }
  return false;
}

export function RestartBackend() {
  const [info, setInfo] = useState(null);
  const [phase, setPhase] = useState('idle'); // idle | restarting | unreachable
  const load = () => api.get('/api/server/restart').then(setInfo).catch(() => setInfo(null));
  useEffect(() => { load(); }, []);
  if (!info) return null;
  const byApp = info.managedBy === 'desktop';
  const possible = info.canRestart || (byApp && !!desktop);
  const why = byApp ? t('The desktop app that started this backend restarts it: use Restart backend in that app.')
    : t('Neither the desktop app nor a system service manages this backend, so nothing would start it again. Restart it where it runs.');
  const restart = async () => {
    const fresh = await api.get('/api/server/restart').catch(() => info);
    const busy = fresh.agents.length || fresh.builds.length
      ? `\n\n${t('Running now, and interrupted by a restart: {agents} agent task(s), {builds} build(s).', { agents: fresh.agents.length, builds: fresh.builds.length })}` : '';
    const ok = await confirmDialog(t('Restart the backend of {address}?', { address: location.host }),
      `${t('All connections to this server drop briefly, in every browser and window. This page reconnects by itself.')}${busy}`, { okLabel: t('Restart backend') });
    if (!ok) return;
    setPhase('restarting');
    try {
      if (byApp) {
        const r = await desktop.restartBackend();
        if (!r || !r.ok) { setPhase('idle'); if (r && r.message) errorToast(new Error(r.message)); }
        return; // the app reconnects its windows
      }
      await api.post('/api/server/restart', {});
    } catch (e) { setPhase('idle'); errorToast(e); return; }
    if (await waitForServer()) location.reload(); else setPhase('unreachable');
  };
  return (
    <div class="restart-backend" data-restart-backend={phase}>
      <div class="row-actions">
        <button class="btn" data-action="restart-backend" disabled={!possible || phase === 'restarting'} title={possible ? null : why} onClick={restart}>
          {phase === 'restarting' ? t('Restarting…') : t('Restart backend')}
        </button>
        {phase === 'unreachable' && <span class="small bad">{t('Unreachable')} <button class="linkish" onClick={async () => { setPhase('restarting'); if (await waitForServer()) location.reload(); else setPhase('unreachable'); }}>{t('Retry')}</button></span>}
      </div>
      {!possible && <p class="muted small" data-restart-why>{why}</p>}
    </div>
  );
}
