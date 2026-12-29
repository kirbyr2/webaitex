// Hover previews for \ref{key} and \cite{key} in TeX sources: the compiled
// formula, theorem or bibliography entry cropped from the paper's PDF when
// the PDF knows the key (.aux) and SyncTeX locates it; otherwise the source
// (the labelled environment, the BibTeX entry or the \bibitem). Keys are
// resolved from the main file through its nested \input / \include files.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { paperSourceFiles, synctexForward, toRepoRelOrAbs } from './papers.js';
import { paperCompletions } from './texassist.js';
import { extractLabels, environmentAround, bibEntrySource, bibitemSource } from '../shared/texrefs.js';

const MAX_LINES = 40;

/** The .aux text of the build, following \@input{chapter.aux}. */
export async function auxText(p) {
  const out = [];
  const seen = new Set();
  const read = async (f) => {
    if (seen.has(f) || seen.size > 200) return;
    seen.add(f);
    let t;
    try { t = await fsp.readFile(f, 'utf8'); } catch { return; }
    out.push(t);
    for (const m of t.matchAll(/\\@input\{([^}]+)\}/g)) await read(path.resolve(p.auxDir, m[1]));
  };
  await read(path.join(p.auxDir, `${p.jobname}.aux`));
  return out.join('\n');
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Union of the SyncTeX boxes of the given lines on one page (PDF points, top-left origin). */
async function regionFor(p, fileAbs, lines) {
  if (!fs.existsSync(p.pdfPath) || !p.synctexFile()) return null;
  const boxes = [];
  for (const line of lines) {
    let r = [];
    try { r = await synctexForward(p.pdfPath, p.synctexDir(), fileAbs, line, 0); } catch { r = []; }
    for (const b of r) if (b.W > 0 && b.H >= 0) boxes.push(b);
  }
  if (!boxes.length) return null;
  // The page holding most of the boxes (an entry may straddle a page break).
  const pages = new Map();
  for (const b of boxes) pages.set(b.page, (pages.get(b.page) || 0) + 1);
  const page = [...pages.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const on = boxes.filter((b) => b.page === page);
  const x0 = Math.min(...on.map((b) => b.h));
  const x1 = Math.max(...on.map((b) => b.h + b.W));
  const y0 = Math.min(...on.map((b) => b.v - b.H));
  const y1 = Math.max(...on.map((b) => b.v + Math.max(2, b.H * 0.3)));
  const pad = 4;
  return { page, x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), w: x1 - x0 + 2 * pad, h: Math.min(500, y1 - y0 + 2 * pad) };
}

const range = (a, b) => { const out = []; for (let i = a; i <= b && out.length < MAX_LINES; i += 1) out.push(i); return out; };

export async function refPreview(repo, p, { kind, key }) {
  if (typeof key !== 'string' || !key || key.length > 300) return { found: false };
  const files = (await paperSourceFiles(repo, p)).filter((f) => f.toLowerCase().endsWith('.tex'));
  // The main file first, then the files it includes.
  files.sort((a, b) => (a === p.mainAbs ? -1 : b === p.mainAbs ? 1 : 0));
  const aux = await auxText(p);
  const pdfOk = fs.existsSync(p.pdfPath);
  const version = p.pdfVersion();

  if (kind === 'ref') {
    for (const f of files) {
      let text;
      try { text = await fsp.readFile(f, 'utf8'); } catch { continue; }
      const hit = extractLabels(text).find((l) => l.key === key);
      if (!hit) continue;
      const lines = text.split('\n');
      const env = environmentAround(lines, hit.line);
      const [a, b] = env ? [env.begin, env.end] : [Math.max(1, hit.line - 2), Math.min(lines.length, hit.line + 2)];
      const source = { file: toRepoRelOrAbs(repo, f), line: hit.line, begin: a, env: env ? env.env : null, text: lines.slice(a - 1, Math.min(b, a - 1 + MAX_LINES)).join('\n') };
      const inPdf = pdfOk && new RegExp(`\\\\newlabel\\{${escRe(key)}\\}`).test(aux);
      const number = inPdf ? ((new RegExp(`\\\\newlabel\\{${escRe(key)}\\}\\{\\{([^{}]*)\\}`).exec(aux) || [])[1] || null) : null;
      const region = inPdf ? await regionFor(p, f, range(a, b)) : null;
      return { found: true, kind, key, number, source, pdf: region ? { ...region, version } : null, reason: region ? null : (!pdfOk ? 'no-pdf' : !inPdf ? 'not-in-pdf' : 'no-synctex') };
    }
    return { found: false };
  }

  // Citations: \bibitem in the sources (thebibliography), else the .bib entry.
  const inPdf = pdfOk && new RegExp(`\\\\bibcite\\{${escRe(key)}\\}`).test(aux);
  const label = inPdf ? ((new RegExp(`\\\\bibcite\\{${escRe(key)}\\}\\{([^{}]*)\\}`).exec(aux) || [])[1] || null) : null;
  for (const f of files) {
    let text;
    try { text = await fsp.readFile(f, 'utf8'); } catch { continue; }
    const item = bibitemSource(text, key);
    if (!item) continue;
    const region = inPdf ? await regionFor(p, f, range(item.begin, item.end)) : null;
    return { found: true, kind, key, number: label, source: { file: toRepoRelOrAbs(repo, f), line: item.begin, text: item.text }, pdf: region ? { ...region, version } : null, reason: region ? null : (!pdfOk ? 'no-pdf' : !inPdf ? 'not-in-pdf' : 'no-synctex') };
  }
  let source = null;
  const { bibFiles } = await paperCompletions(repo, p);
  for (const bf of bibFiles || []) {
    const abs = path.isAbsolute(bf) ? bf : path.join(repo, bf);
    let text;
    try { text = await fsp.readFile(abs, 'utf8'); } catch { continue; }
    const e = bibEntrySource(text, key);
    if (e) { source = { file: bf, line: e.line, text: e.text.split('\n').slice(0, MAX_LINES).join('\n') }; break; }
  }
  if (!source) return { found: false };
  // The compiled entry: its \bibitem in the generated .bbl, located by SyncTeX.
  let region = null;
  if (inPdf) {
    const bbl = path.join(p.auxDir, `${p.jobname}.bbl`);
    try {
      const item = bibitemSource(await fsp.readFile(bbl, 'utf8'), key);
      if (item) region = await regionFor(p, bbl, range(item.begin, item.end));
    } catch { /* no .bbl */ }
  }
  return { found: true, kind, key, number: label, source, pdf: region ? { ...region, version } : null, reason: region ? null : (!pdfOk ? 'no-pdf' : !inPdf ? 'not-in-pdf' : 'no-synctex') };
}

/**
 * A hover excerpt for a source line of a TeX file (file links in agent
 * replies), or for its lines up to endLine: the compiled region of the PDF
 * around the line, or of just those lines, when SyncTeX locates it, otherwise
 * the source there.
 */
export async function linePreview(repo, p, fileAbs, line, endLine = null) {
  let text = '';
  try { text = await fsp.readFile(fileAbs, 'utf8'); } catch { return { found: false }; }
  const lines = text.split('\n');
  const n = Math.max(1, Math.min(lines.length, Number(line) || 1));
  const last = Math.min(lines.length, Number(endLine) || 0);
  const a = last ? n : Math.max(1, n - 2);
  const b = last ? Math.max(n, Math.min(last, n + MAX_LINES - 1)) : Math.min(lines.length, n + 2);
  const source = { file: toRepoRelOrAbs(repo, fileAbs), line: n, begin: a, text: lines.slice(a - 1, b).join('\n') };
  // The preamble has no place in the PDF (update40): SyncTeX would name the nearest line of the text instead.
  const begin = lines.findIndex((l) => /^(?:[^%\\]|\\.)*\\begin\s*\{document\}/.test(l)) + 1;
  const from = Math.max(a, begin);
  const region = from <= b && n >= begin && fs.existsSync(p.pdfPath) ? await regionFor(p, fileAbs, range(from, b)) : null;
  return { found: true, source, pdf: region ? { ...region, version: p.pdfVersion() } : null };
}
