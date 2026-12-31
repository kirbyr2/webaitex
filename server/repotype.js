// The type of a repository (update44): LaTeX paper, Markdown notes, or code or
// other. Kept in its .webaitex-local/type.json:
//   found   what WebAiTeX made of it: chosen in New Git Repository, then worked
//           out again with every new conversation
//   chosen  the user's own choice (Settings → UI → Set for repository), which
//           stays until it is set back to Automatic
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { REPO_TYPES } from '../shared/repotypes.js';
import { extOf, isBinaryName, looksBinary, SNIFF_BYTES } from '../shared/filekind.js';
import { LOCAL_DIR, ensureLocalDir, isGitRepo, relPath, walkFiles } from './files.js';
import { writeJsonAtomic } from './config.js';
import { readStateFile } from './localstate.js';
import { workingFiles } from './git.js';
import { hasDocumentclass } from './papers.js';

const fileOf = (repo) => path.join(repo, LOCAL_DIR, 'type.json');
const valid = (t) => (REPO_TYPES.includes(t) ? t : null);

/** What is saved: { found, chosen }, each a type or null. */
export function savedType(repo) {
  const v = readStateFile(fileOf(repo), { localDir: path.join(repo, LOCAL_DIR) }) || {};
  return { found: valid(v.found), chosen: valid(v.chosen) };
}
/** The type in effect; a folder without Git, and a repository that has none yet, count as "Code or other". */
export function typeOf(repo) { const { found, chosen } = savedType(repo); return chosen || found || 'code'; }

function save(repo, next) {
  const now = savedType(repo);
  if (now.found === next.found && now.chosen === next.chosen) return false;
  ensureLocalDir(repo);
  writeJsonAtomic(fileOf(repo), next);
  return true;
}

/** Whether a file is there and is text, by its first bytes. */
async function isText(abs) {
  let fh = null;
  try {
    fh = await fsp.open(abs, 'r');
    const b = Buffer.alloc(SNIFF_BYTES);
    const { bytesRead } = await fh.read(b, 0, SNIFF_BYTES, 0);
    return !looksBinary(b.subarray(0, bytesRead));
  } catch { return false; } finally { if (fh) await fh.close(); }
}
/** Whether any of these files answers yes, a few at a time. */
async function some(files, fn) {
  for (let i = 0; i < files.length; i += 16) if ((await Promise.all(files.slice(i, i + 16).map(fn))).includes(true)) return true;
  return false;
}

/** What the files say: the first type that fits, or null without any content yet (WebAiTeX's own entries are none). */
async function findType(repo) {
  // What Git ignores doesn't count.
  const all = await workingFiles(repo).catch(async () => (await walkFiles(repo)).map((f) => relPath(repo, f)));
  const files = all.filter((f) => !f.endsWith('/') && !f.split('/').some((s) => s.startsWith('.')) && extOf(f) !== '.webaitex');
  if (!files.length) return null;
  if (all.some((f) => f.split('/').pop() === '.latexmkrc')) return 'paper';
  const abs = (f) => path.join(repo, f);
  if (await some(files.filter((f) => extOf(f) === '.tex'), async (f) => { try { return hasDocumentclass(await fsp.readFile(abs(f), 'latin1')); } catch { return false; } })) return 'paper';
  const isMd = (f) => ['.md', '.markdown'].includes(extOf(f));
  const md = files.filter(isMd).length;
  // More than half of the text files: notes, unless as many others turn out to be text.
  let others = 0;
  if (!md || await some(files.filter((f) => !isMd(f) && !isBinaryName(f)), async (f) => (await isText(abs(f))) && (others += 1) >= md)) return 'code';
  return 'notes';
}

/** The type as it is now: { type (in effect), found, chosen }. Nothing is saved. */
export async function currentType(repo) {
  const saved = savedType(repo);
  const found = (await findType(repo)) || saved.found || (fs.existsSync(path.join(repo, '.latexmkrc')) ? 'paper' : 'code');
  return { type: saved.chosen || found, found, chosen: saved.chosen };
}

/** Work it out again and save it: before the first message of a new conversation, and when set back to Automatic. Returns whether it changed. */
export async function updateType(repo) {
  if (!isGitRepo(repo)) return false;
  const { found } = await currentType(repo);
  return save(repo, { ...savedType(repo), found });
}

/** The type a new repository was created with: it still counts as automatic. */
export function createdAs(repo, type) { if (valid(type)) save(repo, { ...savedType(repo), found: type }); }

/** Settings → Project type: a type stays; null is Automatic. */
export async function chooseType(repo, type) {
  save(repo, { ...savedType(repo), chosen: valid(type) });
  if (!valid(type)) await updateType(repo);
}
