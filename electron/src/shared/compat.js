// Whether this desktop app matches the connected server, and how to fix it
// (pure). Each server requires exactly one desktop version: electron/
// package.json's version in its own release (`desktopVersion` in GET
// /api/auth, before sign-in). The installed app must be that version; nothing
// else is compared. The one fix, whichever side is newer, is to install the
// required version. Electron Remote on an Apple Silicon Mac: downloaded from
// the GitHub Release GitHub built (releasefiles.js); elsewhere built from the
// server's release. Electron Local, everywhere: built from the checkout that
// runs its server, after updating it. Nothing here runs an update.
'use strict';

const { downloadsApp, macInstallLines, localBuildLines, releasePage, macXattrCommand } = require('./releasefiles');

const GUIDE_URL = 'https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md#9-update';
const AGENT_PROMPT = 'Update WebAiTeX following INSTALL_AGENT.md section 9';

/** The one comparison: the installed desktop version is the server's required one. */
const matches = ({ desktop, required }) => !!required && desktop === required;

/**
 * Install the required desktop app: { commands: [..], note: key | null, download }.
 *   edition: 'local' | 'remote'; platform, arch: process.platform and process.arch
 *   server, required: the server's version and the desktop version it requires
 *   checkout: Local: the checkout in desktop.json (the server's own checkout)
 * Electron Local, on every platform: update the checkout that runs its server,
 * build the app from it and install it. Electron Remote: an Apple Silicon Mac
 * downloads the required version; elsewhere it checks out the server's tag
 * v<server> in its source clone and builds.
 */
function updateSteps({ edition, platform, arch = null, server, required = null, checkout = null }) {
  const win = platform === 'win32';
  if (edition === 'local') return { commands: localBuildLines({ checkout, platform }), note: win ? 'compatLocalWindows' : null, download: false };
  if (downloadsApp({ platform, arch })) return { commands: macInstallLines(required || server), note: null, download: true };
  const src = win ? '%LOCALAPPDATA%\\WebAiTeX\\src' : '~/.local/share/webaitex-remote/src';
  return { commands: [`cd ${src} && git fetch --tags && git checkout --detach v${server} && cd electron && npm ci && npm run package:remote`], note: null };
}

/** The mismatch sentence. */
const mismatchText = (t, { desktop, server, required }) => t('compatMismatch', { desktop, server, required });

/**
 * The one window of About and the version notice (t: the shell's translate):
 * the app's name, the versions (desktop app, connected server, required
 * desktop app, and whether they match), then either the description and
 * copyright with OK, or the update steps for this computer with Copy
 * Commands, Open Update Guide, Later and Ignore This Version.
 *   state: { desktop, server, required, status } (versions.js; status 'known' when the server answered)
 * Returns { title, message, detail, buttons, actions, defaultId, cancelId, commands, mismatch, onePaste, releaseUrl }
 * where actions[i] names what buttons[i] does: ok | copy | guide | release | later | ignore.
 * On macOS, when the commands install the app (Remote's download, Local's
 * build), they quit and reopen it themselves (onePaste): the text says one
 * paste does it all. The download also gets Open Release Page (releaseUrl)
 * in place of Open Update Guide, and the line for a browser download.
 */
function appDialog(t, { edition, platform, arch = null, checkout = null, appName = 'WebAiTeX', desktop, server = null, required = null, status = 'known' }) {
  const { aboutLines } = require('./versions');
  const lines = aboutLines(t, { desktop, server, status });
  const known = status === 'known';
  const mismatch = known && !matches({ desktop, required });
  if (known) lines.push(t('compatRequired', { version: required || '—' }), mismatch ? mismatchText(t, { desktop, server, required: required || '—' }) : t('compatMatch'));
  if (!mismatch) {
    const tail = t('aboutDetail', { version: desktop }).split('\n').slice(1);
    return { title: t('about', { app: appName }), message: appName, detail: [...lines, '', ...tail].join('\n'), buttons: [t('ok')], actions: ['ok'], defaultId: 0, cancelId: 0, commands: null, mismatch: false };
  }
  const steps = updateSteps({ edition, platform, arch, server, required, checkout });
  const commands = steps.commands.join('\n');
  const lead = steps.download ? 'compatDownload' : (edition === 'local' ? 'compatBuildLocal' : 'compatBuild');
  const onePaste = platform === 'darwin' && (steps.download || edition === 'local');
  // Local's commands install the app too (not on Windows, which builds from its own clone).
  const after = steps.download || (edition === 'local' && platform !== 'win32') ? 'compatReopen' : 'compatInstall6D';
  const detail = [
    ...lines,
    '',
    t(lead, { server, required }),
    ...(onePaste ? [t('compatOnePaste')] : [t('compatQuitFirst')]),
    ...(steps.note ? [t(steps.note)] : []),
    commands,
    ...(onePaste ? [] : [t(after)]),
    ...(steps.download ? [t('compatBrowserDownload', { command: macXattrCommand() })] : []),
    '',
    t('compatAgent', { prompt: AGENT_PROMPT }),
  ].join('\n');
  const releaseUrl = steps.download ? releasePage(required || server) : null;
  return {
    title: t('compatMismatchTitle'), message: appName, detail,
    buttons: [t('copyUpdateCommands'), releaseUrl ? t('openReleasePage') : t('openGuide'), t('later'), t('ignoreVersion')],
    actions: ['copy', releaseUrl ? 'release' : 'guide', 'later', 'ignore'],
    defaultId: 0, cancelId: 2, commands, mismatch: true, onePaste, releaseUrl,
  };
}

/**
 * The confirmation after Copy Update Commands: { message, buttons, actions,
 * defaultId, cancelId }; Open Terminal (the default) only when the commands
 * are the one-paste macOS ones.
 */
function copiedDialog(t, { onePaste }) {
  return onePaste
    ? { message: t('updateCopied'), buttons: [t('openTerminal'), t('ok')], actions: ['terminal', 'ok'], defaultId: 0, cancelId: 1 }
    : { message: t('updateCopied'), buttons: [t('ok')], actions: ['ok'], defaultId: 0, cancelId: 0 };
}

module.exports = { matches, updateSteps, appDialog, copiedDialog, GUIDE_URL, AGENT_PROMPT };
