// Files dragged in from the computer (update39), over the file tree or the
// file browser: which area they are over, so that its highlight never outlives
// the drag. Normally dragleave says so (also for Esc); it is lost when the row
// under the pointer was drawn again meanwhile. The next sign that the files
// are elsewhere then ends it: another part of the page under them, or the
// mouse moving, which the page does not hear of while something is dragged.

/** Whether a drag brings files from the computer (rows and text dragged within the page carry none). */
export const hasFiles = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes('Files');

let area = null; // { el, gone }
const elsewhere = (e) => { if (area && !area.el.contains(e.target)) filesGone(); };
/** Files are over `el`; gone() runs once, when they no longer are. */
export function filesOver(el, gone) {
  if (area && area.el === el) return;
  filesGone();
  area = { el, gone };
  window.addEventListener('dragenter', elsewhere, true);
  window.addEventListener('mousemove', filesGone, true);
}
/** The files have left, were dropped, or the drag was cancelled. */
export function filesGone() {
  const a = area;
  if (!a) return;
  area = null;
  window.removeEventListener('dragenter', elsewhere, true);
  window.removeEventListener('mousemove', filesGone, true);
  a.gone();
}
