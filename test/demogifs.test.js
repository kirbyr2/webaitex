// update22 §11, update33, update46 §9: scripts/demo-gifs.mjs records the README's ten demo clips.
// Written to a temporary directory (DEMO_OUT), never over docs/demo/.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { findChrome } from './fixtures/browser.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LATEXMK = (() => { try { execFileSync('latexmk', ['-v'], { stdio: 'ignore' }); return true; } catch { return false; } })();
const skip = !findChrome() ? 'no Chrome or Chromium on this machine (set CHROME to one)'
  : !fs.existsSync(path.join(ROOT, 'dist', 'index.html')) ? 'the web app is not built (npm run build)'
  : !LATEXMK ? 'latexmk is not installed' : false;

test('running scripts/demo-gifs.mjs produces the README\'s ten clips as looping GIFs, each 12–30 s and under 3 MB', { skip, timeout: 1500000 }, () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-demo-out-'));
  try {
    const log = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'demo-gifs.mjs')], { env: { ...process.env, DEMO_OUT: out }, encoding: 'utf8', timeout: 1490000 });
    const clips = ['note', 'review', 'voice', 'navigation', 'explain', 'diagram', 'interactive', 'projects', 'devices', 'drafts'];
    assert.deepEqual(fs.readdirSync(out).sort(), clips.map((c) => `${c}.gif`).sort());
    assert.deepEqual([...fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8').matchAll(/raw\/demo\/([\w-]+\.gif)/g)].map((m) => m[1]).sort(), clips.map((c) => `${c}.gif`).sort(), 'the README shows each of them');
    for (const clip of clips) {
      const file = path.join(out, `${clip}.gif`);
      assert.ok(fs.existsSync(file), `${clip}.gif`);
      const buf = fs.readFileSync(file);
      assert.equal(buf.subarray(0, 6).toString('latin1'), 'GIF89a', `${clip}.gif is a GIF`);
      assert.ok(buf.includes(Buffer.from('NETSCAPE2.0', 'latin1')), `${clip}.gif loops`);
      assert.ok(buf.length < 3e6, `${clip}.gif: ${buf.length} bytes`);
      const m = new RegExp(`${clip}\\.gif: \\d+ frames, ([\\d.]+) s`).exec(log);
      assert.ok(m && +m[1] >= 12 && +m[1] <= 30, `${clip}.gif length: ${m && m[1]} s`);
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
