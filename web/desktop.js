// The desktop apps' bridge (window.webaitexDesktop, from electron/src/shared/
// preload.js). Each server requires exactly its own release's desktop app (the
// app checks the version and says when it differs), so the web app relies on
// that release's bridge and checks only whether it runs in a desktop app.

export const desktop = typeof window !== 'undefined' && window.webaitexDesktop && typeof window.webaitexDesktop === 'object' ? window.webaitexDesktop : null;
/** 'local' or 'remote' inside a desktop app (its main pages), else null. */
export const desktopEdition = desktop && typeof desktop.edition === 'string' ? desktop.edition : null;
/** The desktop app's own version, else null. */
export const desktopVersion = desktop && typeof desktop.version === 'string' ? desktop.version : null;
