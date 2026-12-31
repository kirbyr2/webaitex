// The desktop app GitHub builds at a release (.github/workflows/desktop.yml),
// one file per platform and architecture, attached to the GitHub Release of the tag:
//   WebAiTeX-<v>-mac-arm64.zip           WebAiTeX.app, moved to Applications by hand
//   WebAiTeX-<v>-mac-x64.zip             the same
//   WebAiTeX-<v>-win-x64-setup.exe       the installer (%LOCALAPPDATA%\Programs\WebAiTeX by default)
//   WebAiTeX-<v>-win-arm64-setup.exe     the same
//   WebAiTeX-<v>-linux-x86_64.tar.gz     a folder, unpacked anywhere (the app writes its own launcher)
//   WebAiTeX-<v>-linux-aarch64.tar.gz    the same
// A file's architecture is named in the platform's own words (its label:
// uname -m's x86_64 / aarch64 on Linux, x64 / arm64 on Windows and macOS);
// Node's arch (x64 / arm64) stays what the code, the workflow's matrix and
// the choice of file (machineArch) use. Only fileName and linuxFolder make
// names from a label. The desktop app is downloaded, never installed by
// commands: the release notes and the version notice (compat.js) give one
// download link per platform and a few words of what to do with the file.
// The only commands are the server's (serverUpdateCommand).
// electron/test/releasefiles.test.js checks that the workflow, the notes and the guides agree.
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

/** The download URL of a version's file for a platform key. */
const downloadUrl = (version, key) => `${releaseBase(version)}/${fileName(version, key)}`;

/** What to do with the downloaded file, in the release notes (the app's notice says the same, translated: compat.js). */
const HOWTO_EN = {
  darwin: `Unzip it, move ${APP_NAME}.app to Applications (or ~/Applications) and open it. The app isn't signed: if macOS refuses to open it, choose Open Anyway in System Settings → Privacy & Security.`,
  win32: 'Run the installer. It isn\'t signed: when Windows SmartScreen warns about it, choose More info → Run anyway.',
  linux: `Unpack the folder anywhere (for example \`~/.local/share/webaitex-desktop/app\`) and start \`${EXECUTABLE}\` in it; the app adds itself to the applications menu.`,
};

/** How to tell which file you need, in the release notes (macOS's titles say it already). */
const WHICH_EN = {
  darwin: null,
  win32: 'Which one: Settings → System → About → System type ("x64-based processor" or "ARM-based processor").',
  linux: 'Which one: `uname -m` prints `x86_64` or `aarch64`.',
};

// ---- The server's own commands (the only commands people type)
const DEFAULT_CHECKOUT = '~/.local/share/webaitex';
/** A folder as one word of a command line, the same in bash, zsh and fish; ~/ stays for the shell to expand. */
const folderWord = (dir) => {
  const [, home, rest] = /^(~\/)?(.*)$/s.exec(String(dir));
  return `${home || ''}${/^[\w./:@%+=-]*$/.test(rest) || (!home && rest === '~') ? rest : `'${rest.replace(/['\\]/g, (c) => `'\\${c}'`)}'`}`;
};
/** Update a server: as a service (--service), or the one the desktop app runs (without). */
const serverUpdateCommand = ({ service = false, dir = DEFAULT_CHECKOUT } = {}) => `cd ${folderWord(dir)} && git pull --ff-only && scripts/install.sh${service ? ' --service' : ''}`;
/**
 * The update command of a server the app runs, for its platform: { shell, lines }
 * (in WSL on Windows, from PowerShell). checkout: as saved (~/… allowed).
 */
function serverUpdateLines({ platform, checkout = null }) {
  const cmd = serverUpdateCommand({ dir: checkout || DEFAULT_CHECKOUT });
  if (platform === 'win32') return { shell: 'powershell', lines: [`wsl.exe -e bash -lc '${cmd.replace(/'/g, "''")}'`] };
  return { shell: 'sh', lines: [cmd] };
}

/** The line to copy for a coding agent that updates a server (the setup guide's Update the Server, the release notes). */
const AGENT_PROMPT = 'Update WebAiTeX following INSTALL_AGENT.md section 9';
const INSTALL_AGENT_UPDATE = `https://github.com/${REPO}/blob/main/INSTALL_AGENT.md#9-update`;

/** The heading of the server section of every release's notes. */
const SERVER_HEADING = '## Update the server';
const README_INSTALL = `https://github.com/${REPO}#installation`;

/** That section (Markdown): both update commands, a prompt for an agent, and where a first install is described. */
function serverNotesSection() {
  return [
    SERVER_HEADING, '',
    'A server installed as a service:', '', '```sh', serverUpdateCommand({ service: true }), '```', '',
    'A server the desktop app runs (This computer):', '', '```sh', serverUpdateCommand(), '```', '',
    'Or copy this prompt to a coding agent on the server:', '', '```text', `${AGENT_PROMPT} (${INSTALL_AGENT_UPDATE})`, '```', '',
    `A first install: see [Installation](${README_INSTALL}) in the README.`, '',
  ].join('\n');
}

/** The heading of the desktop section the workflow adds to the notes of a release that builds the app (once). */
const NOTES_HEADING = '## Desktop app';

/** That section (Markdown): a download link per platform, by title, grouped by system, with the hints. */
function releaseNotesSection(version) {
  const out = [NOTES_HEADING, '', 'Download the file for your computer; nothing to type.', ''];
  for (const platform of ['darwin', 'win32', 'linux']) {
    for (const p of PLATFORMS.filter((x) => x.platform === platform)) out.push(`- [${p.title}](${downloadUrl(version, p.key)})`);
    out.push('');
    if (WHICH_EN[platform]) out.push(WHICH_EN[platform], '');
    out.push(HOWTO_EN[platform], '');
  }
  return out.join('\n');
}

module.exports = {
  REPO, PLATFORMS, platformOf, fileName, linuxFolder, machineArch, releaseBase, releasePage, downloadUrl, HOWTO_EN, WHICH_EN,
  DEFAULT_CHECKOUT, folderWord, AGENT_PROMPT, INSTALL_AGENT_UPDATE, serverUpdateCommand, serverUpdateLines, SERVER_HEADING, serverNotesSection, NOTES_HEADING, releaseNotesSection,
};
