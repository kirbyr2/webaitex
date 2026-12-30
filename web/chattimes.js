// The times in the chat (update43), in this device's time zone and the
// interface language: on every bubble, on the lines between days and on the
// date that floats while the reader scrolls. shared/chattimes.js has the rules.
import { useEffect, useState } from 'preact/hooks';
import { t, uiLocale } from './i18n.js';

// (Every bubble is formatted again with each piece of a reply: the formatters are kept.)
const kept = new Map();
function format(ms, name, opts) {
  const key = `${uiLocale()} ${name} ${new Date(ms).getTimezoneOffset()} ${new Date().getTimezoneOffset()}`;
  let f = kept.get(key);
  if (!f) { f = new Intl.DateTimeFormat(uiLocale(), opts); kept.set(key, f); }
  return f.format(ms);
}

/** "14:35", as the language writes it. */
export const clockOf = (ms) => format(ms, 'clock', { hour: '2-digit', minute: '2-digit' });
/** The full date and time. */
export const fullTime = (ms) => format(ms, 'full', { dateStyle: 'full', timeStyle: 'medium' });

/** How long a reply took: "45 s", "3 min", "1 h 5 min". */
export function tookText(ms) {
  if (ms < 59_500) return t('{s} s', { s: Math.round(ms / 1000) });
  const m = Math.round(ms / 60_000);
  if (m < 60) return t('{m} min', { m });
  const h = Math.floor(m / 60);
  return m % 60 ? t('{h} h {m} min', { h, m: m % 60 }) : t('{h} h', { h });
}

/** The day of a time: its midnight here. */
export const dayOf = (ms) => { const d = new Date(ms); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };

/** "Today", "Yesterday" or the date. */
export function dayText(day, today = dayOf(Date.now())) {
  const ago = Math.round((today - day) / 86_400_000);
  if (ago === 0) return t('Today');
  if (ago === 1) return t('Yesterday');
  const year = new Date(day).getFullYear() !== new Date(today).getFullYear();
  return format(day, year ? 'dayyear' : 'day', { month: 'short', day: 'numeric', ...(year ? { year: 'numeric' } : {}) });
}

/** Today, also once midnight passes with the page open (a sleeping device notices when it is looked at again). */
export function useToday() {
  const [today, setToday] = useState(() => dayOf(Date.now()));
  useEffect(() => {
    const look = () => setToday(dayOf(Date.now()));
    const d = new Date(today);
    const id = setTimeout(look, Math.max(1000, new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime() - Date.now() + 50));
    document.addEventListener('visibilitychange', look);
    return () => { clearTimeout(id); document.removeEventListener('visibilitychange', look); };
  }, [today]);
  return today;
}
