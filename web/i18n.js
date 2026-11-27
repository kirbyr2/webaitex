// Interface translations. English strings are the keys; other languages map
// them to translations and fall back to English when a string is missing.
import { getState } from './store.js';
import zh from './locales/zh.js';
import ja from './locales/ja.js';
import zhHant from './locales/zh-Hant.js';
import fr from './locales/fr.js';
import de from './locales/de.js';

export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'zh', label: '简体中文' },
  { id: 'ja', label: '日本語' },
  { id: 'zh-Hant', label: '繁體中文' },
  { id: 'fr', label: 'Français' },
  { id: 'de', label: 'Deutsch' },
];

const DICTS = { zh, ja, 'zh-Hant': zhHant, fr, de };

export function t(key, vars) {
  const lang = (getState().settings && getState().settings.language) || 'en';
  let s = (DICTS[lang] && DICTS[lang][key]) || key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.replaceAll(`{${k}}`, String(v));
  return s;
}

const LOCALES = { en: 'en', zh: 'zh-CN', 'zh-Hant': 'zh-TW', ja: 'ja', fr: 'fr', de: 'de' };
/** The BCP 47 locale of the interface language (dates, times, numbers). */
export const uiLocale = () => LOCALES[(getState().settings && getState().settings.language) || 'en'] || 'en';

/**
 * A concise localized relative time ("just now", "5 min ago", "3 hours ago",
 * "2 days ago", "4 months ago", "1 year ago"). `seconds`: under a minute counts
 * seconds instead of "just now"; `narrow`: the shortest unit names ("2h ago").
 */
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

const LANG_KEY = 'webaitex.language';
/** The language saved in this browser by a manual choice, or null. */
export function savedLanguage() {
  try { const v = localStorage.getItem(LANG_KEY); return LANGUAGES.some((l) => l.id === v) ? v : null; } catch { return null; }
}
export function saveLanguage(id) {
  try { localStorage.setItem(LANG_KEY, id); } catch { /* private mode */ }
}
/** Forget this browser's manual choice (Restore all default settings). */
export function clearSavedLanguage() {
  try { localStorage.removeItem(LANG_KEY); } catch { /* private mode */ }
}
/** Saved choice first; the device preferences only when nothing is saved. */
export const browserLanguage = () => savedLanguage() || detectLanguage();
