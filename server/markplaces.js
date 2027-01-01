// The places an agent's reply talks about, for marking them in the PDF
// (update46, item 7): the words its links quote, found in the sources, with
// what stands around them and the pages to look on. The browser finds them
// there in the PDF's own text (web/pdf/marking.js).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { texGlyphs } from '../shared/texglyphs.js';
import { findWords } from '../shared/markwords.js';
import { synctexForward } from './papers.js';

const AROUND = 300; // the signs given on each side
export const MAX_LINKS = 100;
const read = new Map(); // a file's signs, for the next link and the next build

function glyphsOf(abs, text, stamp, macros) {
  const key = `${abs}|${stamp}|${macros.version}`;
  let g = read.get(key);
  if (!g) {
    g = texGlyphs(text, { defs: macros.defs });
    for (const k of read.keys()) if (k.startsWith(`${abs}|`) || read.size >= 8) read.delete(k);
    read.set(key, g);
  }
  return g;
}

/** The slides of a presentation: the pages of each, when it has steps ([[first, last], …]), or null. */
function slidesOf(p) {
  for (const d of [p.auxDir, p.outDir]) {
    let t;
    try { t = fs.readFileSync(path.join(d, `${p.jobname}.nav`), 'utf8'); } catch { continue; }
    const r = [...t.matchAll(/\\beamer@framepages \{(\d+)\}\{(\d+)\}/g)].map((m) => [Number(m[1]), Number(m[2])]);
    if (r.length) return r;
  }
  return null;
}

/** Whether a build that will take in the sources' last changes runs or is about to. */
function building(p) {
  const s = p.status();
  if (s.state === 'building' || (s.held && (s.pending || p.rerun))) return true;
  if (!s.autoBuild || !p.opened) return false;
  const since = p.startedAt || (s.pdf ? fs.statSync(s.pdf, { throwIfNoEntry: false })?.mtimeMs + 1000 : 0) || 0;
  return s.pending || p.changedSince(since).length > 0;
}

/**
 * links: [{ file (from the repository), line, endLine, words, memory }].
 * Returns { version, building, slides, places }, a place for each link:
 *   { elsewhere: true }      a file this paper doesn't use
 *   { missing }              the words aren't in the file, or it isn't clear which are meant
 *   { near, a, b, others, whole, displays, pages, memory, line }
 *       near: the signs around and of the words, which are near[a..b);
 *       others: the same signs elsewhere in near; whole: the formulas they
 *       are in, taken as a whole; displays: the displayed ones of them, { a, b,
 *       rows: where its rows begin }; pages: where SyncTeX says they are
 */
export async function markPlaces(repo, p, index, links) {
  const busy = building(p);
  const version = p.pdfVersion();
  const pdf = fs.existsSync(p.pdfPath);
  const own = new Set(index.filesOf(p.root));
  const macros = index.macros(p.root);
  const files = new Map();
  const load = async (rel) => {
    if (!files.has(rel)) {
      const abs = path.join(repo, rel);
      files.set(rel, (async () => {
        try {
          const [text, st] = await Promise.all([fsp.readFile(abs, 'utf8'), fsp.stat(abs)]);
          return { abs, text, g: glyphsOf(abs, text, `${st.mtimeMs}:${st.size}`, macros) };
        } catch { return null; }
      })());
    }
    return files.get(rel);
  };
  const places = [];
  for (const l of links) {
    const rel = path.normalize(String(l.file || ''));
    if (!own.has(rel)) { places.push({ elsewhere: true }); continue; }
    const f = await load(rel);
    if (!f) { places.push({ missing: 'none' }); continue; }
    const line = Number(l.line) || null;
    const r = findWords(f.text, f.g, l.words, { from: line, to: Math.max(line || 0, Number(l.endLine) || 0) || null, memory: l.memory || null, tex: true, defs: macros.defs });
    if (r.missing) { places.push(r); continue; }
    places.push(await place(p, f, r, pdf));
  }
  return { version, building: busy, slides: slidesOf(p), places };
}

async function place(p, f, { s, e, a, b, memory }, pdf) {
  const { g, text } = f;
  const before = g.formulas.find((x) => x.a <= a && a < x.b);
  const after = g.formulas.find((x) => x.a < b && b <= x.b);
  const wa = before ? before.a : a;
  const wb = after ? after.b : b;
  const from = Math.max(0, wa - AROUND);
  const near = g.c.slice(from, wb + AROUND);
  const core = g.c.slice(a, b);
  const others = [];
  for (let i = near.indexOf(core); i >= 0 && others.length < 200; i = near.indexOf(core, i + 1)) if (i !== a - from) others.push([i, i + core.length]);
  const displays = [...new Set([before, after])].filter((x) => x && x.display).map((x) => ({ a: x.a - from, b: x.b - from, rows: x.rows.map((r) => r - from) }));
  const lineAt = (i) => { let n = 1; for (let k = text.indexOf('\n'); k >= 0 && k < i; k = text.indexOf('\n', k + 1)) n += 1; return n; };
  const line = lineAt(s);
  // SyncTeX knows a displayed formula by its last line, and a slide by its \end{frame}.
  const lines = new Set([line, lineAt(e - 1)]);
  for (const x of [before, after]) if (x && x.display) lines.add(lineAt(x.e - 1));
  const end = text.indexOf('\\end{frame}', e);
  const next = text.indexOf('\\begin{frame}', e);
  const slide = end >= 0 && (next < 0 || end < next);
  if (slide) lines.add(lineAt(end));
  const pages = new Set();
  if (pdf) for (const n of lines) { try { for (const r of await synctexForward(p.pdfPath, p.synctexDir(), f.abs, n, 0)) pages.add(r.page); } catch { /* no SyncTeX: every page is looked through */ } }
  return { near, a: a - from, b: b - from, others, whole: before || after ? [wa - from, wb - from] : null, displays, pages: [...pages].sort((x, y) => x - y).slice(0, 12), memory, line };
}
