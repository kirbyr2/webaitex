// The targets of file links in the chat (shared/fileref.js, update37).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFileRef, repoRelative, compactLabel, shortName, plainLinks } from '../shared/fileref.js';
import { saidIn } from '../web/voicetitle.js';
import { formatLocation, noteSource } from '../shared/message.js';

const { renderMarkdown } = await import('../web/markdown.js');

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

test('a link whose label is the path with its line or page shows the file name; the whole link is copied and quoted (update37)', () => {
  assert.equal(compactLabel('update38.zh.md:214-218', 'update38.zh.md:214-218'), 'update38.zh.md');
  assert.equal(compactLabel('!!!new-block.tex:658', '!!!new-block.tex:658'), '!!!new-block.tex');
  assert.equal(compactLabel('a/b/引言 二.tex:3', 'a/b/引言 二.tex:3'), '引言 二.tex');
  assert.equal(compactLabel('out/paper.pdf#page=12', 'out/paper.pdf#page=12'), 'paper.pdf');
  assert.equal(compactLabel('main.tex:12', '/abs/repo/main.tex#L12'), 'main.tex');
  assert.equal(compactLabel('frequency-localized-energy-estimate.tex:4', 'x/frequency-localized-energy-estimate.tex:4'), shortName('frequency-localized-energy-estimate.tex'));
  for (const [label, target] of [['the proof', 'main.tex:3'], ['main.tex', 'main.tex:3'], ['docs/guide.md', 'docs/guide.md'], ['other.tex:3', 'main.tex:3'], ['main.tex:3', 'https://x.org/main.tex:3']]) assert.equal(compactLabel(label, target), null, label);
  const s = shortName('frequency-localized-energy-estimate.tex');
  assert.match(s, /^frequency.*….*estimate\.tex$/);
  assert.ok(s.length <= 28);
  assert.equal(shortName('short.tex'), 'short.tex');
  assert.match(shortName('这是一个非常非常长的中文文件名字用于测试.tex'), /^这是.*….*测试\.tex$/);

  const html = renderMarkdown('[main.tex:214-218](<a/main.tex:214-218>) · [paper.pdf#page=12](<a/paper.pdf#page=12>) and [`b/x y.tex:7`](<b/x y.tex:7>) and [see here](a/main.tex:3) and [!!!n.tex:658](<!!!n.tex:658>)');
  assert.equal(html.replace(/<[^>]+>/g, ''), 'main.tex · paper.pdf and x y.tex and see here and !!!n.tex');
  assert.match(html, /data-file-ref="a\/main\.tex:214-218" data-tex="\[main\.tex:214-218\]\(&lt;a\/main\.tex:214-218&gt;\)" aria-label="main\.tex:214-218"/);
  assert.match(html, /data-tex="\[`b\/x y\.tex:7`\]\(&lt;b\/x y\.tex:7&gt;\)"[^>]*><code>x y\.tex<\/code>/);

  // The first line as sent, read back; one plain line of it for titles and notifications.
  const both = formatLocation({ source: { file: 'd/!!!引 言.tex', startLine: 2, endLine: 9 }, pdfPath: 'd/out.pdf', page: 12 });
  assert.equal(both, '[!!!引 言.tex:2-9](<d/!!!引 言.tex:2-9>) · [out.pdf#page=12](<d/out.pdf#page=12>)', 'the names in the labels, the paths once');
  assert.deepEqual(noteSource(both), { file: 'd/!!!引 言.tex', start: 2, end: 9, pdf: 'd/out.pdf' });
  assert.equal(formatLocation({ pdfPath: 'paper.pdf', page: 12 }), '[paper.pdf#page=12](<paper.pdf#page=12>)');
  // Over a page break (update40): both pages, the link goes to the first.
  for (const over of [{ rects: [{ page: 12 }, { page: 13 }] }, { parts: [{ page: 12 }, { page: 13 }] }]) assert.equal(formatLocation({ pdfPath: 'out/paper.pdf', page: 12, ...over }), '[paper.pdf#page=12-13](<out/paper.pdf#page=12>)');
  assert.deepEqual([parseFileRef('x.pdf#page=3-4').page, parseFileRef('x.pdf#page=3').page], [3, 3]);
  assert.equal(formatLocation({ source: { file: 'a[1].md', startLine: 3 } }), '[a\\[1\\].md:3](<a[1].md:3>)');
  assert.equal(noteSource('see [main.tex:3](<main.tex:3>)'), null);
  assert.equal(noteSource('[the site](https://x.org)'), null);
  assert.equal(plainLinks(`${both} > Why`), '!!!引 言.tex · out.pdf > Why');
  assert.equal(plainLinks('[d/main.tex:2-9](<d/mai'), 'main.tex');
  // A conversation named after its first message, before the server's list has its title (update46).
  assert.equal(saidIn({ text: '[main.tex:2-9](<d/main.tex:2-9>)\n> x\n\nWhy?' }), 'main.tex\n> x\n\nWhy?');
});
