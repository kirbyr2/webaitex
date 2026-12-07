// The desktop app GitHub builds at release (.github/workflows/desktop.yml):
// Electron Remote for Apple Silicon Macs, attached to the GitHub Release of
// the tag as WebAiTeX-Remote-<version>-mac-arm64.zip. Electron Local is built
// on the computer from the checkout that runs its server (a downloaded Local
// would still need that checkout updated, so GitHub doesn't build it). The
// workflow (and the install section of its release notes), the update dialog
// (compat.js) and the docs use these names;
// electron/test/releasefiles.test.js checks that they agree. Other platforms
// and Intel Macs build Remote from source too.
'use strict';

const REPO = 'kirbyr2/webaitex';
/** The app bundle the zip contains. */
const REMOTE_APP = 'WebAiTeX Remote';
/** Electron Local's app bundle (built from its checkout, never downloaded). */
const LOCAL_APP = 'WebAiTeX';

/** WebAiTeX-Remote-<version>-mac-arm64.zip */
const macZipName = (version) => `WebAiTeX-Remote-${version}-mac-arm64.zip`;
const releaseBase = (version) => `https://github.com/${REPO}/releases/download/v${version}`;
/** The GitHub Release page of a desktop version (Open Release Page). */
const releasePage = (version) => `https://github.com/${REPO}/releases/tag/v${version}`;

/**
 * macOS: the first line of the update commands quits the app and waits until
 * its main process has exited (pgrep's "[W]" keeps the line from matching
 * itself); the last one opens the new copy. One paste in Terminal then quits,
 * updates and reopens the app.
 */
const macQuitLine = (app) => {
  const running = `pgrep -qf '[${app[0]}]${app.slice(1)}.app/Contents/MacOS/'`;
  return `${running} && osascript -e 'quit app "${app}"'; while ${running}; do sleep 1; done`;
};
const macOpenLine = (app) => `open ~/Applications/"${app}.app"`;
/** Run after a browser download (it adds the quarantine attribute; curl doesn't). */
const macXattrCommand = (app = REMOTE_APP) => `xattr -cr ~/Applications/"${app}.app"`;

/** Whether this computer gets the downloaded Remote app (an Apple Silicon Mac). */
const downloadsApp = ({ platform, arch }) => platform === 'darwin' && arch === 'arm64';

/**
 * Shell lines that download and install Electron Remote of a desktop version
 * into ~/Applications, replacing the old copy (the settings folder is kept).
 * curl adds no quarantine attribute, so the ad-hoc signed app opens without a
 * Gatekeeper prompt. version: a version, or a shell expression such as "$(…)".
 */
function macInstallLines(version) {
  const zip = 'WebAiTeX-Remote-$v-mac-arm64.zip';
  return [
    macQuitLine(REMOTE_APP),
    `v=${version}; base=https://github.com/${REPO}/releases/download/v$v`,
    'tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications',
    `curl -fLO "$base/${zip}" && rm -rf ~/Applications/"${REMOTE_APP}.app" && ditto -x -k "${zip}" ~/Applications`,
    macOpenLine(REMOTE_APP),
  ];
}

/**
 * Electron Local, on every platform: update the checkout that runs its server
 * (git pull, scripts/install.sh), build the app from it, then install it
 * (INSTALL_AGENT.md 6D). macOS: ditto into ~/Applications (keeps the ad-hoc
 * signature); Linux: the built folder replaces ~/.local/share/webaitex-desktop/app.
 * Windows builds from its Windows-side clone (compat.js adds the note).
 */
function localBuildLines({ checkout = null, platform }) {
  const dir = checkout || '<checkout>';
  if (platform === 'win32') return [`cd ${dir} && cd electron && npm ci && npm run package:local`];
  const lines = [
    `cd ${dir} && git pull --ff-only && scripts/install.sh`,
    'cd electron && npm ci && npm run package:local',
  ];
  if (platform === 'darwin') {
    lines.unshift(macQuitLine(LOCAL_APP));
    lines.push(`rm -rf ~/Applications/"${LOCAL_APP}.app" && mkdir -p ~/Applications && ditto "out/${LOCAL_APP}-darwin-$(node -p process.arch)/${LOCAL_APP}.app" ~/Applications/"${LOCAL_APP}.app"`);
    lines.push(macOpenLine(LOCAL_APP));
  } else {
    lines.push(`rm -rf ~/.local/share/webaitex-desktop/app && mkdir -p ~/.local/share/webaitex-desktop && cp -a "out/${LOCAL_APP}-linux-$(node -p process.arch)" ~/.local/share/webaitex-desktop/app`);
  }
  return lines;
}

/** The heading of the install section the workflow adds to a desktop release's notes. */
const NOTES_HEADING = '## Install on an Apple Silicon Mac (Electron Remote)';

/** That section (Markdown): the same commands as Copy Update Commands, for this version. */
function releaseNotesSection(version) {
  return [
    NOTES_HEADING,
    '',
    `Run in Terminal (it quits ${REMOTE_APP}, updates it and opens it again):`,
    '',
    ...macInstallLines(version).map((l) => `    ${l}`),
    '',
    `Downloaded with a browser instead: unzip, move "${REMOTE_APP}.app" to ~/Applications,`,
    `then run ${macXattrCommand()} before opening it.`,
    '',
    'Electron Local and other platforms: build from source (INSTALL_AGENT.md).',
    '',
  ].join('\n');
}

module.exports = {
  REPO, REMOTE_APP, LOCAL_APP, macZipName, releaseBase, releasePage, downloadsApp,
  macQuitLine, macOpenLine, macXattrCommand, macInstallLines, localBuildLines, NOTES_HEADING, releaseNotesSection,
};
