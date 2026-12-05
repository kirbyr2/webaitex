// The device's color scheme and the current theme's concrete colors. Light or
// dark follows prefers-color-scheme only (the browser's or the desktop app's
// choice); the stylesheet holds both variants of every theme variable. Code
// that needs concrete colors (the terminal) reads them from the variables, so
// it follows both the theme and the scheme, and listens for scheme changes.

const query = () => (typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null);

/** Whether the dark variant is shown now. */
export function isDark() {
  const q = query();
  return !!(q && q.matches);
}

/** Call fn(dark) whenever the scheme changes; returns the unsubscribe function. */
export function onSchemeChange(fn) {
  const q = query();
  if (!q) return () => {};
  const h = () => fn(q.matches);
  if (q.addEventListener) q.addEventListener('change', h); else q.addListener(h);
  return () => { if (q.removeEventListener) q.removeEventListener('change', h); else q.removeListener(h); };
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
