// A paper's display tables for the chat and the Markdown preview (update35,
// update37): its macros (the preamble, the repository's own files it loads
// and its chapters, in TeX's order and scopes), the packages it loads, and
// its build's .aux index; and, for a Note, the papers its file belongs to
// with the macros in effect at its lines. From the repository's TeX index
// (texindex.js). Each part has a version; the browser fetches a table once
// and again only when a version changes (a source saved, a build finished),
// and does every rewrite itself. Sources are never written.
import crypto from 'node:crypto';

const hash = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);

/** The macro part, in general or at a file's lines: { defs, packages, files (repository-relative), version }. */
export const paperMacros = (ix, root, at = null) => ix.macros(root, at);

/**
 * The numbers part: { labels, cites, version }, with sourceLabels and
 * sourceCites, the keys the sources have but the last build doesn't know.
 */
export function paperAux(ix, p) {
  const { labels, cites, version } = ix.aux(p);
  const src = ix.keys(p.root);
  const sourceLabels = Object.keys(src.labels).filter((k) => !Object.hasOwn(labels, k));
  const sourceCites = Object.keys(src.cites).filter((k) => !Object.hasOwn(cites, k));
  return { labels, cites, sourceLabels, sourceCites, version: hash(JSON.stringify([version, sourceLabels, sourceCites])) };
}

/** The whole table of a paper; { same: true } when the browser has it: have [macrosVersion, auxVersion]. */
export function displayTable(ix, p, have = null) {
  const macros = paperMacros(ix, p.root);
  const aux = paperAux(ix, p);
  if (Array.isArray(have) && have[0] === macros.version && have[1] === aux.version) return { same: true };
  return {
    root: p.root,
    macrosVersion: macros.version, defs: macros.defs, packages: macros.packages, files: macros.files,
    auxVersion: aux.version, labels: aux.labels, cites: aux.cites, sourceLabels: aux.sourceLabels, sourceCites: aux.sourceCites,
  };
}

/**
 * The papers of Notes: for each { file, start, end, pdf } its papers with
 * the macros at its lines: [{ roots: [{ root, macrosVersion, defs, packages,
 * files }], exact }]. exact: the first one is the Note's own (its PDF says
 * so); otherwise the reader's order decides between several. The same macros
 * are sent once: a later one of equal version has no defs.
 */
export async function noteTables(ix, notes, { deps, paperOfPdf }) {
  const out = [];
  const sent = new Set();
  for (const n of notes) {
    let { roots } = await ix.rootsOf(n.file, { deps });
    let exact = roots.length === 1;
    if (roots.length !== 1 && n.pdf) {
      const own = await paperOfPdf(n.pdf).catch(() => null);
      if (own) { roots = [own, ...roots.filter((r) => r !== own)]; exact = true; }
    }
    out.push({
      exact,
      roots: roots.slice(0, 20).map((root) => {
        const m = ix.macros(root, n.start ? { file: n.file, start: n.start, end: n.end || n.start } : null);
        const first = !sent.has(m.version);
        sent.add(m.version);
        return { root, macrosVersion: m.version, files: m.files, ...(first ? { defs: m.defs, packages: m.packages } : {}) };
      }),
    });
  }
  return out;
}
