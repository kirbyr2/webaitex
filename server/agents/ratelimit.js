// Usage limits reported by the agents, from their structured data (never the
// "resets 11:50pm" text of a message, which has no date or time zone):
//   Claude Code: rate_limit_event { rate_limit_info: { status, resetsAt (Unix s), rateLimitType } }
//   Codex: rate limit snapshots { primary|secondary: { resets_at | resetsAt (Unix s), used_percent | usedPercent } }
//     (as `rate_limits` or `rateLimits`), and a turn error marked as a usage limit.
// A limit is { resetAt: ms | null, type: string | null }.

const sec = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) * 1000 : null);

/** A Claude Code rate_limit_event that rejected the request, else null. */
export function claudeLimit(m) {
  const info = m && m.rate_limit_info;
  if (!info || info.status !== 'rejected') return null;
  return { resetAt: sec(info.resetsAt), type: info.rateLimitType || null };
}

/** A Claude Code result that reports a usage limit (older CLIs: "Claude AI usage limit reached|<Unix s>"). */
export function claudeResultLimit(m) {
  if (!m || !m.is_error) return null;
  const text = String(m.result || '');
  const old = /usage limit reached\|(\d{9,11})/i.exec(text);
  if (old) return { resetAt: sec(old[1]), type: null };
  if (/(?:usage|rate) limit|hit your (?:\S+ )?limit|limit reached/i.test(text) || m.api_error_status === 429) return { resetAt: null, type: null };
  return null;
}

/** The windows of a Codex rate limit snapshot (either spelling). */
function windows(snap) {
  const s = snap && (snap.rate_limits || snap.rateLimits || snap);
  if (!s || typeof s !== 'object') return [];
  return ['primary', 'secondary'].map((k) => s[k]).filter((w) => w && typeof w === 'object').map((w) => ({
    resetAt: sec(w.resets_at != null ? w.resets_at : w.resetsAt),
    used: Number(w.used_percent != null ? w.used_percent : w.usedPercent),
    minutes: Number(w.window_minutes != null ? w.window_minutes : w.windowDurationMins),
  }));
}

/**
 * The reset of a Codex snapshot: the exhausted window's (the later one when
 * both are), else the latest future reset. null without a reset time.
 */
export function codexReset(snap, now = Date.now()) {
  const ws = windows(snap).filter((w) => w.resetAt);
  if (!ws.length) return null;
  const full = ws.filter((w) => w.used >= 100);
  const pick = (full.length ? full : ws.filter((w) => w.resetAt > now)).sort((a, b) => b.resetAt - a.resetAt)[0];
  if (!pick) return null;
  return { resetAt: pick.resetAt, type: pick.minutes ? (pick.minutes >= 10080 ? 'weekly' : pick.minutes >= 300 ? 'five_hour' : `${pick.minutes}_min`) : null };
}

/** Whether a Codex turn error is a usage limit. */
export function codexLimitError(error) {
  if (!error) return false;
  const info = error.codexErrorInfo || error.codex_error_info;
  const tag = typeof info === 'string' ? info : info && typeof info === 'object' ? Object.keys(info)[0] : '';
  if (/usage.?limit/i.test(tag)) return true;
  return /usage limit|hit your (?:\S+ )?limit/i.test(String(error.message || ''));
}

// ---------------------------------------------------------------------------
// Antigravity (update37): "Individual quota reached. Please upgrade your
// subscription to increase your limits. Resets in 163h53m53s.", as the error
// of the request or as the last line of the reply. An explicit time in the
// error's data wins; the duration is counted from when the warning arrived.

const QUOTA = /\bquota (?:reached|exhausted|exceeded)\b|RESOURCE_EXHAUSTED/i;

/** "163h53m53s", "2d 4h", "45m", "1.5s" in ms, or null. */
export function durationMs(text) {
  const s = String(text || '').trim();
  if (!/^(?:\d+(?:\.\d+)?\s*(?:d|h|m|s)\s*)+$/i.test(s)) return null;
  let ms = 0;
  for (const [, n, u] of s.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) ms += Number(n) * { d: 86_400_000, h: 3_600_000, m: 60_000, s: 1000 }[u.toLowerCase()];
  return ms > 0 ? Math.round(ms) : null;
}

/** An instant (ms): ISO text, Unix seconds or milliseconds, or { seconds }. */
function instant(v) {
  if (v && typeof v === 'object') return instant(v.seconds);
  if (typeof v === 'string' && !/^\d+(?:\.\d+)?$/.test(v.trim())) { const t = Date.parse(v); return Number.isFinite(t) && t > 0 ? t : null; }
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n > 1e11 ? n : n * 1000) : null;
}

/** The reset time named in structured data (quotaResetTimeStamp, quota_reset_time, resetsAt …), at any depth. */
function resetIn(data, depth = 0) {
  if (!data || typeof data !== 'object' || depth > 6) return null;
  for (const [k, v] of Object.entries(data)) if (/^(?:quota_?)?resets?_?(?:at|time(?:_?stamp)?)$/i.test(k)) { const t = instant(v); if (t) return t; }
  for (const v of Object.values(data)) { const t = resetIn(v, depth + 1); if (t) return t; }
  return null;
}

const resetText = (text, at) => {
  const m = /\bresets? in\s+((?:\d+(?:\.\d+)?\s*[dhms]\s*)+)/i.exec(text);
  const ms = m && durationMs(m[1]);
  return ms ? at + ms : null;
};

/** A failed Antigravity request that ran out of quota, else null. `at`: when it arrived. */
export function agyLimitError(e, at = Date.now()) {
  if (!e) return null;
  let data = '';
  try { data = e.data == null ? '' : typeof e.data === 'string' ? e.data : JSON.stringify(e.data); } catch { /* not text */ }
  const text = `${e.message || ''}\n${data}`;
  if (!QUOTA.test(text)) return null;
  return { resetAt: resetIn(e.data) || resetText(text, at), type: null };
}

// The warning as a line of its own (or after the text it interrupted, from its sign on).
const WARNING = /^(?:⚠\uFE0F?\s*)?(?:Error:\s*)?(?:RESOURCE_EXHAUSTED[^:]*:\s*)?(?:(?:Individual|Your|Daily|Weekly|Model|Team)\s+)?quota (?:reached|exhausted|exceeded)\.(?:\s*Please [^.]*\.)?(?:\s*Resets? in\s+(?:\d+(?:\.\d+)?\s*[dhms]\s*)+\.?)?$/i;

/**
 * The quota warning that ends a reply: { limit, rest } with the text before
 * it, else null. A quotation, a code block, or a warning the user's own
 * message (`asked`) contains is only text.
 */
export function agyLimitText(text, { at = Date.now(), asked = '' } = {}) {
  let rest = String(text || '').trimEnd();
  let line = null;
  const flat = (s) => s.replace(/\s+/g, ' ').trim();
  for (;;) {
    const nl = rest.lastIndexOf('\n') + 1;
    const last = rest.slice(nl);
    const sign = last.lastIndexOf('⚠');
    let from = WARNING.test(last.trim()) ? 0 : -1;
    if (from < 0 && sign > 0 && !/^\s*(?:>|```)/.test(last) && !/[`"'“‘«「(\[]\s*$/.test(last.slice(0, sign)) && WARNING.test(last.slice(sign).trim())) from = sign;
    if (from < 0) break;
    line = last.slice(from).trim();
    rest = rest.slice(0, nl + from).trimEnd();
  }
  if (!line || (rest.match(/^\s*```/gm) || []).length % 2) return null;
  if (asked && flat(asked).includes(flat(line).replace(/^⚠\uFE0F?\s*/, ''))) return null;
  return { limit: { resetAt: resetText(line, at), type: null }, rest };
}
