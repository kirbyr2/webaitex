// Interface translations. English strings are the keys; other languages map
// them to translations and fall back to English when a string is missing.
import { getState, setState } from './store.js';
import zh from './locales/zh.js';
import ja from './locales/ja.js';
import zhHant from './locales/zh-Hant.js';
import fr from './locales/fr.js';
import de from './locales/de.js';

/** The languages, each in its own language, in the order every language list shows them (after System default). */
export const LANGUAGES = [
  { id: 'en', label: 'English' },
  { id: 'zh', label: '简体中文' },
  { id: 'zh-Hant', label: '繁體中文' },
  { id: 'ja', label: '日本語' },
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

// ---------------------------------------------------------------------------
// This device's language. It is chosen and kept on each device, never on the
// server: in a browser under webaitex.language in localStorage (shared by the
// sign-in page, the app and share pages of one server, followed by the other
// tabs through the storage event; System default removes the key); in the
// desktop app by the app (its config, for every window and server), which
// pages read and set through the preload bridge and never through
// localStorage. System default: the first supported language of
// navigator.languages (again on languagechange), or the app's system language.

const LANG_KEY = 'webaitex.language';
const valid = (id) => LANGUAGES.some((l) => l.id === id);
const appBridge = () => {
  const d = typeof window !== 'undefined' ? window.webaitexDesktop : null;
  return d && typeof d.language === 'function' && typeof d.setLanguage === 'function' ? d : null;
};

/** This device's choice: a language id, or null for System default. */
export function languageChoice() {
  const app = appBridge();
  if (app) { const st = app.language() || {}; return valid(st.choice) ? st.choice : null; }
  try { const v = localStorage.getItem(LANG_KEY); return valid(v) ? v : null; } catch { return null; }
}

/** The language in effect on this device. */
export function deviceLanguage() {
  const app = appBridge();
  if (app) { const st = app.language() || {}; return valid(st.language) ? st.language : 'en'; }
  return languageChoice() || detectLanguage();
}

/** Put the device's language into effect on this page (no reload). */
export function applyLanguage() {
  const language = deviceLanguage();
  const choice = languageChoice();
  const s = getState();
  if ((s.settings || {}).language !== language || s.languageChoice !== choice) {
    setState((st) => ({ settings: { ...(st.settings || {}), language }, languageChoice: choice }));
  }
  return language;
}

/** Choose the language on this device (null: System default); every entry point does this. */
export function chooseLanguage(id) {
  const choice = valid(id) ? id : null;
  const app = appBridge();
  if (app) {
    // The app saves it and tells every window, this one included.
    Promise.resolve(app.setLanguage(choice)).then(applyLanguage, applyLanguage);
    return;
  }
  try { if (choice) localStorage.setItem(LANG_KEY, choice); else localStorage.removeItem(LANG_KEY); } catch { /* private mode: this page only */ }
  applyLanguage();
}

let watching = false;
/** Follow changes made elsewhere: other tabs, the system's languages, the app's menu. */
export function watchLanguage() {
  applyLanguage();
  if (watching || typeof window === 'undefined') return;
  watching = true;
  const app = appBridge();
  if (app) { if (typeof app.onLanguage === 'function') app.onLanguage(() => applyLanguage()); return; }
  window.addEventListener('storage', (e) => { if (e.key === LANG_KEY || e.key === null) applyLanguage(); });
  window.addEventListener('languagechange', () => applyLanguage());
}
