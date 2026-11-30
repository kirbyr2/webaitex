// The native application menu, per platform and edition (pure: returns an
// Electron menu template, so it can be tested without Electron).
//
// Shortcuts: the page sees every key first, and a menu accelerator only acts
// on keys WebAiTeX leaves unhandled, so WebAiTeX's own (configurable)
// shortcuts take precedence. Beyond that:
//   - Developer Tools has no shortcut.
//   - Windows and Linux: Close Window has no Ctrl+W, and labels carry no
//     Alt mnemonics (Alt+drag is a WebAiTeX Note gesture).
'use strict';

/**
 * @param {object} o
 * @param {string} o.platform  process.platform
 * @param {'local'|'remote'} o.edition
 * @param {string} o.appName
 * @param {(key: string, vars?: object) => string} o.t
 * @param {boolean} [o.keepInBackground]  whether closing the window keeps the app running (tray or menu bar icon)
 * @param {object} o.actions   click handlers: about, changeServer, closeWindow, toggleDevTools, help, reportIssue, github, showServerLog, setKeepInBackground
 */
function buildMenuTemplate({ platform, edition, appName, t, actions, keepInBackground = false }) {
  const mac = platform === 'darwin';
  const sep = { type: 'separator' };
  const app = { app: appName };

  const fileItems = [];
  if (edition === 'remote') fileItems.push({ id: 'change-server', label: t('changeServer'), click: actions.changeServer });
  if (actions.setKeepInBackground) {
    if (fileItems.length) fileItems.push(sep);
    fileItems.push({ id: 'keep-in-background', type: 'checkbox', label: t('trayKeep'), checked: !!keepInBackground, click: (item) => actions.setKeepInBackground(item.checked) });
  }
  if (mac) {
    if (fileItems.length) fileItems.push(sep);
    fileItems.push({ role: 'close', label: t('closeWindow') });
  } else {
    if (fileItems.length) fileItems.push(sep);
    fileItems.push({ id: 'close-window', label: t('closeWindow'), click: actions.closeWindow });
    fileItems.push(sep);
    fileItems.push({ role: 'quit', label: platform === 'win32' ? t('exit') : t('quit', app) });
  }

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
  ];

  const viewItems = [
    { role: 'reload', label: t('reload') },
    sep,
    { role: 'resetZoom', label: t('actualSize') },
    { role: 'zoomIn', label: t('zoomIn') },
    { role: 'zoomOut', label: t('zoomOut') },
    sep,
    { role: 'togglefullscreen', label: t('toggleFullScreen') },
    sep,
    { id: 'devtools', label: t('toggleDevTools'), click: actions.toggleDevTools },
  ];

  const windowItems = mac
    ? [{ role: 'minimize', label: t('minimize') }, { role: 'zoom', label: t('zoom') }, sep, { role: 'front', label: t('front') }]
    : [{ role: 'minimize', label: t('minimize') }, { id: 'close-window-2', label: t('closeWindow'), click: actions.closeWindow }];

  const helpItems = [
    { id: 'help-guide', label: t('helpGuide'), click: actions.help },
    { id: 'report-issue', label: t('reportIssue'), click: actions.reportIssue },
    { id: 'github', label: t('github'), click: actions.github },
  ];
  if (edition === 'local') helpItems.push(sep, { id: 'server-log', label: t('showServerLog'), click: actions.showServerLog });
  if (!mac) helpItems.push(sep, { id: 'about', label: t('about', app), click: actions.about });

  const template = [];
  if (mac) {
    template.push({
      label: appName,
      submenu: [
        { role: 'about', label: t('about', app) },
        sep,
        { role: 'services', label: t('services') },
        sep,
        { role: 'hide', label: t('hide', app) },
        { role: 'hideOthers', label: t('hideOthers') },
        { role: 'unhide', label: t('showAll') },
        sep,
        { role: 'quit', label: t('quit', app) },
      ],
    });
  }
  template.push(
    { label: t('file'), submenu: fileItems },
    { label: t('edit'), submenu: editItems },
    { label: t('view'), submenu: viewItems },
    // macOS: the window and help roles add the window list and the help search field.
    { label: t('window'), ...(mac ? { role: 'windowMenu' } : {}), submenu: windowItems },
    { label: t('help'), ...(mac ? { role: 'help' } : {}), submenu: helpItems },
  );
  return template;
}

module.exports = { buildMenuTemplate };
