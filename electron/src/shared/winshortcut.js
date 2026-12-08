// Windows: the Start menu shortcut, which carries the AppUserModelID that
// notifications need. The installer creates it; the app checks it at every
// launch and recreates it when it is missing or carries another ID, so
// notifications keep working after someone deleted it. A correct one is left
// alone (its target may differ: the user may have moved nothing, or pinned it).
'use strict';

const path = require('node:path');
const { APP_NAME, AUMID } = require('./identity');

/** %APPDATA%\Microsoft\Windows\Start Menu\Programs\WebAiTeX.lnk */
const shortcutPath = (appData) => path.win32.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', `${APP_NAME}.lnk`);

/** 'ok' | 'create' | 'replace' for the shortcut found (null: none). */
function shortcutPlan(existing, { aumid = AUMID } = {}) {
  if (!existing) return 'create';
  return existing.appUserModelId === aumid ? 'ok' : 'replace';
}

/**
 * Check and repair. electronShell: Electron's shell (readShortcutLink,
 * writeShortcutLink). Returns what was done.
 */
function ensureShortcut({ electronShell, appData, exe, aumid = AUMID }) {
  const file = shortcutPath(appData);
  let existing = null;
  try { existing = electronShell.readShortcutLink(file); } catch { existing = null; }
  const plan = shortcutPlan(existing, { aumid });
  if (plan === 'ok') return plan;
  const ok = electronShell.writeShortcutLink(file, plan, { target: exe, appUserModelId: aumid, icon: exe, iconIndex: 0, description: APP_NAME });
  return ok ? plan : 'failed';
}

module.exports = { shortcutPath, shortcutPlan, ensureShortcut };
