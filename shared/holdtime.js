// Usage-limit holds (see server/agentqueue.js): the start time is an absolute
// instant (Unix ms), one minute after the agent's reported reset; each device
// only displays it in its own time zone. Pure: the server's notices and the
// web app use the same rules.

/** The queue starts this long after the reset. */
export const START_DELAY_MS = 60_000;
/** After this many rejected tries in a row the queue pauses. */
export const MAX_REJECTIONS = 3;
/** Claude Code's own continuation after a usage limit, queued for both agents when the turn had done work. */
export const CONTINUE_TEXT = 'Your usage limit has reset. Continue the task you were working on when the limit was reached; do not repeat work already done.';

/** When the queue starts for a reset time (ms), or null without one. */
export const holdStart = (resetAt) => (Number.isFinite(resetAt) && resetAt > 0 ? resetAt + START_DELAY_MS : null);

/** The parts of the time until `at`: { d, h, m } (minutes rounded up). */
export function untilParts(at, now = Date.now()) {
  const total = Math.max(0, Math.ceil((at - now) / 60_000));
  return { d: Math.floor(total / 1440), h: Math.floor((total % 1440) / 60), m: total % 60, total };
}

/** "3 h 20 min", "45 min", "2 d 4 h" (English; the web app localizes its own). */
export function durationUntil(at, now = Date.now()) {
  const { d, h, m } = untilParts(at, now);
  if (d) return h ? `${d} d ${h} h` : `${d} d`;
  if (h) return m ? `${h} h ${m} min` : `${h} h`;
  return `${m} min`;
}

const fmt = (locale, opts, timeZone) => {
  try { return new Intl.DateTimeFormat(locale, { ...opts, ...(timeZone ? { timeZone } : {}) }); } catch { return new Intl.DateTimeFormat(locale, opts); }
};

/** "11:51 PM", with the date when it is not today (in that time zone). */
export function clockTime(at, { now = Date.now(), timeZone = undefined, locale = 'en-US' } = {}) {
  const day = fmt(locale, { year: 'numeric', month: '2-digit', day: '2-digit' }, timeZone);
  const time = fmt(locale, { hour: 'numeric', minute: '2-digit' }, timeZone).format(at);
  if (day.format(at) === day.format(now)) return time;
  return `${fmt(locale, { weekday: 'short', month: 'short', day: 'numeric' }, timeZone).format(at)}, ${time}`;
}

/** A notice's time: "11:51 PM (in 3 h 20 min)". */
export const noticeTime = (at, opts = {}) => `${clockTime(at, opts)} (in ${durationUntil(at, opts.now)})`;
