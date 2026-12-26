// Papers: root detection, latexmk builds, diagnostics, dependency watching
// and SyncTeX navigation.
import { failureOf } from './buildreport.js';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { spawn, execFile, execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { loadConfig } from './config.js';
import { relPath, repoPath, HttpError, LOCAL_DIR } from './files.js';
import { repoFiles } from './fileindex.js';
import { directiveProgram } from './encoding.js';
import { texEnv } from './texenv.js';
import { readStateFile } from './localstate.js';
import { loadSynctexIndex, synctexIndex, synctexEditQuery, synctexViewQuery } from './synctex.js';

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

/** The SyncTeX file `synctex` reads for a PDF: <name>.synctex(.gz) in the given folder, else beside the PDF. */
export function synctexFileFor(pdf, synctexDir) {
  const job = path.basename(pdf).replace(/\.pdf$/i, '');
  for (const d of [synctexDir, path.dirname(pdf)]) {
    if (!d) continue;
    for (const ext of ['.synctex.gz', '.synctex']) {
      const f = path.join(d, job + ext);
      if (fs.existsSync(f)) return f;
    }
  }
  return null;
}
/** The parsed SyncTeX data for a PDF when it is current; otherwise starts parsing it (for the next query) and returns null. */
function synctexData(pdf, synctexDir) {
  const file = synctexFileFor(pdf, synctexDir);
  if (!file) return null;
  const sx = synctexIndex(file);
  if (!sx) loadSynctexIndex(file);
  return sx;
}

/** The first `max` bytes of a file (uncompressed for a .gz), as text. */
function readHead(file, gz, max = 16384) {
  return new Promise((resolve) => {
    const src = fs.createReadStream(file);
    const s = gz ? src.pipe(zlib.createGunzip()) : src;
    const chunks = [];
    let n = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      src.destroy();
      if (s !== src) s.destroy();
      resolve(Buffer.concat(chunks).toString('utf8'));
    };
    s.on('data', (c) => { chunks.push(c); n += c.length; if (n >= max) finish(); });
    s.on('end', finish);
    s.on('error', finish);
    src.on('error', finish);
  });
}

/**
 * The main file named by the SyncTeX file beside a PDF (`x.synctex.gz` or
 * `x.synctex` next to `x.pdf`): its first `Input:` record, as written there
 * (absolute, or relative to where TeX ran). Null without one.
 */
export async function synctexMainFile(pdfAbs) {
  const base = pdfAbs.replace(/\.pdf$/i, '');
  for (const ext of ['.synctex.gz', '.synctex']) {
    if (!fs.existsSync(base + ext)) continue;
    const m = /^Input:\d+:(.+)$/m.exec(await readHead(base + ext, ext.endsWith('.gz')));
    return m ? m[1].trim() : null;
  }
  return null;
}

/**
 * The paper whose build output a PDF is (0.3.4 §6): the SyncTeX file beside
 * it names a .tex file of the repository, and that paper, once opened, builds
 * to this PDF. Its root, or null (then it is a plain PDF). `getPaper(root)`
 * opens the paper (the repository context's).
 */
export async function paperOfPdf(repo, rel, getPaper) {
  if (!/\.pdf$/i.test(rel)) return null;
  const abs = repoPath(repo, rel);
  const main = await synctexMainFile(abs);
  if (!main) return null;
  const real = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
  const candidates = [];
  if (path.isAbsolute(main)) candidates.push(main);
  else for (let d = path.dirname(abs); ; d = path.dirname(d)) { candidates.push(path.resolve(d, main)); if (d === repo || d === path.dirname(d) || !d.startsWith(repo)) break; }
  const repoReal = real(repo);
  for (const c of candidates) {
    if (!/\.tex$/i.test(c) || !fs.existsSync(c)) continue;
    let root = relPath(repo, path.resolve(c));
    if (root.startsWith('..') || path.isAbsolute(root)) root = relPath(repoReal, real(c));
    if (!root || root.startsWith('..') || path.isAbsolute(root)) return null;
    const p = await getPaper(root);
    return p && real(p.pdfPath) === real(abs) ? root : null;
  }
  return null;
}

// Forward and reverse searches answer from the parsed SyncTeX data
// (server/synctex.js); before it is parsed, or when it cannot be, the
// `synctex` command answers.
export async function synctexForward(pdf, synctexDir, texAbs, line, column = 0) {
  const sx = synctexData(pdf, synctexDir);
  if (sx) return synctexViewQuery(sx, texAbs, line, 0, pdf);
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
  const sx = synctexData(pdf, synctexDir);
  if (sx) {
    const r = synctexEditQuery(sx, page, x, y)[0];
    if (!r || !r.input || !r.line) return null;
    return { input: path.normalize(r.input), line: r.line, column: r.column };
  }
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
// latexmk runs in the main file's folder, so the PDF and the other files go
// where .latexmkrc says (else beside the main file). While an agent builds
// (server/agentbuild.js), the repository's papers are held: changes are only
// marked as pending, a running build is stopped and its result doesn't count,
// and builds resume when the agent's command ends.

/** Stop a build at once: latexmk and the engine it started (its process group). */
function killBuild(p) {
  if (process.platform === 'win32') {
    try { execFile('taskkill', ['/pid', String(p.pid), '/T', '/F'], () => {}); } catch { /* gone */ }
    return;
  }
  try { process.kill(-p.pid, 'SIGKILL'); } catch { try { p.kill('SIGKILL'); } catch { /* gone */ } }
}

// When a status was taken, always increasing (also over a restart): an answer
// to a request can arrive after a newer event, and a page keeps the newer one.
let lastStamp = 0;
const nextStamp = () => { lastStamp = Math.max(lastStamp + 1, Date.now() * 1000); return lastStamp; };

export class Paper extends EventEmitter {
  constructor(repo, root, settings) {
    super();
    this.repo = repo;
    this.settings = settings;
    this.root = root;
    this.opened = false; // open on some page: only then its sources are watched and it builds by itself (update39)
    this.mainAbs = repoPath(repo, root);
    this.mainDir = path.dirname(this.mainAbs);
    this.jobname = path.basename(root, path.extname(root));
    this.outDir = this.mainDir;
    this.auxDir = this.mainDir;
    this.state = 'idle';
    this.pending = false; // sources changed since the last build
    this.queued = false;
    this.lastResult = null; // { ok, startedAt, finishedAt, log, diagnostics }
    this.deps = new Set();
    this.depsKnown = false; // from a good build: complete, even if it is only the main file
    this.externalWatches = new Map(); // a file outside the repository (or a link's target) -> its listener
    this.startedAt = null; // when the last build here began
    this.seen = null; // while it is closed: its sources' times when it was last watched
    this.targets = new Map(); // dependency -> the file it leads to, also while that one is away
    this.proc = null;
    this.waiters = [];
    this.buildCount = 0;
    this.reported = null; // a failed build the pages were told about: { errors, id } (buildreport.js)
    this.held = false; // an agent is building: WebAiTeX doesn't
    this.rerun = false; // a build was asked for (or stopped) while held
  }

  key() { return this.root; }

  /** TEXMFHOME and BIBINPUTS in effect: the repository's (update24), else the global ones. */
  texPaths() {
    const cfg = loadConfig();
    const s = this.settings || {};
    return { texmfHome: s.texmfHome ?? cfg.texmfHome, bibInputs: s.bibInputs ?? cfg.bibInputs };
  }

  buildEnv() {
    const cfg = loadConfig();
    const env = texEnv(process.env, cfg);
    const { texmfHome, bibInputs } = this.texPaths();
    if (texmfHome) env.TEXMFHOME = texmfHome;
    if (bibInputs) env.BIBINPUTS = `${bibInputs}${path.delimiter}${env.BIBINPUTS || ''}`;
    return env;
  }

  /** Settings that change the build output without a source change. */
  envKey() {
    const cfg = loadConfig();
    const { texmfHome, bibInputs } = this.texPaths();
    return JSON.stringify([texmfHome || '', bibInputs || '', cfg.latexmkPath || '', ...(cfg.texBinDir ? [cfg.texBinDir] : [])]);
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
    this.auxDir = m[2] ? path.resolve(this.mainDir, m[2]) : this.outDir;
    if (m[3]) this.jobname = m[3];
  }

  get pdfPath() { return path.join(this.outDir, `${this.jobname}.pdf`); }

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

  synctexDir() {
    const beside = path.join(this.outDir, `${this.jobname}.synctex.gz`);
    if (fs.existsSync(beside)) return null;
    if (fs.existsSync(path.join(this.auxDir, `${this.jobname}.synctex.gz`))) return this.auxDir;
    return null;
  }

  /** Parse the SyncTeX data in the background, so the next search is a lookup. */
  indexSynctex() {
    setTimeout(() => { const f = this.synctexFile(); if (f) loadSynctexIndex(f); }, 50).unref?.();
  }

  synctexFile() {
    for (const d of [this.outDir, this.auxDir]) {
      for (const ext of ['.synctex.gz', '.synctex']) {
        const f = path.join(d, this.jobname + ext);
        if (fs.existsSync(f)) return f;
      }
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
    this.deps = new Set(await readDeps(this.mainDir, this.auxDir, this.jobname));
    this.deps.add(this.mainAbs);
    this.watchExternal();
    // Load diagnostics of a previous build if present.
    try {
      const log = await fsp.readFile(path.join(this.auxDir, `${this.jobname}.log`), 'utf8');
      this.lastResult = { ok: fs.existsSync(this.pdfPath), log: '', diagnostics: parseLog(log, this.mainDir, this.repo), finishedAt: null };
      this.showLast();
    } catch { /* none */ }
    this.indexSynctex();
    // Detect stale output.
    const v = this.pdfVersion();
    const builtWith = this.readEnvRecord()[this.root];
    if (v && builtWith && builtWith !== this.envKey()) { this.pending = true; this.forceNext = true; }
    if (!v || this.changedSince(fs.statSync(this.pdfPath).mtimeMs + 1000).length) this.pending = true;
    if (!this.opened) this.seen = this.times();
  }

  /** The errors of the last build are those the pages show; they are not news. */
  showLast() {
    const { diagnostics } = this.lastResult || {};
    this.reported = diagnostics && diagnostics.some((d) => d.severity === 'error') ? failureOf(diagnostics) : null;
  }

  /** Its sources' modification times (null: gone). */
  times() { return new Map([...this.deps].map((d) => [d, fs.statSync(d, { throwIfNoEntry: false })?.mtimeMs ?? null])); }

  changedSince(ms) { return [...this.times()].filter(([, at]) => at > ms).map(([d]) => d); }

  /**
   * Closed on every device (update39): nothing is watched or built any more.
   * A build that runs goes on to its end; one that waits stays only when
   * `needed` (a review of an agent's changes waits for it).
   */
  close(needed) {
    this.opened = false;
    // (a file outside the repository is polled: its last change may not have been heard yet)
    if (this.startedAt && [...this.externalWatches.keys()].some((f) => fs.statSync(f, { throwIfNoEntry: false })?.mtimeMs > this.startedAt)) this.pending = true;
    this.seen = this.times();
    this.watchExternal();
    if (needed) return;
    clearTimeout(this.timer);
    this.queued = false;
    this.rerun = false;
  }

  /** Opened again: watched, with what changed meanwhile to be built; after the build that runs, if one does. */
  open() {
    this.opened = true;
    this.watchExternal();
    const now = this.times();
    if (this.seen && [...this.seen].some(([d, at]) => now.has(d) && now.get(d) !== at)) this.pending = true;
    this.seen = null;
    const building = this.state === 'building';
    if (!building) this.showLast();
    // (one not built since the server started is built when a page asks for it, or when it changes)
    if (this.startedAt && this.pending && this.settings.autoBuild) { if (building) this.queued = true; else this.scheduleBuild(50); }
    this.emit('state');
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
    if (this.depsKnown || this.deps.size > 1) {
      if (this.deps.has(abs)) return true;
      try { if (this.deps.has(fs.realpathSync(abs))) return true; } catch { /* deleted */ }
      // New source files that may be referenced next build.
      return false;
    }
    return SOURCE_EXTS.includes(path.extname(abs).toLowerCase()) && path.extname(abs) !== '.pdf';
  }

  /** The files its links lead to, outside the repository too: polled while it is open. Another open paper may watch the same file, so each removes only its own listener. */
  watchExternal() {
    const want = new Set();
    const outside = new Set();
    let realRepo = this.repo;
    try { realRepo = fs.realpathSync(this.repo); } catch { /* keep */ }
    for (const d of this.opened ? this.deps : []) {
      let real = this.targets.get(d);
      try { real = fs.realpathSync(d); this.targets.set(d, real); } catch { /* away for now (being replaced, or a disk not there): still watched */ }
      if (!real) continue;
      if (!real.startsWith(realRepo + path.sep)) { want.add(real); outside.add(real); } else if (real !== d) want.add(real);
    }
    for (const [p, fn] of this.externalWatches) {
      if (!want.has(p)) { fs.unwatchFile(p, fn); this.externalWatches.delete(p); }
    }
    for (const p of want) {
      if (this.externalWatches.has(p)) continue;
      const names = () => [p, ...[...this.targets].filter(([, real]) => real === p).map(([d]) => d)];
      const fn = (cur, prev) => { if (cur.mtimeMs !== prev.mtimeMs) this.sourceChanged(p, { outside: outside.has(p) ? names() : null }); };
      fs.watchFile(p, { interval: 1500, persistent: false }, fn);
      this.externalWatches.set(p, fn);
    }
  }

  /** outside: for a file outside the repository, its name there and the links to it. */
  sourceChanged(abs, { outside = null } = {}) {
    this.pending = true;
    if (!this.opened) return; // built once it is opened again
    this.emit('pending', { file: abs, outside });
    if (this.settings.autoBuild && !this.held) this.scheduleBuild();
    else this.emit('state');
  }

  /** Automatic builds were switched on or off: build what waits, or stop waiting to. */
  autoBuildChanged() {
    if (!this.opened) return;
    if (!this.settings.autoBuild) clearTimeout(this.timer);
    else if (this.pending && !this.held && this.state !== 'building') this.scheduleBuild(100);
  }

  /** An agent's build started: stop building until release(). */
  hold() {
    if (this.held) return;
    this.held = true;
    clearTimeout(this.timer);
    if (this.state === 'building' && this.proc) {
      this.aborted = true;
      killBuild(this.proc);
    }
    this.emit('state');
  }

  /** The agent's build ended: build what is pending (latexmk skips a paper the agent just built). */
  release() {
    if (!this.held) return;
    this.held = false;
    if (this.state !== 'building' && (this.rerun || (this.opened && this.pending && this.settings.autoBuild))) {
      this.rerun = false;
      this.scheduleBuild(100);
    }
    this.emit('state');
  }

  scheduleBuild(delay = 600) {
    clearTimeout(this.timer);
    if (this.held) { this.rerun = true; return; }
    this.timer = setTimeout(() => this.build().catch(() => {}), delay);
  }

  status() {
    return {
      root: this.root,
      stamp: nextStamp(),
      state: this.state,
      pending: this.pending,
      held: this.held,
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
      reported: this.reported,
      autoBuild: !!this.settings.autoBuild,
      reviewMode: this.settings.reviewMode || 'direct',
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
    if (this.held) {
      // Built when the agent's build ends.
      this.rerun = true;
      this.emit('state');
      return new Promise((resolve) => this.waiters.push(resolve));
    }
    this.state = 'building';
    this.queued = false;
    this.aborted = false;
    const startedAt = Date.now();
    this.startedAt = startedAt;
    const pendingAtStart = this.pending;
    const forced = !!this.forceNext;
    this.pending = false;
    this.emit('state');
    const cfg = loadConfig();
    const args = [
      '-interaction=nonstopmode', '-file-line-error', '-synctex=1',
      '-e', '$pdf_mode = 1 unless $pdf_mode || $postscript_mode || $dvi_mode;',
      ...this.engineArgs(),
      '-e', 'print STDOUT "WEBAITEX|$out_dir|$aux_dir|$jobname|$pdf_mode\\n";',
      ...(this.forceNext ? ['-g'] : []),
      path.basename(this.mainAbs),
    ];
    this.forceNext = false;
    let output = '';
    const code = await new Promise((resolve) => {
      let p;
      try {
        // Its own process group, so stopping it stops the engine too.
        p = spawn(cfg.latexmkPath, args, { cwd: this.mainDir, env: this.buildEnv(), stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
      } catch (e) { output += String(e); resolve(127); return; }
      this.proc = p;
      p.stdout.on('data', (d) => { output += d; this.emit('output', String(d)); });
      p.stderr.on('data', (d) => { output += d; this.emit('output', String(d)); });
      p.on('error', (e) => { output += `\n${e.message}\n`; resolve(127); });
      p.on('close', (c) => resolve(c));
      setTimeout(() => { if (this.proc === p) killBuild(p); }, 10 * 60_000).unref();
    });
    this.proc = null;
    if (this.aborted) {
      // Stopped for an agent's build: the result doesn't count; it runs again after it.
      this.aborted = false;
      this.queued = false;
      this.pending = this.pending || pendingAtStart;
      this.forceNext = this.forceNext || forced;
      this.state = 'idle';
      if (this.held) this.rerun = true;
      else this.scheduleBuild(100);
      this.emit('state');
      return new Promise((resolve) => this.waiters.push(resolve));
    }
    this.applyDirs(output);
    let log = '';
    try { log = await fsp.readFile(path.join(this.auxDir, `${this.jobname}.log`), 'utf8'); } catch { /* none */ }
    let diagnostics = parseLog(log, this.mainDir, this.repo);
    try { diagnostics = diagnostics.concat(parseBlg(await fsp.readFile(path.join(this.auxDir, `${this.jobname}.blg`), 'utf8'))); } catch { /* none */ }
    if (code !== 0 && !diagnostics.some((d) => d.severity === 'error')) {
      const tail = output.trim().split('\n').slice(-3).join(' ');
      diagnostics.unshift({ severity: 'error', file: null, line: null, message: `latexmk exited with code ${code}. ${tail}` });
    }
    const pdfOk = fs.existsSync(this.pdfPath) && fs.statSync(this.pdfPath).mtimeMs >= startedAt - 2000;
    // latexmk exits 0 without rewriting the PDF when everything is up to date.
    const ok = code === 0 && fs.existsSync(this.pdfPath);
    this.lastResult = { ok, code, startedAt, finishedAt: Date.now(), output, log, diagnostics, pdfUpdated: pdfOk };
    if (ok) this.writeEnvRecord();
    this.buildCount += 1;
    const deps = await readDeps(this.mainDir, this.auxDir, this.jobname);
    // (a failed build may have stopped before reading them all: those known before stay)
    if (deps.length) this.deps = new Set([this.mainAbs, ...deps, ...(ok ? [] : this.deps)]);
    this.depsKnown = ok && deps.length > 0;
    this.watchExternal();
    if (!ok && !pdfOk && pendingAtStart) this.pending = this.pending || false;
    this.state = 'idle';
    this.indexSynctex();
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
    for (const [p, fn] of this.externalWatches) fs.unwatchFile(p, fn);
    this.externalWatches.clear();
    if (this.proc) killBuild(this.proc);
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
