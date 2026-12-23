// Quitting, and the end of the session (update37). Quitting from the app's
// own menus (⌘Q too) waits for the servers it started to stop. A system
// shutdown, restart or logout never waits: macOS reports an app that holds
// its quit as interrupting the shutdown. So only a quit asked for here is
// held; one from the system (announced by powerMonitor on macOS and Linux and
// by the window's session events on Windows, or a bare quit event, as the
// Dock sends) goes at once, without a page's "leave?" dialog. The servers
// still end with the app: their supervisor stops them when its pipe closes
// (backend.js).
'use strict';

/** A page or a window that doesn't answer keeps the end of a session no longer than this. */
const FORCE_AFTER_MS = 2000;

/**
 * app: Electron's app; stopServers() → Promise; signals: a process (tests).
 * Returns { quit, stayed, ending, watchPower, watchWindow }.
 */
function setupQuitting({ app, stopServers, signals = process, timers = { setTimeout }, forceAfterMs = FORCE_AFTER_MS }) {
  let asked = false; // the user quit from the app
  let ending = false; // the session is ending
  let holding = false;
  let stopped = false;
  const stop = () => Promise.resolve().then(stopServers).catch(() => {});

  /** Quit, asked for in the app. */
  function quit() { asked = true; app.quit(); }

  /** The session ends: quit now. */
  function end() {
    if (ending) return;
    ending = true;
    stop();
    // The windows are closed already and only the servers are waited for.
    if (holding) { app.exit(0); return; }
    timers.setTimeout(() => app.exit(0), forceAfterMs);
    app.quit();
  }

  app.on('will-quit', (e) => {
    if (stopped) return;
    stopped = true;
    if (ending || !asked) { stop(); return; }
    e.preventDefault();
    holding = true;
    stop().then(() => app.quit());
  });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) signals.on(sig, end);

  return {
    quit,
    /** The user chose to stay on a page that asked: the app goes on. */
    stayed() { asked = false; },
    /** Whether pages and windows must not ask or wait: the session ends, or the system quit the app. */
    unattended: (quitting) => ending || (!!quitting && !asked),
    /** macOS and Linux: the system is about to shut down, restart or log out (once the app is ready). */
    watchPower(powerMonitor) { powerMonitor.on('shutdown', end); },
    /** Windows: the same, told to each window. */
    watchWindow(win) {
      win.on('session-end', end);
    },
  };
}

module.exports = { setupQuitting, FORCE_AFTER_MS };
