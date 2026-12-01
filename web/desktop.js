// The desktop apps' bridge (window.webaitexDesktop, from electron/src/shared/
// preload.js), detected one feature at a time: a desktop app older than the
// server lacks newer functions, and the web app then hides what needs them or
// falls back to its browser behavior (shared/compat.json lists them).
import { t } from './i18n.js';

export const desktop = typeof window !== 'undefined' && window.webaitexDesktop && typeof window.webaitexDesktop === 'object' ? window.webaitexDesktop : null;
/** Whether the desktop app offers this bridge function. */
export const hasDesktop = (fn) => !!desktop && typeof desktop[fn] === 'function';
/** 'local' or 'remote' inside a desktop app (its main pages), else null. */
export const desktopEdition = desktop && typeof desktop.edition === 'string' ? desktop.edition : null;
/** The desktop app's own version (desktop apps from 0.2.7 report it), else null. */
export const desktopVersion = desktop && typeof desktop.version === 'string' ? desktop.version : null;

/**
 * Web features that this desktop app is too old for (from the server's
 * desktopFeatures list): one line for About, or null.
 */
export function missingFeaturesLine(features) {
  if (!desktop) return null;
  const missing = (features || []).filter((f) => f && f.bridge && !hasDesktop(f.bridge));
  if (!missing.length) return null;
  const since = missing.map((f) => f.since).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  const names = missing.map((f) => t(f.label));
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} ${t('and')} ${names[names.length - 1]}` : names[0];
  return t('{f} need desktop app {v} or newer.', { f: list.charAt(0).toUpperCase() + list.slice(1), v: since });
}
