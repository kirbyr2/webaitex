// The desktop app's opens, resolved by the server (server/desktopresolve.js),
// one step for the kind the app says: This computer, the native path inside
// the root; Another server, an entry by its path relative to the local root
// (a folder goes to the repository browser). Windows paths in WSL; entries
// from the server's own copy, else the content the app sent. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDesktopOpen, serverPathOf, windowsToWsl, REPOSITORY_BROWSER_MESSAGE, NO_LOCAL_ROOT_MESSAGE } from '../server/desktopresolve.js';

/** A file system of { path: 'dir' | text }. */
function fakeFs(tree) {
  const stat = (p) => {
    if (!(p in tree)) { const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e; }
    const dir = tree[p] === 'dir';
    return { isDirectory: () => dir, isFile: () => !dir, size: dir ? 0 : tree[p].length };
  };
  const read = (p) => { if (typeof tree[p] !== 'string' || tree[p] === 'dir') throw new Error('EISDIR'); return tree[p]; };
  return { stat, read };
}

const tree = {
  '/home/mei/papers': 'dir',
  '/home/mei/papers/Thesis': 'dir',
  '/home/mei/papers/Thesis/main.webaitex': '{"repository":".","open":"main.tex"}',
  '/home/mei/papers/Math': 'dir',
  '/home/mei/papers/Math/Algebra': 'dir',
  '/srv/other': 'dir',
};
const opts = (o = {}) => ({ root: '/home/mei/papers', wsl: null, ...fakeFs(tree), ...o });

test('This computer: a native path inside the root is used as it is; the relative path is never tried', () => {
  const r = resolveDesktopOpen({ native: '/home/mei/papers/Thesis', kind: 'local' }, opts());
  assert.deepEqual(r, { kind: 'folder', path: '/home/mei/papers/Thesis', via: 'native' });
  assert.deepEqual(resolveDesktopOpen({ native: '/home/mei/papers/Thesis' }, opts()).path, '/home/mei/papers/Thesis', 'local is the default');
  const rel = resolveDesktopOpen({ native: '/Users/mei/Sync/Math/Algebra', rel: 'Math/Algebra', kind: 'local' }, opts());
  assert.equal(rel.error.reason, 'not-found');
  // A native path that exists but lies outside the root is not used.
  assert.equal(resolveDesktopOpen({ native: '/srv/other', kind: 'local' }, opts()).error.reason, 'not-found');
});

test('Another server: a folder goes to the repository browser, even one the server sees by its native path', () => {
  for (const req of [{ native: '/home/mei/papers/Thesis' }, { native: '/Users/mei/Sync/Math/Algebra', rel: 'Math/Algebra' }]) {
    const r = resolveDesktopOpen({ ...req, kind: 'remote' }, opts());
    assert.equal(r.error.reason, 'repository-browser');
    assert.equal(r.error.message, REPOSITORY_BROWSER_MESSAGE);
  }
});

test('Another server: an entry by its path relative to the local root; none, or outside it, is the links error', () => {
  const sent = resolveDesktopOpen({ native: '/Users/mei/Sync/Math/Algebra/a.webaitex', rel: 'Math/Algebra/a.webaitex', isEntry: true, entry: '{"repository":"..","open":"Algebra/x.tex"}', kind: 'remote' }, opts());
  assert.deepEqual(sent, { kind: 'entry', repo: '/home/mei/papers/Math', open: 'Algebra/x.tex', via: 'relative', entryPath: '/home/mei/papers/Math/Algebra/a.webaitex' });
  // The native path is not tried, even inside the root.
  const native = resolveDesktopOpen({ native: '/home/mei/papers/Thesis/main.webaitex', rel: null, isEntry: true, entry: '{}', kind: 'remote' }, opts());
  assert.equal(native.error.reason, 'no-local-root');
  assert.equal(native.error.message, NO_LOCAL_ROOT_MESSAGE);
  // A relative path can't climb out of the root.
  assert.equal(resolveDesktopOpen({ native: '/x/e.webaitex', rel: '../../srv/other/e.webaitex', isEntry: true, entry: '{}', kind: 'remote' }, opts()).error.reason, 'no-local-root');
  // The same place has no folder on the server: not found.
  assert.equal(resolveDesktopOpen({ native: '/Users/mei/Sync/Gone/e.webaitex', rel: 'Gone/e.webaitex', isEntry: true, entry: '{"repository":"."}', kind: 'remote' }, opts()).error.reason, 'not-found');
});

test('else an error that names the folder and the root', () => {
  const r = resolveDesktopOpen({ native: '/Users/mei/Desktop/new', rel: null, kind: 'local' }, opts());
  assert.equal(r.error.reason, 'not-found');
  assert.equal(r.error.native, '/Users/mei/Desktop/new');
  assert.equal(r.error.root, '/home/mei/papers');
  assert.match(r.error.message, /\/Users\/mei\/Desktop\/new.*\/home\/mei\/papers/);
});

test('Windows paths are translated when the server runs in WSL', () => {
  assert.deepEqual(windowsToWsl('\\\\wsl.localhost\\Ubuntu\\home\\mei\\papers'), { path: '/home/mei/papers', distro: 'Ubuntu' });
  assert.deepEqual(windowsToWsl('C:\\Users\\mei\\Papers'), { path: '/mnt/c/Users/mei/Papers', distro: null });
  assert.equal(serverPathOf('\\\\wsl$\\Ubuntu\\home\\mei\\papers\\Thesis', { wsl: 'Ubuntu' }), '/home/mei/papers/Thesis');
  assert.equal(serverPathOf('\\\\wsl$\\Debian\\home\\mei', { wsl: 'Ubuntu' }), null, 'another distribution');
  assert.equal(serverPathOf('C:\\Users\\mei', { wsl: null }), null, 'not in WSL: a Windows path is nothing here');
  const r = resolveDesktopOpen({ native: '\\\\wsl.localhost\\Ubuntu\\home\\mei\\papers\\Thesis' }, opts({ wsl: 'Ubuntu' }));
  assert.deepEqual(r, { kind: 'folder', path: '/home/mei/papers/Thesis', via: 'native' });
});

test('an entry is read from the server\'s copy, else from the sent content', () => {
  const own = resolveDesktopOpen({ native: '/home/mei/papers/Thesis/main.webaitex', isEntry: true, entry: '{"repository":"..","open":"other.tex"}' }, opts());
  assert.deepEqual(own, { kind: 'entry', repo: '/home/mei/papers/Thesis', open: 'main.tex', via: 'native', entryPath: '/home/mei/papers/Thesis/main.webaitex' });
  const synced = resolveDesktopOpen({ native: '/Users/mei/Sync/Thesis/main.webaitex', rel: 'Thesis/main.webaitex', isEntry: true, entry: '{"repository":"..","open":"other.tex"}', kind: 'remote' }, opts());
  assert.equal(synced.open, 'main.tex', 'the server\'s own copy wins');
  const bad = resolveDesktopOpen({ native: '/Users/mei/Sync/Math/b.webaitex', rel: 'Math/b.webaitex', isEntry: true, entry: '{"open":"x.tex"}', kind: 'remote' }, opts());
  assert.equal(bad.error.reason, 'open-without-repository');
});
