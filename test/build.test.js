// WebAiTeX's builds: latexmk runs in .webaitex-local/build/<key>/, and only the
// PDF and SyncTeX file are published into the paper's output directory, by a
// rename. Needs latexmk and pdflatex (skipped without them).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-build-'));
process.env.WEBAITEX_CONFIG_DIR = path.join(tmp, 'config');
const { Paper, buildDir, paperKey } = await import('../server/papers.js');
const { COMPILE_INSTRUCTION } = await import('../server/agents/instructions.js');
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const have = (cmd) => spawnSync(cmd, ['-v'], { stdio: 'ignore' }).status === 0;
const tex = have('latexmk') && spawnSync('pdflatex', ['--version'], { stdio: 'ignore' }).status === 0;
const skip = tex ? false : 'latexmk and pdflatex are not installed';

let n = 0;
function makeRepo(files) {
  const repo = path.join(tmp, `repo${++n}`);
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
  }
  return repo;
}
const DOC = '\\documentclass{article}\\begin{document}Hello\\include{ch/one}\\end{document}\n';
const pages = (pdf) => (fs.readFileSync(pdf, 'latin1').match(/%%EOF/g) || []).length;
const newPaper = async (repo, root = 'main.tex') => { const p = new Paper(repo, root, { autoBuild: false }); await p.init(); return p; };

test('the build directory is keyed by the paper path, like the review files', () => {
  assert.equal(paperKey('papers/a b/main.tex'), 'papers_a_b_main.tex');
  assert.equal(buildDir('/r', 'sub/main.tex'), path.join('/r', '.webaitex-local', 'build', 'sub_main.tex'));
});

test('a build writes its files in WebAiTeX\'s directory and publishes only the PDF and SyncTeX by rename', { skip }, async () => {
  const repo = makeRepo({ 'main.tex': DOC, 'ch/one.tex': 'Chapter\n', '.latexmkrc': '$out_dir = "build";\n' });
  const p = await newPaper(repo);
  const renames = [];
  const realRename = fs.promises.rename;
  fs.promises.rename = async (a, b) => { renames.push([path.basename(a), path.relative(repo, b)]); return realRename(a, b); };
  let r;
  try { r = await p.build(); } finally { fs.promises.rename = realRename; }
  assert.equal(r.ok, true, r.output);
  assert.equal(r.published, true);
  const own = path.join(repo, '.webaitex-local', 'build', 'main.tex');
  for (const f of ['main.aux', 'main.log', 'main.fls', 'main.fdb_latexmk', 'main.pdf', 'main.synctex.gz', 'ch/one.aux']) assert.ok(fs.existsSync(path.join(own, f)), f);
  assert.deepEqual(fs.readdirSync(path.join(repo, 'build')).sort(), ['main.pdf', 'main.synctex.gz']);
  assert.ok(!fs.existsSync(path.join(repo, 'main.aux')) && !fs.existsSync(path.join(repo, 'main.log')));
  assert.equal(p.pdfPath, path.join(repo, 'build', 'main.pdf'));
  assert.equal(p.synctexFile(), path.join(repo, 'build', 'main.synctex.gz'));
  assert.deepEqual(renames.map(([, to]) => to), ['build/main.synctex.gz', 'build/main.pdf']);
  for (const [from] of renames) assert.match(from, /^main\.webaitex-tmp-\d+-\d+\.(synctex\.gz|pdf)$/);
  assert.equal(p.status().outDir, 'build');
  assert.equal(p.status().auxDir, '.webaitex-local/build/main.tex');
  assert.ok(p.ownsPublished());
  // The dependencies come from WebAiTeX's .fls / .fdb_latexmk.
  assert.ok(p.deps.has(path.join(repo, 'ch', 'one.tex')));
  assert.ok(p.isOutput(path.join(repo, 'build', 'main.webaitex-tmp-1-2.pdf')));

  // Up to date: latexmk changes nothing and nothing is published.
  const before = fs.statSync(p.pdfPath).mtimeMs;
  const again = await p.build();
  assert.equal(again.ok, true);
  assert.equal(again.published, false);
  assert.equal(fs.statSync(p.pdfPath).mtimeMs, before);

  // Incremental: a source change reruns pdflatex in the same directory, and publishes.
  await new Promise((res) => setTimeout(res, 20));
  fs.writeFileSync(path.join(repo, 'ch/one.tex'), 'Chapter two\n');
  const third = await p.build();
  assert.equal(third.ok, true);
  assert.equal(third.published, true);
  assert.match(third.output, /Latexmk: applying rule 'pdflatex'/);
  assert.doesNotMatch(third.output, /making output directory/);
  p.dispose();
});

test('a reader during a build sees the old complete PDF', { skip }, async () => {
  const repo = makeRepo({ 'main.tex': DOC, 'ch/one.tex': 'Chapter\n' });
  const p = await newPaper(repo);
  assert.equal((await p.build()).ok, true);
  const old = fs.readFileSync(p.pdfPath);
  fs.writeFileSync(path.join(repo, 'ch/one.tex'), 'Changed\n');
  const building = p.build();
  let reads = 0;
  while (p.state === 'building') {
    const now = fs.readFileSync(p.pdfPath, 'latin1');
    assert.ok(now.startsWith('%PDF-') && (now.match(/%%EOF/g) || []).length === 1 && now.trimEnd().endsWith('%%EOF'), 'a complete PDF');
    reads += 1;
    await new Promise((res) => setImmediate(res));
  }
  await building;
  assert.ok(reads > 0);
  assert.equal(pages(p.pdfPath), 1);
  assert.ok(!fs.readFileSync(p.pdfPath).equals(old));
  p.dispose();
});

test('a newer published PDF from someone else is not replaced by an up-to-date build; a full rebuild replaces it', { skip }, async () => {
  const repo = makeRepo({ 'main.tex': DOC, 'ch/one.tex': 'Chapter\n' });
  const p = await newPaper(repo);
  assert.equal((await p.build()).ok, true);
  await new Promise((res) => setTimeout(res, 20));
  fs.writeFileSync(p.pdfPath, '%PDF-1.5 damaged');
  assert.equal(p.ownsPublished(), false);
  assert.equal((await p.build()).published, false);
  p.forceNext = true;
  const r = await p.build();
  assert.equal(r.published, true);
  assert.equal(pages(p.pdfPath), 1);
  assert.ok(p.ownsPublished());
  p.dispose();
});

test('a build next to an outside latexmk -outdir=build: the published PDF is always whole (10 runs)', { skip, timeout: 600_000 }, async () => {
  const repo = makeRepo({ 'main.tex': DOC, 'ch/one.tex': 'Chapter\n', '.latexmkrc': '$out_dir = "build";\n' });
  const p = await newPaper(repo);
  for (let i = 0; i < 10; i += 1) {
    fs.writeFileSync(path.join(repo, 'ch/one.tex'), `Chapter ${i}\n`);
    const outside = new Promise((res) => {
      const c = spawn('latexmk', ['-pdf', '-interaction=nonstopmode', '-outdir=build', 'main.tex'], { cwd: repo, stdio: 'ignore' });
      c.on('close', res);
    });
    const [r] = await Promise.all([p.build(), outside]);
    assert.equal(r.ok, true, `run ${i}: ${r.output}`);
    const pdf = fs.readFileSync(p.pdfPath, 'latin1');
    assert.ok(pdf.startsWith('%PDF-'), `run ${i}`);
    assert.equal((pdf.match(/%%EOF/g) || []).length, 1, `run ${i}: one %%EOF`);
  }
  p.dispose();
});

test('both agents get the compile sentence in their session instructions', async () => {
  assert.equal(COMPILE_INSTRUCTION, 'WebAiTeX compiles the paper by itself after your changes; to check that it compiles, run latexmk with -outdir in your temporary directory ($TMPDIR), never in the paper\'s output directory.');
  const claude = await import('../server/agents/claude.js');
  const args = new claude.ClaudeSession({ repo: tmp, settings: {} }).buildArgs();
  assert.equal(args[args.indexOf('--append-system-prompt') + 1], COMPILE_INSTRUCTION);
  const codexSrc = fs.readFileSync(new URL('../server/agents/codex.js', import.meta.url), 'utf8');
  for (const method of ['thread/start', 'thread/resume', 'thread/fork']) {
    assert.match(codexSrc, new RegExp(`request\\('${method.replace('/', '\\/')}', \\{[^}]*developerInstructions: COMPILE_INSTRUCTION`), method);
  }
});
