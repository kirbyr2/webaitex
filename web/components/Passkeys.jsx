// Passkeys (WebAuthn): the sign-in button on the login page and the
// management section in Settings → Login and Security. The browser and the
// credential provider (iCloud Keychain, Google Password Manager, Windows
// Hello, a security key…) hold the private key and check Face ID, Touch ID,
// a PIN or the device password; the server keeps the public key.
import { useEffect, useRef, useState } from 'preact/hooks';
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { api } from '../api.js';
import { t } from '../i18n.js';
import { errorToast, toast, confirmDialog, promptText, copyText } from '../actions.js';
import { pageOutboundIp } from './Chrome.jsx';

/** Whether this browser can use passkeys on this page (a secure context with WebAuthn). */
export const passkeysSupported = () => typeof window !== 'undefined' && !!window.isSecureContext && browserSupportsWebAuthn();

/** A readable message for a failed WebAuthn ceremony (cancelled, timed out, unsupported…). */
function ceremonyError(e) {
  const name = e && (e.name === 'WebAuthnError' && e.cause ? e.cause.name : e.name);
  if (name === 'NotAllowedError' || name === 'AbortError') return t('The passkey request was cancelled or timed out.');
  if (name === 'InvalidStateError') return t('This device already has a passkey for WebAiTeX.');
  if (name === 'NotSupportedError') return t('This browser or device does not support passkeys here. Use the one-time code.');
  if (name === 'SecurityError') return t('Passkeys are not allowed on this address. Use the one-time code.');
  return (e && e.message) || String(e);
}

/** Tell the credential provider that a passkey no longer exists on the server (where supported; best effort). */
function signalRemoved(rpId, credentialId) {
  try {
    const P = window.PublicKeyCredential;
    if (P && typeof P.signalUnknownCredential === 'function' && rpId && credentialId) P.signalUnknownCredential({ rpId, credentialId }).catch(() => {});
  } catch { /* unsupported */ }
}

/** The login page's "Sign in with a passkey" (shown only where it can work). */
export function PasskeySignIn({ onDone }) {
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!passkeysSupported()) return;
    api.get('/api/passkey/status', { origin: location.origin }).then((r) => setAvailable(!!r.available)).catch(() => {});
  }, []);
  if (!available) return null;
  const signIn = async () => {
    setBusy(true); setError(null);
    try {
      const o = await api.post('/api/passkey/login/options');
      let response;
      try { response = await startAuthentication({ optionsJSON: o.options }); } catch (e) { throw new Error(ceremonyError(e)); }
      try { await api.post('/api/passkey/login', { challengeId: o.challengeId, response, browserIp: await pageOutboundIp() }); }
      catch (e) { if (e.data && e.data.reason === 'unknown-credential') signalRemoved(o.options.rpId, response.id); throw e; }
      onDone();
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div class="passkey-signin" data-passkey-signin>
      <button type="button" class="btn primary big" data-action="passkey-sign-in" disabled={busy} onClick={signIn}>{busy ? t('Waiting for the passkey…') : t('Sign in with a passkey')}</button>
      {error && <div class="error small" role="alert">{error}</div>}
      <div class="login-or"><span>{t('or use a one-time code')}</span></div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings → Login and Security.

const fmt = (ms) => (ms ? new Date(ms).toLocaleString() : t('Never'));

/** A default name: browser and system of this device, as the user would recognize it. */
function defaultName() {
  const ua = navigator.userAgent;
  const os = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X|Macintosh/.test(ua) ? 'Mac' : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : '';
  const app = /Electron\//.test(ua) ? 'WebAiTeX Desktop' : /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return [os, app].filter(Boolean).join(' · ') || t('Passkey');
}

/** The passkey domain (RP ID) and the allowed origins. */
function RpConfig({ view, onSaved }) {
  const suggest = () => {
    const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    return secure && !/^\d+(\.\d+){3}$|^\[/.test(location.hostname) ? { rpId: location.hostname, origins: location.origin } : { rpId: '', origins: '' };
  };
  const initial = view.configured ? { rpId: view.config.rpId, origins: view.config.origins.join('\n') } : suggest();
  const [rpId, setRpId] = useState(initial.rpId);
  const [origins, setOrigins] = useState(initial.origins);
  const [editing, setEditing] = useState(!view.configured);
  const save = async () => {
    try {
      const v = await api.put('/api/passkeys/config', { rpId: rpId.trim(), origins: origins.split(/[\s,]+/).filter(Boolean) });
      onSaved(v); setEditing(false); toast(t('Saved'));
    } catch (e) { errorToast(e); }
  };
  const disable = async () => {
    const n = view.passkeys.length;
    if (!(await confirmDialog(t('Turn off passkeys?'), n ? t('Registered passkeys are kept but cannot sign in until passkeys are set up again with the same domain.') : t('Browsers sign in with the one-time code only.'), { okLabel: t('Turn off') }))) return;
    try { onSaved(await api.put('/api/passkeys/config', { rpId: '', origins: [] })); setEditing(true); } catch (e) { errorToast(e); }
  };
  if (!editing) {
    return (
      <div class="passkey-config" data-passkey-config>
        <div class="muted small">{t('Passkey domain (RP ID)')}: <code>{view.config.rpId}</code> · {t('Origins')}: {view.config.origins.map((o) => <code key={o}>{o} </code>)}</div>
        {!view.available && <div class="login-state bad small" role="status">{t('This page’s address ({o}) is not one of the origins, so passkeys cannot be used here. Open WebAiTeX at a listed origin, or add this one.', { o: location.origin })}</div>}
        <div class="row-actions">
          <button class="btn small" onClick={() => setEditing(true)}>{t('Change')}</button>
          <button class="btn small" onClick={disable}>{t('Turn off')}</button>
        </div>
      </div>
    );
  }
  return (
    <div class="passkey-config editing" data-passkey-config>
      <p class="muted small">{t('Passkeys need HTTPS and a domain name. Enter the domain the passkeys belong to and every address (origin) browsers use to open WebAiTeX, for example https://tex.example.com behind a reverse proxy. Other addresses keep the one-time code.')}</p>
      <label class="field"><span>{t('Passkey domain (RP ID)')}</span>
        <input type="text" data-field="rpId" value={rpId} placeholder="tex.example.com" spellcheck={false} autocapitalize="off" onInput={(e) => setRpId(e.currentTarget.value)} />
      </label>
      <label class="field"><span>{t('Origins (one per line)')}</span>
        <textarea data-field="origins" rows={2} value={origins} placeholder="https://tex.example.com" spellcheck={false} autocapitalize="off" onInput={(e) => setOrigins(e.currentTarget.value)} />
      </label>
      <div class="muted small">{t('Changing the domain later makes existing passkeys unusable: they are bound to the domain they were created for.')}</div>
      <div class="row-actions">
        <button class="btn small primary" data-action="save-passkey-config" disabled={!rpId.trim() || !origins.trim()} onClick={save}>{t('Save')}</button>
        {view.configured && <button class="btn small" onClick={() => setEditing(false)}>{t('Cancel')}</button>}
      </div>
    </div>
  );
}

/** Fresh authorization before adding a passkey: an existing passkey, or approval in the terminal. */
function Authorize({ view, onAuthorized }) {
  const [req, setReq] = useState(null);
  const [state, setReqState] = useState('pending');
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const usePasskey = view.available && view.passkeys.length > 0 && passkeysSupported();
  useEffect(() => {
    if (!req) return undefined;
    let stop = false;
    let timer;
    const poll = async () => {
      try {
        const r = await api.get('/api/passkeys/authorize/status', { requestId: req.requestId });
        if (stop) return;
        setReqState(r.state);
        if (r.state === 'pending' || r.state === 'approved') timer = setTimeout(poll, 2000);
      } catch { if (!stop) timer = setTimeout(poll, 5000); }
    };
    timer = setTimeout(poll, 1500);
    return () => { stop = true; clearTimeout(timer); };
  }, [req && req.requestId]);
  const viaPasskey = async () => {
    setBusy(true); setError(null);
    try {
      const o = await api.post('/api/passkeys/authorize/options');
      let response;
      try { response = await startAuthentication({ optionsJSON: o.options }); } catch (e) { throw new Error(ceremonyError(e)); }
      onAuthorized(await api.post('/api/passkeys/authorize/passkey', { challengeId: o.challengeId, response }));
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const begin = async () => {
    setBusy(true); setError(null); setCode(''); setReqState('pending');
    try { setReq(await api.post('/api/passkeys/authorize/request', { browserIp: await pageOutboundIp() })); } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const submit = async (e) => {
    e.preventDefault();
    if (!req || busy) return;
    setBusy(true); setError(null);
    try { onAuthorized(await api.post('/api/passkeys/authorize', { requestId: req.requestId, code: code.trim() })); } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  const command = req ? `webaitex login ${req.requestId}` : '';
  return (
    <div class="passkey-authorize" data-passkey-authorize>
      <p class="muted small">{t('Adding a passkey needs a fresh authorization: sign in again within 5 minutes, confirm with a passkey you already have, or approve it in the terminal.')}</p>
      <div class="row-actions">
        {usePasskey && <button class="btn small" data-action="authorize-passkey" disabled={busy} onClick={viaPasskey}>{t('Confirm with an existing passkey')}</button>}
        <button class="btn small" data-action="authorize-ssh" disabled={busy} onClick={begin}>{req ? t('New authorization request') : t('Approve in the terminal')}</button>
      </div>
      {req && (
        <form class="ssh-approval compact" onSubmit={submit}>
          <p class="small">{t('On the server, run:')}</p>
          <div class="cmd login-command"><code>{command}</code><button type="button" class="btn small copy-btn" onClick={() => copyText(command)}>{t('Copy')}</button></div>
          {state === 'approved' && <div class="login-state ok" role="status">{t('Approved in the terminal. Enter the response code it printed.')}</div>}
          {state === 'denied' && <div class="login-state bad" role="alert">{t('The request was denied in the terminal.')}</div>}
          {(state === 'expired' || state === 'unknown') && <div class="login-state bad" role="alert">{t('This request expired.')}</div>}
          <input class="code-input" autocomplete="one-time-code" spellcheck={false} placeholder={t('Response code')} aria-label={t('Response code')} value={code} onInput={(e) => setCode(e.currentTarget.value)} />
          <button type="submit" class="btn small primary" disabled={!code.trim() || busy}>{t('Authorize')}</button>
        </form>
      )}
      {error && <div class="error small" role="alert">{error}</div>}
    </div>
  );
}

export function PasskeySettings() {
  const [view, setView] = useState(null);
  const [name, setName] = useState(defaultName);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const load = () => api.get('/api/passkeys', { origin: location.origin }).then(setView).catch(errorToast);
  useEffect(() => { load(); }, []);
  // The authorization window closes by itself.
  useEffect(() => {
    if (!view || !view.authorizedUntil) return undefined;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [view && view.authorizedUntil]);
  if (!view) return <section id="passkeys"><h4>{t('Passkeys')}</h4><div class="muted small">{t('Loading…')}</div></section>;
  // A fresh view keeps this page's origin check (the server sees no Origin on GET).
  const update = (v) => setView({ ...v, available: v.config && v.config.origins.includes(location.origin) });
  const authorized = view.authorizedUntil && view.authorizedUntil > now;
  const supported = passkeysSupported();
  const add = async () => {
    setBusy(true);
    try {
      const o = await api.post('/api/passkeys/register/options');
      let response;
      try { response = await startRegistration({ optionsJSON: o.options }); } catch (e) { throw new Error(ceremonyError(e)); }
      const r = await api.post('/api/passkeys/register', { challengeId: o.challengeId, response, name: name.trim() });
      update(r);
      toast(t('Passkey “{n}” added', { n: r.added.name }));
    } catch (e) { errorToast(e); load(); }
    finally { setBusy(false); }
  };
  const rename = async (p) => {
    const v = await promptText(t('Rename passkey'), p.name);
    if (v == null || !v.trim()) return;
    try { update(await api.post('/api/passkeys/rename', { id: p.id, name: v })); } catch (e) { errorToast(e); }
  };
  const remove = async (p) => {
    const body = `${p.sessions ? t('It can no longer sign in, and the {n} session(s) signed in with it are signed out now.', { n: p.sessions }) : t('It can no longer sign in.')}\n${t('Also delete it from the password manager of your devices (for example iCloud Keychain); otherwise they keep offering it.')}`;
    if (!(await confirmDialog(t('Remove passkey “{n}”?', { n: p.name }), body, { okLabel: t('Remove') }))) return;
    try {
      const r = await api.post('/api/passkeys/revoke', { ids: [p.id] });
      signalRemoved(view.config.rpId, p.credentialId);
      update(r);
      toast(t('Passkey removed'));
    } catch (e) { errorToast(e); }
  };
  return (
    <section id="passkeys" data-passkeys>
      <h4>{t('Passkeys')}</h4>
      <p class="muted small">{t('Sign in without SSH using Face ID, Touch ID, Windows Hello, a device PIN or a security key. A passkey created on one device can sign in on others that sync it, for example through iCloud Keychain from a Mac to an iPhone or iPad. The one-time code stays available.')}</p>
      <RpConfig view={view} onSaved={update} />
      {view.configured && (
        <>
          <div class="passkey-list">
            {!view.passkeys.length && <div class="muted small" data-empty-passkeys>{t('No passkeys registered.')}</div>}
            {view.passkeys.map((p) => (
              <div key={p.id} class="passkey-row" data-passkey-id={p.id}>
                <div class="passkey-info">
                  <b>{p.name}</b>{p.backedUp && <span class="status-pill accepted" title={t('The credential provider reports that this passkey is synced or backed up')}>{t('Synced')}</span>}
                  <div class="muted small">{t('Created {d}', { d: fmt(p.createdAt) })} · {t('Last used {d}', { d: fmt(p.lastUsedAt) })}{p.sessions ? ` · ${t('{n} signed-in session(s)', { n: p.sessions })}` : ''}</div>
                </div>
                <button class="btn small" onClick={() => rename(p)}>{t('Rename')}</button>
                <button class="btn small danger" data-action="remove-passkey" onClick={() => remove(p)}>{t('Remove')}</button>
              </div>
            ))}
          </div>
          {!supported && <div class="muted small">{t('This browser cannot create passkeys on this page (it needs HTTPS and WebAuthn support).')}</div>}
          {supported && view.available && (authorized ? (
            <div class="passkey-add" data-passkey-add>
              <label class="field"><span>{t('Name')}</span><input type="text" data-field="passkey-name" maxLength={64} value={name} onInput={(e) => setName(e.currentTarget.value)} /></label>
              <div class="row-actions">
                <button class="btn small primary" data-action="add-passkey" disabled={busy || !name.trim()} onClick={add}>{busy ? t('Waiting for the passkey…') : t('Add a passkey')}</button>
                <span class="muted small">{t('Authorized for {s} s', { s: Math.max(0, Math.round((view.authorizedUntil - now) / 1000)) })}</span>
              </div>
            </div>
          ) : <Authorize view={view} onAuthorized={update} />)}
          <p class="muted small">{t('Deleting a passkey from the password manager of a device (iCloud Keychain, Google Password Manager, Windows Hello…) does not remove it here and does not sign out its sessions. Remove it in this list as well.')}</p>
        </>
      )}
    </section>
  );
}
