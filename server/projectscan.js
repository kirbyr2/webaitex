// Finds the projects below a folder (update46): every folder with a
// .webaitex-local/, at any depth, and what the Projects table shows of each.
// Runs in a process of its own, at a low priority, started for each look
// (projects.js): a large folder holds up nothing else. It changes no file.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { LOCAL_DIR } from './basics.js';
import { isGitRepo, relPath, walkFiles } from './files.js';
import { projectFiles } from './git.js';
import { findType, peekType } from './repotype.js';
import { peekNotes } from './projectnotes.js';
import { isBuildName, extOf } from '../shared/filekind.js';
import { isSystemFile } from '../shared/sysfiles.js';

/** What a build writes beyond the common names (filekind.js). */
const BUILT = new Set(['.pdf', '.idx', '.ind', '.ilg', '.glo', '.gls', '.glg', '.ist', '.acn', '.acr', '.alg', '.thm', '.loe', '.lol', '.tmp', '.maf', '.mtc', '.ptc', '.pygtex', '.pygstyle']);
const isSource = (rel) => { const name = rel.split('/').pop(); return !rel.split('/').includes(LOCAL_DIR) && !BUILT.has(extOf(name)) && !isBuildName(name) && !/\.synctex\(busy\)$/.test(name) && !isSystemFile(name); };

/** Runs fn over a list, a few at a time. */
async function each(list, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const x = list[i]; i += 1; await fn(x); } }));
}

/** Every project below root, and the folders that can't be read. Hidden folders, node_modules, links and `skip` are not searched. */
async function find(root, skip) {
  const found = [];
  const unreadable = [];
  let level = [root];
  while (level.length) {
    const next = [];
    await each(level, 16, async (dir) => {
      let entries;
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') unreadable.push(dir); return; }
      for (const e of entries) {
        if (!e.isDirectory()) continue;
        if (e.name === LOCAL_DIR) { if (dir !== root) found.push(dir); continue; }
        if (e.name.startsWith('.') || e.name === 'node_modules') continue;
        const p = path.join(dir, e.name);
        if (!skip.includes(p)) next.push(p);
      }
    });
    level = next;
  }
  return { found, unreadable };
}

async function look(root, dir, inGit) {
  // What Git ignores doesn't count; in a folder that Git knows nothing of, everything but hidden folders does.
  const files = inGit || (await walkFiles(dir)).map((f) => relPath(dir, f)).filter((f) => !f.split('/').slice(0, -1).some((s) => s.startsWith('.')));
  const there = [];
  let changed = null;
  await each(files, 16, async (f) => {
    let st;
    try { st = await fsp.stat(path.join(dir, f)); } catch { return; } // (deleted, but not yet in Git)
    if (!st.isFile()) return; // (a repository in it)
    there.push(f);
    if (isSource(f) && (changed === null || st.mtimeMs > changed)) changed = st.mtimeMs;
  });
  return {
    path: dir, name: path.basename(dir), location: relPath(root, path.dirname(dir)), isRepo: isGitRepo(dir),
    type: peekType(dir) || (await findType(dir, there)) || 'code', changed, ...peekNotes(dir),
  };
}

export async function scanProjects(root, skip = []) {
  const { found, unreadable } = await find(root, skip);
  const projects = [];
  const some = [];
  for (let i = 0; i < found.length; i += 16) some.push(found.slice(i, i + 16));
  await each(some, 4, async (dirs) => {
    const files = await projectFiles(dirs);
    await Promise.all(dirs.map(async (dir, i) => { try { projects.push(await look(root, dir, files[i])); } catch { /* gone meanwhile */ } }));
  });
  return { projects: projects.sort((a, b) => (a.path < b.path ? -1 : 1)), unreadable: unreadable.sort() };
}

if (process.send && process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { os.setPriority(10); } catch { /* not allowed */ }
  process.once('message', async ({ root, skip }) => {
    let answer;
    try { answer = await scanProjects(root, skip); } catch (e) { answer = { error: e.message }; }
    process.send(answer, () => process.exit(0));
  });
  process.once('disconnect', () => process.exit(0));
}
