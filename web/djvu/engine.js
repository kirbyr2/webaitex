// DjVu documents in the browser: the djvu-rs WebAssembly decoder (MIT),
// loaded on demand from /assets/djvu/ the first time a DjVu file opens, plus
// the structure (outline, links, page ids) from format.js.
// Page coordinates are points (1/72 inch) with a top-left origin, like PDF.
import { djvuStructure } from './format.js';

let decoder = null;
export function loadDecoder() {
  if (!decoder) {
    const url = '/assets/djvu/djvu_rs.js';
    decoder = import(/* webpackIgnore: true */ url).then(async (m) => { await m.default(); return m; });
    decoder.catch(() => { decoder = null; });
  }
  return decoder;
}

const docs = new Map(); // url -> Promise<Doc>

class Doc {
  constructor(m, bytes) {
    this.m = m;
    this.doc = m.WasmDocument.from_bytes(bytes);
    this.structure = djvuStructure(bytes);
    this.numPages = this.doc.page_count();
    this.sizes = [];
    this.dpis = [];
    for (let i = 0; i < this.numPages; i += 1) {
      const p = this.doc.page(i);
      try { this.sizes.push({ w: p.width_at(72), h: p.height_at(72) }); this.dpis.push(p.dpi() || 300); } finally { p.free(); }
    }
    this.zoneCache = new Map();
  }
  /** Leaf text zones of a page in points: [{ str, x, y, w, h }]; [] without a text layer. */
  zones(i) {
    if (!this.zoneCache.has(i)) {
      const p = this.doc.page(i);
      let list = [];
      try {
        const j = p.text_zones_json(72);
        if (j) list = JSON.parse(j).map((z) => ({ str: z.t, x: z.x, y: z.y, w: z.w, h: z.h }));
      } catch { list = []; } finally { p.free(); }
      this.zoneCache.set(i, list);
    }
    return this.zoneCache.get(i);
  }
  hasText() {
    for (let i = 0; i < this.numPages; i += 1) if (this.zones(i).length) return true;
    return false;
  }
  /** RGBA pixels of page i at a scale (1 = 72 dpi). */
  render(i, scale) {
    const dpi = Math.max(10, Math.min(1200, Math.round(72 * scale)));
    const p = this.doc.page(i);
    try {
      const w = p.width_at(dpi); const h = p.height_at(dpi);
      return { w, h, pixels: p.render(dpi) };
    } finally { p.free(); }
  }
  /** Links of page i in points: [{ url, page (0-based internal target or null), x, y, w, h }]. */
  links(i) {
    const s = this.structure.pages[i];
    if (!s) return [];
    const k = 72 / (this.dpis[i] || s.dpi || 300);
    return s.links.map((l) => {
      const page = this.structure.resolve(l.url, i);
      return { url: page == null && !l.url.startsWith('#') ? l.url : null, page, x: l.box.x * k, y: l.box.y * k, w: l.box.w * k, h: l.box.h * k, comment: l.comment };
    }).filter((l) => l.url || l.page != null);
  }
  /** The outline flattened with depth: [{ title, page (1-based) | null, depth }]. */
  outline() {
    const rows = [];
    const walk = (list, depth) => { for (const b of list) { const k = this.structure.resolve(b.url, 0); rows.push({ title: b.title, page: k == null ? null : k + 1, depth }); walk(b.children || [], depth + 1); } };
    walk(this.structure.outline, 0);
    return rows;
  }
}

/** Forget the loaded documents whose URL matches. */
export function dropDjvu(match) {
  for (const url of [...docs.keys()]) if (match(url)) docs.delete(url);
}

export function loadDjvu(url) {
  let p = docs.get(url);
  if (!p) {
    p = (async () => {
      const [m, bytes] = await Promise.all([loadDecoder(), fetch(url, { credentials: 'include' }).then(async (r) => {
        if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`);
        return new Uint8Array(await r.arrayBuffer());
      })]);
      return new Doc(m, bytes);
    })();
    docs.set(url, p);
    p.catch(() => docs.delete(url));
    if (docs.size > 4) { const first = docs.keys().next().value; if (first !== url) docs.delete(first); }
  }
  return p;
}

/** A PNG data URL of a region (points) of a page (1-based). */
export async function djvuRegion(url, page, rect, scale = 2.5) {
  const doc = await loadDjvu(url);
  const i = page - 1;
  if (i < 0 || i >= doc.numPages) return null;
  const { w, h, pixels } = doc.render(i, scale);
  const full = document.createElement('canvas');
  full.width = w; full.height = h;
  full.getContext('2d').putImageData(new ImageData(pixels, w, h), 0, 0);
  const sx = Math.max(0, Math.floor(rect.x * scale)); const sy = Math.max(0, Math.floor(rect.y * scale));
  const sw = Math.max(1, Math.min(w - sx, Math.ceil(rect.w * scale))); const sh = Math.max(1, Math.min(h - sy, Math.ceil(rect.h * scale)));
  const out = document.createElement('canvas');
  out.width = sw; out.height = sh;
  out.getContext('2d').drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);
  return out.toDataURL('image/png');
}
