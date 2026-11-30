// Where each desktop edition keeps its settings (no Electron here, so the
// desktop-config script can use it too).
'use strict';

const os = require('node:os');
const path = require('node:path');

/** The edition's settings folder (WEBAITEX_DESKTOP_CONFIG_DIR overrides it). */
function desktopConfigDir(edition, env = process.env, platform = process.platform) {
  if (env.WEBAITEX_DESKTOP_CONFIG_DIR) return path.resolve(env.WEBAITEX_DESKTOP_CONFIG_DIR);
  const name = edition === 'remote' ? 'webaitex-remote' : 'webaitex-desktop';
  if (platform === 'win32') return path.win32.join(env.APPDATA || path.win32.join(os.homedir(), 'AppData', 'Roaming'), name);
  return path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(os.homedir(), '.config'), name);
}

module.exports = { desktopConfigDir };
