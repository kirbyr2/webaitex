// A usage-limit hold's times in this device's time zone and language
// (shared/holdtime.js has the rules; the instant comes from the server).
import { t, uiLocale } from './i18n.js';
import { clockTime, untilParts } from '../shared/holdtime.js';

/** "11:51 PM", with the date when it is not today. */
export const holdClock = (at, now = Date.now()) => clockTime(at, { now, locale: uiLocale() });

/** "3 h 20 min" until `at`. */
export function holdDuration(at, now = Date.now()) {
  const { d, h, m } = untilParts(at, now);
  if (d) return h ? t('{d} d {h} h', { d, h }) : t('{d} d', { d });
  if (h) return m ? t('{h} h {m} min', { h, m }) : t('{h} h', { h });
  return t('{m} min', { m });
}

/** Whether a conversation's hold makes Send wait (waiting for the start time, or paused). */
export const holdWaiting = (hold, now = Date.now()) => !!(hold && hold.phase === 'waiting' && (hold.paused || hold.until > now));
