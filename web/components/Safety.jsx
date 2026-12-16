// Safety for beginners (update37): local mode's refusal page, and sign-in
// mode's banner about a page opened over plain HTTP elsewhere than the
// server's computer.
import { useState } from 'preact/hooks';
import { useStore, setState, getState } from '../store.js';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { toast } from '../actions.js';

/** Each refusal code's reason, translated (the server's English one otherwise). */
function reasonText(r) {
  if (r.code === 'peer') return t('The connection comes from another computer ({peer}), not from this one.', { peer: r.peer || '?' });
  if (r.code === 'forwarded') return t('The request carries forwarding headers: it came through a reverse proxy or tunnel.');
  if (r.code === 'address') return t('This page was opened at {address}, which is not this computer.', { address: r.address || '?' });
  if (r.code === 'no-address') return t('The request did not report the address its page was opened at, as WebAiTeX’s own pages do: it looks forwarded by a proxy or tunnel, even if the address bar shows this computer.');
  return r.error || '';
}

/**
 * Local mode refused this page: the reason, the address used and what to do;
 * no workbench, no way through (a reload asks again).
 */
export function LocalRefusal({ refusal }) {
  // The address as the browser used it: scheme, host and port only.
  const address = refusal.address || location.origin;
  return (
    <div class="login local-refusal" role="alert" data-local-refusal={refusal.code}>
      <div class="login-card refusal-card">
        <h1 class="login-logo"><img src="/logo.svg" alt="WebAiTeX" width="236" height="58" /></h1>
        <h2>{t('Local mode refused this connection')}</h2>
        <p class="refusal-reason">{reasonText(refusal)}</p>
        <p class="small"><span class="muted">{t('Address used:')}</span> <code data-refusal-address>{address}</code></p>
        <div class="danger-box">
          <p><strong>{t('Danger! Local mode has no sign-in protection.')}</strong> {t('Anyone who can reach this service could view or change your project files and even run terminal commands on the server without signing in.')}</p>
          <p><strong>{t('If you run WebAiTeX on a VPS,')}</strong> {t('first close any public port or proxy route to this service. Stop local mode, unset {env} and run {cmd} without {flag}. Verify that sign-in is required before reconnecting through an SSH tunnel or HTTPS reverse proxy. HTTPS alone does not enable sign-in.', { env: 'WEBAITEX_MODE=local', cmd: 'webaitex serve', flag: '--local' })}</p>
          <p><strong>{t('If you want to reach this computer from a phone or another device')}</strong> {t('(including through tunnels such as ngrok, cloudflared or Tailscale Serve), local mode can’t do that: use sign-in mode.')}</p>
        </div>
      </div>
    </div>
  );
}

/**
 * Sign-in mode, a page over HTTP at an address that isn't the server's
 * computer: a banner on the sign-in page and in the workbench. Close hides
 * it for this time; Don't show again (signed in only) is kept in the
 * server's settings for this exact address.
 */
export function HttpWarning() {
  const info = useStore((s) => s.authInfo || null);
  const signedIn = useStore((s) => !!(s.auth && s.auth.authenticated));
  const closed = useStore((s) => s.httpWarningClosed || false);
  const [busy, setBusy] = useState(false);
  const w = info && info.mode === 'auth' && info.httpWarning;
  if (!w || closed) return null;
  const close = () => setState({ httpWarningClosed: true });
  const never = async () => {
    setBusy(true);
    try {
      await api.post('/api/settings/http-warning/dismiss', { address: w.address });
      const cur = getState().authInfo;
      setState({ httpWarningClosed: true, authInfo: cur ? { ...cur, httpWarning: null } : cur });
    } catch (e) { toast(e.message, 'error'); } finally { setBusy(false); }
  };
  return (
    <div class="http-warning" role="alert" data-http-warning={w.address}>
      <div class="http-warning-text">
        <strong>{t('Danger! This connection is not encrypted.')}</strong>{' '}
        {t('This page was opened over HTTP at {address}, which is not the server’s computer: your papers, conversations, terminal commands and sign-in codes travel in plain text, and anyone on the way could read or change them. Use HTTPS or an SSH tunnel; use HTTP only on a trusted private network such as WireGuard or Tailscale.', { address: w.address })}
      </div>
      <div class="http-warning-actions">
        {signedIn && <button class="btn small" data-action="http-warning-never" disabled={busy} onClick={never}>{t('Don’t show again')}</button>}
        <button class="btn small" data-action="http-warning-close" onClick={close}>{t('Close')}</button>
      </div>
    </div>
  );
}
