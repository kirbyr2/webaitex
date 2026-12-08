// Login page, dialogs, toasts and the image lightbox.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { useStore, setState } from '../store.js';
import { holdToast } from '../actions.js';
import { t, LANGUAGES, chooseLanguage } from '../i18n.js';
import { publicIp } from '../../shared/ip.js';
import { PasskeyChoice } from './Passkeys.jsx';
import { compareHost } from '../../shared/hostcheck.js';

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/;
/** A plausible IPv4 or IPv6 address (the server validates it again). */
export function validIp(v) {
  if (typeof v !== 'string' || v.length > 45) return false;
  if (IPV4.test(v)) return true;
  if (!/^[0-9a-fA-F:.]+$/.test(v) || !v.includes(':')) return false;
  try { return new URL(`http://[${v}]/`).hostname.length > 2; } catch { return false; }
}

/**
 * The browser's outbound IP address as Cloudflare sees it. The browser asks
 * Cloudflare directly (the endpoint allows any origin); null when the request
 * times out, is blocked or returns no valid address.
 */
let pageLookup = null;
/** This page load's outbound IP lookup (started once; sign-in, verification and the visit reuse it). */
export function pageOutboundIp() {
  if (!pageLookup) pageLookup = browserOutboundIp();
  return pageLookup;
}
export async function browserOutboundIp(timeoutMs = 4000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch('https://www.cloudflare.com/cdn-cgi/trace', { signal: ctl.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!res.ok) return null;
    const ip = (/^ip=(.+)$/m.exec(await res.text()) || [])[1];
    return publicIp(ip || '');
  } catch { return null; } finally { clearTimeout(timer); }
}

/** Approval of a sign-in request in the SSH terminal (`webaitex login <id>`), then its response code. */
function SshApproval({ onDone, compact = false, blocked = false }) {
  const [code, setCode] = useState('');
  const [request, setRequest] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const timer = useRef();
  async function begin() {
    setBusy(true);
    setError(null);
    setCode('');
    setRequest(null);
    setCopied(false);
    try {
      // One Cloudflare lookup per new sign-in request; the server keeps it for the approval and the session.
      const browserIp = await pageOutboundIp();
      setRequest(await api.post('/api/login/request', { browserIp }));
    }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  useEffect(() => { if (!blocked) begin(); return () => clearTimeout(timer.current); }, [blocked]);
  // Follow the request: approved / denied in the terminal, or expired.
  const [state, setLoginState] = useState('pending');
  useEffect(() => {
    setLoginState('pending');
    if (!request) return undefined;
    let stop = false;
    const poll = async () => {
      try {
        const r = await api.get('/api/login/status', { requestId: request.requestId });
        if (stop) return;
        setLoginState(r.state);
        if (r.state === 'pending' || r.state === 'approved') timer2 = setTimeout(poll, 2000);
      } catch { if (!stop) timer2 = setTimeout(poll, 5000); }
    };
    let timer2 = setTimeout(poll, 1500);
    return () => { stop = true; clearTimeout(timer2); };
  }, [request && request.requestId]);
  const command = request ? `webaitex login ${request.requestId}` : '';
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch { setError(t('Select the command and copy it manually.')); }
  }
  const submit = async (e) => {
    e.preventDefault();
    if (!request || busy) return;
    setBusy(true);
    setError(null);
    try { await api.post('/api/login', { requestId: request.requestId, code: code.trim() }); onDone(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  };
  return (
    <form class={`ssh-approval ${compact ? 'compact' : ''}`} onSubmit={submit}>
      <p>{t('To sign in, connect to the VPS over SSH and run:')}</p>
      {request && <div class="cmd login-command">
        <code>{command}</code>
        <button type="button" class="btn small copy-btn" onClick={copy}>{t(copied ? 'Copied' : 'Copy')}</button>
      </div>}
      <p class="muted small">{t('Check the browser details in the terminal. After approval, paste the response code here within 60 seconds.')}</p>
      {state === 'approved' && <div class="login-state ok" role="status">{t('Approved in the terminal. Enter the response code it printed.')}</div>}
      {state === 'denied' && <div class="login-state bad" role="alert">{t('This sign-in request was denied in the terminal.')} <button type="button" class="linkish" onClick={begin}>{t('New sign-in request')}</button></div>}
      {(state === 'expired' || state === 'unknown') && <div class="login-state bad" role="alert">{t('This sign-in request expired.')} <button type="button" class="linkish" onClick={begin}>{t('New sign-in request')}</button></div>}
      <input class="code-input" autocomplete="one-time-code" spellcheck={false} placeholder={t('Response code')} aria-label={t('Response code')} value={code} onInput={(e) => setCode(e.currentTarget.value)} />
      {error && <div class="error small" role="alert">{error}</div>}
      <button type="submit" class="btn primary big" disabled={blocked || !request || !code.trim() || busy}>{t('Sign in')}</button>
      <button type="button" class="btn ghost small" disabled={blocked || busy} onClick={begin}>{t('New sign-in request')}</button>
    </form>
  );
}

const CHANNEL_NAMES = { telegram: 'Telegram', smtp: 'email' };

/** A browser away for more than 30 days: a code from the selected channels, with SSH approval always offered. */
function CodeVerification({ channels, onDone, blocked = false }) {
  const [req, setReq] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true); setError(null); setCode('');
    try { setReq(await api.post('/api/session/verify/start', { browserIp: await pageOutboundIp() })); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  useEffect(() => { if (!blocked) send(); }, [blocked]);
  const submit = async (e) => {
    e.preventDefault();
    if (!req || busy) return;
    setBusy(true); setError(null);
    try { await api.post('/api/session/verify', { requestId: req.requestId, code: code.trim(), browserIp: await pageOutboundIp() }); onDone(); }
    catch (err) { setError(err.message); if (err.data && (err.data.state === 'expired' || err.data.state === 'locked')) setReq(null); }
    finally { setBusy(false); }
  };
  const names = channels.map((c) => t(CHANNEL_NAMES[c] || c)).join(t(' and '));
  return (
    <form class="code-verification" onSubmit={submit}>
      <p>{t('Enter the 6-digit code sent to {c}.', { c: names })}</p>
      {req && req.sent && req.sent.length > 0 && <div class="login-state ok" role="status">{t('Code sent to {c}. It is valid for 10 minutes and can be used once.', { c: req.sent.map((c) => t(CHANNEL_NAMES[c] || c)).join(t(' and ')) })}</div>}
      {req && req.errors && Object.entries(req.errors).map(([c, m]) => <div key={c} class="login-state bad" role="alert">{t('{c} delivery failed: {m}', { c: t(CHANNEL_NAMES[c] || c), m })}</div>)}
      <input class="code-input verify-code" inputMode="numeric" autocomplete="one-time-code" spellcheck={false} maxLength={6} placeholder={t('Verification code')} aria-label={t('Verification code')} value={code} onInput={(e) => setCode(e.currentTarget.value.replace(/\D/g, ''))} />
      {error && <div class="error small" role="alert">{error}</div>}
      <button type="submit" class="btn primary big" disabled={blocked || !req || code.trim().length !== 6 || busy}>{t('Verify')}</button>
      <button type="button" class="btn ghost small" disabled={blocked || busy} onClick={send}>{t('Send a new code')}</button>
    </form>
  );
}

/**
 * This device's language: System default first, then each language in its own
 * language. Shared by web Settings, the sign-in page and share pages.
 */
export function LanguageSelect({ id, label = true }) {
  const choice = useStore((s) => s.languageChoice || '');
  return (
    <select id={id} data-language-select value={choice} aria-label={label ? t('Language') : undefined} onChange={(e) => chooseLanguage(e.currentTarget.value || null)}>
      <option value="">{t('System default')}</option>
      {LANGUAGES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
    </select>
  );
}

/** The interface language for this device (upper-right of the welcome and share pages). */
export function LanguageSwitcher() {
  return (
    <label class="lang-switch" title={t('Language')}>
      <span class="sr-only">{t('Language')}</span>
      <LanguageSelect />
    </label>
  );
}

/**
 * The running server's version, compact ("v0.2.5"): on the sign-in screen and
 * in the document workspace's frame. Asks the server (GET /api/auth, before
 * sign-in too) when it is not known yet.
 */
export function ServerVersion({ class: cls = '' }) {
  const version = useStore((s) => s.serverVersion || (s.auth && s.auth.version) || null);
  useEffect(() => {
    if (version) return undefined;
    let live = true;
    api.get('/api/auth').then((r) => { if (live && r && r.version) setState({ serverVersion: r.version }); }).catch(() => { /* unknown: nothing shown */ });
    return () => { live = false; };
  }, [version]);
  if (!version) return null;
  const label = t('WebAiTeX server version {v}', { v: version });
  return <span class={`server-version ${cls}`} data-server-version={version} title={label} aria-label={label}>v{version}</span>;
}

/**
 * A reverse proxy that does not forward the public host and port: from the
 * Host header that GET /api/auth reports (before any sign-in is tried), or
 * from a rejected request's reason (403 Cross-origin request rejected).
 */
export function hostProblem(info, rejected = null) {
  if (rejected && (rejected.reason === 'host-port-mismatch' || rejected.reason === 'origin-mismatch')) {
    let expected = location.host;
    try { expected = new URL(rejected.origin).host; } catch { /* the page's own */ }
    return { reason: rejected.reason, expected, host: rejected.host || '' };
  }
  if (!info || typeof info.host !== 'string' || !info.host) return null; // no Host header reported
  return compareHost({ origin: location.origin, host: info.host });
}

export function HostWarning({ problem }) {
  if (!problem) return null;
  const nginx = <code>proxy_set_header Host $http_host;</code>;
  return (
    <div class="file-banner warn host-warning" role="alert" data-host-problem={problem.reason}>
      {problem.reason === 'host-port-mismatch' ? (
        <>
          <p><b>{t('The reverse proxy drops the port from the Host header.')}</b></p>
          <p>{t('The browser uses {b}, but the server received {s}.', { b: problem.expected, s: problem.host || t('(none)') })}</p>
          <p>{t('In nginx, set this inside the location block, then reload nginx:')} {nginx}</p>
        </>
      ) : (
        <>
          <p><b>{t('The reverse proxy does not forward the address the browser uses.')}</b></p>
          <p>{t('The browser uses {b}, but the server received {s}.', { b: problem.expected, s: problem.host || t('(none)') })}</p>
          <p>{t('The proxy must forward the public host name and port unchanged. In nginx:')} {nginx}</p>
        </>
      )}
      <p class="muted small">{t('Signing in is disabled until this is fixed, because every sign-in request would be rejected.')}</p>
    </div>
  );
}

export function Login({ onDone }) {
  const revoked = useStore((s) => s.revoked);
  const verify = useStore((s) => s.auth && s.auth.verify);
  const info = useStore((s) => s.authInfo || null);
  const rejected = useStore((s) => s.originRejected || null);
  const problem = hostProblem(info, rejected);
  const blocked = !!problem;
  const channels = (verify && verify.channels) || [];
  return (
    <div class="login">
      <LanguageSwitcher />
      <div class="login-card">
        <h1 class="login-logo"><img src="/logo.svg" alt="WebAiTeX" width="236" height="58" /><ServerVersion class="login-version" /></h1>
        <HostWarning problem={problem} />
        {revoked && <div class="file-banner warn">{t('This session was revoked. Sign in again.')}</div>}
        {verify ? (
          <>
            <div class="login-state info" role="status">{t('Your last visit from this browser was more than 30 days ago. Verify to continue.')}</div>
            <PasskeyChoice onDone={onDone} blocked={blocked} info={info} />
            {channels.length > 0 && <CodeVerification channels={channels} onDone={onDone} blocked={blocked} />}
            {channels.length > 0 && <div class="login-or"><span>{t('or approve over SSH')}</span></div>}
            <SshApproval onDone={onDone} compact={channels.length > 0} blocked={blocked} />
          </>
        ) : <><PasskeyChoice onDone={onDone} blocked={blocked} info={info} /><SshApproval onDone={onDone} blocked={blocked} /></>}
      </div>
    </div>
  );
}

export function Dialog() {
  const d = useStore((s) => s.dialog);
  const [value, setValue] = useState('');
  const [all, setAll] = useState(false);
  const [enc, setEnc] = useState(null);
  const [engine, setEngine] = useState(null);
  const encodings = useStore((s) => (s.serverInfo && s.serverInfo.encodings) || ['UTF-8']);
  const inputRef = useRef();
  useEffect(() => {
    if (!d) return;
    const initial = d.kind === 'conflict' ? (d.suggestion || '') : (d.value || '');
    setValue(initial); setAll(false); setEnc(null); setEngine(null);
    // Select the proposed name for overtyping, unless typing has already begun.
    setTimeout(() => { const el = inputRef.current; if (el && el.value === initial) el.select(); }, 20);
  }, [d]);
  useEffect(() => {
    if (!d) return undefined;
    // Escape dismisses the dialog wherever the focus is.
    const esc = (e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); d.resolve(null); } };
    document.addEventListener('keydown', esc);
    return () => document.removeEventListener('keydown', esc);
  }, [d]);
  if (!d) return null;
  const close = (v) => d.resolve(v);
  // New File: a .tex name offers encoding and engine; a Markdown name offers an encoding.
  const nf = d.kind === 'newfile';
  const lower = value.trim().toLowerCase();
  const isTex = nf && (d.tex || lower.endsWith('.tex'));
  const isMd = nf && !isTex && /\.(md|markdown)$/.test(lower);
  const defs = d.defaults || {};
  const curEnc = enc || (isTex ? defs.texEncoding : defs.mdEncoding) || 'UTF-8';
  const curEngine = engine || defs.engine || 'project';
  const submit = () => {
    if (!nf) return close(d.kind === 'prompt' ? value : true);
    if (!value.trim()) return undefined;
    return close({ name: value.trim(), tex: isTex, encoding: isTex || isMd ? curEnc : null, engine: isTex ? curEngine : null });
  };
  return (
    <div class="modal-back" onMouseDown={(e) => { if (e.target === e.currentTarget) close(null); }}>
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-title">{d.title}</div>
        {d.body && <div class="modal-body">{d.body}</div>}
        {(d.kind === 'prompt' || nf) && (
          <input ref={inputRef} class="modal-input" value={value} placeholder={d.placeholder} aria-label={d.placeholder || d.title} onInput={(e) => setValue(e.currentTarget.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} />
        )}
        {(isTex || isMd) && (
          <div class="newfile-fields">
            <label class="field"><span>{t('Encoding')}</span>
              <select class="nf-encoding" value={curEnc} onChange={(e) => setEnc(e.currentTarget.value)}>
                {[...new Set([...encodings, curEnc])].map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
            {isTex && <label class="field"><span>{t('Engine')}</span>
              <select class="nf-engine" value={curEngine} onChange={(e) => setEngine(e.currentTarget.value)}>
                <option value="project">{t('Use project engine')}</option>
                <option value="pdflatex">pdfLaTeX</option>
                <option value="xelatex">XeLaTeX</option>
                <option value="lualatex">LuaLaTeX</option>
              </select>
            </label>}
            <p class="muted small">{isTex
              ? (curEngine === 'project' ? t('Adds % !TeX encoding = {e}. The build follows the project’s latexmk configuration.', { e: curEnc }) : t('Adds % !TeX encoding = {e} and % !TeX program = {p}. Builds of this file as the root document use that engine.', { e: curEnc, p: curEngine }))
              : t('The file is saved in {e}.', { e: curEnc })}</p>
          </div>
        )}
        {d.kind === 'choice' && d.applyAll && (
          <label class="check"><input type="checkbox" data-action="apply-all" checked={all} onChange={(e) => setAll(e.currentTarget.checked)} /> {t('Apply to all')}</label>
        )}
        {d.kind === 'conflict' && (
          <>
            <label class="field"><span>{t('New name (for Rename)')}</span><input ref={inputRef} value={value} onInput={(e) => setValue(e.currentTarget.value)} /></label>
            {d.multiple && <label class="check"><input type="checkbox" data-action="apply-all" checked={all} onChange={(e) => setAll(e.currentTarget.checked)} /> {t('Apply to all')}</label>}
          </>
        )}
        <div class="modal-actions">
          {d.kind === 'choice' ? (
            // choices: [{ value, label, primary, danger }] (Cancel resolves null); with applyAll: { value, all }
            d.choices.map((c) => <button key={c.value} class={`btn${c.primary ? ' primary' : ''}${c.danger ? ' danger' : ''}`} data-choice={c.value} onClick={() => close(d.applyAll ? { value: c.value, all } : c.value)}>{c.label}</button>)
          ) : d.kind === 'conflict' ? (
            <>
              <button class="btn" data-choice="cancel" onClick={() => close({ action: 'cancel', all })}>{t('Cancel')}</button>
              <button class="btn danger" data-choice="replace" onClick={() => close({ action: 'overwrite', all })}>{t('Replace')}</button>
              <button class="btn primary" data-choice="rename" onClick={() => close({ action: 'rename', name: all ? null : value, all })}>{t('Rename')}</button>
            </>
          ) : (
            <>
              <button class="btn" onClick={() => close(null)}>{t('Cancel')}</button>
              <button class="btn primary" disabled={nf && !value.trim()} onClick={submit}>{d.okLabel || t('OK')}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// The pointer's last position, for toasts that let clicks through (they get no
// pointer events of their own).
const pointer = { x: -1, y: -1 };

export function Toasts() {
  const toasts = useStore((s) => s.toasts || []);
  const ref = useRef();
  // A toast's timer pauses while the pointer is anywhere inside it, buttons
  // included, and resumes with the time left when the pointer leaves.
  useEffect(() => {
    const check = () => {
      const host = ref.current;
      if (!host) return;
      for (const el of host.querySelectorAll('[data-toast-id]')) {
        const r = el.getBoundingClientRect();
        holdToast(el.dataset.toastId, pointer.x >= r.left && pointer.x <= r.right && pointer.y >= r.top && pointer.y <= r.bottom);
      }
    };
    const move = (e) => { pointer.x = e.clientX; pointer.y = e.clientY; check(); };
    const away = (e) => { if (!e.relatedTarget) { pointer.x = -1; pointer.y = -1; check(); } };
    window.addEventListener('pointermove', move, { capture: true, passive: true });
    window.addEventListener('pointerdown', move, { capture: true, passive: true });
    document.addEventListener('pointerout', away, true);
    // A new toast may appear under a resting pointer.
    check();
    return () => { window.removeEventListener('pointermove', move, true); window.removeEventListener('pointerdown', move, true); document.removeEventListener('pointerout', away, true); };
  }, [toasts.length]);
  return (
    <div class="toasts" ref={ref}>
      {toasts.map((x) => (
        <div key={x.id} data-toast-id={x.id} class={`toast ${x.kind} ${x.action ? 'has-action' : ''}`} role={x.kind === 'error' ? 'alert' : 'status'}>
          <span class="toast-text">{x.message}</span>
          {x.action && <button type="button" class="btn tiny toast-action" data-action={x.action.name || undefined} onClick={x.action.onClick}>{x.action.label}</button>}
        </div>
      ))}
    </div>
  );
}

/** Open the in-app image viewer on images[index] ({ src, name, download? }). */
export function openLightbox(images, index = 0) {
  const list = (images || []).filter((x) => x && x.src);
  if (list.length) setState({ lightbox: { images: list, index: Math.max(0, Math.min(index, list.length - 1)) } });
}

export function Lightbox() {
  const lb = useStore((s) => s.lightbox);
  const copy = useStore((s) => s.copyFallback);
  const gallery = lb == null ? null : typeof lb === 'string' ? { images: [{ src: lb }], index: 0 } : lb;
  const count = gallery ? gallery.images.length : 0;
  const go = (d) => setState((s) => (s.lightbox && typeof s.lightbox === 'object' ? { lightbox: { ...s.lightbox, index: (s.lightbox.index + d + count) % count } } : null));
  useEffect(() => {
    if (!gallery) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setState({ lightbox: null }); }
      else if (e.key === 'ArrowLeft' && count > 1) { e.preventDefault(); go(-1); }
      else if (e.key === 'ArrowRight' && count > 1) { e.preventDefault(); go(1); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [!!gallery, count]);
  if (copy != null) {
    return (
      <div class="modal-back" onMouseDown={() => setState({ copyFallback: null })}>
        <div class="modal" onMouseDown={(e) => e.stopPropagation()}>
          <div class="modal-title">{t('Copy')}</div>
          <textarea class="preview-text" rows={12} readOnly value={copy} onFocus={(e) => e.currentTarget.select()} />
          <div class="modal-actions"><button class="btn" onClick={() => setState({ copyFallback: null })}>{t('Close')}</button></div>
        </div>
      </div>
    );
  }
  if (!gallery) return null;
  const cur = gallery.images[gallery.index] || gallery.images[0];
  const stop = (e) => e.stopPropagation();
  return (
    <div class="lightbox" role="dialog" aria-modal="true" aria-label={t('Image viewer')} onClick={() => setState({ lightbox: null })}>
      <img src={cur.src} alt={cur.name || ''} onClick={stop} />
      <div class="lightbox-bar" onClick={stop}>
        {count > 1 && <button class="btn small" title={t('Previous image')} aria-label={t('Previous image')} onClick={() => go(-1)}>‹</button>}
        {count > 1 && <span class="lightbox-count">{gallery.index + 1} / {count}</span>}
        {count > 1 && <button class="btn small" title={t('Next image')} aria-label={t('Next image')} onClick={() => go(1)}>›</button>}
        {cur.name && <span class="lightbox-name">{cur.name}</span>}
        {cur.download && <a class="btn small" href={cur.download} download>{t('Download')}</a>}
        <button class="btn small" onClick={() => setState({ lightbox: null })}>{t('Close')}</button>
      </div>
    </div>
  );
}
