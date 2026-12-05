// File → Print… for a PDF: WebAiTeX does not re-lay the PDF out; the original
// file opens in the system's PDF app (Preview on macOS), which prints it with
// all its options. Local: the file itself (the server runs on this computer).
// Remote: the same file the tab shows, downloaded to a temporary file first.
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
 *   req      { url, path, name } from the page
 *   edition  'local' | 'remote'
 *   isAppUrl(url)  the server's own URL
 *   fetchPdf(url) → Buffer   (the window's session: its sign-in)
 *   openPath(file) → '' or an error message   (shell.openPath)
 *   tmpDir   where Remote keeps the downloaded copies
 * Returns { ok: true } or { ok: false, error }.
 */
async function openPdf(req, { edition, isAppUrl, fetchPdf, openPath, tmpDir }) {
  const r = req && typeof req === 'object' ? req : {};
  if (edition === 'local' && typeof r.path === 'string' && path.isAbsolute(r.path) && /\.pdf$/i.test(r.path)) {
    if (!fs.existsSync(r.path)) return { ok: false, error: 'The PDF does not exist.' };
    const err = await openPath(r.path);
    return err ? { ok: false, error: err } : { ok: true };
  }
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
