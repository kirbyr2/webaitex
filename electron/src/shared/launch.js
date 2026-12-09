// A second launch of the app while it runs (Electron's second-instance), as Chrome does.
'use strict';

/**
 * What a second launch does. A launch with a project, a link or Copy WebAiTeX
 * Link does that, as before. A plain one (the Start menu, a desktop shortcut,
 * "WebAiTeX" in the taskbar's menu, the command line without arguments) opens
 * a new window, also when windows are open: on Windows and Linux the app runs
 * only while it has a window, so a launch always means "show me a window".
 * (The macOS Dock icon is the app's 'activate' event, not this.)
 * deps: { newWindow(), copyLink(argv, cwd) → bool, links(argv) → [url], openLinks([url]),
 *         openProjects(argv, cwd) → bool }. Returns what was done.
 */
function handleSecondLaunch(argv, cwd, deps) {
  if (argv.includes('--new-window')) { deps.newWindow(); return 'new-window'; }
  if (deps.copyLink(argv, cwd)) return 'copy-link';
  const links = deps.links(argv);
  if (links.length) { deps.openLinks(links); return 'links'; }
  if (deps.openProjects(argv, cwd)) return 'projects';
  deps.newWindow();
  return 'new-window';
}

/**
 * Bring a window to the front and focus it. Windows lets a background process
 * take the foreground only briefly after the launching process allows it (a
 * second launch does), else it only flashes the taskbar button and the window
 * stays behind others: so this runs at once, not when the page has loaded, and
 * briefly sets the window on top, which Windows does honour.
 */
function bringToFront(app, win, platform = process.platform) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  if (!win.isVisible()) win.show();
  if (platform === 'win32') { win.setAlwaysOnTop(true); win.focus(); win.setAlwaysOnTop(false); }
  if (platform === 'darwin') app.focus({ steal: true });
  win.focus();
}

module.exports = { handleSecondLaunch, bringToFront };
