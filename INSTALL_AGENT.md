# WebAiTeX installation guide for coding agents

This guide is for a coding agent (Claude Code, Codex or similar) that installs, configures, updates or verifies WebAiTeX on the user's machine. Follow it in order. Human readers can use it too, but the [README](README.md) is the main user documentation.

The WebAiTeX **server and web app are installed from source**: there are no prebuilt packages or installers for them, and you must not download any. You install the dependencies and build them on the target machine. **The Mac desktop apps (Apple Silicon) may be downloaded** from this repository's GitHub Releases (`https://github.com/kirbyr2/webaitex/releases`) and from nowhere else ([6D](#6d-install-the-built-desktop-app)); on other platforms and Intel Macs you build the desktop apps from source.

There are three installation options:

- **Browser.** The WebAiTeX server runs as a persistent background service (systemd or launchd), and the user opens it in a web browser or in Electron Remote. This is the server installation, for example on a VPS. It uses authenticated mode.
- **Electron Local (optional).** A desktop app, downloaded on an Apple Silicon Mac and otherwise built from the repository's `electron/` directory. Opening the app starts its own local WebAiTeX server with `--local` (no sign-in, loopback only), and quitting the app stops it. It is a client-side choice for the user's own computer, independent of any server installation. No background service, no start at login and no external browser are needed. On Windows the app is a native Windows app, and the server runs inside WSL 2.
- **Electron Remote (optional).** A desktop client for an existing WebAiTeX server, such as one on a VPS. It installs, starts and manages no server, and it needs no WebAiTeX server code, TeX, Python, AI CLIs, WSL or Node.js on this computer once it is built. The user signs in on the server's own page, as in a browser.

Browser and Electron Local run the same WebAiTeX code from the same checkout, with the same features, including the built-in terminal. Electron Remote shows the server's interface, with all of the server's features.

## Ground rules

- Install everything as the ordinary user who will run WebAiTeX. WebAiTeX refuses to run as root, and its scripts never use `sudo`.
- Before you run anything that needs administrator rights (system packages, WSL installation, MacTeX, the Electron sandbox fix on Linux), tell the user what it does and get their consent. If you cannot answer a password prompt, give the user the exact command to run, or ask them to run it with `! <command>` in your session.
- **Never handle credentials.** The user signs in to Claude Code, Codex and remote WebAiTeX servers. Do not read, copy or print tokens or cookies, and never put credentials in the WebAiTeX checkout. Proxy URLs may contain passwords: do not echo them back.
- **Do not choose the installation option for the user.** Ask, and wait for the answer.
- **Do not ask about the authentication mode for a server installation.** The server is the same whether the user later connects with a browser or with Electron Remote, and you cannot know which, so a Browser installation always uses authenticated mode. Use local mode only when the user explicitly asks for it (a personal computer without sign-in), or for Electron Local's own server.
- **Install only what the chosen option needs** (see the table in [section 1](#1-choose-the-configuration-with-the-user)). Electron Remote needs no WebAiTeX server, TeX, Python, AI CLIs or WSL.
- **Keep Electron in `electron/`.** Electron and its build tools are dependencies of `electron/package.json` only. Never add them to the root `package.json`, and never run `npm install` in `electron/` for a Browser installation. Do not commit build output (`electron/build/`, `electron/out/`) or `node_modules`.
- **Keep the security defaults.** Never start Electron with `--no-sandbox`, never disable TLS certificate checks (`--ignore-certificate-errors`, `NODE_TLS_REJECT_UNAUTHORIZED=0`), and never change the app's web preferences. Do not change WebAiTeX's branding: the apps use its existing icons as they are.
- Preserve existing state when you reinstall or update: the configuration directory (`~/.config/webaitex/`, including the server's `trash/`), the repositories and their `.webaitex-local/` folders (including each repository's `trash/`), the AI CLIs' own state (`~/.claude*`, `~/.codex`), the desktop apps' settings (`webaitex-desktop` and `webaitex-remote`, see [6D](#6d-install-the-built-desktop-app)), and any local changes in the checkout.
- Reuse tools that are already installed when they meet the requirements. Do not install a second Node.js, TeX distribution or CLI unless the existing one is unusable, and if so, say why.
- At the end, report what you installed, what you changed, what you verified, and anything you could not verify (see [Final report](#11-final-report)).

### Are you running inside WebAiTeX?

If you are running inside WebAiTeX (its Claude Code or Codex panel, or its Terminal), restarting the server or reinstalling the service kills your own process. Quitting Electron Local has the same effect. Check first:

```sh
echo "${WEBAITEX_TERMINAL:-}"                     # 1 inside the WebAiTeX terminal
cat /proc/self/cgroup 2>/dev/null | grep -i webaitex  # Linux/WSL: a webaitex.service cgroup
ps -o command= -p "$PPID"                         # macOS/Linux: look for bin/webaitex.js up the process tree
```

If you are inside WebAiTeX, do not restart or reinstall the service, quit the app, or update the running checkout. Prepare everything else, then give the user the exact commands to run in a separate terminal.

## 1. Choose the configuration with the user

Ask these questions before you install. Give the user the options and what each means; do not answer for them.

**Installation option.**

| | Browser | Electron Local | Electron Remote |
| --- | --- | --- | --- |
| What it is | A background service, opened in a web browser | A desktop app with its own local server | A desktop client for an existing server |
| When the server runs | Always (starts at boot or login) | Only while the app is open | On the remote machine; not managed by the app |
| Authentication | Authenticated (local only if the user explicitly asks) | Its own server in local mode | The server's own (authenticated mode) |
| Access from other devices | Possible (authenticated mode) | No | It is the other device |
| Installed on this computer | WebAiTeX, Node.js, Python, TeX, AI CLIs | The same, plus the app (Electron, about 250 MB) | Only the app (Electron, about 250 MB) |
| Windows | Everything inside WSL 2 | Native app; the server inside WSL 2 | Native app; no WSL |

A headless server or VPS has no desktop: only Browser applies there. A common combination is Browser on a server, and Electron Remote or a browser on the user's computers and phones.

**Authentication mode: do not ask.** It follows from the option:

- **Browser (the server): authenticated mode.** A browser, phone or Electron Remote signs in with a one-time code that the user approves in a terminal (`webaitex login <code>`), or with a passkey once the user has set passkeys up (README, *Passkeys*). This is required for access from other devices, and it is the safe choice on a shared machine.
- **Local mode** only when the user explicitly asks for it, for a personal computer used from its own browser. There is no sign-in, and only this computer can connect. Anyone who can use a browser on this computer as this user gets the same power as a shell, because the Terminal panel is a real shell. It is not suitable for machines shared with other people, and it never works behind a reverse proxy or port forwarding (WebAiTeX refuses such requests). If the user asks for it, explain this before you install.
- **Electron Local:** the app starts its own server with `--local`; this does not concern any server installation.
- **Electron Remote:** uses the server's mode.

The mode can be changed later from the command line without reinstalling or rebuilding (see [section 7](#7-switch-the-authentication-mode)).

**Electron Remote: the server.** Ask for the server's address (protocol, host and port) only to test it, if the user wants you to: the user enters it in the app's connection dialog on first launch. The server must be reachable from this computer. Over the internet, that means HTTPS with a certificate the operating system trusts, usually a reverse proxy in front of an authenticated-mode server. An SSH tunnel to a loopback-only server also works (see [6C](#6c-electron-remote)).

**Other choices** (Browser and Electron Local).

| Choice | Options | Suggestion to offer |
| --- | --- | --- |
| Port | Default `9328` | Keep the default unless it is in use. |
| AI CLIs | Claude Code, Codex, both, or neither | What the user has subscriptions for. |
| TeX | Existing distribution, TeX Live / MacTeX (full), or TinyTeX (small) | Reuse an existing one. Otherwise a full TeX Live or MacTeX if disk space allows (about 5–8 GB), or TinyTeX. |
| Proxy | None, or an HTTP(S) proxy URL | Only if the user needs one to reach the AI services or the package registries. |
| Install location | `~/.local/share/webaitex` | Keep the default. |

## 2. Detect the environment

On Linux, macOS and inside WSL, run these commands and record the results:

```sh
uname -s; uname -m                       # Linux | Darwin; x86_64 | aarch64 | arm64
cat /etc/os-release 2>/dev/null | head -3 # Linux distribution
cat /proc/sys/kernel/osrelease 2>/dev/null  # contains "microsoft-standard-WSL2" under WSL 2
sysctl -n hw.optional.arm64 2>/dev/null  # macOS: 1 on Apple Silicon (even in a Rosetta shell)
id -u; echo "$SHELL"
echo "DISPLAY=${DISPLAY:-} WAYLAND_DISPLAY=${WAYLAND_DISPLAY:-}"  # a graphical session (needed for the Electron options on Linux)
node -v; node -p process.arch; npm -v; git --version; python3 --version
command -v latexmk synctex kpsewhich pdflatex claude codex bwrap
```

From the repository root, `scripts/install.sh --check` prints the same summary and installs nothing.

On Windows, for the Electron options, also run in PowerShell:

```powershell
$env:PROCESSOR_ARCHITECTURE              # AMD64 or ARM64
node -v; node -p process.arch; git --version   # Windows Node.js and Git, needed to build the app
wsl --status; wsl --list --verbose       # Electron Local only: a WSL 2 distribution
```

| Target | Browser | Electron Local | Electron Remote |
| --- | --- | --- | --- |
| Linux x64 / arm64 | systemd user unit | yes, in a desktop session | yes, in a desktop session |
| macOS Intel / Apple Silicon | launchd LaunchAgent | yes (native arch) | yes (native arch) |
| Windows x64 / arm64 | systemd inside WSL 2 | native Windows app, server inside WSL 2 | native Windows app |
| Windows without WSL 2 (or WSL 1) | no | no | yes |

Use the architecture of the environment that actually runs the program. On Apple Silicon and on Windows ARM64, `node -p process.arch` must print `arm64`. If it prints `x64`, Node.js is an Intel build running under emulation: install the arm64 build. The desktop apps are built for the architecture of the Node.js that builds them. Never copy `node_modules`, `dist/` or a built app between machines or architectures. `npm ci` fetches the right builds for the machine it runs on.

## 3. Install the prerequisites

What each option needs:

| | Browser | Electron Local | Electron Remote |
| --- | --- | --- | --- |
| Git | yes | yes | yes (to get the source) |
| Node.js with npm | 20 or newer | 22.12 or newer (Electron's build tools need it) | 22.12 or newer, **to build only** |
| Python 3.9 or newer (terminal) | yes | yes | no |
| TeX distribution | for papers | for papers | no |
| AI CLIs, bubblewrap | optional | optional | no |
| Windows | everything inside WSL 2 | the above inside WSL 2, plus Git and Node.js **for Windows** to build the app | Git and Node.js for Windows to build the app; no WSL |

Details:

- **Node.js.** The current Node.js LTS release is recommended. WebAiTeX is tested with Node.js 22.
- **TeX** with `latexmk`, `synctex`, `kpsewhich` and the engines the user needs (`pdflatex`, `xelatex`, `lualatex`). It is not needed for the installation itself.
- **bubblewrap** (`bwrap`, Linux and WSL only) confines Claude Code's writes to the repository.
- **Electron Remote** needs Node.js only to build the app. The built app contains its own runtime. If the user does not otherwise need Node.js, you may leave it installed for future updates, or remove it after building if the user asks.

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

With nvm, Node.js lives under `~/.nvm`. That is fine: both the service and Electron Local record the absolute path of the `node` they were set up with. After switching Node.js versions, set them up again (`scripts/install.sh --service`, or regenerate `desktop.json`).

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

For Electron Remote on Linux, only Git and Node.js are needed (`sudo apt install -y git ca-certificates` and Node.js as above).

### macOS (Intel and Apple Silicon)

1. Install the Command Line Tools if `git --version` asks for them: `xcode-select --install`. They provide Git, Python 3 and `codesign`.
2. Install Node.js with [Homebrew](https://brew.sh/) (`brew install node`) or the official installer from <https://nodejs.org/>. Homebrew lives in `/opt/homebrew` on Apple Silicon and in `/usr/local` on Intel. Make sure the right `brew shellenv` runs in `~/.zprofile`.
3. TeX (Browser and Electron Local): [MacTeX](https://tug.org/mactex/) (`brew install --cask mactex-no-gui`, which needs an administrator password and about 5 GB), or TinyTeX as above (in `~/Library/TinyTeX`). MacTeX puts its programs in `/Library/TeX/texbin`. The service and Electron Local add that directory to WebAiTeX's `PATH`.
4. bubblewrap does not exist on macOS. Claude Code then runs without WebAiTeX's write confinement. Codex uses its own macOS sandbox. Tell the user about this.

### Windows

**Browser** runs entirely inside WSL 2. **Electron Local** is a native Windows app whose server runs inside WSL 2. **Electron Remote** is a native Windows app and needs no WSL: skip to step 6.

1. In PowerShell, check for WSL: `wsl --status` and `wsl --list --verbose`.
2. If WSL is missing, run this in an **administrator** PowerShell: `wsl --install -d Ubuntu`. Restart Windows if asked, then create the Linux user when Ubuntu first starts.
3. Make sure the distribution uses version 2: `wsl --set-version Ubuntu 2`.
4. Browser only: the service needs systemd inside the distribution. Enable it, then restart WSL:

   ```sh
   printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
   ```

   In PowerShell: `wsl --shutdown`. Open the distribution again and check with `systemctl --user status`.
5. Browser and Electron Local: install the server's dependencies **inside WSL**, following the Linux instructions: Node.js, Git, Python, TeX, the AI CLIs and WebAiTeX.
   - `command -v node npm` must not point to `/mnt/c/...`, which is a Windows program. The installer refuses Windows Node.js.
   - Keep the user's paper repositories in the Linux file system, such as `~/papers`, not under `/mnt/c`. File watching and builds are slow or unreliable on `/mnt/c`.
   - The Windows side reaches the server at `http://127.0.0.1:9328` through WSL's localhost forwarding, which is on by default.
6. Electron Local and Electron Remote: install **Git for Windows** and **Node.js for Windows** (22.12 or newer; the arm64 build on Windows ARM64) to build the app, with the user's consent:

   ```powershell
   winget install --id Git.Git -e
   winget install --id OpenJS.NodeJS.LTS -e
   ```

   Open a new PowerShell afterwards, so that `git` and `node` are on `PATH`. These are separate from anything inside WSL.

## 4. Install the AI CLIs (optional)

Browser and Electron Local only: Electron Remote uses the CLIs of the server. Install the official versions inside the target environment (inside WSL on Windows). Check the vendors' documentation for the current instructions:

- Claude Code: <https://docs.anthropic.com/en/docs/claude-code>. For example, use the native installer (`curl -fsSL https://claude.ai/install.sh | bash`) or `npm install -g @anthropic-ai/claude-code`. Check with `claude --version`.
- Codex CLI: <https://github.com/openai/codex>. For example, `npm install -g @openai/codex`, or `brew install --cask codex` on macOS. Check with `codex --version`.

With an npm-based install, make sure the npm global bin directory is on `PATH` and does not need sudo. With nvm it does not.

**Sign-in is done by the user.** Ask the user to run these commands in a terminal on the target machine:

```sh
claude                       # then follow the login prompt (/login)
codex login                  # or, without a local browser: codex login --device-auth
```

Check sign-in without printing secrets: run `codex login status`. For Claude Code, the agent panels and Settings → Agents in WebAiTeX show whether each CLI is signed in.

WebAiTeX uses the CLIs as they are found on the `PATH` recorded at setup. If you install a CLI later, set up again: rerun `scripts/install.sh --service` (Browser), or regenerate `desktop.json` (Electron Local, [step 4](#6b-electron-local)).

## 5. Proxy (optional)

Configure a proxy only if the user needs one. Use the user's own proxy URL, and do not assume that a proxy makes an AI service available or permitted where the user is.

- **During installation:** export the variables in the shell that runs the installer, so that `git`, `npm` and the CLI installers use them. Electron's own download (Electron options) uses them when `ELECTRON_GET_USE_PROXY` is set:

  ```sh
  export HTTPS_PROXY=http://proxy.example:3128 HTTP_PROXY=http://proxy.example:3128 NO_PROXY=localhost,127.0.0.1,::1
  export ELECTRON_GET_USE_PROXY=1 GLOBAL_AGENT_HTTPS_PROXY="$HTTPS_PROXY"   # Electron options only
  ```

  In PowerShell: `$env:HTTPS_PROXY = 'http://proxy.example:3128'`, and the same for the other variables.

- **For the running server** (Browser and Electron Local): create `~/.config/webaitex/environment` (or `$WEBAITEX_CONFIG_DIR/environment`) with mode 600, then restart the server (`scripts/service.sh restart`, or quit and reopen the app). On Windows, Electron Local's server reads this file inside WSL.

  ```sh
  umask 077; cat > ~/.config/webaitex/environment <<'EOF'
  HTTPS_PROXY=http://proxy.example:3128
  HTTP_PROXY=http://proxy.example:3128
  EOF
  ```

  - The server loads this file at startup and passes the variables to the AI CLIs, Git and the terminal it starts. When a proxy is set, it adds `localhost,127.0.0.1,::1` to `NO_PROXY`, so local traffic stays local.
  - The file has one `KEY=VALUE` per line, and `#` starts a comment. A variable already set in the server's own environment takes precedence. The server's log lists the variable names it applied, never their values.
  - The file works the same with systemd, launchd and Electron Local, and it survives reinstalls and updates.
- **Electron Remote** connects through the operating system's proxy settings, like Chrome: the system settings on Windows and macOS, and the desktop's proxy settings or the `HTTPS_PROXY`/`NO_PROXY` variables of its session on Linux.
- Check connectivity through the CLIs themselves, for example by starting a short conversation in WebAiTeX. A successful `curl` to an API host does not mean the CLI is signed in or allowed to use the service.

## 6. Install

Browser and Electron Local start the same way: clone the WebAiTeX checkout (on Windows, inside WSL). Electron Remote does not need it: go to [6C](#6c-electron-remote).

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex
cd ~/.local/share/webaitex
scripts/install.sh --check                  # platform and dependency summary; changes nothing
```

### 6A. Browser

Install the service in authenticated mode. Do not ask the user about the mode:

```sh
scripts/install.sh --service --auth         # authenticated mode; add --port 9400 to use another port
```

Only if the user explicitly asked for local mode, use `scripts/install.sh --service --local` instead. On an existing installation (an update or a reinstall), pass neither flag: the installer keeps the configured mode (see [section 9](#9-update)).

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

### The desktop apps (Electron Local and Electron Remote)

Both desktop apps are built from the repository's `electron/` directory, a separate npm project with its own `package.json` and lock file. Electron and `@electron/packager` are installed into `electron/node_modules` only. The root project and Browser installations never get them.

```
electron/src/shared/    menus, languages, window and security policy, preload (both apps)
electron/src/local/     Electron Local: starts and stops the WebAiTeX server
electron/src/remote/    Electron Remote: the connection dialog and server check
electron/scripts/       package.mjs (build), icons.js, desktop-config.js (Electron Local settings)
```

`npm run package:local` and `npm run package:remote` build the app for the current platform and architecture into `electron/out/`. Each app contains only its own code: the Remote app has no server-management code at all.

**Apple Silicon Macs download the apps instead of building them.** At every release that changes `electron/`, GitHub Actions builds both apps for Apple Silicon (signed ad hoc) and attaches them to that release: `WebAiTeX-Local-<version>-mac-arm64.zip` and `WebAiTeX-Remote-<version>-mac-arm64.zip`. Use them on an Apple Silicon Mac (`uname -m` prints `arm64`), and download them only from this repository's GitHub Releases. Intel Macs, Linux and Windows build the apps as below. If a release has no zips yet, its workflow run may still be going (`gh run list --workflow desktop.yml`) or may have failed; the maintainer can repeat it for that tag (`gh workflow run desktop.yml -f tag=v<version>`). Don't download them from anywhere else meanwhile.

What both apps do:

- **Security.** The windows run with Chromium's renderer sandbox, context isolation and no Node.js integration. A small preload script reports the page's language to the app and gives the server's own pages (main frame only) a notification bridge: show a notification, tell which one was clicked, and the background setting. Normal TLS certificate validation applies. The window shows only the WebAiTeX server's pages: other links open in the system browser, and pop-ups are limited to the server's own pages. Websites get no permissions except the clipboard, notifications and full screen for the WebAiTeX server.
- **Menus.** There are native menus adapted to each platform: the application menu on macOS, and File, Edit, View, Window and Help on all platforms, with About and Quit (Exit on Windows). The app shows no browser context menu: WebAiTeX shows its own. WebAiTeX sees every key first, so its configurable shortcuts win over menu shortcuts. The menus add no Developer Tools shortcut, no Ctrl+W on Windows or Linux, and no Alt mnemonics (Alt+drag is a WebAiTeX gesture). Standard editing, input methods, accessibility and the built-in terminal work as in a browser.
- **Appearance.** **View → Appearance** chooses System (the default), Light or Dark, like Chrome's Mode setting. It applies to every window at once and to the page, menus, title bar and dialogs, and is saved on this computer with the app's window state. Light or dark is never a server setting.
- **Languages.** The menus, dialogs and messages are available in all WebAiTeX languages (English, Simplified Chinese, Traditional Chinese, Japanese, French and German). They follow WebAiTeX's language setting and switch at once when the user changes it. Before a server page is shown, the app uses the last language, or the system language.
- **Branding.** The apps use the WebAiTeX logo from `branding/` for the window, the Dock or taskbar, the tray or menu bar icon, the macOS `.icns` and the Windows `.ico`. The build generates these icons from the logo.
- **Notifications and background.** WebAiTeX's notifications (agent waiting for input or approval, long tasks finished or still running) appear as native system notifications while the window is minimized, in the background or not in focus, and as workbench popups otherwise. They follow Settings → Notifications (events, pauses, sound), where the app adds its own switches. Clicking one restores the window and opens the repository and conversation. With **Keep Running When the Window Is Closed** (on by default on macOS and Windows, off on Linux), closing the window keeps the app running with a tray or menu bar icon; Quit stops it, and with it the notifications (there is no push service). On Windows the app registers its notification ID for the current user under `HKCU\Software\Classes\AppUserModelId\io.github.kirbyr2.webaitex` (or `.remote`).

### 6B. Electron Local

Electron Local runs the server of a local WebAiTeX checkout while the app is open:

- When the app opens, it starts `node <checkout>/bin/webaitex.js serve --port <port> [--local]` under a small supervisor process, waits for the server, and shows it.
- When the app quits, it stops the server. The supervisor watches a pipe from the app, so the server also stops if the app crashes or is killed.
- If a WebAiTeX server already answers on the port, for example a Browser service, the app shows that server and leaves it running when it quits.
- On Windows, the app runs the supervisor and the server inside WSL 2 through `wsl.exe`, and connects through WSL's localhost forwarding.
- There is no Change Server Address action: the server is always `127.0.0.1` on the port in `desktop.json`.

**Step 1. Build the checkout without a service** (on Windows: inside WSL). If the user is switching from Browser, first remove the service with their consent (`scripts/service.sh uninstall`). Otherwise the app attaches to the service instead of starting its own server.

```sh
cd ~/.local/share/webaitex
scripts/install.sh                          # npm ci, npm run build, link webaitex; no --service
```

**Step 2. Write the settings (`desktop.json`).** Run this in the shell whose `PATH` finds TeX and the AI CLIs, with the Node.js the server should use. The app's own server runs in local mode (`--mode local`, the default); use `--mode auth` only if the user explicitly asks for sign-in on this computer:

```sh
cd ~/.local/share/webaitex
node electron/scripts/desktop-config.js --mode local               # Linux, macOS
node electron/scripts/desktop-config.js --mode local --windows     # Windows: run inside WSL
```

| | File |
| --- | --- |
| Linux | `~/.config/webaitex-desktop/desktop.json` (or under `$XDG_CONFIG_HOME`) |
| macOS | `~/.config/webaitex-desktop/desktop.json` |
| Windows | `%APPDATA%\webaitex-desktop\desktop.json` (`--windows` finds it from WSL) |

The file holds `checkout`, `node`, `path` (the `PATH` the server gets), `port`, `mode` and, on Windows, `wslDistro` (the WSL distribution). On Windows, `checkout`, `node` and `path` are paths inside WSL. The app reads the file at every start, so changing it never requires a rebuild.

**Step 3. Get the app.** On an Apple Silicon Mac, download the desktop version this checkout requires (as in [6D](#6d-install-the-built-desktop-app), with `v=$(node -p "require('./electron/package.json').version")` run in the checkout and `for app in Local`), and skip step 4. On Linux and Intel Macs, build from the same checkout:

```sh
cd ~/.local/share/webaitex/electron
npm ci                                      # Electron and the packager, into electron/node_modules
npm run package:local                       # prints the folder of the app in electron/out/
```

If `npm ci` skipped or failed Electron's download (`node_modules/electron/dist` is missing), run `node node_modules/electron/install.js`.

On Windows, build in **PowerShell** from a Windows-side clone. Only `electron/` and `branding/` are needed, and the build must not run from a `\\wsl$\` path:

```powershell
$src = "$env:LOCALAPPDATA\WebAiTeX\src"
git clone --filter=blob:none --sparse https://github.com/kirbyr2/webaitex.git $src
git -C $src sparse-checkout set electron branding
cd "$src\electron"
npm ci
npm run package:local
```

Use the same revision as the WSL checkout (`git -C $src checkout <tag or commit>` if it is not the latest).

**Step 4. Install the app** as described in [6D](#6d-install-the-built-desktop-app).

**Step 5. Open the app.** The window shows the workbench directly in local mode, or the sign-in page in authenticated mode.

#### Managing Electron Local

| Task | How |
| --- | --- |
| Start the server | Open the app |
| Stop the server | Quit the app (closing its window quits it) |
| Restart the server | Quit and reopen the app |
| Logs | Help → Show Server Log. Linux: `~/.config/webaitex-desktop/electron/logs/backend.log`. macOS: `~/Library/Logs/WebAiTeX/backend.log`. Windows: `%APPDATA%\webaitex-desktop\electron\logs\backend.log`. |
| Port or mode | `desktop.json` ([section 7](#7-switch-the-authentication-mode)) |
| Is a server still running? | `webaitex status` (Windows: `wsl.exe -e webaitex status`, or run it inside WSL). After the app quits it says "Not running", unless a Browser service exists. |

### 6C. Electron Remote

Electron Remote is a client for an existing WebAiTeX server. It installs, starts and stops no server, and does not need the WebAiTeX checkout's server code.

On an Apple Silicon Mac, skip steps 1 to 3: download the desktop version the server requires (`webaitex status` on the server prints it as *Required desktop app version*; it is also `desktopVersion` in `https://<server>/api/auth`) as in [6D](#6d-install-the-built-desktop-app), with `for app in Remote`. No source clone is needed.

**Step 1. Get the source.** Only `electron/` and `branding/` are needed. Linux and Intel Macs:

```sh
git clone --filter=blob:none --sparse https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex-remote/src
git -C ~/.local/share/webaitex-remote/src sparse-checkout set electron branding
```

Windows (PowerShell): the same into `$env:LOCALAPPDATA\WebAiTeX\src` (see [6B, step 3](#6b-electron-local)); both apps can be built from that clone. If the machine already has a full WebAiTeX checkout, you may build from its `electron/` directory instead.

**Step 2. Build the app:**

```sh
cd ~/.local/share/webaitex-remote/src/electron      # Windows: cd "$env:LOCALAPPDATA\WebAiTeX\src\electron"
npm ci
npm run package:remote
```

**Step 3. Install the app** as described in [6D](#6d-install-the-built-desktop-app).

**Step 4. First launch.** The app shows a connection dialog:

- **Protocol**: HTTPS or HTTP.
- **Host**: a domain name, an IPv4 address or an IPv6 address (with or without brackets).
- **Port**: 443 for HTTPS and 80 for HTTP by default; any port from 1 to 65535.

The dialog shows the resulting address, such as `https://[2001:db8::1]:8443/`, and warns about unencrypted HTTP to another computer. **Connect** checks that a WebAiTeX server answers, then opens it. The user signs in on the server's page as in a browser: in authenticated mode, the server shows a `webaitex login <code>` command that the user approves **on the server**. Errors (refused, unknown host, timeout, untrusted certificate, not a WebAiTeX server, a local-mode server on another computer) are explained in the dialog, which offers **Retry** and lets the user edit the address.

The app remembers the address and the sign-in session, and reconnects by itself at the next start. **File → Change Server Address…** opens the dialog again, with the current address filled in and a **Cancel** button.

The server side:

- Remote access needs **authenticated mode** on the server. A local-mode server accepts only its own computer. Electron Remote on that same computer can use it at `http://127.0.0.1:9328`.
- Over a network, put the server behind HTTPS with a certificate that the operating system trusts, for example a reverse proxy with a public certificate (see the README's *Remote access*). Electron Remote never accepts an untrusted certificate. For a private certificate authority, add it to the system's trust store (Linux: the NSS database `~/.pki/nssdb`, with `certutil`; macOS: Keychain Access; Windows: the user's *Trusted Root Certification Authorities*).
- Without a public HTTPS address, use an SSH tunnel to a server that listens on loopback: `ssh -N -L 9328:127.0.0.1:9328 user@server`, then connect to HTTP, `127.0.0.1`, port `9328`.

Settings: `~/.config/webaitex-remote/` on Linux and macOS, `%APPDATA%\webaitex-remote\` on Windows. `state.json` holds the address, the language, the windows, and per server the local root and the cached server root. `electron/` holds the browser data, including the session cookie. The user can sign out on the server's page as usual.

**Paired folders (optional).** If the user keeps the server's files in sync with a folder on this computer, Electron Remote offers after the first sign-in to pair the server's starting directory (`fileBrowserRoot`, or the service user's home directory) with that local folder; then local folders and synced `.webaitex` entries open the same project on the server (README, *Desktop apps*). Leave the choice to the user; WebAiTeX does not sync files, and you do not need to set up syncing.

### 6D. Install the built desktop app

The build prints the app's folder in `electron/out/`. Install it as follows. Replace any previous copy entirely, but never delete the settings folders (`webaitex-desktop`, `webaitex-remote`).

| | Electron Local | Electron Remote |
| --- | --- | --- |
| Built folder | `out/WebAiTeX-<platform>-<arch>` | `out/WebAiTeX Remote-<platform>-<arch>` |
| Executable | `webaitex-desktop` | `webaitex-remote` |
| Linux install folder | `~/.local/share/webaitex-desktop/app` | `~/.local/share/webaitex-remote/app` |
| macOS app | `~/Applications/WebAiTeX.app` | `~/Applications/WebAiTeX Remote.app` |
| Windows install folder | `%LOCALAPPDATA%\Programs\WebAiTeX` | `%LOCALAPPDATA%\Programs\WebAiTeX Remote` |

**Linux.** Set the variables for the app you install, then copy it and add a command and a desktop entry:

```sh
# Electron Local:
NAME="WebAiTeX"; EXE=webaitex-desktop; DIR="$HOME/.local/share/webaitex-desktop"; SRC="$HOME/.local/share/webaitex/electron"
# Electron Remote:
NAME="WebAiTeX Remote"; EXE=webaitex-remote; DIR="$HOME/.local/share/webaitex-remote"; SRC="$HOME/.local/share/webaitex-remote/src/electron"

ARCH=$(node -p process.arch)
rm -rf "$DIR/app" && mkdir -p "$DIR" && cp -a "$SRC/out/$NAME-linux-$ARCH" "$DIR/app"
mkdir -p ~/.local/bin ~/.local/share/applications
ln -sf "$DIR/app/$EXE" ~/.local/bin/$EXE
cat > ~/.local/share/applications/$EXE.desktop <<EOF
[Desktop Entry]
Type=Application
Name=$NAME
Comment=PDF-first LaTeX workbench
Exec="$DIR/app/$EXE" %F
Icon=$DIR/app/icon.png
Terminal=false
Categories=Office;Publishing;
Actions=new-window;

[Desktop Action new-window]
Name=New Window
Exec="$DIR/app/$EXE" --new-window
EOF
```

Then check the Linux requirements.

*The Chromium sandbox.* Start the app once from a terminal (`$EXE`). If it aborts with *"The SUID sandbox helper binary was found, but is not configured correctly"*, unprivileged user namespaces are restricted. That is the case on Ubuntu 23.10 and newer, where `sysctl kernel.apparmor_restrict_unprivileged_userns` prints `1`. Do not use `--no-sandbox`. With the user's consent, add an AppArmor profile for the app's executable. It survives app updates, because the path stays the same:

```sh
sudo tee /etc/apparmor.d/$EXE >/dev/null <<EOF
abi <abi/4.0>,
include <tunables/global>
profile $EXE "$DIR/app/$EXE" flags=(unconfined) {
  userns,
  include if exists <local/$EXE>
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/$EXE
```

The alternative is the SUID helper, which you must set again after every update: `sudo chown root:root "$DIR/app/chrome-sandbox" && sudo chmod 4755 "$DIR/app/chrome-sandbox"`.

*Shared libraries.* `ldd "$DIR/app/$EXE" | grep "not found"` must print nothing. On Debian/Ubuntu, the usual missing packages are `libnss3`, `libgtk-3-0`, `libgbm1`, `libasound2` and `libxss1`. Newer Ubuntu releases add a `t64` suffix to some of them, such as `libgtk-3-0t64` and `libasound2t64`.

**macOS.** The build signs the app ad hoc, which Apple Silicon requires. Copy it with `ditto`, which keeps the signature:

```sh
# Electron Local:  NAME="WebAiTeX";        SRC=~/.local/share/webaitex/electron
# Electron Remote: NAME="WebAiTeX Remote"; SRC=~/.local/share/webaitex-remote/src/electron
mkdir -p ~/Applications
rm -rf ~/Applications/"$NAME.app"
ditto "$SRC/out/$NAME-darwin-$(node -p process.arch)/$NAME.app" ~/Applications/"$NAME.app"
```

Built locally, the app has no quarantine attribute, so Gatekeeper does not block it.

**macOS, downloaded (Apple Silicon).** Set `v` to the desktop version (the version the server requires, see [section 9](#9-update)). The command downloads the zips from the release `v<version>` with `curl` and replaces the apps in `~/Applications`; the settings folders are kept:

```sh
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications
for app in Local Remote; do
  curl -fLO "$base/WebAiTeX-$app-$v-mac-arm64.zip" || break
  name=$([ $app = Local ] && echo "WebAiTeX" || echo "WebAiTeX Remote")
  rm -rf ~/Applications/"$name.app"
  ditto -x -k "WebAiTeX-$app-$v-mac-arm64.zip" ~/Applications
done
```

For one app, write `for app in Local` or `for app in Remote`. `curl` adds no quarantine attribute, so Gatekeeper opens the ad-hoc-signed apps without a prompt. If the user downloaded a zip with a browser instead, remove the attribute after unzipping it into `~/Applications`: `xattr -cr ~/Applications/WebAiTeX*.app`. Never download the apps from anywhere but this repository's GitHub Releases.

**Windows (PowerShell).** Copy the app and add a Start menu shortcut:

```powershell
# Electron Local:  $name = 'WebAiTeX';        $exe = 'webaitex-desktop'
# Electron Remote: $name = 'WebAiTeX Remote'; $exe = 'webaitex-remote'
$dest = "$env:LOCALAPPDATA\Programs\$name"
if (Test-Path $dest) { Remove-Item -Recurse -Force $dest }
Copy-Item -Recurse "$env:LOCALAPPDATA\WebAiTeX\src\electron\out\$name-win32-$(node -p process.arch)" $dest
$lnk = (New-Object -ComObject WScript.Shell).CreateShortcut("$env:APPDATA\Microsoft\Windows\Start Menu\Programs\$name.lnk")
$lnk.TargetPath = "$dest\$exe.exe"; $lnk.WorkingDirectory = $dest; $lnk.Save()
```

The `%F` lets a dock or launcher pass a dropped folder or `.webaitex` entry to the app; the entry declares no MIME types, so it changes no default application. The *New Window* action appears in the launcher's or dock's right-click menu (on macOS the Dock menu, on Windows the taskbar's jump list offer it by themselves).

**Opening from the file manager and links (optional, ask the user).** The installed app can add explicit **Open in WebAiTeX** and **Copy WebAiTeX Link** actions to the file manager and register the `webaitex://` link handler: **File → Show “Open in WebAiTeX” in Finder / File Explorer / the File Manager**. Do not turn it on without the user's consent, and do not register WebAiTeX as the default application for folders by other means. The link handler is registered only when no other program is the default for `webaitex://`; it never replaces one. The app writes:

| | Files or keys |
| --- | --- |
| macOS | `~/Library/Services/Open in WebAiTeX.workflow` and `Copy WebAiTeX Link.workflow` (Electron Remote: `Open in WebAiTeX Remote.workflow`, `Copy WebAiTeX Link (Remote).workflow`), Finder Quick Actions; `webaitex://` is declared in the app's `Info.plist` and made the default only if no other app is |
| Windows | `HKCU\Software\Classes\Directory\shell\WebAiTeX`, `…\Directory\Background\shell\WebAiTeX`, `…\Directory\shell\WebAiTeXCopyLink`, `…\*\shell\WebAiTeXCopyLink`, the ProgID `WebAiTeX.Entry` and `.webaitex\OpenWithProgids` (Remote: `WebAiTeXRemote…`); `.webaitex`'s default only if it had none; `HKCU\Software\Classes\webaitex` only if it did not exist (removed only if it names this edition) |
| Linux | `~/.local/share/applications/<exe>-open.desktop` (hidden; MIME types `application/x-webaitex-entry` and `x-scheme-handler/webaitex`, each made the default with `xdg-mime` only if none is set), `~/.local/share/mime/packages/<exe>-entry.xml`, `~/.local/share/nautilus/scripts/Open in WebAiTeX` and `Copy WebAiTeX Link`, `~/.local/share/kio/servicemenus/<exe>.desktop`, `~/.local/share/nemo/actions/<exe>.nemo_action` and `<exe>-copy-link.nemo_action` |

Check the link handler with a link to the user's server, for example `webaitex://latex.example.org:443/open?repo=papers%2Falgebra`: `open '<link>'` on macOS, `start "" "<link>"` in a Windows command prompt, `xdg-open '<link>'` on Linux (`xdg-mime query default x-scheme-handler/webaitex` names the handler). The app comes to the front and opens the repository, or offers *Open in Browser* for another server.

Turning the item off removes them. They point at the installed executable, so after moving the app, turn the item off and on again. The item is disabled when the app runs from source (`npm run start:*`).

After installing, `electron/node_modules` (about 250 MB) and `electron/build/` can be deleted to save space. `npm ci` brings them back for the next build. Keep `electron/out/` or delete it: the installed copy is independent.

## 7. Switch the authentication mode

Switching never needs a reinstall, an `npm ci` or a rebuild. Settings, repositories, notification channels and share links are kept. Sign-in sessions from authenticated mode stay stored: they are not used in local mode, and they are valid again when the user switches back (subject to their normal expiry).

**Browser.** Rewrite the service's command line and restart it. Run this from the installed checkout:

```sh
scripts/service.sh install --local          # switch to local mode
scripts/service.sh install --auth           # switch to authenticated mode
node bin/webaitex.js status                 # shows "Mode: local" or "Mode: authenticated"
```

`scripts/service.sh install` only rewrites the systemd unit or LaunchAgent and restarts the service. It keeps the port and does not touch the build. A server started by hand takes the mode from its command line: `webaitex serve --local` for local mode, or `webaitex serve` for authenticated mode. `WEBAITEX_MODE=local` does the same as `--local`.

**Electron Local.** Change `mode` in `desktop.json`, then quit and reopen the app:

```sh
cd ~/.local/share/webaitex
node electron/scripts/desktop-config.js --mode auth            # or --mode local; add --windows inside WSL for the Windows app
```

Only `mode` changes; the other settings stay as they are. For a single launch, the environment variable `WEBAITEX_DESKTOP_MODE=auth` (or `local`) overrides the file, and `WEBAITEX_DESKTOP_PORT` overrides the port. The app does not need to be rebuilt.

**Electron Remote** has no mode of its own: it uses the server's. Switch the server as above. To use another server, use **File → Change Server Address…**.

## 8. Verify

Run the checks for the installed option and report each result.

1. **Versions and server** (Browser, Electron Local): from the checkout, run these commands while the service runs or the app is open (Windows: inside WSL):

   ```sh
   node bin/webaitex.js --version            # the checkout's version
   node bin/webaitex.js status               # the running server: version, mode, address
   ```

   The version that `status` reports must match `--version`. If it does not, the server still runs old code: restart the service, or quit and reopen the app. The web interface shows the running server's version beside the logo on the sign-in screen, in the repository overview (with the sidebar and the document workspace hidden) and, on a phone, at the bottom of the drawer.

   `status` also prints the *Required desktop app version*: each server requires exactly one desktop app version, `electron/package.json`'s version in the server's own release (also `desktopVersion` in `GET /api/auth`, before sign-in). It is often older than the server version, because a release that changes only the server keeps it.

   The desktop apps' About (**Help → About** on Windows and Linux, the app menu on macOS) shows *Desktop app* (the version the app was built from), *Connected server* (the version the server reports; *not available* while it does not answer), the required desktop app version, and whether the app matches it. Only the exact version matches, older or newer. On a mismatch the app shows one dialog per launch with the commands for this computer ([section 9](#9-update)): build the app from the server's release.

2. **Mode** (Browser, Electron Local):

   ```sh
   curl -s http://127.0.0.1:9328/api/auth   # "mode":"local" or "mode":"auth"
   ```

   - **Local mode:** the response says `"authenticated":true`, and the browser or app window shows the workbench (the repository browser) without a sign-in page. A request with a foreign `Host` header must be refused:
     `curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: example.com' http://127.0.0.1:9328/api/auth` prints `403`.
   - **Authenticated mode:** the browser or app window shows a sign-in page with a command `webaitex login <code>`. The **user** runs it in a terminal on the machine, checks the details, approves, and pastes the response code. Do not approve sign-ins on the user's behalf. If the user wants passkeys, point them to Settings → Login and Security → Passkeys (README, *Passkeys*): they need HTTPS on a domain name, so you cannot set them up for a server reached only by IP address or SSH tunnel. Never register a passkey for the user.

3. **Interface:** the user confirms that the UI loads in their browser (on Windows, the Windows browser) or in the app window, and that the menus are in the WebAiTeX language. Changing the language in Settings → UI → General changes the menus at once.

4. **Electron Local lifecycle:** with the app open, `webaitex status` reports a running server. After the user quits the app, it reports "Not running" within a few seconds, and `pgrep -f 'webaitex.js serve'` prints nothing (Windows: run both inside WSL). There is no File → Change Server Address… item.

5. **Electron Remote:** on first launch the connection dialog appears. After the user connects and signs in, quitting and reopening the app goes straight to the server, still signed in. File → Change Server Address… shows the saved address, the cached server root and this computer's root. A wrong port shows an error with Retry. No WebAiTeX server, TeX, Python or AI CLI was installed for it. With passkeys set up on the server, **Use a passkey in your browser** on the sign-in page opens the default browser; both show the same code, and approving there signs the app in. The one-time code always works.

   **Opening projects (both desktop apps):** ask the user to try these, and report what they observed (these could not be tested in Electron on real desktops when WebAiTeX was developed; only with unit tests and a simulated bridge in a browser):
   - Electron Local: the home screen shows *Open a project*, without a file browser. **File → Open Repository or Folder…** opens the system's folder dialog; **Cancel** does nothing; choosing a repository opens it. **File → New Git Repository…** on an empty folder, with *Create .latexmkrc* checked, creates `.git`, `.gitignore`, `.latexmkrc` and an empty `.webaitex`, and opens the repository. **File → Open Recent** lists it. On Windows, try one folder on a drive and one under `\\wsl.localhost\<distribution>`.
   - Electron Remote: **File → Root…** sets this computer's root (the synced folder that holds the same tree as the server root). Then double-clicking a synced `.webaitex` (or **File → Open Synced Folder…**) opens the same project on the server. An upgrade from 0.2.6 turns the paired folder into the local root.
   - With the file-manager item on, the file manager offers “Open in WebAiTeX” for a folder and “Copy WebAiTeX Link” for files and folders inside the root.
   - **Multiple windows:** **File → New Window** opens a second window; opening a project already shown in one window focuses that window; quitting and reopening restores the windows. In Electron Remote, all windows show the same server and sign-in.

   **Notifications (both desktop apps, optional):** ask the user to minimize the window and send a short task to an agent, or wait for an approval request. A system notification should appear; clicking it should bring the window back to that conversation. On macOS the first notification may first need permission in System Settings → Notifications. Report what the user observed: notification delivery could not be tested when WebAiTeX was developed, except with stand-ins for Electron.

6. **TeX** (Browser, Electron Local, if installed):
   - Check that `latexmk -v` and `kpsewhich article.cls` work in the server's environment. WebAiTeX shows the detected tools under Settings → LaTeX → LaTeX environment.
   - For an end-to-end check, create a small test repository, for example `~/webaitex-test` with `git init` and a `main.tex` containing `\documentclass{article}\begin{document}Hello $x^2$.\end{document}`. Open it in WebAiTeX and confirm that the PDF builds.
   - Then Cmd/Ctrl+click in the PDF: it should jump to the source line (SyncTeX).
   - Delete the test repository afterwards if the user wishes.

7. **AI CLIs** (if installed): Settings → Agents shows each CLI as found and signed in. Sending a first message uses the user's quota, so ask before you do it.

8. **Terminal:** the Terminal panel opens a shell in a repository. This needs `python3` on the server.

9. **Restart resilience:**
   - Browser: run `scripts/service.sh restart`, then `node bin/webaitex.js status`. On Linux, check that `loginctl show-user "$USER" -p Linger` says `yes`, if the user wants the service to run without a login session.
   - Electron Local and Electron Remote: quit and reopen the app.

## 9. Update

The server and the desktop apps have separate versions, and each server requires exactly one desktop app version: `electron/package.json`'s version in the server's own release. Find it with `webaitex status` (*Required desktop app version*) on the server's machine, in the desktop app's About, or in `GET /api/auth` (`desktopVersion`). A server release that changes only the server keeps the previous desktop version, so the app needs no rebuild; a release that changes `electron/` sets it to the new server version, so every desktop app must be rebuilt. When they don't match, the app shows a dialog once per launch with these steps for this computer, and suggests handing them to a coding agent with “Update WebAiTeX following INSTALL_AGENT.md section 9”.

**Install the exact desktop release a server requires.** On an Apple Silicon Mac, download that version from GitHub Releases as in [6D](#6d-install-the-built-desktop-app): the release `v<required version>` carries the apps. Elsewhere, build the app from the server's own release, the tag `v<server version>` (for example `v0.2.10`): its `electron/` is exactly the version that server requires, even when the installed app is newer than the server. Electron Local builds from the checkout that runs its server, which is that release once the server is updated. Electron Remote builds in its source clone: `git fetch --tags && git checkout --detach v<server version>`, then `npm ci && npm run package:remote` in `electron/`, and install it as in [6D](#6d-install-the-built-desktop-app).

WebAiTeX doesn't migrate data from older versions. If something left by an older version misbehaves after an update, reinstall and delete the `.webaitex-local/` folder in each repository (the user's tabs, drafts and per-repository settings start fresh). `.webaitex` project entries are the user's own files: leave them.

Updates keep the authentication mode and all settings. Do not pass `--local` or `--auth`, and do not change `mode` in `desktop.json`, unless the user asks for a different mode.

1. Find the installed checkout or source clone:
   - Browser: the `ExecStart` line of `~/.config/systemd/user/webaitex.service`, or `ProgramArguments` in the macOS plist.
   - Electron Local: `checkout` in `desktop.json` (on Windows also the Windows-side clone, `%LOCALAPPDATA%\WebAiTeX\src`).
   - Electron Remote: `~/.local/share/webaitex-remote/src` (Windows: `%LOCALAPPDATA%\WebAiTeX\src`).
2. Check its state: `git status --short`, `git branch -vv`, `git log -1 --oneline`. If there are local changes, do not discard them. Ask the user, or stash them with a descriptive message and report it.
3. Get the requested revision. Use `git pull --ff-only` for the current branch, or `git fetch --tags && git checkout <tag>` for a specific release. Keep the Windows-side clone at the same revision as the WSL checkout.
4. Rebuild and restart:
   - **Browser:** `scripts/install.sh --service`. It rebuilds, keeps the existing mode and port, and restarts the service.
   - **Electron Local:** ask the user to quit the app. Run `scripts/install.sh` (without `--service`; on Windows, inside WSL). On an Apple Silicon Mac, then download the version the checkout requires as in [6D](#6d-install-the-built-desktop-app) (`v=$(node -p "require('./electron/package.json').version")` in the checkout, `for app in Local`). Elsewhere, rebuild the app (`cd electron && npm ci && npm run package:local`, on Windows from the Windows-side clone) and install it again as in [6D](#6d-install-the-built-desktop-app). `desktop.json`, including its mode, is untouched. Reopen the app.
   - **Electron Remote:** ask the user to quit the app. On an Apple Silicon Mac, download the server's required version as in [6D](#6d-install-the-built-desktop-app) (`for app in Remote`). Elsewhere, in its source clone, check out the connected server's release (`git fetch --tags && git checkout --detach v<server version>`; `webaitex status` on the server prints the version), run `npm ci && npm run package:remote` in `electron/`, and install it again as in [6D](#6d-install-the-built-desktop-app). The server address and the sign-in session are kept.
5. Verify as in [section 8](#8-verify). For Browser and Electron Local, the running version from `webaitex status` must be the new one. For a desktop app, About must say it matches the server.
6. If the update fails, check out the previous commit (recorded in step 2) and rebuild as in step 4.

Electron's version is pinned in `electron/package.json` and `electron/package-lock.json`. It changes with WebAiTeX releases: do not upgrade it on your own.

**Upgrading from the 0.2.1 Electron wrapper.** WebAiTeX 0.2.1 had you create a wrapper project in `~/.local/share/webaitex-desktop` (`package.json`, `main.js`, `node_modules`) and, on macOS, a bundle packaged from it. Electron Local replaces it and reads the same settings: `~/.config/webaitex-desktop/desktop.json` (mode, port, paths) and the Electron data next to it are kept as they are. With the user's consent:

1. Quit the app, and update and rebuild the checkout as above.
2. Linux: delete the old wrapper files (`rm -rf ~/.local/share/webaitex-desktop/{package.json,package-lock.json,main.js,node_modules,build}`), then build and install Electron Local as in [6B](#6b-electron-local) step 3 and [6D](#6d-install-the-built-desktop-app). 6D replaces the command `~/.local/bin/webaitex-desktop`. Remove the old desktop entry `~/.local/share/applications/webaitex.desktop`, since 6D writes `webaitex-desktop.desktop`. If you created the AppArmor profile `/etc/apparmor.d/webaitex-desktop` for the old path, rewrite it for the new executable as in 6D.
3. macOS: delete `~/.local/share/webaitex-desktop` (the old wrapper project), then build and install Electron Local. `~/Applications/WebAiTeX.app` is replaced.
4. Windows: the 0.2.1 wrapper ran inside WSL (WSLg). Remove it inside WSL as on Linux, then build the native Windows app as in [6B](#6b-electron-local). Write the Windows settings with `node electron/scripts/desktop-config.js --windows` inside WSL; add `--mode auth` if the old `desktop.json` said `"mode": "auth"`.

The update keeps settings, sessions, passkeys, notification channels, share links, repositories, `.webaitex-local/` state, `.webaitex` project entries, the desktop apps' settings (including Electron Remote's local root, which replaces the paired folders, the recent list and the open windows) and the CLIs' credentials. A file-manager integration the user turned on stays; if the app moved to another folder, turn the item off and on again. In authenticated mode, browsers and Electron Remote stay signed in, but pending sign-in requests are discarded by the server's restart.

## 10. Uninstall

Browser:

```sh
scripts/service.sh uninstall              # stop and remove the service
```

First, in each desktop app, turn off **File → Show “Open in WebAiTeX” in …** if it is on. If the app is already gone, remove what it added by hand (section [6D](#6d-install-the-built-desktop-app) lists it), for example on Linux `rm -f ~/.local/share/applications/webaitex-desktop-open.desktop ~/.local/share/mime/packages/webaitex-desktop-entry.xml ~/.local/share/kio/servicemenus/webaitex-desktop.desktop ~/.local/share/nemo/actions/webaitex-desktop.nemo_action "$HOME/.local/share/nautilus/scripts/Open in WebAiTeX"` and `update-mime-database ~/.local/share/mime`, on macOS `rm -rf ~/Library/Services/"Open in WebAiTeX.workflow"`, and on Windows the registry keys below.

Electron Local (quit the app first):

```sh
rm -rf ~/.local/share/webaitex-desktop ~/.config/webaitex-desktop                 # Linux: the app and its settings
rm -f ~/.local/bin/webaitex-desktop ~/.local/share/applications/webaitex-desktop.desktop
sudo rm -f /etc/apparmor.d/webaitex-desktop                                       # if you created it (ask first)
rm -rf ~/Applications/WebAiTeX.app ~/.config/webaitex-desktop ~/Library/Logs/WebAiTeX   # macOS
```

Electron Remote (quit the app first; this also removes its sign-in session):

```sh
rm -rf ~/.local/share/webaitex-remote ~/.config/webaitex-remote                   # Linux: the app, source and settings
rm -f ~/.local/bin/webaitex-remote ~/.local/share/applications/webaitex-remote.desktop
sudo rm -f /etc/apparmor.d/webaitex-remote                                        # if you created it (ask first)
rm -rf ~/Applications/"WebAiTeX Remote.app" ~/.local/share/webaitex-remote ~/.config/webaitex-remote "$HOME/Library/Logs/WebAiTeX Remote"   # macOS
```

Windows (PowerShell), for either app:

```powershell
$name = 'WebAiTeX'   # or 'WebAiTeX Remote'
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\Programs\$name", "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\$name.lnk"
Remove-Item -Recurse -Force "$env:APPDATA\webaitex-desktop"      # Electron Local's settings, or "$env:APPDATA\webaitex-remote"
Remove-Item -Recurse -Force "$env:LOCALAPPDATA\WebAiTeX\src"     # the source clone, if no other app needs it
Remove-Item -Recurse -Force "HKCU:\Software\Classes\AppUserModelId\io.github.kirbyr2.webaitex" -ErrorAction SilentlyContinue   # notification ID; ".remote" for Electron Remote
# "Open in WebAiTeX", if the app could not remove it (Electron Remote: WebAiTeXRemote and WebAiTeXRemote.Entry):
$key = 'WebAiTeX'
Remove-Item -Recurse -Force "HKCU:\Software\Classes\Directory\shell\$key", "HKCU:\Software\Classes\Directory\Background\shell\$key", "HKCU:\Software\Classes\$key.Entry" -ErrorAction SilentlyContinue
Remove-ItemProperty "HKCU:\Software\Classes\.webaitex\OpenWithProgids" -Name "$key.Entry" -ErrorAction SilentlyContinue
```

The WebAiTeX server (Browser and Electron Local; on Windows inside WSL):

```sh
rm ~/.local/bin/webaitex
rm -rf ~/.local/share/webaitex            # the program
rm -rf ~/.config/webaitex                 # settings, sessions, environment file (ask first)
```

Repositories keep WebAiTeX's state in `.webaitex-local/`, which Git ignores. Remove those folders only if the user asks. Remove the Windows logon task, if you created one.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `systemctl --user` fails under WSL | systemd is not enabled. See [Windows](#windows), step 4. |
| `systemctl --user` fails over SSH on Linux | There is no user manager without a login session. Run `loginctl enable-linger "$USER"` (`sudo` may be needed), then log in again. |
| The service starts and stops at once | Read `scripts/service.sh logs`. Common causes: the port is in use (use `--port`); local mode with `--host` set to a non-loopback address; `dist/` was not built (rerun the installer). |
| `webaitex status` says "Not running" while the page works | The configuration directory path is too long for a Unix socket (about 100 characters), or the status command used a different `WEBAITEX_CONFIG_DIR` than the server. |
| Local mode answers 403 | The request came from another computer, through a proxy, with a foreign `Host` name, or from another user account (Linux). Open `http://127.0.0.1:<port>` or `http://localhost:<port>` on the same computer. For remote access, use authenticated mode. |
| WSL: Windows cannot connect to the server | Check `wsl -l -v` (version 2, running), and test `curl.exe http://127.0.0.1:9328/api/auth` in PowerShell. If localhost forwarding is disabled in `%UserProfile%\.wslconfig` (`localhostForwarding=false`), re-enable it. In mirrored networking mode, a refused local-mode request means that Windows traffic does not arrive as loopback: use NAT mode or authenticated mode. |
| macOS: `launchctl bootstrap` fails with error 5 | The job was still unloading. Run `scripts/service.sh install` again. Over SSH without a GUI login, the script uses the `user/<uid>` domain. |
| `npm ci` in `electron/` fails with an engine error | Electron's build tools need Node.js 22.12 or newer on the machine that builds the app. |
| Electron aborts: "SUID sandbox helper … not configured correctly" | Linux user namespaces are restricted. Add the AppArmor profile or the SUID fix from [6D](#6d-install-the-built-desktop-app). Do not use `--no-sandbox`. |
| Electron: "error while loading shared libraries" | Install the libraries that `ldd <app>/<executable> \| grep "not found"` lists. |
| Electron Local shows an error dialog at start | Read the server log (Help → Show Server Log, or the paths in [Managing Electron Local](#managing-electron-local)). Common causes: a wrong `checkout` or `node` in `desktop.json`, `dist/` not built (run `scripts/install.sh`), or the port used by another program. |
| Electron Local on Windows: "wsl.exe" errors or the server never starts | Check `wsl -l -v` and the `wslDistro` name in `desktop.json`. Run `wsl.exe -d <distro> --exec <node> <checkout>/bin/webaitex.js --version` in PowerShell with the values from `desktop.json`. Regenerate the file inside WSL with `desktop-config.js --windows --refresh`. |
| Electron Local shows a different mode than `desktop.json` | A Browser service, or another server, already runs on the port. The app attaches to it. Remove the service (`scripts/service.sh uninstall`), or set another port (`desktop-config.js --port 9400`). |
| Electron Remote: "certificate is not trusted" | The server's certificate is self-signed, expired, or for another name. Fix the certificate, or add the private certificate authority to the system trust store (see [6C](#6c-electron-remote)). Do not disable certificate checks. |
| Electron Remote: "runs in local mode" | The server accepts only its own computer. Switch it to authenticated mode, or use an SSH tunnel and connect to `127.0.0.1`. |
| Electron Remote: "not a WebAiTeX server (HTTP 301/302/404)" | The address points to something else, such as a reverse proxy that redirects HTTP to HTTPS (choose HTTPS and port 443), or another site on that port. |
| macOS: the app does not open after installing | Sign it again ad hoc (`codesign --force --deep --sign - ~/Applications/WebAiTeX.app`), and check that it was built on this Mac for its own architecture. |
| 403 `Cross-origin request rejected` when signing in or saving, behind a proxy on a port other than 443 | The proxy drops the port from `Host` (nginx's `$host` does). Use `proxy_set_header Host $http_host;` and reload the proxy. The sign-in page names the mismatch. |
| Locked out after changing the host, port, proxy, cookie or passkey settings in web Settings | Over SSH, restore the value with `webaitex config set <key> <value>` (or `webaitex config unset <key>` for the default), for example `webaitex config set port 9328`, then `scripts/service.sh restart`. `webaitex config get <key>` shows the saved value. |
| A `webaitex://` link opens the wrong edition | Both editions register the scheme and the system picks one; that app hands a link for the other edition's server over to it, if the other edition has run once since it was installed. Start the other edition once, or make the right one the default (Linux: `xdg-mime default <exe>-open.desktop x-scheme-handler/webaitex`). |
| A `webaitex://` link does nothing | Another program owns the scheme (the app never replaces it), or the file-manager item is off. Check with `xdg-mime query default x-scheme-handler/webaitex` (Linux), `HKCU\Software\Classes\webaitex` (Windows), or turn the item off and on (macOS). |
| A link for an unknown server | The app offers *Open in Browser*, and Electron Remote *Connect to This Server…* after a confirmation that shows the address. It never switches servers silently. |
| The browser no longer hands links to the app | The user chose *Stop opening links in the app*, or the browser's “always allow” was revoked. Open a direct link and choose *Always open in the app* again. |
| Papers do not build | TeX is not on the server's `PATH`. Set Settings → LaTeX → LaTeX environment → TeX bin directory, or fix `PATH` and set up again (Browser: rerun `scripts/install.sh --service`; Electron Local: `desktop-config.js --refresh`). |
| An AI CLI is "not found" | It was installed after setup. Set up again as above, or set `claudePath` or `codexPath` in the configuration. |
| Apple Silicon is slow, or esbuild fails | Node.js is an x64 build under Rosetta. Install arm64 Node.js, delete `node_modules`, and rerun the installer. |

## 11. Final report

Finish with a short report to the user that covers:

- **Option:** Browser, Electron Local or Electron Remote.
- **Platform:** the OS, the architecture, and the Node.js version and its path (on Windows, for the Electron options, also the Windows Node.js used to build).
- **Mode and address:** the authentication mode, the URL or app location, how to sign in (authenticated mode), and how to switch modes (section 7). For Electron Remote, the server the user connected to, if they did.
- **Running it:** for Browser, the service manager, the definition file, and the commands to start, stop, restart and view logs. For the Electron options, the installed app, the launcher or shortcut, the settings folder (`desktop.json` for Electron Local), the log, and any sandbox fix you applied.
- **Components:** what you installed or reused (TeX distribution and its bin directory, Claude Code, Codex, bubblewrap, Electron version) and where. For Electron Remote, confirm that nothing else was installed.
- **Proxy:** the proxy configuration, without secrets.
- **Verification:** each check from [section 8](#8-verify) with its result. List anything you could not verify, with the reason, and what the user still has to do (CLI sign-in, sign-in approval, Windows logon task).
