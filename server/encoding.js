// Text encodings for source files: detection on read, conversion on save
// and the per-repository record of encodings chosen in the editor.
import fs from 'node:fs';
import path from 'node:path';
import { LOCAL_DIR } from './files.js';
import { writeJsonAtomic } from './config.js';
import { readStateFile, isObject } from './localstate.js';

// Encodings the editor can open and save without loss. Multi-byte legacy
// encodings use a table built from the platform decoder (round trip checked).
const CANDIDATES = [
  { id: 'UTF-8', decoder: 'utf-8' },
  { id: 'ISO-8859-1', decoder: 'latin1' },
  { id: 'Windows-1252', decoder: 'windows-1252' },
  { id: 'GBK', decoder: 'gbk' },
  { id: 'Big5', decoder: 'big5' },
  { id: 'Shift_JIS', decoder: 'shift_jis' },
];

function decoderWorks(name) {
  try { new TextDecoder(name); return true; } catch { return false; }
}

export const ENCODINGS = CANDIDATES.filter((e) => decoderWorks(e.decoder)).map((e) => e.id);

const ALIASES = new Map([
  ['utf8', 'UTF-8'], ['utf-8', 'UTF-8'], ['utf-8 unicode', 'UTF-8'], ['unicode', 'UTF-8'],
  ['latin1', 'ISO-8859-1'], ['latin-1', 'ISO-8859-1'], ['iso-8859-1', 'ISO-8859-1'], ['isolatin', 'ISO-8859-1'], ['iso latin 1', 'ISO-8859-1'],
  ['cp1252', 'Windows-1252'], ['windows-1252', 'Windows-1252'], ['windows latin 1', 'Windows-1252'],
  ['gbk', 'GBK'], ['gb2312', 'GBK'], ['cp936', 'GBK'],
  ['big5', 'Big5'], ['big-5', 'Big5'],
  ['shift_jis', 'Shift_JIS'], ['shift-jis', 'Shift_JIS'], ['sjis', 'Shift_JIS'],
]);

/** The canonical name of a supported encoding, or null. */
export function normalizeEncoding(name) {
  if (!name || typeof name !== 'string') return null;
  const id = ALIASES.get(name.trim().toLowerCase()) || ENCODINGS.find((e) => e.toLowerCase() === name.trim().toLowerCase());
  return id && ENCODINGS.includes(id) ? id : null;
}

const decoderName = (enc) => CANDIDATES.find((e) => e.id === enc).decoder;

const tables = new Map();
/** char → bytes for a legacy encoding (built once from the decoder). */
function encodeTable(enc) {
  if (tables.has(enc)) return tables.get(enc);
  const map = new Map();
  const dec = new TextDecoder(decoderName(enc), { fatal: true });
  const tryBytes = (bytes) => {
    let s;
    try { s = dec.decode(Uint8Array.from(bytes)); } catch { return; }
    if ([...s].length !== 1 || map.has(s) || s === '�') return;
    map.set(s, bytes);
  };
  for (let b = 0x80; b <= 0xff; b += 1) tryBytes([b]);
  if (['GBK', 'Big5', 'Shift_JIS'].includes(enc)) {
    for (let a = 0x81; a <= 0xfe; a += 1) for (let b = 0x40; b <= 0xfe; b += 1) tryBytes([a, b]);
  }
  tables.set(enc, map);
  return map;
}

/**
 * Encode text. Returns { buffer } or { unrepresentable: [{ char, line, column }] }
 * listing (up to 50) characters the encoding cannot represent.
 */
export function encodeText(text, enc) {
  if (enc === 'UTF-8') return { buffer: Buffer.from(text, 'utf8') };
  const table = enc === 'ISO-8859-1' ? null : encodeTable(enc);
  const out = [];
  const bad = [];
  let line = 1; let column = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp < 0x80) out.push(cp);
    else if (enc === 'ISO-8859-1' && cp <= 0xff) out.push(cp);
    else if (table && table.has(ch)) out.push(...table.get(ch));
    else if (bad.length < 50) bad.push({ char: ch, line, column: column + 1 });
    if (ch === '\n') { line += 1; column = 0; } else column += 1;
  }
  return bad.length ? { unrepresentable: bad } : { buffer: Buffer.from(out) };
}

export function decodeBuffer(buf, enc) {
  if (enc === 'UTF-8') {
    const s = buf.toString('utf8');
    return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
  }
  return new TextDecoder(decoderName(enc)).decode(buf);
}

function isUtf8(buf) {
  try { new TextDecoder('utf-8', { fatal: true }).decode(buf); return true; } catch { return false; }
}

const DIRECTIVE = /^(\s*%\s*!\s*TeX\s+encoding\s*=\s*)([^\s%]+)(.*)$/im;
const PROGRAM = /^\s*%\s*!\s*TeX\s+(?:TS-)?program\s*=\s*([A-Za-z0-9_-]+)/im;

/** The encoding named by a `% !TeX encoding = …` directive in the first lines. */
export function directiveEncoding(text) {
  const head = text.split('\n').slice(0, 20).join('\n');
  const m = DIRECTIVE.exec(head);
  return m ? normalizeEncoding(m[2]) : null;
}

/** Rewrite an existing encoding directive to name `enc`; other text is unchanged. */
export function setDirectiveEncoding(text, enc) {
  const lines = text.split('\n');
  for (let i = 0; i < Math.min(lines.length, 20); i += 1) {
    const m = DIRECTIVE.exec(lines[i]);
    if (m && m.index === 0) {
      if (normalizeEncoding(m[2]) === enc) return text;
      lines[i] = `${m[1]}${enc}${m[3]}`;
      return lines.join('\n');
    }
  }
  return text;
}

/** The engine named by `% !TeX program = …` on the first lines: pdflatex | xelatex | lualatex | null. */
export function directiveProgram(text) {
  const head = String(text || '').split('\n').slice(0, 20).join('\n');
  const m = PROGRAM.exec(head);
  if (!m) return null;
  const p = m[1].toLowerCase();
  if (['pdflatex', 'pdftex', 'latex'].includes(p)) return 'pdflatex';
  if (['xelatex', 'xetex'].includes(p)) return 'xelatex';
  if (['lualatex', 'luatex'].includes(p)) return 'lualatex';
  return null;
}

/** The directives a new TeX file starts with (empty body). */
export function newTexContent(encoding, engine) {
  const lines = [];
  if (encoding) lines.push(`% !TeX encoding = ${encoding}`);
  if (engine && engine !== 'project') lines.push(`% !TeX program = ${engine}`);
  return lines.length ? `${lines.join('\n')}\n` : '';
}

// ---------------------------------------------------------------------------
// Per-repository record (.webaitex-local/encodings.json).

const recordFile = (repo) => path.join(repo, LOCAL_DIR, 'encodings.json');

export function readRecord(repo) {
  const valid = (v) => isObject(v) && Object.values(v).every((x) => typeof x === 'string');
  return readStateFile(recordFile(repo), { validate: valid, localDir: path.join(repo, LOCAL_DIR) }) || {};
}

export function recordEncoding(repo, rel, enc) {
  const rec = readRecord(repo);
  if (rec[rel] === enc) return;
  if (enc === 'UTF-8') delete rec[rel]; else rec[rel] = enc;
  try { writeJsonAtomic(recordFile(repo), rec, 0o644); } catch { /* best effort */ }
}

/**
 * Decide a file's encoding: an explicit TeX directive (it travels with the
 * file, so it wins over a stale record after an outside edit), the recorded
 * choice, UTF-8, else Latin-1.
 */
export function detectEncoding(buf, { repo, rel } = {}) {
  const latin = buf.subarray(0, 4096).toString('latin1');
  const dir = directiveEncoding(latin);
  if (dir) return dir;
  if (repo && rel) {
    const rec = normalizeEncoding(readRecord(repo)[rel]);
    if (rec) return rec;
  }
  if (isUtf8(buf)) return 'UTF-8';
  return 'ISO-8859-1';
}
