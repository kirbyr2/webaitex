// DjVu container parsing that the page decoder (djvu-rs) does not expose:
// the IFF structure, the bundled directory (DIRM), the outline (NAVM) and the
// hyperlinks of each page (ANTa / ANTz). BZZ is the DjVu general-purpose
// compressor (ZP arithmetic coding + move-to-front + Burrows-Wheeler), ported
// from the DjVu v3 specification. Pure JavaScript, used by the browser and the
// unit tests.

// ---------------------------------------------------------------------------
// ZP coder tables (DjVu v3 specification).
export const ZP_P = new Uint16Array([
  0x8000, 0x8000, 0x8000, 0x6bbd, 0x6bbd, 0x5d45, 0x5d45, 0x51b9, 0x51b9, 0x4813, 0x4813, 0x3fd5, 0x3fd5, 0x38b1, 0x38b1, 0x3275, 0x3275, 0x2cfd, 0x2cfd, 0x2825, 0x2825, 0x23ab, 0x23ab, 0x1f87,
  0x1f87, 0x1bbb, 0x1bbb, 0x1845, 0x1845, 0x1523, 0x1523, 0x1253, 0x1253, 0x0fcf, 0x0fcf, 0x0d95, 0x0d95, 0x0b9d, 0x0b9d, 0x09e3, 0x09e3, 0x0861, 0x0861, 0x0711, 0x0711, 0x05f1, 0x05f1, 0x04f9,
  0x04f9, 0x0425, 0x0425, 0x0371, 0x0371, 0x02d9, 0x02d9, 0x0259, 0x0259, 0x01ed, 0x01ed, 0x0193, 0x0193, 0x0149, 0x0149, 0x010b, 0x010b, 0x00d5, 0x00d5, 0x00a5, 0x00a5, 0x007b, 0x007b, 0x0057,
  0x0057, 0x003b, 0x003b, 0x0023, 0x0023, 0x0013, 0x0013, 0x0007, 0x0007, 0x0001, 0x0001, 0x5695, 0x24ee, 0x8000, 0x0d30, 0x481a, 0x0481, 0x3579, 0x017a, 0x24ef, 0x007b, 0x1978, 0x0028, 0x10ca,
  0x000d, 0x0b5d, 0x0034, 0x078a, 0x00a0, 0x050f, 0x0117, 0x0358, 0x01ea, 0x0234, 0x0144, 0x0173, 0x0234, 0x00f5, 0x0353, 0x00a1, 0x05c5, 0x011a, 0x03cf, 0x01aa, 0x0285, 0x0286, 0x01ab, 0x03d3,
  0x011a, 0x05c5, 0x00ba, 0x08ad, 0x007a, 0x0ccc, 0x01eb, 0x1302, 0x02e6, 0x1b81, 0x045e, 0x24ef, 0x0690, 0x2865, 0x09de, 0x3987, 0x0dc8, 0x2c99, 0x10ca, 0x3b5f, 0x0b5d, 0x5695, 0x078a, 0x8000,
  0x050f, 0x24ee, 0x0358, 0x0d30, 0x0234, 0x0481, 0x0173, 0x017a, 0x00f5, 0x007b, 0x00a1, 0x0028, 0x011a, 0x000d, 0x01aa, 0x0034, 0x0286, 0x00a0, 0x03d3, 0x0117, 0x05c5, 0x01ea, 0x08ad, 0x0144,
  0x0ccc, 0x0234, 0x1302, 0x0353, 0x1b81, 0x05c5, 0x24ef, 0x03cf, 0x2b74, 0x0285, 0x201d, 0x01ab, 0x1715, 0x011a, 0x0fb7, 0x00ba, 0x0a67, 0x01eb, 0x06e7, 0x02e6, 0x0496, 0x045e, 0x030d, 0x0690,
  0x0206, 0x09de, 0x0155, 0x0dc8, 0x00e1, 0x2b74, 0x0094, 0x201d, 0x0188, 0x1715, 0x0252, 0x0fb7, 0x0383, 0x0a67, 0x0547, 0x06e7, 0x07e2, 0x0496, 0x0bc0, 0x030d, 0x1178, 0x0206, 0x19da, 0x0155,
  0x24ef, 0x00e1, 0x320e, 0x0094, 0x432a, 0x0188, 0x447d, 0x0252, 0x5ece, 0x0383, 0x8000, 0x0547, 0x481a, 0x07e2, 0x3579, 0x0bc0, 0x24ef, 0x1178, 0x1978, 0x19da, 0x2865, 0x24ef, 0x3987, 0x320e,
  0x2c99, 0x432a, 0x3b5f, 0x447d, 0x5695, 0x5ece, 0x8000, 0x8000, 0x5695, 0x481a, 0x481a, 0x8000, 0x8000, 0x8000, 0x8000, 0x8000,
]);
export const ZP_M = new Uint16Array(256);
[0x0000, 0x0000, 0x0000, 0x10a5, 0x10a5, 0x1f28, 0x1f28, 0x2bd3, 0x2bd3, 0x36e3, 0x36e3, 0x408c, 0x408c, 0x48fd, 0x48fd, 0x505d, 0x505d, 0x56d0, 0x56d0, 0x5c71, 0x5c71, 0x615b, 0x615b, 0x65a5,
  0x65a5, 0x6962, 0x6962, 0x6ca2, 0x6ca2, 0x6f74, 0x6f74, 0x71e6, 0x71e6, 0x7404, 0x7404, 0x75d6, 0x75d6, 0x7768, 0x7768, 0x78c2, 0x78c2, 0x79ea, 0x79ea, 0x7ae7, 0x7ae7, 0x7bbe, 0x7bbe, 0x7c75,
  0x7c75, 0x7d0f, 0x7d0f, 0x7d91, 0x7d91, 0x7dfe, 0x7dfe, 0x7e5a, 0x7e5a, 0x7ea6, 0x7ea6, 0x7ee6, 0x7ee6, 0x7f1a, 0x7f1a, 0x7f45, 0x7f45, 0x7f6b, 0x7f6b, 0x7f8d, 0x7f8d, 0x7faa, 0x7faa, 0x7fc3,
  0x7fc3, 0x7fd7, 0x7fd7, 0x7fe7, 0x7fe7, 0x7ff2, 0x7ff2, 0x7ffa, 0x7ffa, 0x7fff, 0x7fff].forEach((v, i) => { ZP_M[i] = v; });
export const ZP_UP = new Uint8Array([
  84, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47, 48, 49, 50,
  51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 81, 82, 81, 82, 9, 86, 5, 88, 89, 90, 91, 92, 93, 94, 95, 96, 97, 82,
  99, 76, 101, 70, 103, 66, 105, 106, 107, 66, 109, 60, 111, 56, 69, 114, 65, 116, 61, 118, 57, 120, 53, 122, 49, 124, 43, 72, 39, 60, 33, 56, 29, 52, 23, 48, 23, 42, 137, 38, 21, 140, 15,
  142, 9, 144, 141, 146, 147, 148, 149, 150, 151, 152, 153, 154, 155, 70, 157, 66, 81, 62, 75, 58, 69, 54, 65, 50, 167, 44, 65, 40, 59, 34, 55, 30, 175, 24, 177, 178, 179, 180, 181, 182,
  183, 184, 69, 186, 59, 188, 55, 190, 51, 192, 47, 194, 41, 196, 37, 198, 199, 72, 201, 62, 203, 58, 205, 54, 207, 50, 209, 46, 211, 40, 213, 36, 215, 30, 217, 26, 219, 20, 71, 14, 61, 14, 57,
  8, 53, 228, 49, 230, 45, 232, 39, 234, 35, 138, 29, 24, 25, 240, 19, 22, 13, 16, 13, 10, 7, 244, 249, 10, 89, 230, 0, 0, 0, 0, 0,
]);
export const ZP_DN = new Uint8Array([
  145, 4, 3, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 40, 41, 42, 43, 44, 45, 46, 47,
  48, 49, 50, 51, 52, 53, 54, 55, 56, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 67, 68, 69, 70, 71, 72, 73, 74, 75, 76, 77, 78, 79, 80, 85, 226, 6, 176, 143, 138, 141, 112, 135, 104, 133, 100,
  129, 98, 127, 72, 125, 102, 123, 60, 121, 110, 119, 108, 117, 54, 115, 48, 113, 134, 59, 132, 55, 130, 51, 128, 47, 126, 41, 62, 37, 66, 31, 54, 25, 50, 131, 46, 17, 40, 15, 136, 7, 32,
  139, 172, 9, 170, 85, 168, 248, 166, 247, 164, 197, 162, 95, 160, 173, 158, 165, 156, 161, 60, 159, 56, 71, 52, 163, 48, 59, 42, 171, 38, 169, 32, 53, 26, 47, 174, 193, 18, 191, 222, 189,
  218, 187, 216, 185, 214, 61, 212, 53, 210, 49, 208, 45, 206, 39, 204, 195, 202, 31, 200, 243, 64, 239, 56, 237, 52, 235, 48, 233, 44, 231, 38, 229, 34, 227, 28, 225, 22, 223, 16, 221, 220,
  63, 8, 55, 224, 51, 2, 47, 87, 43, 246, 37, 244, 33, 238, 27, 236, 21, 16, 15, 8, 241, 242, 7, 10, 245, 2, 1, 83, 250, 2, 143, 246, 0, 0, 0, 0, 0,
]);

/** ZP arithmetic decoder over a byte array (bytes past the end read as 0xff). */
export class ZpDecoder {
  constructor(data) {
    this.data = data;
    this.pos = 0;
    this.a = 0;
    this.buf = 0; // bit buffer (at most 32 bits)
    this.count = 0;
    this.c = ((this.byte() << 8) | this.byte()) >>> 0;
    this.refill();
    this.fence = Math.min(this.c, 0x7fff);
  }
  byte() { const b = this.pos < this.data.length ? this.data[this.pos] : 0xff; this.pos += 1; return b; }
  refill() { while (this.count <= 24) { this.buf = ((this.buf << 8) | this.byte()) >>> 0; this.count += 8; } }
  shiftIn(n) {
    this.count -= n;
    const mask = (1 << n) - 1;
    this.c = ((this.c << n) | ((this.buf >>> this.count) & mask)) & 0xffff;
    if (this.count < 16) this.refill();
    this.fence = Math.min(this.c, 0x7fff);
  }
  renorm() {
    let n = 0;
    while (n < 16 && (this.a & (0x8000 >>> n))) n += 1;
    this.a = (this.a << n) & 0xffff;
    this.shiftIn(n);
  }
  /** Decode one bit with an adaptive context ctx[i]. */
  bit(ctx, i) {
    const st = ctx[i];
    const mps = st & 1;
    let z = this.a + ZP_P[st];
    if (z <= this.fence) { this.a = z; return mps; }
    const d = 0x6000 + ((this.a + z) >> 2);
    if (z > d) z = d;
    if (z > this.c) {
      const comp = 0x10000 - z;
      this.a = (this.a + comp) & 0xffff;
      this.c = (this.c + comp) & 0xffff;
      ctx[i] = ZP_DN[st];
      this.renorm();
      return 1 - mps;
    }
    if (this.a >= ZP_M[st]) ctx[i] = ZP_UP[st];
    this.a = (z << 1) & 0xffff;
    this.shiftIn(1);
    return mps;
  }
  /** Decode one bit without a context (probability one half). */
  passthrough() {
    const z = (0x8000 + (this.a >> 1)) & 0xffff;
    if (z > this.c) {
      const comp = 0x10000 - z;
      this.a = (this.a + comp) & 0xffff;
      this.c = (this.c + comp) & 0xffff;
      this.renorm();
      return 1;
    }
    this.a = (z << 1) & 0xffff;
    this.shiftIn(1);
    return 0;
  }
}

const MAX_BZZ_OUTPUT = 64 << 20;

/** Decompress a BZZ stream. */
export function bzzDecode(data) {
  if (!data || data.length < 2) throw new Error('BZZ data too short');
  const zp = new ZpDecoder(data);
  const ctx = new Uint8Array(300);
  const parts = [];
  let total = 0;
  for (;;) {
    let size = 1;
    while (size < (1 << 24)) size = (size << 1) | zp.passthrough();
    size -= 1 << 24;
    if (!size) break;
    if (size > (4 << 20) || total + size > MAX_BZZ_OUTPUT) throw new Error('BZZ block too large');
    parts.push(bzzBlock(zp, ctx, size));
    total += size - 1;
    if (zp.pos > data.length + 32) throw new Error('BZZ data truncated');
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

function bzzBlock(zp, ctx, size) {
  let fshift = 0;
  if (zp.passthrough()) { fshift += 1; if (zp.passthrough()) fshift += 1; }
  const mtf = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) mtf[i] = i;
  const freq = new Uint32Array(4);
  let fadd = 4;
  let mtfno = 3;
  let marker = -1;
  const bwt = new Uint8Array(size);
  const bits = (base, n) => { let v = 1; while (v < (1 << n)) v = (v << 1) | zp.bit(ctx, base - 1 + v); return v - (1 << n); };
  for (let i = 0; i < size; i += 1) {
    const cid = Math.min(mtfno, 2);
    let pos;
    let off = 0;
    if (zp.bit(ctx, off + cid)) pos = 0;
    else {
      off += 3;
      if (zp.bit(ctx, off + cid)) pos = 1;
      else {
        off += 3;
        pos = 256;
        for (let k = 1, start = 2; k <= 7; k += 1, start <<= 1) {
          if (zp.bit(ctx, off)) { pos = start + bits(off + 1, k); break; }
          off += 1 << k;
        }
      }
    }
    mtfno = pos;
    if (pos === 256) { bwt[i] = 0; marker = i; continue; }
    const sym = mtf[pos];
    bwt[i] = sym;
    fadd += fadd >>> fshift;
    if (fadd > 0x10000000) { fadd >>>= 24; for (let k = 0; k < 4; k += 1) freq[k] >>>= 24; }
    let fc = fadd;
    if (pos < 4) fc += freq[pos];
    let k = pos;
    for (; k >= 4; k -= 1) mtf[k] = mtf[k - 1];
    for (; k > 0 && fc >= freq[k - 1]; k -= 1) { mtf[k] = mtf[k - 1]; freq[k] = freq[k - 1]; }
    mtf[k] = sym;
    freq[k] = fc;
  }
  if (marker < 0) throw new Error('BZZ block without marker');
  // Inverse Burrows-Wheeler transform.
  const count = new Uint32Array(256);
  const rank = new Uint32Array(size);
  for (let i = 0; i < size; i += 1) {
    if (i === marker) continue;
    const b = bwt[i];
    rank[i] = count[b];
    count[b] += 1;
  }
  const start = new Uint32Array(256);
  let run = 1;
  for (let b = 0; b < 256; b += 1) { start[b] = run; run += count[b]; }
  const out = new Uint8Array(size - 1);
  let j = 0;
  for (let n = size - 1; n > 0;) {
    const b = bwt[j];
    n -= 1;
    out[n] = b;
    j = start[b] + rank[j];
  }
  return out;
}

// ---------------------------------------------------------------------------
// IFF structure.

const td = new TextDecoder('utf-8');
const id4 = (d, o) => String.fromCharCode(d[o], d[o + 1], d[o + 2], d[o + 3]);
const u32 = (d, o) => ((d[o] << 24) >>> 0) + (d[o + 1] << 16) + (d[o + 2] << 8) + d[o + 3];

/** Chunks of a FORM body: [{ id, start (of the id), data offset, size, form }]. */
function chunksOf(d, from, to) {
  const out = [];
  let o = from;
  while (o + 8 <= to) {
    const id = id4(d, o);
    const size = u32(d, o + 4);
    const data = o + 8;
    if (data + size > to) break;
    const c = { id, start: o, data, size };
    if (id === 'FORM' && size >= 4) { c.form = id4(d, data); c.children = chunksOf(d, data + 4, data + size); }
    out.push(c);
    o = data + size + (size & 1);
  }
  return out;
}

export function parseIff(d) {
  if (d.length < 16) throw new Error('Not a DjVu file');
  const off = id4(d, 0) === 'AT&T' ? 4 : 0;
  const top = chunksOf(d, off, d.length)[0];
  if (!top || top.id !== 'FORM' || !['DJVU', 'DJVM', 'DJVI'].includes(top.form)) throw new Error('Not a DjVu file');
  return top;
}

const chunkData = (d, c) => d.subarray(c.data, c.data + c.size);

// ---------------------------------------------------------------------------
// Annotations (ANTa / ANTz): a list of S-expressions.

export function parseSexp(text) {
  let i = 0;
  const s = text;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i += 1; };
  const atom = () => {
    ws();
    if (s[i] === '(') {
      i += 1;
      const list = [];
      for (;;) { ws(); if (i >= s.length) return list; if (s[i] === ')') { i += 1; return list; } list.push(atom()); }
    }
    if (s[i] === '"') {
      i += 1;
      let out = '';
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length) {
          const n = s[i + 1];
          const esc = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', a: '\x07', '\\': '\\', '"': '"' };
          if (/[0-7]/.test(n)) { const m = /^[0-7]{1,3}/.exec(s.slice(i + 1)); out += String.fromCharCode(parseInt(m[0], 8)); i += 1 + m[0].length; continue; }
          out += esc[n] ?? n;
          i += 2;
          continue;
        }
        out += s[i];
        i += 1;
      }
      i += 1;
      return { str: out };
    }
    const m = /^[^\s()"]+/.exec(s.slice(i));
    if (!m) { i += 1; return ''; }
    i += m[0].length;
    return m[0];
  };
  const out = [];
  for (;;) { ws(); if (i >= s.length) break; if (s[i] === ')') { i += 1; continue; } out.push(atom()); }
  return out;
}

const strOf = (v) => (v && typeof v === 'object' && 'str' in v ? v.str : typeof v === 'string' ? v : '');

/**
 * Hyperlinks of one page: [{ url, target, comment, box: { x, y, w, h } }] in
 * page pixels with a top-left origin (DjVu stores a bottom-left origin).
 */
export function pageLinks(antText, pageHeight) {
  const out = [];
  for (const e of parseSexp(antText)) {
    if (!Array.isArray(e) || e[0] !== 'maparea') continue;
    let url = e[1];
    let target = null;
    if (Array.isArray(url) && url[0] === 'url') { target = strOf(url[2]) || null; url = strOf(url[1]); } else url = strOf(url);
    const comment = strOf(e[2]);
    const shape = e.find((x, k) => k >= 3 && Array.isArray(x) && ['rect', 'oval', 'poly', 'text', 'line'].includes(x[0]));
    if (!shape || !url) continue;
    const nums = shape.slice(1).map(Number).filter((n) => Number.isFinite(n));
    let x0; let y0; let x1; let y1;
    if (shape[0] === 'poly' || shape[0] === 'line') {
      const xs = nums.filter((_, k) => k % 2 === 0); const ys = nums.filter((_, k) => k % 2 === 1);
      if (!xs.length) continue;
      x0 = Math.min(...xs); x1 = Math.max(...xs); y0 = Math.min(...ys); y1 = Math.max(...ys);
    } else {
      if (nums.length < 4) continue;
      [x0, y0] = nums; x1 = x0 + nums[2]; y1 = y0 + nums[3];
    }
    out.push({ url, target, comment, box: { x: x0, y: pageHeight - y1, w: x1 - x0, h: y1 - y0 } });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Document structure.

function readZ(d, o) { let e = o; while (e < d.length && d[e]) e += 1; return [td.decode(d.subarray(o, e)), e + 1]; }

/** The bundled directory: [{ id, name, title, type ('include'|'page'|'thumbnails'|'shared'), offset, size }]. */
export function parseDirm(d) {
  const bundled = !!(d[0] & 0x80);
  const n = (d[1] << 8) | d[2];
  let o = 3;
  const offsets = [];
  if (bundled) for (let k = 0; k < n; k += 1, o += 4) offsets.push(u32(d, o));
  const z = bzzDecode(d.subarray(o));
  const files = [];
  let p = 0;
  for (let k = 0; k < n; k += 1, p += 3) files.push({ size: (z[p] << 16) | (z[p + 1] << 8) | z[p + 2], offset: offsets[k] ?? null });
  for (let k = 0; k < n; k += 1, p += 1) {
    const f = z[p];
    files[k].type = ['include', 'page', 'thumbnails', 'shared'][f & 0x3f] || 'include';
    files[k].hasName = !!(f & 0x80);
    files[k].hasTitle = !!(f & 0x40);
  }
  for (const f of files) {
    [f.id, p] = readZ(z, p);
    if (f.hasName) [f.name, p] = readZ(z, p); else f.name = f.id;
    if (f.hasTitle) [f.title, p] = readZ(z, p); else f.title = f.id;
  }
  return { bundled, files };
}

/** The outline: [{ title, url, children }]. */
export function parseNavm(d) {
  const z = bzzDecode(d);
  let p = 0;
  const total = (z[0] << 8) | z[1];
  p = 2;
  let read = 0;
  const one = () => {
    if (read >= total || p + 4 > z.length) return null;
    read += 1;
    const count = z[p];
    const tlen = (z[p + 1] << 16) | (z[p + 2] << 8) | z[p + 3];
    p += 4;
    const title = td.decode(z.subarray(p, p + tlen));
    p += tlen;
    const ulen = (z[p] << 16) | (z[p + 1] << 8) | z[p + 2];
    p += 3;
    const url = td.decode(z.subarray(p, p + ulen));
    p += ulen;
    const children = [];
    for (let k = 0; k < count; k += 1) { const c = one(); if (!c) break; children.push(c); }
    return { title, url, children };
  };
  const out = [];
  while (read < total) { const b = one(); if (!b) break; out.push(b); }
  return out;
}

const antOf = (d, chunks) => {
  let text = '';
  for (const c of chunks) {
    if (c.id === 'ANTa') text += `${td.decode(chunkData(d, c))}\n`;
    else if (c.id === 'ANTz') { try { text += `${td.decode(bzzDecode(chunkData(d, c)))}\n`; } catch { /* damaged */ } }
  }
  return text;
};

function infoOf(d, chunks) {
  const c = chunks.find((x) => x.id === 'INFO');
  if (!c || c.size < 4) return null;
  const o = c.data;
  const width = (d[o] << 8) | d[o + 1];
  const height = (d[o + 2] << 8) | d[o + 3];
  const dpi = c.size >= 8 ? (d[o + 6] | (d[o + 7] << 8)) : 300;
  const flags = c.size >= 10 ? d[o + 9] : 0;
  const rot = { 1: 0, 6: 90, 2: 180, 5: 270 }[flags & 7] || 0;
  return { width, height, dpi: dpi >= 25 && dpi <= 6000 ? dpi : 300, rotation: rot };
}

/**
 * Structure of a DjVu file: pages (id, title, size at native resolution,
 * links), the outline and a resolver for internal link targets.
 * Links in shared annotation files (INCL) apply to the pages that include them.
 */
export function djvuStructure(bytes) {
  const d = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const top = parseIff(d);
  const pages = [];
  let outline = [];
  const pageOf = (form, meta) => {
    const info = infoOf(d, form.children) || { width: 0, height: 0, dpi: 300, rotation: 0 };
    let ant = antOf(d, form.children);
    for (const inc of form.children.filter((c) => c.id === 'INCL')) {
      const name = td.decode(chunkData(d, inc)).trim();
      if (meta.shared && meta.shared.has(name)) ant += meta.shared.get(name);
    }
    const h = info.rotation === 90 || info.rotation === 270 ? info.width : info.height;
    return { index: pages.length, id: meta.id || String(pages.length + 1), title: meta.title || '', ...info, links: ant ? pageLinks(ant, h) : [] };
  };
  if (top.form === 'DJVU') pages.push(pageOf(top, {}));
  else if (top.form === 'DJVM') {
    const dirm = top.children.find((c) => c.id === 'DIRM');
    const dir = dirm ? parseDirm(chunkData(d, dirm)) : { files: [] };
    const forms = top.children.filter((c) => c.id === 'FORM');
    const byOffset = new Map(forms.map((f) => [f.start, f]));
    const formFor = (f, k) => (f.offset != null ? byOffset.get(f.offset) : forms[k]) || null;
    // Shared annotations first (they are included by name).
    const shared = new Map();
    dir.files.forEach((f, k) => { const form = formFor(f, k); if (form && f.type !== 'page' && form.form === 'DJVI') shared.set(f.id, antOf(d, form.children)); });
    dir.files.forEach((f, k) => {
      if (f.type !== 'page') return;
      const form = formFor(f, k);
      if (form && form.form === 'DJVU') pages.push(pageOf(form, { id: f.id, title: f.title !== f.id ? f.title : '', shared }));
    });
    const navm = top.children.find((c) => c.id === 'NAVM');
    if (navm) { try { outline = parseNavm(chunkData(d, navm)); } catch { outline = []; } }
  }
  const byId = new Map();
  pages.forEach((p, k) => { byId.set(p.id, k); if (p.title) byId.set(p.title, k); });
  /** Page index (0-based) of an internal URL ("#12", "#+1", "#-1", "#name"), or null. */
  const resolve = (url, from = 0) => {
    if (typeof url !== 'string' || !url.startsWith('#')) return null;
    const v = url.slice(1);
    if (/^[+-]\d+$/.test(v)) { const k = from + Number(v); return k >= 0 && k < pages.length ? k : null; }
    if (byId.has(v)) return byId.get(v);
    if (/^\d+$/.test(v)) { const k = Number(v) - 1; return k >= 0 && k < pages.length ? k : null; }
    return null;
  };
  return { kind: top.form, pages, outline, resolve };
}
