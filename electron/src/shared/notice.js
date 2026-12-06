// When the version notice opens by itself (pure; app.js wires it). While the
// desktop app is not the version the connected server requires, the notice
// shows once per event:
//   - at launch,
//   - when the app comes back from the background and a window opens (the
//     Dock or tray icon, opening a project),
//   - when the connected server's version or requirement changes (another
//     server too: Remote's Change Server Address),
// until Ignore This Version is chosen for that required version (per server
// for Remote; reminders resume when the requirement changes). Later only
// closes it: the next event shows it again. Focus, reloads and reconnects are
// no events. The notice is the About window (compat.js appDialog): one at a
// time for all windows; About while it is open brings it to the front, and
// About shows the mismatch and its buttons even when the version is ignored.
'use strict';

const { matches } = require('./compat');

/**
 * present(state, kind) → Promise<action>  open the window (kind: 'notice' | 'about'); action: ok | copy | guide | later | ignore
 * front()                                bring the open window to the front
 * canShow()                              a window is visible (else the notice waits for the next event)
 * isIgnored(state), ignore(state)        Ignore This Version, in the app's own settings
 * refresh()                              ask the server for its version again (its answer comes to checked())
 */
function createNotice({ present, front = () => {}, canShow = () => true, isIgnored = () => false, ignore = () => {}, refresh = () => {} }) {
  let pending = true; // launch
  let lastKey = null; // the server and requirement of the last answer
  let open = null; // the window's promise while it is open

  const mismatch = (s) => !!s && s.status === 'known' && !matches(s);

  async function show(state, kind) {
    open = (async () => {
      let action = null;
      try { action = await present(state, kind); } catch { /* the window closed */ }
      if (action === 'ignore') ignore(state);
      return action;
    })();
    try { return await open; } finally { open = null; }
  }

  function consider(state) {
    if (!pending) return;
    if (!mismatch(state)) { pending = false; return; }
    if (isIgnored(state)) { pending = false; return; }
    if (open) { pending = false; front(); return; }
    if (!canShow()) return; // hidden: the next window shown brings it
    pending = false;
    show(state, 'notice');
  }

  return {
    /** An event: launch, a return from the background, Change Server Address. */
    trigger() { pending = true; refresh(); },
    /** A check got the server's version (versions.js onChecked). */
    checked(state) {
      const key = `${state.origin}|${state.server}|${state.required}`;
      if (lastKey !== null && key !== lastKey) pending = true;
      lastKey = key;
      consider(state);
    },
    /** The menu's About: the same window, never a second one. */
    about(state) {
      if (open) { front(); return open; }
      return show(state, 'about');
    },
    get open() { return !!open; },
  };
}

module.exports = { createNotice };
