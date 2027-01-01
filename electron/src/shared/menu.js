// The native application menu, per platform (pure: returns an
// Electron menu template, so it can be tested without Electron).
//
// WebAiTeX's configurable actions (Settings → Keyboard shortcuts) appear in
// the menus where they fit, with the keys currently bound to them. Those keys
// are only shown (registerAccelerator: false): the page handles them, and a
// menu click sends the action to the page, which runs it through the same
// code as the key. The page reports which actions apply (state.enabled) and
// their keys (state.bindings); before that, the items are disabled.
//
// Beyond that:
//   - Developer Tools has no shortcut.
//   - Windows and Linux: Close Window has no Ctrl+W, and labels carry no
//     Alt mnemonics (Alt+drag is a WebAiTeX Note gesture).
'use strict';

/** The page's actions in the menu: id → label key (the menu that shows each is fixed below). */
const PAGE_ACTIONS = {
  goBack: 'back', goForward: 'forward',
  viewSource: 'showSource', viewPreview: 'showPreview', viewSplit: 'showSplit', sync: 'syncJump', returnSwap: 'returnSwap',
  toggleSidebar: 'toggleSidebar', docFullscreen: 'docFullscreen', focusMode: 'focusMode', prevTab: 'prevTab', nextTab: 'nextTab',
  prevPromptTab: 'prevPromptTab', nextPromptTab: 'nextPromptTab', newPromptTab: 'newPromptTab', reopenPromptTab: 'reopenPromptTab', prevConvTab: 'prevConvTab', nextConvTab: 'nextConvTab',
  openSettings: 'settings', save: 'save', find: 'find', print: 'print',
};
/** Fixed keys of the page (Settings → Keyboard shortcuts lists them as reference). */
const FIXED_KEYS = { save: 'Mod+S', find: 'Mod+F', print: 'Mod+P' };
/** View → Appearance: Electron's nativeTheme.themeSource values, like Chrome's Mode. */
const APPEARANCES = ['system', 'light', 'dark'];
/** View → Language: System default, then each language in its own name (web/i18n.js has the same list). */
const LANGUAGE_NAMES = { en: 'English', zh: '简体中文', 'zh-Hant': '繁體中文', ja: '日本語', fr: 'Français', de: 'Deutsch', ru: 'Русский' };

/**
 * A WebAiTeX key string ('Mod+Ctrl+J'; Mod = Command on macOS, Ctrl elsewhere;
 * Ctrl = the Control key on macOS) as an Electron accelerator, or null.
 */
function toAccelerator(keys, platform) {
  if (!keys || typeof keys !== 'string') return null;
  const mac = platform === 'darwin';
  const parts = keys.split('+');
  // "Mod++" (the plus key): the last part is empty.
  if (parts[parts.length - 1] === '' && parts.length > 1) { parts.pop(); parts[parts.length - 1] = 'Plus'; }
  const key = parts.pop();
  if (!key) return null;
  const mapped = parts.map((p) => ({ Mod: mac ? 'Command' : 'Ctrl', Ctrl: mac ? 'Control' : 'Ctrl', Meta: mac ? 'Command' : 'Super', Alt: 'Alt', Shift: 'Shift' }[p]));
  if (mapped.some((m) => !m)) return null;
  const mods = [...new Set(mapped)]; // Mod+Ctrl on Windows and Linux is one Ctrl
  const k = { Escape: 'Esc', ' ': 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right' }[key] || (key.length === 1 ? key.toUpperCase() : key);
  return [...mods, k].join('+');
}

/**
 * The menu bar's own shortcuts, in WebAiTeX's key notation, for Settings'
 * conflict check in the desktop app: [{ keys, label }].
 */
function nativeShortcuts({ platform, t }) {
  const mac = platform === 'darwin';
  const list = [
    ['Mod+R', 'reload'], ['Mod+0', 'actualSize'], ['Mod+=', 'zoomIn'], ['Mod+Shift+=', 'zoomIn'], ['Mod+-', 'zoomOut'],
    ['Mod+Z', 'undo'], ['Mod+Shift+Z', 'redo'], ['Mod+X', 'cut'], ['Mod+C', 'copy'], ['Mod+V', 'paste'], ['Mod+A', 'selectAll'],
    [mac ? 'Mod+N' : 'Mod+Shift+N', 'newWindow'],
  ];
  if (mac) list.push(['Mod+Ctrl+F', 'toggleFullScreen'], ['Mod+M', 'minimize'], ['Mod+H', 'hide'], ['Mod+Alt+H', 'hideOthers'], ['Mod+Q', 'quit'], ['Mod+W', 'closeWindow'], ['Mod+Alt+Shift+V', 'pasteAndMatchStyle']);
  else list.push(['Mod+Q', 'quit']);
  return list.map(([keys, key]) => ({ keys, label: t(key, { app: 'WebAiTeX' }) }));
}

/**
 * @param {object} o
 * @param {string} o.platform  process.platform
 * @param {string} o.appName
 * @param {(key: string, vars?: object) => string} o.t
 * @param {object} [o.page]  the focused window's report: { enabled: { id: bool }, bindings: { id: keys | null } }
 * @param {boolean} [o.keepInBackground]
 * @param {boolean} [o.systemNotifications]  Show System Notifications
 * @param {boolean} [o.openInNewWindow]  Open projects in a new window
 * @param {'system'|'light'|'dark'} [o.appearance]  View → Appearance (this computer's choice)
 * @param {object} [o.projects]  { filters: [{ label, path }], recent: [{ label, path }], integration: { available, installed } }
 * @param {object[]} [o.servers]  the saved servers: [{ id, label }] (label: kind icon and address)
 * @param {string|null} [o.currentServer]  the focused window's server (File → Servers' check mark)
 * @param {string|null} [o.language]  View → Language: the choice (null: Follow system)
 *   (o.page.display: the server's fixed Language and Appearance, which View → Language / Appearance then name, with Open Settings…)
 * @param {boolean} [o.serverLog]  the focused window's server was started by the app (Show Server Log)
 * @param {object} o.actions  click handlers: about, page(id), newWindow, newWindowOn(id), switchServer(id), manageServers,
 *   openLink, root, closeWindow, toggleDevTools, help, reportIssue, github, showServerLog, setKeepInBackground,
 *   setSystemNotifications, setAppearance(value), setLanguage(code | null), openDisplaySettings,
 *   and for projects openFolder, openEntry, newRepo, createEntry, openRecent(path), clearRecent, setIntegration(on)
 */
function buildMenuTemplate({ platform, appName, t, actions, page = null, keepInBackground = false, systemNotifications = true, openInNewWindow = false, projects = null, appearance = 'system', servers = [], currentServer = null, language = null, serverLog = false }) {
  const mac = platform === 'darwin';
  const sep = { type: 'separator' };
  const app = { app: appName };
  // Windows and Linux show & as a mnemonic marker: a folder name's & is doubled.
  const plain = (s) => (mac ? s : String(s).replace(/&/g, '&&'));
  const enabled = (page && page.enabled) || {};
  const display = (page && page.display) || {};
  // The server fixes Language or Appearance (its Settings → UI): say so, with the way there (0.4.0 §2).
  const fixedBy = (kind, value) => (value ? [
    { id: `${kind}-fixed`, label: t('fixedByServer', { value }), enabled: false },
    ...(actions.openDisplaySettings ? [{ id: `${kind}-open-settings`, label: t('openSettingsEllipsis'), click: actions.openDisplaySettings }] : []),
    sep,
  ] : []);
  const bindings = (page && page.bindings) || {};

  /** An item that runs a page action, showing its current keys without registering them. */
  const pageItem = (id) => {
    const keys = id in FIXED_KEYS ? FIXED_KEYS[id] : bindings[id];
    const accelerator = toAccelerator(keys, platform);
    return {
      id: `page-${id}`,
      label: t(PAGE_ACTIONS[id]),
      enabled: !!enabled[id],
      ...(accelerator ? { accelerator, registerAccelerator: false } : {}),
      click: () => actions.page(id),
    };
  };

  const settingsItems = [];
  // Keep running with the windows closed: macOS only (elsewhere, as with Chrome, the last window quits).
  if (actions.setKeepInBackground && platform === 'darwin') settingsItems.push({ id: 'keep-in-background', type: 'checkbox', label: t('trayKeep'), checked: !!keepInBackground, click: (item) => actions.setKeepInBackground(item.checked) });
  if (actions.setOpenInNewWindow) settingsItems.push({ id: 'open-in-new-window', type: 'checkbox', label: t('openInNewWindow'), checked: !!openInNewWindow, click: (item) => actions.setOpenInNewWindow(item.checked) });
  if (actions.setSystemNotifications) settingsItems.push({ id: 'system-notifications', type: 'checkbox', label: t('showSystemNotifications'), checked: !!systemNotifications, click: (item) => actions.setSystemNotifications(item.checked) });

  const fileItems = [];
  const serverItems = (prefix, click, checked) => (servers.length
    ? servers.map((sv) => ({ id: `${prefix}-${sv.id}`, label: plain(sv.label), ...(checked ? { type: 'checkbox', checked: sv.id === currentServer } : {}), click: () => click(sv.id) }))
    : [{ id: `${prefix}-none`, label: t('noServers'), enabled: false }]);
  if (actions.newWindow) {
    fileItems.push({ id: 'new-window', label: t('newWindow'), accelerator: mac ? 'Command+N' : 'Ctrl+Shift+N', click: actions.newWindow });
    if (actions.newWindowOn) fileItems.push({ id: 'new-window-on', label: t('newWindowOnServer'), submenu: serverItems('new-window-on', actions.newWindowOn, false) });
    fileItems.push(sep);
  }
  const p = projects || {};
  if (actions.openFolder) {
    fileItems.push({ id: 'open-folder', label: t('openFolder'), click: actions.openFolder });
    fileItems.push({ id: 'open-entry', label: t('openEntry'), click: actions.openEntry });
    // The filter files of the Projects view stand first, as in the repository browser.
    const recent = p.recent || [];
    const filters = p.filters || [];
    const rows = (list, id) => list.map((r, i) => ({ id: `${id}-${i}`, label: plain(r.label), toolTip: r.path, click: () => actions.openRecent(r.path) }));
    fileItems.push({
      id: 'open-recent',
      label: t('openRecent'),
      submenu: [
        ...rows(filters, 'recent-filter'),
        ...(filters.length && recent.length ? [sep] : []),
        ...rows(recent, 'recent'),
        ...(filters.length || recent.length ? [] : [{ id: 'recent-none', label: t('noRecent'), enabled: false }]),
        sep,
        { id: 'clear-recent', label: t('clearRecent'), enabled: recent.length + filters.length > 0, click: actions.clearRecent },
      ],
    });
  }
  if (actions.openLink) fileItems.push({ id: 'open-link', label: t('openLink'), click: actions.openLink });
  if (actions.openFolder) {
    fileItems.push(sep);
    fileItems.push({ id: 'new-repo', label: t('newRepo'), click: actions.newRepo });
    fileItems.push({ id: 'create-entry', label: t('createEntry'), click: actions.createEntry });
  }
  if (fileItems.length) fileItems.push(sep);
  fileItems.push(pageItem('save'));
  fileItems.push(pageItem('print'));
  // This computer's settings (the menu bar is their only place).
  fileItems.push(sep);
  if (!mac) fileItems.push(pageItem('openSettings'));
  if (actions.switchServer) {
    fileItems.push({
      id: 'servers', label: t('servers'),
      submenu: [...serverItems('server', actions.switchServer, true), sep, { id: 'manage-servers', label: t('manageServers'), click: actions.manageServers }],
    });
  }
  if (actions.root) fileItems.push({ id: 'root', label: t('root'), enabled: !!currentServer, click: actions.root });
  if (actions.openFolder && actions.setIntegration) {
    const ig = p.integration || {};
    fileItems.push({
      id: 'file-manager', type: 'checkbox', label: t(mac ? 'integrationMac' : platform === 'win32' ? 'integrationWin' : 'integrationLinux', app),
      checked: !!ig.installed, enabled: !!ig.available, click: (item) => actions.setIntegration(item.checked),
    });
  }
  if (settingsItems.length) fileItems.push(...settingsItems);
  fileItems.push(sep);
  if (mac) fileItems.push({ role: 'close', label: t('closeWindow') });
  else {
    fileItems.push({ id: 'close-window', label: t('closeWindow'), click: actions.closeWindow });
    fileItems.push(sep);
    fileItems.push({ id: 'quit', label: platform === 'win32' ? t('exit') : t('quit', app), ...(platform === 'win32' ? {} : { accelerator: 'CommandOrControl+Q' }), click: actions.quit });
  }
  // No two separators in a row.
  const tidy = (items) => items.filter((it, i, a) => !(it.type === 'separator' && (i === 0 || a[i - 1].type === 'separator' || i === a.length - 1)));

  const editItems = [
    { role: 'undo', label: t('undo') },
    { role: 'redo', label: t('redo') },
    sep,
    { role: 'cut', label: t('cut') },
    { role: 'copy', label: t('copy') },
    { role: 'paste', label: t('paste') },
    ...(mac ? [{ role: 'pasteAndMatchStyle', label: t('pasteAndMatchStyle') }] : []),
    { role: 'delete', label: t('delete') },
    sep,
    { role: 'selectAll', label: t('selectAll') },
    sep,
    pageItem('find'),
  ];

  const viewItems = [
    // As a browser's buttons: the page's own history, one place after another (update39).
    pageItem('goBack'),
    pageItem('goForward'),
    sep,
    pageItem('viewSource'),
    pageItem('viewPreview'),
    pageItem('viewSplit'),
    pageItem('sync'),
    pageItem('returnSwap'),
    sep,
    { role: 'reload', label: t('reload') },
    sep,
    { role: 'resetZoom', label: t('actualSize') },
    { role: 'zoomIn', label: t('zoomIn') },
    { role: 'zoomOut', label: t('zoomOut') },
    sep,
    { role: 'togglefullscreen', label: t('toggleFullScreen') },
    sep,
    // Like Chrome's Mode: the pages' prefers-color-scheme, native menus, dialogs and scrollbars follow it.
    ...(actions.setAppearance ? [{
      id: 'appearance', label: t('appearance'),
      submenu: [
        ...fixedBy('appearance', display.appearance ? t(`appearance_${display.appearance}`) : null),
        ...APPEARANCES.map((v) => ({ id: `appearance-${v}`, type: 'radio', label: t(`appearance_${v}`), checked: (APPEARANCES.includes(appearance) ? appearance : 'system') === v, click: () => actions.setAppearance(v) })),
      ],
    }] : []),
    // This device's language, for every server and window (no server keeps it).
    ...(actions.setLanguage ? [{
      id: 'language', label: t('language'),
      submenu: [
        ...fixedBy('language', display.language ? LANGUAGE_NAMES[display.language] : null),
        { id: 'language-system', type: 'radio', label: t('languageSystem'), checked: !language, click: () => actions.setLanguage(null) },
        sep,
        ...Object.entries(LANGUAGE_NAMES).map(([code, name]) => ({ id: `language-${code}`, type: 'radio', label: name, checked: language === code, click: () => actions.setLanguage(code) })),
      ],
    }] : []),
    sep,
    { id: 'devtools', label: t('toggleDevTools'), click: actions.toggleDevTools },
  ];

  const windowActions = ['toggleSidebar', 'docFullscreen', 'focusMode', 'prevTab', 'nextTab', 'prevPromptTab', 'nextPromptTab', 'newPromptTab', 'reopenPromptTab', 'prevConvTab', 'nextConvTab'].map(pageItem);
  const windowItems = mac
    ? [...windowActions, sep, { role: 'minimize', label: t('minimize') }, { role: 'zoom', label: t('zoom') }, sep, { role: 'front', label: t('front') }]
    : [...windowActions, sep, { role: 'minimize', label: t('minimize') }, { id: 'close-window-2', label: t('closeWindow'), click: actions.closeWindow }];

  const helpItems = [
    { id: 'help-guide', label: t('helpGuide'), click: actions.help },
    { id: 'report-issue', label: t('reportIssue'), click: actions.reportIssue },
    { id: 'github', label: t('github'), click: actions.github },
  ];
  if (actions.showServerLog) helpItems.push(sep, { id: 'server-log', label: t('showServerLog'), enabled: !!serverLog, click: actions.showServerLog });
  if (!mac) helpItems.push(sep, { id: 'about', label: t('aboutDesktopApp'), click: actions.about });

  const template = [];
  if (mac) {
    template.push({
      label: appName,
      submenu: [
        { id: 'about', label: t('aboutDesktopApp'), click: actions.about },
        // macOS apps put their settings right below About.
        pageItem('openSettings'),
        sep,
        { role: 'services', label: t('services') },
        sep,
        { role: 'hide', label: t('hide', app) },
        { role: 'hideOthers', label: t('hideOthers') },
        { role: 'unhide', label: t('showAll') },
        sep,
        // Not the quit role: the app tells its own Quit from the system's (quitting.js).
        { id: 'quit', label: t('quit', app), accelerator: 'Command+Q', click: actions.quit },
      ],
    });
  }
  template.push(
    { label: t('file'), submenu: tidy(fileItems) },
    { label: t('edit'), submenu: editItems },
    { label: t('view'), submenu: viewItems },
    // macOS: the window and help roles add the window list and the help search field.
    { label: t('window'), ...(mac ? { role: 'windowMenu' } : {}), submenu: windowItems },
    { label: t('help'), ...(mac ? { role: 'help' } : {}), submenu: helpItems },
  );
  return template;
}

/** The page's menu report, checked: only known action ids, booleans and key strings. */
function cleanReport(r) {
  if (!r || typeof r !== 'object') return null;
  const enabled = {};
  const bindings = {};
  for (const id of Object.keys(PAGE_ACTIONS)) {
    if (r.enabled && typeof r.enabled[id] === 'boolean') enabled[id] = r.enabled[id];
    const k = r.bindings && r.bindings[id];
    if (typeof k === 'string' && k.length < 40) bindings[id] = k;
  }
  const str = (v, n = 4096) => (typeof v === 'string' && v.length <= n ? v : null);
  const repo = r.repo && typeof r.repo === 'object' && str(r.repo.path) && r.repo.path.startsWith('/') ? { path: r.repo.path, name: str(r.repo.name, 300) || '', directoryOnly: r.repo.directoryOnly === true } : null;
  return {
    enabled, bindings, repo,
    authenticated: typeof r.authenticated === 'boolean' ? r.authenticated : null,
    serverRoot: str(r.serverRoot) && r.serverRoot.startsWith('/') ? r.serverRoot : null,
    checkout: str(r.checkout) && r.checkout.startsWith('/') ? r.checkout : null,
    // The server's fixed Language / Appearance (null: Follow browser), and its configuration directory (About).
    display: {
      language: r.display && typeof r.display.language === 'string' && Object.hasOwn(LANGUAGE_NAMES, r.display.language) ? r.display.language : null,
      appearance: r.display && ['light', 'dark'].includes(r.display.appearance) ? r.display.appearance : null,
    },
    configDir: str(r.configDir) || null,
  };
}

/** The Dock menu (macOS): New Window and the open windows by repository. */
function dockMenuTemplate({ t, windows = [], actions }) {
  return [
    { id: 'dock-new-window', label: t('newWindow'), click: actions.newWindow },
    ...(windows.length ? [{ type: 'separator' }, ...windows.map((w) => ({ id: `dock-window-${w.id}`, label: w.title, click: () => actions.focus(w.id) }))] : []),
  ];
}

module.exports = { APPEARANCES, LANGUAGE_NAMES, buildMenuTemplate, dockMenuTemplate, toAccelerator, nativeShortcuts, cleanReport, PAGE_ACTIONS, FIXED_KEYS };
