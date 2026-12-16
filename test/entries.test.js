// Project entries (.webaitex), resolving against a paired root, the recent
// list and folder checks for the desktop apps: run with `npm test`. The
// server runs in local mode in its own process with a temporary
// configuration directory and temporary repositories.
import './fixtures/pageaddress.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEntry, entryTarget, entryContent, uniqueEntryName, suggestEntryName, entryFileName } from '../server/entries.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CLI = path.join(ROOT, 'bin', 'webaitex.js');
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-entries-')));
const cfg = path.join(tmp, 'config');
const papers = path.join(tmp, 'srv papers'); // a space in the path
const algebra = path.join(papers, 'Math', 'Algebra');
let child;
let base;

function git(dir) { fs.mkdirSync(dir, { recursive: true }); execFileSync('git', ['init', '-q'], { cwd: dir }); }

before(async () => {
  fs.mkdirSync(cfg, { recursive: true });
  // The repository browser starts elsewhere: a paired root must not depend on it.
  fs.mkdirSync(path.join(tmp, 'elsewhere'));
  fs.writeFileSync(path.join(cfg, 'config.json'), JSON.stringify({ fileBrowserRoot: path.join(tmp, 'elsewhere') }));
  git(path.join(papers, 'Math')); // the parent repository: Math/ contains Algebra/
  git(algebra);
  fs.writeFileSync(path.join(algebra, 'main.tex'), '\\documentclass{article}\\begin{document}x\\end{document}\n');
  fs.mkdirSync(path.join(papers, 'plain'));
  child = spawn(process.execPath, [CLI, 'serve', '--port', '0', '--local'], { env: { ...process.env, WEBAITEX_CONFIG_DIR: cfg, WEBAITEX_MODE: '', WSL_DISTRO_NAME: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
  base = await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${out}`)), 15000);
    const on = (d) => { out += d; const m = /listening on http:\/\/[^:\s]+:(\d+)/.exec(out); if (m) { clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); } };
    child.stdout.on('data', on);
    child.stderr.on('data', on);
  });
});
after(() => { if (child) child.kill('SIGTERM'); fs.rmSync(tmp, { recursive: true, force: true }); });

async function call(method, p, body) {
  const r = await fetch(`${base}${p}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const get = (p, q = {}) => call('GET', `${p}?${new URLSearchParams(q)}`);
const post = (p, body = {}) => call('POST', p, body);

test('entry parsing: empty, document entries and errors', () => {
  assert.deepEqual(parseEntry(''), { ok: true, empty: true, repository: null, open: null });
  assert.equal(parseEntry(' \n').empty, true, 'white space only counts as empty');
  assert.deepEqual(parseEntry('{"repository":".","open":"main.tex"}'), { ok: true, empty: false, repository: '.', open: 'main.tex' });
  assert.deepEqual(parseEntry('{"repository":"..","open":"Algebra/main.tex"}'), { ok: true, empty: false, repository: '..', open: 'Algebra/main.tex' });
  assert.deepEqual(parseEntry('{"repository":"..\\\\Math","open":"a\\\\b.tex"}'), { ok: true, empty: false, repository: '../Math', open: 'a/b.tex' }, 'Windows separators');
  assert.equal(parseEntry('{"repository":".."}').open, null, 'a repository without a document');
  assert.equal(parseEntry('{"open":"main.tex"}').reason, 'open-without-repository');
  assert.equal(parseEntry('{"repository":"/srv/papers"}').reason, 'invalid-repository');
  assert.equal(parseEntry('{"repository":"C:\\\\Papers"}').reason, 'invalid-repository');
  assert.equal(parseEntry('{"repository":".","open":"/etc/passwd"}').reason, 'invalid-open');
  assert.equal(parseEntry('not json').reason, 'invalid-json');
  assert.equal(parseEntry('[1]').reason, 'not-object');
  assert.deepEqual(entryTarget('/p/Math/Algebra/x.webaitex', parseEntry('{"repository":"..","open":"../../etc/passwd"}')), { repo: '/p/Math', file: '../../etc/passwd', fileError: 'outside' });
});

test('entry contents: empty at the repository root, else relative to where it is saved', () => {
  assert.deepEqual(entryContent('/p/A', '/p/A'), { content: '', repository: null, open: null });
  assert.equal(entryContent('/p/A', '/p/A', 'main.tex').content, '{"repository":".","open":"main.tex"}\n');
  assert.equal(entryContent('/p/A', '/p', 'A/main.tex').content, '{"repository":"..","open":"A/main.tex"}\n');
  assert.equal(entryContent('/p/A/sub', '/p/A').content, '{"repository":".."}\n', 'an empty entry saved elsewhere names its repository');
  assert.equal(suggestEntryName('/p/Algebra'), 'Algebra.webaitex');
  assert.equal(suggestEntryName('/p/Algebra', 'chapters/intro.tex'), 'intro.webaitex');
  assert.equal(entryFileName('notes'), 'notes.webaitex');
  assert.equal(entryFileName('a/b'), null);
  assert.equal(uniqueEntryName('/d', 'main.webaitex', (p) => ['/d/main.webaitex', '/d/main 2.webaitex'].includes(p)), 'main 3.webaitex');
});

test('New Git Repository creates an empty .webaitex and keeps an existing one', async () => {
  const dir = path.join(papers, 'Fresh');
  fs.mkdirSync(dir);
  let r = await post('/api/fs/git-init', { path: dir, gitignore: '*.aux\n', entry: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.entry, true);
  assert.equal(fs.statSync(path.join(dir, '.webaitex')).size, 0);
  fs.writeFileSync(path.join(dir, '.webaitex'), '{"repository":"."}\n');
  r = await post('/api/fs/git-init', { path: dir, gitignore: '*.aux\n', entry: true });
  assert.equal(r.data.entry, false);
  assert.equal(fs.readFileSync(path.join(dir, '.webaitex'), 'utf8'), '{"repository":"."}\n', 'kept');
  const noEntry = path.join(papers, 'NoEntry');
  fs.mkdirSync(noEntry);
  await post('/api/fs/git-init', { path: noEntry, gitignore: '' });
  assert.ok(!fs.existsSync(path.join(noEntry, '.webaitex')));
});

test('nested repositories: the child and the parent entry open the same document', async () => {
  // In Math/Algebra/: an entry for the child repository and one for the parent.
  let r = await post('/api/entry/preview', { repo: algebra, file: 'main.tex' });
  assert.equal(r.status, 200);
  assert.equal(r.data.name, 'main.webaitex');
  assert.equal(r.data.path, path.join(algebra, 'main.webaitex'), 'saved at the repository root by default');
  assert.equal(r.data.content, '{"repository":".","open":"main.tex"}\n');
  r = await post('/api/entry/create', { repo: algebra, file: 'main.tex', name: 'child' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const child = r.data.path;
  r = await post('/api/entry/create', { repo: path.join(papers, 'Math'), file: 'Algebra/main.tex', dir: algebra, name: 'parent.webaitex' });
  assert.equal(r.data.content, '{"repository":"..","open":"Algebra/main.tex"}\n', 'repository recalculated from where it is saved');
  const parent = r.data.path;

  const a = await get('/api/entry/resolve', { path: child });
  assert.deepEqual([a.data.repo, a.data.file, a.data.fileStatus], [algebra, 'main.tex', 'ok']);
  const b = await get('/api/entry/resolve', { path: parent });
  assert.deepEqual([b.data.repo, b.data.file, b.data.fileStatus], [path.join(papers, 'Math'), 'Algebra/main.tex', 'ok']);
  assert.equal(fs.realpathSync(path.join(a.data.repo, a.data.file)), fs.realpathSync(path.join(b.data.repo, b.data.file)));
});

test('empty entries, name conflicts and errors', async () => {
  let r = await post('/api/entry/create', { repo: algebra });
  assert.equal(r.data.name, 'Algebra.webaitex', 'named after the folder');
  assert.equal(fs.statSync(r.data.path).size, 0);
  const resolved = await get('/api/entry/resolve', { path: r.data.path });
  assert.deepEqual([resolved.data.repo, resolved.data.file], [algebra, null]);

  // An existing file is never replaced.
  fs.writeFileSync(path.join(algebra, 'keep.webaitex'), 'mine');
  r = await post('/api/entry/create', { repo: algebra, name: 'keep' });
  assert.equal(r.status, 409);
  assert.equal(r.data.suggestion, 'keep 2.webaitex');
  assert.equal(fs.readFileSync(path.join(algebra, 'keep.webaitex'), 'utf8'), 'mine');
  r = await post('/api/entry/preview', { repo: algebra, name: 'keep' });
  assert.equal(r.data.exists, true);

  // Documents must exist and stay inside the repository.
  assert.equal((await post('/api/entry/create', { repo: algebra, file: 'missing.tex' })).status, 404);
  assert.equal((await post('/api/entry/preview', { repo: algebra, file: '../x.tex' })).status, 400);
  assert.equal((await post('/api/entry/preview', { repo: path.join(papers, 'plain') })).data.reason, 'not-repo');

  const write = (name, text) => { const f = path.join(algebra, name); fs.writeFileSync(f, text); return f; };
  assert.equal((await get('/api/entry/resolve', { path: write('bad1.webaitex', '{"open":"main.tex"}') })).data.reason, 'open-without-repository');
  assert.equal((await get('/api/entry/resolve', { path: write('bad2.webaitex', '{"repository":"../nowhere"}') })).data.reason, 'missing');
  assert.equal((await get('/api/entry/resolve', { path: write('bad3.webaitex', '{"repository":"../../plain"}') })).data.reason, 'not-repo');
  // A valid repository with a missing or outside document still opens the repository.
  r = await get('/api/entry/resolve', { path: write('doc1.webaitex', '{"repository":".","open":"gone.tex"}') });
  assert.deepEqual([r.status, r.data.repo, r.data.fileStatus], [200, algebra, 'missing']);
  r = await get('/api/entry/resolve', { path: write('doc2.webaitex', '{"repository":".","open":"../Algebra/../../x.tex"}') });
  assert.deepEqual([r.status, r.data.repo, r.data.fileStatus], [200, algebra, 'outside']);
  assert.equal((await get('/api/entry/resolve', { path: path.join(algebra, 'none.webaitex') })).status, 404);
});

test('a path relative to a paired root resolves there, whatever the starting directory', async () => {
  let r = await get('/api/fs/root');
  assert.equal(r.data.root, path.join(tmp, 'elsewhere'));
  r = await get('/api/fs/resolve', { repo: 'Math/Algebra', base: papers, file: 'main.tex' });
  assert.deepEqual([r.status, r.data.repo, r.data.file, r.data.fileStatus], [200, algebra, 'main.tex', 'ok']);
  r = await get('/api/fs/resolve', { repo: '.', base: path.join(papers, 'Math') });
  assert.equal(r.data.repo, path.join(papers, 'Math'));
  r = await get('/api/fs/resolve', { repo: '../elsewhere', base: papers });
  assert.deepEqual([r.status, r.data.reason], [400, 'outside-base']);
  r = await get('/api/fs/resolve', { repo: 'Math/Geometry', base: papers });
  assert.deepEqual([r.status, r.data.reason, r.data.path], [404, 'missing', path.join(papers, 'Math', 'Geometry')]);
  r = await get('/api/fs/resolve', { repo: 'Math/Algebra', base: 'relative' });
  assert.equal(r.status, 400);
});

test('folder checks and the recent list', async () => {
  let r = await get('/api/fs/dir-info', { path: path.join(algebra) });
  assert.deepEqual([r.data.isRepo, r.data.repoRoot, r.data.writable], [true, algebra, true]);
  fs.mkdirSync(path.join(algebra, 'figures'), { recursive: true });
  r = await get('/api/fs/dir-info', { path: path.join(algebra, 'figures') });
  assert.deepEqual([r.data.isRepo, r.data.repoRoot], [false, algebra]);
  r = await get('/api/fs/dir-info', { path: path.join(papers, 'plain') });
  assert.equal(r.data.repoRoot, null);
  assert.equal((await get('/api/fs/dir-info', { path: path.join(papers, 'nope') })).data.reason, 'missing');
  // The desktop app's open, one step for the kind it says: This computer, a native path inside the root;
  // Another server, an entry relative to the local root (a folder goes to the repository browser).
  const inRoot = path.join(tmp, 'elsewhere', 'Thesis');
  git(inRoot);
  r = await post('/api/desktop/resolve', { native: inRoot, kind: 'local' });
  assert.deepEqual([r.data.ok, r.data.kind, r.data.path, r.data.via], [true, 'folder', inRoot, 'native']);
  r = await post('/api/desktop/resolve', { native: '/Users/mei/Sync/Thesis', rel: 'Thesis', kind: 'local' });
  assert.deepEqual([r.data.ok, r.data.reason], [false, 'not-found'], 'This computer: no relative path');
  r = await post('/api/desktop/resolve', { native: '/Users/mei/Sync/Thesis', rel: 'Thesis', kind: 'remote' });
  assert.deepEqual([r.data.ok, r.data.reason], [false, 'repository-browser'], 'Another server: a folder goes to the repository browser');
  r = await post('/api/desktop/resolve', { native: algebra, kind: 'local' });
  assert.deepEqual([r.data.ok, r.data.reason, r.data.root], [false, 'not-found', path.join(tmp, 'elsewhere')], 'outside the root');
  r = await post('/api/desktop/resolve', { native: '/Users/mei/Sync/Thesis/x.webaitex', rel: null, isEntry: true, entry: '{"repository":"."}', kind: 'remote' });
  assert.deepEqual([r.data.ok, r.data.reason], [false, 'no-local-root']);
  r = await post('/api/desktop/resolve', { native: '/Users/mei/Sync/Thesis/x.webaitex', rel: 'Thesis/x.webaitex', isEntry: true, entry: '{"repository":".","open":"main.tex"}', kind: 'remote' });
  assert.deepEqual([r.data.ok, r.data.kind, r.data.repo, r.data.open], [true, 'entry', inRoot, 'main.tex'], 'an entry not on the server: the sent content');

  await post('/api/repo/open', { repo: algebra });
  await post('/api/repo/open', { repo: path.join(papers, 'Math') });
  r = await get('/api/fs/recent');
  assert.deepEqual(r.data.recent, [path.join(papers, 'Math'), algebra]);
  r = await post('/api/fs/recent/remove', { path: algebra });
  assert.deepEqual(r.data.recent, [path.join(papers, 'Math')]);
  r = await post('/api/fs/recent/clear');
  assert.deepEqual((await get('/api/fs/recent')).data.recent, []);
});
