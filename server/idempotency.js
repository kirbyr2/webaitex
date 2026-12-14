// Repeated writes (update29): the front end (web/api.js) retries a write that
// got no response or a gateway error (502, 503, 504), with the same
// Idempotency-Key header. The first request may have reached this server and
// finished, with only its response lost on the way back, so a repeat must not
// run again: within one sign-in session, the keys finished in the last 10
// minutes are remembered with their small JSON responses, and a repeat gets
// the first response (waiting for it while the first still runs). Responses
// written by the route itself (files, streams) and large ones aren't kept;
// their repeats run as usual. Requests without the header run as usual.

const TTL_MS = 10 * 60_000;
const MAX_ENTRIES = 2000;
const MAX_BYTES = 64 * 1024;
const entries = new Map(); // `${scope}\n${key}` -> { at, promise, result }

const KEY = /^[\w.:-]{8,128}$/;

/** The dedupe key of a request: its Idempotency-Key within the session `scope`, or null. */
export function keyOf(req, scope) {
  const k = req.headers['idempotency-key'];
  if (typeof k !== 'string' || !KEY.test(k) || !scope) return null;
  return `${scope}\n${k}`;
}

function prune(now) {
  for (const [k, e] of entries) {
    if (now - e.at < TTL_MS) break; // insertion order: the oldest first
    if (e.result !== undefined) entries.delete(k);
  }
  while (entries.size > MAX_ENTRIES) entries.delete(entries.keys().next().value);
}

/**
 * Start a write with this key: { repeat: Promise<{ status, body } | null> }
 * when the key was seen (the first response, or null when it wasn't kept),
 * else { finish(status, body) } to call with the response (or finish(null)
 * when the route wrote it itself).
 */
export function begin(key, now = Date.now()) {
  prune(now);
  const e = entries.get(key);
  if (e) return { repeat: e.result !== undefined ? Promise.resolve(e.result) : e.promise };
  let resolve;
  const entry = { at: now, promise: new Promise((r) => { resolve = r; }), result: undefined };
  entries.set(key, entry);
  return {
    finish(status, body) {
      let kept = null;
      if (status != null) {
        try {
          const text = JSON.stringify(body === undefined ? null : body);
          if (text.length <= MAX_BYTES) kept = { status, body: JSON.parse(text) };
        } catch { kept = null; }
      }
      entry.result = kept;
      if (!kept) entries.delete(key);
      resolve(kept);
    },
  };
}

/** For tests: forget every key. */
export function clear() { entries.clear(); }
