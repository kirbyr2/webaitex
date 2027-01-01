// The Projects table (update46): its filters, sorting and search, and the
// files that hold them (name.webaitex with "projects"), the same for the page
// and the server. A condition is [column, operator, value], as Obsidian's
// databases have them; a sorting rule [column, 'asc' | 'desc'].
// A project: { path, name, location, tags, type, changed, opened, isRepo };
// changed and opened in ms, opened null while it was never opened.
import { REPO_TYPES } from './repotypes.js';

const TEXT = ['contains', 'does not contain', 'is', 'is not'];
const DAYS = ['within days', 'not within days'];
/** Each column with the ways to compare it, in the table's order. */
export const OPERATORS = {
  name: TEXT,
  tags: ['contains', 'does not contain', 'is empty', 'is not empty'],
  type: ['is', 'is not'],
  location: TEXT,
  changed: DAYS,
  opened: DAYS,
};
export const COLUMNS = Object.keys(OPERATORS);
export const MATCHES = ['all', 'any', 'none'];
export const NEWEST_FIRST = [['changed', 'desc']];
/** Nothing filtered, the newest on top. */
export const noFilter = () => ({ match: 'all', filters: [], sort: NEWEST_FIRST.map((r) => [...r]) });

const DAY_MS = 86400000;
const fold = (s) => String(s ?? '').normalize('NFC').toLowerCase();
const takesValue = (op) => op !== 'is empty' && op !== 'is not empty';

/** A condition as it counts, or null while it isn't filled in (or isn't one). */
export function condition(c) {
  if (!Array.isArray(c) || !Object.hasOwn(OPERATORS, c[0]) || !OPERATORS[c[0]].includes(c[1])) return null;
  const [column, op, value] = c;
  if (!takesValue(op)) return [column, op];
  if (column === 'type') return REPO_TYPES.includes(value) ? [column, op, value] : null;
  if (DAYS.includes(op)) { const n = typeof value === 'number' ? value : String(value ?? '').trim() ? Number(value) : NaN; return Number.isFinite(n) && n > 0 ? [column, op, n] : null; }
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? [column, op, text] : null;
}
export const conditions = (filters) => (Array.isArray(filters) ? filters : []).map(condition).filter(Boolean);
/** The sorting rules that count: each column once. */
export function sortRules(sort) {
  const out = [];
  for (const r of Array.isArray(sort) ? sort : []) if (Array.isArray(r) && COLUMNS.includes(r[0]) && !out.some((x) => x[0] === r[0])) out.push([r[0], r[1] === 'desc' ? 'desc' : 'asc']);
  return out;
}

function holds(p, [column, op, value], now) {
  if (column === 'tags') {
    if (op === 'is empty') return !p.tags.length;
    if (op === 'is not empty') return p.tags.length > 0;
    return p.tags.some((x) => fold(x) === fold(value)) === (op === 'contains');
  }
  if (column === 'type') return (p.type === value) === (op === 'is');
  if (DAYS.includes(op)) return (p[column] != null && now - p[column] <= value * DAY_MS) === (op === 'within days'); // (never opened: not within)
  const text = fold(p[column]); const v = fold(value);
  if (op === 'is' || op === 'is not') return (text === v) === (op === 'is');
  return text.includes(v) === (op === 'contains');
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const missing = (p, column) => (column === 'tags' ? !p.tags.length : ['changed', 'opened'].includes(column) && p[column] == null);
function compare(a, b, column) {
  if (column === 'type') return REPO_TYPES.indexOf(a.type) - REPO_TYPES.indexOf(b.type);
  if (column === 'changed' || column === 'opened') return a[column] - b[column];
  if (column === 'tags') return collator.compare([...a.tags].sort(collator.compare).join('\n'), [...b.tags].sort(collator.compare).join('\n'));
  return collator.compare(a[column], b[column]);
}

/** The projects to show, in their order: { match, filters, sort } and the words searched for. */
export function pickProjects(list, { match = 'all', filters = [], sort = [] } = {}, query = '', now = Date.now()) {
  const conds = conditions(filters);
  const words = fold(query).split(/\s+/).filter(Boolean);
  const fits = (p) => {
    if (words.length) { const text = fold([p.name, p.location, ...p.tags].join('\n')); if (!words.every((w) => text.includes(w))) return false; }
    if (!conds.length) return true;
    if (match === 'all') return conds.every((c) => holds(p, c, now));
    return conds.some((c) => holds(p, c, now)) === (match === 'any');
  };
  const rules = sortRules(sort);
  return list.filter(fits).sort((a, b) => {
    for (const [column, dir] of rules) {
      // Without tags, or never opened: last in either direction.
      const d = missing(a, column) - missing(b, column) || (missing(a, column) ? 0 : (dir === 'desc' ? -1 : 1) * compare(a, b, column));
      if (d) return d;
    }
    return collator.compare(a.name, b.name) || (a.path < b.path ? -1 : 1);
  });
}

/** The tags there are, with their counts: the most used first. */
export function tagCounts(list) {
  const counts = new Map();
  for (const p of list) for (const x of p.tags) counts.set(x, (counts.get(x) || 0) + 1);
  return [...counts].map(([tag, n]) => ({ tag, n })).sort((a, b) => b.n - a.n || collator.compare(a.tag, b.tag));
}

/** A tag as it is kept: one line, without spaces around it; '' for none. */
export const cleanTag = (x) => (typeof x === 'string' ? x.normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, 100) : '');
/** Tags with some added and removed: each once, whatever its capitals. */
export function changeTags(tags, { add = [], remove = [] } = {}) {
  const gone = new Set(remove.map(fold));
  const out = [];
  for (const x of [...tags.filter((t) => !gone.has(fold(t))), ...add].map(cleanTag)) if (x && !out.some((y) => fold(y) === fold(x))) out.push(x);
  return out;
}

// ---------------------------------------------------------------------------
// The files: {"projects": { match, filters, sort }}. Any other .webaitex file
// is a project entry (links.js).

/** What a filter file holds, or null when the text is none. What it doesn't say: everything, the newest on top. */
export function parseFilter(text) {
  let v;
  try { v = JSON.parse(text); } catch { return null; }
  if (!v || typeof v !== 'object' || Array.isArray(v) || !Object.hasOwn(v, 'projects')) return null;
  const p = v.projects && typeof v.projects === 'object' && !Array.isArray(v.projects) ? v.projects : {};
  const sort = sortRules(p.sort);
  return { match: MATCHES.includes(p.match) ? p.match : 'all', filters: conditions(p.filters), sort: sort.length ? sort : noFilter().sort };
}
/** The file's text: one condition on each line. */
export function filterText({ match, filters, sort }) {
  const row = (r) => `[${r.map((x) => JSON.stringify(x)).join(', ')}]`;
  const conds = conditions(filters);
  return `{"projects": {
  "match": ${JSON.stringify(MATCHES.includes(match) ? match : 'all')},
  "filters": [${conds.length ? `\n${conds.map((c) => `    ${row(c)}`).join(',\n')}\n  ` : ''}],
  "sort": [${sortRules(sort).map(row).join(', ')}]
}}
`;
}
/** Whether two filters list the same in the same order. */
export const sameFilter = (a, b) => filterText(a) === filterText(b);
