// The server list bundled with the app: the saved servers (each known by its
// address), Add Server (This computer or Another server), the server form
// (address, Run this server with the app and its checkout, the roots, Clear
// Cookies, Remove), the default, a reorder by drag, and Set Up a Server…
// with the prompts for a coding agent. In a window it also shows that
// window's connection: connecting, or the error with Retry. Everything it
// changes goes through the main process (window.webaitexServers).
'use strict';

(() => {
  const api = window.webaitexServers;
  const root = document.getElementById('app');
  let st = null; // the main process's state
  let S = {};
  let view = 'list'; // list | form | setup
  let selected = null;
  let form = null; // { id | null, address, run, checkout, localRoot, preview, checkoutStatus, focus }
  let setupTab = 'local';
  let addMenu = false;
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
    if (selected && !server(selected)) selected = null;
    if (!selected && st.servers.length) selected = st.windowServer && server(st.windowServer) ? st.windowServer : st.servers[0].id;
  }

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
        e.command ? h('button', { onClick: () => copy(e.command) }, S.copyCommand) : null,
        e.log ? h('button', { onClick: () => api.openLog() }, S.showServerLog) : null,
        e.guide ? h('button', { class: 'link', onClick: () => api.openGuide(e.guide) }, S.openInstallGuide) : null));
  }

  function listView() {
    const rows = st.servers.map((s) => {
      const li = h('li', {
        draggable: 'true', 'data-id': s.id, class: s.id === selected ? 'selected' : null, tabindex: '0',
        onClick: () => { selected = s.id; render(); },
        onDblclick: () => api.connect(s.id),
        onKeydown: (ev) => { if (ev.key === 'Enter') api.connect(s.id); },
      },
      icon(s.kind),
      h('span', { class: 'addr', title: s.display }, s.display),
      s.isDefault ? h('span', { class: 'tag' }, S.defaultTag) : null,
      s.run ? h('span', { class: 'tag' }, S.runsWithApp) : null,
      h('button', { onClick: (ev) => { ev.stopPropagation(); api.connect(s.id); } }, S.connect));
      dragRow(li);
      return li;
    });
    const sel = server(selected);
    return h('section', { class: 'card' },
      header(),
      st.mode === 'window' ? connectionBanner() : null,
      h('ul', { class: 'list', 'aria-label': S.serversTitle }, rows.length ? rows : h('li', { class: 'empty' }, S.noServers)),
      h('div', { class: 'actions' },
        h('div', { class: 'menu' },
          h('button', { class: rows.length ? null : 'primary', 'aria-haspopup': 'menu', 'aria-expanded': String(addMenu), onClick: (ev) => { ev.stopPropagation(); addMenu = !addMenu; render(); } }, `+ ${S.addServer}`),
          addMenu ? h('div', { class: 'pop', role: 'menu' },
            h('button', { role: 'menuitem', onClick: () => openForm(null, st.starts.local) }, S.thisComputer, h('span', { class: 'sub' }, S.thisComputerSub)),
            h('button', { role: 'menuitem', onClick: () => openForm(null, st.starts.remote) }, S.anotherServer, h('span', { class: 'sub' }, S.anotherServerSub))) : null),
        h('span', { class: 'spacer' }),
        sel && !sel.isDefault ? h('button', { onClick: () => api.setDefault(sel.id) }, S.setDefault) : null,
        sel && sel.isDefault ? h('button', { onClick: () => api.setDefault(null) }, S.noDefault) : null,
        h('button', { disabled: !sel, onClick: () => openForm(sel.id) }, S.editServer),
        h('button', { disabled: !sel, onClick: async () => { await api.remove(sel.id); } }, S.remove)),
      h('p', { class: 'small mt' }, `${S.noServerYet} `, h('button', { class: 'link', id: 'set-up', onClick: () => { view = 'setup'; render(); } }, S.setUpServer)));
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

  function openForm(id, start = null) {
    const s = id ? server(id) : null;
    form = s
      ? { id: s.id, address: { ...s.address }, run: s.run, checkout: s.checkout || '', localRoot: s.localRoot, preview: null, checkoutStatus: null, focus: null, error: null }
      : { id: null, address: { ...start.address }, run: !!start.run, checkout: '', localRoot: null, preview: null, checkoutStatus: null, focus: null, error: null };
    view = 'form';
    addMenu = false;
    render();
    preview(false);
    if (form.run) checkCheckout();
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
    const url = root.querySelector('#url');
    if (url) url.textContent = r.ok ? r.url : '—';
    const warn = root.querySelector('#http-warning');
    if (warn) warn.hidden = !(r.ok && r.insecure);
    // Run this server with the app follows the address: offered only on this computer.
    const runBox = root.querySelector('#run-section');
    const local = r.ok ? r.local : false;
    if (runBox && (runBox.hidden !== !local)) { runBox.hidden = !local; }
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
    const DEFAULTS = { http: '80', https: '443' };
    const protocol = h('select', { id: 'protocol', 'aria-label': S.protocol, onChange: (ev) => {
      const old = f.address.protocol;
      f.address.protocol = ev.target.value;
      if (!String(f.address.port).trim() || String(f.address.port) === DEFAULTS[old]) { f.address.port = DEFAULTS[f.address.protocol]; root.querySelector('#port').value = f.address.port; }
      preview(false);
    } }, h('option', { value: 'https' }, 'HTTPS'), h('option', { value: 'http' }, 'HTTP'));
    protocol.value = f.address.protocol === 'http' ? 'http' : 'https';
    const host = h('input', { id: 'host', type: 'text', value: f.address.host, placeholder: S.hostPlaceholder, autocomplete: 'off', spellcheck: 'false', 'aria-describedby': 'address-error', onInput: (ev) => { f.address.host = ev.target.value; preview(false); }, onBlur: () => { if (f.address.host.trim()) preview(true); } });
    const port = h('input', { id: 'port', type: 'number', min: '1', max: '65535', value: String(f.address.port), onInput: (ev) => { f.address.port = ev.target.value; preview(false); } });

    const runSection = h('div', { id: 'run-section', class: 'section', hidden: true },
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

    // The roots: the local root (this computer's folder for the server root), and the server root, read-only.
    const effective = f.localRoot || (s && s.effectiveLocalRoot) || null;
    const rootSection = h('div', { id: 'root-section', class: 'section' },
      h('h2', {}, S.rootTitle),
      h('p', { class: 'muted small' }, S.rootHelp),
      h('div', { class: 'field' }, h('span', {}, S.localRootLabel),
        h('div', { class: 'pathrow' },
          h('code', { id: 'local-root' }, effective || S.rootNotSet),
          !f.localRoot && effective ? h('span', { class: 'muted small' }, S.localRootDefault) : null,
          h('button', { id: 'choose-local-root', onClick: async () => { const p = await api.chooseFolder('localRoot', effective); if (p && !p.error) { f.localRoot = p; render(); } } }, S.chooseFolder),
          f.localRoot ? h('button', { onClick: () => { f.localRoot = null; render(); } }, S.reset) : null)),
      h('div', { class: 'field mt' }, h('span', {}, S.serverRootLabel),
        h('div', { class: 'pathrow' },
          h('code', { id: 'server-root' }, (s && s.serverRoot) || S.rootUnknown),
          s ? h('button', { onClick: async (ev) => { ev.target.disabled = true; const r = await api.refreshRoot(s.id); ev.target.disabled = false; if (!r.ok) { f.error = r.message; render(); } } }, S.refresh) : null),
        h('p', { class: 'muted small' }, S.serverRootHint)));

    const save = async () => {
      const r = await preview(true);
      if (!r || !r.ok) { (r && r.field === 'port' ? root.querySelector('#port') : root.querySelector('#host')).focus(); return; }
      const input = { address: { protocol: f.address.protocol, host: f.address.host, port: f.address.port }, run: !!(r.local && f.run), checkout: r.local && f.run ? f.checkout || null : null, localRoot: f.localRoot };
      const res = f.id ? await api.update(f.id, input) : await api.add(input);
      if (!res.ok) { f.preview = { ...res, ok: false }; f.showErrors = true; renderPreview(); return; }
      selected = res.server.id;
      form = null;
      view = 'list';
      await load();
      render();
    };

    return h('section', { class: 'card' },
      h('h1', { class: 'mb' }, f.id ? fill('editTitle', { address: s ? s.display : '' }) : S.addServer),
      h('div', { class: 'row' },
        h('label', { class: 'field' }, h('span', {}, S.protocol), protocol),
        h('label', { class: 'field host' }, h('span', {}, S.host), host),
        h('label', { class: 'field port' }, h('span', {}, S.port), port)),
      h('p', { class: 'field-error', id: 'address-error', role: 'alert' }),
      h('p', { class: 'small' }, h('span', { class: 'muted' }, `${S.address} `), h('code', { id: 'url' }, '—')),
      h('p', { class: 'warning small', id: 'http-warning', hidden: true }, S.httpWarning),
      !f.id && !f.run ? h('p', { class: 'small' }, h('button', { class: 'link', onClick: () => api.openGuide('vps') }, S.vpsGuideLink)) : null,
      runSection,
      rootSection,
      f.error ? h('p', { class: 'field-error' }, f.error) : null,
      f.id ? h('div', { class: 'section actions' },
        h('button', { onClick: () => api.clearCookies(f.id) }, S.clearCookies),
        h('button', { onClick: async () => { const r = await api.remove(f.id); if (r.ok) { form = null; view = 'list'; await load(); render(); } } }, S.remove)) : null,
      h('div', { class: 'actions' }, h('span', { class: 'spacer' }),
        h('button', { onClick: () => { form = null; view = 'list'; render(); } }, S.cancel),
        h('button', { class: 'primary', id: 'save', onClick: save }, f.id ? S.saveServer : S.addServer)));
  }

  // ---- Set Up a Server…

  function setupView() {
    const local = setupTab === 'local';
    const prompt = st.prompts[local ? 'local' : 'vps'];
    return h('section', { class: 'card' },
      h('h1', {}, S.setUpTitle),
      h('p', { class: 'muted' }, S.setUpIntro),
      h('div', { class: 'tabs', role: 'tablist' },
        h('button', { role: 'tab', 'aria-selected': String(local), onClick: () => { setupTab = 'local'; render(); } }, S.setUpLocal),
        h('button', { role: 'tab', 'aria-selected': String(!local), onClick: () => { setupTab = 'vps'; render(); } }, S.setUpVps)),
      h('p', {}, local ? S.setUpLocalHow : S.setUpVpsHow),
      h('pre', { id: 'prompt' }, prompt),
      h('div', { class: 'actions' },
        h('button', { class: 'primary', id: 'copy-prompt', onClick: () => copy(prompt, 'prompt') }, flash === 'prompt' ? S.copied : S.copyPrompt)),
      h('p', { class: 'small' }, local ? S.setUpLocalInstalls : S.setUpVpsInstalls),
      !local ? h('p', { class: 'small muted' }, S.setUpVpsWhere) : null,
      h('p', { class: 'small' }, h('button', { class: 'link', onClick: () => api.openGuide(local ? 'this-computer' : 'vps') }, S.openInstallGuide)),
      h('div', { class: 'actions section' },
        h('span', { class: 'muted small' }, S.setUpDone),
        h('span', { class: 'spacer' }),
        st.servers.length ? h('button', { onClick: () => { view = 'list'; render(); } }, S.back) : null,
        h('button', { id: 'setup-add', onClick: () => openForm(null, st.starts[local ? 'local' : 'remote']) }, S.addServer)));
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
    if (view === 'form') { renderPreview(); renderCheckout(); }
    if (focus) { const el = document.getElementById(focus); if (el) el.focus(); }
  }

  document.addEventListener('click', () => { if (addMenu) { addMenu = false; render(); } });
  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (addMenu) { addMenu = false; render(); } else if (view !== 'list' && st.servers.length) { view = 'list'; form = null; render(); }
  });

  /** What the main process asks the page to show: { edit, focus, add }. */
  function apply(state) {
    if (state && state.add) openForm(null, state.add);
    else if (state && state.edit && server(state.edit)) {
      openForm(state.edit);
      if (state.focus === 'root') requestAnimationFrame(() => { const el = document.getElementById('root-section'); if (el) { el.scrollIntoView({ block: 'start' }); const b = document.getElementById('choose-local-root'); if (b) b.focus(); } });
    }
  }

  api.onChanged(async () => { await load(); render(); });
  api.onShow(async (state) => { await load(); view = 'list'; render(); apply(state); });
  api.onLanguage(async () => { await load(); render(); });

  (async () => {
    await load();
    // The first launch (no server yet): Set Up a Server… right away.
    if (!st.servers.length && !st.error) view = 'setup';
    render();
    apply(st);
  })();
})();
