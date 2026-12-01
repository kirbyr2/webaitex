// The other desktop edition on this computer, for handing a link over: is it
// installed (it recorded its launcher when it last ran), and which server does
// it open (Remote: its saved connection; Local: the port in desktop.json).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { desktopConfigDir } = require('./paths');

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/**
 * { installed, server, launcher } of the edition that is not `edition`, or
 * null when it never ran here. `dirFor`: desktopConfigDir (tests pass another).
 */
function otherEdition(edition, { dirFor = desktopConfigDir, exists = fs.existsSync } = {}) {
  const other = edition === 'remote' ? 'local' : 'remote';
  const dir = dirFor(other);
  if (dir === dirFor(edition)) return null; // one config folder for both (WEBAITEX_DESKTOP_CONFIG_DIR)
  const state = readJson(path.join(dir, 'state.json'));
  const launcher = state && state.launcher;
  if (!launcher || typeof launcher.exe !== 'string' || !launcher.packaged) return null;
  if (!exists(launcher.bundle || launcher.exe)) return null;
  let server = null;
  if (other === 'remote') {
    const c = state.connection;
    if (c && typeof c.host === 'string') server = { protocol: c.protocol === 'http' ? 'http' : 'https', host: c.host, port: Number(c.port) || (c.protocol === 'http' ? 80 : 443) };
  } else {
    const d = readJson(path.join(dir, 'desktop.json'));
    const port = Number((d && d.port) || 9328);
    server = { protocol: 'http', host: '127.0.0.1', port };
  }
  return { installed: true, server, launcher };
}

module.exports = { otherEdition };
