// Interface translations. English strings are the keys; other languages map
// them to translations and fall back to English when a string is missing.
// A translation that depends on a count (Russian's one / few / many) is an
// object of plural forms (Intl.PluralRules categories), chosen by the count
// in `vars` (its `var`, else n).
import { getState, setState } from './store.js';
import zh from './locales/zh.js';
import ja from './locales/ja.js';
import zhHant from './locales/zh-Hant.js';
import fr from './locales/fr.js';
import de from './locales/de.js';
import ru from './locales/ru.js';

/** The languages, each in its own language, in the order every language list shows them (after System default). */
export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'zh', label: '简体中文' },
  { id: 'zh-Hant', label: '繁體中文' },
  { id: 'ja', label: '日本語' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
  { id: 'ru', label: 'Русский' },
];

const DICTS = { zh, ja, 'zh-Hant': zhHant, fr, de, ru };

export function t(key, vars) {
  const lang = (getState().settings && getState().settings.language) || 'en';
  let s = (DICTS[lang] && DICTS[lang][key]) || key;
  if (typeof s === 'object') s = pluralForm(s, vars, lang);
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

/** The plural form of a translation for the count in vars ({ var?, one, few, many, other }). */
export function pluralForm(forms, vars, lang) {
  const n = Number(vars ? vars[forms.var || 'n'] : NaN);
  let cat = 'other';
  try { cat = new Intl.PluralRules(LOCALES[lang] || lang || 'en').select(Number.isFinite(n) ? n : 0); } catch { /* other */ }
  return forms[cat] || forms.other || forms.many || '';
}

const LOCALES = { en: 'en', zh: 'zh-CN', 'zh-Hant': 'zh-TW', ja: 'ja', fr: 'fr', de: 'de', ru: 'ru' };
/** The BCP 47 locale of the interface language (dates, times, numbers). */
export const uiLocale = () => LOCALES[(getState().settings && getState().settings.language) || 'en'] || 'en';

/**
 * A concise localized relative time ("just now", "5 min ago", "3 hours ago",
 * "2 days ago", "4 months ago", "1 year ago"). `seconds`: under a minute counts
 * seconds instead of "just now"; `narrow`: the shortest unit names ("2h ago").
 */
/**
 * When a repository was last opened, for the Recent lists: "Today, 14:32",
 * "Yesterday, 09:05", else the date and time; a dash when it is unknown.
 */
export function fmtOpened(ms, now = Date.now()) {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  const d = new Date(ms);
  const loc = uiLocale();
  let time;
  try { time = d.toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }); } catch { time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const today = day(new Date(now));
  const diff = Math.round((today - day(d)) / 86400000);
  if (diff === 0) return t('Today, {time}', { time });
  if (diff === 1) return t('Yesterday, {time}', { time });
  let date;
  try { date = d.toLocaleDateString(loc, { month: 'short', day: 'numeric', ...(d.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}) }); } catch { date = d.toDateString(); }
  return `${date}, ${time}`;
}

export function fmtAgo(ms, { now = Date.now(), seconds = false, narrow = false } = {}) {
  if (!ms) return '';
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 45 && !seconds) return t('just now');
  const steps = [['second', 60], ['minute', 60], ['hour', 24], ['day', 30.44], ['month', 12], ['year', Infinity]];
  let v = s;
  for (const [unit, size] of steps) {
    if (v < size || unit === 'year') {
      try { return new Intl.RelativeTimeFormat(uiLocale(), { numeric: 'always', style: narrow ? 'narrow' : 'short' }).format(-Math.max(1, Math.floor(v)), unit); } catch { return `${Math.floor(v)} ${unit}`; }
    }
    v /= size;
  }
  return '';
}

/** A supported interface language for the device's preferences (navigator.languages). */
export function detectLanguage(prefs = (typeof navigator !== 'undefined' && (navigator.languages || [navigator.language])) || []) {
  for (const raw of prefs) {
    const tag = String(raw || '').toLowerCase();
    if (!tag) continue;
    if (/^zh-(hant|tw|hk|mo)/.test(tag)) return 'zh-Hant';
    if (tag.startsWith('zh')) return 'zh';
    const base = tag.split('-')[0];
    const hit = LANGUAGES.find((l) => l.id === base);
    if (hit) return hit.id;
  }
  return 'en';
}

// ---------------------------------------------------------------------------
// The language, in two layers (0.4.0 §2). This device: what the browser
// reports (navigator.languages), or in the desktop app its menu bar's Language
// (Follow system or one language), which the app reports through the preload
// bridge; WebAiTeX has no control of its own in a browser. The server:
// Settings → UI Language, 'browser' (Follow browser) or one language for every
// device. The server's applies unless it is Follow browser.

const valid = (id) => LANGUAGES.some((l) => l.id === id);
const appBridge = () => {
  const d = typeof window !== 'undefined' ? window.webaitexDesktop : null;
  return d && typeof d.language === 'function' ? d : null;
};

/** The language this device reports (the browser's, or the desktop app's choice). */
export function deviceLanguage() {
  const app = appBridge();
  if (app) { const st = app.language() || {}; return valid(st.language) ? st.language : 'en'; }
  return detectLanguage();
}

/** The server's fixed language (Settings → UI), or null for Follow browser. From settings once loaded, else GET /api/auth. */
export function serverLanguage(s = getState()) {
  const v = s.settings && s.settings.uiLanguage !== undefined ? s.settings.uiLanguage : s.authInfo && s.authInfo.uiLanguage;
  return valid(v) ? v : null;
}

/** The server's settings as kept in the store: with `language`, the one in effect. */
export function withLanguage(settings) {
  const fixed = settings && valid(settings.uiLanguage) ? settings.uiLanguage : null;
  return { ...(settings || {}), language: fixed || deviceLanguage() };
}

/** Put the language in effect on this page (no reload). */
export function applyLanguage() {
  const language = serverLanguage() || deviceLanguage();
  if ((getState().settings || {}).language !== language) setState((st) => ({ settings: { ...(st.settings || {}), language } }));
  return language;
}

let watching = false;
/** Follow changes: the browser's languages, the desktop app's menu. (The server's arrive with its settings.) */
export function watchLanguage() {
  applyLanguage();
  if (watching || typeof window === 'undefined') return;
  watching = true;
  const app = appBridge();
  if (app) { if (typeof app.onLanguage === 'function') app.onLanguage(() => applyLanguage()); return; }
  window.addEventListener('languagechange', () => applyLanguage());
}
