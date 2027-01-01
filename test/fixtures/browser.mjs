// A headless Chrome driven over the DevTools protocol (with the `ws` package
// the server already uses), for tests that go from a real trigger to what the
// page shows. No browser package is needed: the system's Chrome or Chromium is
// used ($CHROME, else the usual names on PATH); without one the tests skip.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import WebSocket from 'ws';
import { writeAddress } from '../../shared/links.js';

/** The Chrome executable, or null. */
/** The address of a repository, or of a file in it, on a server (/#/…//…). */
export const pageUrl = (base, repo, file = '') => `${base}/${writeAddress({ repo, file: file || '' })}`;

export function findChrome() {
  const names = [process.env.CHROME, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
  for (const n of names) {
    if (n.includes('/')) { if (fs.existsSync(n)) return n; continue; }
    try { return execFileSync('which', [n], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { /* next */ }
  }
  return null;
}

// Chrome's own downloads (models, lists: up to 160 MB in every new profile) are nothing the tests need.
const QUIET = ['--disable-component-update', '--disable-background-networking', '--disable-features=OptimizationGuideModelDownloading,OptimizationHintsFetching,OptimizationHints,OptimizationTargetPrediction'];

/** Launch Chrome: { newPage(url), close() }. password-store: never the desktop keyring (it can hold a start up for 25 s). */
export async function launchBrowser(exe = findChrome(), { args = [] } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-chrome-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--password-store=basic', '--no-sandbox', ...QUIET, '--window-size=1400,900', ...args, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const wsUrl = await new Promise((resolve, reject) => {
    let err = '';
    const timer = setTimeout(() => reject(new Error(`Chrome did not start:\n${err}`)), 20000);
    proc.stderr.on('data', (d) => {
      err += d;
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(err);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    proc.on('exit', () => { clearTimeout(timer); reject(new Error(`Chrome exited:\n${err}`)); });
  });
  const ws = new WebSocket(wsUrl, { perMessageDeflate: false });
  await new Promise((r, j) => { ws.once('open', r); ws.once('error', j); });
  let seq = 0;
  const waiting = new Map();
  const listeners = new Set();
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && waiting.has(m.id)) {
      const { resolve, reject } = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error) reject(new Error(m.error.message)); else resolve(m.result);
    } else for (const fn of listeners) fn(m);
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    const id = ++seq;
    waiting.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });

  /**
   * A page at url; platform: 'mac' emulates macOS (navigator.platform MacIntel).
   * init: a script run before each document's own (for example a stand-in for
   * the desktop app's bridge). intercept(url, method): answers the page's
   * requests itself, { status, headers, body } (a string or Buffer), or null to
   * let one through; with it, a page can be served from any origin, https too.
   * context: a browser context from newContext() (its own storage, like
   * another browser profile); languages: the browser's preferred languages
   * (navigator.languages and Accept-Language), e.g. ['de-DE', 'de']; height:
   * the desktop window's height (900); width: its width (1400); timezone: the
   * device's ('Asia/Tokyo'; else this computer's).
   */
  let current = null; // the session of the page in front
  // The documents of a frame's process, each with its own context for scripts.
  const attached = new Map();
  const contextsOf = (targetId) => {
    if (!attached.has(targetId)) attached.set(targetId, (async () => {
      const { sessionId: session } = await send('Target.attachToTarget', { targetId, flatten: true });
      const all = new Map(); // frame id -> context id
      listeners.add((m) => {
        if (m.sessionId !== session) return;
        if (m.method === 'Runtime.executionContextCreated' && m.params.context.auxData?.isDefault) all.set(m.params.context.auxData.frameId, m.params.context.id);
        if (m.method === 'Runtime.executionContextDestroyed') for (const [k, v] of all) if (v === m.params.executionContextId) all.delete(k);
      });
      await send('Runtime.enable', {}, session);
      const me = { session, async find(part, not) {
        const { frameTree } = await send('Page.getFrameTree', {}, session);
        const list = (n) => [n.frame, ...(n.childFrames || []).flatMap(list)];
        const f = list(frameTree).find((x) => x.url.includes(part) && !(not && x.url.includes(not)) && all.has(x.id));
        return f ? { url: f.url, id: all.get(f.id), contexts: me } : null;
      } };
      return me;
    })());
    return attached.get(targetId);
  };
  async function newPage(url, { tab = null, platform = null, phone = false, touch = phone, init = null, intercept = null, context = null, languages = null, height = 900, width = 1400, timezone = null } = {}) {
    const { targetId } = tab ? { targetId: tab } : await send('Target.createTarget', { url: 'about:blank', ...(context ? { browserContextId: context } : {}) });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    current = null; // (the new one is in front)
    const call = (method, params) => send(method, params, sessionId);
    // Input goes to the front page: a background page gets it only at its (throttled) next frame.
    const toFront = async () => { if (current !== sessionId) { await call('Page.bringToFront'); current = sessionId; } };
    const errors = [];
    const asked = []; // the kinds of dialogs the page has shown; each is accepted (beforeunload: leave)
    listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Page.javascriptDialogOpening') { asked.push(m.params.type); call('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    });
    await call('Runtime.enable');
    await call('Page.enable');
    if (init) await call('Page.addScriptToEvaluateOnNewDocument', { source: init });
    if (intercept) {
      listeners.add(async (m) => {
        if (m.sessionId !== sessionId || m.method !== 'Fetch.requestPaused') return;
        const { requestId, request } = m.params;
        let r = null;
        try { r = await intercept(request.url, request.method); } catch { r = { status: 500, body: '' }; }
        if (!r) { call('Fetch.continueRequest', { requestId }).catch(() => {}); return; }
        const headers = Object.entries(r.headers || {}).map(([name, value]) => ({ name, value: String(value) }));
        call('Fetch.fulfillRequest', { requestId, responseCode: r.status || 200, responseHeaders: headers, body: Buffer.from(r.body || '').toString('base64') }).catch(() => {});
      });
      await call('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    }
    // phone: a 390 × 844 touch screen (the phone layout); touch: a tablet of width × height.
    await call('Emulation.setDeviceMetricsOverride', phone ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width, height, deviceScaleFactor: 1, mobile: false });
    if (timezone) await call('Emulation.setTimezoneOverride', { timezoneId: timezone });
    if (touch) await call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    if (platform === 'mac') await call('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', platform: 'MacIntel', ...(languages ? { acceptLanguage: languages.join(',') } : {}) });
    else if (languages) await call('Emulation.setUserAgentOverride', { userAgent: (await send('Browser.getVersion')).userAgent, acceptLanguage: languages.join(',') });
    const page = {
      errors,
      asked,
      /** This page in front of the others (behind them it draws no frames). */
      front: toFront,
      async close() {
        await send('Target.closeTarget', { targetId }).catch(() => {});
        // (A page that asks before it is left goes on for a moment.)
        for (let i = 0; i < 60 && (await send('Target.getTargets').catch(() => ({ targetInfos: [] }))).targetInfos.some((x) => x.targetId === targetId); i += 1) await new Promise((r) => setTimeout(r, 50));
      },
      /** Load an address anew (also one that differs from the page's only after #, which a browser wouldn't load again). */
      async goto(u) {
        const { loaderId } = await call('Page.navigate', { url: u });
        if (!loaderId) await page.reload(); else await page.waitFor('document.readyState === "complete"');
      },
      async reload() {
        await page.eval('void (window.beforeReload = true)');
        await call('Page.reload');
        await page.waitFor('!window.beforeReload && document.readyState === "complete"');
      },
      async eval(expression) {
        const r = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
        if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
        return r.result.value;
      },
      /** Wait until the expression is truthy; returns its value. */
      async waitFor(expression, ms = 15000) {
        const end = Date.now() + ms;
        for (;;) {
          let v;
          try { v = await page.eval(expression); } catch { v = null; }
          if (v) return v;
          if (Date.now() > end) throw new Error(`timed out waiting for ${expression}`);
          await new Promise((r) => setTimeout(r, 80));
        }
      },
      /** A frame in a process of its own (a sandboxed one), or one within it, also in a tab the page opened, by a part of its address (not: one it doesn't have): { eval, waitFor, url }. */
      async frame(part, { ms = 15000, not = null } = {}) {
        const locate = async () => {
          for (const target of (await send('Target.getTargets')).targetInfos.filter((x) => x.type === 'iframe' || (x.type === 'page' && x.url.includes('/x/')))) {
            const it = await contextsOf(target.targetId).then((c) => c.find(part, not), () => null);
            if (it) return it;
          }
          return null;
        };
        const end = Date.now() + ms;
        let first = await locate();
        while (!first) {
          if (Date.now() > end) throw new Error(`no frame at ${part}`);
          await new Promise((r) => setTimeout(r, 80));
          first = await locate();
        }
        const run = async (expression) => {
          const now = await locate(); // (it may have moved to another process, or loaded again)
          if (!now) throw new Error(`the frame at ${part} is gone`);
          const r = await send('Runtime.evaluate', { expression, contextId: now.id, awaitPromise: true, returnByValue: true }, now.contexts.session);
          if (r.exceptionDetails) throw new Error(`${expression}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
          return r.result.value;
        };
        return { url: first.url, eval: run, waitFor: async (expression, wait = 15000) => {
          const until = Date.now() + wait;
          for (;;) {
            let v;
            try { v = await run(expression); } catch { v = null; }
            if (v) return v;
            if (Date.now() > until) throw new Error(`timed out waiting for ${expression} in ${first.url}`);
            await new Promise((r) => setTimeout(r, 80));
          }
        } };
      },
      /** The center of the first element matching the selector (scrolled into view), or null. */
      async center(selector) {
        return page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      },
      /** Turn the phone, or another screen: the browser's own new size. */
      screen: (width, height) => call('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: true, screenWidth: width, screenHeight: height, screenOrientation: width > height ? { type: 'landscapePrimary', angle: 90 } : { type: 'portraitPrimary', angle: 0 } }),
      /** An input method: its key, the text being composed so far in the focused field, then the chosen words. */
      async compose(parts, text) {
        await toFront();
        for (const [i, p] of parts.entries()) {
          await call('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code: `Key${p.slice(-1).toUpperCase()}`, windowsVirtualKeyCode: 229, nativeVirtualKeyCode: 229 });
          await call('Input.imeSetComposition', { text: p, selectionStart: p.length, selectionEnd: p.length });
          await call('Input.dispatchKeyEvent', { type: 'keyUp', key: p.slice(-1), code: `Key${p.slice(-1).toUpperCase()}`, windowsVirtualKeyCode: p.slice(-1).toUpperCase().charCodeAt(0) });
          if (i === 0) await new Promise((r) => setTimeout(r, 60));
        }
        await call('Input.insertText', { text });
      },
      /** Two fingers from the points a to the points b (each [x, y, x, y]). */
      async pinch(a, b, steps = 8, during = null) { // (during(): while both fingers are still down)
        const at = (k) => [0, 1].map((i) => ({ x: a[2 * i] + (b[2 * i] - a[2 * i]) * k, y: a[2 * i + 1] + (b[2 * i + 1] - a[2 * i + 1]) * k, id: i }));
        await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(0) });
        for (let i = 1; i <= steps; i += 1) await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(i / steps) });
        if (during) await during();
        await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      },
      /** Scroll bars that show only while scrolling and take no room, as on a Mac (true), or the usual ones. */
      async overlayBars(on) {
        await call('Emulation.setScrollbarsHidden', { hidden: on });
        // (what is laid out already keeps its bars until it is laid out again; a Mac's own setting does that by itself)
        for (const zoom of ['1.01', '']) { await this.eval(`document.documentElement.style.zoom = '${zoom}'`); await new Promise((r) => setTimeout(r, 150)); }
      },
      /** Light or dark, as the system says. */
      scheme: (value) => call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] }),
      /** The page as painted: a PNG (Buffer) of the whole viewport; scale: of its device pixels (a phone's are 2 per CSS pixel). */
      async screenshot({ scale = null } = {}) {
        await toFront();
        const clip = scale ? await page.eval('({ x: 0, y: 0, width: innerWidth, height: innerHeight })') : null;
        const { data } = await call('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale } } : {}) });
        return Buffer.from(data, 'base64');
      },
      /** The colour on screen at a point (CSS pixels), as painted: [r, g, b]. */
      async pixel(x, y) {
        await toFront();
        const { data } = await call('Page.captureScreenshot', { format: 'png', clip: { x: Math.floor(x), y: Math.floor(y), width: 1, height: 1, scale: 1 } });
        const png = Buffer.from(data, 'base64');
        const idat = [];
        let colorType = 0;
        for (let o = 8; o < png.length;) {
          const len = png.readUInt32BE(o); const type = png.toString('latin1', o + 4, o + 8);
          if (type === 'IHDR') colorType = png[o + 17];
          if (type === 'IDAT') idat.push(png.subarray(o + 8, o + 8 + len));
          o += 12 + len;
        }
        // One pixel: whatever the row's filter, with no neighbours its bytes are the colour.
        const raw = zlib.inflateSync(Buffer.concat(idat));
        if (colorType !== 2 && colorType !== 6) throw new Error(`unexpected PNG colour type ${colorType}`);
        return [raw[1], raw[2], raw[3]];
      },
      /** A real mouse click: button 'left' | 'middle' | 'right' (opens the context menu); modifiers: 2 Ctrl, 4 Meta, 8 Shift. */
      /** A real mouse click at a point. */
      async clickAt(x, y, { button = 'left', modifiers = 0 } = {}) {
        await toFront();
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, modifiers });
        await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: { left: 1, right: 2, middle: 4 }[button], clickCount: 1, modifiers });
        await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1, modifiers });
      },
      async click(selector, { button = 'left', modifiers = 0 } = {}, again = 3) {
        await toFront();
        const sel = JSON.stringify(selector);
        let c = await page.waitFor(`!!document.querySelector(${sel})`) && await page.center(selector);
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y, modifiers });
        // It may have moved meanwhile (a row that opens under the mouse, a notice above): pressed once it is drawn under the mouse and stays.
        for (let i = 0; i < 12; i += 1) {
          await page.eval('new Promise((f) => { requestAnimationFrame(() => requestAnimationFrame(f)); setTimeout(f, 100); })');
          const now = await page.center(selector);
          if (!now) break;
          const still = Math.abs(now.x - c.x) < 1 && Math.abs(now.y - c.y) < 1;
          if (still && await page.eval(`(() => { const el = document.querySelector(${sel}), e = document.elementFromPoint(${now.x}, ${now.y}); return !!el && !!e && (el.contains(e) || e.contains(el) && getComputedStyle(el).pointerEvents === 'none'); })()`)) break;
          c = now;
          await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x + (still ? (i % 2 ? -1 : 1) : 0), y: c.y, modifiers }); // (a row that opens on hover needs a mouse that moves)
        }
        // (Where it is at the release is seen before the page answers it.)
        if (button === 'left') await page.eval(`(() => { const el = document.querySelector(${sel}); window.__missed = false; if (!el) return;
          const at = () => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }; const a = at(); let moved = false; const once = { capture: true, once: true };
          window.addEventListener('pointerup', () => { const b = at(); moved = !el.isConnected || Math.hypot(a[0] - b[0], a[1] - b[1]) > 2; }, once); // (or drawn again)
          window.addEventListener('click', (e) => { const now = el.isConnected ? el : document.querySelector(${sel}); window.__missed = moved && !!now && e.target !== now && e.target.contains(now); }, once); })()`);
        await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button, buttons: { left: 1, right: 2, middle: 4 }[button], clickCount: 1, modifiers });
        await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button, buttons: 0, clickCount: 1, modifiers });
        // It moved between press and release: the click went to what is around it, and is made again.
        if (button === 'left' && again && await page.eval('window.__missed === true').catch(() => false)) await page.click(selector, { button, modifiers }, again - 1);
      },
      /** Press at (x1, y1), move to (x2, y2) in steps and release (a text selection or a box); modifiers: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift. */
      async drag(x1, y1, x2, y2, steps = 8, { modifiers = 0 } = {}) {
        await toFront();
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1, modifiers });
        await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1, modifiers });
        for (let i = 1; i <= steps; i++) await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps, button: 'left', buttons: 1, modifiers });
        await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1, modifiers });
      },
      /** Touch: a tap at (x, y). */
      async tap(x, y) {
        await toFront();
        await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
        await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      },
      /** Touch: press at (x1, y1), hold for ms, move to (x2, y2) in steps and lift (hold 0: a swipe). */
      async touchDrag(x1, y1, x2, y2, { hold = 0, steps = 10 } = {}) {
        await toFront();
        await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x1, y: y1 }] });
        if (hold) await new Promise((r) => setTimeout(r, hold));
        for (let i = 1; i <= steps; i++) {
          await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x1 + ((x2 - x1) * i) / steps, y: y1 + ((y2 - y1) * i) / steps }] });
          await new Promise((r) => setTimeout(r, 16));
        }
        await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      },
      /** One finger, step by step: type 'touchStart' | 'touchMove' | 'touchEnd'. */
      async touch(type, x, y) { await toFront(); await call('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }); },
      /** Mouse: move to (x, y) with no button (hover). */
      async mouseTo(x, y) { await toFront(); await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); },
      /** A mouse wheel at (x, y); modifiers: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift. */
      async wheel(x, y, deltaX, deltaY, modifiers = 0) { await toFront(); await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX, deltaY, modifiers }); },
      async hover(selector) {
        await toFront();
        const c = await page.center(selector);
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x - 1, y: c.y - 1 });
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
      },
      /** Mouse: press, move (with the left button held) and release, step by step. */
      async mouseDown(x, y, { button = 'left' } = {}) { await toFront(); await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, buttons: { left: 1, right: 2, middle: 4 }[button], clickCount: 1 }); },
      async mouseMove(x, y, { buttons = 1 } = {}) { await toFront(); await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: buttons ? 'left' : 'none', buttons }); },
      /** One mouse event of a click repeated n times (a double click: pressed 1, released 1, pressed 2, released 2). */
      async mouse(type, x, y, n = 1) { await toFront(); await call('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: n }); },
      async mouseUp(x, y, { button = 'left' } = {}) { await toFront(); await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, buttons: 0, clickCount: 1 }); },
      /** A key held down (text: what it types; repeat: an auto-repeat) and its release. */
      async keyDown(key, code = key, keyCode = 0, { text = undefined, repeat = false, modifiers = 0 } = {}) {
        await toFront();
        await call('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: keyCode, text, unmodifiedText: text, autoRepeat: repeat, modifiers });
      },
      async keyUp(key, code = key, keyCode = 0, { modifiers = 0 } = {}) { await toFront(); await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers }); },
      /** Text as real key presses, one per character: the page's key handlers see them. */
      async press(text) {
        for (const c of text) {
          const code = /[a-z]/i.test(c) ? `Key${c.toUpperCase()}` : c === ' ' ? 'Space' : /\d/.test(c) ? `Digit${c}` : '';
          const n = code ? c.toUpperCase().charCodeAt(0) : 0; // (33, the character code of "!", is Page Up)
          await page.keyDown(c, code, n, { text: c });
          await page.keyUp(c, code, n);
        }
      },
      /** Type text into the focused element. */
      async type(text) { await toFront(); await call('Input.insertText', { text }); },
      /** A key press; modifiers: 1 Alt, 2 Ctrl, 4 Meta, 8 Shift. */
      /** Answer the file chooser that trigger() opens with these files (absolute paths). */
      async chooseFile(files, trigger) {
        await call('Page.setInterceptFileChooserDialog', { enabled: true });
        const opened = new Promise((resolve) => {
          const l = (m) => { if (m.sessionId === sessionId && m.method === 'Page.fileChooserOpened') { listeners.delete(l); resolve(m.params); } };
          listeners.add(l);
        });
        await trigger();
        const { backendNodeId } = await opened;
        await call('DOM.setFileInputFiles', { files, backendNodeId });
        await call('Page.setInterceptFileChooserDialog', { enabled: false });
      },
      /** Files or folders (absolute paths) dragged in from the computer: type 'dragEnter' | 'dragOver' | 'drop' | 'dragCancel' (left the window, or Esc) at a point. */
      async dragFiles(type, files, { x = 0, y = 0 } = {}) {
        await toFront();
        await call('Input.dispatchDragEvent', { type, x, y, data: { items: [], files, dragOperationsMask: 1 } });
      },
      /** The page's network: up (bytes a second; null: as it is), offline. */
      async network({ up = null, offline = false } = {}) {
        await call('Network.enable');
        await call('Network.emulateNetworkConditions', { offline, latency: 0, downloadThroughput: -1, uploadThroughput: up || -1 });
      },
      /** An editing command of the browser itself ('undo', 'redo'), as its Edit menu or the desktop app's menu runs it: no key reaches the page's shortcuts. */
      async menuCommand(command) {
        await toFront();
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key: 'F13', code: 'F13', windowsVirtualKeyCode: 124, commands: [command] });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key: 'F13', code: 'F13', windowsVirtualKeyCode: 124 });
      },
      async key(key, code = key, keyCode = 0, modifiers = 0, text = null) { // (text: what the key writes; the browser presses a focused button only with it)
        await toFront();
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, modifiers, ...(text ? { text } : {}) });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, modifiers });
      },
    };
    if (!tab) await page.goto(url);
    return page;
  }

  async function close() {
    try { ws.close(); } catch { /* closed */ }
    proc.kill('SIGKILL');
    await new Promise((r) => { if (proc.exitCode != null) r(); else proc.once('exit', r); });
    // Chrome's helper processes may still be writing the profile for a moment.
    for (let i = 0; i < 20; i++) {
      try { fs.rmSync(profile, { recursive: true, force: true }); break; } catch { await new Promise((r) => setTimeout(r, 150)); }
    }
  }
  /** A new browser context: separate cookies and storage. */
  async function newContext() {
    const { browserContextId } = await send('Target.createBrowserContext', { disposeOnDetach: true });
    return browserContextId;
  }

  /** A tab that a page opened, by a part of its address: as a page of its own. */
  async function tabAt(part, ms = 15000) {
    for (const end = Date.now() + ms; ;) {
      const list = (await send('Target.getTargets')).targetInfos.filter((x) => x.type === 'page');
      const it = list.find((x) => x.url.includes(part));
      if (it) return newPage(null, { tab: it.targetId });
      if (Date.now() > end) throw new Error(`no tab at ${part}, only ${list.map((x) => x.url).join(', ')}`);
      await new Promise((r) => setTimeout(r, 80));
    }
  }

  return { newPage, newContext, tabAt, close };
}
