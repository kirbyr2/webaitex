'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { decodePng, encodePng, halve, pngSizes, makeIco, makeIcns } = require('../scripts/icons');

const root = path.join(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

/**
 * The last release: the newest tag, else the newest commit named "Release …".
 * null outside a Git checkout (a source archive), where the check is skipped.
 */
function lastRelease() {
  const { execFileSync } = require('node:child_process');
  const git = (...a) => execFileSync('git', a, { cwd: path.join(root, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    try { return git('describe', '--tags', '--abbrev=0'); } catch { /* no tags */ }
    return git('log', '-n', '1', '--format=%H', '--grep=^Release ', '--extended-regexp') || null;
  } catch { return null; }
}

/**
 * Files under electron/ that count as a change of the desktop app: all but
 * electron/test/, which does not ship in the app (a change to a test alone
 * leaves the desktop version as it is).
 */
const shipsInApp = (f) => f.startsWith('electron/') && !f.startsWith('electron/test/');

test('the desktop version is the release\'s server version whenever electron/ changed since the last release', (t) => {
  const { execFileSync } = require('node:child_process');
  const ref = lastRelease();
  if (!ref) { t.skip('not a Git checkout'); return; }
  const git = (...a) => execFileSync('git', a, { cwd: path.join(root, '..'), encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  // Committed and uncommitted changes, and new files, under electron/.
  const changed = [
    ...git('diff', '--name-only', ref, '--', 'electron/').split('\n'),
    ...git('ls-files', '--others', '--exclude-standard', '--', 'electron/').split('\n'),
  ].map((f) => f.trim()).filter(shipsInApp);
  if (!changed.length) return;
  const then = JSON.parse(git('show', `${ref}:electron/package.json`)).version;
  const desktop = read(path.join(root, 'package.json')).version;
  const server = read(path.join(root, '..', 'package.json')).version;
  const why = `electron/ changed since ${ref.slice(0, 12)} (${changed[0]} …)`;
  assert.notEqual(desktop, then, `${why}: set electron/package.json to this release's server version`);
  assert.equal(desktop, server, `${why}: electron/package.json must be this release's server version ${server}, not ${desktop}`);
});

test('electron/test/ does not count as a change of the desktop app', () => {
  assert.equal(shipsInApp('electron/test/package.test.js'), false);
  assert.equal(shipsInApp('electron/src/shared/menu.js'), true);
  assert.equal(shipsInApp('electron/package.json'), true);
  assert.equal(shipsInApp('web/actions.js'), false);
});

test('the desktop version is never greater than the server version (the server requires exactly it)', () => {
  const { compareVersions } = require('../src/shared/versions');
  const desktop = read(path.join(root, 'package.json')).version;
  const server = read(path.join(root, '..', 'package.json')).version;
  assert.notEqual(compareVersions(desktop, server), 1, `electron/package.json ${desktop} is greater than package.json ${server}`);
  assert.notEqual(compareVersions(desktop, server), null);
  assert.ok(!fs.existsSync(path.join(root, '..', 'shared', 'compat.json')), 'no separate declaration');
});

test('no minimum or feature list is left anywhere', () => {
  const { execFileSync } = require('node:child_process');
  let hits = '';
  try {
    hits = execFileSync('git', ['grep', '--untracked', '-l', '-E', 'desktopMin|desktopFeatures|missingFeaturesLine|hasDesktop', '--', '.', ':!update*.md', ':!electron/test/package.test.js', ':!test/modes.test.js'], { cwd: path.join(root, '..'), encoding: 'utf8' }).trim();
  } catch (e) { if (e.status !== 1) throw e; }
  assert.equal(hits, '');
});

test('no serverMin is left anywhere', () => {
  const { execFileSync } = require('node:child_process');
  let hits = '';
  try {
    // Tracked and new files (git grep exits with 1 when nothing matches).
    hits = execFileSync('git', ['grep', '--untracked', '-l', 'serverMin', '--', '.', ':!update*.md', ':!electron/test/package.test.js'], { cwd: path.join(root, '..'), encoding: 'utf8' }).trim();
  } catch (e) { if (e.status !== 1) throw e; }
  assert.equal(hits, '');
});

test('Electron stays out of the core project', () => {
  const core = read(path.join(root, '..', 'package.json'));
  const deps = { ...core.dependencies, ...core.devDependencies, ...core.optionalDependencies };
  assert.ok(!Object.keys(deps).some((d) => /electron/.test(d)));
  const lock = fs.readFileSync(path.join(root, '..', 'package-lock.json'), 'utf8');
  assert.ok(!/node_modules\/electron"/.test(lock));
});

test('icons: PNG round trip, halving, .ico and .icns', () => {
  const img = { width: 4, height: 2, data: Buffer.from([...Array(8)].flatMap((_, i) => [i * 30, 255 - i * 30, 7, i % 2 ? 255 : 0])) };
  assert.deepEqual(decodePng(encodePng(img)), img);
  const half = halve(img);
  assert.equal(half.width, 2);
  assert.equal(half.height, 1);
  // Only opaque pixels give the colour of a block; alpha is averaged.
  assert.deepEqual([...half.data.subarray(0, 4)], [Math.round((30 + 150) / 2), Math.round((225 + 105) / 2), 7, 128]);
  const src = fs.readFileSync(path.join(root, '..', 'branding', 'webaitex-logo-small-512.png'));
  const pngs = pngSizes(src);
  assert.deepEqual(Object.keys(pngs).map(Number).sort((a, b) => a - b), [16, 32, 64, 128, 256, 512]);
  for (const [s, png] of Object.entries(pngs)) assert.equal(decodePng(png).width, Number(s));
  const ico = makeIco(pngs);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), 5);
  assert.equal(ico[6 + 4 * 16], 0); // 256 px is written as 0
  const icns = makeIcns(pngs);
  assert.equal(icns.toString('latin1', 0, 4), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
});

test('the source tree has no build output or dependencies', () => {
  const ignore = fs.readFileSync(path.join(root, '..', '.gitignore'), 'utf8');
  for (const p of ['electron/build/', 'electron/out/']) assert.ok(ignore.includes(p), p);
  assert.ok(/^node_modules\/$/m.test(ignore));
});
