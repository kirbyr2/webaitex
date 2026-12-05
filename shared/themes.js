// UI styles (the `theme` setting): whole visual designs shared by every
// device. Independent of light and dark: each theme has a light and a dark
// variant, and the device's color scheme (prefers-color-scheme) picks one.
// The stylesheet defines each theme's variables under :root[data-theme="<name>"].

export const THEMES = ['default'];
export const DEFAULT_THEME = 'default';

/** A stored or requested theme as a known name (anything else: the default). */
export function themeName(v) { return THEMES.includes(v) ? v : DEFAULT_THEME; }
