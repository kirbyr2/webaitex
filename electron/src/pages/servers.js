// The server list bundled with the app: the saved servers (each known by its
// address, with the kind the user chose: This computer or Another server),
// each with its own Connect and ⋯ menu (Edit…, Set as Default / No Default,
// Clear Cookies…, Remove…), Add Server (This computer or Another server, each
// opening its own form: This computer's address, Run this server with the
// app with its checkout, and its root, chosen here (the server's own setting);
// Another server's address and optional local root, with the server root
// read-only and Change on the Server…; saved only once the
// backend answers in the kind's mode), a reorder by drag, and the setup guide (Set Up a Server…, or
// Update the Server from the version notice) with the prompts for a coding
// agent, closed with × or Esc. In a window it also shows that window's
// connection: connecting, or the error with Retry. Everything it changes goes
// through the main process (window.webaitexServers).
'use strict';

(() => {
  const api = window.webaitexServers;
  const root = document.getElementById('app');
  let st = null; // the main process's state
  let S = {};
  let view = 'list'; // list | form | setup
  let form = null; // { id | null, kind, address, run, checkout, localRoot, root (chosen here; '' for the home folder; null: as it is), rootNow, preview, checkoutStatus, error, busy }
  // The guide's tab, kept while the window is open (the page reloads in a server window).
  let setupTab = (() => { try { return sessionStorage.getItem('setupTab') === 'vps' ? 'vps' : 'local'; } catch { return 'local'; } })();
  let setupUpdate = false; // opened from the version notice: Update the Server
  let addMenu = false;
  let rowMenu = null; // the id of the row whose ⋯ menu is open
  let flash = null;

  const ICONS = {
    local: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2.5" width="13" height="8.5" rx="1.2"/><path d="M5.5 14h5M8 11v3"/></svg>',
    remote: '<svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c1.8 1.7 2.7 3.8 2.7 6.2S9.8 12.5 8 14.2M8 1.8C6.2 3.5 5.3 5.6 5.3 8s.9 4.5 2.7 6.2"/></svg>',
  };
  const fill = (key, vars = {}) => Object.entries(vars).reduce((s, [k, v]) => s.split(`{${k}}`).join(String(v)), S[key] || key);
  /** A tiny element builder: h('div', { class, onClick, … }, children…). */
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (k === 'html') el.innerHTML = v;
      else if (k === 'value') el.value = v;
      else if (k === 'checked') el.checked = !!v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
    for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : String(c));
    return el;
  }
  const icon = (kind) => h('span', { class: 'icon', 'aria-hidden': 'true', html: ICONS[kind] || ICONS.remote });
  const server = (id) => (st.servers || []).find((s) => s.id === id) || null;

  async function load() {
    st = await api.state();
    S = st.strings;
    document.documentElement.lang = st.lang;
    // A window without the native title bar (macOS, Windows): a strip to drag it by, clear of the window controls.
    document.body.classList.toggle(`titlebar-${st.platform}`, st.mode === 'window' && (st.platform === 'darwin' || st.platform === 'win32'));
    if (rowMenu && !server(rowMenu)) rowMenu = null;
  }
  /** The protocol's default port (an empty port field means it, whatever the kind). */
  const defaultPort = (protocol) => String(st.defaultPorts[protocol] || st.defaultPorts.https);

  // ---- the views

  function header() {
    return h('header', {},
      st.icon ? h('img', { src: st.icon, alt: '' }) : null,
      h('div', {}, h('h1', {}, S.serversTitle), h('p', { class: 'muted small' }, S.serversIntro)));
  }

  function connectionBanner() {
    const s = server(st.windowServer);
    if (st.connecting && s) {
      return h('div', { class: 'banner info', role: 'status' },
        h('span', { class: 'spin' }), fill(s.run ? 'starting' : 'connecting', { url: s.display }),
        h('div', { class: 'actions' }, h('button', { onClick: () => api.cancel() }, S.cancel)));
    }
    if (!st.error) return null;
    const e = st.error;
    return h('div', { class: 'banner error', role: 'alert' },
      h('strong', {}, s ? fill('cannotConnect', { address: s.display }) : S.errorTitle),
      h('p', {}, e.message),
      e.detail ? h('p', { class: 'muted small' }, e.detail) : null,
      e.command ? [h('p', { class: 'small' }, S.fixCommand), h('pre', {}, e.command)] : null,
      h('div', { class: 'actions' },
        s ? h('button', { class: 'primary', onClick: () => api.connect(s.id) }, S.retry) : null,
        // The backend's mode doesn't match the kind (update29): edit the server, or remove it and add it as the other kind.
        s && e.mismatch ? h('button', { 'data-action': 'edit', onClick: () => openForm(s.id) }, S.editServer) : null,
        s && e.mismatch ? h('button', { 'data-action': 'remove', onClick: () => api.remove(s.id) }, S.removeMenu) : null,
        e.command ? h('button', { onClick: () => copy(e.command) }, S.copyCommand) : null,
        e.log ? h('button', { onClick: () => api.openLog() }, S.showServerLog) : null,
        e.guide ? h('button', { class: 'link', onClick: () => api.openGuide(e.guide) }, S.openInstallGuide) : null));
  }

  // ---- each server's status: run with the app from its phase; the others probed once each time the list opens
  const probes = new Map(); // id -> { state: 'checking' | 'ok' | 'down', version, ms, message }
  function probeAll() {
    for (const s of st.servers) {
      if (s.run) { if (s.phase === 'running') probeOne(s.id); continue; }
      probeOne(s.id);
    }
  }
  async function probeOne(id) {
    probes.set(id, { state: 'checking' });
    renderRowStatus(id);
    let r;
    try { r = await api.probe(id); } catch { r = { ok: false, message: '' }; }
    probes.set(id, r && r.ok ? { state: 'ok', version: r.version, ms: r.ms } : { state: 'down', message: (r && r.message) || '', mismatch: !!(r && r.mismatch) });
    renderRowStatus(id);
  }
  /** The dot and the text of a row: green, yellow, red, or gray for a backend run with the app that isn't started. */
  function statusOf(s) {
    const p = probes.get(s.id);
    if (s.phase === 'restarting') return { dot: 'yellow', text: S.statusRestarting };
    if (s.run) {
      if (s.phase === 'starting') return { dot: 'yellow', text: S.statusStarting };
      if (s.phase === 'failed') return { dot: 'red', text: S.statusFailedStart };
      if (s.phase !== 'running') return { dot: 'gray', text: S.statusNotStarted };
      if (p && p.state === 'down' && p.mismatch) return { dot: 'red', text: S.statusMismatch, title: p.message };
      return { dot: 'green', text: p && p.state === 'ok' && p.version ? `v${p.version} · ${S.statusRunning}` : S.statusRunning };
    }
    if (!p || p.state === 'checking') return { dot: 'yellow', text: S.statusChecking };
    if (p.state === 'down') return { dot: 'red', text: p.mismatch ? S.statusMismatch : S.statusUnreachable, title: p.message };
    // This computer (a local-mode backend started some other way): its state; Another server: the latency.
    if (s.kind === 'local') return { dot: 'green', text: `v${p.version} · ${S.statusRunning}` };
    return { dot: 'green', text: `v${p.version}`, ms: p.ms };
  }
  function statusCell(s) {
    const x = statusOf(s);
    return h('span', { class: 'status', 'data-status': x.dot, title: x.title || null },
      h('span', { class: `dot ${x.dot}`, 'aria-hidden': 'true' }),
      h('span', { class: 'status-text' }, x.text),
      x.ms != null ? h('span', { class: 'probe-time' }, ` · ${fill('probeTime', { ms: x.ms })}`) : null);
  }
  function actionButton(s) {
    const x = statusOf(s);
    if (s.run && x.dot === 'gray') return h('button', { 'data-action': 'connect', onClick: (ev) => { ev.stopPropagation(); api.connect(s.id); } }, S.startAndConnect);
    if (!s.run && x.dot === 'red') return h('button', { 'data-action': 'retry', onClick: (ev) => { ev.stopPropagation(); probeOne(s.id); } }, S.retry);
    return h('button', { 'data-action': 'connect', onClick: (ev) => { ev.stopPropagation(); api.connect(s.id); } }, S.connect);
  }
  function renderRowStatus(id) {
    const s = server(id);
    const li = root.querySelector(`li[data-id="${CSS.escape(id)}"]`);
    if (!s || !li) return;
    const old = li.querySelector('.status');
    if (old) old.replaceWith(statusCell(s));
    const btn = li.querySelector('[data-action="connect"], [data-action="retry"]');
    if (btn) btn.replaceWith(actionButton(s));
  }

  function listView() {
    const rows = st.servers.map((s) => {
      const open = rowMenu === s.id;
      const li = h('li', {
        draggable: 'true', 'data-id': s.id, 'data-kind': s.kind,
        onDblclick: (ev) => { if (!ev.target.closest('button')) api.connect(s.id); },
        // The row's context-menu key, or Shift+F10: its ⋯ menu.
        onKeydown: (ev) => {
          if (ev.key === 'ContextMenu' || (ev.key === 'F10' && ev.shiftKey)) { ev.preventDefault(); openRowMenu(s.id); }
        },
        onContextmenu: (ev) => { ev.preventDefault(); openRowMenu(s.id); },
      },
      icon(s.kind),
      h('button', { class: 'addr', 'data-action': 'edit', title: fill('editTitle', { address: s.display }), onClick: () => openForm(s.id) }, s.display),
      s.id === st.windowServer ? h('span', { class: 'tag this-window' }, S.thisWindow) : null,
      s.isDefault ? h('span', { class: 'tag' }, S.defaultTag) : null,
      s.run ? h('span', { class: 'tag' }, S.runsWithApp) : null,
      statusCell(s),
      actionButton(s),
      h('div', { class: 'menu row-menu' },
        h('button', { class: 'more', 'data-action': 'more', title: fill('moreActions', { address: s.display }), 'aria-label': fill('moreActions', { address: s.display }), 'aria-haspopup': 'menu', 'aria-expanded': String(open), onClick: (ev) => { ev.stopPropagation(); if (open) { rowMenu = null; render(); } else openRowMenu(s.id); } }, '⋯'),
        open ? h('div', { class: 'pop right', role: 'menu', onKeydown: menuKeys },
          s.isDefault && st.servers.length === 1 ? null : s.isDefault
            ? h('button', { role: 'menuitem', 'data-action': 'no-default', onClick: () => { rowMenu = null; render(); api.setDefault(null); } }, S.noDefault)
            : h('button', { role: 'menuitem', 'data-action': 'set-default', onClick: () => { rowMenu = null; render(); api.setDefault(s.id); } }, S.setDefault),
          h('button', { role: 'menuitem', 'data-action': 'edit', onClick: () => { rowMenu = null; openForm(s.id); } }, S.editServer),
          h('button', { role: 'menuitem', 'data-action': 'check-updates', onClick: () => { rowMenu = null; render(); api.checkUpdates(s.id); } }, S.checkUpdates),
          h('button', { role: 'menuitem', 'data-action': 'restart-backend', disabled: s.canRestart === false, title: s.canRestart === false ? S.restartNotStarted : null, onClick: async () => {
            rowMenu = null; render();
            const r = await api.restart(s.id);
            if (r && r.unreachable) { probes.set(s.id, { state: 'down', message: '' }); renderRowStatus(s.id); } else if (r && r.ok && !s.run) probeOne(s.id);
          } }, S.restartBackend),
          h('button', { role: 'menuitem', 'data-action': 'clear-cookies', onClick: () => { rowMenu = null; render(); api.clearCookies(s.id); } }, S.clearCookies),
          h('button', { role: 'menuitem', 'data-action': 'remove', onClick: () => { rowMenu = null; render(); api.remove(s.id); } }, S.removeMenu)) : null));
      dragRow(li);
      return li;
    });
    const empty = !rows.length;
    return h('section', { class: 'card' },
      header(),
      st.mode === 'window' ? connectionBanner() : null,
      h('ul', { class: 'list', 'aria-label': S.serversTitle }, empty ? h('li', { class: 'empty' }, S.noServers) : rows),
      h('div', { class: 'actions' },
        h('div', { class: 'menu' },
          h('button', { id: 'add-server', class: empty ? 'primary' : null, 'aria-haspopup': 'menu', 'aria-expanded': String(addMenu), onClick: (ev) => { ev.stopPropagation(); rowMenu = null; addMenu = !addMenu; render(); } }, `+ ${S.addServer}`),
          addMenu ? h('div', { class: 'pop', role: 'menu', onKeydown: menuKeys },
            h('button', { role: 'menuitem', 'data-kind': 'local', onClick: () => openForm(null, st.starts.local) }, icon('local'), h('span', { class: 'entry' }, S.thisComputer, h('span', { class: 'sub' }, S.thisComputerSub))),
            h('button', { role: 'menuitem', 'data-kind': 'remote', onClick: () => openForm(null, st.starts.remote) }, icon('remote'), h('span', { class: 'entry' }, S.anotherServer, h('span', { class: 'sub' }, S.anotherServerSub)))) : null),
        h('span', { class: 'spacer' }),
        h('span', { class: 'small' }, empty ? `${S.noServerYet} ` : null, h('button', { class: 'link', id: 'set-up', onClick: () => openSetup() }, S.setUpServer))));
  }

  /** A row's ⋯ menu, with the keyboard focus on its first item. */
  function openRowMenu(id) {
    addMenu = false;
    rowMenu = id;
    render();
    const first = root.querySelector(`li[data-id="${CSS.escape(id)}"] .pop button`);
    if (first) first.focus();
  }
  /** Arrow keys move in an open menu; Esc closes it (back to its button). */
  function menuKeys(ev) {
    const items = [...ev.currentTarget.querySelectorAll('button')];
    const i = items.indexOf(document.activeElement);
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const next = items[(i + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length];
      if (next) next.focus();
    }
  }

  // Reorder by drag.
  let dragId = null;
  function dragRow(li) {
    li.addEventListener('dragstart', (ev) => { dragId = li.dataset.id; li.classList.add('dragging'); ev.dataTransfer.effectAllowed = 'move'; ev.dataTransfer.setData('text/plain', dragId); });
    li.addEventListener('dragend', () => { dragId = null; li.classList.remove('dragging'); for (const x of root.querySelectorAll('.drop-before')) x.classList.remove('drop-before'); });
    li.addEventListener('dragover', (ev) => { if (!dragId) return; ev.preventDefault(); for (const x of root.querySelectorAll('.drop-before')) x.classList.remove('drop-before'); li.classList.add('drop-before'); });
    li.addEventListener('drop', async (ev) => {
      ev.preventDefault();
      if (!dragId || dragId === li.dataset.id) return;
      const ids = st.servers.map((s) => s.id).filter((id) => id !== dragId);
      ids.splice(ids.indexOf(li.dataset.id), 0, dragId);
      await api.reorder(ids);
    });
  }

  // ---- the form

  /** The port field: empty when it is the protocol's default port. */
  const portField = (address) => (String(address.port || '') === defaultPort(address.protocol) ? '' : String(address.port || ''));

  /**
   * The form of a kind (update29): Add Server's entry (start: This computer or
   * Another server) or a saved server's own kind. There is no kind to choose.
   */
  function openForm(id, start = null) {
    const s = id ? server(id) : null;
    form = s
      ? { id: s.id, kind: s.kind, address: { ...s.address, port: portField(s.address) }, run: s.run, checkout: s.checkout || '', localRoot: s.localRoot, root: null, rootNow: { root: s.serverRoot, home: null }, preview: null, checkoutStatus: null, error: null, busy: null, addressDone: true }
      : { id: null, kind: start.kind, address: { ...start.address, port: start.address.port ? portField(start.address) : '' }, run: !!start.run, checkout: '', localRoot: null, root: null, rootNow: { root: null, home: null }, preview: null, checkoutStatus: null, error: null, busy: null };
    view = 'form';
    addMenu = false;
    rowMenu = null;
    render();
    preview(false);
    if (form.run) checkCheckout();
    if (s && s.kind === 'local') readRoot(form);
  }

  /** The root as the server has it now: it may have been changed in its Settings. */
  async function readRoot(f) {
    const now = await api.root(f.id);
    if (form !== f || !now) return;
    f.rootNow = now;
    renderRoot();
  }
  /** This computer's root: what was chosen here, else what the server has; the home folder without a choice. */
  function renderRoot() {
    const el = root.querySelector('#root-path');
    if (!el || !form) return;
    const f = form;
    const shown = f.root === null ? f.rootNow.root : f.root || f.rootNow.home;
    // (A server of the list whose root was never read, and doesn't run now.)
    el.textContent = shown || (f.id && f.root === null ? S.rootUnknown : S.rootHome);
    const clear = root.querySelector('#clear-root');
    clear.hidden = f.root === null ? !f.rootNow.root || !f.rootNow.home || f.rootNow.root === f.rootNow.home : !f.root;
  }

  async function preview(showErrors) {
    if (!form) return null;
    const r = await api.preview({ protocol: form.address.protocol, host: form.address.host, port: form.address.port }, form.id);
    form.preview = r;
    form.showErrors = showErrors || form.showErrors;
    renderPreview();
    return r;
  }
  function renderPreview() {
    const r = form && form.preview;
    if (!r) return;
    const show = form.showErrors;
    const hostEl = root.querySelector('#host');
    const portEl = root.querySelector('#port');
    if (hostEl) hostEl.setAttribute('aria-invalid', String(!r.ok && r.field === 'host' && !!show));
    if (portEl) portEl.setAttribute('aria-invalid', String(!r.ok && r.field === 'port' && !!show));
    const err = root.querySelector('#address-error');
    if (err) err.textContent = !r.ok && show ? r.message : '';
    // The address as the app shows it: no default port.
    const url = root.querySelector('#url');
    if (url) url.textContent = r.ok ? r.display : '—';
    const warn = root.querySelector('#http-warning');
    // Another server over plain HTTP to an address that isn't this computer (update37): once the address is complete.
    if (warn) warn.hidden = !(r.ok && r.insecure && form.kind !== 'local' && form.addressDone);
  }

  async function checkCheckout() {
    if (!form) return;
    form.checkoutStatus = { checking: true };
    renderCheckout();
    form.checkoutStatus = await api.checkCheckout(form.checkout || null);
    renderCheckout();
  }
  function renderCheckout() {
    const box = root.querySelector('#checkout-status');
    if (!box || !form) return;
    box.replaceChildren();
    const c = form.checkoutStatus;
    if (!c) return;
    if (c.checking) { box.append(h('span', { class: 'spin' }), S.checking); return; }
    if (c.ok) { box.append(h('span', { class: 'ok' }, `✓ ${S.checkoutOk}`)); return; }
    box.append(h('p', {}, c.message), h('pre', {}, c.command),
      h('div', { class: 'actions' }, h('button', { onClick: () => copy(c.command) }, S.copyCommand), h('button', { onClick: () => checkCheckout() }, S.checkAgain),
        h('button', { class: 'link', onClick: () => api.openGuide('this-computer') }, S.openInstallGuide)));
  }

  function formView() {
    const f = form;
    const s = f.id ? server(f.id) : null;
    // This computer: Run this server with the app, no local root; Another server: the local root, never run with the app.
    const local = f.kind === 'local';
    const protocol = h('select', { id: 'protocol', 'aria-label': S.protocol, onChange: (ev) => {
      // An empty port stays empty: its placeholder shows the new default.
      f.address.protocol = ev.target.value;
      const portEl = root.querySelector('#port');
      if (portEl) portEl.placeholder = defaultPort(f.address.protocol);
      if (f.address.host.trim()) f.addressDone = true;
      preview(false);
    } }, h('option', { value: 'https' }, 'HTTPS'), h('option', { value: 'http' }, 'HTTP'));
    protocol.value = f.address.protocol === 'http' ? 'http' : 'https';
    const host = h('input', { id: 'host', type: 'text', value: f.address.host, placeholder: S.hostPlaceholder, autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'address-error', onInput: (ev) => { f.address.host = ev.target.value; preview(false); }, onBlur: () => { if (f.address.host.trim()) { f.addressDone = true; preview(true); } } });
    const port = h('input', { id: 'port', type: 'number', min: '1', max: '65535', value: String(f.address.port || ''), placeholder: defaultPort(f.address.protocol), onInput: (ev) => { f.address.port = ev.target.value; preview(false); }, onBlur: () => { if (f.address.host.trim()) { f.addressDone = true; renderPreview(); } } });

    const runSection = !local ? null : h('div', { id: 'run-section', class: 'section' },
      h('label', { class: 'check' }, h('input', { type: 'checkbox', id: 'run', checked: f.run, onChange: (ev) => { f.run = ev.target.checked; render(); if (f.run) checkCheckout(); } }), h('strong', {}, S.runWithApp)),
      h('p', { class: 'muted small' }, S.runWithAppHelp, ' ', h('button', { class: 'link', onClick: () => api.openGuide('this-computer') }, S.openInstallGuide)),
      f.run ? h('div', { class: 'field' }, h('span', {}, S.checkoutLabel),
        h('div', { class: 'pathrow' },
          h('input', { type: 'text', id: 'checkout', value: f.checkout, placeholder: st.defaultCheckout, spellcheck: 'false', onChange: (ev) => { f.checkout = ev.target.value.trim(); checkCheckout(); } }),
          h('button', { onClick: async () => {
            const p = await api.chooseFolder('checkout', f.checkout || null);
            if (!p) return;
            if (p.error) { f.checkoutStatus = { ok: false, message: p.error, command: '' }; renderCheckout(); return; }
            f.checkout = p; root.querySelector('#checkout').value = p; checkCheckout();
          } }, S.chooseFolder)),
        h('div', { id: 'checkout-status', class: 'small', 'aria-live': 'polite' })) : null);

    // The roots. This computer: the server's own, chosen here. Another server: its root read-only (changed on the server) and an optional local root.
    const rootSection = local ? h('div', { id: 'root-section', class: 'section' },
      h('h2', {}, S.rootTitle),
      h('div', { class: 'pathrow' },
        h('code', { id: 'root-path' }),
        h('button', { id: 'choose-root', onClick: async () => { const p = await api.chooseFolder('root', f.root || f.rootNow.root); if (p && !p.error) { f.root = p; renderRoot(); } } }, S.chooseFolder),
        h('button', { id: 'clear-root', hidden: true, onClick: () => { f.root = ''; renderRoot(); } }, S.clear)),
      h('p', { class: 'muted small', id: 'root-help' }, st.platform === 'darwin' ? S.rootHelpHereMac : S.rootHelpHere)) : h('div', { id: 'root-section', class: 'section' },
      h('h2', {}, S.rootTitle),
      h('p', { class: 'muted small', id: 'root-help' }, S.rootHelpRemote),
      h('div', { class: 'field' }, h('span', {}, S.localRootOptional),
        h('div', { class: 'pathrow' },
          h('code', { id: 'local-root' }, f.localRoot || S.rootNotSetCap),
          h('button', { id: 'choose-local-root', onClick: async () => { const p = await api.chooseFolder('localRoot', f.localRoot); if (p && !p.error) { f.localRoot = p; render(); } } }, S.chooseFolder),
          f.localRoot ? h('button', { id: 'clear-local-root', onClick: () => { f.localRoot = null; render(); } }, S.clear) : null)),
      h('div', { class: 'field mt' }, h('span', {}, S.serverRootLabel),
        h('div', { class: 'pathrow' },
          h('code', { id: 'server-root' }, (s && s.serverRoot) || S.rootUnknown),
          s ? h('button', { id: 'change-root', onClick: () => api.changeRoot(s.id) }, S.changeOnServer) : null),
        h('p', { class: 'muted small' }, S.serverRootHint)));

    // Check first, then save (update29): the app starts the backend (This computer, run with the app), asks the
    // address for its mode and saves only when it matches; after a failure the form keeps what was entered.
    const save = async () => {
      if (f.busy) return;
      const r = await preview(true);
      if (!r || !r.ok) { (r && r.field === 'port' ? root.querySelector('#port') : root.querySelector('#host')).focus(); return; }
      // Another server over plain HTTP elsewhere than this computer: added, or its address changed to such (update37).
      const moved = !s || s.display !== r.display || s.address.protocol !== f.address.protocol;
      if (!local && r.insecure && moved) {
        f.addressDone = true;
        renderPreview();
        if (!(await confirmInsecure(r.display))) return;
      }
      const input = {
        kind: f.kind,
        address: { protocol: f.address.protocol, host: f.address.host, port: f.address.port },
        run: local && !!f.run,
        checkout: local && f.run ? f.checkout || null : null,
        localRoot: local ? null : f.localRoot,
        ...(local && f.root !== null ? { root: f.root } : {}),
      };
      f.error = null;
      f.busy = local && f.run ? 'start' : 'check';
      render();
      let res;
      try { res = f.id ? await api.update(f.id, input) : await api.add(input); } catch (e) { res = { ok: false, message: String((e && e.message) || e) }; }
      f.busy = null;
      if (form !== f) return;
      if (!res.ok) {
        if (res.field) { f.preview = { ...res, ok: false }; f.showErrors = true; render(); return; }
        f.error = { message: res.message, command: res.command || null, detail: res.detail || null, mismatch: !!res.mismatch, refusal: !!res.refusal };
        render();
        return;
      }
      form = null;
      view = 'list';
      await load();
      render();
    };

    const err = f.error;
    return h('section', { class: 'card', 'data-kind': f.kind },
      h('h1', { class: 'mb' }, f.id ? fill('editTitle', { address: s ? s.display : '' }) : S.addServer),
      h('p', { class: 'kind-line', id: 'form-kind' }, icon(f.kind), h('strong', {}, local ? S.thisComputer : S.anotherServer),
        h('span', { class: 'muted small' }, ` — ${local ? S.thisComputerSub : S.anotherServerSub}`)),
      f.id ? h('p', { class: 'muted small' }, S.kindFixed) : null,
      h('div', { class: 'row mt' },
        h('label', { class: 'field' }, h('span', {}, S.protocol), protocol),
        h('label', { class: 'field host' }, h('span', {}, S.host), host),
        h('label', { class: 'field port' }, h('span', {}, S.port), port)),
      h('p', { class: 'field-error', id: 'address-error', role: 'alert' }),
      h('p', { class: 'small' }, h('span', { class: 'muted' }, `${S.address} `), h('code', { id: 'url' }, '—')),
      h('div', { class: 'danger-box', id: 'http-warning', role: 'alert', hidden: true },
        h('p', {}, h('strong', {}, S.httpDangerTitle), ' ', S.httpDangerBody),
        h('p', {}, S.httpDangerUse)),
      !f.id && !local ? h('p', { class: 'small' }, h('button', { class: 'link', onClick: () => api.openGuide('vps') }, S.vpsGuideLink)) : null,
      runSection,
      rootSection,
      err ? h('div', { class: 'banner error', role: 'alert', id: 'form-error' },
        h('p', {}, err.message),
        err.detail ? h('p', { class: 'muted small' }, err.detail) : null,
        // Refused by a local-mode backend (update37): its reason above, the notice below; it can't be saved.
        err.refusal ? h('div', { class: 'danger-box', id: 'refusal-danger' },
          h('p', {}, h('strong', {}, S.dangerLocalTitle), ' ', S.dangerLocalBody),
          h('p', {}, S.dangerLocalUse)) : null,
        err.command ? [h('p', { class: 'small' }, S.fixCommand), h('pre', {}, err.command), h('div', { class: 'actions' }, h('button', { onClick: () => copy(err.command) }, S.copyCommand))] : null) : null,
      f.id ? h('div', { class: 'section actions' },
        h('button', { onClick: () => api.clearCookies(f.id) }, S.clearCookies),
        h('button', { onClick: async () => { const r = await api.remove(f.id); if (r.ok) { form = null; view = 'list'; await load(); render(); } } }, S.remove)) : null,
      h('div', { class: 'actions' }, h('span', { class: 'spacer' }),
        h('button', { onClick: () => { form = null; view = 'list'; render(); } }, S.cancel),
        h('button', { class: 'primary', id: 'save', disabled: !!f.busy, 'aria-busy': f.busy ? 'true' : null, onClick: save },
          f.busy ? [h('span', { class: 'spin' }), f.busy === 'start' ? S.startingAndChecking : S.checkingServer] : f.id ? S.saveServer : S.addServer)));
  }

  // ---- Plain HTTP to another computer (update37): a confirmation, Go back focused.

  /** The text Copy prompt for AI copies: nothing filled in, never sent. */
  const SECURE_PROMPT = 'I want to access WebAiTeX remotely and securely. First ask which operating systems my computer and server use, whether I can log in via SSH, what address and port WebAiTeX listens on, whether I have a domain or a fixed public IP, and whether I already host a website or run a reverse proxy. Help me choose between an SSH tunnel, HTTPS with a domain and a public IP certificate. Walk me through each command, where to run it, what to replace and which address to enter under "Another server". Keep WebAiTeX authentication enabled, avoid --local and keep the backend port off the public internet. For HTTPS, explain certificate issuance and automatic renewal. Show me how to test the connection, sign-in and terminal, and how to undo the changes.';

  /** How can I connect securely?: collapsed, in the confirmation. */
  function secureGuide() {
    const copyBtn = h('button', { id: 'copy-secure-prompt', onClick: async () => {
      await api.copy(SECURE_PROMPT);
      copyBtn.textContent = S.copied;
      setTimeout(() => { copyBtn.textContent = S.copyAiPrompt; }, 1500);
    } }, S.copyAiPrompt);
    return h('details', { class: 'secure-guide', id: 'secure-guide' },
      h('summary', {}, S.secureHow),
      h('p', {}, h('strong', {}, S.secureSshTitle), ' ', fill('secureSshBody', { url: 'http://127.0.0.1:19328' })),
      h('pre', {}, 'ssh -N -L 127.0.0.1:19328:127.0.0.1:9328 user@server'),
      h('p', {}, h('strong', {}, S.secureHttpsTitle), ' ', fill('secureHttpsBody', { domain: 'tex.example.com', target: '127.0.0.1:9328', url: 'https://tex.example.com' })),
      h('p', {}, h('strong', {}, S.secureIpTitle), ' ', S.secureIpBody),
      h('div', { class: 'actions' }, copyBtn),
      h('p', { class: 'muted small' }, S.aiPromptNote));
  }

  /** Resolves true only after I understand the risks, continue anyway; Go back, Esc or closing: false. */
  function confirmInsecure(display) {
    return new Promise((resolve) => {
      let done = false;
      const finish = (v) => { if (done) return; done = true; dlg.close(); dlg.remove(); resolve(v); };
      const back = h('button', { class: 'primary', id: 'insecure-back', onClick: () => finish(false) }, S.goBack);
      const dlg = h('dialog', { class: 'confirm-insecure', id: 'confirm-insecure', 'aria-labelledby': 'confirm-insecure-title' },
        h('h1', { id: 'confirm-insecure-title' }, S.httpConfirmTitle),
        h('div', { class: 'danger-box' }, h('p', {}, fill('httpConfirmBody', { address: display }))),
        secureGuide(),
        h('div', { class: 'actions' }, h('span', { class: 'spacer' }),
          h('button', { class: 'danger', id: 'insecure-continue', onClick: () => finish(true) }, S.httpContinue),
          back));
      dlg.addEventListener('cancel', (e) => { e.preventDefault(); finish(false); });
      document.body.append(dlg);
      dlg.showModal();
      back.focus();
    });
  }

  // ---- Set Up a Server… (and Update the Server, from the version notice)

  function openSetup({ tab = null, update = false } = {}) {
    if (tab) setTab(tab);
    setupUpdate = update;
    view = 'setup';
    addMenu = false;
    rowMenu = null;
    render();
    const x = document.getElementById('close-setup');
    if (x) x.focus();
  }
  function setTab(tab) {
    setupTab = tab === 'vps' ? 'vps' : 'local';
    try { sessionStorage.setItem('setupTab', setupTab); } catch { /* not kept */ }
  }
  function closeSetup() {
    view = 'list';
    setupUpdate = false;
    render();
  }

  function setupView() {
    const local = setupTab === 'local';
    const prompt = setupUpdate ? st.updatePrompt : st.prompts[local ? 'local' : 'vps'];
    return h('section', { class: 'card setup' },
      h('button', { class: 'close-x', id: 'close-setup', title: S.close, 'aria-label': S.closeSetup, onClick: closeSetup }, '×'),
      h('h1', {}, setupUpdate ? S.updateTitle : S.setUpTitle),
      h('p', { class: 'muted' }, S.setUpIntro),
      h('div', { class: 'tabs', role: 'tablist' },
        h('button', { role: 'tab', 'data-tab': 'local', 'aria-selected': String(local), onClick: () => { setTab('local'); render(); } }, S.setUpLocal),
        h('button', { role: 'tab', 'data-tab': 'vps', 'aria-selected': String(!local), onClick: () => { setTab('vps'); render(); } }, S.setUpVps)),
      h('p', {}, local ? S.setUpLocalHow : S.setUpVpsHow),
      h('pre', { id: 'prompt' }, prompt),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', id: 'copy-prompt', onClick: () => copy(prompt, 'prompt') }, flash === 'prompt' ? S.copied : S.copyPrompt)),
      h('p', { class: 'small' }, local ? S.setUpLocalInstalls : S.setUpVpsInstalls),
      !local ? h('p', { class: 'small muted' }, S.setUpVpsWhere) : null,
      h('p', { class: 'small' }, h('button', { class: 'link', onClick: () => api.openGuide(local ? 'this-computer' : 'vps') }, S.openInstallGuide)),
      h('p', { class: 'muted small section', id: 'setup-done' }, S.setUpDone));
  }

  async function copy(text, key = null) {
    await api.copy(text);
    if (key) { flash = key; render(); setTimeout(() => { flash = null; render(); }, 1500); }
  }

  function render() {
    if (!st) return;
    const focus = document.activeElement && document.activeElement.id;
    root.replaceChildren(view === 'form' && form ? formView() : view === 'setup' ? setupView() : listView());
    root.hidden = false;
    if (view === 'form') { renderPreview(); renderCheckout(); renderRoot(); }
    placeMenus();
    if (focus) { const el = document.getElementById(focus); if (el) el.focus(); }
  }

  /**
   * An open menu (a row's ⋯, + Add Server) inside the window: below its
   * button when it fits there, else above; when it fits neither way, on the
   * side with more room, scrolling inside.
   */
  function placeMenus() {
    const MARGIN = 8;
    const GAP = 4;
    for (const pop of root.querySelectorAll('.menu .pop')) {
      pop.classList.remove('up');
      pop.style.maxHeight = '';
      const b = pop.parentElement.getBoundingClientRect();
      const height = pop.getBoundingClientRect().height;
      const below = window.innerHeight - b.bottom - GAP - MARGIN;
      const above = b.top - GAP - MARGIN;
      const up = height > below && (height <= above || above > below);
      pop.classList.toggle('up', up);
      const room = up ? above : below;
      if (height > room) pop.style.maxHeight = `${Math.max(0, Math.floor(room))}px`;
    }
  }
  window.addEventListener('resize', placeMenus);

  document.addEventListener('click', () => { if (addMenu || rowMenu) { addMenu = false; rowMenu = null; render(); } });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    // The confirmation's Esc is its Go back; the form stays.
    if (document.getElementById('confirm-insecure')) return;
    if (addMenu || rowMenu) {
      // The menu closes; the focus goes back to its button.
      const id = rowMenu;
      addMenu = false; rowMenu = null; render();
      const el = id ? root.querySelector(`li[data-id="${CSS.escape(id)}"] .more`) : document.getElementById('add-server');
      if (el) el.focus();
    } else if (view === 'setup') closeSetup();
    else if (view === 'form') { view = 'list'; form = null; render(); }
  });

  /** What the main process asks the page to show: { edit, focus, add, guide, update }. */
  function apply(state) {
    if (state && state.add) openForm(null, state.add);
    else if (state && state.guide) openSetup({ tab: state.guide, update: !!state.update });
    else if (state && state.edit && server(state.edit)) {
      openForm(state.edit);
      if (state.focus === 'root') requestAnimationFrame(() => { const el = document.getElementById('root-section'); if (el) { el.scrollIntoView({ block: 'start' }); const b = document.getElementById('choose-root') || document.getElementById('choose-local-root'); if (b) b.focus(); } });
    }
  }

  api.onChanged(async () => {
    const before = new Map((st.servers || []).map((x) => [x.id, x.phase]));
    await load(); render();
    // A backend run with the app (or a service after a restart) that is running now: read its version once.
    for (const x of st.servers) if (x.phase !== before.get(x.id) && (x.phase === 'running' || (!x.run && before.get(x.id) === 'restarting'))) probeOne(x.id);
  });
  api.onShow(async (state) => { await load(); view = 'list'; render(); apply(state); probeAll(); });
  api.onLanguage(async () => { await load(); render(); });

  (async () => {
    await load();
    // The list comes first, also with no server (the guide opens from Set Up a Server…).
    render();
    apply(st);
    // Each time the list opens: every server once (run with the app: only a running backend's version).
    probeAll();
  })();
})();
