// Papers: root detection, latexmk builds, diagnostics, dependency watching
// and SyncTeX navigation.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { loadConfig } from './config.js';
import { relPath, repoPath, HttpError, LOCAL_DIR } from './files.js';
import { repoFiles } from './fileindex.js';
import { directiveProgram } from './encoding.js';
import { texEnv } from './texenv.js';
import { readStateFile } from './localstate.js';

// latexmk options for an engine named by a `% !TeX program` directive on the root.
const ENGINE_FLAGS = { pdflatex: '-pdf', xelatex: '-pdfxe', lualatex: '-pdflua' };

const SOURCE_EXTS = ['.tex', '.bib', '.sty', '.cls', '.bst', '.bbx', '.cbx', '.def', '.cfg', '.ltx', '.dtx', '.clo', '.png', '.jpg', '.jpeg', '.pdf', '.eps', '.tikz', '.pgf', '.dat', '.csv', '.txt', '.mp', '.asy'];
const OUTPUT_EXTS = new Set(['.aux', '.log', '.fls', '.fdb_latexmk', '.out', '.toc', '.lof', '.lot', '.bbl', '.blg', '.synctex', '.gz', '.nav', '.snm', '.vrb', '.xdv', '.dvi', '.bcf', '.run', '.idx', '.ind', '.ilg', '.thm', '.loe', '.tmp']);

function stripComments(text) {
  return text.split('\n').map((l) => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n');
}

export function hasDocumentclass(text) {
  return /\\documentclass\s*(\[[^\]]*\])?\s*\{/.test(stripComments(text));
}

function magicRoot(text) {
  const m = /^\s*%\s*!\s*TEX\s+root\s*=\s*(.+?)\s*$/im.exec(text.split('\n').slice(0, 20).join('\n'));
  return m ? m[1] : null;
}

/** Files referenced via \input, \include, \subfile, \import from a TeX source. */
export function referencedFiles(text, dirOfFile) {
  const out = [];
  const src = stripComments(text);
  const re = /\\(input|include|subfile|subfileinclude|InputIfFileExists|includeonly)\s*\{([^}]+)\}/g;
  let m;
  while ((m = re.exec(src))) {
    for (const piece of m[2].split(',')) {
      let f = piece.trim();
      if (!f) continue;
      if (!path.extname(f)) f += '.tex';
      out.push(path.resolve(dirOfFile, f));
    }
  }
  const re2 = /\\(?:sub)?(?:import|includefrom|inputfrom)\*?\s*\{([^}]*)\}\s*\{([^}]+)\}/g;
  while ((m = re2.exec(src))) {
    let f = m[2].trim();
    if (!path.extname(f)) f += '.tex';
    out.push(path.resolve(dirOfFile, m[1].trim(), f));
  }
  return out;
}

/** List paper roots (TeX files with \documentclass) in a repository. */
export async function listPapers(repo) {
  const files = await repoFiles(repo, { exts: ['.tex'], max: 5000 });
  const roots = [];
  for (const f of files) {
    try {
      const text = await fsp.readFile(f, 'utf8');
      if (hasDocumentclass(text.slice(0, 20000))) roots.push(relPath(repo, f));
    } catch { /* skip */ }
  }
  return roots.sort();
}

/** Find the root of the paper a TeX file belongs to. */
export async function findRoot(repo, rel) {
  const abs = repoPath(repo, rel);
  let text = '';
  try { text = await fsp.readFile(abs, 'utf8'); } catch { return rel; }
  if (hasDocumentclass(text)) return rel;
  const magic = magicRoot(text);
  if (magic) {
    const r = path.resolve(path.dirname(abs), magic);
    if (fs.existsSync(r)) return relPath(repo, r);
  }
  // Search roots whose include graph reaches this file.
  const roots = await listPapers(repo);
  for (const root of roots) {
    const rootAbs = repoPath(repo, root);
    const seen = new Set();
    const stack = [rootAbs];
    while (stack.length) {
      const f = stack.pop();
      if (seen.has(f)) continue;
      seen.add(f);
      if (f === abs) return root;
      let t;
      try { t = await fsp.readFile(f, 'utf8'); } catch { continue; }
      for (const r of referencedFiles(t, path.dirname(rootAbs))) stack.push(r);
      for (const r of referencedFiles(t, path.dirname(f))) stack.push(r);
    }
  }
  return rel;
}

// ---------------------------------------------------------------------------
// Diagnostics.

export function parseLog(log, mainDir, repo) {
  const diags = [];
  const seen = new Set();
  const lines = log.split('\n');
  const toRel = (f) => {
    const abs = path.resolve(mainDir, f);
    return abs.startsWith(repo + path.sep) ? relPath(repo, abs) : abs;
  };
  for (let i = 0; i < lines.length; i += 1) {
    const l = lines[i];
    let m = /^(\.{0,2}\/?[^:\s][^:]*?\.(?:tex|sty|cls|bib|ltx|dtx|def|cfg|bbl|aux|toc|clo)):(\d+): (.*)$/.exec(l);
    if (m) {
      let msg = m[3];
      // Include the following context line (l.123 ...) for clarity.
      const ctx = lines.slice(i + 1, i + 4).find((x) => /^l\.\d+/.test(x));
      const key = `${m[1]}:${m[2]}:${msg}`;
      if (!seen.has(key)) {
        seen.add(key);
        diags.push({ severity: 'error', file: toRel(m[1]), line: Number(m[2]), message: msg, context: ctx || '' });
      }
      continue;
    }
    m = /^! (.*)$/.exec(l);
    if (m) {
      const lm = lines.slice(i + 1, i + 8).map((x) => /^l\.(\d+)/.exec(x)).find(Boolean);
      const key = `!:${m[1]}:${lm ? lm[1] : ''}`;
      if (!seen.has(key) && !diags.some((d) => d.message === m[1])) {
        seen.add(key);
        diags.push({ severity: 'error', file: null, line: lm ? Number(lm[1]) : null, message: m[1] });
      }
      continue;
    }
    m = /^(LaTeX|Package (\S+)|Class (\S+)) Warning: (.*)$/.exec(l);
    if (m) {
      let msg = m[4];
      let j = i + 1;
      while (j < lines.length && /^\(\S*\)\s+/.test(lines[j])) { msg += ` ${lines[j].replace(/^\(\S*\)\s+/, '')}`; j += 1; }
      const lm = /on input line (\d+)/.exec(msg);
      diags.push({ severity: 'warning', file: null, line: lm ? Number(lm[1]) : null, message: (m[2] || m[3] ? `${m[2] || m[3]}: ` : '') + msg.replace(/\s+/g, ' ').trim() });
    }
  }
  return diags;
}

function parseBlg(blg) {
  const diags = [];
  for (const l of blg.split('\n')) {
    let m = /^(.*)---line (\d+) of file (.*)$/.exec(l);
    if (m) diags.push({ severity: 'error', file: m[3], line: Number(m[2]), message: `BibTeX: ${m[1]}` });
    else if ((m = /^Warning--(.*)$/.exec(l))) diags.push({ severity: 'warning', file: null, line: null, message: `BibTeX: ${m[1]}` });
    else if ((m = /^I couldn't open (.*)$/.exec(l))) diags.push({ severity: 'error', file: null, line: null, message: `BibTeX: I couldn't open ${m[1]}` });
  }
  return diags;
}

// ---------------------------------------------------------------------------
// Dependency extraction.

// The TeX installation root (e.g. ~/.TinyTeX or /usr/local/texlive/2026):
// files below it, such as texmf.cnf, are not part of a paper's sources.
let texRoot = null;
/** Forget the TeX installation root (the TeX bin directory setting changed). */
export function resetTexInstallRoot() { texRoot = null; }
function texInstallRoot() {
  if (texRoot !== null) return texRoot;
  texRoot = '';
  try {
    const out = execFileSync('kpsewhich', ['-var-value=SELFAUTOPARENT'], { encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], env: texEnv() }).trim();
    if (out && path.isAbsolute(out)) texRoot = out.replace(/\/+$/, '');
  } catch { /* not found */ }
  return texRoot;
}

function isDistributionFile(p) {
  const root = texInstallRoot();
  if (root && root !== os.homedir() && p.startsWith(`${root}/`)) return true;
  return /\/texmf-dist\//.test(p) || p.startsWith('/usr/share/') || p.startsWith('/usr/local/texlive/') || /\/texmf-var\//.test(p) || /\/texmf-config\//.test(p) || p.startsWith('/etc/') || p.startsWith('/dev/') || p.startsWith('/proc/');
}

async function readDeps(mainDir, auxDir, jobname) {
  const deps = new Set();
  const fdb = path.join(auxDir, `${jobname}.fdb_latexmk`);
  try {
    const text = await fsp.readFile(fdb, 'utf8');
    for (const m of text.matchAll(/^\s+"([^"]+)"\s+[\d.]+\s+\d+\s+\S+\s+"[^"]*"/gm)) {
      const p = path.resolve(mainDir, m[1]);
      if (!isDistributionFile(p)) deps.add(p);
    }
  } catch { /* none */ }
  try {
    const text = await fsp.readFile(path.join(auxDir, `${jobname}.fls`), 'utf8');
    let pwd = mainDir;
    for (const line of text.split('\n')) {
      if (line.startsWith('PWD ')) pwd = line.slice(4).trim();
      else if (line.startsWith('INPUT ')) {
        const p = path.resolve(pwd, line.slice(6).trim());
        if (!isDistributionFile(p)) deps.add(p);
      }
    }
  } catch { /* none */ }
  return [...deps].filter((p) => {
    const ext = path.extname(p).toLowerCase();
    if (p.startsWith(auxDir + path.sep) && OUTPUT_EXTS.has(ext)) return false;
    if (OUTPUT_EXTS.has(ext) && ext !== '.bbl') return false;
    if (ext === '.bbl') return false;
    return true;
  });
}

// ---------------------------------------------------------------------------
// SyncTeX.

function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { maxBuffer: 16 * 1024 * 1024, timeout: 20000, ...opts }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code ?? 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

export async function synctexForward(pdf, synctexDir, texAbs, line, column = 0) {
  const args = ['view', '-i', `${line}:${column}:${texAbs}`, '-o', pdf];
  if (synctexDir) args.push('-d', synctexDir);
  const r = await run(loadConfig().synctexPath, args, { env: texEnv() });
  const results = [];
  let cur = null;
  for (const l of r.stdout.split('\n')) {
    const m = /^(\w+):(.*)$/.exec(l.trim());
    if (!m) continue;
    const [, k, v] = m;
    if (k === 'Output') { cur = {}; results.push(cur); continue; }
    if (!cur) continue;
    if (k === 'Page') cur.page = Number(v);
    else if (['x', 'y', 'h', 'v', 'W', 'H'].includes(k)) cur[k] = Number(v);
  }
  return results.filter((x) => x.page);
}

export async function synctexReverse(pdf, synctexDir, page, x, y) {
  const args = ['edit', '-o', `${page}:${x}:${y}:${pdf}`];
  if (synctexDir) args.push('-d', synctexDir);
  const r = await run(loadConfig().synctexPath, args, { env: texEnv() });
  const res = {};
  for (const l of r.stdout.split('\n')) {
    const m = /^(\w+):(.*)$/.exec(l.trim());
    if (!m) continue;
    if (m[1] === 'Input' && !res.input) res.input = m[2];
    else if (m[1] === 'Line' && res.line == null) res.line = Number(m[2]);
    else if (m[1] === 'Column' && res.column == null) res.column = Number(m[2]);
  }
  if (!res.input || !res.line) return null;
  res.input = path.normalize(res.input);
  return res;
}

// ---------------------------------------------------------------------------
// Builder.
//
// WebAiTeX builds each paper in its own directory, .webaitex-local/build/<key>/
// (the key from the paper's path, as for the review's temfile), with latexmk's
// output and aux directories both there: the build never writes into the
// paper's output directory, so another latexmk run on the same paper (an
// agent's, the user's) can't mix its files with WebAiTeX's. The directory is
// kept, so builds stay incremental. After a build, the PDF and SyncTeX file are
// published into the output directory (the one .latexmkrc names, else beside the
// main file) by writing each under a temporary name there and renaming it over
// the old one, so a reader never sees a half-written file from WebAiTeX. The
// log, the dependencies (.fls, .fdb_latexmk), the .aux and the .bbl are read
// from WebAiTeX's directory; everything the user sees uses the published files.

/** The directory name of a paper's build (and review) files: its path, made safe. */
export function paperKey(root) {
  return String(root).replace(/[^A-Za-z0-9._-]+/g, '_');
}

/** WebAiTeX's build directory for a paper. */
export function buildDir(repo, root) {
  return path.join(repo, LOCAL_DIR, 'build', paperKey(root));
}

let publishCount = 0;
/** Copy `from` to `to` through a temporary file in `to`'s directory and a rename. */
async function publishFile(from, to) {
  const dir = path.dirname(to);
  const base = path.basename(to);
  // Named like the output (jobname.….pdf / .synctex.gz), so watchers treat it as output.
  const tmp = path.join(dir, base.replace(/(\.synctex\.gz|\.[^.]+)$/, `.webaitex-tmp-${process.pid}-${++publishCount}$1`));
  await fsp.mkdir(dir, { recursive: true });
  try {
    await fsp.copyFile(from, tmp);
    await fsp.rename(tmp, to);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw e;
  }
}

export class Paper extends EventEmitter {
  constructor(repo, root, settings) {
    super();
    this.repo = repo;
    this.settings = settings;
    this.root = root;
    this.mainAbs = repoPath(repo, root);
    this.mainDir = path.dirname(this.mainAbs);
    this.jobname = path.basename(root, path.extname(root));
    this.outDir = this.mainDir; // where the PDF and SyncTeX are published (.latexmkrc's $out_dir, else beside the main file)
    this.auxDir = buildDir(repo, root); // WebAiTeX's own build directory: output and aux files
    this.state = 'idle';
    this.pending = false; // sources changed since the last build
    this.queued = false;
    this.lastResult = null; // { ok, startedAt, finishedAt, log, diagnostics }
    this.deps = new Set();
    this.externalWatches = new Map();
    this.proc = null;
    this.waiters = [];
    this.buildCount = 0;
  }

  key() { return this.root; }

  buildEnv() {
    const cfg = loadConfig();
    const env = texEnv(process.env, cfg);
    if (cfg.texmfHome) env.TEXMFHOME = cfg.texmfHome;
    if (cfg.bibInputs) env.BIBINPUTS = `${cfg.bibInputs}${path.delimiter}${env.BIBINPUTS || ''}`;
    return env;
  }

  /** Settings that change the build output without a source change. */
  envKey() {
    const cfg = loadConfig();
    return JSON.stringify([cfg.texmfHome || '', cfg.bibInputs || '', cfg.latexmkPath || '', ...(cfg.texBinDir ? [cfg.texBinDir] : [])]);
  }

  envFile() { return path.join(this.repo, LOCAL_DIR, 'build-env.json'); }

  readEnvRecord() {
    return readStateFile(this.envFile(), { localDir: path.join(this.repo, LOCAL_DIR) }) || {};
  }

  writeEnvRecord() {
    try {
      const rec = this.readEnvRecord();
      rec[this.root] = this.envKey();
      fs.mkdirSync(path.dirname(this.envFile()), { recursive: true });
      fs.writeFileSync(this.envFile(), JSON.stringify(rec, null, 2));
    } catch { /* best effort */ }
  }

  async queryDirs() {
    const cfg = loadConfig();
    const r = await run(cfg.latexmkPath, ['-e', 'print STDOUT "WEBAITEX|$out_dir|$aux_dir|$jobname|$pdf_mode\\n"; exit 0;', path.basename(this.mainAbs)], { cwd: this.mainDir, env: this.buildEnv() });
    this.applyDirs(r.stdout);
  }

  applyDirs(stdout) {
    const m = /WEBAITEX\|([^|\n]*)\|([^|\n]*)\|([^|\n]*)(?:\|([^|\n]*))?/.exec(stdout);
    if (!m) return;
    if (m[4] !== undefined && m[4] !== '') this.pdfMode = Number(m[4]);
    this.outDir = m[1] ? path.resolve(this.mainDir, m[1]) : this.mainDir;
    if (m[3]) this.jobname = m[3];
  }

  /** The published PDF: the one the viewer, SyncTeX, printing, review and links use. */
  get pdfPath() { return path.join(this.outDir, `${this.jobname}.pdf`); }
  /** WebAiTeX's own PDF in its build directory. */
  get builtPdfPath() { return path.join(this.auxDir, `${this.jobname}.pdf`); }

  /**
   * Publish the built PDF and SyncTeX file into the output directory when the
   * built PDF is newer than the published one, or that one is missing. The
   * SyncTeX file goes first, so a published PDF always has its own beside it.
   */
  async publish() {
    let built;
    try { built = fs.statSync(this.builtPdfPath); } catch { return false; }
    let published = null;
    try { published = fs.statSync(this.pdfPath); } catch { /* missing */ }
    if (published && published.mtimeMs >= built.mtimeMs) return false;
    for (const ext of ['.synctex.gz', '.synctex']) {
      const from = path.join(this.auxDir, this.jobname + ext);
      if (fs.existsSync(from)) { await publishFile(from, path.join(this.outDir, this.jobname + ext)); break; }
    }
    await publishFile(this.builtPdfPath, this.pdfPath);
    return true;
  }

  /**
   * Whether the published PDF is the one WebAiTeX's last build published (same
   * size, not older than the built one); another writer's file is not.
   */
  ownsPublished() {
    try {
      const built = fs.statSync(this.builtPdfPath);
      const published = fs.statSync(this.pdfPath);
      return published.size === built.size && published.mtimeMs >= built.mtimeMs;
    } catch { return false; }
  }

  /**
   * An explicit `% !TeX program = …` on the root file selects the engine for
   * this build (the project's .latexmkrc is not rewritten). Directives in
   * included files are not read.
   */
  engineArgs() {
    let head = '';
    try {
      const fd = fs.openSync(this.mainAbs, 'r');
      const buf = Buffer.alloc(4096);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      head = buf.subarray(0, n).toString('latin1');
    } catch { return []; }
    const engine = directiveProgram(head);
    this.directiveEngine = engine;
    return engine ? [ENGINE_FLAGS[engine]] : [];
  }

  /** The SyncTeX file is published beside the PDF: no -d directory. */
  synctexDir() { return null; }

  synctexFile() {
    for (const ext of ['.synctex.gz', '.synctex']) {
      const f = path.join(this.outDir, this.jobname + ext);
      if (fs.existsSync(f)) return f;
    }
    return null;
  }

  pdfVersion() {
    try {
      const st = fs.statSync(this.pdfPath);
      return `${Math.round(st.mtimeMs)}-${st.size}`;
    } catch { return null; }
  }

  async init() {
    await this.queryDirs();
    // A build that finished while nothing published it (the server stopped in between).
    try { await this.publish(); } catch { /* the next build publishes */ }
    this.deps = new Set(await readDeps(this.mainDir, this.auxDir, this.jobname));
    this.deps.add(this.mainAbs);
    this.watchExternal();
    // Load diagnostics of a previous build if present.
    try {
      const log = await fsp.readFile(path.join(this.auxDir, `${this.jobname}.log`), 'utf8');
      this.lastResult = { ok: fs.existsSync(this.pdfPath), log: '', diagnostics: parseLog(log, this.mainDir, this.repo), finishedAt: null };
    } catch { /* none */ }
    // Detect stale output.
    const v = this.pdfVersion();
    const builtWith = this.readEnvRecord()[this.root];
    if (v && builtWith && builtWith !== this.envKey()) { this.pending = true; this.forceNext = true; }
    if (!v) this.pending = true;
    else {
      const pdfM = fs.statSync(this.pdfPath).mtimeMs;
      for (const d of this.deps) {
        try { if (fs.statSync(d).mtimeMs > pdfM + 1000) { this.pending = true; break; } } catch { /* gone */ }
      }
    }
  }

  outputDirs() {
    return [this.outDir, this.auxDir].filter((d) => d !== this.mainDir);
  }

  isOutput(abs) {
    if (this.outputDirs().some((d) => abs === d || abs.startsWith(d + path.sep))) return true;
    const ext = path.extname(abs).toLowerCase();
    const base = path.basename(abs);
    if (base.startsWith(`${this.jobname}.`) && (OUTPUT_EXTS.has(ext) || ext === '.pdf' || base.endsWith('.synctex.gz'))) return true;
    return false;
  }

  /** Called by the repository watcher. */
  isRelevantChange(abs) {
    if (this.isOutput(abs)) return false;
    const base = path.basename(abs);
    if (base === '.latexmkrc' || base === 'latexmkrc') return true;
    if (this.deps.size > 1) {
      if (this.deps.has(abs)) return true;
      try { if (this.deps.has(fs.realpathSync(abs))) return true; } catch { /* deleted */ }
      // New source files that may be referenced next build.
      return false;
    }
    return SOURCE_EXTS.includes(path.extname(abs).toLowerCase()) && path.extname(abs) !== '.pdf';
  }

  watchExternal() {
    const want = new Set();
    let realRepo = this.repo;
    try { realRepo = fs.realpathSync(this.repo); } catch { /* keep */ }
    for (const d of this.deps) {
      let real = d;
      try { real = fs.realpathSync(d); } catch { continue; }
      if (!real.startsWith(realRepo + path.sep) || real !== d) want.add(real);
    }
    for (const [p] of this.externalWatches) {
      if (!want.has(p)) { fs.unwatchFile(p); this.externalWatches.delete(p); }
    }
    for (const p of want) {
      if (this.externalWatches.has(p)) continue;
      const fn = (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs) this.sourceChanged(p); };
      fs.watchFile(p, { interval: 1500, persistent: false }, fn);
      this.externalWatches.set(p, fn);
    }
  }

  sourceChanged(abs) {
    this.pending = true;
    this.emit('pending', { file: abs });
    if (this.settings.autoBuild) this.scheduleBuild();
    else this.emit('state');
  }

  scheduleBuild(delay = 600) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.build().catch(() => {}), delay);
  }

  status() {
    return {
      root: this.root,
      state: this.state,
      pending: this.pending,
      pdf: fs.existsSync(this.pdfPath) ? this.pdfPath : null,
      pdfRel: fs.existsSync(this.pdfPath) ? relPath(this.repo, this.pdfPath) : null,
      version: this.pdfVersion(),
      synctex: !!this.synctexFile(),
      engine: this.directiveEngine || null,
      outDir: relPath(this.repo, this.outDir) || '.',
      auxDir: relPath(this.repo, this.auxDir) || '.',
      ok: this.lastResult ? this.lastResult.ok : null,
      finishedAt: this.lastResult ? this.lastResult.finishedAt : null,
      errors: this.lastResult ? this.lastResult.diagnostics.filter((d) => d.severity === 'error').length : 0,
      warnings: this.lastResult ? this.lastResult.diagnostics.filter((d) => d.severity === 'warning').length : 0,
      buildCount: this.buildCount,
    };
  }

  /** Wait for the current or next build to finish. */
  waitForBuild() {
    if (this.state !== 'building' && !this.queued) return Promise.resolve(this.lastResult);
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  async build() {
    clearTimeout(this.timer);
    if (this.state === 'building') { this.queued = true; return this.waitForBuild(); }
    this.state = 'building';
    this.queued = false;
    const startedAt = Date.now();
    const pendingAtStart = this.pending;
    this.pending = false;
    this.emit('state');
    const cfg = loadConfig();
    const args = [
      '-interaction=nonstopmode', '-file-line-error', '-synctex=1',
      '-e', '$pdf_mode = 1 unless $pdf_mode || $postscript_mode || $dvi_mode;',
      ...this.engineArgs(),
      // Printed before the directories below: .latexmkrc's own output directory, where the PDF is published.
      '-e', 'print STDOUT "WEBAITEX|$out_dir|$aux_dir|$jobname|$pdf_mode\\n";',
      `-outdir=${this.auxDir}`, `-auxdir=${this.auxDir}`,
      ...(this.forceNext ? ['-g'] : []),
      path.basename(this.mainAbs),
    ];
    this.forceNext = false;
    try { fs.mkdirSync(this.auxDir, { recursive: true }); } catch { /* latexmk makes it */ }
    let output = '';
    const code = await new Promise((resolve) => {
      let p;
      try {
        p = spawn(cfg.latexmkPath, args, { cwd: this.mainDir, env: this.buildEnv(), stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (e) { output += String(e); resolve(127); return; }
      this.proc = p;
      p.stdout.on('data', (d) => { output += d; this.emit('output', String(d)); });
      p.stderr.on('data', (d) => { output += d; this.emit('output', String(d)); });
      p.on('error', (e) => { output += `\n${e.message}\n`; resolve(127); });
      p.on('close', (c) => resolve(c));
      setTimeout(() => { try { p.kill('SIGTERM'); } catch { /* gone */ } }, 10 * 60_000).unref();
    });
    this.proc = null;
    this.applyDirs(output);
    let log = '';
    try { log = await fsp.readFile(path.join(this.auxDir, `${this.jobname}.log`), 'utf8'); } catch { /* none */ }
    let diagnostics = parseLog(log, this.mainDir, this.repo);
    try { diagnostics = diagnostics.concat(parseBlg(await fsp.readFile(path.join(this.auxDir, `${this.jobname}.blg`), 'utf8'))); } catch { /* none */ }
    if (code !== 0 && !diagnostics.some((d) => d.severity === 'error')) {
      const tail = output.trim().split('\n').slice(-3).join(' ');
      diagnostics.unshift({ severity: 'error', file: null, line: null, message: `latexmk exited with code ${code}. ${tail}` });
    }
    // latexmk exits 0 without rewriting the PDF when everything is up to date: then nothing is published.
    const pdfOk = fs.existsSync(this.builtPdfPath) && fs.statSync(this.builtPdfPath).mtimeMs >= startedAt - 2000;
    let published = false;
    let publishError = null;
    try { published = await this.publish(); } catch (e) {
      publishError = e;
      diagnostics.unshift({ severity: 'error', file: null, line: null, message: `Could not put the PDF into ${relPath(this.repo, this.outDir) || '.'}: ${e.message}` });
    }
    const ok = code === 0 && !publishError && fs.existsSync(this.pdfPath);
    this.lastResult = { ok, code, startedAt, finishedAt: Date.now(), output, log, diagnostics, pdfUpdated: pdfOk, published };
    if (ok) this.writeEnvRecord();
    this.buildCount += 1;
    const deps = await readDeps(this.mainDir, this.auxDir, this.jobname);
    if (deps.length) { this.deps = new Set(deps); this.deps.add(this.mainAbs); }
    this.watchExternal();
    if (!ok && !pdfOk && pendingAtStart) this.pending = this.pending || false;
    this.state = 'idle';
    this.emit('built', this.lastResult);
    this.emit('state');
    const waiters = this.waiters.splice(0);
    if (this.queued) {
      this.queued = false;
      this.build().then((r) => waiters.forEach((w) => w(r)));
    } else {
      waiters.forEach((w) => w(this.lastResult));
    }
    return this.lastResult;
  }

  dispose() {
    clearTimeout(this.timer);
    for (const [p] of this.externalWatches) fs.unwatchFile(p);
    this.externalWatches.clear();
    if (this.proc) try { this.proc.kill(); } catch { /* gone */ }
  }
}

/** Collect the writable TeX source files of a paper (root plus included files). */
export async function paperSourceFiles(repo, paper) {
  const files = new Set();
  for (const d of paper.deps) {
    if (path.extname(d).toLowerCase() === '.tex') files.add(d);
  }
  // Follow \input graph as well, in case the paper has not been built yet.
  const stack = [paper.mainAbs];
  while (stack.length) {
    const f = stack.pop();
    if (files.has(f) && f !== paper.mainAbs && !fs.existsSync(f)) continue;
    let t;
    try { t = await fsp.readFile(f, 'utf8'); } catch { continue; }
    files.add(f);
    for (const r of referencedFiles(t, paper.mainDir)) if (!files.has(r) && fs.existsSync(r)) { files.add(r); stack.push(r); }
    for (const r of referencedFiles(t, path.dirname(f))) if (!files.has(r) && fs.existsSync(r)) { files.add(r); stack.push(r); }
  }
  return [...files].filter((f) => fs.existsSync(f));
}

export function toRepoRelOrAbs(repo, abs) {
  return abs === repo || abs.startsWith(repo + path.sep) ? relPath(repo, abs) : abs;
}

export { HttpError, LOCAL_DIR };
