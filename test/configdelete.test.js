// Deleting project configuration files asks first (update29): which names
// count (shared/configfiles.js) and what the server finds among the paths
// and inside folders (server/configfiles.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { configKind } from '../shared/configfiles.js';
import { configFilesIn } from '../server/configfiles.js';

test('the configuration files: .latexmkrc, project entries, .gitignore, .webaitex-local/ and .git/', () => {
  assert.equal(configKind('.latexmkrc'), 'latexmkrc');
  assert.equal(configKind('paper.webaitex'), 'entry');
  assert.equal(configKind('.webaitex'), 'entry');
  assert.equal(configKind('.gitignore'), 'gitignore');
  assert.equal(configKind('.webaitex-local', { dir: true }), 'webaitex-local');
  assert.equal(configKind('.git', { dir: true }), 'git');
  for (const n of ['paper.tex', 'notes.md', '.gitattributes', 'webaitex.txt']) assert.equal(configKind(n), null, n);
  assert.equal(configKind('.latexmkrc', { dir: true }), null, 'a folder of that name is no build file');
});

test('a batch lists only the configuration files, the rest as a count; files inside a folder are listed too', async () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-cfgdel-'));
  const w = (p, s = 'x') => { fs.mkdirSync(path.dirname(path.join(repo, p)), { recursive: true }); fs.writeFileSync(path.join(repo, p), s); };
  for (const f of ['.latexmkrc', 'paper.webaitex', '.gitignore', 'a.tex', 'b.tex', 'docs/.gitignore', 'docs/x.md', 'docs/.git/HEAD', 'docs/.git/info/.gitignore', 'docs/sub/.latexmkrc']) w(f);
  const rel = (abs) => path.relative(repo, abs).split(path.sep).join('/');
  const abs = (ps) => ps.map((p) => path.join(repo, p));
  // Three configuration files and two ordinary ones: the three, "and 2 other files".
  let r = await configFilesIn(abs(['.latexmkrc', 'paper.webaitex', '.gitignore', 'a.tex', 'b.tex']), rel);
  assert.deepEqual(r.found.map((f) => [f.path, f.kind]), [['.latexmkrc', 'latexmkrc'], ['paper.webaitex', 'entry'], ['.gitignore', 'gitignore']]);
  assert.deepEqual(r.others, { files: 2, folders: 0 });
  // A folder: what is inside it (.git/ listed whole, not searched).
  r = await configFilesIn(abs(['docs']), rel);
  assert.deepEqual(r.found.map((f) => f.path).sort(), ['docs/.git', 'docs/.gitignore', 'docs/sub/.latexmkrc']);
  assert.deepEqual(r.others, { files: 0, folders: 1 });
  // Ordinary files only: nothing to explain.
  r = await configFilesIn(abs(['a.tex', 'docs/x.md', 'missing.tex']), rel);
  assert.deepEqual(r, { found: [], others: { files: 2, folders: 0 } });
  fs.rmSync(repo, { recursive: true, force: true });
});
