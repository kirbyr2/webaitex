// The root of a server of This computer, in its form (update46): the server's
// own setting, the same value as Root in its web Settings. The app reads and
// writes it through the server's session; nothing of it is kept in the app but
// the record shown while the server doesn't run. Pure apart from the fetch it
// is given (shared/check.js pageFetch).
'use strict';

const json = async (fetchImpl, base, url, init = {}) => {
  const res = await fetchImpl(new URL(url, base).href, { cache: 'no-store', credentials: 'include', signal: AbortSignal.timeout(10000), ...init, headers: { accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) } });
  const answer = await res.json().catch(() => null);
  if (!res.ok || !answer) throw new Error((answer && answer.error) || `HTTP ${res.status}`);
  return answer;
};

/** The root in effect and the home folder it is without a choice: { root, home }, or null when the server doesn't answer. */
async function readRoot(fetchImpl, base) {
  try { const r = await json(fetchImpl, base, 'api/fs/root'); return typeof r.root === 'string' ? { root: r.root, home: r.home || null } : null; } catch { return null; }
}

/** Set it to a folder chosen in the system's dialog ('' for the home folder): { ok, root } or { ok: false, message }. */
async function writeRoot(fetchImpl, base, folder) {
  try { await json(fetchImpl, base, 'api/settings', { method: 'PUT', body: JSON.stringify({ fileBrowserRoot: folder }) }); } catch (e) { return { ok: false, message: String((e && e.message) || e) }; }
  const r = await readRoot(fetchImpl, base);
  return { ok: true, root: r ? r.root : null };
}

/** Let the server look into its root once, so that macOS asks for access now and not in the middle of something. */
async function visitRoot(fetchImpl, base) {
  // (However long the question stands there.)
  try { await json(fetchImpl, base, 'api/fs/list', { signal: AbortSignal.timeout(600000) }); } catch { /* the page says which folder can't be read */ }
}

module.exports = { readRoot, writeRoot, visitRoot };
