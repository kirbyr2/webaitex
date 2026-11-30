// WebAiTeX Local: the WebAiTeX server of a local checkout, started when the
// app opens and stopped when it quits (in local mode on 127.0.0.1 unless
// desktop.json says otherwise). If a WebAiTeX server already answers on the
// port (a service, say), the app uses it and leaves it running.
'use strict';

const { app, shell: electronShell } = require('electron');
const path = require('node:path');
const { createShell } = require('../shared/app');
const { ConfigError, readLocalConfig, probe, startBackend } = require('./backend');

const shell = createShell({ edition: 'local' });

if (shell) {
  const { t } = shell;
  const configFile = path.join(shell.configDir, 'desktop.json');
  const logFile = () => path.join(app.getPath('logs'), 'backend.log');
  let backend = null;
  let serverUrl = null;
  let quitting = false;

  shell.setMenuActions({
    showServerLog: () => electronShell.openPath(logFile()),
    reopen: () => { if (serverUrl) openWindow(); },
  });

  function openWindow() {
    const win = shell.window || shell.createWindow();
    win.loadURL(serverUrl).catch(() => { /* the page shows the error */ });
    return win;
  }

  async function fail(title, err) {
    const detail = err instanceof ConfigError ? err.message : `${err.message || err}\n\n${t('logHint', { path: logFile() })}`;
    await shell.errorBox(title, detail);
    app.exit(1);
  }

  app.whenReady().then(async () => {
    let cfg;
    try { cfg = readLocalConfig(configFile); } catch (e) { return fail(t('startFailed'), e); }
    const base = `http://127.0.0.1:${cfg.port}/`;
    try {
      if (await probe(base)) {
        serverUrl = base; // a server that the app did not start: leave it running
      } else {
        backend = await startBackend(cfg, {
          logFile: logFile(),
          onExit: (code, tail) => {
            if (quitting) return;
            fail(t('serverStopped'), new Error(`${code === null ? '' : `exit code ${code}\n\n`}${tail.trim().split('\n').slice(-12).join('\n')}`));
          },
        });
        serverUrl = backend.url;
      }
    } catch (e) {
      return fail(t('startFailed'), e);
    }
    shell.setOrigin(serverUrl);
    openWindow();
    return undefined;
  });

  app.on('activate', () => {
    // macOS: clicking the Dock icon with no window open.
    if (serverUrl && !shell.window) openWindow();
  });

  app.on('window-all-closed', () => app.quit());

  // Stop the server before quitting.
  app.on('will-quit', (e) => {
    if (!backend) return;
    e.preventDefault();
    quitting = true;
    const b = backend;
    backend = null;
    b.stop().finally(() => app.quit());
  });

  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      quitting = true;
      const b = backend;
      backend = null;
      (b ? b.stop() : Promise.resolve()).finally(() => app.exit(0));
    });
  }
}
