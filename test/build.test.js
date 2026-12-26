// WebAiTeX's builds: latexmk runs in the main file's folder and writes where
// .latexmkrc says; while an agent runs its own build of the paper, WebAiTeX's
// builds wait (server/agentbuild.js). Needs latexmk and pdflatex for the real
// builds (skipped without them).
import { test, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-build-'));
process.env.WEBAITEX_CONFIG_DIR = path.join(tmp, 'config');
const { Paper } = await import('../server/papers.js');
const { RepoContext } = await import('../server/repos.js');
const { isBuildCommand, HOLD_LIMIT_MS } = await import('../server/agentbuild.js');
const { agents } = await import('../server/agents/index.js');
const { ClaudeSession } = await import('../server/agents/claude.js');
const { CodexSession } = await import('../server/agents/codex.js');
const { COMPILE_INSTRUCTION } = await import('../server/agents/instructions.js');
const contexts = [];
after(() => {
  for (const c of contexts) c.dispose();
  fs.rmSync(tmp, { recursive: true, force: true });
});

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
// A build that takes a few seconds: a long TeX loop before the page.
const SLOW = '\\documentclass{article}\\begin{document}\\count255=0 \\loop\\advance\\count255 by1 \\ifnum\\count255<30000000 \\repeat Slow\\end{document}\n';
const newPaper = async (repo, root = 'main.tex') => { const p = new Paper(repo, root, { autoBuild: false }); await p.init(); return p; };
const sleep = (ms) => new Promise((res) => setTimeout(res, ms));
async function until(cond, ms = 30_000) {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timed out');
    await sleep(50);
  }
}
// pdflatex processes working on a job (by its file name).
const enginesFor = (job) => (spawnSync('ps', ['-eo', 'args'], { encoding: 'utf8' }).stdout || '').split('\n').filter((l) => /pdflatex/.test(l) && l.includes(job));

/** A repository context with automatic builds, wired to the agents' build commands as server.js does. */
function context(repo) {
  const ctx = new RepoContext(repo);
  ctx.updateSettings({ autoBuild: true });
  contexts.push(ctx);
  const onBuild = ({ repo: r, id, running }) => { if (r === repo) ctx.agentBuild(id, running); };
  agents.on('agentBuild', onBuild);
  after(() => agents.off('agentBuild', onBuild));
  return ctx;
}

test('a build writes where .latexmkrc says; nothing goes into .webaitex-local/build', { skip }, async () => {
  const repo = makeRepo({ 'main.tex': DOC, 'ch/one.tex': 'Chapter\n', '.latexmkrc': '$out_dir = "out";\n' });
  const p = await newPaper(repo);
  const r = await p.build();
  assert.equal(r.ok, true, r.output);
  for (const f of ['main.pdf', 'main.synctex.gz', 'main.aux', 'main.log', 'main.fls', 'main.fdb_latexmk']) assert.ok(fs.existsSync(path.join(repo, 'out', f)), f);
  assert.ok(!fs.existsSync(path.join(repo, '.webaitex-local', 'build')));
  assert.equal(p.pdfPath, path.join(repo, 'out', 'main.pdf'));
  assert.equal(p.synctexFile(), path.join(repo, 'out', 'main.synctex.gz'));
  assert.equal(p.status().outDir, 'out');
  assert.equal(p.status().auxDir, 'out');
  // The dependencies come from the .fls and .fdb_latexmk there.
  assert.ok(p.deps.has(path.join(repo, 'ch', 'one.tex')));
  // An outside latexmk by .latexmkrc finds the paper up to date: one set of files.
  const outside = spawnSync('latexmk', ['-pdf', 'main.tex'], { cwd: repo, encoding: 'utf8' });
  assert.equal(outside.status, 0);
  assert.match(outside.stdout + outside.stderr, /All targets .* are up-to-date/);
  p.dispose();
});

test('which commands are an agent\'s own build', () => {
  for (const c of ['latexmk -pdf main.tex', 'cd paper && latexmk', 'pdflatex main.tex', 'xelatex -interaction=nonstopmode x.tex', 'lualatex a.tex', 'tectonic main.tex',
    'latexmk -outdir=build main.tex', 'latexmk -outdir="$TMPDIR/x" -auxdir=build main.tex', "bash -lc 'latexmk -pdf main.tex'"]) assert.equal(isBuildCommand(c), true, c);
  for (const c of ['ls', 'git status', 'grep latexmkrc -r .', 'cat main.log', 'latexmk -outdir=$TMPDIR/check main.tex', 'latexmk -outdir="$TMPDIR/check" main.tex',
    'pdflatex -output-directory=/tmp/x main.tex', 'latexmk -outdir=${TMPDIR}/c -auxdir=${TMPDIR}/c main.tex', 'tectonic --outdir /tmp/t main.tex', 'latexmk -outdir="$(mktemp -d)" main.tex']) assert.equal(isBuildCommand(c), false, c);
});

test('Claude\'s Bash build holds builds: changes wait, one build follows the tool result; the turn\'s end also ends it', { skip, timeout: 120_000 }, async () => {
  const repo = makeRepo({ 'main.tex': DOC, 'ch/one.tex': 'Chapter\n' });
  const ctx = context(repo);
  ctx.modes.page('a page', ['main.tex']); // (only an open paper builds by itself)
  const p = await ctx.getPaper('main.tex');
  await p.build();
  const s = new ClaudeSession({ repo, settings: {} });
  agents.adopt('claude', repo, s);
  const line = (m) => s.onLine(JSON.stringify(m));
  line({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'latexmk -pdf main.tex' } }] } });
  assert.equal(p.held, true);
  const count = p.buildCount;
  fs.writeFileSync(path.join(repo, 'ch/one.tex'), 'Changed\n');
  await until(() => p.pending);
  await sleep(1500);
  assert.equal(p.buildCount, count, 'no build while the agent builds');
  assert.equal(p.status().pending, true);
  line({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'done' }] } });
  assert.equal(p.held, false);
  await until(() => p.buildCount === count + 1 && p.state === 'idle');
  await sleep(1500);
  assert.equal(p.buildCount, count + 1, 'one build after the command');
  assert.equal(p.pending, false);

  // A command whose result never comes ends with the turn.
  line({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 'tu2', name: 'Bash', input: { command: 'pdflatex main.tex' } }] } });
  assert.equal(p.held, true);
  line({ type: 'result', subtype: 'success', result: '' });
  assert.equal(p.held, false);
  // Into $TMPDIR: no hold.
  line({ type: 'assistant', message: { id: 'm3', content: [{ type: 'tool_use', id: 'tu3', name: 'Bash', input: { command: 'latexmk -outdir="$TMPDIR/c" main.tex' } }] } });
  assert.equal(p.held, false);
  p.dispose();
});

test('Codex\'s build command stops a running build at once: no pdflatex left, its result doesn\'t count, one build after the command', { skip, timeout: 180_000 }, async () => {
  const repo = makeRepo({ 'slowjob42.tex': SLOW });
  const ctx = context(repo);
  const p = await ctx.getPaper('slowjob42.tex');
  const s = new CodexSession({ repo, settings: {} });
  s.sessionId = 'thread-1';
  agents.adopt('codex', repo, s);
  const notify = (method, item) => s.handleNotification({ method, params: { threadId: 'thread-1', turnId: 'turn-1', item } });
  const results = [];
  p.on('built', (r) => results.push(r));
  p.build();
  await until(() => enginesFor('slowjob42').length > 0);
  notify('item/started', { type: 'commandExecution', id: 'c1', command: 'latexmk -pdf slowjob42.tex', status: 'inProgress' });
  assert.equal(p.held, true);
  await until(() => p.state === 'idle', 10_000);
  await sleep(300);
  assert.deepEqual(enginesFor('slowjob42'), [], 'no pdflatex left behind');
  assert.equal(results.length, 0, 'the stopped build is not counted');
  assert.equal(p.buildCount, 0);
  assert.equal(p.pending, true);
  // Changes meanwhile only wait.
  fs.appendFileSync(path.join(repo, 'slowjob42.tex'), '% edit\n');
  await sleep(1500);
  assert.equal(p.state, 'idle');
  // The other commands of the turn don't matter.
  notify('item/started', { type: 'commandExecution', id: 'c2', command: 'ls', status: 'inProgress' });
  notify('item/completed', { type: 'commandExecution', id: 'c2', command: 'ls', status: 'completed', exitCode: 0 });
  assert.equal(p.held, true);
  notify('item/completed', { type: 'commandExecution', id: 'c1', command: 'latexmk -pdf slowjob42.tex', status: 'completed', exitCode: 0 });
  assert.equal(p.held, false);
  await until(() => results.length === 1, 120_000);
  await sleep(1500);
  assert.equal(results.length, 1, 'one build after the command');
  assert.equal(results[0].ok, true, results[0].output);
  p.dispose();
});

test('a build command whose end never arrives holds builds for 10 minutes', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const repo = makeRepo({ 'a.txt': '' });
    const ctx = new RepoContext(repo);
    contexts.push(ctx);
    const calls = [];
    ctx.papers.set('main.tex', { hold: () => calls.push('hold'), release: () => calls.push('release'), dispose() {} });
    ctx.agentBuild('codex:c1', true);
    ctx.agentBuild('claude:t1', true);
    assert.deepEqual(calls, ['hold']);
    ctx.agentBuild('claude:t1', false);
    assert.deepEqual(calls, ['hold']);
    mock.timers.tick(HOLD_LIMIT_MS - 1000);
    assert.deepEqual(calls, ['hold']);
    mock.timers.tick(1000);
    assert.deepEqual(calls, ['hold', 'release']);
    assert.equal(ctx.agentBuilds.size, 0);
  } finally { mock.timers.reset(); }
});

test('both agents get the compile sentence in their session instructions', async () => {
  assert.equal(COMPILE_INSTRUCTION, 'WebAiTeX compiles the paper by itself after your changes; to check that it compiles, run latexmk with -outdir in your temporary directory ($TMPDIR), never in the paper\'s output directory.');
  const args = new ClaudeSession({ repo: tmp, settings: {} }).buildArgs();
  assert.equal(args[args.indexOf('--append-system-prompt') + 1], COMPILE_INSTRUCTION);
  const codexSrc = fs.readFileSync(new URL('../server/agents/codex.js', import.meta.url), 'utf8');
  for (const method of ['thread/start', 'thread/resume', 'thread/fork']) {
    assert.match(codexSrc, new RegExp(`request\\('${method.replace('/', '\\/')}', \\{[^}]*developerInstructions: COMPILE_INSTRUCTION`), method);
  }
});
