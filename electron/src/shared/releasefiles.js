// The desktop apps GitHub builds at release (.github/workflows/desktop.yml):
// Electron Local and Electron Remote for Apple Silicon Macs, attached to the
// GitHub Release of the tag as zips. The workflow, the update dialog
// (compat.js) and the docs use these names; electron/test/releasefiles.test.js
// checks that they agree. Other platforms and Intel Macs build from source.
'use strict';

const REPO = 'kirbyr2/webaitex';
const EDITION_NAMES = { local: 'Local', remote: 'Remote' };
/** The app bundle each zip contains. */
const APP_NAMES = { local: 'WebAiTeX', remote: 'WebAiTeX Remote' };

/** WebAiTeX-Local-<version>-mac-arm64.zip */
const macZipName = (edition, version) => `WebAiTeX-${EDITION_NAMES[edition]}-${version}-mac-arm64.zip`;
const releaseBase = (version) => `https://github.com/${REPO}/releases/download/v${version}`;

/** Whether this computer gets the downloaded app (an Apple Silicon Mac). */
const downloadsApp = ({ platform, arch }) => platform === 'darwin' && arch === 'arm64';

/**
 * Shell lines that download and install the apps (editions: 'local' and/or
 * 'remote') of a desktop version into ~/Applications, replacing the old copy
 * (the settings folders are kept). curl adds no quarantine attribute, so the
 * ad-hoc signed app opens without a Gatekeeper prompt. version: a version, or
 * a shell expression such as "$(…)".
 */
function macInstallLines(editions, version) {
  const lines = [
    `v=${version}; base=https://github.com/${REPO}/releases/download/v$v`,
    'tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications',
  ];
  for (const ed of editions) {
    const zip = `WebAiTeX-${EDITION_NAMES[ed]}-$v-mac-arm64.zip`;
    lines.push(`curl -fLO "$base/${zip}" && rm -rf ~/Applications/"${APP_NAMES[ed]}.app" && ditto -x -k "${zip}" ~/Applications`);
  }
  return lines;
}

/**
 * Electron Local runs the server from the Mac's checkout: update it (and its
 * web build) first, then download the desktop version it requires.
 */
function macLocalUpdateLines(checkout) {
  return [
    `cd ${checkout || '~/.local/share/webaitex'} && git pull --ff-only && scripts/install.sh`,
    ...macInstallLines(['local'], '$(node -p "require(\'./electron/package.json\').version")'),
  ];
}

module.exports = { REPO, APP_NAMES, macZipName, releaseBase, downloadsApp, macInstallLines, macLocalUpdateLines };
