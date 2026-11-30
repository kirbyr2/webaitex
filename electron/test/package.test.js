'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { decodePng, encodePng, halve, pngSizes, makeIco, makeIcns } = require('../scripts/icons');

const root = path.join(__dirname, '..');
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

test('the desktop editions have the version of WebAiTeX', () => {
  assert.equal(read(path.join(root, 'package.json')).version, read(path.join(root, '..', 'package.json')).version);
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
