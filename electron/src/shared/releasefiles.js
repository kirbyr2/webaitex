// The desktop app GitHub builds at a release (.github/workflows/desktop.yml),
// one file per platform and architecture, attached to the GitHub Release of the tag:
//   WebAiTeX-<v>-mac-arm64.zip           ~/Applications/WebAiTeX.app
//   WebAiTeX-<v>-mac-x64.zip             ~/Applications/WebAiTeX.app
//   WebAiTeX-<v>-win-x64-setup.exe       %LOCALAPPDATA%\Programs\WebAiTeX by default (the installer; the folder can be changed)
//   WebAiTeX-<v>-win-arm64-setup.exe     the same
//   WebAiTeX-<v>-linux-x86_64.tar.gz     ~/.local/share/webaitex-desktop/app, plus a .desktop launcher
//   WebAiTeX-<v>-linux-aarch64.tar.gz    ~/.local/share/webaitex-desktop/app
// A file's architecture is named in the platform's own words (its label:
// uname -m's x86_64 / aarch64 on Linux, x64 / arm64 on Windows and macOS);
// Node's arch (x64 / arm64) stays what the code, the workflow's matrix and
// the choice of file (machineArch) use. Only fileName and linuxFolder make
// names from a label. The workflow, its release notes' Install section, the
// version notice's update commands (compat.js) and the install guides use
// these names and lines; electron/test/releasefiles.test.js checks that they agree.
'use strict';

const { APP_NAME, EXECUTABLE } = require('./identity');

const REPO = 'kirbyr2/webaitex';
const OS = { darwin: 'mac', win32: 'win', linux: 'linux' };
/** The platforms GitHub builds, in the order of the release notes; key: <os>-<label>. */
const PLATFORMS = [
  { platform: 'darwin', arch: 'arm64', label: 'arm64', title: 'macOS (Apple Silicon)' },
  { platform: 'darwin', arch: 'x64', label: 'x64', title: 'macOS (Intel)' },
  { platform: 'win32', arch: 'x64', label: 'x64', title: 'Windows (x64)' },
  { platform: 'win32', arch: 'arm64', label: 'arm64', title: 'Windows (arm64)' },
  { platform: 'linux', arch: 'x64', label: 'x86_64', title: 'Linux (x86_64)' },
  { platform: 'linux', arch: 'arm64', label: 'aarch64', title: 'Linux (aarch64)' },
].map((p) => ({ key: `${OS[p.platform]}-${p.label}`, ...p }));
const SUFFIX = { darwin: '.zip', win32: '-setup.exe', linux: '.tar.gz' };

/** The build for a platform and Node arch: one of PLATFORMS, or null (none is built for it). */
const platformOf = ({ platform, arch }) => PLATFORMS.find((p) => p.platform === platform && p.arch === arch) || null;
const byKey = (key) => {
  const p = PLATFORMS.find((x) => x.key === key);
  if (!p) throw new Error(`no build for ${key}`);
  return p;
};
/** WebAiTeX-<version>-<key><suffix>, e.g. WebAiTeX-0.3.1-linux-aarch64.tar.gz. */
function fileName(version, key) {
  const p = byKey(key);
  return `${APP_NAME}-${version}-${p.key}${SUFFIX[p.platform]}`;
}
/** The top folder of a Linux tarball, named like its file: WebAiTeX-linux-x86_64 or WebAiTeX-linux-aarch64. */
const linuxFolder = (key) => `${APP_NAME}-${byKey(key).key}`;

/**
 * The machine's architecture, for choosing the file to install: arm64 when
 * the app runs as arm64 or as an x64 app translated on arm64 hardware
 * (Rosetta on a Mac, emulation on Windows on Arm: Electron's
 * app.runningUnderARM64Translation), else x64. So the next update moves an
 * x64 app on arm64 hardware to the native build.
 */
const machineArch = ({ arch, translated = false }) => (arch === 'arm64' || translated ? 'arm64' : 'x64');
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
// The installer's default folder; the user may choose another, which the
// installer records as InstallLocation in its uninstall entry (scripts/installer.nsh).
const WIN_DEFAULT_DIR = `$env:LOCALAPPDATA\\Programs\\${APP_NAME}`;
const WIN_UNINSTALL_KEYS = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*';
const winQuitLine = () => `Stop-Process -Name ${EXECUTABLE} -ErrorAction SilentlyContinue; Wait-Process -Name ${EXECUTABLE} -ErrorAction SilentlyContinue`;
/** $d = the installed folder, from the registry (the default when not found). */
const winLocationLine = () => `$d = (Get-ItemProperty '${WIN_UNINSTALL_KEYS}' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq '${APP_NAME}' | Select-Object -First 1).InstallLocation; if (-not $d) { $d = "${WIN_DEFAULT_DIR}" }`;
/** A PowerShell string literal (single quotes: nothing in it is expanded). */
const psQuote = (s) => `'${String(s).replace(/'/g, "''")}'`;

/**
 * The lines that quit the app, download and install a version for this
 * platform and open it again: { shell: 'sh' | 'powershell', lines }, or null
 * when nothing is built for it. version: a version; with versionSet the lines
 * before have set $v already. exe (Windows): the running app's executable
 * (process.execPath), which a silent install updates in place; without it
 * (docs, release notes) the lines find the installed folder in the registry.
 */
function installLines({ platform, arch, version = null, versionSet = false, exe = null }) {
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
        `curl -fLO "$base/${file}" && tar -xzf "${file}" && rm -rf ${LINUX_DIR}/app && mv ${linuxFolder(p.key)} ${LINUX_DIR}/app`,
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
      ...(exe ? [`Start-Process ${psQuote(exe)}`] : [winLocationLine(), `Start-Process (Join-Path $d '${EXECUTABLE}.exe')`]),
    ],
  };
}

/**
 * A server the app runs: quit the app, update its checkout, read the desktop
 * version that checkout now requires, then install that app and open it.
 * checkout: as saved (~/… allowed; inside WSL on Windows).
 */
function runUpdateLines({ platform, arch, checkout, exe = null }) {
  const dir = checkout || '~/.local/share/webaitex';
  const install = installLines({ platform, arch, versionSet: true, exe });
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

/** How to tell which file you need, in the release notes (macOS's titles say it already). */
const WHICH_EN = {
  darwin: null,
  win32: 'Which one: Settings → System → About → System type ("x64-based processor" or "ARM-based processor").',
  linux: 'Which one: `uname -m` prints `x86_64` or `aarch64`.',
};

/** The heading of the install section the workflow adds to a release's notes (once). */
const NOTES_HEADING = '## Install the desktop app';

/** That section (Markdown): one block per platform, with the same lines as Copy Update Commands there. */
function releaseNotesSection(version) {
  const out = [NOTES_HEADING, '', `Each block quits ${APP_NAME}, installs this version and opens it again.`, ''];
  for (const p of PLATFORMS) {
    const { shell, lines } = installLines({ platform: p.platform, arch: p.arch, version });
    out.push(`### ${p.title}`, '');
    if (WHICH_EN[p.platform]) out.push(WHICH_EN[p.platform], '');
    out.push(`\`${fileName(version, p.key)}\`, in ${shell === 'powershell' ? 'PowerShell' : 'a terminal'}:`, '', `\`\`\`${shell === 'powershell' ? 'powershell' : 'sh'}`, ...lines, '```', '');
    if (UNSIGNED_EN[p.platform]) out.push(UNSIGNED_EN[p.platform], '');
  }
  return out.join('\n');
}

module.exports = {
  REPO, PLATFORMS, platformOf, fileName, linuxFolder, machineArch, releaseBase, releasePage, installLines, runUpdateLines, unsignedNote, UNSIGNED_EN, WHICH_EN,
  macQuitLine, macXattrCommand, NOTES_HEADING, releaseNotesSection, LINUX_DIR, WIN_DEFAULT_DIR, winLocationLine, psQuote,
};
