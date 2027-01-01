// The microphone for voice messages (update46). Browsers give it only to pages
// over HTTPS or from this computer's own address; in the app recording works on
// every server added there. So the server's page doesn't record itself (it is
// refused the microphone, app.js): it asks the app, and a page of the app's own
// (pages/microphone.html), in a hidden window with its own session, listens and
// sends what it hears, block by block, to the page that asked and to no other.
// The window exists only while it records: it goes when the page ends the
// recording, is reloaded or is closed.
'use strict';

const path = require('node:path');

const PAGE = path.join(__dirname, '..', 'pages', 'microphone.html');
const PARTITION = 'microphone'; // (not "persist:": nothing of it is stored)
/** getUserMedia's refusals, as the page knows them; anything else is 'busy'. */
const CODES = { NotAllowedError: 'denied', SecurityError: 'denied', NotFoundError: 'none', OverconstrainedError: 'none' };

/** The session holds the app's own page alone: it gets sound and nothing else. */
function setupSession(ses) {
  ses.setPermissionRequestHandler((_wc, permission, cb, details) => cb(permission === 'media' && ((details && details.mediaTypes) || []).join() === 'audio'));
  ses.setPermissionCheckHandler((_wc, permission, _origin, details) => permission === 'media' && !(details && details.mediaType === 'video'));
}

/**
 * createMicrophones({ BrowserWindow, session, systemPreferences, platform }):
 *   open(wc, id)   start it for a page; resolves to {} or { error: 'denied' | 'none' | 'busy' }
 *   close(wc, id)  end it
 *   interrupt(wc)  it ends by itself (its window is hidden), and the page is told
 * What it hears arrives in the page as 'desktop:microphone', id, { samples
 * (Float32Array), rate }; { ended: true } when it ended by itself. A page has
 * one at a time: a second one ends the first.
 */
function createMicrophones({ BrowserWindow, session, systemPreferences, platform = process.platform }) {
  const running = new Map(); // the asking page -> { id, win, stop }
  let ready = false;
  const prepare = () => { if (!ready) { ready = true; setupSession(session.fromPartition(PARTITION)); } };

  /** macOS asks the user the first time. */
  async function allowed() {
    if (platform !== 'darwin') return true;
    if (systemPreferences.getMediaAccessStatus('microphone') === 'granted') return true;
    return systemPreferences.askForMediaAccess('microphone'); // (false at once when it was refused before)
  }

  async function open(wc, id) {
    const before = running.get(wc);
    if (before) before.stop();
    const r = { id, win: null, begun: false, stop: null, ended: null };
    running.set(wc, r);
    let settle;
    const answer = new Promise((resolve) => { settle = resolve; });
    const send = (msg) => { try { if (!wc.isDestroyed()) wc.send('desktop:microphone', id, msg); } catch { /* gone */ } };
    const leaves = (e, _url, isSameDocument, isMainFrame) => { // (a reload; not a frame in the page, nor a new hash)
      const main = e && typeof e.isMainFrame === 'boolean' ? e.isMainFrame : isMainFrame;
      const same = e && typeof e.isSameDocument === 'boolean' ? e.isSameDocument : isSameDocument;
      if (main && !same) r.stop();
    };
    const events = { destroyed: () => r.stop(), 'render-process-gone': () => r.stop(), 'did-start-navigation': leaves };
    r.stop = (error = 'busy') => {
      if (running.get(wc) === r) running.delete(wc);
      for (const [ev, fn] of Object.entries(events)) wc.removeListener(ev, fn);
      if (r.win && !r.win.isDestroyed()) r.win.destroy();
      r.win = null;
      settle({ error }); // (nothing happens if it had begun)
    };
    /** It ended by itself: before it began that is an error, later the page is told. */
    r.ended = (error = 'busy') => { if (running.get(wc) !== r) return; r.stop(error); if (r.begun) send({ ended: true }); };
    for (const [ev, fn] of Object.entries(events)) wc.on(ev, fn);
    try {
      if (!(await allowed())) { r.stop('denied'); return answer; }
      if (running.get(wc) !== r) return answer; // (ended while the system asked)
      prepare();
      r.win = new BrowserWindow({
        show: false, width: 200, height: 100, skipTaskbar: true, focusable: false,
        webPreferences: { preload: path.join(__dirname, 'microphone-preload.js'), partition: PARTITION, contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
      });
      const page = r.win.webContents;
      // (Channels of this one page: no other can send on them.)
      page.ipc.on('samples', (_e, samples, rate) => {
        if (running.get(wc) !== r || !(samples instanceof Float32Array) || !(rate > 0)) return;
        r.begun = true;
        settle({});
        send({ samples, rate });
      });
      page.ipc.on('ended', () => r.ended());
      page.ipc.on('failed', (_e, name) => r.ended(CODES[name] || 'busy'));
      page.on('render-process-gone', () => r.ended());
      r.win.on('closed', () => r.ended());
      await r.win.loadFile(PAGE);
    } catch { r.ended(); }
    return answer;
  }

  return {
    open,
    close: (wc, id) => { const r = running.get(wc); if (r && r.id === id) r.stop(); },
    interrupt: (wc) => { const r = running.get(wc); if (r) r.ended(); },
  };
}

module.exports = { createMicrophones, PAGE, PARTITION };
