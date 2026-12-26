'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMenuTemplate, dockMenuTemplate, toAccelerator, nativeShortcuts, PAGE_ACTIONS, FIXED_KEYS } = require('../src/shared/menu');
const { LANGUAGES, translate } = require('../src/shared/i18n');

// Roles of Electron's MenuItem (https://www.electronjs.org/docs/latest/api/menu-item#roles).
const ROLES = new Set(['undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll', 'reload', 'forceReload', 'toggleDevTools', 'resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen', 'window', 'minimize', 'close', 'help', 'about', 'services', 'hide', 'hideOthers', 'unhide', 'quit', 'startSpeaking', 'stopSpeaking', 'zoom', 'front', 'appMenu', 'fileMenu', 'editMenu', 'viewMenu', 'shareMenu', 'recentDocuments', 'toggleTabBar', 'selectNextTab', 'selectPreviousTab', 'showAllTabs', 'mergeAllWindows', 'clearRecentDocuments', 'moveTabToNewWindow', 'windowMenu']);
const PLATFORMS = ['darwin', 'win32', 'linux'];
const noop = () => {};
const baseActions = () => ({
  about: noop, page: noop, newWindow: noop, newWindowOn: noop, openLink: noop, switchServer: noop, manageServers: noop, setLanguage: noop, root: noop, closeWindow: noop, quit: noop, toggleDevTools: noop,
  help: noop, reportIssue: noop, github: noop, showServerLog: noop,
  setKeepInBackground: noop, setSystemNotifications: noop, setOpenInNewWindow: noop,
  openFolder: noop, openEntry: noop, newRepo: noop, createEntry: noop, openRecent: noop, clearRecent: noop, setIntegration: noop,
});
const SERVERS = [{ id: 'h', label: '🖥 localhost:9328' }, { id: 'v', label: '🌐 tex.example.org' }];
const build = (platform, _one, { lang = 'en', page = null, actions = baseActions(), ...rest } = {}) => buildMenuTemplate({ platform, servers: SERVERS, currentServer: 'v', serverLog: true, appName: 'WebAiTeX', t: (k, v) => translate(lang, k, v), actions, page, ...rest });
const items = (template) => template.flatMap((m) => [m, ...(m.submenu || []).flatMap((i) => [i, ...(i.submenu || [])])]);
const byId = (template, id) => items(template).find((i) => i.id === id);
const ids = (template) => items(template).map((i) => i.id).filter(Boolean);
const top = (template) => template.map((m) => m.label);
const allEnabled = Object.fromEntries(Object.keys(PAGE_ACTIONS).map((id) => [id, true]));

test('menus per platform', () => {
  assert.deepEqual(top(build('darwin', 'remote')), ['WebAiTeX', 'File', 'Edit', 'View', 'Window', 'Help']);
  assert.deepEqual(top(build('linux', 'remote')), ['File', 'Edit', 'View', 'Window', 'Help']);
  assert.deepEqual(top(build('win32', 'local')), ['File', 'Edit', 'View', 'Window', 'Help']);
  const mac = build('darwin', 'local');
  // About and Settings… are WebAiTeX's own items on macOS (About shows the server's version too).
  assert.deepEqual(mac[0].submenu.filter((i) => i.id).map((i) => i.id), ['about', 'page-openSettings', 'quit']);
  assert.deepEqual(mac[0].submenu.filter((i) => i.role).map((i) => i.role), ['services', 'hide', 'hideOthers', 'unhide']);
  assert.ok(items(build('win32', 'local')).some((i) => i.id === 'quit' && i.label === 'Exit'));
  assert.ok(items(build('linux', 'local')).some((i) => i.id === 'quit' && i.label === 'Quit WebAiTeX'));
  for (const p of ['win32', 'linux']) {
    assert.ok(ids(build(p, 'local')).includes('about'), p);
    // Settings is in File on Windows and Linux.
    assert.ok(build(p, 'local')[0].submenu.some((i) => i.id === 'page-openSettings'), p);
  }
});

test('every page action has its place: File, Edit, View, Window', () => {
  for (const p of PLATFORMS) {
    { const e = 'app';
      const m = build(p, e);
      const fileIdx = p === 'darwin' ? 1 : 0;
      const sub = (i) => m[i].submenu.map((x) => x.id).filter(Boolean);
      assert.ok(sub(fileIdx).includes('page-save'), `${p} ${e} save`);
      assert.ok(sub(fileIdx + 1).includes('page-find'), `${p} ${e} find`);
      assert.deepEqual(sub(fileIdx + 2).slice(0, 2), ['page-goBack', 'page-goForward'], 'Back and Forward at the top of View');
      for (const id of ['viewSource', 'viewPreview', 'viewSplit', 'sync', 'returnSwap']) assert.ok(sub(fileIdx + 2).includes(`page-${id}`), `${p} ${e} ${id}`);
      for (const id of ['toggleSidebar', 'docFullscreen', 'focusMode', 'prevTab', 'nextTab', 'prevPromptTab', 'nextPromptTab', 'newPromptTab', 'reopenPromptTab', 'prevConvTab', 'nextConvTab']) assert.ok(sub(fileIdx + 3).includes(`page-${id}`), `${p} ${e} ${id}`);
      // Each page action appears exactly once.
      for (const id of Object.keys(PAGE_ACTIONS)) assert.equal(ids(m).filter((x) => x === `page-${id}`).length, 1, `${p} ${e} ${id}`);
    }
  }
});

test('File: New Window on Server ▸, Servers ▸ with the current one checked and Manage Servers…, Root…; Help: Show Server Log', () => {
  const picked = [];
  const actions = { ...baseActions(), newWindowOn: (id) => picked.push(`new ${id}`), switchServer: (id) => picked.push(`switch ${id}`), manageServers: () => picked.push('manage') };
  for (const p of PLATFORMS) {
    const m = build(p, null, { actions });
    for (const id of ['new-window', 'new-window-on', 'open-link', 'servers', 'root', 'server-log', 'system-notifications', 'open-in-new-window', 'file-manager']) assert.ok(ids(m).includes(id), `${p} ${id}`);
    // Keep Running When the Window Is Closed: macOS only; on Windows and Linux the last window quits.
    assert.equal(ids(m).includes('keep-in-background'), p === 'darwin', `${p} keep-in-background`);
    assert.ok(!ids(m).includes('change-server'), 'no Change Server Address');
    const servers = byId(m, 'servers').submenu;
    assert.deepEqual(servers.filter((i) => i.type === 'checkbox').map((i) => [i.label, i.checked]), [['🖥 localhost:9328', false], ['🌐 tex.example.org', true]]);
    assert.equal(servers.at(-1).id, 'manage-servers');
    assert.deepEqual(byId(m, 'new-window-on').submenu.map((i) => i.id), ['new-window-on-h', 'new-window-on-v']);
    assert.equal(byId(m, 'server-log').enabled, true);
  }
  const m = build('linux', null, { actions });
  byId(m, 'new-window-on-h').click();
  byId(m, 'server-v').click();
  byId(m, 'manage-servers').click();
  assert.deepEqual(picked, ['new h', 'switch v', 'manage']);
  // The server list window: Root… and the server log have nothing to act on.
  const list = buildMenuTemplate({ platform: 'linux', appName: 'WebAiTeX', t: (k, v) => translate('en', k, v), actions: baseActions(), servers: [], currentServer: null, serverLog: false });
  assert.equal(byId(list, 'root').enabled, false);
  assert.equal(byId(list, 'server-log').enabled, false);
  assert.deepEqual(byId(list, 'servers').submenu.map((i) => i.id || i.type), ['server-none', 'separator', 'manage-servers']);
});

test('View → Language: System Default first, then the seven languages in their own names, the choice checked', () => {
  const picked = [];
  const actions = { ...baseActions(), setLanguage: (c) => picked.push(c) };
  for (const lang of LANGUAGES) {
    const system = byId(build('linux', null, { lang, actions }), 'language').submenu.filter((i) => i.type === 'radio');
    assert.deepEqual(system.map((i) => i.checked), [true, false, false, false, false, false, false, false], 'no choice: System Default');
    assert.deepEqual(system.slice(1).map((i) => i.label), ['English', '简体中文', '繁體中文', '日本語', 'Français', 'Deutsch', 'Русский'], lang);
  }
  const ja = byId(build('darwin', null, { language: 'ja', actions }), 'language').submenu.filter((i) => i.type === 'radio');
  assert.deepEqual(ja.map((i) => i.checked), [false, false, false, false, true, false, false, false]);
  ja[0].click();
  ja[2].click();
  assert.deepEqual(picked, [null, 'zh']);
  assert.equal(byId(build('linux', null, { lang: 'de' }), 'language-system').label, translate('de', 'languageSystem'));
});

test('page items: disabled until the page enables them; default, custom and None keys shown, never registered', () => {
  for (const p of PLATFORMS) {
    { const e = 'app';
      // No page (the connection page, or still loading): every page item is disabled.
      for (const id of Object.keys(PAGE_ACTIONS)) assert.equal(byId(build(p, e), `page-${id}`).enabled, false, `${p} ${e} ${id}`);
      const page = { enabled: { ...allEnabled, sync: false }, bindings: { toggleSidebar: 'Mod+B', viewSource: 'Mod+Ctrl+X', focusMode: '', openSettings: 'Mod+,' } };
      const m = build(p, e, { page });
      assert.equal(byId(m, 'page-sync').enabled, false);
      assert.equal(byId(m, 'page-viewSource').enabled, true);
      // Default key.
      assert.equal(byId(m, 'page-toggleSidebar').accelerator, p === 'darwin' ? 'Command+B' : 'Ctrl+B');
      // Custom key (Ctrl is the Control key on macOS).
      assert.equal(byId(m, 'page-viewSource').accelerator, p === 'darwin' ? 'Command+Control+X' : 'Ctrl+X');
      // None: no key shown.
      assert.ok(!('accelerator' in byId(m, 'page-focusMode')));
      // Fixed keys.
      assert.equal(byId(m, 'page-save').accelerator, toAccelerator(FIXED_KEYS.save, p));
      assert.equal(byId(m, 'page-find').accelerator, toAccelerator(FIXED_KEYS.find, p));
      for (const i of items(m)) if (i.id && i.id.startsWith('page-') && i.accelerator) assert.equal(i.registerAccelerator, false, `${p} ${i.id}`);
      // A click runs the action in the page.
      const got = [];
      const a = { ...baseActions(), page: (id) => got.push(id) };
      byId(build(p, e, { page, actions: a }), 'page-docFullscreen').click();
      assert.deepEqual(got, ['docFullscreen']);
    }
  }
});

test('valid roles, no shortcuts except shown ones, labelled, clickable', () => {
  for (const p of PLATFORMS) {
    { const e = 'app';
      for (const i of items(build(p, e, { page: { enabled: allEnabled, bindings: {} } }))) {
        if (i.role) assert.ok(ROLES.has(i.role), `${p} ${i.role}`);
        // Only page items (not registered), New Window and Quit carry a key.
        if ('accelerator' in i) assert.ok(i.id === 'new-window' || i.id === 'quit' || (i.id.startsWith('page-') && i.registerAccelerator === false), `${p} ${i.label} sets an accelerator`);
        if (i.type !== 'separator') assert.ok(i.label || i.role, 'unlabelled item');
        if (i.label && p !== 'darwin') assert.ok(!/(^|[^&])&([^&]|$)/.test(i.label), `${i.label}: no Alt mnemonics`);
        if (!i.role && !i.submenu && i.type !== 'separator' && i.enabled !== false) assert.equal(typeof i.click, 'function', i.label);
      }
      // Ctrl+W must not close the only window on Windows and Linux.
      if (p !== 'darwin') assert.ok(!items(build(p, e)).some((i) => i.role === 'close'));
      // No two separators in a row in File.
      const file = build(p, e)[p === 'darwin' ? 1 : 0].submenu;
      file.forEach((it, k) => assert.ok(!(it.type === 'separator' && file[k + 1] && file[k + 1].type === 'separator'), `${p} ${e} double separator`));
    }
  }
});

test('the switches show their state and report the new one', () => {
  const got = [];
  const actions = { ...baseActions(), setSystemNotifications: (on) => got.push(['n', on]), setOpenInNewWindow: (on) => got.push(['w', on]), setKeepInBackground: (on) => got.push(['k', on]) };
  const m = build('darwin', 'remote', { actions, systemNotifications: false, openInNewWindow: true, keepInBackground: true });
  assert.equal(byId(m, 'system-notifications').checked, false);
  assert.equal(byId(m, 'open-in-new-window').checked, true);
  assert.equal(byId(m, 'keep-in-background').checked, true);
  byId(m, 'system-notifications').click({ checked: true });
  byId(m, 'open-in-new-window').click({ checked: false });
  assert.deepEqual(got, [['n', true], ['w', false]]);
});

test('accelerators and the menu bar’s own keys', () => {
  assert.equal(toAccelerator('Mod+Shift+Z', 'darwin'), 'Command+Shift+Z');
  assert.equal(toAccelerator('Alt+Shift+Z', 'win32'), 'Alt+Shift+Z');
  assert.equal(toAccelerator('Mod+,', 'linux'), 'Ctrl+,');
  assert.equal(toAccelerator('', 'linux'), null);
  assert.equal(toAccelerator(null, 'linux'), null);
  const t = (k, v) => translate('en', k, v);
  const mac = nativeShortcuts({ platform: 'darwin', t }).map((s) => s.keys);
  assert.ok(mac.includes('Mod+N') && mac.includes('Mod+Q') && mac.includes('Mod+W'));
  const lin = nativeShortcuts({ platform: 'linux', t }).map((s) => s.keys);
  assert.ok(lin.includes('Mod+Shift+N') && !lin.includes('Mod+W'));
  assert.ok(nativeShortcuts({ platform: 'win32', t }).every((s) => s.label && !/\{/.test(s.label)));
});

test('the Dock menu: New Window and the open windows', () => {
  const t = (k, v) => translate('en', k, v);
  const got = [];
  const m = dockMenuTemplate({ t, windows: [{ id: 1, title: 'algebra' }, { id: 2, title: 'thesis' }], actions: { newWindow: () => got.push('new'), focus: (id) => got.push(id) } });
  assert.deepEqual(m.map((i) => i.label || i.type), ['New Window', 'separator', 'algebra', 'thesis']);
  m[0].click(); m[3].click();
  assert.deepEqual(got, ['new', 2]);
  assert.equal(dockMenuTemplate({ t, windows: [], actions: { newWindow: noop, focus: noop } }).length, 1);
});

test('menus are translated', () => {
  for (const lang of LANGUAGES) {
    const labels = items(build('linux', 'remote', { lang })).map((i) => i.label).filter(Boolean);
    assert.ok(labels.every((l) => !/\{\w+\}/.test(l)), lang);
    if (lang !== 'en') assert.notDeepEqual(top(build('linux', 'remote', { lang })), top(build('linux', 'remote')), lang);
  }
  assert.equal(byId(build('linux', 'remote', { lang: 'zh' }), 'manage-servers').label, translate('zh', 'manageServers'));
  assert.equal(byId(build('linux', 'remote', { lang: 'zh' }), 'new-window').label, '新建窗口');
  assert.equal(build('darwin', 'remote', { lang: 'ja' })[1].label, 'ファイル');
});

test('View → Appearance: System, Light and Dark as radio items, the saved choice checked, localized', () => {
  for (const p of PLATFORMS) {
    { const e = 'app';
      const picked = [];
      const m = build(p, e, { appearance: 'dark', actions: { ...baseActions(), setAppearance: (v) => picked.push(v) } });
      const view = m.find((x) => x.label === 'View');
      const ap = view.submenu.find((i) => i.id === 'appearance');
      assert.ok(ap, `${p} ${e}`);
      assert.deepEqual(ap.submenu.map((i) => i.id), ['appearance-system', 'appearance-light', 'appearance-dark']);
      assert.ok(ap.submenu.every((i) => i.type === 'radio'));
      assert.deepEqual(ap.submenu.map((i) => i.checked), [false, false, true]);
      ap.submenu[1].click();
      assert.deepEqual(picked, ['light']);
    }
  }
  // An unknown saved value shows System.
  const m = build('linux', 'local', { appearance: 'sepia', actions: { ...baseActions(), setAppearance: noop } });
  assert.equal(byId(m, 'appearance-system').checked, true);
  for (const lang of LANGUAGES) {
    for (const k of ['appearance', 'appearance_system', 'appearance_light', 'appearance_dark', 'print']) {
      assert.notEqual(translate(lang, k), k, `${lang} ${k}`);
    }
  }
  assert.equal(translate('zh', 'appearance_dark'), '深色');
});

test('File → Print… shows ⌘P without registering it and follows the page', () => {
  for (const p of PLATFORMS) {
    const m = build(p, 'local', { page: { enabled: { print: false }, bindings: {} } });
    const it = byId(m, 'page-print');
    assert.equal(it.enabled, false);
    assert.equal(it.registerAccelerator, false);
    assert.equal(it.accelerator, p === 'darwin' ? 'Command+P' : 'Ctrl+P');
    assert.equal(byId(build(p, 'remote', { page: { enabled: { print: true }, bindings: {} } }), 'page-print').enabled, true);
  }
});
