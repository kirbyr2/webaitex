// Text search and replace across repository or paper source files.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { relPath, canWrite, HttpError, readText, writeText } from './files.js';
import { repoFiles } from './fileindex.js';

const TEXT_EXTS = ['.tex', '.bib', '.sty', '.cls', '.bst', '.txt', '.md', '.ltx', '.dtx', '.def', '.cfg', '.latexmkrc', '.json', '.yaml', '.yml', '.py', '.js', '.sh', '.csv', '.tikz', '.bbx', '.cbx', ''];

export function makeMatcher(q, { regex = false, caseSensitive = false, wholeWord = false } = {}) {
  if (!q) throw new HttpError(400, 'Empty query');
  let src = regex ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (wholeWord) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  try { return new RegExp(src, `gu${caseSensitive ? '' : 'i'}`); } catch (e) { throw new HttpError(400, `Invalid regular expression: ${e.message}`); }
}

export async function searchFiles(repo, files, q, opts = {}) {
  const re = makeMatcher(q, opts);
  const results = [];
  let total = 0;
  const limit = opts.limit || 2000;
  for (const abs of files) {
    let text;
    try { text = await fsp.readFile(abs, 'utf8'); } catch { continue; }
    if (text.includes('\0')) continue;
    const lines = text.split('\n');
    const matches = [];
    lines.forEach((line, i) => {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) {
        if (m[0].length === 0) { re.lastIndex += 1; continue; }
        matches.push({ line: i + 1, column: m.index, length: m[0].length, text: m[0], preview: line.slice(0, 400) });
        total += 1;
        if (total >= limit) break;
      }
    });
    const rel = abs.startsWith(repo + path.sep) ? relPath(repo, abs) : abs;
    if (matches.length) results.push({ file: rel, writable: canWrite(repo, abs), matches });
    if (total >= limit) break;
  }
  return { results, total, truncated: total >= limit };
}

export async function searchRepo(repo, q, opts) {
  const files = (await repoFiles(repo, { max: 10000 })).filter((f) => TEXT_EXTS.includes(path.extname(f).toLowerCase()) || path.basename(f).startsWith('.'));
  return searchFiles(repo, files, q, opts);
}

/**
 * Apply replacements. Each edit: { file, line, column, length, expected, replacement }.
 * Edits whose text no longer matches are skipped and reported. write(abs,
 * text, { encoding }): how a file is saved (into its undo history).
 */
export async function applyReplacements(repo, edits, write = null) {
  const byFile = new Map();
  for (const e of edits) byFile.set(e.file, [...(byFile.get(e.file) || []), e]);
  const changed = [];
  const skipped = [];
  for (const [file, list] of byFile) {
    const abs = path.isAbsolute(file) ? file : path.join(repo, file);
    if (!canWrite(repo, abs)) { skipped.push(...list.map((e) => ({ ...e, reason: 'read-only' }))); continue; }
    const { text, encoding } = await readText(abs, { repo });
    const lines = text.split('\n');
    list.sort((a, b) => b.line - a.line || b.column - a.column);
    let n = 0;
    for (const e of list) {
      const l = lines[e.line - 1];
      if (l == null || l.substr(e.column, e.length) !== e.expected) { skipped.push({ ...e, reason: 'changed' }); continue; }
      lines[e.line - 1] = l.slice(0, e.column) + e.replacement + l.slice(e.column + e.length);
      n += 1;
    }
    if (n) { await (write ? write(abs, lines.join('\n'), { encoding }) : writeText(repo, abs, lines.join('\n'), { encoding })); changed.push({ file, count: n }); }
  }
  return { changed, skipped };
}
