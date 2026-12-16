#!/usr/bin/env node
// Generate the desktop apps' CommonJS copies of shared modules (Electron's
// main process loads CommonJS): electron/src/shared/<name>.js from
// shared/<name>.js. A test (test/links.test.js) fails when a copy is
// out of date. Run: npm run sync-shared
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SHARED_COPIES = ['links.js', 'loopback.js'];

/** The CommonJS text of an ES module without imports. */
export function toCommonJs(source, name) {
  const names = [];
  const body = source.replace(/^export (const|function|async function|class) ([A-Za-z_$][\w$]*)/gm, (_m, kind, id) => { names.push(id); return `${kind} ${id}`; });
  if (/^\s*(import|export)\b/m.test(body)) throw new Error(`${name}: only "export const/function" declarations and no imports are supported`);
  return `// GENERATED from shared/${name} by scripts/sync-shared.js (npm run sync-shared): do not edit.\n'use strict';\n\n${body.trimEnd()}\n\nmodule.exports = { ${names.join(', ')} };\n`;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const name of SHARED_COPIES) {
    const out = path.join(ROOT, 'electron', 'src', 'shared', name);
    fs.writeFileSync(out, toCommonJs(fs.readFileSync(path.join(ROOT, 'shared', name), 'utf8'), name));
    console.log(`wrote ${path.relative(ROOT, out)}`);
  }
}
