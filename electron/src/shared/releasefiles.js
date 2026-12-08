// The desktop app GitHub builds at a release (.github/workflows/desktop.yml),
// one file per platform, attached to the GitHub Release of the tag:
//   WebAiTeX-<v>-mac-arm64.zip       ~/Applications/WebAiTeX.app
//   WebAiTeX-<v>-mac-x64.zip         ~/Applications/WebAiTeX.app
//   WebAiTeX-<v>-win-x64-setup.exe   %LOCALAPPDATA%\Programs\WebAiTeX (the installer)
//   WebAiTeX-<v>-linux-x64.tar.gz    ~/.local/share/webaitex-desktop/app, plus a .desktop launcher
// The workflow, its release notes' Install section, the version notice's
// update commands (compat.js) and the install guides use these names and
// lines; electron/test/releasefiles.test.js checks that they agree.
'use strict';

const { APP_NAME, EXECUTABLE } = require('./identity');

const REPO = 'kirbyr2/webaitex';
/** The platforms GitHub builds, in the order of the release notes. */
const PLATFORMS = [
  { key: 'mac-arm64', platform: 'darwin', arch: 'arm64', title: 'macOS (Apple Silicon)' },
  { key: 'mac-x64', platform: 'darwin', arch: 'x64', title: 'macOS (Intel)' },
  { key: 'win-x64', platform: 'win32', arch: 'x64', title: 'Windows (x64)' },
  { key: 'linux-x64', platform: 'linux', arch: 'x64', title: 'Linux (x64)' },
];
const SUFFIX = { darwin: '.zip', win32: '-setup.exe', linux: '.tar.gz' };

/** The build of this computer: one of PLATFORMS, or null (none is built for it). */
const platformOf = ({ platform, arch }) => PLATFORMS.find((p) => p.platform === platform && p.arch === arch) || null;
/** WebAiTeX-<version>-<key><suffix>, e.g. WebAiTeX-0.3.0-win-x64-setup.exe. */
function fileName(version, key) {
  const p = PLATFORMS.find((x) => x.key === key);
  if (!p) throw new Error(`no build for ${key}`);
  return `${APP_NAME}-${version}-${p.key}${SUFFIX[p.platform]}`;
}
const releaseBase = (version) => `https://github.com/${REPO}/releases/download/v${version}`;
/** The GitHub Release page of a version (Open Release Page), or the latest release. */
const releasePage = (version = null) => (version ? `https://github.com/${REPO}/releases/tag/v${version}` : `https://github.com/${REPO}/releases/latest`);

// ---- macOS
const MAC_APP = `~/Applications/"${APP_NAME}.app"`;
/** Quit the app and wait until its main process has exited (pgrep's "[W]" keeps the line from matching itself). */
const macQuitLine = () => {
  const running = `pgrep -qf '[${APP_NAME[0]}]${APP_NAME.slice(1)}.app/Contents/MacOS/'`;
  return `${running} && osascript -e 'quit app "${APP_NAME}"'; while ${running}; do sleep 1; done`;
};
/** Run after a browser download (it adds the quarantine attribute; curl doesn't). */
const macXattrCommand = () => `xattr -cr ${MAC_APP}`;

// ---- Linux
const LINUX_DIR = '~/.local/share/webaitex-desktop';
const LINUX_LAUNCHER = `~/.local/share/applications/${EXECUTABLE}.desktop`;
const linuxQuitLine = () => `pkill -x ${EXECUTABLE}; while pgrep -x ${EXECUTABLE} >/dev/null; do sleep 1; done`;

// ---- Windows (PowerShell)
const WIN_DIR = `$env:LOCALAPPDATA\\Programs\\${APP_NAME}`;
const winQuitLine = () => `Stop-Process -Name ${EXECUTABLE} -ErrorAction SilentlyContinue; Wait-Process -Name ${EXECUTABLE} -ErrorAction SilentlyContinue`;

/**
 * The lines that quit the app, download and install a version for this
 * platform and open it again: { shell: 'sh' | 'powershell', lines }, or null
 * when nothing is built for it. version: a version; with versionSet the lines
 * before have set $v already.
 */
function installLines({ platform, arch, version = null, versionSet = false }) {
  const p = platformOf({ platform, arch });
  if (!p) return null;
  const file = fileName('$v', p.key);
  if (p.platform === 'darwin') {
    return {
      shell: 'sh',
      lines: [
        macQuitLine(),
        `${versionSet ? '' : `v=${version}; `}base=https://github.com/${REPO}/releases/download/v$v`,
        'tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications',
        `curl -fLO "$base/${file}" && rm -rf ${MAC_APP} && ditto -x -k "${file}" ~/Applications`,
        `open ${MAC_APP}`,
      ],
    };
  }
  if (p.platform === 'linux') {
    const app = '"$HOME/.local/share/webaitex-desktop/app';
    return {
      shell: 'sh',
      lines: [
        linuxQuitLine(),
        `${versionSet ? '' : `v=${version}; `}base=https://github.com/${REPO}/releases/download/v$v`,
        `tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ${LINUX_DIR} ~/.local/share/applications`,
        `curl -fLO "$base/${file}" && tar -xzf "${file}" && rm -rf ${LINUX_DIR}/app && mv ${APP_NAME}-linux-x64 ${LINUX_DIR}/app`,
        `printf '[Desktop Entry]\\nType=Application\\nName=${APP_NAME}\\nExec=%s %%U\\nIcon=%s\\nMimeType=x-scheme-handler/webaitex;application/x-webaitex-entry;\\nCategories=Office;\\n' ${app}/${EXECUTABLE}" ${app}/icon.png" > ${LINUX_LAUNCHER}`,
        `nohup ${app}/${EXECUTABLE}" >/dev/null 2>&1 &`,
      ],
    };
  }
  const wfile = fileName('$v', p.key);
  return {
    shell: 'powershell',
    lines: [
      winQuitLine(),
      `${versionSet ? '' : `$v = '${version}'; `}$f = Join-Path $env:TEMP "${wfile}"`,
      `Invoke-WebRequest "https://github.com/${REPO}/releases/download/v$v/${wfile}" -OutFile $f`,
      'Start-Process $f -ArgumentList \'/S\' -Wait; Remove-Item $f',
      `Start-Process "${WIN_DIR}\\${EXECUTABLE}.exe"`,
    ],
  };
}

/**
 * A server the app runs: quit the app, update its checkout, read the desktop
 * version that checkout now requires, then install that app and open it.
 * checkout: as saved (~/… allowed; inside WSL on Windows).
 */
function runUpdateLines({ platform, arch, checkout }) {
  const dir = checkout || '~/.local/share/webaitex';
  const install = installLines({ platform, arch, versionSet: true });
  if (!install) return null;
  const [quit, ...rest] = install.lines;
  if (install.shell === 'powershell') {
    return {
      shell: 'powershell',
      lines: [
        quit,
        `wsl.exe -e bash -lc 'cd ${dir} && git pull --ff-only && scripts/install.sh'`,
        `$v = ((wsl.exe -e bash -lc 'cat ${dir}/electron/package.json') -join "\`n" | ConvertFrom-Json).version`,
        ...rest,
      ],
    };
  }
  return {
    shell: 'sh',
    lines: [
      quit,
      `cd ${dir} && git pull --ff-only && scripts/install.sh`,
      `v=$(node -p "require('./electron/package.json').version")`,
      ...rest,
    ],
  };
}

/** What to do about the unsigned app after a browser download: a message key and its variables, or null. */
function unsignedNote(platform) {
  if (platform === 'darwin') return { key: 'unsignedMac', vars: { command: macXattrCommand() } };
  if (platform === 'win32') return { key: 'unsignedWin', vars: {} };
  return null;
}
/** The same notes in English, for the release notes. */
const UNSIGNED_EN = {
  darwin: `Downloaded with a browser instead: unzip it, move "${APP_NAME}.app" to ~/Applications, then run \`${macXattrCommand()}\` before opening it.`,
  win32: 'The installer is not signed: when Windows SmartScreen warns about it, choose More info → Run anyway.',
  linux: null,
};

/** The heading of the install section the workflow adds to a release's notes (once). */
const NOTES_HEADING = '## Install the desktop app';

/** That section (Markdown): one block per platform, with the same lines as Copy Update Commands there. */
function releaseNotesSection(version) {
  const out = [NOTES_HEADING, '', `Each block quits ${APP_NAME}, installs this version and opens it again.`, ''];
  for (const p of PLATFORMS) {
    const { shell, lines } = installLines({ platform: p.platform, arch: p.arch, version });
    out.push(`### ${p.title}`, '', `\`${fileName(version, p.key)}\`, in ${shell === 'powershell' ? 'PowerShell' : 'a terminal'}:`, '', `\`\`\`${shell === 'powershell' ? 'powershell' : 'sh'}`, ...lines, '```', '');
    if (UNSIGNED_EN[p.platform]) out.push(UNSIGNED_EN[p.platform], '');
  }
  return out.join('\n');
}

module.exports = {
  REPO, PLATFORMS, platformOf, fileName, releaseBase, releasePage, installLines, runUpdateLines, unsignedNote, UNSIGNED_EN,
  macQuitLine, macXattrCommand, NOTES_HEADING, releaseNotesSection, LINUX_DIR, WIN_DIR,
};
