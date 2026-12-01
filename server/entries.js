// Project entries: small files (Name.webaitex) that open a repository, and
// optionally one of its documents, in WebAiTeX.
//
// An empty file (zero bytes, or only white space) opens the directory that
// contains it. Otherwise the file is JSON with two relative paths:
//   {"repository": "..", "open": "Algebra/main.tex"}
// `repository` is resolved from the directory containing the entry, then
// `open` from that repository's root. An entry that names `open` must also
// name `repository`. The same rules apply in Electron (electron/src/shared/
// entry.js, which the tests compare with this file).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { HttpError, isGitRepo, validName } from './files.js';

export const ENTRY_EXT = '.webaitex';
export const MAX_ENTRY_BYTES = 64 * 1024;

export const isEntryName = (name) => typeof name === 'string' && name.toLowerCase().endsWith(ENTRY_EXT);

const isAbsoluteAnywhere = (p) => p.startsWith('/') || p.startsWith('\\') || /^[A-Za-z]:/.test(p);

/** A relative path from an entry, with / separators; null when it is not a usable relative path. */
function relativeField(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim().replace(/\\/g, '/');
  if (!s) return '.';
  if (isAbsoluteAnywhere(s) || s.includes('\0')) return null;
  return path.posix.normalize(s).replace(/\/+$/, '') || '.';
}

/**
 * Parse an entry's text. Returns { ok: true, empty, repository, open } or
 * { ok: false, reason, message } (reason: invalid-json, not-object,
 * open-without-repository, invalid-repository, invalid-open).
 */
export function parseEntry(text) {
  const s = String(text == null ? '' : text).replace(/^﻿/, '');
  if (!s.trim()) return { ok: true, empty: true, repository: null, open: null };
  let j;
  try { j = JSON.parse(s); } catch { return { ok: false, reason: 'invalid-json', message: 'The entry is neither empty nor valid JSON.' }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { ok: false, reason: 'not-object', message: 'The entry must be empty or a JSON object.' };
  const hasRepo = j.repository !== undefined && j.repository !== null;
  const hasOpen = j.open !== undefined && j.open !== null && j.open !== '';
  if (hasOpen && !hasRepo) return { ok: false, reason: 'open-without-repository', message: 'The entry names a document ("open") but no "repository".' };
  const repository = hasRepo ? relativeField(j.repository) : '.';
  if (repository === null) return { ok: false, reason: 'invalid-repository', message: '"repository" must be a relative path.' };
  let open = null;
  if (hasOpen) {
    open = relativeField(j.open);
    if (open === null || open === '.') return { ok: false, reason: 'invalid-open', message: '"open" must be a relative path to a file.' };
  }
  return { ok: true, empty: false, repository, open };
}

/** Whether a repository-relative path stays inside the repository (lexically). */
export const insideRepo = (rel) => rel !== '..' && !rel.startsWith('../');

/**
 * Where a parsed entry at `entryAbs` points: { repo (absolute), file
 * (repository-relative or null), fileError ('outside' or null) }.
 */
export function entryTarget(entryAbs, parsed) {
  const repo = path.resolve(path.dirname(entryAbs), parsed.empty ? '.' : parsed.repository);
  if (!parsed.open) return { repo, file: null, fileError: null };
  return insideRepo(parsed.open) ? { repo, file: parsed.open, fileError: null } : { repo, file: parsed.open, fileError: 'outside' };
}

/** Read and parse the entry file at an absolute path (errors as HttpError with { reason, entry }). */
export async function readEntry(entryAbs) {
  let st;
  try { st = await fsp.stat(entryAbs); } catch { throw new HttpError(404, `Project entry not found: ${entryAbs}`, { reason: 'entry-missing', entry: entryAbs }); }
  if (!st.isFile()) throw new HttpError(400, `Not a project entry file: ${entryAbs}`, { reason: 'invalid-entry', entry: entryAbs });
  if (st.size > MAX_ENTRY_BYTES) throw new HttpError(400, `The project entry is too large: ${entryAbs}`, { reason: 'invalid-entry', entry: entryAbs });
  const parsed = parseEntry(await fsp.readFile(entryAbs, 'utf8'));
  if (!parsed.ok) throw new HttpError(400, `${parsed.message} (${entryAbs})`, { reason: parsed.reason, entry: entryAbs });
  return parsed;
}

/** Check that the target repository exists and is a Git repository (HttpError 404 with { reason, path } otherwise). */
export function checkRepository(repo, entry = null) {
  let st = null;
  try { st = fs.statSync(repo); } catch { /* missing */ }
  const extra = { path: repo, ...(entry ? { entry } : {}) };
  if (!st) throw new HttpError(404, `Repository not found: ${repo}`, { reason: 'missing', ...extra });
  if (!st.isDirectory() || !isGitRepo(repo)) throw new HttpError(404, `This directory is not a Git repository: ${repo}`, { reason: 'not-repo', ...extra });
}

// ---------------------------------------------------------------------------
// Creating entries.

const stemOf = (name) => name.slice(0, -ENTRY_EXT.length);

/** The suggested file name: the document's name, or the repository folder's name. */
export function suggestEntryName(repo, file = null) {
  const base = file ? path.posix.basename(file).replace(/\.[^.]+$/, '') : path.basename(repo);
  const clean = String(base || 'project').replace(/[\\/\0]/g, '_').trim() || 'project';
  return `${clean}${ENTRY_EXT}`;
}

/** A file name ending in .webaitex (added when missing), or null when invalid. */
export function entryFileName(name) {
  let n = String(name || '').trim();
  if (!n) return null;
  if (!isEntryName(n)) n += ENTRY_EXT;
  return validName(n) && !n.includes('\\') ? n : null;
}

/** The first free name: Name.webaitex, Name 2.webaitex, Name 3.webaitex, … */
export function uniqueEntryName(dir, name, exists = (p) => fs.existsSync(p)) {
  if (!exists(path.join(dir, name))) return name;
  const stem = stemOf(name) || 'project';
  for (let i = 2; i < 1000; i++) {
    const n = `${stem} ${i}${ENTRY_EXT}`;
    if (!exists(path.join(dir, n))) return n;
  }
  return `${stem} ${Date.now()}${ENTRY_EXT}`;
}

/**
 * The contents of an entry saved in `dir` for repository `repo` (absolute)
 * and an optional repository-relative document: empty for the repository
 * itself saved at its root, else JSON with `repository` relative to `dir`.
 */
export function entryContent(dir, repo, file = null) {
  const repository = path.relative(dir, repo).split(path.sep).join('/') || '.';
  if (!file && repository === '.') return { content: '', repository: null, open: null };
  const obj = file ? { repository, open: file } : { repository };
  return { content: `${JSON.stringify(obj)}\n`, repository, open: file || null };
}

/**
 * Check a request to create an entry and describe it: { path, dir, name,
 * repo, file, fileStatus, content, repository, open, exists, suggestion }.
 */
export async function planEntry({ repo, file = null, dir = null, name = null }) {
  if (typeof repo !== 'string' || !path.isAbsolute(repo)) throw new HttpError(400, 'Choose a repository');
  repo = path.resolve(repo);
  checkRepository(repo);
  let rel = null;
  let fileStatus = null;
  if (file) {
    rel = relativeField(file);
    if (rel === null || rel === '.' || !insideRepo(rel)) throw new HttpError(400, 'The document must be inside the repository', { reason: 'outside' });
    let st = null;
    try { st = await fsp.stat(path.join(repo, rel)); } catch { /* missing */ }
    fileStatus = st && st.isFile() ? 'ok' : 'missing';
  }
  const where = dir ? path.resolve(String(dir)) : repo;
  if (dir && !path.isAbsolute(String(dir))) throw new HttpError(400, 'The folder must be an absolute path');
  let dst = null;
  try { dst = await fsp.stat(where); } catch { /* missing */ }
  if (!dst || !dst.isDirectory()) throw new HttpError(404, `Folder not found: ${where}`, { reason: 'dir-missing', path: where });
  const fileName = entryFileName(name || suggestEntryName(repo, rel));
  if (!fileName) throw new HttpError(400, 'Invalid file name');
  const target = path.join(where, fileName);
  const exists = fs.existsSync(target);
  const c = entryContent(where, repo, rel);
  return {
    path: target, dir: where, name: fileName, repo, file: rel, fileStatus, exists,
    suggestion: exists ? uniqueEntryName(where, fileName) : fileName, ...c,
  };
}

/** Create the entry; an existing file is never replaced (409 with a free name in `suggestion`). */
export async function createEntry(req) {
  const plan = await planEntry(req);
  if (plan.file && plan.fileStatus !== 'ok') throw new HttpError(404, `Document not found: ${plan.file}`, { reason: 'file-missing' });
  try { await fsp.writeFile(plan.path, plan.content, { flag: 'wx', mode: 0o644 }); } catch (e) {
    if (e.code === 'EEXIST') throw new HttpError(409, `${plan.name} already exists in ${plan.dir}`, { reason: 'exists', suggestion: uniqueEntryName(plan.dir, plan.name) });
    throw new HttpError(403, `Cannot create ${plan.path}: ${e.code || e.message}`);
  }
  return plan;
}

/** The default entry of a new repository: an empty .webaitex at its root, unless one exists. */
export async function createDefaultEntry(repo) {
  try { await fsp.writeFile(path.join(repo, ENTRY_EXT), '', { flag: 'wx', mode: 0o644 }); return true; } catch (e) {
    if (e.code === 'EEXIST') return false;
    throw e;
  }
}
