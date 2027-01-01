// What WebAiTeX keeps of a project in its own .webaitex-local/project.json
// (update46): { tags: the user's, opened: when it was last opened here (ms) }.
// Its files know nothing of it, and there is no list of projects anywhere.
import fs from 'node:fs';
import path from 'node:path';
import { LOCAL_DIR } from './basics.js';
import { ensureLocalDir } from './files.js';
import { writeJsonAtomic } from './config.js';
import { readStateFile } from './localstate.js';
import { changeTags } from '../shared/projectfilter.js';

const fileOf = (dir) => path.join(dir, LOCAL_DIR, 'project.json');
const clean = (v) => ({ tags: changeTags(Array.isArray(v && v.tags) ? v.tags : []), opened: v && Number.isFinite(v.opened) ? v.opened : null });

/** A project's tags and last opening, without touching a damaged file: for the list. */
export function peekNotes(dir) {
  try { return clean(JSON.parse(fs.readFileSync(fileOf(dir), 'utf8'))); } catch { return clean(null); }
}
/** Whether a folder is a project: it has a .webaitex-local/. */
export const isProject = (dir) => { try { return fs.lstatSync(path.join(dir, LOCAL_DIR)).isDirectory(); } catch { return false; } };

function save(dir, change) {
  const now = clean(readStateFile(fileOf(dir), { localDir: path.join(dir, LOCAL_DIR) }));
  const next = clean({ ...now, ...change(now) });
  ensureLocalDir(dir);
  writeJsonAtomic(fileOf(dir), next);
  return next;
}
export const setOpened = (dir, at = Date.now()) => save(dir, () => ({ opened: at }));
export const setTags = (dir, change) => save(dir, ({ tags }) => ({ tags: changeTags(tags, change) }));
