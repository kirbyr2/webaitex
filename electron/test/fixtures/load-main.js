// Load a desktop entry file (argv[2]) with a stub `electron` module and print
// what it registered at start, as JSON on the last line. Run by
// smoke.test.js in its own process. Every Electron API is a no-op: a property
// is a function that returns another stub, so any call chain works; the
// values code reads as strings or promises are given as such. Nothing starts:
// app.whenReady() never resolves.
'use strict';
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const registered = { whenReady: false, on: [], ipc: [] };
const TMP = path.join(os.tmpdir(), 'webaitex-smoke');

function stub(name) {
  const fn = function () {};
  return new Proxy(fn, {
    get(target, prop) {
      if (prop === 'then') return undefined; // not a promise
      if (prop === Symbol.toPrimitive) return () => '';
      if (prop === Symbol.iterator) return undefined;
      if (prop === 'prototype') return target.prototype;
      if (prop in overrides(name)) return overrides(name)[prop];
      if (!(prop in target)) target[prop] = stub(`${name}.${String(prop)}`);
      return target[prop];
    },
    apply() { return stub(`${name}()`); },
    construct() { return stub(`new ${name}`); },
  });
}

const never = new Promise(() => {});
const OVERRIDES = {
  'electron.app': {
    whenReady: () => { registered.whenReady = true; return never; },
    on: (ev) => { registered.on.push(ev); },
    once: (ev) => { registered.on.push(ev); },
    getPath: (n) => path.join(TMP, n),
    getAppPath: () => path.join(__dirname, '..', '..'),
    getVersion: () => require('../../package.json').version,
    getName: () => 'WebAiTeX',
    getLocale: () => 'en-US',
    getPreferredSystemLanguages: () => ['en-US'],
    getSystemLocale: () => 'en-US',
    requestSingleInstanceLock: () => true,
    isPackaged: false,
    commandLine: { appendSwitch() {}, hasSwitch: () => false, getSwitchValue: () => '' },
  },
  'electron.ipcMain': {
    handle: (ch) => { registered.ipc.push(ch); },
    on: (ch) => { registered.ipc.push(ch); },
  },
  'electron.nativeTheme': { shouldUseDarkColors: false, themeSource: 'system', on() {} },
};
const overrides = (name) => OVERRIDES[name] || {};

const electron = new Proxy({}, { get: (t, prop) => (t[prop] ||= stub(`electron.${String(prop)}`)) });
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return electron;
  return load.call(this, request, ...rest);
};

require(path.resolve(process.argv[2]));
// Startup code may continue in a microtask: report after it.
setTimeout(() => { process.stdout.write(`\n${JSON.stringify(registered)}\n`); process.exit(0); }, 200);
