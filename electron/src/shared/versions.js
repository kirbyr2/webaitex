// The desktop app's version and the connected server's: shown in About with
// whether they work together. Each side has its own version and states the
// lowest version it needs from the other (shared/compat.json): the server
// reports `desktopMin` in GET /api/auth, this app knows its `serverMin`.
// Only a shortfall is reported (compat.js), once per server and version pair
// in an app session.
'use strict';

/** -1, 0 or 1 for dotted numeric versions (a pre-release suffix counts as older), or null. */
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
 *   serverMin             this app's lowest supported server version
 *   onChange()            the state changed (rebuild the About panel)
 *   onIncompatible(pair)  { origin, desktop, server, desktopMin, serverMin }: once per origin and version pair
 */
function createVersionTracker({ appVersion, serverMin = null, fetchImpl, onChange = () => {}, onIncompatible = () => {}, timeoutMs = 10000 }) {
  let origin = null;
  let server = null;
  let desktopMin = null;
  let passkeyHandoff = false;
  let features = []; // the server's web features and the desktop version each needs: [{ label, since }]
  let status = 'none'; // none | checking | known | unavailable
  let seq = 0; // the latest request; older answers are ignored
  let inflight = null;
  const warned = new Set(); // `${origin} ${server version}` already shown in this session

  const snapshot = () => ({ desktop: appVersion, server, status, origin, desktopMin, serverMin, passkeyHandoff, features });
  const set = (v, st) => {
    const changed = v !== server || st !== status;
    server = v;
    status = st;
    if (changed) onChange(snapshot());
  };

  function compare() {
    if (status !== 'known' || !server) return;
    const { compatStatus } = require('./compat'); // (compat.js requires this module)
    if (compatStatus({ desktop: appVersion, serverMin, server, desktopMin }).status === 'compatible') return;
    const key = `${origin} ${server} ${appVersion}`;
    if (warned.has(key)) return;
    warned.add(key);
    onIncompatible({ origin, desktop: appVersion, server, desktopMin, serverMin });
  }

  /** The window now shows this server (null: none). Another server forgets the old version. */
  function setOrigin(next) {
    const o = next ? new URL(next).origin : null;
    if (o === origin) return;
    origin = o;
    seq++;
    inflight = null;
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
      let min = null;
      let handoff = false;
      let feats = [];
      try {
        const res = await fetchImpl(new URL('/api/auth', from).href, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual', cache: 'no-store', headers: { accept: 'application/json' } });
        const body = res.ok ? await res.json() : null;
        if (body && typeof body.version === 'string' && body.version.trim()) version = body.version.trim();
        // A server older than the compatibility check reports no desktopMin: any desktop app will do.
        if (body && typeof body.desktopMin === 'string' && body.desktopMin.trim()) min = body.desktopMin.trim();
        handoff = !!(body && body.passkeyHandoff === true);
        if (body && Array.isArray(body.desktopFeatures)) {
          feats = body.desktopFeatures.filter((f) => f && typeof f.label === 'string' && typeof f.since === 'string').slice(0, 50).map((f) => ({ label: f.label.slice(0, 100), since: f.since.slice(0, 40) }));
        }
      } catch { /* unavailable */ }
      if (id !== seq || from !== origin) return snapshot(); // a newer request or another server
      desktopMin = min;
      passkeyHandoff = handoff;
      features = feats;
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
