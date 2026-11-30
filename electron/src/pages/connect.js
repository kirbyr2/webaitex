// The Remote edition's connection page: protocol, host and port of a
// WebAiTeX server. Checking and connecting happen in the main process
// (window.webaitexDesktop, from the preload).
'use strict';

(async () => {
  const api = window.webaitexDesktop;
  const $ = (id) => document.getElementById(id);
  const state = await api.state();
  const S = state.strings;
  const DEFAULTS = { http: '80', https: '443' };

  document.documentElement.lang = state.lang;
  document.title = S.connectTitle;
  if (state.icon) $('logo').src = state.icon; else $('logo').hidden = true;
  const text = { title: 'connectTitle', intro: 'connectIntro', 'l-protocol': 'protocol', 'l-host': 'host', 'l-port': 'port', 'l-address': 'address', connect: 'connect', cancel: 'cancel', 'error-title': 'errorTitle', 'http-warning': 'httpWarning' };
  for (const [id, key] of Object.entries(text)) $(id).textContent = S[key];
  $('host').placeholder = S.hostPlaceholder;

  const form = $('form');
  const protocol = $('protocol');
  const host = $('host');
  const port = $('port');
  const c = state.connection || { protocol: 'https', host: '', port: 443 };
  protocol.value = c.protocol === 'http' ? 'http' : 'https';
  host.value = c.host || '';
  port.value = String(c.port || DEFAULTS[protocol.value]);
  $('cancel').hidden = !state.canCancel;

  let busy = false;
  const value = () => ({ protocol: protocol.value, host: host.value, port: port.value });

  function setBusy(on, message = '') {
    busy = on;
    for (const el of [protocol, host, port, $('connect')]) el.disabled = on;
    $('cancel').hidden = !(on || state.canCancel);
    $('status').textContent = message;
  }

  function showError(message) {
    $('error').hidden = !message;
    $('error-text').textContent = message || '';
    $('connect').textContent = message ? S.retry : S.connect;
  }

  async function preview(showFieldErrors) {
    const r = await api.preview(value());
    host.setAttribute('aria-invalid', String(!r.ok && r.field === 'host' && showFieldErrors));
    port.setAttribute('aria-invalid', String(!r.ok && r.field === 'port' && showFieldErrors));
    $('host-error').textContent = !r.ok && r.field === 'host' && showFieldErrors ? r.message : '';
    $('port-error').textContent = !r.ok && r.field === 'port' && showFieldErrors ? r.message : '';
    $('url').textContent = r.ok ? r.url : '—';
    $('http-warning').hidden = !(r.ok && r.insecure);
    return r;
  }

  // A port still at the other protocol's default follows the protocol.
  let lastProtocol = protocol.value;
  protocol.addEventListener('change', () => {
    if (!port.value.trim() || port.value.trim() === DEFAULTS[lastProtocol]) port.value = DEFAULTS[protocol.value];
    lastProtocol = protocol.value;
    preview(false);
  });
  host.addEventListener('input', () => { showError(''); preview(false); });
  port.addEventListener('input', () => { showError(''); preview(false); });
  host.addEventListener('blur', () => { if (host.value.trim()) preview(true); });

  async function connect() {
    if (busy) return;
    const r = await preview(true);
    if (!r.ok) { (r.field === 'port' ? port : host).focus(); return; }
    showError('');
    setBusy(true, S.connecting.replace('{url}', r.url));
    const result = await api.connect(value());
    if (result.ok) return; // the server's page replaces this one
    setBusy(false);
    if (result.cancelled) return;
    showError(result.message);
    $('connect').focus();
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); connect(); });
  $('cancel').addEventListener('click', () => api.cancel());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.canCancel) { e.preventDefault(); api.cancel(); }
  });

  document.querySelector('main').hidden = false;
  await preview(false);
  if (state.error) showError(state.error);
  if (state.autoConnect) connect();
  else (host.value ? $('connect') : host).focus();
})();
