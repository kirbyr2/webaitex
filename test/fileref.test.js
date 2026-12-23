// The targets of file links in the chat (shared/fileref.js, update37).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFileRef, repoRelative } from '../shared/fileref.js';

const ref = (s) => { const r = parseFileRef(s); return r && Object.fromEntries(Object.entries(r).filter(([, v]) => v != null)); };

test('paths, lines, ranges, pages and anchors', () => {
  assert.deepEqual(ref('dir/a.tex:12'), { path: 'dir/a.tex', line: 12 });
  assert.deepEqual(ref('a.tex:12-15'), { path: 'a.tex', line: 12, endLine: 15 });
  assert.deepEqual(ref('/abs/b.md#L5-L9'), { path: '/abs/b.md', line: 5, endLine: 9 });
  assert.deepEqual(ref('b.md#L5C2-L9C1'), { path: 'b.md', line: 5, endLine: 9 });
  assert.deepEqual(ref('x.pdf#page=11'), { path: 'x.pdf', page: 11 });
  assert.deepEqual(ref('c.html#intro'), { path: 'c.html', anchor: 'intro' });
  assert.deepEqual(ref('!!!new-block.tex:658'), { path: '!!!new-block.tex', line: 658 });
  assert.deepEqual(ref('my%20file.md'), { path: 'my file.md' });
});

test('file URIs of this server are paths (Antigravity); of other hosts, and other schemes, nothing', () => {
  assert.deepEqual(ref('file:///repo/web/api.js'), { path: '/repo/web/api.js' });
  assert.deepEqual(ref('file:///repo/update.md#L56-L128'), { path: '/repo/update.md', line: 56, endLine: 128 });
  assert.deepEqual(ref('file://localhost/repo/a%20b%23.js#L3'), { path: '/repo/a b#.js', line: 3 });
  assert.deepEqual(ref('file:/repo/a.js:7'), { path: '/repo/a.js', line: 7 });
  for (const s of ['file://evil.example/repo/a.js', 'file://wsl.localhost/Ubuntu/a.js', 'file:a.js', 'https://x.org/a.js', 'javascript:alert(1)', 'mailto:a@b', '']) assert.equal(parseFileRef(s), null, s);
});

test('only files of the repository', () => {
  assert.equal(repoRelative('/repo/web/api.js', '/repo'), 'web/api.js');
  assert.equal(repoRelative('../b.js', '/repo', '/repo/sub'), 'b.js');
  assert.equal(repoRelative(parseFileRef('file:///repo/%2e%2e/etc/passwd').path, '/repo'), null);
  assert.equal(repoRelative('/repository/a.js', '/repo'), null);
});
