// A small JSON file of desktop-shell state (state.json: the language,
// appearance and the switches), written atomically. The saved servers are
// servers.json (servers.js).
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function createStore(file) {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { data = {}; }
  return {
    get: (key) => data[key],
    set(key, value) {
      if (JSON.stringify(data[key]) === JSON.stringify(value)) return;
      data[key] = value;
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
      fs.renameSync(tmp, file);
    },
  };
}

module.exports = { createStore };
