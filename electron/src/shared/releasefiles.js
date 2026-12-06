// The desktop app GitHub builds at release (.github/workflows/desktop.yml):
// Electron Remote for Apple Silicon Macs, attached to the GitHub Release of
// the tag as WebAiTeX-Remote-<version>-mac-arm64.zip. Electron Local is built
// on the computer from the checkout that runs its server (a downloaded Local
// would still need that checkout updated, so GitHub doesn't build it). The
// workflow, the update dialog (compat.js) and the docs use these names;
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
    `v=${version}; base=https://github.com/${REPO}/releases/download/v$v`,
    'tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications',
    `curl -fLO "$base/${zip}" && rm -rf ~/Applications/"${REMOTE_APP}.app" && ditto -x -k "${zip}" ~/Applications`,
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
    lines.push(`rm -rf ~/Applications/"${LOCAL_APP}.app" && mkdir -p ~/Applications && ditto "out/${LOCAL_APP}-darwin-$(node -p process.arch)/${LOCAL_APP}.app" ~/Applications/"${LOCAL_APP}.app"`);
  } else {
    lines.push(`rm -rf ~/.local/share/webaitex-desktop/app && mkdir -p ~/.local/share/webaitex-desktop && cp -a "out/${LOCAL_APP}-linux-$(node -p process.arch)" ~/.local/share/webaitex-desktop/app`);
  }
  return lines;
}

module.exports = { REPO, REMOTE_APP, LOCAL_APP, macZipName, releaseBase, downloadsApp, macInstallLines, localBuildLines };
