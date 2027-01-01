// The type of a repository (update44, update46): LaTeX paper, Markdown notes,
// or code or other. It is kept in its .webaitex-local/type.json ("chosen") and
// only the user changes it: chosen in New Git Repository or under Settings →
// This Project. A repository without one gets it when it is opened or a
// conversation starts in it: worked out once from its files, as soon as it has
// any.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { REPO_TYPES } from '../shared/repotypes.js';
import { extOf, isBinaryName, looksBinary, SNIFF_BYTES } from '../shared/filekind.js';
import { LOCAL_DIR, ensureLocalDir, isGitRepo, relPath, walkFiles } from './files.js';
import { loadConfig, saveConfig, writeJsonAtomic } from './config.js';
import { readStateFile } from './localstate.js';
import { workingFiles } from './git.js';
import { hasDocumentclass } from './papers.js';

const fileOf = (repo) => path.join(repo, LOCAL_DIR, 'type.json');
const valid = (t) => (REPO_TYPES.includes(t) ? t : null);

// Chosen in New Git Repository for one that an agent is to create: kept until that repository is there and gets it.
const promised = (repo) => valid((loadConfig().newRepoTypes || {})[repo]);
export function promiseType(repo, type) {
  const rest = { ...(loadConfig().newRepoTypes || {}) };
  delete rest[repo];
  saveConfig({ newRepoTypes: Object.fromEntries(Object.entries({ ...rest, ...(valid(type) ? { [repo]: type } : {}) }).slice(-50)) });
}

/** The saved type, or null. */
export function savedType(repo) { return valid((readStateFile(fileOf(repo), { localDir: path.join(repo, LOCAL_DIR) }) || {}).chosen); }
/** The same without touching a damaged file: for the list of projects. */
export function peekType(dir) { try { return valid(JSON.parse(fs.readFileSync(fileOf(dir), 'utf8')).chosen); } catch { return null; } }
/** The type in effect; a folder without Git, and a repository that has none yet, count as "Code or other". */
export const typeOf = (repo) => savedType(repo) || 'code';

/** It is this type from now on. */
export function setType(repo, type) {
  if (!valid(type) || savedType(repo) === type) return;
  ensureLocalDir(repo);
  writeJsonAtomic(fileOf(repo), { chosen: type });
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

/** What the files say: the first type that fits, or null without any content yet (WebAiTeX's own entries are none). `all`: the files there are, if known. */
export async function findType(repo, all = null) {
  // What Git ignores doesn't count.
  all ||= await workingFiles(repo).catch(async () => (await walkFiles(repo)).map((f) => relPath(repo, f)));
  if (all.some((f) => f.split('/').pop() === '.latexmkrc')) return 'paper';
  const files = all.filter((f) => !f.endsWith('/') && !f.split('/').some((s) => s.startsWith('.')) && extOf(f) !== '.webaitex');
  if (!files.length) return null;
  const abs = (f) => path.join(repo, f);
  if (await some(files.filter((f) => extOf(f) === '.tex'), async (f) => { try { return hasDocumentclass(await fsp.readFile(abs(f), 'latin1')); } catch { return false; } })) return 'paper';
  const isMd = (f) => ['.md', '.markdown'].includes(extOf(f));
  const md = files.filter(isMd).length;
  // More than half of the text files: notes, unless as many others turn out to be text.
  let others = 0;
  if (!md || await some(files.filter((f) => !isMd(f) && !isBinaryName(f)), async (f) => (await isText(abs(f))) && (others += 1) >= md)) return 'code';
  return 'notes';
}

/** The type as shown: the saved one, else the one it would get now. Nothing is saved. */
export async function currentType(repo) { return savedType(repo) || promised(repo) || (await findType(repo)) || 'code'; }

/** A repository without a type gets one, once it has content: when it is opened, and before the first message of a new conversation. Returns whether it did. */
export async function settleType(repo) {
  if (!isGitRepo(repo) || savedType(repo)) return false;
  const type = promised(repo) || await findType(repo);
  if (!type || savedType(repo)) return false; // (chosen by the user meanwhile)
  setType(repo, type);
  if (promised(repo)) promiseType(repo, null);
  return true;
}
