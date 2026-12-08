// Whether this desktop app matches a server, and how to fix it (pure). Each
// server requires exactly one desktop version: electron/package.json's
// version in its own release (`desktopVersion` in GET /api/auth, before
// sign-in). The installed app must be that version; nothing else is
// compared. Each server is checked on its own, so the notice names the
// server it is about. The fix, one paste in a terminal (PowerShell on
// Windows) that quits the app, installs and reopens it:
//   - a server not run with the app: install the required version for this
//     platform (releasefiles.js);
//   - a server run with the app: update its checkout to the latest release,
//     read the desktop version it now requires, and install that.
// Nothing here runs an update.
'use strict';

const { installLines, runUpdateLines, releasePage, unsignedNote } = require('./releasefiles');

const AGENT_PROMPT = 'Update WebAiTeX following INSTALL_AGENT.md section 9';

/** The one comparison: the installed desktop version is the server's required one. */
const matches = ({ desktop, required }) => !!required && desktop === required;

/**
 * The update commands for a server: { shell, lines, releaseUrl } (lines null
 * when nothing is built for this platform: only the release page helps).
 */
function updateSteps({ platform, arch, run = false, checkout = null, server, required = null }) {
  if (run) {
    const r = runUpdateLines({ platform, arch, checkout });
    return { shell: r ? r.shell : null, lines: r ? r.lines : null, releaseUrl: releasePage(null) };
  }
  const r = installLines({ platform, arch, version: required || server });
  return { shell: r ? r.shell : null, lines: r ? r.lines : null, releaseUrl: releasePage(required || server) };
}

/** The two labeled lines of About: the desktop app and the window's server. */
function aboutLines(t, s) {
  const address = s.address || '—';
  const server = s.status === 'known' ? t('aboutServer', { address, version: s.server })
    : s.status === 'checking' ? t('aboutServerChecking', { address })
      : s.status === 'unavailable' ? t('aboutServerUnavailable', { address })
        : t('aboutServerNone');
  return [t('aboutDesktop', { version: s.desktop }), server];
}

/**
 * The one window of About and the version notice for one server (t: the
 * shell's translate): the app's name, the versions, then either the
 * description with OK, or the update for this computer with Copy Update
 * Commands, Open Release Page, Later and Ignore This Version.
 *   state: { desktop, server, required, status, address } (versions.js, plus the server's shown address)
 *   run, checkout: the server is run with the app, from that checkout
 * Returns { title, message, detail, buttons, actions, defaultId, cancelId, commands, mismatch, shell, releaseUrl }
 * where actions[i] names what buttons[i] does: ok | copy | release | later | ignore.
 */
function appDialog(t, { platform, arch = null, run = false, checkout = null, appName = 'WebAiTeX', desktop, server = null, required = null, status = 'known', address = null }) {
  const lines = aboutLines(t, { desktop, server, status, address });
  const known = status === 'known';
  const mismatch = known && !matches({ desktop, required });
  if (known) lines.push(t('compatRequired', { version: required || '—' }), mismatch ? t('compatMismatch', { desktop, server, required: required || '—', address }) : t('compatMatch'));
  if (!mismatch) {
    const tail = t('aboutDetail', { version: desktop }).split('\n').slice(1);
    return { title: t('about', { app: appName }), message: appName, detail: [...lines, '', ...tail].join('\n'), buttons: [t('ok')], actions: ['ok'], defaultId: 0, cancelId: 0, commands: null, mismatch: false };
  }
  const steps = updateSteps({ platform, arch, run, checkout, server, required });
  const commands = steps.lines ? steps.lines.join('\n') : null;
  const note = unsignedNote(platform);
  const detail = [
    ...lines,
    '',
    run ? t('compatRunUpdate', { address, checkout: checkout || '~/.local/share/webaitex' }) : t('compatDownload', { required, address }),
    ...(commands ? [t(steps.shell === 'powershell' ? 'compatOnePastePowerShell' : 'compatOnePaste'), commands] : [t('compatNoBuild')]),
    ...(commands && !run && note ? [t(note.key, note.vars)] : []),
    '',
    t('compatAgent', { prompt: AGENT_PROMPT }),
  ].join('\n');
  const buttons = [...(commands ? [t('copyUpdateCommands')] : []), t('openReleasePage'), t('later'), t('ignoreVersion')];
  const actions = [...(commands ? ['copy'] : []), 'release', 'later', 'ignore'];
  return {
    title: t('compatMismatchTitle'), message: appName, detail, buttons, actions,
    defaultId: 0, cancelId: actions.indexOf('later'), commands, mismatch: true, shell: steps.shell, releaseUrl: steps.releaseUrl,
  };
}

/**
 * The confirmation after Copy Update Commands: { message, buttons, actions,
 * defaultId, cancelId }; Open Terminal (the default) on macOS.
 */
function copiedDialog(t, { platform }) {
  const message = t(platform === 'win32' ? 'updateCopiedPowerShell' : 'updateCopied');
  return platform === 'darwin'
    ? { message, buttons: [t('openTerminal'), t('ok')], actions: ['terminal', 'ok'], defaultId: 0, cancelId: 1 }
    : { message, buttons: [t('ok')], actions: ['ok'], defaultId: 0, cancelId: 0 };
}

module.exports = { matches, updateSteps, aboutLines, appDialog, copiedDialog, AGENT_PROMPT };
