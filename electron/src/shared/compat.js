// Whether this desktop app matches a server, and how to fix it (pure). Each
// server requires exactly one desktop version: electron/package.json's
// version in its own release (`desktopVersion` in GET /api/auth, before
// sign-in). The installed app must be that version; nothing else is
// compared. Each server is checked on its own, so the notice names the
// server it is about. Only updates are asked for, never an older app:
//   - a server run with the app: its server update command (a server
//     command, in a terminal; PowerShell through WSL on Windows), and when
//     the app is older than the server requires, Download as below; Update
//     Guide… opens the setup guide on its This computer tab;
//   - a server not run with the app, when the app is newer than it requires:
//     the server is the old one and needs updating, on the server: Update
//     Guide… opens the setup guide (the VPS tab for Another server);
//   - a server not run with the app, when the app is older: Download opens
//     the required version's file for this computer in the browser, with a
//     few words of what to do with it; no commands (releasefiles.js).
// Nothing here runs an update.
'use strict';

const { platformOf, downloadUrl, serverUpdateLines, releasePage, AGENT_PROMPT } = require('./releasefiles');
const { compareVersions } = require('./versions');


/** The one comparison: the installed desktop version is the server's required one. */
const matches = ({ desktop, required }) => !!required && desktop === required;

/** What to do with the downloaded file, per platform (the message keys; releasefiles.js HOWTO_EN in English). */
const HOWTO = { darwin: 'downloadMac', win32: 'downloadWin', linux: 'downloadLinux' };

/**
 * What a mismatch offers: { shell, lines, download, noBuild, releaseUrl }. lines: the
 * server's update command (a server the app runs), else null. download: the
 * URL of the required version's file for this computer, or null (none built
 * for it: noBuild, or the app is not the older one).
 */
function updateSteps({ platform, arch, run = false, checkout = null, desktop = null, server = null, required = null }) {
  const version = required || server;
  const build = platformOf({ platform, arch });
  const older = !run || !required || compareVersions(desktop, required) !== 1;
  const download = build && version && older ? downloadUrl(version, build.key) : null;
  const r = run ? serverUpdateLines({ platform, checkout }) : null;
  return { shell: r ? r.shell : null, lines: r ? r.lines : null, download, noBuild: older && !build, releaseUrl: releasePage(run && !download ? null : version) };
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
 * description with OK, or what to update (see above) with its buttons.
 *   state: { desktop, server, required, status, address } (versions.js, plus the server's shown address)
 *   run, checkout: the server is run with the app, from that checkout
 *   kind: the server's ('local': This computer, 'remote': Another server)
 * Returns { title, message, detail, buttons, actions, defaultId, cancelId, commands, mismatch, shell, releaseUrl, downloadUrl, guide }
 * where actions[i] names what buttons[i] does: ok | copy | download | guide | release | later | ignore | server
 * (About Current Server: `about`, the About window, with a server whose version is known), and
 * guide is the setup guide's tab Update Guide… opens ('local' or 'vps'), or null.
 */
function appDialog(t, { platform, arch = null, run = false, checkout = null, kind = 'remote', appName = 'WebAiTeX', desktop, server = null, required = null, status = 'known', address = null, latest = null, configDir = null, about = false }) {
  const lines = aboutLines(t, { desktop, server, status, address });
  const known = status === 'known';
  const mismatch = known && !matches({ desktop, required });
  if (known) lines.push(t('compatRequired', { version: required || '—' }), mismatch ? t('compatMismatch', { desktop, server, required: required || '—', address }) : t('compatMatch'));
  if (!mismatch) {
    const tail = t('aboutDetail', { version: desktop }).split('\n').slice(1);
    // About (0.4.0 §3): the server's configuration directory and the latest version on GitHub (as the server last saw it).
    const extra = [];
    if (known && configDir) extra.push(t('aboutConfigDir', { dir: configDir }));
    const fresh = known && latest && latest.newer;
    if (known && latest) extra.push(fresh ? t('aboutLatestNew', { version: latest.version }) : t('aboutLatestCurrent'));
    const tab = kind === 'local' ? 'local' : 'vps';
    // About Desktop App (update24): About Current Server opens Settings → About Server in the window it came from.
    const toServer = about && known;
    return {
      title: t('about', { app: appName }), message: appName, detail: [...lines, ...extra, '', ...tail].join('\n'),
      // Check for Updates Now (update28): with a server connected, asks GitHub at once and checks the required version again.
      buttons: [t('ok'), ...(fresh ? [t('releaseNotes'), t('updateGuide')] : []), ...(toServer ? [t('aboutCurrentServer')] : []), ...(toServer ? [t('checkUpdatesNow')] : [])],
      actions: ['ok', ...(fresh ? ['release', 'guide'] : []), ...(toServer ? ['server'] : []), ...(toServer ? ['check'] : [])],
      defaultId: 0, cancelId: 0, commands: null, mismatch: false, guide: fresh ? tab : null, releaseUrl: fresh ? latest.url : null,
    };
  }
  const tab = kind === 'local' ? 'local' : 'vps';
  // The app is newer than the server requires: the server is the old one (never go back to an older app).
  const serverOld = !run && !!required && compareVersions(desktop, required) === 1;
  if (serverOld) {
    const detail = [...lines, '', t('compatServerOld', { address })].join('\n');
    const actions = ['guide', 'later', 'ignore'];
    return {
      title: t('compatMismatchTitle'), message: appName, detail, buttons: [t('updateGuide'), t('later'), t('ignoreVersion')], actions,
      defaultId: 0, cancelId: actions.indexOf('later'), commands: null, mismatch: true, shell: null, releaseUrl: null, guide: tab,
    };
  }
  const steps = updateSteps({ platform, arch, run, checkout, desktop, server, required });
  const commands = steps.lines ? steps.lines.join('\n') : null;
  const detail = [
    ...lines,
    '',
    ...(run ? [t('compatRunUpdate', { address, checkout: checkout || '~/.local/share/webaitex' }), t(steps.shell === 'powershell' ? 'compatOnePastePowerShell' : 'compatOnePaste'), commands] : []),
    ...(steps.download ? [...(run ? [''] : []), t('compatDownload', { required: required || server, address }), t(HOWTO[platform])] : []),
    ...(steps.noBuild ? [t('compatNoBuild')] : []),
  ].join('\n');
  const buttons = [...(commands ? [t('copyUpdateCommands')] : []), ...(steps.download ? [t('download')] : []), ...(run ? [t('updateGuide')] : []), t('openReleasePage'), t('later'), t('ignoreVersion')];
  const actions = [...(commands ? ['copy'] : []), ...(steps.download ? ['download'] : []), ...(run ? ['guide'] : []), 'release', 'later', 'ignore'];
  return {
    title: t('compatMismatchTitle'), message: appName, detail, buttons, actions,
    defaultId: 0, cancelId: actions.indexOf('later'), commands, mismatch: true, shell: steps.shell, releaseUrl: steps.releaseUrl, downloadUrl: steps.download, guide: run ? 'local' : null,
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

module.exports = { matches, updateSteps, aboutLines, appDialog, copiedDialog, AGENT_PROMPT, HOWTO };
