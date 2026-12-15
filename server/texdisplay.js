// A paper's display tables for the chat and the Markdown preview (update35):
// its macros (the preamble and the repository's own files it loads: a local
// .sty through \usepackage, \input files), the packages it loads, and its
// build's .aux index. Each part has a version; the browser fetches a table
// once and again only when a version changes (a macro file saved, a build
// finished), and does every rewrite itself. Nothing is written anywhere.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { toRepoRelOrAbs } from './papers.js';
import { auxText } from './texrefpreview.js';
import { preambleOf, parseDefinitions, parsePackages, parseAux } from '../shared/texdisplay.js';

const MAX_FILES = 40;
const MAX_BYTES = 2 * 1024 * 1024;
const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

/** A file of the repository (or next to the main file) named by \input or \usepackage, or null. */
function localFile(repo, dirs, name, ext) {
  const base = name.endsWith(ext) ? name : `${name}${ext}`;
  for (const d of [...dirs, repo]) {
    const f = path.resolve(d, base);
    if ((f === repo || f.startsWith(repo + path.sep)) && fs.existsSync(f) && fs.statSync(f).isFile()) return f;
  }
  return null;
}

/**
 * The macro part: { defs, packages, files (repository-relative), version }.
 * Reads the main file's preamble, then the local files it loads, depth first.
 */
export async function paperMacros(repo, p) {
  const defs = [];
  const packages = {};
  const files = [];
  const stamps = [];
  const seen = new Set();
  const visit = async (f) => {
    if (seen.has(f) || seen.size >= MAX_FILES) return;
    seen.add(f);
    let text;
    try {
      const st = await fsp.stat(f);
      if (st.size > MAX_BYTES) return;
      stamps.push(`${f}:${Math.round(st.mtimeMs)}:${st.size}`);
      text = await fsp.readFile(f, 'utf8');
    } catch { return; }
    files.push(toRepoRelOrAbs(repo, f));
    const pre = preambleOf(text); // a .sty or an \input file has no \begin{document}: all of it
    // Definitions in order, with the files loaded at their place.
    const dir = path.dirname(f);
    const loads = [];
    for (const m of pre.matchAll(/\\(?:input|include)\s*\{([^}]+)\}|\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{([^}]*)\}/g)) {
      if (m[1]) loads.push({ at: m.index, f: localFile(repo, [p.mainDir, dir], m[1].trim(), '.tex') });
      else for (const n of m[2].split(',')) if (n.trim()) loads.push({ at: m.index, f: localFile(repo, [dir, p.mainDir], n.trim(), '.sty') });
    }
    Object.assign(packages, parsePackages(pre));
    let from = 0;
    for (const l of loads) {
      defs.push(...parseDefinitions(pre.slice(from, l.at)));
      from = l.at;
      if (l.f) await visit(l.f);
    }
    defs.push(...parseDefinitions(pre.slice(from)));
  };
  await visit(p.mainAbs);
  return { defs, packages, files, version: hash(stamps.join('\n')) };
}

/** The .aux part: { labels, cites, version }. */
export async function paperAux(p) {
  const text = await auxText(p);
  const { labels, cites } = parseAux(text);
  return { labels, cites, version: hash(text) };
}

/** The whole table of a paper. */
export async function displayTable(repo, p) {
  const [macros, aux] = await Promise.all([paperMacros(repo, p), paperAux(p)]);
  return {
    root: p.root,
    macrosVersion: macros.version, defs: macros.defs, packages: macros.packages, files: macros.files,
    auxVersion: aux.version, labels: aux.labels, cites: aux.cites,
  };
}
