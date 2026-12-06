// Margins adjusted by hand in trimmed reading, per PDF path
// (.webaitex-local/pdf-margins.json): { "<path>": { t, b, l, r, twoside, W, H, fixed } }
// in points from the page edges (web/pdf/trim.js). They belong to the
// document, so every device reads them, and they outlast rebuilds.
import path from 'node:path';
import { LOCAL_DIR, ensureLocalDir } from './files.js';
import { readStateFile, isObject } from './localstate.js';
import { writeJsonAtomic } from './config.js';

const file = (repo) => path.join(repo, LOCAL_DIR, 'pdf-margins.json');
const num = (v, max) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max;

/** A valid margin model, or null. */
export function validMargins(m) {
  if (!isObject(m) || typeof m.twoside !== 'boolean' || !num(m.W, 20000) || !num(m.H, 20000)) return null;
  if (!num(m.t, m.H) || !num(m.b, m.H) || !num(m.l, m.W) || !num(m.r, m.W) || m.t + m.b >= m.H || m.l + m.r >= m.W) return null;
  // The edges set by hand (the others follow the automatic trim).
  const keys = ['t', 'b', 'l', 'r'];
  if (!Array.isArray(m.fixed) || !m.fixed.length || m.fixed.some((k) => !keys.includes(k)) || new Set(m.fixed).size !== m.fixed.length) return null;
  return { t: m.t, b: m.b, l: m.l, r: m.r, twoside: m.twoside, W: m.W, H: m.H, fixed: keys.filter((k) => m.fixed.includes(k)) };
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
