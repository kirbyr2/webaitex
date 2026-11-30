# WebAiTeX installation guide for coding agents

This guide is for a coding agent (Claude Code, Codex or similar) that installs, configures, updates or verifies WebAiTeX on the user's machine. Follow it in order. Human readers can use it too, but the [README](README.md) is the main user documentation.

WebAiTeX is distributed **as source code only**. There are no prebuilt packages, installers or desktop applications, and you must not download any: you build everything on the target machine.

There are two ways to install it:

- **Browser mode.** WebAiTeX runs as a persistent background service (systemd or launchd), and the user opens it in their usual web browser. The user chooses authenticated or local mode.
- **Electron mode (optional).** You build a small desktop wrapper locally, outside the WebAiTeX repository. Opening the app starts the WebAiTeX server, and quitting the app stops it. No background service and no external browser are needed. It uses local mode (no sign-in) by default.

Both options run the same WebAiTeX code from the same checkout, with the same features, including the built-in terminal.

## Ground rules

- Install everything as the ordinary user who will run WebAiTeX. WebAiTeX refuses to run as root, and its scripts never use `sudo`.
- Before you run anything that needs administrator rights (system packages, WSL installation, MacTeX, the Electron sandbox fix on Linux), tell the user what it does and get their consent. If you cannot answer a password prompt, give the user the exact command to run, or ask them to run it with `! <command>` in your session.
- **Never handle credentials.** The user signs in to Claude Code and Codex. Do not read, copy or print tokens, and never put credentials in the WebAiTeX checkout. Proxy URLs may contain passwords: do not echo them back.
- **Do not choose the authentication mode for the user** in browser mode. Ask, and wait for the answer.
- **Keep Electron out of the WebAiTeX repository.** Do not add Electron or any other dependency to the checkout's `package.json`, and do not commit wrapper files to it. Do not change WebAiTeX's branding: use its existing icons as they are.
- Preserve existing state when you reinstall or update: the configuration directory (`~/.config/webaitex/`), the repositories and their `.webaitex-local/` folders, the AI CLIs' own state (`~/.claude*`, `~/.codex`), the desktop wrapper's settings (`~/.config/webaitex-desktop/`), and any local changes in the checkout.
- Reuse tools that are already installed when they meet the requirements. Do not install a second Node.js, TeX distribution or CLI unless the existing one is unusable, and if so, say why.
- At the end, report what you installed, what you changed, what you verified, and anything you could not verify (see [Final report](#11-final-report)).

### Are you running inside WebAiTeX?

If you are running inside WebAiTeX (its Claude Code or Codex panel, or its Terminal), restarting the server or reinstalling the service kills your own process. Quitting the desktop app has the same effect. Check first:

```sh
echo "${WEBAITEX_TERMINAL:-}"                     # 1 inside the WebAiTeX terminal
cat /proc/self/cgroup 2>/dev/null | grep -i webaitex  # Linux/WSL: a webaitex.service cgroup
ps -o command= -p "$PPID"                         # macOS/Linux: look for bin/webaitex.js up the process tree
```

If you are inside WebAiTeX, do not restart or reinstall the service, quit the app, or update the running checkout. Prepare everything else, then give the user the exact commands to run in a separate terminal.

## 1. Choose the configuration with the user

Ask these questions before you install. Give the user the options and what each means; do not answer for them.

**Installation option.**

| | Browser mode | Electron mode |
| --- | --- | --- |
| How it runs | A background service that starts at boot or login and keeps running | Only while the desktop app is open |
| How it is opened | The user's web browser at `http://127.0.0.1:9328` | The WebAiTeX app window |
| Authentication | Authenticated or local: the user chooses | Local by default; authenticated if the user asks |
| Remote access | Possible (authenticated mode, SSH tunnel or HTTPS reverse proxy) | No (it is a desktop app) |
| Platforms | Linux, macOS, Windows through WSL 2 | Linux desktop, macOS, Windows through WSL 2 with WSLg |
| Extra download | None | Electron (about 100 MB, inside the wrapper directory) |

A headless server or VPS has no desktop, so only browser mode applies there.

**Authentication mode** (browser mode: always ask; Electron mode: confirm that local mode is fine).

- **Authenticated mode.** A browser signs in with a one-time code that the user approves in a terminal (`webaitex login <code>`). This is required for access from other devices, and it is the safe choice on a shared machine.
- **Local mode.** There is no sign-in, and only this computer can connect. Anyone who can use a browser on this computer as this user gets the same power as a shell, because the Terminal panel is a real shell. It is not suitable for machines shared with other people, and it never works behind a reverse proxy or port forwarding (WebAiTeX refuses such requests).

The mode can be changed later from the command line without reinstalling or rebuilding (see [section 7](#7-switch-the-authentication-mode)).

**Other choices.**

| Choice | Options | Suggestion to offer |
| --- | --- | --- |
| Port | Default `9328` | Keep the default unless it is in use. |
| AI CLIs | Claude Code, Codex, both, or neither | What the user has subscriptions for. |
| TeX | Existing distribution, TeX Live / MacTeX (full), or TinyTeX (small) | Reuse an existing one. Otherwise a full TeX Live or MacTeX if disk space allows (about 5–8 GB), or TinyTeX. |
| Proxy | None, or an HTTP(S) proxy URL | Only if the user needs one to reach the AI services or the package registries. |
| Install location | `~/.local/share/webaitex` (and `~/.local/share/webaitex-desktop` for the wrapper) | Keep the defaults. |

## 2. Detect the environment

Run these commands and record the results:

```sh
uname -s; uname -m                       # Linux | Darwin; x86_64 | aarch64 | arm64
cat /etc/os-release 2>/dev/null | head -3 # Linux distribution
cat /proc/sys/kernel/osrelease 2>/dev/null  # contains "microsoft-standard-WSL2" under WSL 2
sysctl -n hw.optional.arm64 2>/dev/null  # macOS: 1 on Apple Silicon (even in a Rosetta shell)
id -u; echo "$SHELL"
echo "DISPLAY=${DISPLAY:-} WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-}"  # a graphical session (needed for Electron mode on Linux/WSL)
node -v; node -p process.arch; npm -v; git --version; python3 --version
command -v latexmk synctex kpsewhich pdflatex claude codex bwrap
```

From the repository root, `scripts/install.sh --check` prints the same summary and installs nothing.

| Target | Supported | Browser mode service | Electron mode |
| --- | --- | --- | --- |
| Linux x64 | yes | systemd user unit | yes, in a desktop session |
| Linux arm64 | yes | systemd user unit | yes, in a desktop session |
| macOS Intel | yes | launchd LaunchAgent | yes |
| macOS Apple Silicon | yes | launchd LaunchAgent | yes (native arm64) |
| Windows x64 / arm64 | WSL 2 only | systemd inside WSL 2 | inside WSL 2, shown on Windows by WSLg |
| Native Windows, WSL 1 | no | — | — |

Use the architecture of the environment that actually runs Node.js. On Apple Silicon, `node -p process.arch` must print `arm64`. If it prints `x64`, Node.js is an Intel build running under Rosetta: install the arm64 build. Never copy `node_modules`, `dist/` or a built app between machines or architectures. `npm ci` and `npm install` fetch the right builds for the machine they run on.

## 3. Install the prerequisites

Required:

- **Git**
- **Node.js 20 or newer** with npm. The current Node.js LTS release is recommended. WebAiTeX is tested with Node.js 22.
- **Python 3.9 or newer**, for the built-in terminal.

Needed for papers, but not for installation:

- A **TeX distribution** with `latexmk`, `synctex`, `kpsewhich` and the engines the user needs (`pdflatex`, `xelatex`, `lualatex`).

Optional:

- **Claude Code** and/or **Codex CLI**.
- **bubblewrap** (`bwrap`, Linux and WSL only): it confines Claude Code's writes to the repository.

### Linux and WSL 2

Use the distribution's package manager. These commands need `sudo`, so ask first.

```sh
# Debian / Ubuntu
sudo apt update && sudo apt install -y git python3 curl ca-certificates bubblewrap
# Fedora
sudo dnf install -y git python3 curl bubblewrap
# Arch
sudo pacman -S --needed git python curl bubblewrap
```

If the distribution's Node.js is older than 20, or missing, install a current LTS release. Use one of these:

- **nvm**, without sudo: install it [as its README describes](https://github.com/nvm-sh/nvm#installing-and-updating), then run `nvm install --lts`.
- **The official binaries** from <https://nodejs.org/>.
- **NodeSource** packages.

With nvm, Node.js lives under `~/.nvm`. That is fine: both the service and the desktop wrapper record the absolute path of the `node` they were set up with. After switching Node.js versions, set them up again (`scripts/install.sh --service`, or regenerate `desktop.json`).

TeX:

```sh
# Debian / Ubuntu: a broad selection (about 1–2 GB) …
sudo apt install -y texlive-latex-extra texlive-fonts-recommended texlive-science texlive-bibtex-extra biber latexmk
# … or everything (about 5–7 GB):
sudo apt install -y texlive-full
# Fedora: sudo dnf install -y texlive-scheme-medium latexmk
```

Without sudo, or for a current TeX Live, use [TinyTeX](https://yihui.org/tinytex/), which installs into the user's home. Install latexmk with it, then add the bin directory to `PATH`:

```sh
curl -sL "https://yihui.org/tinytex/install-bin-unix.sh" | sh
~/.TinyTeX/bin/*/tlmgr install latexmk synctex
```

Another option is the official [TeX Live installer](https://tug.org/texlive/quickinstall.html).

### macOS (Intel and Apple Silicon)

1. Install the Command Line Tools if `git --version` asks for them: `xcode-select --install`. They provide Git, Python 3 and `codesign`.
2. Install Node.js with [Homebrew](https://brew.sh/) (`brew install node`) or the official installer from <https://nodejs.org/>. Homebrew lives in `/opt/homebrew` on Apple Silicon and in `/usr/local` on Intel. Make sure the right `brew shellenv` runs in `~/.zprofile`.
3. TeX: [MacTeX](https://tug.org/mactex/) (`brew install --cask mactex-no-gui`, which needs an administrator password and about 5 GB), or TinyTeX as above (in `~/Library/TinyTeX`). MacTeX puts its programs in `/Library/TeX/texbin`. The service and the desktop wrapper add that directory to WebAiTeX's `PATH`.
4. bubblewrap does not exist on macOS. Claude Code then runs without WebAiTeX's write confinement. Codex uses its own macOS sandbox. Tell the user about this.

### Windows: WSL 2

1. In PowerShell, check for WSL: `wsl --status` and `wsl --list --verbose`.
2. If WSL is missing, run this in an **administrator** PowerShell: `wsl --install -d Ubuntu`. Restart Windows if asked, then create the Linux user when Ubuntu first starts.
3. Make sure the distribution uses version 2: `wsl --set-version Ubuntu 2`.
4. Browser mode needs systemd inside the distribution. Enable it, then restart WSL:

   ```sh
   printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
   ```

   In PowerShell: `wsl --shutdown`. Open the distribution again and check with `systemctl --user status`.
5. Do everything else **inside WSL**, following the Linux instructions: Node.js, Git, Python, TeX, the AI CLIs and WebAiTeX.
   - `command -v node npm` must not point to `/mnt/c/...`, which is a Windows program. The installer refuses Windows Node.js.
6. Keep the user's paper repositories in the Linux file system, such as `~/papers`, not under `/mnt/c`. File watching and builds are slow or unreliable on `/mnt/c`.
7. Browser mode: the Windows browser reaches the service at `http://127.0.0.1:9328` or `http://localhost:9328` through WSL's localhost forwarding.
8. Electron mode: the app runs inside WSL and appears as a Windows window through **WSLg**. WSLg ships with current WSL releases on Windows 11 and on Windows 10 with the Store version of WSL. Check that `DISPLAY` or `WAYLAND_DISPLAY` is set inside WSL. Run `wsl --update` if it is not.

## 4. Install the AI CLIs (optional)

Install the official versions inside the target environment (inside WSL on Windows). Check the vendors' documentation for the current instructions:

- Claude Code: <https://docs.anthropic.com/en/docs/claude-code>. For example, use the native installer (`curl -fsSL https://claude.ai/install.sh | bash`) or `npm install -g @anthropic-ai/claude-code`. Check with `claude --version`.
- Codex CLI: <https://github.com/openai/codex>. For example, `npm install -g @openai/codex`, or `brew install --cask codex` on macOS. Check with `codex --version`.

With an npm-based install, make sure the npm global bin directory is on `PATH` and does not need sudo. With nvm it does not.

**Sign-in is done by the user.** Ask the user to run these commands in a terminal on the target machine:

```sh
claude                       # then follow the login prompt (/login)
codex login                  # or, without a local browser: codex login --device-auth
```

Check sign-in without printing secrets: run `codex login status`. For Claude Code, the agent panels and Settings → Agents in WebAiTeX show whether each CLI is signed in.

WebAiTeX uses the CLIs as they are found on the `PATH` recorded at setup. If you install a CLI later, set up again: rerun `scripts/install.sh --service` in browser mode, or regenerate `desktop.json` in Electron mode.

## 5. Proxy (optional)

Configure a proxy only if the user needs one. Use the user's own proxy URL, and do not assume that a proxy makes an AI service available or permitted where the user is.

- **During installation:** export the variables in the shell that runs the installer, so that `git`, `npm`, Electron's download and the CLI installers use them:

  ```sh
  export HTTPS_PROXY=http://proxy.example:3128 HTTP_PROXY=http://proxy.example:3128 NO_PROXY=localhost,127.0.0.1,::1
  ```

- **For the running server** (both options): create `~/.config/webaitex/environment` (or `$WEBAITEX_CONFIG_DIR/environment`) with mode 600, then restart the server (`scripts/service.sh restart`, or quit and reopen the app):

  ```sh
  umask 077; cat > ~/.config/webaitex/environment <<'EOF'
  HTTPS_PROXY=http://proxy.example:3128
  HTTP_PROXY=http://proxy.example:3128
  EOF
  ```

  - The server loads this file at startup and passes the variables to the AI CLIs, Git and the terminal it starts. When a proxy is set, it adds `localhost,127.0.0.1,::1` to `NO_PROXY`, so local traffic stays local.
  - The file has one `KEY=VALUE` per line, and `#` starts a comment. A variable already set in the server's own environment takes precedence. The server's log lists the variable names it applied, never their values.
  - The file works the same with systemd, launchd and the desktop app, and it survives reinstalls and updates.
- Check connectivity through the CLIs themselves, for example by starting a short conversation in WebAiTeX. A successful `curl` to an API host does not mean the CLI is signed in or allowed to use the service.

## 6. Install

Both options start the same way: clone and build the WebAiTeX checkout.

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex
cd ~/.local/share/webaitex
scripts/install.sh --check                  # platform and dependency summary; changes nothing
```

### 6A. Browser mode

Pass the mode the user chose. Always pass `--local` or `--auth` explicitly on a fresh install:

```sh
scripts/install.sh --service --local        # local mode
#   or
scripts/install.sh --service --auth         # authenticated mode
#   add --port 9400 to use another port
```

`scripts/install.sh` does the following:

1. Detects the platform: Linux, macOS or WSL 2, on x64 or arm64. It refuses native Windows and WSL 1.
2. Checks Node.js, npm, Git and Python, and warns about a Rosetta (x64) Node.js on Apple Silicon or a Windows `node` inside WSL.
3. Runs `npm ci` and `npm run build`.
4. Links the `webaitex` command into `~/.local/bin`. Set `WEBAITEX_BIN_DIR` to choose another directory. Add the directory to `PATH` if the installer says so: use `~/.profile` on Linux/WSL, or `~/.zprofile` on macOS.
5. With `--service`, runs `scripts/service.sh install`. That command writes the service definition, enables it, (re)starts it and waits until `webaitex status` answers.
   - Linux and WSL 2: a systemd user unit, `~/.config/systemd/user/webaitex.service`, with `NoNewPrivileges=yes`. The command also enables lingering (`loginctl enable-linger`), so the service runs without an open login session and starts at boot. Use `--no-linger` to skip that.
   - macOS: a LaunchAgent, `~/Library/LaunchAgents/io.github.kirbyr2.webaitex.plist`, which starts at login and restarts after a crash. Its log is `~/Library/Logs/WebAiTeX/webaitex.log`.

The service records the absolute path of `node`, the checkout path, the mode, the port, and the installing shell's `PATH`. On macOS it adds `/Library/TeX/texbin`. Under WSL it drops the `/mnt/c/...` Windows directories. If TeX or a CLI is not on that `PATH`, either put it there and rerun the installer, or set the TeX bin directory in WebAiTeX under **Settings → LaTeX → LaTeX environment**.

#### Managing the service

| Task | Any platform | Linux / WSL 2 equivalent | macOS equivalent |
| --- | --- | --- | --- |
| State | `scripts/service.sh status` | `systemctl --user status webaitex` | `launchctl print gui/$(id -u)/io.github.kirbyr2.webaitex` |
| Start | `scripts/service.sh start` | `systemctl --user start webaitex` | `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/io.github.kirbyr2.webaitex.plist` |
| Stop | `scripts/service.sh stop` | `systemctl --user stop webaitex` | `launchctl bootout gui/$(id -u)/io.github.kirbyr2.webaitex` |
| Restart | `scripts/service.sh restart` | `systemctl --user restart webaitex` | `launchctl kickstart -k gui/$(id -u)/io.github.kirbyr2.webaitex` |
| Logs | `scripts/service.sh logs [-f]` | `journalctl --user -u webaitex` | `~/Library/Logs/WebAiTeX/webaitex.log` |
| Switch mode | [section 7](#7-switch-the-authentication-mode) | | |
| Remove | `scripts/service.sh uninstall` | | |

Run `scripts/service.sh` from the installed checkout. `webaitex status` shows the running version, the mode and the listening address.

#### Starting with Windows (WSL 2)

With systemd and lingering, the service starts whenever the WSL distribution starts. Windows does not start WSL by itself at sign-in, and it may stop an idle distribution. Verify the actual behavior:

1. Close all WSL terminals and wait a minute.
2. Open `http://127.0.0.1:9328` in the Windows browser.

If the user wants WebAiTeX available after Windows sign-in without opening a terminal, create a logon task in PowerShell. Replace `Ubuntu` with the distribution name from `wsl -l -v`:

```powershell
schtasks /Create /TN "WebAiTeX (WSL)" /SC ONLOGON /RL LIMITED /TR "wsl.exe -d Ubuntu --exec /bin/sh -c 'exec sleep infinity'"
```

The task keeps the distribution, and with it the service, running. To remove it: `schtasks /Delete /TN "WebAiTeX (WSL)" /F`.

### 6B. Electron mode

The desktop wrapper is a separate, tiny Electron project that you create in its own directory. It is not part of the WebAiTeX repository, is never committed there, and is never distributed: you build it on the user's machine.

```
~/.local/share/webaitex/            the WebAiTeX checkout (unchanged, no Electron in it)
~/.local/share/webaitex-desktop/    the wrapper: package.json, main.js, node_modules/electron
~/.config/webaitex-desktop/         the wrapper's settings (desktop.json) and Electron's own data
~/.config/webaitex/                 WebAiTeX's settings, shared with browser mode
```

How it works:

- When the app opens, it starts `node <checkout>/bin/webaitex.js serve --port <port> [--local]` under a small supervisor process, waits for the server, and shows it in a window.
- When the app quits, it stops the server. Because the supervisor watches a pipe from the app, the server also stops if the app crashes or is killed.
- If a WebAiTeX server already answers on the port, for example a browser-mode service, the app shows that server instead and leaves it running when it quits.
- The built-in terminal, the agents, the PDF reader and all other features are the normal WebAiTeX interface. The window and launcher use the existing WebAiTeX logo from `branding/`.

**Step 1. Build the checkout without a service.** If the user is switching from browser mode, first remove the service with their consent (`scripts/service.sh uninstall`). Otherwise the app would attach to the service instead of starting its own server.

```sh
cd ~/.local/share/webaitex
scripts/install.sh                          # npm ci, npm run build, link webaitex; no --service
```

**Step 2. Create the wrapper project.**

```sh
mkdir -p ~/.local/share/webaitex-desktop && cd ~/.local/share/webaitex-desktop
cat > package.json <<'EOF'
{
  "name": "webaitex-desktop",
  "productName": "WebAiTeX",
  "private": true,
  "version": "1.0.0",
  "main": "main.js"
}
EOF
npm install --save-dev --save-exact --no-audit --no-fund electron@latest
# Electron downloads its binary in a postinstall step; if that was skipped or failed:
[ -d node_modules/electron/dist ] || node node_modules/electron/install.js
```

Then save this file as `~/.local/share/webaitex-desktop/main.js`:

```js
// WebAiTeX desktop wrapper (built locally; not part of the WebAiTeX repository).
// Starts the WebAiTeX server from the core checkout when the app opens, shows
// it in a window, and stops it when the app quits.
const { app, BrowserWindow, dialog, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const CONFIG_DIR = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'webaitex-desktop');
const CONFIG_FILE = path.join(CONFIG_DIR, 'desktop.json');
// Electron's own data stays out of the WebAiTeX configuration directory.
app.setPath('userData', path.join(CONFIG_DIR, 'electron'));

function readConfig() {
  const c = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));
  const mode = (process.env.WEBAITEX_DESKTOP_MODE || c.mode || 'local').toLowerCase();
  if (!['local', 'auth'].includes(mode)) throw new Error(`mode must be "local" or "auth", not "${mode}" (${CONFIG_FILE})`);
  for (const k of ['checkout', 'node']) if (!c[k]) throw new Error(`"${k}" is missing in ${CONFIG_FILE}`);
  return { checkout: c.checkout, node: c.node, path: c.path || process.env.PATH, port: Number(c.port) || 9328, mode };
}

// The server runs under a small supervisor that stops the server's whole
// process group when its stdin closes: when this app quits, and also when it
// crashes or is killed, since the pipe closes with the process.
const SUPERVISOR = `
const { spawn } = require('node:child_process');
const child = spawn(process.execPath, JSON.parse(process.argv[1]), { detached: true, stdio: ['ignore', 'inherit', 'inherit'] });
let stopping = false;
const stop = () => {
  if (stopping) return;
  stopping = true;
  try { process.kill(-child.pid, 'SIGTERM'); } catch {}
  setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch {} process.exit(0); }, 5000).unref();
};
process.stdin.on('end', stop);
process.stdin.on('error', stop);
process.stdin.resume();
for (const s of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(s, stop);
child.on('exit', (code, signal) => process.exit(code === null ? 1 : code));
`;

let backend = null; // the supervisor of the server this app started (null when attached to a running one)
let base = null;
let win = null;
let quitting = false;
const logFile = () => path.join(app.getPath('logs'), 'backend.log');

/** A WebAiTeX server already answering on the port (for example the browser-mode service). */
async function probe(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/auth`, { signal: AbortSignal.timeout(1500) });
    const j = await r.json();
    return j && typeof j.version === 'string' ? j : null;
  } catch { return null; }
}

function startBackend(cfg) {
  fs.mkdirSync(path.dirname(logFile()), { recursive: true });
  const log = fs.createWriteStream(logFile(), { flags: 'a' });
  log.write(`\n--- ${new Date().toISOString()} starting (${cfg.mode} mode, port ${cfg.port})\n`);
  const args = [path.join(cfg.checkout, 'bin', 'webaitex.js'), 'serve', '--port', String(cfg.port)];
  if (cfg.mode === 'local') args.push('--local');
  const child = spawn(cfg.node, ['-e', SUPERVISOR, JSON.stringify(args)], {
    cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PATH: cfg.path, WEBAITEX_MODE: cfg.mode, ELECTRON_RUN_AS_NODE: '' },
  });
  backend = child;
  return new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error(`the server did not start within 60 seconds:\n${out.slice(-2000)}`)), 60000);
    const onData = (d) => {
      log.write(d);
      out += d;
      const m = /listening on (https?:\/\/\S+)/.exec(out);
      if (m && !base) { clearTimeout(timer); resolve(m[1].replace('://localhost', '://127.0.0.1')); }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('exit', (code, signal) => {
      log.write(`--- server exited (${signal || code})\n`);
      backend = null;
      clearTimeout(timer);
      if (!base) reject(new Error(`the server exited (${signal || code}):\n${out.slice(-2000)}`));
      else if (!quitting) { dialog.showErrorBox('WebAiTeX', `The WebAiTeX server stopped unexpectedly. See ${logFile()}`); app.quit(); }
    });
  });
}

/** Stop the server: closing the supervisor's stdin makes it stop the server (SIGTERM, then SIGKILL after 5 s). */
function stopBackend() {
  const child = backend;
  if (!child || child.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* gone */ } resolve(); }, 8000);
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.stdin.end();
  });
}

function createWindow() {
  const icon = path.join(readConfig().checkout, 'branding', 'webaitex-logo-small-512.png');
  win = new BrowserWindow({
    width: 1440, height: 920, title: 'WebAiTeX', icon: fs.existsSync(icon) ? icon : undefined, show: false,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const origin = new URL(base).origin;
  const external = (url) => { if (/^(https?|mailto):/i.test(url)) shell.openExternal(url); };
  // Workbench pages (share links, HTML previews) open in app windows; everything else in the default browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(`${origin}/`) || url === origin) return { action: 'allow' };
    external(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${origin}/`)) { e.preventDefault(); external(url); } });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.loadURL(base);
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    try {
      const cfg = readConfig();
      const running = await probe(cfg.port);
      if (running) {
        // Attach to the server that is already running; it is not ours to stop.
        base = `http://127.0.0.1:${cfg.port}`;
      } else {
        base = await startBackend(cfg);
      }
      createWindow();
    } catch (e) {
      dialog.showErrorBox('WebAiTeX could not start', `${e.message}\n\nLog: ${logFile()}`);
      quitting = true;
      await stopBackend();
      app.exit(1);
    }
  });
  app.on('activate', () => { if (!win && base) createWindow(); });
  app.on('window-all-closed', () => app.quit());
  app.on('will-quit', (e) => {
    if (!backend) return;
    e.preventDefault();
    quitting = true;
    stopBackend().then(() => app.quit());
  });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { quitting = true; stopBackend().then(() => app.exit(0)); });
}
```

**Step 3. Write the wrapper's settings.** Run this in the shell whose `PATH` finds TeX and the AI CLIs. Pass `local` (the default) or `auth` as the user chose:

```sh
mkdir -p ~/.config/webaitex-desktop
node -e '
const fs = require("fs"), os = require("os"), path = require("path");
const wsl = /microsoft/i.test(os.release());
let dirs = [...new Set(process.env.PATH.split(":"))].filter((d) => d && !(wsl && /^\/mnt\/[a-z]\//i.test(d)));
if (process.platform === "darwin" && fs.existsSync("/Library/TeX/texbin") && !dirs.includes("/Library/TeX/texbin")) dirs.push("/Library/TeX/texbin");
const nodeDir = path.dirname(process.execPath);
const cfg = {
  checkout: path.join(os.homedir(), ".local/share/webaitex"),
  node: process.execPath,
  path: [nodeDir, ...dirs.filter((d) => d !== nodeDir)].join(":"),
  port: 9328,
  mode: process.argv[1] || "local",
};
fs.writeFileSync(path.join(os.homedir(), ".config/webaitex-desktop/desktop.json"), JSON.stringify(cfg, null, 2) + "\n");
console.log(cfg);
' local
```

`desktop.json` holds `checkout`, `node`, `path` (the `PATH` the server gets), `port` and `mode`. If `XDG_CONFIG_HOME` is set, the wrapper reads `$XDG_CONFIG_HOME/webaitex-desktop/desktop.json` instead.

**Step 4. Add a launcher.**

Linux and WSL 2:

**a. The Chromium sandbox.** Linux keeps Chromium's sandbox on, and you must not work around it with `--no-sandbox`. Start the app once (step c). If it aborts with *"The SUID sandbox helper binary was found, but is not configured correctly"*, unprivileged user namespaces are restricted. That is the case on Ubuntu 23.10 and newer, where `sysctl kernel.apparmor_restrict_unprivileged_userns` prints `1`. With the user's consent, fix it in one of two ways.

The preferred fix is an AppArmor profile. It survives Electron updates as long as the path stays the same:

```sh
E="$HOME/.local/share/webaitex-desktop/node_modules/electron/dist/electron"
sudo tee /etc/apparmor.d/webaitex-desktop >/dev/null <<EOF
abi <abi/4.0>,
include <tunables/global>
profile webaitex-desktop "$E" flags=(unconfined) {
  userns,
  include if exists <local/webaitex-desktop>
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/webaitex-desktop
```

The other fix is to set the SUID helper. Repeat it after every Electron update:

```sh
S="$HOME/.local/share/webaitex-desktop/node_modules/electron/dist/chrome-sandbox"
sudo chown root:root "$S" && sudo chmod 4755 "$S"
```

**b. Shared libraries.** `ldd ~/.local/share/webaitex-desktop/node_modules/electron/dist/electron | grep "not found"` must print nothing. On Debian/Ubuntu, the usual missing packages are `libnss3`, `libgtk-3-0`, `libgbm1`, `libasound2` and `libxss1`. Newer Ubuntu releases add a `t64` suffix to some of them, such as `libgtk-3-0t64` and `libasound2t64`.

**c. A command and a desktop entry:**

```sh
W="$HOME/.local/share/webaitex-desktop"
mkdir -p ~/.local/bin ~/.local/share/applications
printf '#!/bin/sh\nexec "%s/node_modules/electron/dist/electron" "%s" "$@"\n' "$W" "$W" > ~/.local/bin/webaitex-desktop
chmod +x ~/.local/bin/webaitex-desktop
cat > ~/.local/share/applications/webaitex.desktop <<EOF
[Desktop Entry]
Type=Application
Name=WebAiTeX
Comment=PDF-first LaTeX workbench
Exec="$HOME/.local/bin/webaitex-desktop"
Icon=$HOME/.local/share/webaitex/branding/webaitex-logo-small-512.png
Terminal=false
Categories=Office;Publishing;
EOF
```

Under WSL 2, WSLg usually adds entries from `~/.local/share/applications` to the Windows Start menu. If it does not, the user can start the app from a WSL terminal with `webaitex-desktop`.

macOS: package an app bundle locally, sign it ad hoc, and install it in `~/Applications`. The `.icns` icon is generated from the existing WebAiTeX logo:

```sh
cd ~/.local/share/webaitex-desktop
npm install --save-dev --save-exact --no-audit --no-fund @electron/packager
mkdir -p build/WebAiTeX.iconset
LOGO=~/.local/share/webaitex/branding/webaitex-logo-small-512.png
for s in 16 32 128 256 512; do
  sips -z $s $s "$LOGO" --out build/WebAiTeX.iconset/icon_${s}x${s}.png >/dev/null
  [ $s -le 256 ] && sips -z $((s*2)) $((s*2)) "$LOGO" --out build/WebAiTeX.iconset/icon_${s}x${s}@2x.png >/dev/null
done
iconutil -c icns build/WebAiTeX.iconset -o build/WebAiTeX.icns
npx --no-install electron-packager . WebAiTeX --out=build --overwrite --ignore='^/build' \
  --icon=build/WebAiTeX.icns --app-bundle-id=io.github.kirbyr2.webaitex.desktop
mkdir -p ~/Applications
rm -rf ~/Applications/WebAiTeX.app
ditto "build/WebAiTeX-darwin-$(node -p process.arch)/WebAiTeX.app" ~/Applications/WebAiTeX.app
codesign --force --deep --sign - ~/Applications/WebAiTeX.app   # ad-hoc signature for this machine
```

The packager builds for the machine's own architecture (arm64 on Apple Silicon, x64 on Intel). The bundle contains only the wrapper. It reads `desktop.json` at runtime, so changing settings never requires repackaging. The server log is `~/Library/Logs/WebAiTeX/backend.log`.

**Step 5. Open the app.** Use the launcher or `webaitex-desktop` (Linux/WSL), or open `~/Applications/WebAiTeX.app` (macOS). The window shows the workbench directly in local mode, or the sign-in page in authenticated mode.

#### Managing the desktop app

| Task | How |
| --- | --- |
| Start the server | Open the app |
| Stop the server | Quit the app (closing its last window quits it) |
| Restart the server | Quit and reopen the app |
| Logs | `~/.config/webaitex-desktop/electron/logs/backend.log` (Linux/WSL), `~/Library/Logs/WebAiTeX/backend.log` (macOS) |
| Switch mode | [section 7](#7-switch-the-authentication-mode) |
| Is a server still running? | `webaitex status`. After quitting the app it should say "Not running" (unless a browser-mode service exists). |

## 7. Switch the authentication mode

Switching never needs a reinstall, an `npm ci` or a rebuild. Settings, repositories, notification channels and share links are kept. Sign-in sessions from authenticated mode stay stored: they are not used in local mode, and they are valid again when the user switches back (subject to their normal expiry).

**Browser mode.** Rewrite the service's command line and restart it. Run this from the installed checkout:

```sh
scripts/service.sh install --local          # switch to local mode
scripts/service.sh install --auth           # switch to authenticated mode
node bin/webaitex.js status                 # shows "Mode: local" or "Mode: authenticated"
```

`scripts/service.sh install` only rewrites the systemd unit or LaunchAgent and restarts the service. It keeps the port and does not touch the build. A server started by hand takes the mode from its command line: `webaitex serve --local` for local mode, or `webaitex serve` for authenticated mode. `WEBAITEX_MODE=local` does the same as `--local`.

**Electron mode.** Change `mode` in `desktop.json`, then quit and reopen the app:

```sh
node -e 'const fs=require("fs"),f=process.argv[1],c=JSON.parse(fs.readFileSync(f));c.mode=process.argv[2];fs.writeFileSync(f,JSON.stringify(c,null,2)+"\n")' \
  ~/.config/webaitex-desktop/desktop.json auth     # or: local
```

For a single launch, `WEBAITEX_DESKTOP_MODE=auth webaitex-desktop` overrides the file (Linux/WSL). The wrapper does not need to be rebuilt or repackaged.

## 8. Verify

Run these checks and report each result.

1. **Versions and server:** from the checkout, run these commands while the service runs or the app is open:

   ```sh
   node bin/webaitex.js --version            # the checkout's version
   node bin/webaitex.js status               # the running server: version, mode, address
   ```

   The version that `status` reports must match `--version`. If it does not, the server still runs old code: restart the service, or quit and reopen the app.

2. **Mode:**

   ```sh
   curl -s http://127.0.0.1:9328/api/auth   # "mode":"local" or "mode":"auth"
   ```

   - **Local mode:** the response says `"authenticated":true`, and the browser or app window shows the workbench (the repository browser) without a sign-in page. A request with a foreign `Host` header must be refused:
     `curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: example.com' http://127.0.0.1:9328/api/auth` prints `403`.
   - **Authenticated mode:** the browser or app window shows a sign-in page with a command `webaitex login <code>`. The **user** runs it in a terminal on the machine, checks the details, approves, and pastes the response code. Do not approve sign-ins on the user's behalf.

3. **Interface:** the user confirms that the UI loads in their browser (on Windows, the Windows browser) or in the app window.

4. **Electron lifecycle** (Electron mode): with the app open, `webaitex status` reports a running server. After the user quits the app, it reports "Not running" within a few seconds, and `pgrep -f 'webaitex.js serve'` prints nothing.

5. **TeX** (if installed):
   - Check that `latexmk -v` and `kpsewhich article.cls` work in the server's environment. WebAiTeX shows the detected tools under Settings → LaTeX → LaTeX environment.
   - For an end-to-end check, create a small test repository, for example `~/webaitex-test` with `git init` and a `main.tex` containing `\documentclass{article}\begin{document}Hello $x^2$.\end{document}`. Open it in WebAiTeX and confirm that the PDF builds.
   - Then Cmd/Ctrl+click in the PDF: it should jump to the source line (SyncTeX).
   - Delete the test repository afterwards if the user wishes.

6. **AI CLIs** (if installed): Settings → Agents shows each CLI as found and signed in. Sending a first message uses the user's quota, so ask before you do it.

7. **Terminal:** the Terminal panel opens a shell in a repository. This needs `python3`.

8. **Restart resilience:**
   - Browser mode: run `scripts/service.sh restart`, then `node bin/webaitex.js status`. On Linux, check that `loginctl show-user "$USER" -p Linger` says `yes`, if the user wants the service to run without a login session.
   - Electron mode: quit and reopen the app.

## 9. Update

Updates keep the authentication mode. Do not pass `--local` or `--auth`, and do not edit `mode` in `desktop.json`, unless the user asks for a different mode.

1. Find the installed checkout. In browser mode it is in the `ExecStart` line of `~/.config/systemd/user/webaitex.service`, or in `ProgramArguments` of the macOS plist. In Electron mode it is `checkout` in `~/.config/webaitex-desktop/desktop.json`. It is usually `~/.local/share/webaitex`.
2. Check its state: `git status --short`, `git branch -vv`, `git log -1 --oneline`. If there are local changes, do not discard them. Ask the user, or stash them with a descriptive message and report it.
3. Get the requested revision. Use `git pull --ff-only` for the current branch, or `git fetch --tags && git checkout <tag>` for a specific release.
4. Rebuild and restart:
   - **Browser mode:** `scripts/install.sh --service`. It rebuilds, keeps the existing mode and port, and restarts the service.
   - **Electron mode:** ask the user to quit the app, then run `scripts/install.sh` (without `--service`) and reopen the app. `desktop.json`, including its mode, is untouched. The wrapper needs no rebuild for WebAiTeX updates.
5. Verify as in [section 8](#8-verify). The running version from `webaitex status` must be the new one.
6. If the update fails, check out the previous commit (recorded in step 2) and rebuild as in step 4.

Update Electron itself only when the user asks, or when the installed version no longer works:

1. `cd ~/.local/share/webaitex-desktop && npm install --save-dev --save-exact electron@latest`.
2. On macOS, repeat the packaging commands from [6B](#6b-electron-mode).
3. On Linux, redo the SUID fix if you used it. An AppArmor profile keeps working, because the path is unchanged.

The update keeps settings, sessions, notification channels, share links, repositories, `.webaitex-local/` state, the wrapper's settings and the CLIs' credentials. In authenticated mode, browsers stay signed in, but pending sign-in requests are discarded by the restart.

## 10. Uninstall

Browser mode:

```sh
scripts/service.sh uninstall              # stop and remove the service
```

Electron mode (quit the app first):

```sh
rm -rf ~/.local/share/webaitex-desktop ~/.config/webaitex-desktop
rm -f ~/.local/bin/webaitex-desktop ~/.local/share/applications/webaitex.desktop   # Linux/WSL
rm -rf ~/Applications/WebAiTeX.app ~/Library/Logs/WebAiTeX                        # macOS
sudo rm -f /etc/apparmor.d/webaitex-desktop                                       # if you created it (ask first)
```

Both:

```sh
rm ~/.local/bin/webaitex
rm -rf ~/.local/share/webaitex            # the program
rm -rf ~/.config/webaitex                 # settings, sessions, environment file (ask first)
```

Repositories keep WebAiTeX's state in `.webaitex-local/`, which Git ignores. Remove those folders only if the user asks. Remove the Windows logon task, if you created one.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `systemctl --user` fails under WSL | systemd is not enabled. See [Windows: WSL 2](#windows-wsl-2), step 4. |
| `systemctl --user` fails over SSH on Linux | There is no user manager without a login session. Run `loginctl enable-linger "$USER"` (`sudo` may be needed), then log in again. |
| The service starts and stops at once | Read `scripts/service.sh logs`. Common causes: the port is in use (use `--port`); local mode with `--host` set to a non-loopback address; `dist/` was not built (rerun the installer). |
| `webaitex status` says "Not running" while the page works | The configuration directory path is too long for a Unix socket (about 100 characters), or the status command used a different `WEBAITEX_CONFIG_DIR` than the server. |
| Local mode answers 403 | The request came from another computer, through a proxy, with a foreign `Host` name, or from another user account (Linux). Open `http://127.0.0.1:<port>` or `http://localhost:<port>` on the same computer. For remote access, use authenticated mode. |
| WSL: the Windows browser cannot connect | Check `wsl -l -v` (version 2, running), and test `curl.exe http://127.0.0.1:9328/api/auth` in PowerShell. If localhost forwarding is disabled in `%UserProfile%\.wslconfig` (`localhostForwarding=false`), re-enable it. In mirrored networking mode, a refused local-mode request means that Windows traffic does not arrive as loopback: use NAT mode or authenticated mode. |
| macOS: `launchctl bootstrap` fails with error 5 | The job was still unloading. Run `scripts/service.sh install` again. Over SSH without a GUI login, the script uses the `user/<uid>` domain. |
| Electron aborts: "SUID sandbox helper … not configured correctly" | Linux user namespaces are restricted. Add the AppArmor profile or the SUID fix from [6B](#6b-electron-mode), step 4a. Do not use `--no-sandbox`. |
| Electron: "error while loading shared libraries" | Install the libraries that `ldd .../electron/dist/electron \| grep "not found"` lists. |
| Electron (WSL): "Missing X server or $DISPLAY" | WSLg is not available. Run `wsl --update` in PowerShell, then `wsl --shutdown`, and reopen. Otherwise use browser mode. |
| The app shows an error dialog at start | Read the backend log (see [Managing the desktop app](#managing-the-desktop-app)). Common causes: a wrong `checkout` or `node` in `desktop.json`, `dist/` not built (run `scripts/install.sh`), or the port used by another program. |
| The app shows a different mode than `desktop.json` | A browser-mode service, or another server, already runs on the port. The app attaches to it. Remove the service (`scripts/service.sh uninstall`), or set another `port` in `desktop.json`. |
| macOS: the app does not open after packaging | Sign it again ad hoc (`codesign --force --deep --sign - ~/Applications/WebAiTeX.app`), and check that it was packaged on this Mac for its own architecture. |
| Papers do not build | TeX is not on the server's `PATH`. Set Settings → LaTeX → LaTeX environment → TeX bin directory, or fix `PATH` and set up again (browser mode: rerun `scripts/install.sh --service`; Electron mode: regenerate `desktop.json`). |
| An AI CLI is "not found" | It was installed after setup. Set up again as above, or set `claudePath` or `codexPath` in the configuration. |
| Apple Silicon is slow, or esbuild fails | Node.js is an x64 build under Rosetta. Install arm64 Node.js, delete `node_modules`, and rerun the installer. |

## 11. Final report

Finish with a short report to the user that covers:

- **Option:** browser mode or Electron mode.
- **Platform:** the OS, the architecture, and the Node.js version and its path.
- **Mode and address:** the authentication mode, the URL or app location, how to sign in (authenticated mode), and how to switch modes (section 7).
- **Running it:** in browser mode, the service manager, the definition file, and the commands to start, stop, restart and view logs. In Electron mode, the wrapper directory, the launcher, `desktop.json`, the log, and any sandbox fix you applied.
- **Components:** what you installed or reused (TeX distribution and its bin directory, Claude Code, Codex, bubblewrap, Electron version) and where.
- **Proxy:** the proxy configuration, without secrets.
- **Verification:** each check from [section 8](#8-verify) with its result. List anything you could not verify, with the reason, and what the user still has to do (CLI sign-in, browser sign-in approval, Windows logon task).
