// Linux: the applications-menu launcher of the downloaded app,
// ~/.local/share/applications/webaitex-desktop.desktop. Nothing installs the
// app on Linux (its folder is unpacked anywhere), so the packaged app writes
// the launcher at every start: its own executable and icon, the webaitex:
// scheme and .webaitex entries. An unchanged launcher is left alone; a moved
// app rewrites it, so the menu and links follow the copy last started.
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { APP_NAME, EXECUTABLE } = require('./identity');
const { execWord, MIME, SCHEME_MIME } = require('./integration');

/** The launcher's path, relative to the home directory. */
const LAUNCHER = `.local/share/applications/${EXECUTABLE}.desktop`;

/** The launcher's text for an executable and its icon (null: none). */
function launcherText({ exe, icon = null }) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    `Name=${APP_NAME}`,
    `Exec=${execWord(exe)} %U`,
    ...(icon ? [`Icon=${icon}`] : []),
    'Terminal=false',
    `MimeType=${SCHEME_MIME};${MIME};`,
    'Categories=Office;',
    `StartupWMClass=${APP_NAME}`,
    '',
  ].join('\n');
}

/** The icon next to the executable in the unpacked folder (icon.png), else fallback. */
function launcherIcon(exe, fallback = null) {
  const own = path.join(path.dirname(exe), 'icon.png');
  return fs.existsSync(own) ? own : fallback;
}

/**
 * Write or update the launcher. run(cmd, args) -> Promise (the desktop
 * database refresh; best effort). Returns 'ok' (unchanged), 'create' or
 * 'update'; the database is refreshed only when the file changed.
 */
async function ensureLauncher({ home, exe, icon = null, run = async () => {} }) {
  const file = path.join(home, LAUNCHER);
  const text = launcherText({ exe, icon });
  let old = null;
  try { old = fs.readFileSync(file, 'utf8'); } catch { old = null; }
  if (old === text) return 'ok';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o644 });
  try { await run('update-desktop-database', [path.dirname(file)]); } catch { /* best effort */ }
  // webaitex: links open in the app when no other program is their default.
  try {
    const cur = await run('xdg-mime', ['query', 'default', SCHEME_MIME]);
    if (cur && cur.code === 0 && !String(cur.stdout || '').trim()) await run('xdg-mime', ['default', path.basename(file), SCHEME_MIME]);
  } catch { /* best effort */ }
  return old === null ? 'create' : 'update';
}

module.exports = { LAUNCHER, launcherText, launcherIcon, ensureLauncher };
