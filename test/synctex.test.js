// SyncTeX in memory (server/synctex.js): reverse and forward searches answer
// exactly as `synctex edit` and `synctex view` do, and a new build is
// searched with its own data. Needs latexmk, pdflatex and synctex (skipped
// without them).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-synctex-'));
process.env.WEBAITEX_CONFIG_DIR = path.join(tmp, 'config');
const { Paper, synctexForward, synctexReverse } = await import('../server/papers.js');
const { loadSynctexIndex, synctexIndex, synctexEditQuery, synctexViewQuery } = await import('../server/synctex.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const ok = (cmd, args) => spawnSync(cmd, args, { stdio: 'ignore' }).status === 0;
const skip = ok('latexmk', ['-v']) && ok('pdflatex', ['--version']) && ok('synctex', ['help']) ? false : 'latexmk, pdflatex or synctex is not installed';

// A paper with the things SyncTeX records differently: an \input file, a
// two-column page, math, a table, a figure box, footnotes and a list.
const MAIN = String.raw`\documentclass[twocolumn]{article}
\usepackage{amsmath}
\begin{document}
\section{Introduction}
Alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike
november oscar papa quebec romeo sierra tango uniform victor whiskey xray
yankee zulu.\footnote{A footnote with some words in it.}

The harmonic measure $\omega(z)$ of the domain is studied by \textbf{Carleson}
and others in many settings over the years, with $\int_0^1 f = F(1)-F(0)$.
\begin{align}
  a &= b + c \\
  \sum_{k=1}^n k &= \frac{n(n+1)}{2}
\end{align}
\input{part}
\begin{itemize}
  \item First item with words.
  \item Second item, longer, so that it wraps onto another line in the column.
\end{itemize}
\begin{tabular}{|l|r|}\hline One & 1 \\ Two & 2 \\\hline\end{tabular}

\fbox{\parbox{0.8\linewidth}{A boxed paragraph of text, set inside a parbox and a frame.}}
\section{More}
` + Array.from({ length: 40 }, (_, i) => `Paragraph ${i + 1} has a few sentences of filler text. It goes on for a while so that lines break.\n`).join('\n') + String.raw`
\end{document}
`;
const PART = String.raw`\subsection{From another file}
Text that comes from an input file, with $x^2 + y^2 = z^2$ in it,
and a second line of the same paragraph.

\begin{equation}
  E = mc^2
\end{equation}
`;

function makeRepo() {
  const repo = fs.mkdtempSync(path.join(tmp, 'repo-'));
  fs.writeFileSync(path.join(repo, 'main.tex'), MAIN);
  fs.writeFileSync(path.join(repo, 'part.tex'), PART);
  return repo;
}
const cli = (cwd, args) => spawnSync('synctex', args, { cwd, encoding: 'utf8' }).stdout || '';
const f6 = (v) => Number(v).toFixed(6);

test('reverse and forward searches from memory match `synctex edit` and `synctex view`', { skip, timeout: 180_000 }, async () => {
  const repo = makeRepo();
  const out = path.join(tmp, 'out1');
  const r = spawnSync('latexmk', ['-pdf', '-synctex=1', '-interaction=nonstopmode', `-outdir=${out}`, 'main.tex'], { cwd: repo, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stdout);
  const pdf = path.join(out, 'main.pdf');
  const sx = await loadSynctexIndex(path.join(out, 'main.synctex.gz'));
  assert.ok(sx, 'parsed');
  const pages = [...sx.sheets.keys()];
  assert.ok(pages.length >= 2, `${pages.length} pages`);
  // Points over each page, on text and in the margins.
  let points = 0; let found = 0;
  for (const page of pages) {
    for (let y = 40; y < 792; y += 23) {
      for (let x = 30; x < 612; x += 61) {
        const want = [...cli(repo, ['edit', '-o', `${page}:${x}:${y}:${pdf}`]).matchAll(/Input:(.*)\nLine:(-?\d+)\nColumn:(-?\d+)/g)].map((m) => `${m[1]}:${m[2]}:${m[3]}`);
        const got = synctexEditQuery(sx, page, x, y).map((m) => `${m.input}:${m.line}:${m.column}`);
        assert.deepEqual(got, want, `edit ${page}:${x}:${y}`);
        points += 1; if (got.length) found += 1;
      }
    }
  }
  assert.ok(points > 200 && found > points / 2, `${found} of ${points}`);
  let boxes = 0;
  // Every line of both files, by absolute path and by the name TeX knew.
  for (const [file, n] of [['main.tex', MAIN.split('\n').length], ['part.tex', PART.split('\n').length]]) {
    for (let line = 1; line <= n + 2; line += 1) {
      for (const name of [path.join(repo, file), file]) {
        const want = [...cli(repo, ['view', '-i', `${line}:0:${name}`, '-o', pdf]).matchAll(/Page:(\d+)\nx:(\S+)\ny:(\S+)\nh:(\S+)\nv:(\S+)\nW:(\S+)\nH:(\S+)/g)].map((m) => [m[1], ...m.slice(2).map(f6)].join(','));
        const got = synctexViewQuery(sx, name, line, 0, pdf).map((b) => [b.page, f6(b.x), f6(b.y), f6(b.h), f6(b.v), f6(b.W), f6(b.H)].join(','));
        assert.deepEqual(got, want, `view ${line}:${name}`);
        boxes += got.length;
      }
    }
  }
  assert.ok(boxes > 100, `${boxes} boxes`);
});

test('a new build is searched with its own data, parsed after the build', { skip, timeout: 180_000 }, async () => {
  const repo = makeRepo();
  const p = new Paper(repo, 'main.tex', { autoBuild: false });
  await p.init();
  assert.equal((await p.build()).ok, true);
  const file = p.synctexFile();
  const until = async (cond) => { const end = Date.now() + 20_000; while (!cond()) { assert.ok(Date.now() < end, 'timed out'); await new Promise((res) => setTimeout(res, 20)); } };
  // The build parses its SyncTeX data by itself.
  await until(() => synctexIndex(file));
  const first = synctexIndex(file);
  const at = (await synctexForward(p.pdfPath, p.synctexDir(), path.join(repo, 'main.tex'), 5))[0];
  assert.ok(at && at.page === 1, JSON.stringify(at));
  const before = await synctexReverse(p.pdfPath, p.synctexDir(), at.page, at.x + 2, at.y - 2);
  assert.equal(before.line, 5);
  // Three lines more above it: the same place in the PDF is now line 8.
  fs.writeFileSync(path.join(repo, 'main.tex'), MAIN.replace('\\section{Introduction}\n', '\\section{Introduction}\n%one\n%two\n%three\n'));
  assert.equal((await p.build()).ok, true);
  await until(() => synctexIndex(file) && synctexIndex(file) !== first);
  const after = await synctexReverse(p.pdfPath, p.synctexDir(), at.page, at.x + 2, at.y - 2);
  assert.equal(after.line, 8);
  const cliLine = Number(/Line:(\d+)/.exec(cli(repo, ['edit', '-o', `${at.page}:${at.x + 2}:${at.y - 2}:${p.pdfPath}`]))[1]);
  assert.equal(cliLine, 8);
  p.dispose?.();
});
