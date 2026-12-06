// Whether this desktop app matches the connected server, and how to fix it
// (pure). Each server requires exactly one desktop version: electron/
// package.json's version in its own release (`desktopVersion` in GET
// /api/auth, before sign-in). The installed app must be that version; nothing
// else is compared. The one fix, whichever side is newer, is to install the
// required version: on an Apple Silicon Mac, downloaded from the GitHub
// Release GitHub built (releasefiles.js); elsewhere, built from the server's
// release, which always produces it. Nothing here runs an update.
'use strict';

const { downloadsApp, macInstallLines, macLocalUpdateLines } = require('./releasefiles');

const GUIDE_URL = 'https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md#9-update';
const AGENT_PROMPT = 'Update WebAiTeX following INSTALL_AGENT.md section 9';

/** The one comparison: the installed desktop version is the server's required one. */
const matches = ({ desktop, required }) => !!required && desktop === required;

/**
 * Install the required desktop app: { commands: [..], note: key | null, download }.
 *   edition: 'local' | 'remote'; platform, arch: process.platform and process.arch
 *   server, required: the server's version and the desktop version it requires
 *   checkout: Local: the checkout in desktop.json (the server's own checkout)
 * An Apple Silicon Mac downloads the app: Remote the required version, Local
 * the version its updated checkout requires. Elsewhere Electron Local builds
 * from the checkout that runs its server; Remote checks out the server's tag
 * v<server> in its source clone.
 */
function updateSteps({ edition, platform, arch = null, server, required = null, checkout = null }) {
  if (downloadsApp({ platform, arch })) {
    const commands = edition === 'local' ? macLocalUpdateLines(checkout) : macInstallLines(['remote'], required || server);
    return { commands, note: null, download: true };
  }
  const win = platform === 'win32';
  if (edition === 'local') {
    return { commands: [`cd ${checkout || '<checkout>'} && cd electron && npm ci && npm run package:local`], note: win ? 'compatLocalWindows' : null };
  }
  const src = win ? '%LOCALAPPDATA%\\WebAiTeX\\src' : '~/.local/share/webaitex-remote/src';
  return { commands: [`cd ${src} && git fetch --tags && git checkout --detach v${server} && cd electron && npm ci && npm run package:remote`], note: null };
}

/** The mismatch sentence (the notice and About say the same). */
const mismatchText = (t, { desktop, server, required }) => t('compatMismatch', { desktop, server, required });

/** The notice: { title, message, detail, commands }, or null when the versions match (t: the shell's translate). */
function compatDialog(t, { edition, platform, arch = null, desktop, server, required, checkout }) {
  if (matches({ desktop, required })) return null;
  const steps = updateSteps({ edition, platform, arch, server, required, checkout });
  const commands = steps.commands.join('\n');
  const lead = steps.download ? (edition === 'local' ? 'compatDownloadLocal' : 'compatDownload') : (edition === 'local' ? 'compatBuildLocal' : 'compatBuild');
  const detail = [
    t(lead, { server, required }),
    t('compatQuitFirst'),
    ...(steps.note ? [t(steps.note)] : []),
    commands,
    t(steps.download ? 'compatReopen' : 'compatInstall6D'),
    '',
    t('compatAgent', { prompt: AGENT_PROMPT }),
  ].join('\n');
  return { title: t('compatMismatchTitle'), message: mismatchText(t, { desktop, server, required }), detail, commands };
}

/** About's lines after "Desktop app" and "Connected server": the required version and the result. */
function compatAboutLines(t, s) {
  return [t('compatRequired', { version: s.required || '—' }), matches(s) ? t('compatMatch') : mismatchText(t, { ...s, required: s.required || '—' })];
}

module.exports = { matches, updateSteps, compatDialog, compatAboutLines, GUIDE_URL, AGENT_PROMPT };
