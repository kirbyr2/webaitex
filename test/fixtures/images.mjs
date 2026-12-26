// Images for tests in the browser: made in the page, pasted or picked, and
// what a draft or a Note shows of them.
import { q } from './workbench.mjs';

/** File objects made in the page: [name, kB, colour?] each, PNG noise of about that size (around the colour [r, g, b]); .heic: bytes only a converter reads. */
export const FILES = (list) => `const files = await Promise.all(${JSON.stringify(list)}.map(async ([name, kb, rgb]) => {
  if (/heic$/i.test(name)) return new File([crypto.getRandomValues(new Uint8Array(60000)), new Uint8Array(Math.max(0, kb * 1000 - 60000))], name, { type: 'image/heic' });
  const side = Math.round(Math.sqrt(kb * 1000 / 3)); const c = document.createElement('canvas'); c.width = side; c.height = side; const x = c.getContext('2d'); const d = x.createImageData(side, side);
  for (let i = 0; i < d.data.length; i += 1) d.data[i] = i % 4 === 3 ? 255 : rgb ? rgb[i % 4] + Math.random() * 24 - 12 : Math.random() * 256; x.putImageData(d, 0, 0);
  return new File([await new Promise((r) => c.toBlob(r, 'image/png'))], name, { type: 'image/png' });
})); const dt = new DataTransfer(); for (const f of files) dt.items.add(f);`;
/** Paste images into a field, as from the clipboard. */
export const paste = (page, field, list) => page.eval(`(async () => { ${FILES(list)} document.querySelector(${q(field)}).dispatchEvent(new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData: dt })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))); })()`);
/** Images chosen with the image button of a place. */
export const pick = (page, scope, list) => page.eval(`(async () => { ${FILES(list)} const i = document.querySelector(${q(`${scope} [data-image-picker]`)}); i.click = () => {}; document.querySelector(${q(`${scope} [data-action=attach-images]`)}).click(); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 60))); })()`);
/** The images of a place, in order: [name, phase ('done' once in), text]. */
export const chips = (page, scope) => page.eval(`[...document.querySelectorAll(${q(`${scope} .attach-chip`)})].map((c) => [c.querySelector('img')?.alt || c.title, c.dataset.phase || 'done', c.innerText.trim()])`);
