// Trimmed reading, per PDF path (.webaitex-local/pdf-margins.json):
// { "<path>": { sides, fixed, W, H, t, b, l, r } } (web/pdf/trim.js
// marginsRecord). sides: 'whole', 'align', 'auto' or 'none' as chosen (a Trim
// button, a side dragged, the automatic alignment of a two-sided document
// or its Undo), null while not decided; fixed: the edges set by hand, whose
// positions in points from the page edges W × H follow. They belong to the
// document, so every device reads them, and they outlast rebuilds. A file in
// an earlier shape is not read (it is discarded).
import path from 'node:path';
import { LOCAL_DIR, ensureLocalDir } from './files.js';
import { readStateFile, isObject } from './localstate.js';
import { writeJsonAtomic } from './config.js';

const file = (repo) => path.join(repo, LOCAL_DIR, 'pdf-margins.json');
const num = (v, max) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;

const SIDES = ['whole', 'align', 'auto', 'none']; // 'none': No trim, the whole page
const KEYS = ['t', 'b', 'l', 'r'];

/** A valid record, or null. */
export function validMargins(m) {
  if (!isObject(m) || !('sides' in m) || !(m.sides === null || SIDES.includes(m.sides))) return null;
  if (!Array.isArray(m.fixed) || m.fixed.some((k) => !KEYS.includes(k)) || new Set(m.fixed).size !== m.fixed.length) return null;
  const fixed = KEYS.filter((k) => m.fixed.includes(k));
  if (!fixed.length) return m.sides ? { sides: m.sides, fixed: [] } : null;
  if (!num(m.W, 20000) || !num(m.H, 20000)) return null;
  if (!num(m.t, m.H) || !num(m.b, m.H) || !num(m.l, m.W) || !num(m.r, m.W) || m.t + m.b >= m.H || m.l + m.r >= m.W) return null;
  return { sides: m.sides, fixed, W: m.W, H: m.H, t: m.t, b: m.b, l: m.l, r: m.r };
}

export function readMargins(repo) {
  const valid = (v) => isObject(v) && Object.values(v).every((m) => validMargins(m));
  return readStateFile(file(repo), { validate: valid, localDir: path.join(repo, LOCAL_DIR) }) || {};
}

/** Save (or with null, forget) one PDF's margins. */
export function writeMargins(repo, rel, margins) {
  const all = readMargins(repo);
  if (margins) all[rel] = margins; else delete all[rel];
  ensureLocalDir(repo);
  writeJsonAtomic(file(repo), all, 0o644);
  return all;
}
