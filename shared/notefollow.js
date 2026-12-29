// A Note follows the code it quotes (0.4.0 §7). A Note keeps where its quote
// is (texSource: the stored lines and the quote's offsets in them; a point
// Note's texPoint), and each change of the file's text moves it: text typed at
// either end of the quote belongs to it; a quote deleted whole leaves a point
// Note at that place (quoteDeleted); a change within the quote marks the Note
// edited (codeEdited, with the PDF version it was made on). Changes are
// CodeMirror ChangeSets over the file's documents (Text). Shared by the
// browser (web/notes.js) and the tests.
import { sentRange } from './texquote.js';

/** Where `src` (a texSource snapshot) starts in `doc`, or null when the snapshot doesn't match it. */
export function snapshotStart(doc, src) {
  if (!doc || !src || !(src.line >= 1) || src.line > doc.lines) return null;
  const at = doc.line(src.line).from;
  return doc.sliceString(at, at + src.text.length) === src.text ? at : null;
}

/** The patch a change of `path` makes to Note `n`, or null. */
export function followEdit(n, path, changes, startDoc, doc, version = null) {
  if (!n) return null;
  const edited = { codeEdited: true, editedVersion: version };
  if (n.kind === 'point') {
    const p = n.texPoint;
    if (!p || p.file !== path || !(p.line >= 1) || p.line > startDoc.lines) return null;
    const l = startDoc.line(p.line);
    if (l.text !== p.text) return null;
    let any = false;
    let hit = false;
    changes.iterChangedRanges((fA, tA) => { if (fA <= l.to) any = true; if (fA <= l.to && tA >= l.from) hit = true; });
    if (!any) return null;
    const at = changes.mapPos(l.from + Math.min(p.column || 0, l.length), -1);
    const nl = doc.lineAt(at);
    return { texPoint: { ...p, line: nl.number, column: at - nl.from, text: nl.text }, source: n.source ? { ...n.source, startLine: nl.number, endLine: nl.number } : n.source, ...(hit ? edited : {}) };
  }
  const src = n.texSource;
  if (!src || src.file !== path) return null;
  const at = snapshotStart(startDoc, src);
  if (at == null) return null;
  const end = at + src.text.length;
  const [a, b] = sentRange(n);
  let any = false;
  let hit = false;
  changes.iterChangedRanges((fA, tA) => { if (fA <= end) any = true; if (fA <= at + b && tA >= at + a) hit = true; });
  if (!any) return null;
  const map = (x, assoc) => changes.mapPos(at + x, assoc);
  const A = map(a, -1);
  const B = map(b, 1);
  if (B <= A) {
    // A Note on a Markdown preview (update25): it stays, with its Preview text and screenshot; Code is gone.
    if (n.preview) return { ...edited, texSource: null, texRange: null, quoteDeleted: true };
    // The whole quote deleted: a point Note at that place.
    const ln = doc.lineAt(A);
    const r = n.kind === 'rect' && n.rect ? n.rect : (n.rects || []).find((x) => x.page === n.page) || null;
    return {
      ...edited, kind: 'point', parts: null, pieces: null, point: r ? { x: r.x, y: r.y + Math.min(8, r.h / 2) } : { x: 40, y: 40 },
      texPoint: { file: path, line: ln.number, column: A - ln.from, text: ln.text }, texSource: null, texRange: null,
      quote: '', quoteDeleted: true, quoteAs: null, capture: null,
      source: n.source ? { ...n.source, startLine: ln.number, endLine: ln.number } : n.source,
    };
  }
  const W0 = doc.lineAt(map(0, -1)).from;
  const W1 = doc.lineAt(map(src.text.length, 1)).to;
  let qs = map(src.qs, -1) - W0;
  let qe = map(src.qe, 1) - W0;
  if (qe <= qs) { qs = A - W0; qe = B - W0; }
  const range = n.texRange && (A - W0 !== qs || B - W0 !== qe) ? [A - W0, B - W0] : null;
  let last = B;
  while (last > A + 1 && /\s/.test(doc.sliceString(last - 1, last))) last -= 1;
  return {
    texSource: { ...src, line: doc.lineAt(W0).number, text: doc.sliceString(W0, W1), qs, qe },
    texRange: range,
    source: n.source ? { ...n.source, startLine: doc.lineAt(A).number, endLine: doc.lineAt(last - 1).number } : n.source,
    ...(hit ? edited : {}),
  };
}
