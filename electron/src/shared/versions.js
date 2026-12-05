// The desktop app's version and the connected server's: shown in About with
// whether they match (compat.js: the desktop must be exactly the server's
// `desktopVersion` from GET /api/auth). Every check that finds a mismatch
// reports it; the app shows its notice once per launch.
'use strict';

/** -1, 0 or 1 for dotted numeric versions (a pre-release suffix counts as older), or null (release checks). */
function compareVersions(a, b) {
  const parse = (v) => {
    const m = /^v?(\d+(?:\.\d+)*)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(String(v || '').trim());
    return m ? { nums: m[1].split('.').map(Number), pre: m[2] || null } : null;
  };
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d < 0 ? -1 : 1;
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return x.pre < y.pre ? -1 : 1;
}

/** The two labeled lines of About: the desktop app and the connected server. */
function aboutLines(t, s) {
  const server = s.status === 'known' ? t('aboutServer', { version: s.server })
    : s.status === 'checking' ? t('aboutServerChecking')
      : s.status === 'unavailable' ? t('aboutServerUnavailable')
        : t('aboutServerNone');
  return [t('aboutDesktop', { version: s.desktop }), server];
}

/**
 * Follows the version of the server the windows show.
 *   fetchImpl(url, init)  Electron's net.fetch (system proxy, normal TLS validation)
 *   onChange()            the state changed (rebuild the About panel)
 *   onIncompatible(pair)  { origin, desktop, server, required }: each check that finds a mismatch
 */
function createVersionTracker({ appVersion, fetchImpl, onChange = () => {}, onIncompatible = () => {}, timeoutMs = 10000 }) {
  let origin = null;
  let server = null;
  let required = null; // the desktop version the server requires (null: not declared)
  let passkeyHandoff = false;
  let status = 'none'; // none | checking | known | unavailable
  let seq = 0; // the latest request; older answers are ignored
  let inflight = null;

  const snapshot = () => ({ desktop: appVersion, server, status, origin, required, passkeyHandoff });
  const set = (v, st) => {
    const changed = v !== server || st !== status;
    server = v;
    status = st;
    if (changed) onChange(snapshot());
  };

  function compare() {
    if (status !== 'known' || !server) return;
    const { matches } = require('./compat');
    if (!matches({ desktop: appVersion, required })) onIncompatible({ origin, desktop: appVersion, server, required });
  }

  /** The window now shows this server (null: none). Another server forgets the old version. */
  function setOrigin(next) {
    const o = next ? new URL(next).origin : null;
    if (o === origin) return;
    origin = o;
    seq++;
    inflight = null;
    required = null;
    set(null, o ? 'checking' : 'none');
    if (o) refresh();
  }

  /** Ask the server for its version (GET /api/auth, which answers before sign-in). */
  function refresh() {
    if (!origin) return Promise.resolve(snapshot());
    const id = ++seq;
    const from = origin;
    if (status !== 'known') set(server, 'checking');
    const p = (async () => {
      let version = null;
      let req = null;
      let handoff = false;
      try {
        const res = await fetchImpl(new URL('/api/auth', from).href, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual', cache: 'no-store', headers: { accept: 'application/json' } });
        const body = res.ok ? await res.json() : null;
        if (body && typeof body.version === 'string' && body.version.trim()) version = body.version.trim();
        // The one desktop version the server requires.
        if (body && typeof body.desktopVersion === 'string' && body.desktopVersion.trim()) req = body.desktopVersion.trim().slice(0, 40);
        handoff = !!(body && body.passkeyHandoff === true);
      } catch { /* unavailable */ }
      if (id !== seq || from !== origin) return snapshot(); // a newer request or another server
      passkeyHandoff = handoff;
      // A changed requirement alone (same server version) counts as a change too.
      if (req !== required) { required = req; if (status === 'known' && version === server) onChange(snapshot()); }
      if (version) { set(version, 'known'); compare(); } else set(null, 'unavailable');
      return snapshot();
    })();
    inflight = p;
    p.finally(() => { if (inflight === p) inflight = null; });
    return p;
  }

  /** The page failed to load: the version is unknown until the server answers again. */
  function unavailable() {
    if (!origin) return;
    seq++;
    inflight = null;
    set(null, 'unavailable');
  }

  /** Resolves with the state once a pending check ends (or after waitMs). */
  function settled(waitMs = 3000) {
    if (!inflight) return Promise.resolve(snapshot());
    return Promise.race([inflight, new Promise((r) => setTimeout(() => r(snapshot()), waitMs))]);
  }

  return { setOrigin, refresh, unavailable, settled, snapshot };
}

module.exports = { compareVersions, aboutLines, createVersionTracker };
