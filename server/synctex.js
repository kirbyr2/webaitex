// SyncTeX in memory: a paper's .synctex(.gz) parsed once after a build, so
// reverse search (PDF → source) and forward search (source → PDF) are a
// lookup instead of a `synctex` process that reads the whole file each time.
//
// A port of the parts of SyncTeX's parser (synctex_parser.c, version 1.21,
// the one TeX Live's `synctex` uses) that `synctex edit` and `synctex view`
// rely on: the node tree with its "visible" horizontal boxes, the friend
// lists (by tag and line), the edit query and the display query with its
// ordering. Their results are the command's, record for record. Files with
// PDF forms (`<`, `>`, `f` records) are not handled here: the caller then
// runs `synctex` as before.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gunzip = promisify(zlib.gunzip);
const INT_MAX = 2147483647;
const LISTS = 1024; // the number of friend lists
const f32 = Math.fround;

// Node types.
const SHEET = 'sheet', VBOX = 'vbox', HBOX = 'hbox', VOID_VBOX = 'void_vbox', VOID_HBOX = 'void_hbox';
const KERN = 'kern', GLUE = 'glue', RULE = 'rule', MATH = 'math', BOUNDARY = 'boundary', BOX_BDRY = 'box_bdry';
const isBox = (n) => !!n && (n.type === HBOX || n.type === VOID_HBOX || n.type === VBOX || n.type === VOID_VBOX);
const isHbox = (n) => !!n && (n.type === HBOX || n.type === VOID_HBOX);
const kids = (n) => (n && n.kids) || null;
const firstChild = (n) => (n && n.kids && n.kids.length ? n.kids[0] : null);
const nextSibling = (n) => (n && n.parent && n.parent.kids ? n.parent.kids[n.idx + 1] || null : null);
// Geometry with "visible" (V) variants for horizontal boxes.
const hV = (n) => (n.type === HBOX ? n.hV : n.h);
const vV = (n) => (n.type === HBOX ? n.vV : n.v);
const wV = (n) => (n.type === HBOX ? n.wV : n.W);
const htV = (n) => (n.type === HBOX ? n.htV : n.H);
const dV = (n) => (n.type === HBOX ? n.dV : n.D);
const hboxH = (n) => (n.type === HBOX ? n.hV : 0);
const hboxV = (n) => (n.type === HBOX ? n.vV : 0);
const hboxW = (n) => (n.type === HBOX ? n.wV : 0);
const hboxHt = (n) => (n.type === HBOX ? n.htV : 0);
const hboxD = (n) => (n.type === HBOX ? n.dV : 0);
const abs = Math.abs;
const tdiv = (a, b) => Math.trunc(a / b);

function containPoint(box, h, v) {
  if (!box || box.type !== HBOX) return;
  let n = box.wV;
  if (n < 0) {
    const max = box.hV; const min = max + n;
    if (h < min) box.wV = h - max;
    else if (h > max) { box.hV = h; box.wV = min - h; }
  } else {
    const min = box.hV; const max = min + n;
    if (h < min) { box.hV = h; box.wV = max - h; } else if (h > max) box.wV = h - min;
  }
  n = box.vV;
  const min = n - box.htV; const max = n + box.dV;
  if (v < min) box.htV = n - v;
  else if (v > max) box.dV = v - n;
}
function containBox(box, b) {
  if (!box || box.type !== HBOX) return;
  let n = box.wV;
  if (n < 0) {
    const max = box.hV; const min = max + n;
    if (b.minH < min) box.wV = b.minH - max;
    else if (b.maxH > max) { box.hV = b.maxH; box.wV = min - b.maxH; }
  } else {
    const min = box.hV; const max = min + n;
    if (b.minH < min) { box.hV = b.minH; box.wV = max - b.minH; } else if (b.maxH > max) box.wV = b.maxH - min;
  }
  n = box.vV;
  const min = n - box.htV; const max = n + box.dV;
  if (b.minV < min) box.htV = n - b.minV;
  else if (b.maxV > max) box.dV = b.maxV - n;
}
function dataBox(n) {
  const w = n.W || 0;
  const b = w < 0 ? { maxH: n.h, minH: n.h + w } : { minH: n.h, maxH: n.h + w };
  b.minV = n.v - (n.H || 0); b.maxV = n.v + (n.D || 0);
  return b;
}
function dataXob(n) {
  const w = n.W || 0;
  const b = w > 0 ? { maxH: n.h, minH: n.h - w } : { minH: n.h, maxH: n.h - w };
  b.minV = n.v - (n.H || 0); b.maxV = n.v + (n.D || 0);
  return b;
}
function boxV(n) {
  const w = wV(n);
  const b = w < 0 ? { maxH: hV(n), minH: hV(n) + w } : { minH: hV(n), maxH: hV(n) + w };
  b.minV = vV(n) - htV(n); b.maxV = vV(n) + dV(n);
  return b;
}
const setTlc = (n, m) => { n.tag = m.tag; n.line = m.line; n.column = m.column; };

/** Parse a SyncTeX file's text; yields between batches of lines (await tick()). */
export async function parseSynctex(text, tick = null) {
  const sx = {
    preUnit: 8192, preX: 578, preY: 578, preMag: 1000, postMag: 0, postX: null, postY: null,
    inputs: [], sheets: new Map(), lists: new Map(), maxLine: new Map(), unsupported: false,
  };
  const register = (n) => {
    if (!n) return;
    const i = n.tag + n.line;
    if (i < 0) return;
    const k = i % LISTS;
    let l = sx.lists.get(k);
    if (!l) sx.lists.set(k, (l = []));
    l.push(n); // traversed newest first
  };
  const registerLine = (n) => { if (n.line > (sx.maxLine.get(n.tag) || 0)) sx.maxLine.set(n.tag, n.line); };
  let lastv = 0;
  const num = (s) => { const x = parseInt(s, 10); if (Number.isNaN(x)) throw new Error('bad number'); return x; };
  const numV = (s) => { if (s === '=') return lastv; lastv = num(s); return lastv; };
  /** "tag,line[,column]:h,v[:W[,H,D]]" */
  const fields = (rest, want) => {
    const parts = rest.split(':');
    const tlc = parts[0].split(',');
    const hv = (parts[1] || '').split(',');
    const n = { tag: num(tlc[0]), line: num(tlc[1]), column: tlc.length > 2 && tlc[2] !== '' ? num(tlc[2]) : -1, h: num(hv[0]), v: numV(hv[1]) };
    if (want >= 1) { const w = (parts[2] || '').split(','); n.W = num(w[0]); if (want >= 3) { n.H = num(w[1]); n.D = num(w[2]); } }
    return n;
  };

  let pos = 0;
  let sheet = null;
  let parent = null;
  let levels = []; // per open container: boundaries waiting for the tag, line and column of the next node
  let lastK = null; let lastG = null;
  let page = 0;
  const append = (n) => {
    n.parent = parent; n.page = page;
    if (!parent.kids) parent.kids = [];
    n.idx = parent.kids.length;
    parent.kids.push(n);
  };
  const level = () => levels[levels.length - 1];
  const setPendingTlc = (lv, child) => {
    if (!lv) return;
    for (let i = lv.pending.length - 1; i >= 0; i -= 1) { setTlc(lv.pending[i], child); register(lv.pending[i]); }
    lv.pending = [];
  };
  const registerPending = (lv) => { if (!lv) return; for (let i = lv.pending.length - 1; i >= 0; i -= 1) register(lv.pending[i]); lv.pending = []; };
  const lastChild = () => (parent && parent.kids && parent.kids.length ? parent.kids[parent.kids.length - 1] : null);
  let inContent = false;
  let count = 0;
  while (pos < text.length) {
    let end = text.indexOf('\n', pos);
    if (end < 0) end = text.length;
    const line = text.charCodeAt(end - 1) === 13 ? text.slice(pos, end - 1) : text.slice(pos, end);
    pos = end + 1;
    if (tick && ++count % 20000 === 0) await tick();
    if (!line) continue;
    if (line.startsWith('Input:')) {
      const m = /^Input:(\d+):(.*)$/.exec(line);
      if (m) sx.inputs.push({ tag: Number(m[1]), name: m[2] });
      continue;
    }
    if (!inContent) {
      let m;
      if (line === 'Content:') inContent = true;
      else if ((m = /^Unit:(-?\d+)/.exec(line))) sx.preUnit = Number(m[1]);
      else if ((m = /^X Offset:(-?\d+)/.exec(line))) sx.preX = Number(m[1]);
      else if ((m = /^Y Offset:(-?\d+)/.exec(line))) sx.preY = Number(m[1]);
      else if ((m = /^Magnification:(-?\d+)/.exec(line))) sx.preMag = Number(m[1]);
      continue;
    }
    if (line.startsWith('Postamble:')) break;
    const c = line[0];
    const rest = line.slice(1);
    try {
      if (c === '!' || c === '%' || c === 'c') continue;
      if (c === '<' || c === '>' || c === 'f') { sx.unsupported = true; break; }
      if (c === '{') {
        page = num(rest);
        sheet = { type: SHEET, page, kids: [], hboxes: [] };
        if (!sx.sheets.has(page)) sx.sheets.set(page, sheet);
        if (!sx.first) sx.first = sheet;
        parent = sheet; levels = [{ pending: [] }]; lastK = lastG = null;
        continue;
      }
      if (!sheet) continue;
      if (c === '}') { sheet = parent = null; continue; }
      if (c === '[') {
        const n = fields(rest, 3); n.type = VBOX; n.kids = [];
        append(n); parent = n; levels.push({ pending: [] }); registerLine(n); lastK = lastG = null;
        continue;
      }
      if (c === ']') {
        if (parent.type !== VBOX) continue;
        const box = parent;
        if (!box.kids.length) register(box);
        registerPending(level()); levels.pop();
        parent = box.parent;
        setPendingTlc(level(), box);
        lastK = lastG = null;
        continue;
      }
      if (c === '(') {
        const n = fields(rest, 3); n.type = HBOX; n.kids = [];
        n.hV = n.h; n.vV = n.v; n.wV = n.W; n.htV = n.H; n.dV = n.D;
        append(n); parent = n; levels.push({ pending: [] });
        const bd = { type: BOX_BDRY, tag: n.tag, line: n.line, column: n.column, h: n.h, v: n.v };
        append(bd); register(bd);
        registerLine(n); lastK = lastG = null;
        continue;
      }
      if (c === ')') {
        if (parent.type !== HBOX) continue;
        const box = parent;
        sheet.hboxes.push(box); // next_hbox: the last closed first (reversed below)
        const ks = box.kids;
        const child = ks[ks.length - 1];
        if (ks.length > 1) {
          let weight = 0; let sum = 0;
          ks[0].line = ks[1].line;
          for (let i = 1; i < ks.length; i += 1) {
            const k = ks[i];
            if (k.type === HBOX) {
              if (k.weight) { weight += k.weight; sum += k.mean * k.weight; } else { weight += 1; sum += k.mean; }
            } else { weight += 1; sum += k.line; }
          }
          box.mean = Math.floor((sum + Math.floor(weight / 2)) / weight);
          box.weight = weight;
        } else { box.mean = box.line; box.weight = 1; }
        const bd = { type: BOX_BDRY, h: box.hV + box.wV, v: box.vV };
        setTlc(bd, child);
        append(bd);
        ks[0].h = box.hV; ks[0].v = box.vV;
        if (lastK && lastG) {
          for (let i = 0; i + 1 < ks.length; i += 1) if (ks[i + 1] === lastK) { setTlc(lastK, ks[i]); setTlc(lastG, ks[i]); break; }
        }
        registerPending(level()); levels.pop();
        parent = box.parent;
        setPendingTlc(level(), box);
        containBox(parent, boxV(box));
        lastK = lastG = null;
        continue;
      }
      if (c === 'v' || c === 'h') {
        const n = fields(rest, 3); n.type = c === 'v' ? VOID_VBOX : VOID_HBOX;
        append(n); setPendingTlc(level(), n);
        if (c === 'h') containBox(parent, dataBox(n));
        registerLine(n); lastK = lastG = null;
        continue;
      }
      if (c === 'k') {
        const n = fields(rest, 1); n.type = KERN;
        append(n); register(n); setPendingTlc(level(), n); containBox(parent, dataXob(n)); registerLine(n);
        lastK = n; lastG = null;
        continue;
      }
      if (c === 'g') {
        const n = fields(rest, 0); n.type = GLUE;
        append(n); register(n); setPendingTlc(level(), n); containPoint(parent, n.h, n.v); registerLine(n);
        if (lastK) lastG = n; else lastK = lastG = null;
        continue;
      }
      if (c === 'r') {
        const n = fields(rest, 3); n.type = RULE;
        append(n); register(n); setPendingTlc(level(), n); registerLine(n);
        lastK = lastG = null;
        continue;
      }
      if (c === '$') {
        const n = fields(rest, 0); n.type = MATH;
        append(n); register(n); setPendingTlc(level(), n); containPoint(parent, n.h, n.v); registerLine(n);
        lastK = lastG = null;
        continue;
      }
      if (c === 'x') {
        const n = fields(rest, 0); n.type = BOUNDARY;
        const prev = lastChild();
        append(n);
        const lv = level();
        if ((prev && prev.type === BOX_BDRY) || (lv && lv.pending.length)) lv.pending.push(n);
        else register(n);
        containPoint(parent, n.h, n.v); registerLine(n);
        lastK = lastG = null;
        continue;
      }
    } catch { /* a bad record is skipped, as SyncTeX does */ }
  }
  for (const s of sx.sheets.values()) s.hboxes.reverse();
  // Units: SyncTeX's float arithmetic (synctex_scanner_parse).
  const preUnit = sx.preUnit > 0 ? sx.preUnit : 8192;
  const preMag = sx.preMag > 0 ? sx.preMag : 1000;
  sx.unit = f32(f32(preUnit / 65781.76) * (preMag / 1000));
  sx.xoff = f32(sx.preX * (preUnit / 65781.76));
  sx.yoff = f32(sx.preY * (preUnit / 65781.76));
  sx.bound = Math.trunc(1500000 / (preMag / 1000));
  return sx;
}

// ---------------------------------------------------------------------------
// Edit query (synctex_iterator_new_edit and its helpers).

function hDistance(hit, n) {
  let min; let max; let w;
  switch (n.type) {
    case VBOX: case VOID_VBOX: case VOID_HBOX:
      w = n.W; min = n.h; max = min + (w > 0 ? w : -w);
      return hit.h < min ? min - hit.h : hit.h > max ? max - hit.h : 0;
    case HBOX:
      w = hboxW(n); min = hboxH(n); max = min + (w > 0 ? w : -w);
      return hit.h < min ? min - hit.h : hit.h > max ? max - hit.h : 0;
    case KERN: {
      max = n.W;
      if (max < 0) { min = n.h; max = min - max; } else { min = -max; max = n.h; min += max; }
      const med = tdiv(min + max, 2);
      if (hit.h < min) return min - hit.h + 1;
      if (hit.h > max) return max - hit.h - 1;
      if (hit.h > med) return max - hit.h + 1;
      return min - hit.h - 1;
    }
    case RULE: case GLUE: case MATH: case BOUNDARY: case BOX_BDRY:
      return n.h - hit.h;
    default: return INT_MAX;
  }
}
function vDistance(hit, n) {
  let min; let max;
  switch (n.type) {
    case VBOX: case VOID_VBOX: case VOID_HBOX:
      min = n.v; max = min + abs(n.D); min -= abs(n.H);
      break;
    case HBOX: {
      min = hboxV(n); const d = hboxD(n); max = min + (d > 0 ? d : -d); const h = hboxHt(n); min -= (h > 0 ? h : -h);
      break;
    }
    case RULE: case KERN: case GLUE: case MATH: {
      const p = n.parent;
      min = n.v; max = min + abs((p && p.D) || 0); min -= abs((p && p.H) || 0);
      break;
    }
    default: return INT_MAX;
  }
  return hit.v < min ? min - hit.v : hit.v > max ? max - hit.v : 0;
}
const inBox = (hit, n) => !!n && hDistance(hit, n) === 0 && vDistance(hit, n) === 0;

function smallest(node, other) {
  const w = abs(hboxW(node)); const ow = abs(hboxW(other));
  const th = abs(hboxD(node)) + abs(hboxHt(node)); const oth = abs(hboxD(other)) + abs(hboxHt(other));
  const area = th * w; const oarea = oth * ow;
  if (area < oarea) return node;
  if (area > oarea) return other;
  if (abs(node.W) > abs(other.W)) return node;
  if (abs(node.W) < abs(other.W)) return other;
  if (th < oth) return node;
  if (th > oth) return other;
  return node;
}
function boxDistance(hit, b) {
  if (hit.v < b.minV) {
    if (hit.h < b.minH) return b.minV - hit.v + b.minH - hit.h;
    if (hit.h <= b.maxH) return b.minV - hit.v;
    return b.minV - hit.v + hit.h - b.maxH;
  }
  if (hit.v <= b.maxV) {
    if (hit.h < b.minH) return b.minH - hit.h;
    if (hit.h <= b.maxH) return 0;
    return hit.h - b.maxH;
  }
  if (hit.h < b.minH) return hit.v - b.maxV + b.minH - hit.h;
  if (hit.h <= b.maxH) return hit.v - b.maxV;
  return hit.v - b.maxV + hit.h - b.maxH;
}
function nodeDistance(hit, n) {
  if (!n) return INT_MAX;
  const p = n.parent;
  switch (n.type) {
    case VBOX: {
      const minH = n.h; const minV0 = n.v;
      return boxDistance(hit, { minH, maxH: minH + abs(n.W), minV: minV0 - abs(n.H), maxV: minV0 + abs(n.D) });
    }
    case HBOX: {
      const minH = hboxH(n); const v = hboxV(n);
      return boxDistance(hit, { minH, maxH: minH + abs(hboxW(n)), minV: v - abs(hboxHt(n)), maxV: v + abs(hboxD(n)) });
    }
    case VOID_VBOX: case VOID_HBOX: {
      const b = { minH: n.h, maxH: n.h, minV: n.v - abs(n.H), maxV: n.v + abs(n.D) };
      const d = boxDistance(hit, b);
      b.minH += abs(n.W); b.maxH = b.minH;
      const dd = boxDistance(hit, b);
      return d < dd ? d : dd;
    }
    case KERN: {
      const b = { minH: n.h, maxH: n.h, maxV: n.v, minV: n.v - abs((p && p.H) || 0) };
      const d = boxDistance(hit, b);
      b.minH -= n.W; b.maxH = b.minH;
      const dd = boxDistance(hit, b);
      return d < dd ? d : dd;
    }
    case GLUE: case MATH: case BOUNDARY: case BOX_BDRY:
      return boxDistance(hit, { minH: n.h, maxH: n.h, maxV: n.v, minV: n.v - abs((p && p.H) || 0) });
    default: return INT_MAX;
  }
}
function deepestV2(hit, node) {
  if (!node || !firstChild(node)) return null;
  for (const child of node.kids) {
    if (inBox(hit, child)) {
      const deep = deepestV2(hit, child);
      if (deep) return deep;
    }
  }
  if (node.type === VBOX) {
    let best = null; let bd = INT_MAX;
    for (const child of node.kids) {
      if (firstChild(child)) {
        const d = nodeDistance(hit, child);
        if (d <= bd) { best = child; bd = d; }
      }
    }
    if (best) return best;
  }
  return inBox(hit, node) ? node : null;
}
function deepestV3(hit, node) {
  if (!node || !firstChild(node)) return { node: null, distance: INT_MAX };
  for (const child of node.kids) {
    const deep = deepestV3(hit, child);
    if (deep.node) return deep;
  }
  if (node.type === VBOX) {
    let best = { node: null, distance: INT_MAX };
    for (const child of node.kids) {
      if (firstChild(child)) {
        const d = nodeDistance(hit, child);
        if (d < best.distance) best = { node: child, distance: d };
      }
    }
    if (best.node) return best;
  }
  return inBox(hit, node) ? { node, distance: 0 } : { node: null, distance: INT_MAX };
}
function closestDeepChild(hit, node) {
  let best = { node: null, distance: INT_MAX };
  if (!firstChild(node)) return best;
  for (const child of node.kids) {
    const nd = isBox(child) ? closestDeepChild(hit, child) : { node: child, distance: nodeDistance(hit, child) };
    if (nd.distance < best.distance || (nd.distance === best.distance && !(nd.node && nd.node.type === KERN))) best = nd;
  }
  return best;
}
const preferSmaller = (cur, cand) => cur.tag === cand.tag && (cur.line > cand.line || (cur.line === cand.line && cur.column > cand.column));
function closestChildrenInBox(hit, node) {
  const none = () => ({ l: { node: null, distance: INT_MAX }, r: { node: null, distance: INT_MAX } });
  if (!firstChild(node)) return none();
  if (node.type !== HBOX) return none(); // the vbox variant never finds a child (SyncTeX 1.21)
  const nds = none();
  for (const child of node.kids) {
    let d = hDistance(hit, child);
    if (d > 0) {
      if (nds.r.distance > d) nds.r = { node: child, distance: d };
      else if (nds.r.distance === d && nds.r.node && preferSmaller(nds.r.node, child)) nds.r = { node: child, distance: d };
    } else if (d === 0) {
      if (firstChild(child)) return closestChildrenInBox(hit, child);
      nds.l = { node: child, distance: 0 };
    } else {
      d = -d;
      if (nds.l.distance > d) nds.l = { node: child, distance: d };
      else if (nds.l.distance === d && nds.l.node && preferSmaller(nds.l.node, child)) nds.l = { node: child, distance: d };
    }
  }
  for (const side of ['l', 'r']) {
    if (!nds[side].node) continue;
    const nd = deepestV3(hit, nds[side].node);
    if (nd.node) nds[side] = nd;
    const deep = closestDeepChild(hit, nds[side].node);
    if (deep.node) nds[side] = { ...nds[side], node: deep.node };
  }
  return nds;
}

/** `synctex edit -o page:x:y`: the source records at a page point (bp from the top left), best first. */
export function synctexEditQuery(sx, page, x, y) {
  const sheet = sx.sheets.get(page) || (page === 0 ? sx.first : null);
  if (!sheet || !(sx.unit > 0)) return [];
  const hit = { h: Math.trunc(f32(f32(f32(x) - sx.xoff) / sx.unit)), v: Math.trunc(f32(f32(f32(y) - sx.yoff) / sx.unit)) };
  let nds = null; let node = null;
  const list = sheet.hboxes;
  for (let i = 0; i < list.length; i += 1) {
    if (!inBox(hit, list[i])) continue;
    node = list[i];
    for (let j = i + 1; j < list.length; j += 1) if (inBox(hit, list[j])) node = smallest(list[j], node);
    node = deepestV2(hit, node);
    nds = closestChildrenInBox(hit, node);
    break;
  }
  if (!nds) {
    node = firstChild(sheet);
    if (!node) return [];
    nds = { l: closestDeepChild(hit, node), r: { node: null, distance: INT_MAX } };
  }
  let { l, r } = nds;
  if (r.node && l.node) {
    if (r.node.tag !== l.node.tag || r.node.line !== l.node.line || r.node.column !== l.node.column) {
      if (r.node.line < l.node.line) [l, r] = [r, l];
      else if (r.node.line === l.node.line && l.distance > r.distance) [l, r] = [r, l];
      return [l.node, r.node].map((n) => result(sx, n));
    }
    if (l.distance > r.distance) l = r;
  } else if (r.node) l = r;
  else if (!l.node) l = { node, distance: 0 };
  return l.node ? [result(sx, l.node)] : [];
}
function result(sx, n) {
  const input = sx.inputs.find((i) => i.tag === n.tag);
  return { input: input ? input.name : null, line: n.line, column: n.column };
}

// ---------------------------------------------------------------------------
// Display query (synctex_iterator_new_display).

// File names as SyncTeX compares them: "./" segments do not count.
const canon = (p) => p.split(/[/\\]/).filter((seg, i, all) => seg !== '.' || i === all.length - 1).join('/');
const baseName = (p) => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
function tagOf(sx, name) {
  const want = canon(name);
  const exact = sx.inputs.find((i) => canon(i.name) === want);
  if (exact) return exact.tag;
  const base = baseName(name);
  const same = sx.inputs.filter((i) => baseName(i.name) === base);
  if (!same.length) return 0;
  // A second input with that base name and another path: ambiguous.
  return same.every((i) => i.name === same[0].name) ? same[0].tag : 0;
}
/** synctex_scanner_get_tag: the name as TeX wrote it, else relative to the output's folder, else ever longer tails of an absolute name. */
function tagFor(sx, name, output = '') {
  if (!name || /[/\\]$/.test(name)) return 0;
  let tag = tagOf(sx, name);
  if (tag) return tag;
  let k = 0;
  while (k < name.length && k < output.length && name[k] === output[k]) k += 1;
  while (k > 0 && !/[/\\]/.test(name[k - 1])) k -= 1;
  if (k > 0 && (tag = tagOf(sx, name.slice(k)))) return tag;
  if (/^[/\\]/.test(name)) {
    for (let i = name.length - 1; i > 0; i -= 1) if (/[/\\]/.test(name[i]) && (tag = tagOf(sx, name.slice(i + 1)))) return tag;
  }
  return 0;
}
function displayCandidates(sx, tag, line, excludeBox) {
  // A tree of handles as SyncTeX builds it: siblings are pages, children the
  // other results of the same page.
  const list = sx.lists.get((tag + line) % LISTS) || [];
  const match = (t) => !(excludeBox && isBox(t)) && t.tag === tag && t.line === line;
  let i = list.length - 1;
  for (; i >= 0; i -= 1) if (match(list[i])) break;
  if (i < 0) return null;
  const H = (target) => ({ target, child: null, sibling: null, weight: 0 });
  let first = H(list[i]);
  let page = list[i].page;
  for (i -= 1; i >= 0; i -= 1) {
    const t = list[i];
    if (!match(t)) continue;
    const res = H(t);
    if (t.page === page) { res.child = first; first = res; continue; }
    first.sibling = res;
    for (i -= 1; i >= 0; i -= 1) {
      const t2 = list[i];
      if (!match(t2)) continue;
      const r2 = H(t2);
      let same = first;
      page = t2.page;
      for (;;) {
        if (same.target.page === page) { r2.child = same.child; same.child = r2; } else if (same.sibling) { same = same.sibling; continue; } else { r2.sibling = first; first = r2; }
        break;
      }
    }
    return first;
  }
  return first;
}
function verticallySorted(sibling) {
  const tmp = new Map(); // parent box → weight (SyncTeX keeps it in the box)
  for (let h = sibling; h; h = h.child) tmp.set(h.target.parent, 0);
  for (let h = sibling; h; h = h.child) {
    const parent = h.target.parent;
    let weight = tmp.get(parent) || 0;
    if (weight === 0) {
      for (const N of (parent && parent.kids) || []) if (N.tag === sibling.target.tag && N.line === sibling.target.line) weight += 1;
      h.weight = weight;
      tmp.set(parent, weight);
    }
  }
  let h = sibling.child; sibling.child = null;
  const res = { node: sibling, count: 0 };
  while (h) {
    let next;
    let N = res.node;
    if (h.weight > N.weight) { next = h.child; h.child = N; res.node = h; } else if (h.weight === 0) { next = h.child; h.child = null; } else {
      while (N.child) { const nn = N.child; N = nn; if (h.weight < nn.weight) continue; break; }
      next = h.child; const old = N.child; N.child = h; h.child = old;
    }
    h = next;
  }
  res.count = 1;
  h = res.node;
  for (let n = h.child; n; n = h.child) {
    if (n.weight === 0) { h.child = null; break; }
    res.count += 1;
    h = n;
  }
  return res;
}
/** `synctex view -i line:column:input`: the PDF places of a source line, in SyncTeX's order. */
export function synctexViewQuery(sx, name, line, pageHint = 0, output = '') {
  const tag = tagFor(sx, name, output);
  if (!tag) return [];
  const maxLine = sx.maxLine.get(tag) || 0;
  if (line > maxLine) line = maxLine;
  let offset = 1;
  for (let tries = 100; tries > 0; tries -= 1) {
    if (line > maxLine) continue;
    const res = displayCandidates(sx, tag, line, true) || displayCandidates(sx, tag, line, false);
    if (res) {
      let next = res.sibling; res.sibling = null;
      let best = Math.abs(pageHint - res.target.page);
      let cn = verticallySorted(res);
      let top = cn.node;
      let count = cn.count;
      while (next) {
        let sib = next; next = sib.sibling; sib.sibling = null;
        cn = verticallySorted(sib); count += cn.count; sib = cn.node;
        const m = Math.abs(pageHint - sib.target.page);
        if (m < best) { sib.sibling = top; top = sib; best = m; } else { sib.sibling = top.sibling; top.sibling = sib; }
      }
      const out = [];
      for (let t = top, n = top; out.length < count && n;) {
        out.push(viewResult(sx, n.target));
        n = n.child || (t = t.sibling);
      }
      return out;
    }
    line += offset;
    offset = offset < 0 ? -(offset - 1) : -(offset + 1);
    if (line <= 0) { line += offset; offset = offset < 0 ? -(offset - 1) : -(offset + 1); }
  }
  return [];
}
function meanLine(n) {
  if (n.mean != null) return n.mean;
  if (n.parent && n.parent.mean != null) return n.parent.mean;
  return n.line;
}
function boxVisible(sx, n) {
  if (!isBox(n)) { if (!n.parent || n.parent.type === SHEET) return null; n = n.parent; }
  const mean = meanLine(n);
  for (let p = n.parent; p && p.type !== SHEET; p = p.parent) {
    if (!isHbox(p)) continue;
    if (abs(mean - meanLine(p)) > 1) return n;
    if (p.W > sx.bound || p.H + p.D > sx.bound) return p;
    n = p;
  }
  return n;
}
function viewResult(sx, n) {
  const H = (d) => f32(f32(f32(d) * sx.unit) + sx.xoff);
  const V = (d) => f32(f32(f32(d) * sx.unit) + sx.yoff);
  const S = (d) => f32(f32(d) * sx.unit);
  let x = n.h;
  if (n.type === KERN) x = n.W > 0 ? n.h - n.W : n.h;
  else if (n.type === RULE) x = n.W > 0 ? n.h : n.h - n.W;
  const b = boxVisible(sx, n) || n;
  return { page: n.page, x: H(x), y: V(n.v), h: H(hV(b)), v: f32(V(vV(b)) + S(dV(b))), W: S(wV(b)), H: f32(S(htV(b)) + S(dV(b))) };
}

// ---------------------------------------------------------------------------
// The index of each paper's SyncTeX file, built when the server is idle.

const indexes = new Map(); // file → { stamp, sx } | { stamp, pending: Promise }
const MAX_INDEXES = 4;
const stampOf = (file) => { try { const st = fs.statSync(file); return `${st.mtimeMs}:${st.size}`; } catch { return null; } };
const yieldNow = () => new Promise((r) => setImmediate(r));

/** Parse a SyncTeX file into memory (in slices, between other requests). */
export async function loadSynctexIndex(file) {
  const stamp = stampOf(file);
  if (!stamp) return null;
  const cur = indexes.get(file);
  if (cur && cur.stamp === stamp) return cur.failed ? null : cur.sx || cur.pending;
  const pending = (async () => {
    try {
      const raw = await fs.promises.readFile(file);
      const text = (file.endsWith('.gz') ? await gunzip(raw) : raw).toString('utf8');
      const sx = await parseSynctex(text, yieldNow);
      if (stampOf(file) !== stamp) { if (indexes.get(file)?.pending === pending) indexes.delete(file); return null; }
      indexes.delete(file);
      // A file this port does not read (PDF forms) is left to `synctex`.
      indexes.set(file, sx.unsupported ? { stamp, failed: true } : { stamp, sx });
      while (indexes.size > MAX_INDEXES) indexes.delete(indexes.keys().next().value);
      return sx.unsupported ? null : sx;
    } catch {
      if (indexes.get(file)?.pending === pending) indexes.set(file, { stamp, failed: true });
      return null;
    }
  })();
  indexes.set(file, { stamp, pending });
  return pending;
}
/** The parsed index of a SyncTeX file when it is ready and current, else null. */
export function synctexIndex(file) {
  const cur = file && indexes.get(file);
  if (!cur || !cur.sx || cur.stamp !== stampOf(file)) return null;
  return cur.sx;
}
