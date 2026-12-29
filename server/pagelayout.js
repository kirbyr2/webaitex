// What stands on a page of a compiled paper besides its text (update40 §5):
// its running head and foot, and its figures and tables, from the boxes in the
// SyncTeX file. A Note whose text goes past them leaves them out.
//
// LaTeX ships a page as a box of three: the head, the body and the foot. A
// float is a vertical box of its own in the body, with the line of its
// environment in the source.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { loadSynctexIndex } from './synctex.js';

const FLOATS = ['figure', 'table', 'algorithm', 'sidewaysfigure', 'sidewaystable', 'wrapfigure', 'wraptable', 'floatingfigure', 'SCfigure', 'SCtable', 'marginfigure', 'margintable', 'scheme', 'chart', 'graph', 'listing', 'program'];
const isBox = (n) => n.type === 'vbox' || n.type === 'hbox';
const top = (n) => n.v - n.H;
const bottom = (n) => n.v + n.D;

/** The lines of a source's floats: [[begin, end]]. declared: names of its own (\newfloat). */
export function floatLines(text, declared = []) {
  const out = [];
  const open = [];
  const names = new Set([...FLOATS, ...declared]);
  String(text || '').split('\n').forEach((l, i) => {
    for (const m of l.replace(/(^|[^\\])%.*$/, '$1').matchAll(/\\(begin|end)\s*\{([A-Za-z]+)\*?\}/g)) {
      if (!names.has(m[2])) continue;
      if (m[1] === 'begin') open.push(i + 1);
      else if (open.length) { const a = open.pop(); if (!open.length) out.push([a, i + 1]); }
    }
  });
  return out;
}
const declaredFloats = (text) => [...String(text || '').matchAll(/\\(?:newfloat|DeclareFloatingEnvironment)\s*(?:\[[^\]]*\])?\s*\{([A-Za-z]+)\}/g)].map((m) => m[1]);

/** The head and foot of a sheet: the boxes above and below its body, or none. */
export function edgesOf(sheet) {
  for (let n = sheet; n;) {
    const boxes = (n.kids || []).filter((b) => isBox(b) && b.W > 0 && b.H + b.D > 0);
    const big = boxes.reduce((a, b) => (!a || b.H + b.D > a.H + a.D ? b : a), null);
    if (!big) return [];
    const others = boxes.filter((b) => b !== big && (bottom(b) <= top(big) || top(b) >= bottom(big)));
    if (others.length) return others;
    n = big;
  }
  return [];
}

/** The floats of a sheet: the outermost vertical boxes that hold nothing but lines of one float's environment. */
function floatsOf(sheet, linesOf) {
  const out = [];
  // (Boxes only: a rule has the line where its page was shipped.)
  const within = (n, tag, [a, b]) => (!/box$/.test(n.type) || n.tag !== tag || (n.line >= a && n.line <= b)) && (n.kids || []).every((k) => within(k, tag, [a, b]));
  const visit = (n) => {
    if (n.type === 'vbox' && n.H + n.D > 0) {
      const env = linesOf(n.tag).find(([a, b]) => n.line >= a && n.line <= b);
      if (env && (n.kids || []).length && within(n, n.tag, env)) { out.push(n); return; }
    }
    for (const k of n.kids || []) visit(k);
  };
  visit(sheet);
  return out;
}

/** { edges: [{ x, y, w, h }], floats: [{ x, y, w, h }] } of a page in points from its top left, or null without SyncTeX. */
export async function pageLayout(p, page) {
  const file = p.synctexFile();
  const sx = file && await loadSynctexIndex(file);
  const sheet = sx && sx.sheets.get(Number(page));
  if (!sheet) return null;
  const tags = new Set();
  (function walk(n) { if (n.type === 'vbox') tags.add(n.tag); for (const k of n.kids || []) walk(k); })(sheet);
  const read = (f) => fsp.readFile(f, 'utf8').catch(() => '');
  const main = await read(p.mainAbs);
  const lines = new Map();
  for (const input of sx.inputs) {
    if (!tags.has(input.tag)) continue;
    const text = await read(path.resolve(p.mainDir, input.name));
    lines.set(input.tag, floatLines(text, declaredFloats(`${main}\n${text}`)));
  }
  const rect = (n) => ({ x: n.h * sx.unit + sx.xoff, y: top(n) * sx.unit + sx.yoff, w: n.W * sx.unit, h: (n.H + n.D) * sx.unit });
  return { edges: edgesOf(sheet).map(rect), floats: floatsOf(sheet, (tag) => lines.get(tag) || []).map(rect) };
}
