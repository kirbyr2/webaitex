// The desktop app's opens, resolved by the server (server/desktopresolve.js):
// the native path inside the root, else the path relative to the local root,
// else an error; Windows paths in WSL; entries from the server's own copy,
// else the content the app sent. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveDesktopOpen, serverPathOf, windowsToWsl } from '../server/desktopresolve.js';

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

test('a native path inside the root is used as it is', () => {
  const r = resolveDesktopOpen({ native: '/home/mei/papers/Thesis' }, opts());
  assert.deepEqual(r, { kind: 'folder', path: '/home/mei/papers/Thesis', via: 'native' });
});

test('else the path relative to the local root, under the server root', () => {
  const r = resolveDesktopOpen({ native: '/Users/mei/Sync/Math/Algebra', rel: 'Math/Algebra' }, opts());
  assert.deepEqual(r, { kind: 'folder', path: '/home/mei/papers/Math/Algebra', via: 'relative' });
  // A native path that exists but lies outside the root is not used.
  assert.equal(resolveDesktopOpen({ native: '/srv/other' }, opts()).error.reason, 'not-found');
  // A relative path can't climb out of the root.
  assert.equal(resolveDesktopOpen({ native: '/x', rel: '../../srv/other' }, opts()).error.reason, 'not-found');
});

test('else an error that names the folder and the root', () => {
  const r = resolveDesktopOpen({ native: '/Users/mei/Desktop/new', rel: null }, opts());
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
  const sent = resolveDesktopOpen({ native: '/Users/mei/Sync/Math/Algebra/a.webaitex', rel: 'Math/Algebra/a.webaitex', isEntry: true, entry: '{"repository":"..","open":"Algebra/x.tex"}' }, opts());
  assert.deepEqual(sent, { kind: 'entry', repo: '/home/mei/papers/Math', open: 'Algebra/x.tex', via: 'relative', entryPath: '/home/mei/papers/Math/Algebra/a.webaitex' });
  const bad = resolveDesktopOpen({ native: '/Users/mei/Sync/Math/b.webaitex', rel: 'Math/b.webaitex', isEntry: true, entry: '{"open":"x.tex"}' }, opts());
  assert.equal(bad.error.reason, 'open-without-repository');
});
