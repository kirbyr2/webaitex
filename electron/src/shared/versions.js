// The desktop app's version and the connected server's: shown in About, and
// compared once a server reports its version. The desktop app and the server
// are upgraded separately and can share a version number, so both are always
// named; when they differ, a dialog says so once per server and version pair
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

/** The mismatch dialog's text: both versions and which side to update. */
function mismatchText(t, { desktop, server }) {
  const c = compareVersions(desktop, server);
  const advice = c > 0 ? t('versionNewerDesktop') : c < 0 ? t('versionNewerServer') : t('versionDiffer');
  return {
    title: t('versionMismatchTitle'),
    message: t('versionMismatchTitle'),
    detail: `${t('aboutDesktop', { version: desktop })}\n${t('aboutServer', { version: server })}\n\n${advice}`,
  };
}

/**
 * Follows the version of the server the window shows.
 *   fetchImpl(url, init)  Electron's net.fetch (system proxy, normal TLS validation)
 *   onChange()            the state changed (rebuild the About panel)
 *   onMismatch(pair)      { origin, desktop, server }: once per origin and server version
 */
function createVersionTracker({ appVersion, fetchImpl, onChange = () => {}, onMismatch = () => {}, timeoutMs = 10000 }) {
  let origin = null;
  let server = null;
  let status = 'none'; // none | checking | known | unavailable
  let seq = 0; // the latest request; older answers are ignored
  let inflight = null;
  const warned = new Set(); // `${origin} ${server version}` already shown in this session

  const snapshot = () => ({ desktop: appVersion, server, status, origin });
  const set = (v, st) => {
    const changed = v !== server || st !== status;
    server = v;
    status = st;
    if (changed) onChange(snapshot());
  };

  function compare() {
    if (status !== 'known' || !server || server === appVersion) return;
    const key = `${origin} ${server}`;
    if (warned.has(key)) return;
    warned.add(key);
    onMismatch({ origin, desktop: appVersion, server });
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
      try {
        const res = await fetchImpl(new URL('/api/auth', from).href, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual', cache: 'no-store', headers: { accept: 'application/json' } });
        const body = res.ok ? await res.json() : null;
        if (body && typeof body.version === 'string' && body.version.trim()) version = body.version.trim();
      } catch { /* unavailable */ }
      if (id !== seq || from !== origin) return snapshot(); // a newer request or another server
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

module.exports = { compareVersions, aboutLines, mismatchText, createVersionTracker };
