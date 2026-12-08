// File → Print… for a PDF: WebAiTeX does not re-lay the PDF out; the original
// file opens in the system's PDF app (Preview on macOS), which prints it with
// all its options. The app always downloads the file the tab shows through
// the window's session (its sign-in) into a temporary file and opens that,
// for every server (on this computer that is one extra copy of a file).
'use strict';

const fs = require('node:fs');
const path = require('node:path');

/** A safe file name for the temporary copy. */
function tempName(name) {
  const base = String(name || 'document.pdf').split(/[\\/]/).pop().replace(/[\0-\x1f<>:"|?*]/g, '_').slice(0, 120) || 'document.pdf';
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

/**
 * Open a PDF in the system's app.
 *   req      { url, name } from the page
 *   isAppUrl(url)  the window's server's own URL
 *   fetchPdf(url) → Buffer   (the window's session: its sign-in)
 *   openPath(file) → '' or an error message   (shell.openPath)
 *   tmpDir   where the downloaded copies go
 * Returns { ok: true, file } or { ok: false, error }.
 */
async function openPdf(req, { isAppUrl, fetchPdf, openPath, tmpDir }) {
  const r = req && typeof req === 'object' ? req : {};
  if (typeof r.url !== 'string' || !isAppUrl(r.url)) return { ok: false, error: 'not allowed' };
  let data;
  try { data = await fetchPdf(r.url); } catch (e) { return { ok: false, error: e && e.message ? e.message : String(e) }; }
  if (!data || data.subarray(0, 5).toString('latin1') !== '%PDF-') return { ok: false, error: 'The server did not send a PDF.' };
  const dir = fs.mkdtempSync(path.join(tmpDir, 'webaitex-print-'));
  const file = path.join(dir, tempName(r.name));
  fs.writeFileSync(file, data, { mode: 0o600 });
  const err = await openPath(file);
  return err ? { ok: false, error: err } : { ok: true, file };
}

module.exports = { openPdf, tempName };
