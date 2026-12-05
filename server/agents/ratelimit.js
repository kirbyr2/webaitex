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
