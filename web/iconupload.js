// Uploading a model icon or the user avatar (Settings): any SVG, PNG, JPEG or
// WebP up to 5 MB is drawn here onto a 256 × 256 transparent canvas (scaled to
// fit, centred, undistorted) and only that PNG goes to the server, which takes
// nothing else (server/icons.js). An SVG needs no sanitizing: drawn as an
// image its scripts never run, and what's stored is pixels.
import { api } from './api.js';
import { t } from './i18n.js';

export const ICON_PX = 256;
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
const TYPES = { svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
/** The file input's accept list. */
export const ICON_ACCEPT = '.svg,.png,.jpg,.jpeg,.webp,image/svg+xml,image/png,image/jpeg,image/webp';

/** The served URL of an uploaded icon (by name). */
export const iconUrl = (name) => `/api/icons?name=${encodeURIComponent(name)}`;

const fail = (msg) => { const e = new Error(msg); e.userMessage = true; return e; };

/** A length attribute in pixels (unitless or px), else null. */
const px = (v) => (v && /^\s*\d+(\.\d+)?\s*(px)?\s*$/.test(v) ? parseFloat(v) : null);

/** An SVG file with explicit width and height (from its viewBox when it has none), so it draws at its own aspect ratio. */
async function sizedSvg(file) {
  const doc = new DOMParser().parseFromString(await file.text(), 'image/svg+xml');
  const el = doc.documentElement;
  if (!el || el.nodeName.toLowerCase() !== 'svg' || doc.querySelector('parsererror')) throw fail(t('The image could not be read.'));
  const vb = (el.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number);
  let w = px(el.getAttribute('width'));
  let h = px(el.getAttribute('height'));
  if ((!w || !h) && vb.length === 4 && vb[2] > 0 && vb[3] > 0) {
    if (w) h = (w * vb[3]) / vb[2];
    else if (h) w = (h * vb[2]) / vb[3];
    else { w = vb[2]; h = vb[3]; }
  }
  el.setAttribute('width', String(w || ICON_PX));
  el.setAttribute('height', String(h || ICON_PX));
  return new Blob([new XMLSerializer().serializeToString(el)], { type: TYPES.svg });
}

/** The 256 × 256 PNG (a Blob) of an image file; throws an Error with a message for the user. */
export async function iconPng(file) {
  const ext = (/\.([a-z0-9]+)$/i.exec(file.name || '') || [])[1];
  const type = Object.values(TYPES).includes(file.type) ? file.type : TYPES[(ext || '').toLowerCase()];
  if (!type) throw fail(t('Choose an SVG, PNG, JPEG or WebP image.'));
  if (file.size > MAX_SOURCE_BYTES) throw fail(t('The image is larger than 5 MB.'));
  const blob = type === TYPES.svg ? await sizedSvg(file) : new Blob([file], { type });
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    try { await img.decode(); } catch { throw fail(t('The image could not be read.')); }
    const w = img.naturalWidth || ICON_PX;
    const h = img.naturalHeight || ICON_PX;
    const k = Math.min(ICON_PX / w, ICON_PX / h);
    const dw = w * k;
    const dh = h * k;
    const canvas = document.createElement('canvas');
    canvas.width = ICON_PX;
    canvas.height = ICON_PX;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (ICON_PX - dw) / 2, (ICON_PX - dh) / 2, dw, dh);
    const png = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!png) throw fail(t('The image could not be read.'));
    return png;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Convert and upload an image file; returns the stored icon's name. */
export async function uploadIcon(file) {
  const png = await iconPng(file);
  const r = await api.putRaw('/api/icons', {}, png);
  return r.name;
}

/** Let the user pick an image file (Upload…), then upload it; resolves to the icon's name, or null when cancelled. */
export function pickAndUploadIcon() {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = ICON_ACCEPT;
    input.style.display = 'none';
    input.addEventListener('change', () => {
      const f = input.files && input.files[0];
      input.remove();
      if (!f) { resolve(null); return; }
      uploadIcon(f).then(resolve, reject);
    });
    input.addEventListener('cancel', () => { input.remove(); resolve(null); });
    document.body.appendChild(input);
    input.click();
  });
}
