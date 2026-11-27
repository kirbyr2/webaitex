// Share links: a random UUID v4 bound server-side to a repository and a
// repository-relative file. Records live in shares.json in the global
// configuration directory (written atomically, service account only). A
// revoked, expired or orphaned record is removed; a path-free tombstone keeps
// the reason for the status page for a while.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { CONFIG_DIR } from './config.js';

const FILE = () => path.join(CONFIG_DIR, 'shares.json');
const TOMBSTONE_MS = 30 * 24 * 3600 * 1000;
export const LIFETIMES = { '1h': 3600e3, '5h': 5 * 3600e3, '24h': 24 * 3600e3, '1w': 7 * 24 * 3600e3, '1m': 30 * 24 * 3600e3, permanent: null };
const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function load() {
  try {
    const v = JSON.parse(fs.readFileSync(FILE(), 'utf8'));
    return { shares: v.shares || {}, gone: v.gone || {} };
  } catch { return { shares: {}, gone: {} }; }
}
function save(db) {
  const tmp = `${FILE()}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}

/** Drop expired records (tombstoned) and old tombstones. */
function sweep(db, now = Date.now()) {
  let changed = false;
  for (const [id, s] of Object.entries(db.shares)) {
    if (s.expiresAt && now > s.expiresAt) { delete db.shares[id]; db.gone[id] = { reason: 'expired', at: now }; changed = true; }
  }
  for (const [id, g] of Object.entries(db.gone)) if (now - g.at > TOMBSTONE_MS) { delete db.gone[id]; changed = true; }
  return changed;
}

export function fileKind(rel) {
  const n = rel.toLowerCase();
  if (n.endsWith('.tex')) return 'tex';
  if (/\.(md|markdown)$/.test(n)) return 'markdown';
  if (/\.html?$/.test(n)) return 'html';
  if (n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.djvu') || n.endsWith('.djv')) return 'djvu';
  return 'other';
}

export function createShare({ repo, rel, lifetime = '24h', root = null }) {
  if (!Object.prototype.hasOwnProperty.call(LIFETIMES, lifetime)) throw new Error('Unknown lifetime');
  const db = load();
  sweep(db);
  const id = crypto.randomUUID();
  const now = Date.now();
  db.shares[id] = { id, repo, rel, root, kind: fileKind(rel), createdAt: now, expiresAt: LIFETIMES[lifetime] ? now + LIFETIMES[lifetime] : null, lifetime };
  save(db);
  return db.shares[id];
}

export function listShares() {
  const db = load();
  if (sweep(db)) save(db);
  return Object.values(db.shares).sort((a, b) => b.createdAt - a.createdAt);
}

function bury(db, id, reason) {
  if (!db.shares[id]) return false;
  delete db.shares[id];
  db.gone[id] = { reason, at: Date.now() };
  return true;
}

export function revokeShare(id) {
  const db = load();
  const ok = bury(db, id, 'revoked');
  if (ok) save(db);
  return ok;
}

/** Deleting, renaming or moving removes the original path: its shares end. */
export function revokeForPath(absPath) {
  const db = load();
  let changed = false;
  for (const s of Object.values(db.shares)) {
    const p = path.join(s.repo, s.rel);
    if (p === absPath || p.startsWith(absPath + path.sep) || s.repo === absPath || s.repo.startsWith(absPath + path.sep)) changed = bury(db, s.id, 'missing') || changed;
  }
  if (changed) save(db);
  return changed;
}

/**
 * The live share for an id, checked on every access:
 * { share } | { status: 'expired' | 'revoked' | 'missing' | 'invalid' }.
 */
export function resolveShare(id) {
  if (!UUID_V4.test(String(id || ''))) return { status: 'invalid' };
  const db = load();
  const changed = sweep(db);
  const s = db.shares[id];
  if (!s) { if (changed) save(db); return { status: (db.gone[id] && db.gone[id].reason) || 'invalid' }; }
  const abs = path.join(s.repo, s.rel);
  let ok = false;
  try { ok = fs.statSync(abs).isFile(); } catch { ok = false; }
  if (!ok) { bury(db, id, 'missing'); save(db); return { status: 'missing' }; }
  if (changed) save(db);
  return { share: s, abs };
}
