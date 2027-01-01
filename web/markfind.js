// Where the words are that links of a reply quote (update46, item 7): in a
// paper's PDF by way of its source (server/markplaces.js, pdf/marking.js), in
// a Markdown file directly.
import { api } from './api.js';
import { getState } from './store.js';
import { findWords, mdGlyphs } from '../shared/markwords.js';

export const pdfUrl = (repo, root, version) => api.url('/api/paper/pdf', { repo, root, v: version });

/** The places of links ({ file, line, endLine, words, memory }) in the sources: of the paper `root`, or of each file's own, `roots` first. */
export const inSources = (repo, links, { root = null, roots = [] } = {}) => api.post('/api/paper/mark-places', {
  repo, ...(root ? { root } : { roots }), links: links.map(({ file, line, endLine, words, memory }) => ({ file, line, endLine, words, memory: memory || null })),
});

/**
 * Those places in a PDF: [spots or null], a spot being { size, rows: [{ page,
 * x, w, y, top, bottom }], beside: { side, x } } (pdf/marking.js).
 */
export async function inPdf(url, places, slides, wanted = () => true) {
  const [{ loadDocument, pdfjsLib }, { pageGlyphs }, { locate, besideText }] = await Promise.all([import('./pdf/pdf.js'), import('./pdf/glyphs.js'), import('./pdf/marking.js')]);
  const doc = await loadDocument(url);
  const read = (p) => pageGlyphs(pdfjsLib, doc, p);
  const out = [];
  for (const place of places) {
    if (!wanted()) return null;
    const spots = await locate(place, doc.numPages, read, slides);
    for (const s of spots || []) s.beside = besideText(await read(s.rows[0].page), s.rows[0]);
    out.push(spots);
  }
  return out;
}

/** Where a link's words are in a paper's PDF: [{ page, x, y, w, h }], or null (then its lines are shown as they were). */
export async function wordsInPdf(root, link) {
  const { repo } = getState();
  const r = await inSources(repo.path, [link], { root });
  const { version, slides } = r.papers[root] || {};
  if (!version || r.places[0].missing || r.places[0].elsewhere) return null;
  const [spots] = (await inPdf(pdfUrl(repo.path, root, version), r.places, slides)) || [];
  return spots && spots[0].rows.map((q) => ({ page: q.page, x: q.x, y: q.top, w: q.w, h: q.bottom - q.top }));
}

const kept = { text: null, glyphs: null };
/** A link's words in a Markdown text: { a, b, memory }, or { missing }. */
export function wordsInMarkdown(text, link) {
  if (kept.text !== text) { kept.glyphs = mdGlyphs(text); kept.text = text; }
  const r = findWords(text, kept.glyphs, link.words, { from: link.line, to: link.endLine || link.line, memory: link.memory || null });
  return r.missing ? { missing: r.missing } : { a: r.s, b: r.e, memory: r.memory };
}
