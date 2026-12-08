// Where the app keeps its settings: ~/.config/webaitex-desktop, or
// %APPDATA%\webaitex-desktop on Windows (WEBAITEX_DESKTOP_CONFIG_DIR
// overrides it). The server list (servers.json), the app's state, the
// session partitions and the servers' logs live there.
'use strict';

const os = require('node:os');
const path = require('node:path');
const { CONFIG_NAME } = require('./identity');

function desktopConfigDir(env = process.env, platform = process.platform) {
  if (env.WEBAITEX_DESKTOP_CONFIG_DIR) return path.resolve(env.WEBAITEX_DESKTOP_CONFIG_DIR);
  if (platform === 'win32') return path.win32.join(env.APPDATA || path.win32.join(os.homedir(), 'AppData', 'Roaming'), CONFIG_NAME);
  return path.posix.join(env.XDG_CONFIG_HOME || path.posix.join(os.homedir(), '.config'), CONFIG_NAME);
}

module.exports = { desktopConfigDir };
