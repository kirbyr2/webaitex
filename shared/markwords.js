// The words an agent's link quotes, found in the file they are from (update46,
// item 7): near the lines the link names, or, once they were found, by what
// stood around them. Where that doesn't tell which of several is meant,
// nothing is given.
import { sign, signsOf, texGlyphs } from './texglyphs.js';
import { findPassage } from './align.js';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LETTER = /[\p{L}\p{N}]/u;
const CJK = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}]/u; // (written without spaces: any place in a word may begin one)
const AROUND = 200; // the signs remembered on each side

/** A Markdown file's signs, as texGlyphs() gives a TeX file's: its marks and the addresses of its links left out. */
export function mdGlyphs(text) {
  const c = []; const s = []; const e = []; const w = [];
  const skip = new Map(); // where something that isn't shown begins → its end
  for (const m of text.matchAll(/\]\((?:<[^<>\n]*>|[^()\s]*(?:\([^()\s]*\)[^()\s]*)*)(?:\s+"[^"\n]*")?\)|<!--[\s\S]*?-->|^ {0,3}(?:#{1,6}|>|[-*+]|\d{1,9}[.)])(?=\s)/gm)) skip.set(m.index, m.index + m[0].length);
  let gap = 1;
  for (let i = 0; i < text.length; i += 1) {
    if (skip.has(i)) { i = skip.get(i) - 1; gap = 1; continue; }
    const ch = text.codePointAt(i) > 0xffff ? text.slice(i, i + 2) : text[i];
    const r = '*`~[]$\\{}'.includes(ch) ? '' : sign(ch);
    if (!r) gap = '*_'.includes(ch) ? gap : 1;
    for (const x of r) { c.push(x); s.push(i); e.push(i + ch.length); w.push(gap); gap = LETTER.test(x) ? 0 : 1; }
    i += ch.length - 1;
  }
  return { c: c.join(''), s, e, w, formulas: [] };
}

/** The first sign that stands at or after an offset. (The signs follow the text but for the scripts of a formula: a few steps back.) */
function signAt(g, offset) {
  let a = 0;
  let b = g.s.length;
  while (a < b) { const m = (a + b) >> 1; if (g.s[m] < offset) a = m + 1; else b = m; }
  return a;
}

/** The signs of text[s..e): [a, b), or null when it shows none. */
export function signRange(g, s, e) {
  const mid = signAt(g, s);
  let a = -1;
  let b = -1;
  for (let i = Math.max(0, mid - 60); i < g.s.length && g.s[i] < e + 400; i += 1) if (g.s[i] >= s && g.e[i] <= e) { if (a < 0) a = i; b = i + 1; }
  if (a < 0) {
    // Part of what a macro's call stands for: the call.
    for (let i = Math.max(0, mid - 400); i < Math.min(g.s.length, mid + 400); i += 1) if (g.s[i] <= s && g.e[i] >= e) { if (a < 0) a = i; b = i + 1; }
  }
  return a < 0 ? null : [a, b];
}

const lineStarts = (text) => { const r = [0]; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) r.push(i + 1); return r; };
const lineOf = (starts, i) => { let a = 0; let b = starts.length; while (a < b) { const m = (a + b) >> 1; if (starts[m] <= i) a = m + 1; else b = m; } return a; };

/** The signs of the sentence (or the item, or the paragraph without an end) that text[s..e) stands in. */
const END = /[.!?;](?=\s)|[。！？；]|\n[ \t]*\n|\n[ \t]*(?:[-*+]|\d+[.)])[ \t]|\\(?:par|item|begin|end|section|subsection)(?![a-zA-Z])/g;
function sentence(text, g, s, e) {
  const from = Math.max(0, s - 1500);
  let a = from;
  for (const m of text.slice(from, s).matchAll(END)) a = from + m.index + m[0].length;
  const next = [...text.slice(e, e + 1500).matchAll(END)][0];
  const r = signRange(g, a, next ? e + next.index + 1 : Math.min(text.length, e + 1500));
  return r ? g.c.slice(...r) : '';
}

/** Where the words stand as they are written: [[s, e], …]. */
function written(text, words, tex, inMath) {
  const parts = words.trim().split(/\s+/);
  if (!parts[0]) return [];
  const space = tex ? '(?:[\\s~]|%[^\\n]*\\n)+' : '(?:\\s|\\n[ \\t]*>)+';
  const re = new RegExp(parts.map(escape).join(space), 'g');
  const whole = []; // whole words first: “sum” isn't meant to be in “summable”
  const within = [];
  const first = words.trim()[0];
  const last = words.trim().slice(-1);
  const wordly = (c) => !!c && LETTER.test(c) && !CJK.test(c);
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const s = m.index;
    const e = s + m[0].length;
    re.lastIndex = s + 1;
    if (tex) {
      const line = text.slice(text.lastIndexOf('\n', s - 1) + 1, s);
      if (/^(?:[^%\\]|\\.)*%/.test(line)) continue; // a comment
      if (/\\[a-zA-Z@]*$/.test(line) && /[a-zA-Z@]/.test(first) ) continue; // within a command's name
      if (/^\\/.test(first) === false && /\\[a-zA-Z@]+$/.test(m[0]) && /[a-zA-Z@]/.test(text[e] || '')) continue;
      if (/\\[a-zA-Z@]+$/.test(m[0]) && /[a-zA-Z@]/.test(text[e] || '')) continue; // the beginning of a longer command
    }
    const isWhole = (inMath(s) || !(wordly(first) && wordly(text[s - 1]))) && (inMath(e - 1) || !(wordly(last) && wordly(text[e])));
    if (isWhole) whole.push([s, e]); else if (within.length < 4000) within.push([s, e]);
  }
  return whole.length ? whole : within;
}

/** The same by the signs they show, for words quoted as they read rather than as they are written. */
function shown(g, words, tex, defs) {
  const cores = tex ? [texGlyphs(words, { defs }).c, texGlyphs(words, { defs, math: 2 }).c, texGlyphs(words, { defs, math: 1 }).c, signsOf(words)] : [mdGlyphs(words).c];
  for (const core of new Set(cores)) {
    if (core.length < 2) continue;
    const out = [];
    for (let i = g.c.indexOf(core); i >= 0 && out.length < 4000; i = g.c.indexOf(core, i + 1)) {
      const j = i + core.length;
      if ((g.w[i] || CJK.test(core[0])) && (j >= g.w.length || g.w[j] || CJK.test(core[core.length - 1]))) out.push([Math.min(g.s[i], g.s[j - 1]), Math.max(g.e[i], g.e[j - 1])]);
    }
    if (out.length) return out;
  }
  return [];
}

/**
 * Where a link's words stand in its file: { s, e (in the text), a, b (their
 * signs in g), memory }, or { missing: 'none' | 'unclear' }.
 *   g       texGlyphs() or mdGlyphs() of the text
 *   from, to the link's lines (null: none)
 *   memory  from an earlier time: { before, after }, the signs that stood
 *           around the words; they then decide, not the lines
 */
export function findWords(text, g, words, { from = null, to = from, memory = null, tex = false, defs = [] } = {}) {
  const inMath = (i) => { for (const f of g.formulas) if (f.s <= i && i < f.e) return true; return false; };
  // (as they are; else with quotation marks or backslashes that were escaped for the link)
  const forms = [...new Set([String(words || ''), String(words || '').replace(/\\"/g, '"'), String(words || '').replace(/\\\\/g, '\\')])];
  let found = [];
  for (const w of forms) if (!found.length) found = written(text, w, tex, inMath);
  const ranges = (list) => list.map(([s, e]) => ({ s, e, r: signRange(g, s, e) })).filter((x) => x.r);
  let places = ranges(found);
  if (!places.length) { found = shown(g, String(words || ''), tex, defs); places = ranges(found); }
  if (!places.length) return { missing: 'none' };
  // (a sentence is remembered only where no other one that has the words reads the same)
  const own = (p) => { const x = sentence(text, g, p.s, p.e); return x.length > p.r[1] - p.r[0] + 3 && places.length < 300 && places.every((q) => q === p || sentence(text, g, q.s, q.e) !== x) ? x : null; };
  const give = (p) => ({ s: p.s, e: p.e, a: p.r[0], b: p.r[1], memory: { before: g.c.slice(Math.max(0, p.r[0] - AROUND), p.r[0]), after: g.c.slice(p.r[1], p.r[1] + AROUND), sentence: own(p) } });
  if (memory) {
    const same = memory.sentence && places.length < 300 ? places.filter((p) => sentence(text, g, p.s, p.e) === memory.sentence) : [];
    return same.length === 1 ? give(same[0]) : remembered(g, places, memory, give);
  }
  if (places.length === 1) return give(places[0]);
  if (from == null) return { missing: 'unclear' };
  const starts = lineStarts(text);
  const far = places.map((p) => { const a = lineOf(starts, p.s); const b = lineOf(starts, p.e - 1); return b < from ? from - b : a > to ? a - to : 0; });
  const near = Math.min(...far);
  const best = places.filter((_, i) => far[i] === near);
  if (best.length > 1) return { missing: 'unclear' };
  // Beside the lines: only when the next one is much farther away.
  if (near && far.some((d) => d !== near && d < near * 3 + 3)) return { missing: 'unclear' };
  return give(best[0]);
}

/** Of several places, the one that what stood around the words belongs to. */
function remembered(g, places, { before = '', after = '' }, give) {
  let list = places;
  if (list.length > 6) {
    // Those whose surroundings share the most with the remembered ones are compared sign by sign.
    const grams = new Set();
    for (const t of [before, after]) for (let i = 0; i + 5 <= t.length; i += 1) grams.add(t.slice(i, i + 5));
    const like = (p) => { let n = 0; const t = `${g.c.slice(Math.max(0, p.r[0] - AROUND), p.r[0])}\n${g.c.slice(p.r[1], p.r[1] + AROUND)}`; for (let i = 0; i + 5 <= t.length; i += 1) if (grams.has(t.slice(i, i + 5))) n += 1; return n; };
    list = list.map((p) => [like(p), p]).sort((x, y) => y[0] - x[0]).slice(0, 6).map(([, p]) => p);
  }
  const hits = new Map(); // place → its score
  for (const p of list) {
    const core = g.c.slice(p.r[0], p.r[1]);
    const W = before + core + after;
    const a = before.length;
    const b = a + core.length;
    const others = [];
    for (let i = W.indexOf(core); i >= 0; i = W.indexOf(core, i + 1)) if (i !== a) others.push([i, i + core.length]);
    const x0 = Math.max(0, p.r[0] - AROUND * 2);
    const r = findPassage(W, a, b, g.c.slice(x0, p.r[1] + AROUND * 2), { others, share: 1 });
    if (r && x0 + r.from === p.r[0] && x0 + r.to === p.r[1]) hits.set(p, r.score);
  }
  const best = [...hits].sort((x, y) => y[1] - x[1]);
  if (!best.length) return { missing: 'none' };
  if (best.length > 1 && best[0][1] - best[1][1] < 4) return { missing: 'unclear' };
  return give(best[0][0]);
}
