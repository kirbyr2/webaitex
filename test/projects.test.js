// The projects of the repository browser on the server (update46): what is
// listed and with what, the two times, tags, what opening a folder opens,
// Make WebAiTeX Project, the reset, Git's exclude file and the filter files.
// The table itself: projectsview.test.js.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import './fixtures/pageaddress.mjs';
import { startWorkbench, skip, paperSkip, sleep } from './fixtures/workbench.mjs';
import { busy } from './fixtures/projects.mjs';
import { filterText, parseFilter, pickProjects } from '../shared/projectfilter.js';

const { readRoot, writeRoot, visitRoot } = createRequire(import.meta.url)('../electron/src/shared/serverroot.js');
const PAPER = '\\documentclass{article}\n\\begin{document}\nHi.\n\\end{document}\n';
const T = { skip, timeout: 120000 };
let wb;
let root;
before(async () => { if (!skip) { wb = await startWorkbench({ files: { 'a.md': '# A\n' } }); root = path.join(wb.tmp, 'root'); fs.mkdirSync(root); await wb.put('/api/settings', { fileBrowserRoot: root }); } });
after(async () => { if (wb) await wb.close(); });

const git = (dir, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'protocol.file.allow=always', ...a], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const put = (dir, files) => { for (const [f, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), text); } };
const folder = (rel, files = {}) => { const d = path.join(root, rel); fs.mkdirSync(d, { recursive: true }); put(d, files); return d; };
const repo = (rel, files = {}) => { const d = folder(rel, files); git(d, 'init', '-q'); return d; };
const commit = (d) => { git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'x', '--allow-empty'); };
const open = (d) => wb.post('/api/repo/open', { repo: d });
const list = async (dir = root) => (await wb.get('/api/projects', { path: dir })).projects;
const rels = async (dir = root) => (await list(dir)).map((p) => path.relative(dir, p.path));
const one = async (d, dir = root) => (await list(dir)).find((p) => p.path === d);
/** A request that may fail: [status, the answer]. */
const ask = async (method, url, body) => { const r = await fetch(`${wb.base}${url}`, { method, headers: { 'Content-Type': 'application/json', Origin: wb.base }, ...(body ? { body: JSON.stringify(body) } : {}) }); return [r.status, await r.json().catch(() => null)]; };
const clear = () => { for (const f of fs.readdirSync(root)) fs.rmSync(path.join(root, f), { recursive: true, force: true }); };
const local = (d, ...p) => path.join(d, '.webaitex-local', ...p);
/** Every file below a folder with its contents and time; without the .webaitex-local/ folders and Git's own. */
function snapshot(dir, own = false) {
  const out = {};
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (!own && ['.webaitex-local', '.git'].includes(e.name)) continue; if (e.isDirectory()) walk(p); else if (e.isFile()) out[path.relative(dir, p)] = `${fs.statSync(p).mtimeMs} ${crypto.createHash('sha1').update(fs.readFileSync(p)).digest('hex')}`; } };
  walk(dir);
  return out;
}

test('what is listed: the folders with a .webaitex-local/, at any depth and inside each other; not below hidden folders, node_modules and links', T, async () => {
  clear();
  const opened = repo('papers/opened', { 'main.tex': PAPER });
  await open(opened);
  repo('papers/not opened', { 'main.tex': PAPER });
  const made = folder('plain', { 'x.md': '# X\n' });
  folder('a paper without Git', { 'main.tex': PAPER });
  const deep = repo('a/b/c/d/e/deep', { 'x.js': '1' });
  const inside = folder('papers/opened/talk', { 'talk.md': '# T\n' });
  const hidden = folder('.hidden/p');
  const module = folder('code/node_modules/p');
  const elsewhere = path.join(wb.tmp, 'elsewhere', 'linked');
  fs.mkdirSync(local(elsewhere), { recursive: true });
  fs.symlinkSync(path.dirname(elsewhere), path.join(root, 'link'));
  for (const d of [hidden, module]) fs.mkdirSync(local(d));
  fs.writeFileSync(path.join(folder('a file'), '.webaitex-local'), 'not a folder');
  assert.deepEqual((await wb.post('/api/projects/make', { paths: [made, deep, inside] })).made, [made, deep, inside]);
  assert.deepEqual(await rels(), ['a/b/c/d/e/deep', 'papers/opened', 'papers/opened/talk', 'plain']);
  const p = Object.fromEntries((await list()).map((x) => [x.name, x]));
  assert.deepEqual([p.deep.location, p.opened.location, p.talk.location, p.plain.location], ['a/b/c/d/e', 'papers', 'papers/opened', ''], 'the folders above it');
  assert.deepEqual([p.deep.type, p.opened.type, p.talk.type, p.plain.type], ['code', 'paper', 'notes', 'notes']);
  assert.deepEqual([p.deep.isRepo, p.opened.isRepo, p.talk.isRepo, p.plain.isRepo], [true, true, false, false]);
  // Below another folder: from there; the folder itself is not in its own list.
  assert.deepEqual(await rels(path.join(root, 'papers')), ['opened', 'opened/talk']);
  assert.deepEqual(await rels(opened), ['talk']);
  assert.equal((await one(inside, path.join(root, 'papers'))).location, 'opened');
  // Opened from outside the list's folder, the linked one is a project there.
  assert.deepEqual(await rels(path.join(wb.tmp, 'elsewhere')), ['linked']);
  // Deleting the folder by hand takes it off the list until it is opened again.
  fs.rmSync(local(opened), { recursive: true });
  assert.ok(!(await rels()).includes('papers/opened'));
  await open(opened);
  assert.ok((await rels()).includes('papers/opened'));
});

test('looking changes no file, saves no type, and is at hand again at once; a folder that is not there or can’t be read says which', T, async () => {
  clear();
  const dirs = [folder('one', { 'a.md': '#' }), repo('two', { 'main.tex': PAPER }), repo('three')];
  await wb.post('/api/projects/make', { paths: dirs });
  const was = snapshot(root, true);
  assert.equal((await wb.get('/api/projects', { path: path.join(root, 'two'), last: 1 })).projects, null, 'never looked at');
  const types = Object.fromEntries((await list()).map((p) => [p.name, p.type]));
  assert.deepEqual(types, { one: 'notes', two: 'paper', three: 'code' });
  await list();
  assert.deepEqual(snapshot(root, true), was);
  assert.deepEqual((await wb.get('/api/projects', { path: root, last: 1 })).projects.map((p) => p.name), ['one', 'three', 'two']);
  assert.equal((await ask('GET', `/api/projects?path=${root}/none`))[0], 404);
  if (process.getuid() !== 0) {
    const shut = folder('shut/inner');
    fs.chmodSync(path.dirname(shut), 0);
    try {
      const r = await wb.get('/api/projects', { path: root });
      assert.deepEqual([r.unreadable, r.projects.length], [[path.dirname(shut)], 3], 'the rest is listed');
      const [status, e] = await ask('GET', `/api/projects?path=${path.dirname(shut)}`);
      assert.deepEqual([status, e.reason, e.path], [403, 'no-access', path.dirname(shut)]);
    } finally { fs.chmodSync(path.dirname(shut), 0o755); }
  }
});

test('Make WebAiTeX Project: one that is already stays as it is; no repository is made and no file is touched', T, async () => {
  clear();
  const old = repo('old', { 'a.md': '# A\n' });
  await open(old);
  await wb.post('/api/projects/tags', { paths: [old], add: ['kept'] });
  await wb.put('/api/repo/type', { repo: old, type: 'code' });
  await wb.post('/api/repo/workspace/patch', { repo: old, patch: { tabs: [{ id: 'x', path: 'a.md' }] } });
  const fresh = [folder('new 1', { 'a.md': '#' }), repo('new 2', { 'main.tex': PAPER })];
  const [files, own] = [snapshot(root), snapshot(local(old))];
  assert.deepEqual((await wb.post('/api/projects/make', { paths: [old, ...fresh] })).made, fresh);
  assert.deepEqual(snapshot(root), files);
  assert.deepEqual(snapshot(local(old)), own);
  assert.ok(!fs.existsSync(path.join(fresh[0], '.git')));
  assert.deepEqual(fs.readdirSync(local(fresh[0])), ['.gitignore'].filter((f) => fs.existsSync(local(fresh[0], f))));
  const p = await one(old);
  assert.deepEqual([p.tags, p.type], [['kept'], 'code']);
  assert.deepEqual((await wb.post('/api/projects/make', { paths: [old, ...fresh] })).made, []);
  assert.equal((await ask('POST', '/api/projects/make', { paths: [path.join(root, 'none')] }))[0], 404);
});

test('tags: for one and for several, kept with each project through a restart; no file of theirs changes', T, async () => {
  clear();
  const [a, b, c] = [repo('a', { 'a.md': '# A\n' }), folder('b', { 'b.md': '# B\n' }), repo('c')];
  await wb.post('/api/projects/make', { paths: [a, b, c] });
  for (const d of [a, c]) commit(d);
  const was = snapshot(root);
  await wb.post('/api/projects/tags', { paths: [a], add: ['analysis', ' capacity  theory '] });
  await wb.post('/api/projects/tags', { paths: [a], remove: ['analysis'] });
  const r = await wb.post('/api/projects/tags', { paths: [a, b, c], add: ['shared', 'Capacity Theory'] });
  assert.deepEqual(r.changed.map((x) => x.tags), [['capacity theory', 'shared'], ['shared', 'Capacity Theory'], ['shared', 'Capacity Theory']], 'the same tag in other capitals is there already');
  const tags = async () => Object.fromEntries((await list()).map((p) => [p.name, p.tags]));
  await wb.post('/api/projects/tags', { paths: [b, c], remove: ['shared'] });
  const expected = { a: ['capacity theory', 'shared'], b: ['Capacity Theory'], c: ['Capacity Theory'] };
  assert.deepEqual(await tags(), expected);
  assert.deepEqual((await wb.get('/api/repo/project', { repo: a })).tags, expected.a);
  await wb.restart();
  assert.deepEqual(await tags(), expected);
  assert.deepEqual(snapshot(root), was);
  for (const d of [a, c]) assert.equal(git(d, 'status', '--porcelain'), '');
  assert.equal((await ask('POST', '/api/projects/tags', { paths: [folder('none')], add: ['x'] }))[0], 404, 'not a project');
});

test('Changed is the newest source, subfolders included: not a PDF, what a build writes or what Git ignores; opening changes only Last opened', T, async () => {
  clear();
  const d = repo('paper', { 'main.tex': PAPER, 'chapters/one.tex': 'One.\n', '.gitignore': 'notes/private/\n' });
  await open(d);
  const old = new Date(Date.now() - 50 * 86400000);
  for (const f of ['main.tex', 'chapters/one.tex', '.gitignore']) fs.utimesSync(path.join(d, f), old, old);
  const changed = async () => (await one(d)).changed;
  const at = await changed();
  assert.ok(Math.abs(at - old.getTime()) < 2000, new Date(at).toISOString());
  put(d, { 'main.pdf': '%PDF-1.5', 'main.aux': 'x', 'main.synctex.gz': 'x', 'main.fdb_latexmk': 'x', 'chapters/one.aux': 'x', 'main.run.xml': 'x', 'figures/plot.pdf': '%PDF', 'notes/private/x.tex': 'x', '.DS_Store': 'x', '.webaitex-local/explain/p.html': 'x' });
  if (!paperSkip) {
    await wb.post('/api/paper/open', { repo: d, file: 'main.tex' });
    await wb.post('/api/paper/build', { repo: d, root: 'main.tex' });
    await wb.until(async () => { const s = (await wb.get('/api/paper/status', { repo: d, root: 'main.tex' })).status; return s.state !== 'building' && !s.pending && s.finishedAt; }, 60000, 'the build');
  }
  assert.equal(await changed(), at, 'not by a build');
  put(d, { 'chapters/one.tex': 'Two.\n' });
  assert.ok(await changed() > Date.now() - 60000, 'a chapter in a subfolder');
  // A folder without Git.
  const plain = folder('plain', { 'sub/x.md': '#', 'sub/x.pdf': '%PDF' });
  await wb.post('/api/projects/make', { paths: [plain] });
  fs.utimesSync(path.join(plain, 'sub/x.md'), old, old);
  assert.equal(Math.round((await one(plain)).changed / 1000), Math.round(old.getTime() / 1000));
  // Nothing in it: no time at all.
  const empty = folder('empty');
  await wb.post('/api/projects/make', { paths: [empty] });
  assert.deepEqual([(await one(empty)).changed, (await one(empty)).opened], [null, null]);
  // Opening.
  const before1 = await one(d);
  await sleep(20);
  await open(d);
  const after1 = await one(d);
  assert.equal(after1.changed, before1.changed);
  assert.ok(after1.opened > before1.opened);
});

test('25 projects opened one after another each keep their time; those never opened come last; one in a larger repository has its own', T, async () => {
  clear();
  const dirs = Array.from({ length: 25 }, (_, i) => repo(`p${i}`, { 'a.md': '#' }));
  const never = repo('never');
  await wb.post('/api/projects/make', { paths: [never] });
  for (const d of dirs) { await open(d); await sleep(3); }
  const order = async (dir) => pickProjects(await list(), { sort: [['opened', dir]] }).map((p) => p.name);
  const names = dirs.map((_, i) => `p${i}`);
  assert.deepEqual(await order('asc'), [...names, 'never']);
  assert.deepEqual(await order('desc'), [...names.reverse(), 'never']);
  // (Recently opened has only the last twenty, as before.)
  assert.equal((await wb.get('/api/fs/list', { path: root })).recent.length, 20);
  const sub = path.join(dirs[3], 'talk');
  put(sub, { 'x.md': '#' });
  await wb.post('/api/projects/make', { paths: [sub] });
  const big = (await one(dirs[3])).opened;
  assert.equal((await one(sub)).opened, null);
  assert.deepEqual(await wb.post('/api/projects/open', { path: sub }), { kind: 'inside', repo: dirs[3], dir: 'talk' });
  assert.ok((await one(sub)).opened > big);
  assert.equal((await one(dirs[3])).opened, big, 'its repository only when that is opened');
  // A folder an agent works in.
  const plain = folder('plain', { 'x.md': '#' });
  await wb.post('/api/projects/make', { paths: [plain] });
  await wb.post('/api/fs/agent-workspace', { path: plain });
  assert.ok((await one(plain)).opened > big);
});

test('opening: Git decides. A repository, a worktree and a submodule open; a folder in a larger one opens that; an ordinary one and one with an empty .git ask', T, async () => {
  clear();
  const main = repo('main', { 'a.md': '#', 'sub/deep/x.md': '#' });
  commit(main);
  git(main, 'worktree', 'add', '-q', path.join(root, 'tree'));
  const lib = repo('lib', { 'l.md': '#' });
  commit(lib);
  git(main, 'submodule', '--quiet', 'add', lib, 'module');
  const plain = folder('plain');
  const empty = folder('empty git/.git');
  const broken = folder('broken git', { '.git': 'gitdir: /nowhere\n' });
  const nested = folder('main/sub/hollow/.git'); // an empty .git inside a repository
  const kind = (d) => wb.post('/api/projects/open', { path: d });
  const all = [main, path.join(root, 'tree'), path.join(main, 'module')];
  for (const d of all) assert.deepEqual(await kind(d), { kind: 'repo', path: d });
  assert.deepEqual(await kind(path.join(main, 'sub/deep')), { kind: 'inside', repo: main, dir: 'sub/deep' });
  assert.deepEqual(await kind(path.join(main, 'module')), { kind: 'repo', path: path.join(main, 'module') });
  assert.deepEqual(await kind(path.dirname(nested)), { kind: 'inside', repo: main, dir: 'sub/hollow' });
  for (const d of [plain, path.dirname(empty), broken]) assert.deepEqual(await kind(d), { kind: 'folder', path: d, writable: true });
  assert.deepEqual(fs.readdirSync(plain), [], 'asking changes nothing');
  // By a link the folder keeps the name it was opened with.
  fs.symlinkSync(main, path.join(root, 'by link'));
  assert.deepEqual(await kind(path.join(root, 'by link')), { kind: 'repo', path: path.join(root, 'by link') });
  assert.deepEqual(await kind(path.join(root, 'by link/sub/deep')), { kind: 'inside', repo: path.join(root, 'by link'), dir: 'sub/deep' });
  assert.equal((await ask('POST', '/api/projects/open', { path: path.join(root, 'none') }))[0], 404);
  // Initializing a folder with an empty .git really makes a repository.
  await wb.post('/api/fs/git-init', { path: path.dirname(empty), type: 'notes' });
  assert.deepEqual(await kind(path.dirname(empty)), { kind: 'repo', path: path.dirname(empty) });
});

test('.webaitex-local/ never shows in Git: in a repository, a worktree, a submodule and a folder of a larger repository; .gitignore is not touched', T, async () => {
  clear();
  const main = repo('main', { 'a.md': '#', 'sub/deep/x.md': '#', '.gitignore': '*.aux\n' });
  commit(main);
  const tree = path.join(root, 'tree');
  git(main, 'worktree', 'add', '-q', tree);
  const lib = repo('lib', { 'l.md': '#' });
  commit(lib);
  git(main, 'submodule', '--quiet', 'add', lib, 'module');
  commit(main);
  const module = path.join(main, 'module');
  const inWorktree = path.join(tree, 'sub');
  const deep = path.join(main, 'sub/deep');
  await wb.post('/api/projects/make', { paths: [deep, inWorktree] });
  for (const d of [tree, module, main]) await open(d);
  for (const d of [main, tree, module, deep, inWorktree]) assert.ok(fs.existsSync(local(d)), d);
  for (const d of [main, tree, module]) assert.equal(git(d, 'status', '--porcelain', '--untracked-files=all'), '', d);
  assert.equal(fs.readFileSync(path.join(main, '.gitignore'), 'utf8'), '*.aux\n');
  assert.ok(!fs.existsSync(path.join(module, '.gitignore')) && !fs.existsSync(path.join(deep, '.gitignore')));
  // Once each, however often they are opened.
  for (const d of [tree, main, module]) await open(d);
  assert.equal(fs.readFileSync(path.join(main, '.git/info/exclude'), 'utf8').match(/webaitex-local/g).length, 1);
});

test('the reset empties .webaitex-local/ and keeps the folder: still a project, as if never opened; also one without Git', T, async () => {
  clear();
  const d = repo('r', { 'a.md': '# A\n' });
  const plain = folder('plain', { 'main.tex': PAPER });
  await open(d);
  await wb.post('/api/projects/make', { paths: [plain] });
  await wb.put('/api/repo/type', { repo: d, type: 'code' });
  await wb.post('/api/projects/tags', { paths: [d, plain], add: ['one', 'two'] });
  put(d, { '.webaitex-local/explain/p.html': '<p>', '.webaitex-local/build/x': 'x' });
  const s = await wb.get('/api/repo/state', { repo: d });
  assert.deepEqual([s.exists, s.type, s.tags, s.pages, s.trash], [true, 'code', ['one', 'two'], 1, 0]);
  for (const p of [d, plain]) {
    await wb.post('/api/repo/state/reset', { repo: p });
    assert.deepEqual(fs.readdirSync(local(p)), []);
  }
  const [a, b] = [await one(d), await one(plain)];
  assert.deepEqual([a.tags, a.opened, a.type], [[], null, 'notes'], 'judged by its files again');
  assert.deepEqual([b.tags, b.opened, b.type], [[], null, 'paper']);
  await open(d);
  await wb.until(async () => (await wb.get('/api/repo/project', { repo: d })).type === 'notes' && fs.existsSync(local(d, 'type.json')), 5000, 'its type');
  assert.equal(git(d, 'status', '--porcelain'), '?? a.md\n');
});

test('filter files: saved only when asked, never over another; each lists the projects below its own folder; they take no place of the repositories', T, async () => {
  clear();
  const [a, b] = [repo('math/a', { 'main.tex': PAPER }), repo('math/b', { 'x.md': '#' })];
  await wb.post('/api/projects/make', { paths: [a, b] });
  await wb.post('/api/projects/tags', { paths: [a, b], add: ['exercise'] });
  const dir = path.join(root, 'math');
  assert.deepEqual(fs.readdirSync(dir), ['a', 'b']);
  const papers = { match: 'all', filters: [['type', 'is', 'paper']], sort: [['name', 'asc']] };
  const ex = { match: 'all', filters: [['tags', 'contains', 'exercise']], sort: [['name', 'desc']] };
  const f1 = await wb.post('/api/filter', { dir, name: 'papers', filter: papers });
  const f2 = await wb.post('/api/filter', { dir, name: 'exercises.webaitex', filter: { ...ex, filters: [...ex.filters, ['name', 'contains', '']] } });
  assert.deepEqual([f1.path, f1.name, f1.dir, f2.path], [path.join(dir, 'papers.webaitex'), 'papers', dir, path.join(dir, 'exercises.webaitex')]);
  assert.deepEqual(parseFilter(fs.readFileSync(f2.path, 'utf8')), ex, 'a line that is not filled in is not saved');
  const [status, e] = await ask('POST', '/api/filter', { dir, name: 'papers', filter: ex });
  assert.deepEqual([status, e.reason, e.suggestion], [409, 'exists', 'papers 2']);
  assert.deepEqual(parseFilter(fs.readFileSync(f1.path, 'utf8')), papers);
  for (const name of ['', 'a/b', 'a\\b']) assert.equal((await ask('POST', '/api/filter', { dir, name, filter: ex }))[0], 400, name);
  const shown = async (file) => { const f = await wb.post('/api/filter/open', { path: file }); return pickProjects(await list(f.dir), f).map((p) => p.name); };
  assert.deepEqual([await shown(f1.path), await shown(f2.path)], [['a'], ['b', 'a']]);
  const c = repo('math/c', { 'main.tex': PAPER });
  await wb.post('/api/projects/make', { paths: [c] });
  assert.deepEqual(await shown(f1.path), ['a', 'c'], 'one added later that fits');
  // Moved a folder up: the projects there.
  const d = repo('other/d', { 'main.tex': PAPER });
  await wb.post('/api/projects/make', { paths: [d] });
  fs.renameSync(f1.path, path.join(root, 'papers.webaitex'));
  assert.deepEqual(await shown(path.join(root, 'papers.webaitex')), ['a', 'c', 'd']);
  // In Folders and for the desktop app they are no project entries; those are as before.
  fs.writeFileSync(path.join(dir, 'entry.webaitex'), '{"repository": "a"}');
  const rows = Object.fromEntries((await wb.get('/api/fs/list', { path: dir })).entries.map((x) => [x.name, !!x.isFilter]));
  assert.deepEqual([rows['exercises.webaitex'], rows['entry.webaitex']], [true, false]);
  assert.equal((await ask('POST', '/api/filter/open', { path: path.join(dir, 'entry.webaitex') }))[0], 400);
  assert.equal((await ask('PUT', '/api/filter', { path: path.join(dir, 'entry.webaitex'), filter: ex }))[0], 400, 'Save writes only into a filter file');
  assert.equal(fs.readFileSync(path.join(dir, 'entry.webaitex'), 'utf8'), '{"repository": "a"}');
  const text = fs.readFileSync(f2.path, 'utf8');
  await wb.put('/api/filter', { path: f2.path, filter: papers });
  assert.notEqual(fs.readFileSync(f2.path, 'utf8'), text);
  assert.equal(fs.readFileSync(f2.path, 'utf8'), filterText(papers));
  // Under Recently opened: before the repositories, still there after ten of those, each once; gone when removed or deleted.
  for (let i = 0; i < 10; i += 1) await open(repo(`many/r${i}`));
  const recent = async () => { const l = await wb.get('/api/fs/list', { path: root }); return [l.recentFilters.map((x) => path.basename(x.path)), l.recent.length]; };
  assert.deepEqual((await recent())[0], ['exercises.webaitex', 'papers.webaitex']);
  const n = (await recent())[1];
  for (let i = 0; i < 12; i += 1) await wb.post('/api/filter', { dir: root, name: `f${i}`, filter: ex });
  assert.equal((await recent())[1], n);
  await wb.post('/api/fs/recent/remove', { path: f2.path });
  fs.rmSync(path.join(root, 'f3.webaitex'));
  const left = (await recent())[0];
  assert.ok(!left.includes('exercises.webaitex') && !left.includes('f3.webaitex') && left.includes('papers.webaitex') && left.includes('f11.webaitex'), left.join(' '));
});

test('the root of This computer: chosen in the app’s form it is the value in Settings and where the browser starts, and the other way round', T, async () => {
  const other = path.join(wb.tmp, 'other root');
  fs.mkdirSync(other);
  assert.equal((await readRoot(fetch, wb.base)).root, root);
  assert.deepEqual(await writeRoot(fetch, wb.base, other), { ok: true, root: other });
  await visitRoot(fetch, wb.base);
  const settings = async () => wb.get('/api/settings');
  assert.deepEqual([(await settings()).settings.fileBrowserRoot, (await wb.get('/api/fs/list')).path], [other, other]);
  await wb.put('/api/settings', { fileBrowserRoot: root });
  assert.equal((await readRoot(fetch, wb.base)).root, root);
  const bad = await writeRoot(fetch, wb.base, path.join(other, 'none'));
  assert.ok(!bad.ok && bad.message, JSON.stringify(bad));
  const home = await writeRoot(fetch, wb.base, '');
  assert.deepEqual([home.ok, home.root], [true, (await readRoot(fetch, wb.base)).home]);
  await wb.put('/api/settings', { fileBrowserRoot: root });
});

test('500 projects are listed within three seconds, without holding up anything else', T, async () => {
  clear();
  const dirs = [];
  for (let i = 0; i < 500; i += 1) {
    const d = path.join(root, `g${i % 25}`, `p${i}`);
    put(d, { [i % 3 ? 'notes.md' : 'main.tex']: i % 3 ? '# N\n' : PAPER, 'sub/b.md': '#', '.webaitex-local/project.json': JSON.stringify({ tags: [`t${i % 7}`], opened: i }) });
    dirs.push(d);
  }
  const tpl = path.join(wb.tmp, 'tpl');
  fs.mkdirSync(tpl); git(tpl, 'init', '-q');
  for (const d of dirs) fs.cpSync(path.join(tpl, '.git'), path.join(d, '.git'), { recursive: true });
  const t0 = performance.now();
  const job = list();
  let slowest = 0;
  let done = false;
  job.finally(() => { done = true; });
  while (!done) { const t = performance.now(); await wb.get('/api/fs/root'); slowest = Math.max(slowest, performance.now() - t); await sleep(20); }
  const n = (await job).length;
  const ms = performance.now() - t0;
  assert.equal(n, 500);
  if (process.env.TIMES) console.log(`500 projects: ${Math.round(ms)} ms, the slowest other request ${Math.round(slowest)} ms`);
  assert.ok(ms < 3000 * busy(), `${ms} ms`);
  const t1 = performance.now();
  assert.equal((await wb.get('/api/projects', { path: root, last: 1 })).projects.length, 500);
  assert.ok(performance.now() - t1 < 500);
});
