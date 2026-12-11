// Editor assistance for TeX sources: \ref / \cite completions for the current
// paper, typeset previews of formulas with the paper's own preamble, and
// \includegraphics resolution the way the paper resolves graphics.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { loadConfig } from './config.js';
import { HttpError, relPath, repoPath } from './files.js';
import { paperSourceFiles, toRepoRelOrAbs } from './papers.js';
import { extractLabels, extractBibResources, parseBib, graphicsPaths, stripTexComments } from '../shared/texrefs.js';
import { directiveProgram } from './encoding.js';
import { texEnv } from './texenv.js';

function buildEnv(paper) {
  if (paper && paper.buildEnv) return paper.buildEnv();
  const cfg = loadConfig();
  const env = texEnv(process.env, cfg);
  if (cfg.texmfHome) env.TEXMFHOME = cfg.texmfHome;
  if (cfg.bibInputs) env.BIBINPUTS = `${cfg.bibInputs}${path.delimiter}${env.BIBINPUTS || ''}`;
  return env;
}

function kpsewhich(name, { cwd, env, format = null }) {
  return new Promise((resolve) => {
    const args = format ? [`-format=${format}`, name] : [name];
    execFile('kpsewhich', args, { cwd, env, timeout: 8000 }, (err, out) => {
      const p = String(out || '').trim().split('\n')[0];
      resolve(!err && p ? path.resolve(cwd, p) : null);
    });
  });
}

const bibCache = new Map(); // abs → { mtimeMs, entries }
async function bibEntries(abs) {
  let st;
  try { st = await fsp.stat(abs); } catch { return []; }
  const c = bibCache.get(abs);
  if (c && c.mtimeMs === st.mtimeMs) return c.entries;
  const entries = parseBib(await fsp.readFile(abs, 'utf8'));
  bibCache.set(abs, { mtimeMs: st.mtimeMs, entries });
  return entries;
}

/**
 * Labels and citation keys of a paper: labels from the root and every file it
 * includes (comments excluded), keys from the bibliography resources it
 * declares, resolved like the build resolves them (TEXMFHOME, BIBINPUTS).
 */
export async function paperCompletions(repo, paper) {
  const files = (await paperSourceFiles(repo, paper)).filter((f) => f.toLowerCase().endsWith('.tex'));
  const labels = [];
  const resources = [];
  for (const f of files) {
    let text;
    try { text = await fsp.readFile(f, 'utf8'); } catch { continue; }
    const lines = text.split('\n');
    for (const l of extractLabels(text)) {
      labels.push({ key: l.key, file: toRepoRelOrAbs(repo, f), line: l.line, context: (lines[l.line - 1] || '').trim().slice(0, 120) });
    }
    resources.push(...extractBibResources(text));
  }
  const env = buildEnv(paper);
  const cites = [];
  const seen = new Set();
  const bibFiles = [];
  for (const r of [...new Set(resources)]) {
    let abs = path.resolve(paper.mainDir, r);
    if (!fs.existsSync(abs)) abs = await kpsewhich(r, { cwd: paper.mainDir, env, format: 'bib' });
    if (!abs) continue;
    bibFiles.push(toRepoRelOrAbs(repo, abs));
    for (const e of await bibEntries(abs)) {
      if (seen.has(e.key)) continue;
      seen.add(e.key);
      cites.push(e);
    }
  }
  const uniq = [];
  const keys = new Set();
  for (const l of labels) if (!keys.has(l.key)) { keys.add(l.key); uniq.push(l); }
  return { labels: uniq, cites, bibFiles };
}

// ---------------------------------------------------------------------------
// Formula previews.

const previewCache = new Map(); // hash → result (most recent last)
const CACHE_MAX = 80;

function preambleOf(paper) {
  if (!paper) return { preamble: '\\documentclass{article}\n\\usepackage{amsmath,amssymb}\n', engine: 'pdflatex', cwd: os.tmpdir() };
  let text = '';
  try { text = fs.readFileSync(paper.mainAbs, 'utf8'); } catch { /* none */ }
  const at = text.search(/\\begin\s*\{document\}/);
  const preamble = at >= 0 ? text.slice(0, at) : '\\documentclass{article}\n\\usepackage{amsmath,amssymb}\n';
  // Only the root's directive chooses the engine; then the project's latexmk mode.
  const mode = paper.pdfMode;
  const engine = directiveProgram(text) || (mode === 5 ? 'xelatex' : mode === 4 ? 'lualatex' : 'pdflatex');
  return { preamble, engine, cwd: paper.mainDir };
}

function runTex(engine, file, { cwd, env, outDir }) {
  return new Promise((resolve) => {
    let out = '';
    let p;
    try {
      p = spawn(engine, ['-interaction=nonstopmode', '-halt-on-error', '-file-line-error', `-output-directory=${outDir}`, file], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) { resolve({ code: 127, out: e.message }); return; }
    p.stdout.on('data', (d) => { out = (out + d).slice(-20000); });
    p.stderr.on('data', (d) => { out = (out + d).slice(-20000); });
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 25000);
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: 127, out: e.message }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, out }); });
  });
}

/**
 * Typeset a formula with the paper's preamble (its macros and packages) and
 * return the one-page PDF (base64); the client crops it to the ink.
 */
export async function mathPreview(repo, paper, tex, { display = false } = {}) {
  const body = tex.trim();
  if (!body || body.length > 20000) throw new HttpError(400, 'Nothing to preview');
  if (/\\(?:input|include|write|immediate|openout|special|directlua)\b/.test(body)) throw new HttpError(400, 'This formula cannot be previewed');
  const { preamble, engine, cwd } = preambleOf(paper);
  const key = crypto.createHash('sha1').update(JSON.stringify([preamble, body, engine, display, (paper && paper.texPaths ? paper.texPaths().texmfHome : loadConfig().texmfHome) || ''])).digest('hex');
  if (previewCache.has(key)) {
    const v = previewCache.get(key);
    previewCache.delete(key);
    previewCache.set(key, v);
    return v;
  }
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'webaitex-math-'));
  try {
    const content = `${preamble}\n\\begin{document}\n\\pagestyle{empty}\\thispagestyle{empty}\n${display ? '' : '\\noindent '}${body}\n\\end{document}\n`;
    const file = path.join(dir, 'formula.tex');
    await fsp.writeFile(file, content);
    const r = await runTex(engine, file, { cwd, env: buildEnv(paper), outDir: dir });
    const pdf = path.join(dir, 'formula.pdf');
    let result;
    if (fs.existsSync(pdf)) result = { pdf: (await fsp.readFile(pdf)).toString('base64'), engine };
    else {
      const err = /^.*?:\d+: (.*)$/m.exec(r.out) || /^! (.*)$/m.exec(r.out);
      result = { error: err ? err[1] : `The formula did not compile (${engine} exited with ${r.code}).`, engine };
    }
    previewCache.set(key, result);
    while (previewCache.size > CACHE_MAX) previewCache.delete(previewCache.keys().next().value);
    return result;
  } finally {
    fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------------------------------------------------------------------------
// Graphics.

const GRAPHIC_EXTS = ['.pdf', '.png', '.jpg', '.jpeg', '.eps', '.svg', '.gif', '.webp'];

/**
 * Resolve \includegraphics{name} as the paper does: relative to the root's
 * directory, then each \graphicspath directory, trying the usual extensions
 * when the name has none.
 */
export async function resolveGraphic(repo, paper, file, name) {
  if (!name || name.length > 500) throw new HttpError(400, 'No graphic name');
  const fileAbs = file ? (path.isAbsolute(file) ? file : repoPath(repo, file)) : null;
  const baseDir = paper ? paper.mainDir : (fileAbs ? path.dirname(fileAbs) : repo);
  const dirs = [''];
  const texts = [];
  if (paper) { try { texts.push(await fsp.readFile(paper.mainAbs, 'utf8')); } catch { /* none */ } }
  if (fileAbs && (!paper || fileAbs !== paper.mainAbs)) { try { texts.push(await fsp.readFile(fileAbs, 'utf8')); } catch { /* none */ } }
  for (const t of texts) dirs.push(...graphicsPaths(stripTexComments(t)));
  const exts = path.extname(name) && GRAPHIC_EXTS.includes(path.extname(name).toLowerCase()) ? [''] : ['', ...GRAPHIC_EXTS];
  for (const d of dirs) {
    for (const e of exts) {
      const abs = path.resolve(baseDir, d, name + e);
      try { if ((await fsp.stat(abs)).isFile()) {
        const ext = path.extname(abs).toLowerCase();
        return { found: true, path: toRepoRelOrAbs(repo, abs), inRepo: abs.startsWith(repo + path.sep), kind: ext === '.pdf' ? 'pdf' : ext === '.eps' ? 'eps' : 'image' };
      } } catch { /* next */ }
    }
  }
  // TeX's own search path (TEXINPUTS / TEXMFHOME).
  const k = await kpsewhich(name, { cwd: baseDir, env: buildEnv(paper) });
  if (k) return { found: true, path: toRepoRelOrAbs(repo, k), inRepo: k.startsWith(repo + path.sep), kind: k.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image' };
  return { found: false, reason: `No file found for “${name}”` };
}

export { relPath };
