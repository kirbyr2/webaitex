// The entries of a paper for the document's navigation rail (update41 §1):
// sections, theorems and numbered formulas from its sources as they are now
// (shared/outline.js), with the numbers of the last build (.aux) and their
// places in its PDF (SyncTeX). What the paper was when it was built is kept
// apart, so that an entry keeps its number and place while its source is
// being edited. Numbers of entries without a label are read from the PDF's
// text in the browser (web/docrail.js).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadSynctexIndex } from './synctex.js';
import { edgesOf } from './pagelayout.js';
import { auxText } from './texrefpreview.js';
import { classTheorems, environmentMacros, matchEntries, outlineOf, scanOutline, theoremsDeclared, tocOf } from '../shared/outline.js';

const scans = new Map(); // `${file}\n${macros}` → { v, scan }
const stamp = (f) => { try { const st = fs.statSync(f); return `${st.mtimeMs}:${st.size}`; } catch { return null; } };

/** The entries of a paper as its sources are now. ix: the repository's TeX index. */
export function sourceOutline(ix, root) {
  const files = [...ix.filesOf(root)];
  const abbr = environmentMacros(ix.macros(root).defs);
  const by = JSON.stringify(abbr);
  const scan = (rel) => {
    const abs = ix.abs(rel);
    const v = stamp(abs);
    if (!v) return null;
    const key = `${abs}\n${by}`;
    const known = scans.get(key);
    if (known && known.v === v) return known.scan;
    let text;
    try { text = fs.readFileSync(abs, 'utf8'); } catch { return null; }
    const r = /\.(?:sty|cls)$/i.test(rel) ? { events: [], theorems: theoremsDeclared(text) } : scanOutline(text, { abbr });
    if (scans.size > 2000) scans.clear();
    scans.set(key, { v, scan: r });
    return r;
  };
  const theorems = {};
  for (const rel of files) {
    for (const e of (ix.info(rel) || {}).events || []) if (e[0] === 'l' && e[2] === 'cls') Object.assign(theorems, classTheorems(e[3]));
  }
  for (const rel of files) { const s = scan(rel); if (s) Object.assign(theorems, s.theorems); }
  return outlineOf(root, { theorems, scan, load: (from, name) => ix.loaded(root, from, 'tex', name) });
}

/** The numbers a build knows: of labels, and of the sections in its table of contents. */
function numbered(entries, labels, toc) {
  for (const e of entries) e.number = (e.numbered && e.label && labels[e.label] && labels[e.label][0]) || null;
  const mine = entries.filter((e) => e.kind === 'section' && e.numbered);
  const at = matchEntries(mine.map((e) => ({ kind: 'section', level: e.depth, title: e.title })), toc.map((x) => ({ kind: 'section', level: x.level, title: x.title })));
  mine.forEach((e, i) => { if (at[i] >= 0) e.number = toc[at[i]].number; });
}

const TRAILING = 2; // a paragraph's last line ends with two glues that have the line of what comes next
/** The lines of text of a page: its boxes across, those inside another box first; with the source lines of what is in them. */
function textLines(sheet, page, out) {
  const leaves = (n, out, depth = 0) => {
    for (const k of n.kids || []) {
      if (/^(?:hbox|vbox)$/.test(k.type)) leaves(k, out, depth + 1); else if (!/^(?:rule|box_bdry|void_)/.test(k.type)) out[depth ? 'inner' : 'own'].push(k);
    }
    return out;
  };
  const edges = new Set(edgesOf(sheet)); // (the running head and the foot have the line the page was finished at)
  const visit = (n) => {
    for (const k of n.kids || []) {
      if (edges.has(k)) continue;
      visit(k);
      if (n.type !== 'vbox' || k.type !== 'hbox' || !(k.W > 0) || k.H + k.D <= 0) continue;
      const { own, inner } = leaves(k, { own: [], inner: [] });
      out.push({ page, n: k, all: [...own, ...inner], leaves: [...own.slice(0, Math.max(0, own.length - TRAILING)), ...inner] });
    }
  };
  visit(sheet);
}

/**
 * Where entries are in the PDF: e.pdf = { page, x, y, w, h } (points from the
 * page's top left), the first line of a section or theorem; of a formula its
 * whole display (parts: one box for each page), whose row the text tells.
 */
async function placed(entries, p) {
  const file = p.synctexFile();
  const sx = file && await loadSynctexIndex(file).catch(() => null);
  if (!sx || !sx.sheets) return;
  const tags = new Map(); // a source → its numbers in the SyncTeX file
  for (const i of sx.inputs) { const abs = path.resolve(p.mainDir, i.name); tags.set(abs, [...(tags.get(abs) || []), i.tag]); }
  const lines = [];
  for (const [page, sheet] of sx.sheets) textLines(sheet, Number(page), lines);
  // Each source line → the lines of text that have something of it.
  const at = new Map();
  lines.forEach((l, i) => {
    for (const x of [l.n, ...l.all]) { const k = `${x.tag}:${x.line}`; const list = at.get(k); if (!list) at.set(k, [i]); else if (list[list.length - 1] !== i) list.push(i); }
  });
  const box = (n) => ({ x: n.h * sx.unit + sx.xoff, y: (n.v - n.H) * sx.unit + sx.yoff, w: n.W * sx.unit, h: (n.H + n.D) * sx.unit });
  for (const e of entries) {
    const from = e.kind === 'formula' ? e.begin : e.line;
    const mine = tags.get(e.abs) || [];
    const find = (to) => {
      const near = new Set();
      for (const tag of mine) for (let n = from; n <= to; n += 1) for (const i of at.get(`${tag}:${n}`) || []) near.add(i);
      return [...near].sort((a, b) => a - b).filter((i) => {
        const its = lines[i].leaves.filter((x) => mine.includes(x.tag));
        if (its.some((x) => x.line < from) || (e.kind === 'formula' && its.some((x) => x.line > e.end))) return false;
        return its.some((x) => x.line >= from && x.line <= to);
      });
    };
    let ok = find(Math.min(e.end, from + 400));
    // A heading that runs into its text is made where the text begins.
    if (e.kind === 'section') for (let n = e.end + 1; !ok.length && n <= e.end + 40; n += 1) ok = find(n);
    if (!ok.length) continue;
    if (e.kind !== 'formula') {
      const l = lines[ok[0]];
      e.pdf = { page: l.page, ...box(l.n) };
      continue;
    }
    const parts = [];
    for (const i of ok) {
      const b = box(lines[i].n);
      const last = parts[parts.length - 1];
      if (!last || last.page !== lines[i].page) { parts.push({ page: lines[i].page, ...b }); continue; }
      const [r, t] = [Math.max(last.x + last.w, b.x + b.w), Math.max(last.y + last.h, b.y + b.h)];
      last.x = Math.min(last.x, b.x); last.y = Math.min(last.y, b.y); last.w = r - last.x; last.h = t - last.y;
    }
    e.pdf = parts[0];
    if (parts.length > 1) e.parts = parts;
  }
}

const builds = new WeakMap(); // a paper → { version, entries, ready, placing }

/** The paper as it was built: taken when a build ends (or, for one from before, when first asked for). */
export async function outlineBuilt(ix, p) {
  const version = p.pdfVersion();
  const known = builds.get(p);
  if (!version) return null;
  if (known && known.version === version) return known;
  const entries = sourceOutline(ix, p.root).map((e) => ({ ...e, abs: ix.abs(e.file) }));
  const b = { version, entries };
  builds.set(p, b);
  b.ready = auxText(p).then((aux) => numbered(entries, ix.aux(p).labels, tocOf(aux))).catch(() => {});
  return b;
}

const round = (b) => b && Object.fromEntries(Object.entries(b).map(([k, v]) => [k, Math.round(v * 10) / 10]));

/** { version, entries }; places: with the numbers and places of the last build; have: the version the browser has. */
export async function paperOutline(ix, p, { places = false, have = null } = {}) {
  const now = sourceOutline(ix, p.root);
  const b = await outlineBuilt(ix, p);
  if (b) {
    await b.ready;
    if (places) await (b.placing ||= placed(b.entries, p).catch(() => {}));
    const to = matchEntries(now, b.entries);
    now.forEach((e, i) => {
      const was = b.entries[to[i]];
      if (!was) return;
      Object.assign(e, { number: e.numbered ? was.number : null, built: to[i] });
      if (places && was.pdf) { e.pdf = round(was.pdf); if (was.parts) e.parts = was.parts.map(round); }
    });
  }
  const entries = now.map(({ depth, env, abs, ...e }) => e);
  const version = crypto.createHash('sha1').update(JSON.stringify([entries, places, b && b.version])).digest('hex').slice(0, 12);
  return version === have ? { same: true } : { version, pdfVersion: b ? b.version : null, entries };
}

/** A build ended: its sources are kept as they are now, for a paper whose rail was asked for. */
export function outlineAfterBuild(ix, p) { if (builds.has(p)) outlineBuilt(ix, p).catch(() => {}); }
