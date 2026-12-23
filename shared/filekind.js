// What a file is (update38), the same for the server and the browser:
//   'build'   produced by a build (.aux, .log, the paper's PDF): read-only, no undo
//   'binary'  neither written nor built (figures, video, fonts, archives): a preview or Download, no undo
//   'source'  everything else, whatever its encoding: the editor, undo
// The server knows more than the name: the OUTPUT files a build recorded, the
// output folder and a file's first bytes (server/filekind.js).

/** Common build output, for files no build here has recorded. */
export const BUILD_EXTS = ['.aux', '.log', '.bbl', '.blg', '.toc', '.lof', '.lot', '.out', '.fls', '.fdb_latexmk', '.synctex.gz', '.synctex', '.nav', '.snm', '.vrb', '.bcf', '.run.xml', '.dvi', '.xdv'];
const BINARY = new Set([
  '.mp4', '.mov', '.mkv', '.webm', '.avi', '.mp3', '.wav', '.m4a', '.flac', '.ogg',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.heic', '.bmp', '.tiff', '.ico',
  '.pdf', '.djvu', '.docx', '.xlsx', '.pptx', '.odt',
  '.zip', '.gz', '.tgz', '.bz2', '.xz', '.7z', '.rar', '.ttf', '.otf', '.woff', '.woff2',
  '.exe', '.dll', '.so', '.dylib', '.o', '.class', '.jar', '.pyc', '.wasm', '.sqlite', '.db',
  '.m4v', '.aac', '.opus', '.tif', '.djv', '.heif', '.avif', '.tar',
]);
/** Build output that is no text either. */
const BINARY_BUILD = ['.synctex.gz', '.dvi', '.xdv'];

const lower = (name) => String(name || '').toLowerCase();
export const extOf = (name) => { const base = lower(name).split(/[\\/]/).pop(); const i = base.lastIndexOf('.'); return i > 0 ? base.slice(i) : ''; };
export const isBuildName = (name) => BUILD_EXTS.some((e) => lower(name).endsWith(e));
/** By its name alone it can't be text: a table lookup, nothing is read. */
export const isBinaryName = (name) => (isBuildName(name) ? BINARY_BUILD.some((e) => lower(name).endsWith(e)) : BINARY.has(extOf(name)));
/** 'build', 'binary' or 'source' by the name alone. */
export const nameKind = (name) => (isBuildName(name) ? 'build' : BINARY.has(extOf(name)) ? 'binary' : 'source');

/** A NUL byte in the first 8 KB means binary, as in Git. */
export const SNIFF_BYTES = 8000;
export function looksBinary(bytes) {
  const n = Math.min(bytes.length, SNIFF_BYTES);
  for (let i = 0; i < n; i += 1) if (bytes[i] === 0) return true;
  return false;
}

/** How the browser shows a file that is no text: 'image', 'video', 'audio' or null (the notice with Download). */
export function mediaKind(name) {
  const e = extOf(name);
  if (['.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.bmp', '.ico', '.avif'].includes(e)) return 'image';
  if (['.mp4', '.m4v', '.webm', '.mov'].includes(e)) return 'video';
  if (['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac'].includes(e)) return 'audio';
  return null;
}
