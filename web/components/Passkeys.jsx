// Passkeys (WebAuthn): the sign-in button on the login page and the
// management section in Settings → Login and Security. The browser and the
// credential provider (iCloud Keychain, Google Password Manager, Windows
// Hello, a security key…) hold the private key and check Face ID, Touch ID,
// a PIN or the device password; the server keeps the public key.
import { useEffect, useRef, useState } from 'preact/hooks';
import { startAuthentication, startRegistration, browserSupportsWebAuthn } from '@simplewebauthn/browser';
import { api } from '../api.js';
import { t, uiLocale } from '../i18n.js';
import { errorToast, toast, confirmDialog, promptText, copyText } from '../actions.js';
import { pageOutboundIp } from './Chrome.jsx';
import { confirmRisky, cliValue } from './risky.jsx';
import { desktop } from '../desktop.js';
import { setState, useStore } from '../store.js';

/**
 * Whether this page's address can have passkeys at all: HTTPS on a domain
 * name. Not HTTP, an IP address, localhost or *.localhost (a hosts-file name
 * for 127.0.0.1 through a tunnel is HTTP, so it is out too). Elsewhere the
 * passkey interface is hidden and sign-in goes through command approval.
 */
export function passkeyAddress(loc = typeof location !== 'undefined' ? location : null) {
  if (!loc || loc.protocol !== 'https:') return false;
  const h = String(loc.hostname || '').toLowerCase().replace(/\.$/, '');
  if (!h || h.startsWith('[') || h.includes(':')) return false; // IPv6
  if (/^\d+(\.\d+){3}$/.test(h)) return false; // IPv4
  if (h === 'localhost' || h.endsWith('.localhost')) return false;
  return h.includes('.');
}

/** Whether this browser can use passkeys on this page (HTTPS on a domain, with WebAuthn). */
export const passkeysSupported = () => typeof window !== 'undefined' && !!window.isSecureContext && passkeyAddress() && browserSupportsWebAuthn();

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
export function PasskeySignIn({ onDone, blocked = false }) {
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
      <button type="button" class="btn primary big" data-action="passkey-sign-in" disabled={busy || blocked} onClick={signIn}>{busy ? t('Waiting for the passkey…') : t('Sign in with a passkey')}</button>
      {error && <div class="error small" role="alert">{error}</div>}
      <div class="login-or"><span>{t('or use a one-time code')}</span></div>
    </div>
  );
}

/**
 * Whether the sign-in page offers "Use a passkey in your browser" (the
 * desktop app, on an HTTPS server with the hand-off and passkeys): true, false, or
 * null while that is being asked. Where it is offered, the in-page "Sign in
 * with a passkey" is not shown: Electron can't reach the system's passkeys.
 */
export function useBrowserPasskey(info) {
  const offered = !!(desktop && info && info.passkeyHandoff && passkeyAddress());
  const [available, setAvailable] = useState(null);
  useEffect(() => {
    if (!offered) return;
    api.get('/api/passkey/status', { origin: location.origin }).then((r) => setAvailable(!!r.available)).catch(() => setAvailable(false));
  }, [offered]);
  return offered ? available : false;
}

/**
 * The desktop app: sign in with a passkey in the system browser. The app
 * starts a transaction (its secret stays in the app), shows a matching code,
 * opens the browser at this server's address and waits; once the passkey is
 * approved there, the app receives its own session and reloads its windows.
 * Shown (as the primary button) where useBrowserPasskey says so, in place of
 * the in-page passkey, above the one-time code.
 */
export function BrowserPasskeySignIn({ blocked = false }) {
  const [phase, setPhase] = useState(null); // null | { state: 'waiting', code } | { state: 'error', message }
  useEffect(() => {
    return desktop.onBrowserPasskey((ev) => {
      if (!ev || typeof ev !== 'object') return;
      if (ev.state === 'waiting') setPhase({ state: 'waiting', code: String(ev.code || '') });
      else if (ev.state === 'signed-in') setPhase({ state: 'done' });
      else if (ev.state === 'cancelled') setPhase(null);
      else if (ev.state === 'error') setPhase({ state: 'error', message: handoffMessage(ev.reason, ev.message) });
    });
  }, []);
  const start = async () => {
    setPhase({ state: 'starting' });
    try {
      const r = await desktop.browserPasskeyStart();
      if (r && r.code) setPhase({ state: 'waiting', code: r.code });
    } catch (e) { setPhase({ state: 'error', message: handoffMessage(null, e.message) }); }
  };
  const waiting = phase && (phase.state === 'waiting' || phase.state === 'starting');
  return (
    <div class="passkey-signin browser-passkey" data-browser-passkey={phase ? phase.state : 'idle'}>
      {!waiting && <button type="button" class="btn primary big" data-action="browser-passkey" disabled={blocked} onClick={start}>{t('Use a passkey in your browser')}</button>}
      {waiting && (
        <div class="handoff-wait" role="status">
          <div>{t('Continue in your browser. Check that it shows the same code:')}</div>
          <div class="handoff-code" data-handoff-code>{phase.code || '…'}</div>
          <div class="muted small">{t('Waiting for the passkey approval in the browser…')}</div>
          <button type="button" class="btn small" data-action="browser-passkey-cancel" onClick={() => { desktop.browserPasskeyCancel(); setPhase(null); }}>{t('Cancel')}</button>
        </div>
      )}
      {phase && phase.state === 'done' && <div class="small" role="status">{t('Signed in. Opening WebAiTeX…')}</div>}
      {phase && phase.state === 'error' && <div class="error small" role="alert">{phase.message}</div>}
      <div class="login-or"><span>{t('or use a one-time code')}</span></div>
    </div>
  );
}

/** The sign-in page's passkey: in the browser (the desktop app's hand-off) or in the page, never both. */
export function PasskeyChoice({ onDone, blocked = false, info = null }) {
  const browser = useBrowserPasskey(info);
  if (browser === null) return null;
  return browser ? <BrowserPasskeySignIn blocked={blocked} /> : <PasskeySignIn onDone={onDone} blocked={blocked} />;
}

function handoffMessage(reason, fallback) {
  return {
    expired: t('The sign-in request expired. Try again.'),
    gone: t('The sign-in request is no longer valid. Try again.'),
    invalid: t('The sign-in request is no longer valid. Try again.'),
    origin: t('Passkeys are not set up for this address. Use the one-time code.'),
    network: t('The server could not be reached. Try again.'),
  }[reason] || fallback || t('The passkey sign-in did not complete. Try again or use the one-time code.');
}

/**
 * The browser page of that sign-in (/?passkey-handoff=<id>): the server, the
 * matching code and Sign in to WebAiTeX Remote. A fresh passkey approval marks
 * only this request; this browser's own session stays as it is.
 */
export function PasskeyHandoffPage({ id }) {
  const [v, setV] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  useEffect(() => { api.get('/api/passkey/handoff/view', { id }).then(setV).catch((e) => setError(e.message)); }, [id]);
  const approve = async () => {
    setBusy(true); setError(null);
    try {
      const o = await api.post('/api/passkey/handoff/options', { id });
      let response;
      try { response = await startAuthentication({ optionsJSON: o.options }); } catch (e) { throw new Error(ceremonyError(e)); }
      await api.post('/api/passkey/handoff/approve', { id, challengeId: o.challengeId, response });
      setDone(true);
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const wrongPlace = v && v.origin !== location.origin;
  const stateText = v && { expired: t('This sign-in request expired. Start again in the app.'), used: t('This sign-in request was already used.'), cancelled: t('This sign-in request was cancelled in the app.'), approved: t('Approved. You can switch back to the app.') }[v.state];
  return (
    <div class="login handoff-page">
      <div class="login-card">
        <h1>{t('Sign in to WebAiTeX Remote')}</h1>
        {!v && !error && <p class="muted">{t('Loading…')}</p>}
        {v && <>
          <p>{t('The WebAiTeX Remote app on this computer asks to sign in to this server:')}</p>
          <p><code data-handoff-origin>{v.origin}</code></p>
          <p>{t('Check that the app shows the same code:')}</p>
          <div class="handoff-code" data-handoff-code>{v.code}</div>
          {done || v.state === 'approved'
            ? <p class="ok-text" role="status">{t('Approved. You can switch back to the app.')}</p>
            : stateText ? <p class="warn-text">{stateText}</p>
              : wrongPlace ? <p class="warn-text">{t('Open this page at {o} to approve it.', { o: v.origin })}</p>
                : <button type="button" class="btn primary big" data-action="approve-handoff" disabled={busy || !passkeysSupported()} onClick={approve}>{busy ? t('Waiting for the passkey…') : t('Sign in to WebAiTeX Remote')}</button>}
          <p class="muted small">{t('This approves only the app’s sign-in. This browser stays signed in or out as it is. If you did not start this in the app, close this page.')}</p>
        </>}
        {error && <div class="error small" role="alert">{error}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings → Login and Security.

const fmt = (ms) => (ms ? new Date(ms).toLocaleString(uiLocale()) : t('Never'));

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
    const next = { rpId: rpId.trim(), origins: origins.split(/[\s,]+/).filter(Boolean) };
    const ok = await confirmRisky({
      title: t('Change the passkey domain and origins?'),
      what: t('Passkeys will work only on {o}. Passkeys registered for another domain stop working, and a page at another address cannot use passkeys.', { o: next.origins.join(', ') || next.rpId }),
      undo: [view.configured ? `webaitex config set passkey ${cliValue({ rpId: view.config.rpId, origins: view.config.origins })}` : 'webaitex config unset passkey'],
    });
    if (!ok) return;
    try {
      const v = await api.put('/api/passkeys/config', next);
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
  if (!passkeyAddress()) {
    // HTTP, an IP address or localhost: no passkeys here (the domain and origins can still be set for the HTTPS address).
    return (
      <section id="passkeys" data-passkeys="unavailable">
        <h4>{t('Passkeys')}</h4>
        <p class="muted small" data-passkeys-unavailable>{t('Passkeys work only at an HTTPS address with a domain name. At this address, sign in by approving the webaitex login command shown on the sign-in page.')}</p>
        {view && <RpConfig view={view} onSaved={(v) => setView(v)} />}
      </section>
    );
  }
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
          {desktop && view.available && <DesktopAddPasskey count={view.passkeys.length} onAdded={update} reload={load} />}
          {!desktop && !supported && <div class="muted small">{t('This browser cannot create passkeys on this page (it needs HTTPS and WebAuthn support).')}</div>}
          {!desktop && supported && view.available && (authorized ? (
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

// ---------------------------------------------------------------------------
// The desktop app: passkeys are created in the system browser.

/** How long the desktop window watches for the new passkey after opening the browser. */
const DESKTOP_ADD_WAIT_MS = 10 * 60_000;

/** The browser page that opens Settings → Login and Security → Passkeys after sign-in. */
export const passkeySettingsUrl = () => `${location.origin}/?settings=passkeys`;

/**
 * Add in the desktop app: opens this server's passkey settings in the system
 * browser (which signs in there if needed and authorizes as usual), then
 * watches the list and shows the new passkey here. Cancel, or a timeout,
 * allows another try.
 */
function DesktopAddPasskey({ count, onAdded, reload }) {
  const [phase, setPhase] = useState(null); // null | 'waiting' | 'timeout'
  const base = useRef(count);
  useEffect(() => {
    if (phase !== 'waiting') return undefined;
    let stop = false;
    let timer;
    const started = Date.now();
    const poll = async () => {
      if (stop) return;
      try {
        const v = await api.get('/api/passkeys', { origin: location.origin });
        if (stop) return;
        if (v.passkeys.length > base.current) {
          onAdded(v);
          const added = v.passkeys.reduce((a, p) => (!a || p.createdAt > a.createdAt ? p : a), null);
          toast(t('Passkey “{n}” added', { n: added ? added.name : '' }));
          setPhase(null);
          return;
        }
      } catch { /* try again */ }
      if (Date.now() - started > DESKTOP_ADD_WAIT_MS) { setPhase('timeout'); return; }
      timer = setTimeout(poll, 2500);
    };
    timer = setTimeout(poll, 2500);
    // Coming back to the app: look at once.
    const onFocus = () => { clearTimeout(timer); poll(); };
    window.addEventListener('focus', onFocus);
    return () => { stop = true; clearTimeout(timer); window.removeEventListener('focus', onFocus); };
  }, [phase]);
  const open = () => {
    base.current = count;
    // The system browser, at this server's passkey settings (the app's own windows can't create passkeys).
    if (desktop.openPasskeySettings) desktop.openPasskeySettings();
    else window.open(passkeySettingsUrl(), '_blank', 'noopener');
    setPhase('waiting');
  };
  return (
    <div class="passkey-add desktop" data-desktop-add-passkey={phase || 'idle'}>
      {phase === 'waiting' ? (
        <div class="row-actions" role="status">
          <span class="spin" aria-hidden="true" />
          <span class="small">{t('Create the passkey in your browser. This list shows it once it is added.')}</span>
          <button class="btn small" data-action="desktop-add-passkey-cancel" onClick={() => { setPhase(null); reload(); }}>{t('Cancel')}</button>
        </div>
      ) : (
        <div class="row-actions">
          <button class="btn small primary" data-action="desktop-add-passkey" onClick={open}>{phase === 'timeout' ? t('Try again') : t('Add a passkey')}</button>
          <span class="muted small">{phase === 'timeout' ? t('No new passkey arrived. Add it in the browser, or try again.') : t('Opens this server in your browser, where the passkey is created.')}</span>
        </div>
      )}
    </div>
  );
}

/** Settings → Login and Security, scrolled to Passkeys. */
export function openPasskeySettings() {
  setState({ activity: 'settings', settingsPage: 'login', settingsAnchor: { id: 'passkeys', at: Date.now() } });
}

/** /?settings=passkeys (the desktop app's Add, in the browser): opens the passkey settings once signed in. */
export function openPasskeySettingsFromUrl() {
  const params = new URLSearchParams(location.search);
  if (params.get('settings') !== 'passkeys') return;
  params.delete('settings');
  const rest = params.toString();
  history.replaceState(history.state, '', `${location.pathname}${rest ? `?${rest}` : ''}${location.hash}`);
  openPasskeySettings();
}

/** After a sign-in: ask the server once whether to show the reminder (it counts as shown when asked); whether it shows. */
export async function checkPasskeyReminder() {
  if (!passkeyAddress()) return false;
  try {
    const r = await api.get('/api/passkeys/reminder');
    if (r && r.show) setState({ passkeyReminder: true });
    return !!(r && r.show);
  } catch { return false; }
}

/** “Set up a passkey for easier sign-in next time”: Set up now, Later (this sign-in), Don't ask again (this server). */
export function PasskeyReminder() {
  const show = useStore((s) => !!s.passkeyReminder);
  if (!show) return null;
  const close = () => setState({ passkeyReminder: false });
  return (
    <div class="passkey-reminder" role="dialog" aria-label={t('Set up a passkey')} data-passkey-reminder>
      <div class="passkey-reminder-text">{t('Set up a passkey for easier sign-in next time')}</div>
      <div class="row-actions">
        <button class="btn small primary" data-action="passkey-reminder-setup" onClick={() => { close(); openPasskeySettings(); }}>{t('Set up now')}</button>
        <button class="btn small" data-action="passkey-reminder-later" onClick={close}>{t('Later')}</button>
        <button class="btn small" data-action="passkey-reminder-never" onClick={() => { close(); api.post('/api/passkeys/reminder', { never: true }).catch(errorToast); }}>{t('Don’t ask again')}</button>
      </div>
    </div>
  );
}
