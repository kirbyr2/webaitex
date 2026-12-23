// The files the server itself writes, always for a person at a page: an edit
// saved, an undo, a rejected change, an upload. The file watcher sees those
// like any other change; this tells them from what an agent or another
// program wrote.
import fs from 'node:fs';

const MAX = 5000;
const written = new Map(); // absolute path -> 'writing' | its mtimeMs after | null (deleted)

const mtimeOf = (abs) => { try { return fs.statSync(abs).mtimeMs; } catch { return null; } };

/** Run fn(), which writes, moves or deletes these files. */
export async function ownWrite(paths, fn) {
  const list = [].concat(paths);
  for (const p of list) { written.delete(p); written.set(p, 'writing'); }
  try { return await fn(); } finally {
    for (const p of list) written.set(p, mtimeOf(p));
    for (const p of written.keys()) { if (written.size <= MAX) break; written.delete(p); }
  }
}

/** Whether a file is still as the server left it. */
export function isOwnWrite(abs) {
  if (!written.has(abs)) return false;
  const at = written.get(abs);
  return at === 'writing' || at === mtimeOf(abs);
}
