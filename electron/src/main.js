// Entry point of both desktop editions. The edition comes from --edition=,
// WEBAITEX_DESKTOP_EDITION, or edition.json (written into a packaged app).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

function edition() {
  const arg = process.argv.find((a) => a.startsWith('--edition='));
  let e = arg ? arg.slice('--edition='.length) : process.env.WEBAITEX_DESKTOP_EDITION;
  if (!e) {
    try { e = JSON.parse(fs.readFileSync(path.join(app.getAppPath(), 'edition.json'), 'utf8')).edition; } catch { e = 'local'; }
  }
  if (e !== 'local' && e !== 'remote') throw new Error(`Unknown edition "${e}" (local or remote)`);
  return e;
}

require(edition() === 'remote' ? './remote/main' : './local/main');
