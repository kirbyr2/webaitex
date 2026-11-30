'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMenuTemplate } = require('../src/shared/menu');
const { LANGUAGES, translate } = require('../src/shared/i18n');

// Roles of Electron's MenuItem (https://www.electronjs.org/docs/latest/api/menu-item#roles).
const ROLES = new Set(['undo', 'redo', 'cut', 'copy', 'paste', 'pasteAndMatchStyle', 'delete', 'selectAll', 'reload', 'forceReload', 'toggleDevTools', 'resetZoom', 'zoomIn', 'zoomOut', 'togglefullscreen', 'window', 'minimize', 'close', 'help', 'about', 'services', 'hide', 'hideOthers', 'unhide', 'quit', 'startSpeaking', 'stopSpeaking', 'zoom', 'front', 'appMenu', 'fileMenu', 'editMenu', 'viewMenu', 'shareMenu', 'recentDocuments', 'toggleTabBar', 'selectNextTab', 'selectPreviousTab', 'showAllTabs', 'mergeAllWindows', 'clearRecentDocuments', 'moveTabToNewWindow', 'windowMenu']);
const noop = () => {};
const actions = { about: noop, changeServer: noop, closeWindow: noop, toggleDevTools: noop, help: noop, reportIssue: noop, github: noop, showServerLog: noop };
const build = (platform, edition, lang = 'en') => buildMenuTemplate({ platform, edition, appName: 'WebAiTeX', t: (k, v) => translate(lang, k, v), actions });
const items = (template) => template.flatMap((m) => [m, ...(m.submenu || [])]);
const ids = (template) => items(template).map((i) => i.id).filter(Boolean);
const top = (template) => template.map((m) => m.label);

test('menus per platform', () => {
  assert.deepEqual(top(build('darwin', 'remote')), ['WebAiTeX', 'File', 'Edit', 'View', 'Window', 'Help']);
  assert.deepEqual(top(build('linux', 'remote')), ['File', 'Edit', 'View', 'Window', 'Help']);
  assert.deepEqual(top(build('win32', 'local')), ['File', 'Edit', 'View', 'Window', 'Help']);
  const mac = build('darwin', 'local');
  assert.deepEqual(mac[0].submenu.filter((i) => i.role).map((i) => i.role), ['about', 'services', 'hide', 'hideOthers', 'unhide', 'quit']);
  assert.ok(items(build('win32', 'local')).some((i) => i.role === 'quit' && i.label === 'Exit'));
  assert.ok(items(build('linux', 'local')).some((i) => i.role === 'quit' && i.label === 'Quit WebAiTeX'));
  for (const p of ['win32', 'linux']) assert.ok(ids(build(p, 'local')).includes('about'), p);
});

test('Change Server Address is in the Remote edition only', () => {
  for (const p of ['darwin', 'win32', 'linux']) {
    assert.ok(ids(build(p, 'remote')).includes('change-server'), p);
    assert.ok(!ids(build(p, 'local')).includes('change-server'), p);
    assert.ok(ids(build(p, 'local')).includes('server-log'), p);
    assert.ok(!ids(build(p, 'remote')).includes('server-log'), p);
  }
});

test('valid roles, no shortcuts that WebAiTeX or the system needs', () => {
  for (const p of ['darwin', 'win32', 'linux']) {
    for (const e of ['local', 'remote']) {
      for (const i of items(build(p, e))) {
        if (i.role) assert.ok(ROLES.has(i.role), `${p} ${i.role}`);
        assert.ok(!('accelerator' in i), `${p} ${i.label} sets an accelerator`);
        if (i.type !== 'separator') assert.ok(i.label || i.role, 'unlabelled item');
        if (i.label) assert.ok(!i.label.includes('&'), `${i.label}: no Alt mnemonics`);
        if (!i.role && !i.submenu && i.type !== 'separator') assert.equal(typeof i.click, 'function', i.label);
      }
      // Ctrl+W must not close the only window on Windows and Linux.
      if (p !== 'darwin') assert.ok(!items(build(p, e)).some((i) => i.role === 'close'));
    }
  }
});

test('menus are translated', () => {
  for (const lang of LANGUAGES) {
    const labels = items(build('linux', 'remote', lang)).map((i) => i.label).filter(Boolean);
    assert.ok(labels.every((l) => !/\{\w+\}/.test(l)), lang);
    if (lang !== 'en') assert.notDeepEqual(top(build('linux', 'remote', lang)), top(build('linux', 'remote', 'en')), lang);
  }
  assert.equal(build('linux', 'remote', 'zh')[0].submenu[0].label, '更改服务器地址…');
  assert.equal(build('darwin', 'remote', 'ja')[1].label, 'ファイル');
});
