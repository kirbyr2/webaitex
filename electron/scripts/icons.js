// The app icons for packaging, made from branding/webaitex-logo-small-512.png
// with no extra tools: PNGs of 16 to 512 px (halving with averaged, alpha-
// weighted pixels), a Windows .ico and a macOS .icns (both PNG-based).
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Decode an 8-bit RGBA, non-interlaced PNG: { width, height, data }. */
function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(SIG)) throw new Error('not a PNG');
  let pos = 8;
  let width; let height; const idat = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const body = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0); height = body.readUInt32BE(4);
      if (body[8] !== 8 || body[9] !== 6 || body[12] !== 0) throw new Error('only 8-bit RGBA, non-interlaced PNGs are supported');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  const data = Buffer.alloc(stride * height);
  const paeth = (a, b, c) => { const p = a + b - c; const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? b : c; };
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = data.subarray(y * stride, (y + 1) * stride);
    const prev = y ? data.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= 4 ? out[i - 4] : 0; const b = prev ? prev[i] : 0; const c = prev && i >= 4 ? prev[i - 4] : 0;
      const pred = filter === 0 ? 0 : filter === 1 ? a : filter === 2 ? b : filter === 3 ? (a + b) >> 1 : filter === 4 ? paeth(a, b, c) : NaN;
      if (Number.isNaN(pred)) throw new Error(`bad PNG filter ${filter}`);
      out[i] = (src[i] + pred) & 0xff;
    }
  }
  return { width, height, data };
}

const CRC_TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function chunk(type, body) {
  const len = Buffer.alloc(4); len.writeUInt32BE(body.length);
  const tb = Buffer.concat([Buffer.from(type, 'latin1'), body]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(tb));
  return Buffer.concat([len, tb, crc]);
}

function encodePng({ width, height, data }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

/** Half the size: each pixel the alpha-weighted average of a 2x2 block. */
function halve({ width, height, data }) {
  const w = width >> 1; const h = height >> 1;
  const out = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let r = 0; let g = 0; let b = 0; let a = 0;
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = ((y * 2 + dy) * width + x * 2 + dx) * 4;
        const al = data[i + 3];
        r += data[i] * al; g += data[i + 1] * al; b += data[i + 2] * al; a += al;
      }
      const o = (y * w + x) * 4;
      if (a) { out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a); }
      out[o + 3] = Math.round(a / 4);
    }
  }
  return { width: w, height: h, data: out };
}

/** PNGs by size (512 down to 16) from a 512 px RGBA PNG. */
function pngSizes(src) {
  let img = decodePng(src);
  if (img.width !== 512 || img.height !== 512) throw new Error('the source icon must be 512x512');
  const out = { 512: src };
  while (img.width > 16) { img = halve(img); out[img.width] = encodePng(img); }
  return out;
}

function makeIco(pngs, sizes = [16, 32, 64, 128, 256]) {
  const head = Buffer.alloc(6 + 16 * sizes.length);
  head.writeUInt16LE(0, 0); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4);
  let offset = head.length;
  sizes.forEach((s, i) => {
    const e = 6 + i * 16;
    head[e] = s >= 256 ? 0 : s; head[e + 1] = s >= 256 ? 0 : s;
    head.writeUInt16LE(1, e + 4); head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(pngs[s].length, e + 8); head.writeUInt32LE(offset, e + 12);
    offset += pngs[s].length;
  });
  return Buffer.concat([head, ...sizes.map((s) => pngs[s])]);
}

function makeIcns(pngs) {
  const entries = [['icp4', 16], ['icp5', 32], ['icp6', 64], ['ic07', 128], ['ic08', 256], ['ic09', 512], ['ic11', 32], ['ic12', 64], ['ic13', 256], ['ic14', 512]];
  const parts = entries.map(([type, s]) => { const h = Buffer.alloc(8); h.write(type, 0, 'latin1'); h.writeUInt32BE(8 + pngs[s].length, 4); return Buffer.concat([h, pngs[s]]); });
  const body = Buffer.concat(parts);
  const h = Buffer.alloc(8); h.write('icns', 0, 'latin1'); h.writeUInt32BE(8 + body.length, 4);
  return Buffer.concat([h, body]);
}

/** Write icon.png, icon.ico and icon.icns into dir; returns their paths. */
function writeIcons(srcFile, dir) {
  const pngs = pngSizes(fs.readFileSync(srcFile));
  fs.mkdirSync(dir, { recursive: true });
  const files = { png: path.join(dir, 'icon.png'), ico: path.join(dir, 'icon.ico'), icns: path.join(dir, 'icon.icns') };
  fs.writeFileSync(files.png, pngs[512]);
  fs.writeFileSync(files.ico, makeIco(pngs));
  fs.writeFileSync(files.icns, makeIcns(pngs));
  return files;
}

module.exports = { decodePng, encodePng, halve, pngSizes, makeIco, makeIcns, writeIcons };
