// A headless Chrome driven over the DevTools protocol (with the `ws` package
// the server already uses), for tests that go from a real trigger to what the
// page shows. No browser package is needed: the system's Chrome or Chromium is
// used ($CHROME, else the usual names on PATH); without one the tests skip.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';

/** The Chrome executable, or null. */
export function findChrome() {
  const names = [process.env.CHROME, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].filter(Boolean);
  for (const n of names) {
    if (n.includes('/')) { if (fs.existsSync(n)) return n; continue; }
    try { return execFileSync('which', [n], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; } catch { /* next */ }
  }
  return null;
}

/** Launch Chrome: { newPage(url), close() }. */
export async function launchBrowser(exe = findChrome()) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-chrome-'));
  const proc = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--no-sandbox', '--window-size=1400,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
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

  async function newPage(url) {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const call = (method, params) => send(method, params, sessionId);
    const errors = [];
    listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    });
    await call('Runtime.enable');
    await call('Page.enable');
    await call('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
    const page = {
      errors,
      async goto(u) {
        await call('Page.navigate', { url: u });
        await page.waitFor('document.readyState === "complete"');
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
      /** The center of the first element matching the selector (scrolled into view), or null. */
      async center(selector) {
        return page.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; el.scrollIntoView({ block: 'center' }); const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      },
      /** A real mouse click: button 'left' | 'middle'; modifiers: 2 Ctrl, 4 Meta, 8 Shift. */
      async click(selector, { button = 'left', modifiers = 0 } = {}) {
        const c = await page.waitFor(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); return !!el; })()`) && await page.center(selector);
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y, modifiers });
        await call('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button, buttons: button === 'middle' ? 4 : 1, clickCount: 1, modifiers });
        await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button, buttons: 0, clickCount: 1, modifiers });
      },
      async hover(selector) {
        const c = await page.center(selector);
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x - 1, y: c.y - 1 });
        await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
      },
      /** Type text into the focused element. */
      async type(text) { await call('Input.insertText', { text }); },
      async key(key, code = key, keyCode = 0) {
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode });
      },
    };
    await page.goto(url);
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
  return { newPage, close };
}
