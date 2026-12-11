// Light or dark, in two layers (0.4.0 §2): the server's Appearance (Settings →
// UI) when it is Light or Dark, else what this device reports
// (prefers-color-scheme: the browser's, or the desktop app's View →
// Appearance). It is put on <html data-scheme>, which the stylesheet follows;
// it holds both variants of every theme variable. Code that needs concrete
// colors (the terminal) reads them from the variables and listens for changes.
import { getState, subscribe } from './store.js';

const query = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null);

/** Whether this device reports dark. */
export function deviceDark() {
  const q = query();
  return !!(q && q.matches);
}

/** The server's fixed appearance ('light' or 'dark'), or null for Follow browser: from settings once loaded, else GET /api/auth. */
export function serverAppearance(s = getState()) {
  const v = s.settings && s.settings.uiAppearance !== undefined ? s.settings.uiAppearance : s.authInfo && s.authInfo.uiAppearance;
  return v === 'light' || v === 'dark' ? v : null;
}

/** Whether the dark variant is shown now. */
export function isDark() {
  const fixed = serverAppearance();
  return fixed ? fixed === 'dark' : deviceDark();
}

const listeners = new Set();
let shown = null;
/** Put the scheme in effect on <html data-scheme>; tells the listeners when it changed. */
export function applyScheme() {
  if (typeof document === 'undefined') return;
  const dark = isDark();
  document.documentElement.dataset.scheme = dark ? 'dark' : 'light';
  if (shown !== null && shown !== dark) for (const fn of listeners) { try { fn(dark); } catch { /* one listener */ } }
  shown = dark;
}

let watching = false;
/** Follow the device's scheme and the server's Appearance. */
export function watchScheme() {
  applyScheme();
  if (watching) return;
  watching = true;
  const q = query();
  if (q) { if (q.addEventListener) q.addEventListener('change', applyScheme); else q.addListener(applyScheme); }
  subscribe(applyScheme);
}

/** Call fn() when this device's own scheme changes (Settings shows it); returns the unsubscribe function. */
export function onDeviceSchemeChange(fn) {
  const q = query();
  if (!q) return () => {};
  if (q.addEventListener) q.addEventListener('change', fn); else q.addListener(fn);
  return () => { if (q.removeEventListener) q.removeEventListener('change', fn); else q.removeListener(fn); };
}

/** Call fn(dark) whenever the scheme changes; returns the unsubscribe function. */
export function onSchemeChange(fn) {
  watchScheme();
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** A theme variable's current value ('' when unknown). */
export function themeColor(name) {
  if (typeof document === 'undefined' || typeof getComputedStyle !== 'function') return '';
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** xterm's theme keys and the variables that hold them. */
export const TERMINAL_VARS = {
  background: '--term-bg', foreground: '--term-fg', cursor: '--term-cursor', cursorAccent: '--term-bg', selectionBackground: '--term-selection',
  black: '--term-black', red: '--term-red', green: '--term-green', yellow: '--term-yellow', blue: '--term-blue', magenta: '--term-magenta', cyan: '--term-cyan', white: '--term-white',
  brightBlack: '--term-bright-black', brightRed: '--term-bright-red', brightGreen: '--term-bright-green', brightYellow: '--term-bright-yellow',
  brightBlue: '--term-bright-blue', brightMagenta: '--term-bright-magenta', brightCyan: '--term-bright-cyan', brightWhite: '--term-bright-white',
};

/** The terminal's full theme from the current variables. */
export function terminalTheme(read = themeColor) {
  const out = {};
  for (const [k, v] of Object.entries(TERMINAL_VARS)) { const c = read(v); if (c) out[k] = c; }
  return out;
}
