// The desktop app's bridge (window.webaitexDesktop, from electron/src/shared/
// preload.js). Each server requires exactly its own release's desktop app (the
// app checks the version and says when it differs), so the web app relies on
// that release's bridge and checks only whether it runs in the desktop app.
// The app behaves the same for every server; where something depends on
// whether the server sees this computer's files, the server decides.

export const desktop = typeof window !== 'undefined' && window.webaitexDesktop && typeof window.webaitexDesktop === 'object' ? window.webaitexDesktop : null;
/** The desktop app's own version, else null. */
export const desktopVersion = desktop && typeof desktop.version === 'string' ? desktop.version : null;
