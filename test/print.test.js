// Print… (⌘P / Ctrl+P): a fixed shortcut, which tabs print and how, and the
// Markdown print frame. Run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const { KEY_REFERENCE, KEY_ACTIONS, keyConflict } = await import('../web/prefs.js');
const { printability, lastBuiltOnly, pdfTarget, markdownPrintDocument, MARKDOWN_PRINT_CSS } = await import('../web/printdoc.js');

test('⌘P is a fixed shortcut with Save and Find, and no action can take it', () => {
  const keys = KEY_REFERENCE.map((r) => r.keys);
  for (const k of ['Mod+F', 'Mod+S', 'Mod+P']) assert.ok(keys.includes(k), k);
  assert.ok(!KEY_ACTIONS.some((a) => a.def === 'Mod+P'));
  const s = { settings: {} };
  for (const a of KEY_ACTIONS.filter((x) => x.editable)) assert.ok(keyConflict(a.id, 'Mod+P', s, []), a.id);
});

test('Print… is enabled for PDF, Markdown and HTML tabs and disabled for others', () => {
  const built = { pdfRel: '_build/main.pdf', version: 3, state: 'idle' };
  assert.deepEqual(printability({ type: 'paper', root: 'main.tex' }, built), { ok: true, kind: 'pdf' });
  assert.equal(printability({ type: 'paper', root: 'main.tex' }, { state: 'building' }).ok, false);
  assert.deepEqual(printability({ type: 'pdf', path: 'a.pdf' }), { ok: true, kind: 'pdf' });
  assert.deepEqual(printability({ type: 'markdown', path: 'a.md' }), { ok: true, kind: 'markdown' });
  assert.deepEqual(printability({ type: 'html', path: 'a.html' }), { ok: true, kind: 'html' });
  assert.deepEqual(printability({ type: 'djvu', path: 'a.djvu' }), { ok: false, kind: null, reason: 'djvu' });
  for (const type of ['file', 'image', 'compare', 'changes']) assert.equal(printability({ type }).ok, false, type);
  assert.equal(printability(null).ok, false);
  // The desktop menu's enabled state and the key go through the same check.
  assert.match(read('web/keyactions.js'), /print: signedIn && !!tab && printability\(/);
  assert.match(read('web/components/DocToolbar.jsx'), /t\('Print…'\), \(\) => printTab\(tab\), !canPrint\(tab\), printTip\(tab\)\)/);
  assert.match(read('web/print.js'), /t\('Download the file to print it'\)/);
});

test('⌘P never reaches the browser’s own print in the workbench', () => {
  const src = read('web/components/Workbench.jsx');
  const at = src.indexOf("matchesKey(e, 'Mod+P')");
  assert.ok(at > 0);
  const block = src.slice(at, at + 300);
  assert.match(block, /e\.preventDefault\(\);\s*e\.stopPropagation\(\);/);
  assert.match(block, /runKeyAction\('print'\)/);
  // Before any handler that might return early.
  assert.ok(at < src.indexOf('if (returnSwapShortcut(e)) return;'));
});

test('PDF opens the original file: a new browser tab, or the system app in the desktop apps', () => {
  assert.deepEqual(pdfTarget({ type: 'pdf', path: 'docs/a b.pdf' }, null, '/r'), { rel: 'docs/a b.pdf', name: 'a b.pdf', endpoint: '/api/raw', params: { repo: '/r', path: 'docs/a b.pdf' } });
  assert.deepEqual(pdfTarget({ type: 'paper', root: 'main.tex' }, { pdfRel: '_build/main.pdf', version: 7 }, '/r'), { rel: '_build/main.pdf', name: 'main.pdf', endpoint: '/api/paper/pdf', params: { repo: '/r', root: 'main.tex', v: 7 } });
  assert.equal(lastBuiltOnly({ state: 'building' }), true);
  assert.equal(lastBuiltOnly({ state: 'idle', pending: true }), true);
  assert.equal(lastBuiltOnly({ state: 'idle', queued: false, pending: false }), false);
  const src = read('web/print.js');
  assert.match(src, /if \(desktop\) \{[\s\S]*desktop\.openPdf\(/);
  assert.match(src, /window\.open\(url, '_blank', 'noopener'\)/);
  assert.match(src, /A build is running: the last built PDF is opened\./);
});

test('the Markdown print frame has no interface and prints dark on white in dark mode', () => {
  const html = markdownPrintDocument({ title: 'notes <draft>.md', body: '<h1 data-line="1">Hi</h1><pre><code>x</code></pre>', mathCss: '.katex{font:1em KaTeX_Main}', base: 'https://h/assets/app.css' });
  assert.match(html, /<title>notes &lt;draft&gt;\.md<\/title>/);
  assert.match(html, /<base href="https:\/\/h\/assets\/app\.css">/);
  assert.match(html, /<main class="md-print"><h1 data-line="1">Hi<\/h1><pre><code>x<\/code><\/pre><\/main>/);
  assert.doesNotMatch(html, /data-theme|button|toolbar|md-overlay|var\(--/);
  assert.match(MARKDOWN_PRINT_CSS, /:root \{ color-scheme: light; \}/);
  assert.match(MARKDOWN_PRINT_CSS, /html, body \{ background: #fff; color: #000; \}/);
  assert.doesNotMatch(MARKDOWN_PRINT_CSS, /prefers-color-scheme/);
  assert.match(MARKDOWN_PRINT_CSS, /pre, table, figure, img, \.katex-display[^{]*\{ break-inside: avoid/);
  assert.match(MARKDOWN_PRINT_CSS, /@page \{ margin:/);
});
