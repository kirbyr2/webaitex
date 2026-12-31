// Saving an enlarged image (update44): the whole image, under its own name.
const EXTS = { 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'image/gif': ['gif'], 'image/webp': ['webp'], 'image/heic': ['heic', 'heif'], 'image/heif': ['heif', 'heic'], 'image/svg+xml': ['svg'], 'image/bmp': ['bmp'], 'image/avif': ['avif'] };

/** The name to save an image by: its own, with the ending of what it is (a photo converted from HEIC is a JPEG); without one, image.png. */
export function imageFileName(name, mime) {
  const base = String(name || '').split(/[\\/]/).pop().trim();
  const exts = EXTS[String(mime || '').toLowerCase()];
  if (!base) return `image.${exts ? exts[0] : 'png'}`;
  const m = /^(.+)\.([a-z0-9]{2,5})$/i.exec(base);
  if (!exts || (m && exts.includes(m[2].toLowerCase()))) return base;
  return `${m && Object.values(EXTS).some((l) => l.includes(m[2].toLowerCase())) ? m[1] : base}.${exts[0]}`;
}

/**
 * iPhones and iPads: a link's download can't put an image into Photos, and in
 * an app opened from the Home Screen it leads to a page without a way back. The
 * system's share sheet saves it there or in Files (only on HTTPS).
 */
export function sharesImages() {
  const ua = navigator.userAgent || '';
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  return ios && !!navigator.share && !!navigator.canShare;
}

/** The image at an address as a file to share, or null when the system can't take it. */
export async function shareable(src, name) {
  try {
    const r = await fetch(src);
    if (!r.ok) return null;
    const blob = await r.blob();
    const file = new File([blob], name, { type: blob.type });
    return navigator.canShare({ files: [file] }) ? file : null;
  } catch { return null; }
}
