// Whether this desktop app and the connected server work together (pure).
// Each side has its own version and states the lowest version it needs from
// the other (shared/compat.json, copied into the app): `desktopMin` from the
// server (in GET /api/auth), `serverMin` from this app. Compatible means both
// hold; only a shortfall shows the update dialog, with the commands for this
// computer. Nothing here runs an update.
'use strict';

const { compareVersions } = require('./versions');

const GUIDE_URL = 'https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md#9-update';
const AGENT_PROMPT = 'Update WebAiTeX following INSTALL_AGENT.md section 9';

/**
 * { status: 'unknown' | 'compatible' | 'desktop-too-old' | 'server-too-old', desktopTooOld, serverTooOld }
 * desktop: this app's version; serverMin: this app's minimum server;
 * server: the server's version (null: unknown); desktopMin: the server's minimum
 * desktop app (null: a server older than this check, which accepts any desktop app).
 */
function compatStatus({ desktop, serverMin, server, desktopMin = null }) {
  if (!server) return { status: 'unknown', desktopTooOld: false, serverTooOld: false };
  const serverTooOld = !!serverMin && compareVersions(server, serverMin) === -1;
  const desktopTooOld = !!desktopMin && compareVersions(desktop, desktopMin) === -1;
  const status = desktopTooOld ? 'desktop-too-old' : serverTooOld ? 'server-too-old' : 'compatible';
  return { status, desktopTooOld, serverTooOld };
}

/**
 * The update commands for this computer: { side, commands: [..], afterward: key, note: key | null }.
 *   edition: 'local' | 'remote'; platform: process.platform
 *   side: 'desktop' | 'server'
 *   checkout: Local: the checkout in desktop.json; Remote: the server's checkout (signed in only), else null
 */
function updateSteps({ edition, platform, side, checkout = null }) {
  const win = platform === 'win32';
  if (edition === 'local') {
    const dir = checkout || '<checkout>';
    return {
      side,
      commands: [`cd ${dir} && git pull --ff-only && scripts/install.sh`, 'cd electron && npm ci && npm run package:local'],
      afterward: 'compatInstall6D',
      note: win ? 'compatLocalWindows' : null,
      quitFirst: true,
    };
  }
  if (side === 'desktop') {
    const src = win ? '%LOCALAPPDATA%\\WebAiTeX\\src' : '~/.local/share/webaitex-remote/src';
    return {
      side,
      commands: [`cd ${src} && git pull --ff-only && cd electron && npm ci && npm run package:remote`],
      afterward: 'compatInstall6D',
      note: null,
      quitFirst: true,
    };
  }
  return {
    side,
    commands: [`cd ${checkout || '<server checkout>'} && git pull --ff-only && scripts/install.sh --service`],
    afterward: null,
    note: checkout ? 'compatOnServer' : 'compatCheckoutUnknown',
    quitFirst: false,
  };
}

/** The dialog's text: { title, message, detail, commands } (t: the shell's translate). */
function compatDialog(t, { edition, platform, desktop, server, desktopMin, serverMin, checkout }) {
  const st = compatStatus({ desktop, serverMin, server, desktopMin });
  if (st.status !== 'desktop-too-old' && st.status !== 'server-too-old') return null;
  const side = st.status === 'desktop-too-old' ? 'desktop' : 'server';
  const steps = updateSteps({ edition, platform, side, checkout });
  const commands = steps.commands.join('\n');
  const lines = [
    t('aboutDesktop', { version: desktop }),
    t('aboutServer', { version: server }),
    side === 'desktop' ? t('compatNeedsDesktop', { min: desktopMin }) : t('compatNeedsServer', { min: serverMin }),
    '',
    ...(steps.quitFirst ? [t('compatQuitFirst')] : []),
    ...(steps.note ? [t(steps.note)] : []),
    commands,
    ...(steps.afterward ? [t(steps.afterward)] : []),
    '',
    t('compatAgent', { prompt: AGENT_PROMPT }),
  ];
  return {
    side,
    title: t(side === 'desktop' ? 'compatDesktopTitle' : 'compatServerTitle'),
    message: t(side === 'desktop' ? 'compatDesktopTitle' : 'compatServerTitle'),
    detail: lines.join('\n'),
    commands,
  };
}

/** The About lines after the two versions: "Compatible", or which side to update. */
function compatAboutLine(t, s) {
  const st = compatStatus(s);
  if (st.status === 'compatible') return t('compatOk');
  if (st.status === 'desktop-too-old') return t('compatNeedsDesktop', { min: s.desktopMin });
  if (st.status === 'server-too-old') return t('compatNeedsServer', { min: s.serverMin });
  return null;
}

module.exports = { compatStatus, updateSteps, compatDialog, compatAboutLine, GUIDE_URL, AGENT_PROMPT };
