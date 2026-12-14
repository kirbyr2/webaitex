// The project configuration files among what is about to be deleted
// (update29): the paths themselves and, inside folders, every such file
// below them (not inside .git/ and .webaitex-local/, which are listed whole).
import fsp from 'node:fs/promises';
import path from 'node:path';
import { configKind, SKIP_INSIDE } from '../shared/configfiles.js';

const MAX_VISITS = 20000;

/**
 * absPaths: what is to be deleted. Returns { found: [{ path, kind }], others }
 * with each found path shown by show(abs), and others: how many of absPaths
 * aren't configuration files themselves ({ files, folders }).
 */
export async function configFilesIn(absPaths, show = (p) => p) {
  const found = [];
  const others = { files: 0, folders: 0 };
  let visits = 0;
  const walk = async (dir) => {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (++visits > MAX_VISITS) return;
      const abs = path.join(dir, e.name);
      const isDir = e.isDirectory();
      const kind = configKind(e.name, { dir: isDir });
      if (kind) found.push({ path: show(abs), kind });
      if (isDir && !SKIP_INSIDE.has(e.name)) await walk(abs);
    }
  };
  for (const p of absPaths) {
    let st;
    try { st = await fsp.lstat(p); } catch { continue; }
    const isDir = st.isDirectory();
    const kind = configKind(path.basename(p), { dir: isDir });
    if (kind) found.push({ path: show(p), kind });
    else if (isDir) others.folders += 1;
    else others.files += 1;
    if (isDir && !SKIP_INSIDE.has(path.basename(p))) await walk(p);
  }
  return { found, others };
}
