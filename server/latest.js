// The latest WebAiTeX version on GitHub (0.4.0 §3), shown only in About (web
// Settings → About and the desktop app's About). Every 6 hours the server
// asks GitHub for the project's latest Release (every version has one since
// 0.3.7). The request carries no user information: a fixed User-Agent and no
// cookies or tokens. When a check fails, nothing is shown until one succeeds.

// WEBAITEX_LATEST_URL: only for the tests (a local stand-in for GitHub).
export const LATEST_URL = process.env.WEBAITEX_LATEST_URL || 'https://api.github.com/repos/kirbyr2/webaitex/releases/latest';
export const RELEASES = 'https://github.com/kirbyr2/webaitex/releases';
export const CHECK_EVERY = 6 * 3600 * 1000;

/** -1, 0 or 1 for two x.y.z versions. */
export function compareVersions(a, b) {
  const pa = String(a).split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) < (pb[i] || 0) ? -1 : 1;
  return 0;
}

let latest = null; // { version, url, checkedAt } of the last successful check
let timer = null;

/** Ask GitHub once; on failure the last result is forgotten (nothing is shown). */
export async function checkLatest({ fetchImpl = globalThis.fetch, timeoutMs = 15000 } = {}) {
  try {
    const res = await fetchImpl(LATEST_URL, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'WebAiTeX' }, credentials: 'omit', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const j = await res.json();
    const m = /^v?(\d+\.\d+\.\d+)$/.exec(String((j && j.tag_name) || ''));
    if (!m) throw new Error('no version');
    const url = typeof j.html_url === 'string' && j.html_url.startsWith('https://github.com/kirbyr2/webaitex/') ? j.html_url : `${RELEASES}/tag/v${m[1]}`;
    latest = { version: m[1], url, checkedAt: Date.now() };
  } catch {
    latest = null;
  }
  return latest;
}

/** Start checking now and every 6 hours (the timer never keeps the process alive). */
export function startLatestChecks(opts = {}) {
  if (timer) return;
  checkLatest(opts);
  timer = setInterval(() => checkLatest(opts), CHECK_EVERY);
  if (timer.unref) timer.unref();
}

/**
 * What About shows for this server's version: { version, url, newer } of the
 * latest Release, or null when no check has succeeded (the field is then left out).
 */
export function latestFor(current) {
  if (!latest) return null;
  return { version: latest.version, url: latest.url, newer: compareVersions(current, latest.version) < 0 };
}
