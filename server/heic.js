// Image attachments the agents can read (update29): Claude and Codex take
// PNG, JPEG, GIF and WebP only. HEIC/HEIF photos (iPhones) are converted to
// JPEG before they are saved; other formats (SVG, BMP, AVIF, …) are refused.
// The converter (heic-convert: libheif as WebAssembly, then the pure-JS
// jpeg-js; no native binary) is loaded only when a HEIC/HEIF image arrives.
import { HttpError } from './files.js';

/** The formats agents accept, by MIME type: the attachment's extension. */
export const AGENT_IMAGE_EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' };
export const HEIC_MIMES = new Set(['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence']);
export const HEIC_EXTS = new Set(['heic', 'heif']);

export const UNSUPPORTED = 'Agents don\'t support this image format. Convert it to PNG or JPEG first.';
export const NOT_CONVERTED = 'This image couldn\'t be converted. Convert it to PNG or JPEG first.';
export const unsupportedImage = () => new HttpError(415, UNSUPPORTED, { code: 'image-unsupported' });

/** 'agent' (kept as it is), 'heic' (converted) or null (refused), from a MIME type. */
export function imageClass(mime) {
  const m = String(mime || '').toLowerCase();
  if (AGENT_IMAGE_EXT[m]) return 'agent';
  if (HEIC_MIMES.has(m)) return 'heic';
  return null;
}

let loaded = null;
/** Whether the converter has been loaded (tests: not before a HEIC/HEIF image). */
export const converterLoaded = () => !!loaded;

/**
 * HEIC/HEIF bytes as a JPEG (the photo's rotation and mirroring applied by
 * libheif). A file that can't be decoded throws a 422 naming that.
 * convert: the converter (tests); by default heic-convert, loaded now.
 */
export async function heicToJpeg(buffer, { convert = null } = {}) {
  let fn = convert;
  if (!fn) {
    if (!loaded) loaded = import('heic-convert').then((m) => m.default || m);
    fn = await loaded;
  }
  try {
    const out = await fn({ buffer, format: 'JPEG', quality: 0.9 });
    const jpeg = Buffer.from(out);
    if (!jpeg.length) throw new Error('empty');
    return jpeg;
  } catch {
    throw new HttpError(422, NOT_CONVERTED, { code: 'image-not-converted' });
  }
}
