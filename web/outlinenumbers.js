// The numbers the last build gave to entries without a label, read from the
// text of the PDF at their places (update41 §1); of a display with several
// numbered rows, also which row is where. No number found: the entry stands
// without one.
import { getTextContent, itemBox } from './pdf/pdf.js';

const NUM = String.raw`(?:\d+|[A-Z]|[IVXLCDM]+)(?:[.–-]\d+)*(?:(?<=\d)[a-z])?[′'*]?`;
const plain = (s) => String(s || '').replace(/\\[a-zA-Z@]+\s*/g, '').replace(/[^\p{L}\p{N}]+/gu, '').toLowerCase();

/** The items of a page as lines of text: [{ y, h, s, x, r }], top to bottom, within a box. */
function linesIn(items, box) {
  const inside = items.filter((b) => b.base > box.y - 2 && b.y + b.h / 2 < box.y + box.h + 4 && b.x + b.w > box.x - 3 && b.x < box.x + box.w + 3).sort((a, b) => a.base - b.base);
  const lines = [];
  for (const b of inside) {
    const l = lines.find((x) => Math.abs(x.base - b.base) < 2.5);
    if (l) l.items.push(b); else lines.push({ base: b.base, items: [b] });
  }
  return lines.map((l) => {
    l.items.sort((a, b) => a.x - b.x);
    let s = '';
    let end = null;
    for (const b of l.items) { s += `${end != null && b.x - end > 1.2 ? ' ' : ''}${b.str}`; end = b.x + b.w; }
    return { y: Math.min(...l.items.map((b) => b.y)), h: Math.max(...l.items.map((b) => b.h)), s: s.replace(/\s+/g, ' ').trim(), base: l.base };
  });
}

/** "Theorem 3.2", "3.2 Theorem", "3.1 Title": the number at the beginning of a line. */
export function leadingNumber(line, { kind, type, title }) {
  if (kind === 'theorem') {
    const name = plain(type);
    const after = new RegExp(`^(\\p{L}[\\p{L}\\s.-]*?)\\s*(${NUM})(?=[\\s.:)(]|$)`, 'u').exec(line);
    // ("Theorem. A set" has no number.)
    if (after && plain(after[1]) === name && (!after[1].endsWith('.') || type.trim().endsWith('.'))) return after[2];
    const before = new RegExp(`^(${NUM})\\.?\\s+(\\p{L}[\\p{L}\\s-]*)`, 'u').exec(line);
    return before && plain(before[2]).startsWith(name) ? before[1] : null;
  }
  const m = new RegExp(`^(?:\\p{L}+\\s+)?(${NUM})[.:]?\\s+(.*)$`, 'u').exec(line);
  if (!m) return null;
  // (A title that begins with a number, or a letter: "A lemma".)
  const t = plain(title);
  return t && !t.startsWith(plain(m[1])) && t.slice(0, 4) === plain(m[2]).slice(0, Math.min(4, t.length)) ? m[1] : null;
}

/** The equation numbers of a display's lines: [{ n, y, h }]. */
export function displayNumbers(lines) {
  const out = [];
  const re = new RegExp(`^\\((${NUM})\\)(?=\\s|$)|(?:^|\\s)\\((${NUM})\\)$`, 'u');
  for (const l of lines) { const m = re.exec(l.s); if (m) out.push({ n: m[1] || m[2], y: l.y, h: l.h }); }
  return out;
}

/** Give the rows of one display their numbers and places: { [i]: { number?, y?, h? } } by the rows' order. */
export function matchRows(rows, found, lines) {
  const out = rows.map(() => ({}));
  const numbered = rows.map((e, i) => i).filter((i) => rows[i].numbered);
  // One line each: by order; otherwise what the labels say.
  if (found.length === numbered.length) numbered.forEach((i, k) => { out[i] = { number: found[k].n, y: found[k].y, h: found[k].h }; });
  else for (const i of numbered) { const f = rows[i].number && found.find((x) => x.n === rows[i].number); if (f) out[i] = { number: f.n, y: f.y, h: f.h }; }
  rows.forEach((e, i) => {
    if (!e.tag) return;
    const tag = plain(e.tag);
    const l = lines.find((x) => (tag ? plain(x.s).endsWith(tag) || plain(x.s).startsWith(tag) : /\(\s*\S\s*\)$/.test(x.s) && !/\([\w.]+\)$/.test(x.s)));
    if (l) out[i] = { y: l.y, h: l.h };
  });
  return out;
}

const known = new WeakMap(); // the PDF → Map(entry of the build → what was read)
/**
 * Read what is missing; first the pages near `page`. onSome(map) as it comes:
 * Map(e.built → { number, y, h }).
 */
export async function readNumbers(doc, entries, page, onSome, alive) {
  let got = known.get(doc);
  if (!got) { got = new Map(); known.set(doc, got); }
  const jobs = new Map(); // page → [() …]
  const add = (p, f) => { if (!jobs.has(p)) jobs.set(p, []); jobs.get(p).push(f); };
  const displays = new Map();
  for (const e of entries) {
    if (e.built == null || !e.pdf || got.has(e.built)) continue;
    if (e.kind === 'formula') { const k = `${e.file}:${e.begin}:${e.pdf.page}:${e.pdf.y}`; if (!displays.has(k)) displays.set(k, []); displays.get(k).push(e); } else if (e.numbered && !e.number) {
      add(e.pdf.page, (items) => {
        const first = linesIn(items(e.pdf.page), e.pdf)[0];
        got.set(e.built, { number: (first && leadingNumber(first.s, e)) || null });
      });
    }
  }
  for (const rows of displays.values()) {
    if (rows.length === 1 && (rows[0].number || rows[0].tag)) continue;
    const boxes = rows[0].parts || [rows[0].pdf];
    if (boxes.some((b) => b.page > doc.numPages)) continue;
    add(boxes[boxes.length - 1].page, (items) => {
      const lines = boxes.flatMap((b) => linesIn(items(b.page), b).map((l) => ({ ...l, page: b.page })));
      const found = displayNumbers(lines).map((f) => ({ ...f, page: (lines.find((l) => l.y === f.y) || {}).page }));
      const r = matchRows(rows, found, lines);
      rows.forEach((e, i) => got.set(e.built, rows.length === 1 ? { number: r[i].number || null } : r[i]));
    });
    for (const b of boxes) add(b.page, () => {});
  }
  if (got.size) onSome(got);
  const pages = [...jobs.keys()].filter((p) => p <= doc.numPages).sort((a, b) => Math.abs(a - page) - Math.abs(b - page));
  const read = new Map();
  const load = async (p) => {
    if (read.has(p)) return;
    const [pg, content] = await Promise.all([doc.getPage(p), getTextContent(doc, p)]);
    const H = pg.view[3];
    read.set(p, content.items.filter((it) => it.str && it.str.trim()).map((it) => ({ ...itemBox(it, H), str: it.str })));
  };
  let since = Date.now();
  for (const p of pages) {
    await load(p);
    for (const x of [p - 1, p + 1]) if (jobs.has(x)) await load(x); // (a display over a page break)
    if (!alive()) return;
    for (const f of jobs.get(p)) f((q) => read.get(q) || []);
    if (Date.now() - since > 150) { onSome(got); await new Promise((r) => setTimeout(r)); since = Date.now(); if (!alive()) return; }
  }
  onSome(got);
}
