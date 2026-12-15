# WebAiTeX installation guide for coding agents

This guide is for a coding agent (Claude Code, Codex or similar) that installs, configures, updates or verifies WebAiTeX on the user's machine. Follow it in order. People have their own, shorter guide, [docs/install/en.md](docs/install/en.md) (also in other languages under `docs/install/`); the [README](README.md) is the main user documentation.

The WebAiTeX **server and web app are installed from source**: there are no prebuilt packages or installers for them, and you must not download any. You install the dependencies and build them on the target machine. **The desktop app, WebAiTeX, is downloaded** from this repository's GitHub Releases (`https://github.com/kirbyr2/webaitex/releases`) and from nowhere else ([6B](#6b-the-desktop-app)): macOS (Apple Silicon and Intel), Windows (x64 and arm64) and Linux (x86_64 and aarch64).

What there is:

- **The server.** It runs the web app, the builds, the agents and the terminal. It runs on the user's computer, on a VPS, or both.
- **The desktop app** (optional). One app, for every server: it keeps a list of servers, each window shows one of them, and for a server on this computer it can start the server itself (*Run this server with the app*) and stop it when its last window closes. The user usually has it already: most people download the app first, and then ask you for a server.
- **A browser** works with any server too: a server installed as a background service (systemd or launchd) is opened at its address.

## Ground rules

- Install everything as the ordinary user who will run WebAiTeX. WebAiTeX refuses to run as root, and its scripts never use `sudo`.
- Before you run anything that needs administrator rights (system packages, WSL installation, MacTeX, a reverse proxy, the Electron sandbox fix on Linux), tell the user what it does and get their consent. If you cannot answer a password prompt, give the user the exact command to run, or ask them to run it with `! <command>` in your session.
- **Never handle credentials.** The user signs in to Claude Code, Codex and WebAiTeX. Do not read, copy or print tokens or cookies, and never put credentials in the WebAiTeX checkout. Proxy URLs may contain passwords: do not echo them back.
- **Do not choose the configuration for the user.** Ask, and wait for the answer.
- **Do not ask about the authentication mode for a VPS or a background service.** It is authenticated mode. Local mode is only for a server on this computer that the desktop app runs; a service never uses it.
- **Do not install the desktop app unless the user asks.** The user has it already, as a rule. Never build it from source: it is downloaded.
- **Keep Electron in `electron/`.** Electron and its build tools are dependencies of `electron/package.json` only. Never add them to the root `package.json`, and never run `npm install` in `electron/` for an installation. Do not commit build output or `node_modules`.
- **Keep the security defaults.** Never start Electron with `--no-sandbox`, never disable TLS certificate checks (`--ignore-certificate-errors`, `NODE_TLS_REJECT_UNAUTHORIZED=0`), and never change the app's web preferences. Do not change WebAiTeX's branding.
- Preserve existing state when you reinstall or update: the configuration directory (`~/.config/webaitex/`, including the server's `trash/`), the repositories and their `.webaitex-local/` folders (including each repository's `trash/`), the AI CLIs' own state (`~/.claude*`, `~/.codex`), the desktop app's settings (`~/.config/webaitex-desktop`, `%APPDATA%\webaitex-desktop` on Windows) and any local changes in the checkout.
- Reuse tools that are already installed when they meet the requirements. Do not install a second Node.js, TeX distribution or CLI unless the existing one is unusable, and if so, say why.
- At the end, report what you installed, what you changed, what you verified, what the user has to do, and exactly what to enter in the app (see [Final report](#11-final-report)).

### Are you running inside WebAiTeX?

If you are running inside WebAiTeX (its Claude Code or Codex panel, or its Terminal), restarting the server or reinstalling the service kills your own process. Quitting the desktop app has the same effect when the app runs this server. Check first:

```sh
echo "${WEBAITEX_TERMINAL:-}"                     # 1 inside the WebAiTeX terminal
cat /proc/self/cgroup 2>/dev/null | grep -i webaitex  # Linux/WSL: a webaitex.service cgroup
ps -o command= -p "$PPID"                         # macOS/Linux: look for bin/webaitex.js up the process tree
```

If you are inside WebAiTeX, do not restart or reinstall the service, quit the app, or update the running checkout. Prepare everything else, then give the user the exact commands to run in a separate terminal.

## 1. Choose the configuration with the user

Ask before you install. Give the user the options and what each means; do not answer for them.

**Most often: a server for the desktop app.** The user has the app (or will download it) and needs a server for it. Ask where:

| | On this computer | On a VPS |
| --- | --- | --- |
| What you install | The checkout at `~/.local/share/webaitex` with `scripts/install.sh`, and its prerequisites | The same, plus `scripts/install.sh --service`, HTTPS for a domain and the passkey domain |
| Who starts the server | The app (*Run this server with the app*): it starts when a window connects and stops 30 seconds after the last one closes | A background service (systemd), always |
| Authentication | Local mode (the app starts it with `--local`; only this computer) | Authenticated mode: a passkey, or a one-time code approved over SSH |
| What the user enters in the app | `http://127.0.0.1:<port>`, *Run this server with the app* on, and the checkout | The `https://` address |
| Windows | The checkout inside WSL 2 (the default distribution); the app is a Windows app | — |
| Follow | [6C](#6c-a-server-on-this-computer) | [6A](#6a-the-service) and [6D](#6d-a-server-on-a-vps) |

No service is needed on this computer: the app starts the server. Install one there only if the user wants the server running without the app (to open it in a browser, or from a phone): then follow [6A](#6a-the-service) as well. A service runs in authenticated mode, so the user adds it to the app as **Another server** at `http://127.0.0.1:<its port>`, next to This computer on another port. The app refuses to save a server whose mode doesn't match the kind chosen for it.

**Other configurations.**

- **A server for browsers only** (on this computer or a VPS): [6A](#6a-the-service), authenticated mode; on a VPS with [6D](#6d-a-server-on-a-vps)'s HTTPS.
- **Only the desktop app**, for an existing server: [6B](#6b-the-desktop-app); install nothing else.

A headless server or VPS has no desktop: the desktop app is never installed there.

**Authentication mode: do not ask.** It follows from the configuration:

- **A VPS or a background service: authenticated mode.** A browser, phone or the desktop app signs in with a one-time code that the user approves in a terminal (`webaitex login <code>`), or with a passkey once passkeys are set up (README, *Passkeys*).
- **A server the desktop app runs on this computer: local mode**, started by the app with `--local`. There is no sign-in, and only this computer can connect.

In the desktop app the user chooses the kind when adding a server, and it must match the mode the server reports: a local-mode server is **This computer**, an authenticated-mode server is **Another server**, whatever its address (`127.0.0.1` through a tunnel included). The app checks the mode before it saves the server and on every connection. A service always runs in authenticated mode. To use WebAiTeX from a browser or a phone on this computer, install a service and add it to the desktop app at `127.0.0.1:<its port>`: it is Another server, signs in by command approval, and runs alongside the server the app starts on another port.

**Other choices.**

| Choice | Options | Suggestion to offer |
| --- | --- | --- |
| Port | Default `9328` | Keep the default unless it is in use. |
| AI CLIs | Claude Code, Codex, both, or neither | What the user has subscriptions for. |
| TeX | Existing distribution, TeX Live / MacTeX (full), or TinyTeX (small) | Reuse an existing one. Otherwise a full TeX Live or MacTeX if disk space allows (about 5–8 GB), or TinyTeX. |
| Proxy | None, or an HTTP(S) proxy URL | Only if the user needs one to reach the AI services or the package registries. |
| Install location | `~/.local/share/webaitex` | Keep the default: the app looks there first. |
| VPS: the address | A domain with HTTPS (needed for passkeys), or Tailscale for devices that are all the user's | A domain the user owns, with a DNS record pointing at the VPS. |

## 2. Detect the environment

On Linux, macOS and inside WSL, run these commands and record the results:

```sh
uname -s; uname -m                       # Linux | Darwin; x86_64 | aarch64 | arm64
cat /etc/os-release 2>/dev/null | head -3 # Linux distribution
cat /proc/sys/kernel/osrelease 2>/dev/null  # contains "microsoft-standard-WSL2" under WSL 2
sysctl -n hw.optional.arm64 2>/dev/null  # macOS: 1 on Apple Silicon (even in a Rosetta shell)
id -u; echo "$SHELL"
node -v; node -p process.arch; npm -v; git --version; python3 --version
command -v latexmk synctex kpsewhich pdflatex claude codex bwrap
```

From the repository root, `scripts/install.sh --check` prints the same summary and installs nothing.

On Windows, also run in PowerShell:

```powershell
$env:PROCESSOR_ARCHITECTURE              # AMD64 or ARM64
wsl --status; wsl --list --verbose       # a server on this computer: a WSL 2 distribution, the default one marked *
```

| Target | Server as a service | Server run by the desktop app | Desktop app (download) |
| --- | --- | --- | --- |
| Linux x86_64 / aarch64 | systemd user unit | yes | yes |
| macOS Intel / Apple Silicon | launchd LaunchAgent | yes | yes |
| Windows x64 / ARM64 | systemd inside WSL 2 | yes, inside WSL 2 (the default distribution) | yes (installer) |

Use the architecture of the environment that actually runs the program. On Apple Silicon, `node -p process.arch` must print `arm64`. If it prints `x64`, Node.js is an Intel build running under emulation: install the arm64 build. Never copy `node_modules` or `dist/` between machines or architectures. `npm ci` fetches the right builds for the machine it runs on.

## 3. Install the prerequisites

### Check Git, Node.js and TeX first

Every installation of a server, on this computer or on a VPS, checks these three **before installing the backend**, installs whatever is missing (as described below for each platform), and checks again afterwards. Don't go on until all three pass:

1. **Git:** `git --version`. On macOS, when it reports missing developer tools, run `xcode-select --install`, ask the user to confirm the system dialog, and continue only once `git --version` works.
2. **Node.js:** `node --version`, at the version in the root `package.json`'s `engines` (currently 20 or newer).
3. **TeX:** `latexmk`, `synctex`, `kpsewhich` and the engines the user needs (at least `pdflatex`) are all found in a login shell: `$SHELL -l -i -c 'command -v latexmk synctex kpsewhich pdflatex'`. TeX is not optional. For a large installation or one that needs an administrator password (such as MacTeX), tell the user first and let them confirm.

Report the versions of all three in the [final report](#11-final-report).

What a server needs (the desktop app alone needs nothing):

| | Server |
| --- | --- |
| Git | yes |
| Node.js with npm | the version in the root `package.json`'s `engines` (currently 20 or newer); the app checks it before it starts the server |
| Python 3.9 or newer | yes (the terminal) |
| TeX distribution | yes: `latexmk`, `synctex`, `kpsewhich` and at least `pdflatex` |
| AI CLIs, bubblewrap | optional |
| Windows | everything inside WSL 2 |

Details:

- **Node.js.** The current Node.js LTS release is recommended.
- **TeX** with `latexmk`, `synctex`, `kpsewhich` and the engines the user needs (at least `pdflatex`; `xelatex`, `lualatex` as needed). It is required: check it with Git and Node.js before installing the backend.
- **bubblewrap** (`bwrap`, Linux and WSL only) confines Claude Code's writes to the repository.
- **A server the app runs reads the user's login shell.** The app starts it with the `PATH` (and proxy variables) of `$SHELL -l -i` (on Windows: `bash -lic` in the default WSL distribution). So Node.js, TeX and the CLIs must be on the `PATH` of a new login shell: put nvm, Homebrew and TeX into `~/.zprofile`, `~/.bash_profile`, `~/.profile` or the shell's rc file as their installers say, then check with `$SHELL -l -i -c 'command -v node latexmk claude codex'`.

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

If the distribution's Node.js is older than the required version, or missing, install a current LTS release. Use one of these:

- **nvm**, without sudo: install it [as its README describes](https://github.com/nvm-sh/nvm#installing-and-updating), then run `nvm install --lts`.
- **The official binaries** from <https://nodejs.org/>.
- **NodeSource** packages.

With nvm, Node.js lives under `~/.nvm`. A service records the absolute path of the `node` it was set up with: after switching Node.js versions, set it up again (`scripts/install.sh --service`). A server the app runs uses the `node` of the login shell at each start.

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

1. Check `git --version`. If it reports missing developer tools, run `xcode-select --install`, ask the user to confirm the system dialog that opens, wait for the installation to finish, and check `git --version` again before you continue. The Command Line Tools provide Git and Python 3.
2. Install Node.js with [Homebrew](https://brew.sh/) (`brew install node`) or the official installer from <https://nodejs.org/>. Homebrew lives in `/opt/homebrew` on Apple Silicon and in `/usr/local` on Intel. Make sure the right `brew shellenv` runs in `~/.zprofile`, so that a login shell finds it.
3. TeX: [MacTeX](https://tug.org/mactex/) (`brew install --cask mactex-no-gui`, which needs an administrator password and about 5 GB: ask the user first), or TinyTeX as above (in `~/Library/TinyTeX`). MacTeX puts its programs in `/Library/TeX/texbin` and adds it to the login shell's `PATH` (`/etc/paths.d/TeX`). A service adds that directory to WebAiTeX's `PATH`.
4. bubblewrap does not exist on macOS. Claude Code then runs without WebAiTeX's write confinement. Codex uses its own macOS sandbox. Tell the user about this.

### Windows

The server runs entirely inside WSL 2; the desktop app is a Windows app and needs no WSL of its own.

1. In PowerShell, check for WSL: `wsl --status` and `wsl --list --verbose`.
2. If WSL is missing, run this in an **administrator** PowerShell: `wsl --install -d Ubuntu`. Restart Windows if asked, then create the Linux user when Ubuntu first starts.
3. Make sure the distribution uses version 2 (`wsl --set-version Ubuntu 2`) and is the **default** one (`wsl --set-default Ubuntu`): the app runs its server in the default distribution.
4. A service only: the service needs systemd inside the distribution. Enable it, then restart WSL:

   ```sh
   printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
   ```

   In PowerShell: `wsl --shutdown`. Open the distribution again and check with `systemctl --user status`.
5. Install the server's dependencies **inside WSL**, following the Linux instructions: Node.js, Git, Python, TeX, the AI CLIs and WebAiTeX.
   - `command -v node npm` must not point to `/mnt/c/...`, which is a Windows program. The installer refuses Windows Node.js.
   - Keep the user's paper repositories in the Linux file system, such as `~/papers`, not under `/mnt/c`. File watching and builds are slow or unreliable on `/mnt/c`.
   - The Windows side reaches the server at `http://127.0.0.1:9328` through WSL's localhost forwarding, which is on by default.

## 4. Install the AI CLIs (optional)

Install the official versions on the server (inside WSL on Windows). Check the vendors' documentation for the current instructions:

- Claude Code: <https://docs.anthropic.com/en/docs/claude-code>. For example, use the native installer (`curl -fsSL https://claude.ai/install.sh | bash`) or `npm install -g @anthropic-ai/claude-code`. Check with `claude --version`.
- Codex CLI: <https://github.com/openai/codex>. For example, `npm install -g @openai/codex`, or `brew install --cask codex` on macOS. Check with `codex --version`.
- Antigravity CLI: <https://antigravity.google/>. The official installer is `curl -fsSL https://antigravity.google/cli/install.sh | bash` (it installs `agy` into `~/.local/bin`, which must be on `PATH`). Check with `agy --version`. WebAiTeX runs it as `agy acp`.

With an npm-based install, make sure the npm global bin directory is on `PATH` and does not need sudo. With nvm it does not.

**Sign-in is done by the user.** Ask the user to run these commands in a terminal on the server:

```sh
claude                       # then follow the login prompt (/login)
codex login                  # or, without a local browser: codex login --device-auth
agy login --no-browser       # Antigravity
```

Check sign-in without printing secrets: run `codex login status` and `agy login --status` (exit status 0 when signed in). For Claude Code, the agent panels and Settings → Agents in WebAiTeX show whether each CLI is signed in.

A service uses the CLIs as they are found on the `PATH` recorded at setup: if you install a CLI later, rerun `scripts/install.sh --service`. A server the app runs finds them on the login shell's `PATH` at its next start.

## 5. Proxy (optional)

Configure a proxy only if the user needs one. Use the user's own proxy URL, and do not assume that a proxy makes an AI service available or permitted where the user is.

- **During installation:** export the variables in the shell that runs the installer, so that `git`, `npm` and the CLI installers use them:

  ```sh
  export HTTPS_PROXY=http://proxy.example:3128 HTTP_PROXY=http://proxy.example:3128 NO_PROXY=localhost,127.0.0.1,::1
  ```

- **For the running server:** create `~/.config/webaitex/environment` (or `$WEBAITEX_CONFIG_DIR/environment`) with mode 600, then restart the server (`scripts/service.sh restart`, or close the app's windows on that server and open one again after 30 seconds).

  ```sh
  umask 077; cat > ~/.config/webaitex/environment <<'EOF'
  HTTPS_PROXY=http://proxy.example:3128
  HTTP_PROXY=http://proxy.example:3128
  EOF
  ```

  - The server loads this file at startup and passes the variables to the AI CLIs, Git and the terminal it starts. When a proxy is set, it adds `localhost,127.0.0.1,::1` to `NO_PROXY`, so local traffic stays local.
  - The file has one `KEY=VALUE` per line, and `#` starts a comment. A variable already set in the server's own environment takes precedence (a server the app runs gets the login shell's proxy variables). The server's log lists the variable names it applied, never their values.
- **The desktop app** connects to servers through the operating system's proxy settings, like Chrome.
- Check connectivity through the CLIs themselves, for example by starting a short conversation in WebAiTeX. A successful `curl` to an API host does not mean the CLI is signed in or allowed to use the service.

## 6. Install

Every server starts the same way: clone the checkout (on Windows, inside WSL) to the default location, which the app looks for first, and install it:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex
cd ~/.local/share/webaitex
scripts/install.sh --check                  # platform and dependency summary; changes nothing
scripts/install.sh                          # npm ci, npm run build, the webaitex command
```

`scripts/install.sh`:

1. Detects the platform: Linux, macOS or WSL 2, on x64 or arm64. It refuses native Windows and WSL 1.
2. Checks Node.js, npm, Git and Python, and warns about a Rosetta (x64) Node.js on Apple Silicon or a Windows `node` inside WSL.
3. Runs `npm ci` and `npm run build`.
4. Links the `webaitex` command into `~/.local/bin`. Set `WEBAITEX_BIN_DIR` to choose another directory. Add the directory to `PATH` if the installer says so: use `~/.profile` on Linux/WSL, or `~/.zprofile` on macOS.
5. With `--service`, also installs the service ([6A](#6a-the-service)).

### 6A. The service

For a VPS, or a server that should run without the app. Install it in authenticated mode; do not ask the user about the mode:

```sh
scripts/install.sh --service               # authenticated mode; add --port 9400 to use another port
```

A service always runs in authenticated mode. On an existing installation (an update or a reinstall), `--port` may be left out: the installer keeps the port. It ends by printing the address the service listens on.

`--service` runs `scripts/service.sh install`, which writes the service definition, enables it, (re)starts it and waits until `webaitex status` answers:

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
| Remove | `scripts/service.sh uninstall` | | |

Run `scripts/service.sh` from the installed checkout. `webaitex status` shows the running version, the mode and the listening address.

#### Starting with Windows (WSL 2)

With systemd and lingering, the service starts whenever the WSL distribution starts. Windows does not start WSL by itself at sign-in, and it may stop an idle distribution. If the user wants the service available after Windows sign-in without opening a terminal, create a logon task in PowerShell. Replace `Ubuntu` with the distribution name from `wsl -l -v`:

```powershell
schtasks /Create /TN "WebAiTeX (WSL)" /SC ONLOGON /RL LIMITED /TR "wsl.exe -d Ubuntu --exec /bin/sh -c 'exec sleep infinity'"
```

The task keeps the distribution, and with it the service, running. To remove it: `schtasks /Delete /TN "WebAiTeX (WSL)" /F`. A server the app runs needs none of this.

### 6B. The desktop app

Install it only if the user asks (they usually have it). It is downloaded from the GitHub Release of its version, never built:

| Platform | File | Installed to |
| --- | --- | --- |
| macOS Apple Silicon | `WebAiTeX-<version>-mac-arm64.zip` | `~/Applications/WebAiTeX.app` |
| macOS Intel | `WebAiTeX-<version>-mac-x64.zip` | `~/Applications/WebAiTeX.app` |
| Windows x64 | `WebAiTeX-<version>-win-x64-setup.exe` | `%LOCALAPPDATA%\Programs\WebAiTeX` by default, changeable during installation (the installer records the folder; the commands below read it) |
| Windows arm64 | `WebAiTeX-<version>-win-arm64-setup.exe` | `%LOCALAPPDATA%\Programs\WebAiTeX` by default, changeable during installation (the installer records the folder; the commands below read it) |
| Linux x86_64 | `WebAiTeX-<version>-linux-x86_64.tar.gz` | `~/.local/share/webaitex-desktop/app`, plus a `.desktop` launcher |
| Linux aarch64 | `WebAiTeX-<version>-linux-aarch64.tar.gz` | `~/.local/share/webaitex-desktop/app`, plus a `.desktop` launcher |

**Which file.** Pick by the machine, not by what an app already installed was built for:

- **macOS:** `sysctl -n hw.optional.arm64` prints `1` on Apple Silicon (`mac-arm64`), even in a shell under Rosetta where `uname -m` says `x86_64`; otherwise it is an Intel Mac (`mac-x64`).
- **Windows:** in PowerShell, `$env:PROCESSOR_ARCHITECTURE` is `AMD64` (`win-x64`) or `ARM64` (`win-arm64`).
- **Linux:** `uname -m` prints `x86_64` (`linux-x86_64`) or `aarch64` (`linux-aarch64`).

**Which version.** Each server requires exactly one desktop version (`webaitex status` prints it as *Required desktop app version*; in a checkout, `node -p "require('./electron/package.json').version"`). For a first install without a server yet, use the newest release on <https://github.com/kirbyr2/webaitex/releases> that lists these files (a release that changed only the server has none). If they differ later, the app says so and gives the update commands.

Set `<version>` and run the block for the platform. Each quits the app if it runs, installs that version and opens it; the settings are kept.

**macOS (Apple Silicon):**

```sh
pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/' && osascript -e 'quit app "WebAiTeX"'; while pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/'; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications
curl -fLO "$base/WebAiTeX-$v-mac-arm64.zip" && rm -rf ~/Applications/"WebAiTeX.app" && ditto -x -k "WebAiTeX-$v-mac-arm64.zip" ~/Applications
open ~/Applications/"WebAiTeX.app"
```

**macOS (Intel):**

```sh
pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/' && osascript -e 'quit app "WebAiTeX"'; while pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/'; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications
curl -fLO "$base/WebAiTeX-$v-mac-x64.zip" && rm -rf ~/Applications/"WebAiTeX.app" && ditto -x -k "WebAiTeX-$v-mac-x64.zip" ~/Applications
open ~/Applications/"WebAiTeX.app"
```

**Windows (x64):**

```powershell
Stop-Process -Name webaitex-desktop -ErrorAction SilentlyContinue; Wait-Process -Name webaitex-desktop -ErrorAction SilentlyContinue
$v = '<version>'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-x64-setup.exe"
Invoke-WebRequest "https://github.com/kirbyr2/webaitex/releases/download/v$v/WebAiTeX-$v-win-x64-setup.exe" -OutFile $f
Start-Process $f -ArgumentList '/S' -Wait; Remove-Item $f
$d = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'WebAiTeX' | Select-Object -First 1).InstallLocation; if (-not $d) { $d = "$env:LOCALAPPDATA\Programs\WebAiTeX" }
Start-Process (Join-Path $d 'webaitex-desktop.exe')
```

**Windows (arm64):**

```powershell
Stop-Process -Name webaitex-desktop -ErrorAction SilentlyContinue; Wait-Process -Name webaitex-desktop -ErrorAction SilentlyContinue
$v = '<version>'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-arm64-setup.exe"
Invoke-WebRequest "https://github.com/kirbyr2/webaitex/releases/download/v$v/WebAiTeX-$v-win-arm64-setup.exe" -OutFile $f
Start-Process $f -ArgumentList '/S' -Wait; Remove-Item $f
$d = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'WebAiTeX' | Select-Object -First 1).InstallLocation; if (-not $d) { $d = "$env:LOCALAPPDATA\Programs\WebAiTeX" }
Start-Process (Join-Path $d 'webaitex-desktop.exe')
```

**Linux (x86_64):**

```sh
pkill -x webaitex-desktop; while pgrep -x webaitex-desktop >/dev/null; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/.local/share/webaitex-desktop ~/.local/share/applications
curl -fLO "$base/WebAiTeX-$v-linux-x86_64.tar.gz" && tar -xzf "WebAiTeX-$v-linux-x86_64.tar.gz" && rm -rf ~/.local/share/webaitex-desktop/app && mv WebAiTeX-linux-x86_64 ~/.local/share/webaitex-desktop/app
printf '[Desktop Entry]\nType=Application\nName=WebAiTeX\nExec=%s %%U\nIcon=%s\nMimeType=x-scheme-handler/webaitex;application/x-webaitex-entry;\nCategories=Office;\n' "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" "$HOME/.local/share/webaitex-desktop/app/icon.png" > ~/.local/share/applications/webaitex-desktop.desktop
nohup "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" >/dev/null 2>&1 &
```

**Linux (aarch64):**

```sh
pkill -x webaitex-desktop; while pgrep -x webaitex-desktop >/dev/null; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/.local/share/webaitex-desktop ~/.local/share/applications
curl -fLO "$base/WebAiTeX-$v-linux-aarch64.tar.gz" && tar -xzf "WebAiTeX-$v-linux-aarch64.tar.gz" && rm -rf ~/.local/share/webaitex-desktop/app && mv WebAiTeX-linux-aarch64 ~/.local/share/webaitex-desktop/app
printf '[Desktop Entry]\nType=Application\nName=WebAiTeX\nExec=%s %%U\nIcon=%s\nMimeType=x-scheme-handler/webaitex;application/x-webaitex-entry;\nCategories=Office;\n' "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" "$HOME/.local/share/webaitex-desktop/app/icon.png" > ~/.local/share/applications/webaitex-desktop.desktop
nohup "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" >/dev/null 2>&1 &
```

- **Unsigned.** The app is not signed by a developer ID (macOS: ad hoc). `curl` adds no quarantine attribute, so macOS opens it without a prompt; if the user downloaded the zip with a browser instead, remove the attribute after unzipping into `~/Applications`: `xattr -cr ~/Applications/"WebAiTeX.app"`. On Windows, an installer downloaded with a browser makes SmartScreen warn once: *More info → Run anyway*.
- **Windows.** The installer installs for the current user without admin rights, creates the Start menu shortcut (which carries the AppUserModelID `io.github.kirbyr2.webaitex` that notifications need), registers `webaitex://` and lists the app under Settings → Apps; `/S` runs it silently. Uninstalling keeps `%APPDATA%\webaitex-desktop`.
- **Linux.** *The Chromium sandbox:* start the app once from a terminal (`~/.local/share/webaitex-desktop/app/webaitex-desktop`). If it aborts with *"The SUID sandbox helper binary was found, but is not configured correctly"*, unprivileged user namespaces are restricted (Ubuntu 23.10 and newer, where `sysctl kernel.apparmor_restrict_unprivileged_userns` prints `1`). Do not use `--no-sandbox`. With the user's consent, add an AppArmor profile for the executable; it survives updates, because the path stays the same:

  ```sh
  EXE="$HOME/.local/share/webaitex-desktop/app/webaitex-desktop"
  sudo tee /etc/apparmor.d/webaitex-desktop >/dev/null <<EOF
  abi <abi/4.0>,
  include <tunables/global>
  profile webaitex-desktop "$EXE" flags=(unconfined) {
    userns,
    include if exists <local/webaitex-desktop>
  }
  EOF
  sudo apparmor_parser -r /etc/apparmor.d/webaitex-desktop
  ```

  *Shared libraries:* `ldd ~/.local/share/webaitex-desktop/app/webaitex-desktop | grep "not found"` must print nothing. On Debian/Ubuntu the usual missing packages are `libnss3`, `libgtk-3-0`, `libgbm1`, `libasound2` and `libxss1` (newer Ubuntu releases add a `t64` suffix to some, such as `libgtk-3-0t64`).

On first launch the app's server list is empty; **Set Up a Server…** under it opens the guide with the prompts that lead here. **File → Show “Open in WebAiTeX” in …** adds file-manager actions (*Open in WebAiTeX*, *Copy WebAiTeX Link*) and the `webaitex://` handler where no other program has it; turn it on only with the user's consent.

### 6C. A server on this computer

The app runs it: no service. After `scripts/install.sh` (section 6):

1. Check that a new login shell finds what the server needs (on Windows: inside WSL):

   ```sh
   $SHELL -l -i -c 'command -v node latexmk; node -v'
   ```

   `node -v` must satisfy the `engines` range of the checkout's `package.json`. If not, fix the shell's profile (section 3), not the app.
2. Check that the checkout is complete: `bin/webaitex.js`, `node_modules/ws/package.json` and `dist/index.html` exist. The app checks the same and names the command that fixes what is missing.
3. If a service or another program already uses port 9328, pick another port and tell the user (the app's address field).
4. Tell the user what to enter in the app: **Add Server → This computer**, which fills in `http://127.0.0.1:9328` and *Run this server with the app* with the checkout `~/.local/share/webaitex`. On Windows the checkout is the path inside WSL (`~/.local/share/webaitex` in the default distribution). When the user clicks **Add Server**, the app starts the server, checks that it reports local mode, and only then saves it.

The app starts the server with `--local` when a window connects to it, with the login shell's `PATH` and proxy variables, and stops it 30 seconds after its last window closes, or when the app quits. If a local-mode server already answers at that address (started some other way), the app uses it and never stops it; a service, which runs in authenticated mode, is Another server instead. **Help → Show Server Log** opens the log of a server the app started (`~/.config/webaitex-desktop/servers/<id>/backend.log`).

### 6D. A server on a VPS

After [6A](#6a-the-service) (`scripts/install.sh --service`), the server listens on `127.0.0.1:9328`. Make it reachable over HTTPS, then set up the passkey domain. Do on the VPS what can be done there, with the user's consent; list the rest in the final report.

1. **A domain with HTTPS that ends on the VPS.** Ask the user for the domain (for example `latex.example.org`). Its DNS record (A or AAAA, the VPS's address) is created by the user at the domain's provider; with Cloudflare and similar providers, it must be **DNS only**, not proxied, so that the certificate and the WebSocket connection end on the VPS. Check it with `dig +short latex.example.org`.
2. **A reverse proxy with a Let's Encrypt certificate**, forwarding to `127.0.0.1:9328` with WebSocket upgrades on. Caddy does both with one block (`/etc/caddy/Caddyfile`, then `sudo systemctl reload caddy`):

   ```
   latex.example.org {
     reverse_proxy 127.0.0.1:9328
   }
   ```

   With nginx and certbot, the location must keep the port in `Host` and pass the upgrade:

   ```nginx
   location / {
     proxy_pass http://127.0.0.1:9328;
     proxy_http_version 1.1;
     proxy_set_header Upgrade $http_upgrade;
     proxy_set_header Connection "upgrade";
     proxy_set_header Host $http_host;   # keeps the port; $host drops it
     proxy_set_header X-Forwarded-Proto $scheme;
     proxy_set_header X-Forwarded-For $remote_addr;
   }
   ```

   Open ports 80 and 443 in the VPS's firewall; keep 9328 closed. Check: `curl -s https://latex.example.org/api/auth` answers with `"mode":"auth"`.
3. **The passkey domain**, so that passkeys work at that address:

   ```sh
   webaitex config set passkey '{"rpId":"latex.example.org","origins":["https://latex.example.org"]}'
   scripts/service.sh restart
   ```

   It can also be set in Settings → Login and Security → Passkeys. The domain cannot be changed later without making existing passkeys unusable.

**Why not a bare IP address.** Passkeys need HTTPS on a domain name; browsers refuse them on an IP address, and a public certificate for an IP address is rarely available. With a bare IP address, the app and browsers can only use the one-time code, over an SSH tunnel (`ssh -N -L 9328:127.0.0.1:9328 user@vps`, then `http://127.0.0.1:9328`).

**Tailscale** is an alternative when every device is the user's: with HTTPS certificates enabled for the tailnet, `tailscale serve --bg 9328` serves the server at `https://<machine>.<tailnet>.ts.net`, which is then the address and the passkey domain. No DNS record or public port is needed.

Tell the user what to enter in the app: **Add Server → Another server**, the `https://` address. The first sign-in in the app uses **Use a passkey in your browser** once a passkey exists, or the one-time code (`webaitex login <code>` over SSH) until then; passkeys are added in Settings → Login and Security → Passkeys after that first sign-in.

## 8. Verify

Run the checks for what you installed and report each result.

1. **Versions and server.** From the checkout (Windows: inside WSL), while the service runs or an app window is connected:

   ```sh
   node bin/webaitex.js --version            # the checkout's version
   node bin/webaitex.js status               # the running server: version, mode, address
   ```

   The version that `status` reports must match `--version`. If it does not, the server still runs old code: restart the service, or close the app's windows on it for 30 seconds. `status` also prints the *Required desktop app version*. The app's About (**Help → About** on Windows and Linux, the app menu on macOS) shows the desktop app's version, the focused window's server and its version, the required desktop version and whether the app matches it.

2. **Mode:**

   ```sh
   curl -s http://127.0.0.1:9328/api/auth   # "mode":"local" or "mode":"auth"
   ```

   - **Local mode:** the response says `"authenticated":true`, and the window shows the workbench without a sign-in page. A request with a foreign `Host` header must be refused: `curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: example.com' http://127.0.0.1:9328/api/auth` prints `403`.
   - **Authenticated mode:** the window shows a sign-in page with a command `webaitex login <code>`. The **user** runs it in a terminal on the server, checks the details, approves, and pastes the response code. Do not approve sign-ins on the user's behalf, and never register a passkey for the user.

3. **A VPS:** `curl -sI https://<domain>/` shows a valid certificate (no `-k`); `curl -s https://<domain>/api/auth` reports `"mode":"auth"` and `"passkeyHandoff":true`; the passkey settings name that domain (`webaitex config get passkey`).

4. **A server the app runs** (ask the user): after **Add Server → This computer** and **Connect**, the window shows the workbench and `webaitex status` reports a running server. After the user closes the window, it reports *Not running* within about 30 seconds. Help → Show Server Log opens the log.

5. **Interface:** the user confirms that the UI loads, and that changing **View → Language** (the app) or Settings → Language (a browser) switches the language at once. The language is kept on each device, not on the server.

6. **TeX** (if installed):
   - Check that `latexmk -v` and `kpsewhich article.cls` work in the server's environment. WebAiTeX shows the detected tools under Settings → LaTeX → LaTeX environment.
   - For an end-to-end check, create a small test repository, for example `~/webaitex-test` with `git init` and a `main.tex` containing `\documentclass{article}\begin{document}Hello $x^2$.\end{document}`. Open it in WebAiTeX and confirm that the PDF builds. WebAiTeX writes the PDF next to the main file (or in the output directory `.latexmkrc` names).
   - Then Cmd/Ctrl+click in the PDF: it should jump to the source line (SyncTeX).
   - Delete the test repository afterwards if the user wishes.

7. **AI CLIs** (if installed): Settings → Agents shows each CLI as found and signed in. Sending a first message uses the user's quota, so ask before you do it.

8. **Terminal:** the Terminal panel opens a shell in a repository. This needs `python3` on the server.

9. **Restart resilience:** for a service, run `scripts/service.sh restart`, then `node bin/webaitex.js status`. On Linux, check that `loginctl show-user "$USER" -p Linger` says `yes`, if the user wants the service to run without a login session.

## 9. Update

The server and the desktop app have separate versions, and each server requires exactly one desktop version: `electron/package.json`'s version in the server's own release (`webaitex status`, *Required desktop app version*; `desktopVersion` in `GET /api/auth`). A server release that changes only the server keeps the previous desktop version; a release that changes `electron/` requires the new one. When the app doesn't match a server, it shows a notice for that server with **Copy Update Commands**: one paste in a terminal (PowerShell on Windows) that does the steps below. It suggests handing them to a coding agent with “Update WebAiTeX following INSTALL_AGENT.md section 9”.

WebAiTeX doesn't migrate data from older versions. If something left by an older version misbehaves after an update, reinstall and delete the `.webaitex-local/` folder in each repository (the user's tabs, drafts and per-repository settings start fresh). `.webaitex` project entries are the user's own files: leave them.

Updates keep all settings.

**A server the app runs (this computer).** The app and the checkout may disagree either way; bring both to the latest release:

1. Ask the user to quit the app (it stops the server).
2. Check the checkout's state: `git status --short`, `git branch -vv`, `git log -1 --oneline`. If there are local changes, do not discard them. Ask the user, or stash them with a descriptive message and report it.
3. Update it: `cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh` (on Windows, inside WSL).
4. Read the desktop version it now requires: `node -p "require('./electron/package.json').version"`.
5. Install that version of the app as in [6B](#6b-the-desktop-app), and open it.

**A service (a VPS, or this computer).** Steps 2 and 3, with `scripts/install.sh --service` (it rebuilds, keeps the mode and port, and restarts the service). Then install the desktop version it requires on each computer that uses the app, as in [6B](#6b-the-desktop-app); the app's notice for that server gives the same commands.

**Only the app.** Install the version the server requires as in [6B](#6b-the-desktop-app).

Verify as in [section 8](#8-verify): the running version from `webaitex status` is the new one, and the app's About says it matches the server. If an update fails, check out the previous commit (recorded in step 2) and run the installer again.

The update keeps settings, sessions, passkeys, notification channels, share links, repositories, `.webaitex-local/` state, `.webaitex` project entries, the desktop app's servers, sign-ins and local roots, and the CLIs' credentials. In authenticated mode, browsers and the app stay signed in, but pending sign-in requests are discarded by the server's restart.

## 10. Uninstall

A service:

```sh
scripts/service.sh uninstall              # stop and remove the service
```

The desktop app (quit it first). First turn off **File → Show “Open in WebAiTeX” in …** if it is on. Removing the settings also removes the saved servers and their sign-ins:

```sh
rm -rf ~/Applications/WebAiTeX.app                                      # macOS
rm -rf ~/.local/share/webaitex-desktop ~/.local/share/applications/webaitex-desktop.desktop   # Linux
sudo rm -f /etc/apparmor.d/webaitex-desktop                             # Linux, if you created it (ask first)
rm -rf ~/.config/webaitex-desktop                                       # macOS and Linux: the app's settings (ask first)
```

On Windows, uninstall **WebAiTeX** in Settings → Apps; then, if the user wants, `Remove-Item -Recurse -Force "$env:APPDATA\webaitex-desktop"`.

The WebAiTeX server (on Windows inside WSL):

```sh
rm ~/.local/bin/webaitex
rm -rf ~/.local/share/webaitex            # the program
rm -rf ~/.config/webaitex                 # settings, sessions, environment file (ask first)
```

Repositories keep WebAiTeX's state in `.webaitex-local/`, which Git ignores. Remove those folders only if the user asks. Remove the Windows logon task and the reverse proxy's site, if you created them.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `systemctl --user` fails under WSL | systemd is not enabled. See [Windows](#windows), step 4. |
| `systemctl --user` fails over SSH on Linux | There is no user manager without a login session. Run `loginctl enable-linger "$USER"` (`sudo` may be needed), then log in again. |
| The service starts and stops at once | Read `scripts/service.sh logs`. Common causes: the port is in use (use `--port`); `dist/` was not built (rerun the installer). |
| `webaitex status` says "Not running" while the page works | The configuration directory path is too long for a Unix socket (about 100 characters), or the status command used a different `WEBAITEX_CONFIG_DIR` than the server. |
| Local mode answers 403 | The request came from another computer, through a proxy, with a foreign `Host` name, or from another user account (Linux). Open `http://127.0.0.1:<port>` on the same computer. For remote access, use authenticated mode. |
| WSL: Windows cannot connect to the server | Check `wsl -l -v` (version 2, running), and test `curl.exe http://127.0.0.1:9328/api/auth` in PowerShell. If localhost forwarding is disabled in `%UserProfile%\.wslconfig` (`localhostForwarding=false`), re-enable it. |
| The app says Node.js is missing or too old for a server it runs | The login shell's `PATH` has no suitable `node`. Check `$SHELL -l -i -c 'command -v node; node -v'` (Windows: `wsl.exe --exec bash -lic 'command -v node; node -v'`) and fix the profile. The app also falls back to a default `PATH` when the shell takes more than 10 seconds; its server log says so. |
| The app says the checkout is incomplete | It names what is missing (the checkout, its dependencies or its build) and the command that fixes it, usually `cd ~/.local/share/webaitex && scripts/install.sh`. |
| The app on Windows can't start the server | It runs in the **default** WSL distribution: `wsl --set-default <distro>`, and the checkout path must be inside it. |
| A server the app runs uses another mode | A service, or another server, already runs on the port; the app uses it and never stops it. Remove the service, or choose another port. |
| macOS: the app does not open after a browser download | Run `xattr -cr ~/Applications/WebAiTeX.app`. |
| Electron aborts on Linux: "SUID sandbox helper … not configured correctly" | Add the AppArmor profile from [6B](#6b-the-desktop-app). Do not use `--no-sandbox`. |
| Electron on Linux: "error while loading shared libraries" | Install the libraries that `ldd ~/.local/share/webaitex-desktop/app/webaitex-desktop \| grep "not found"` lists. |
| The app: "certificate is not trusted" | The server's certificate is self-signed, expired, or for another name. Fix the certificate, or add the private certificate authority to the system trust store. Do not disable certificate checks. |
| The app: "runs in local mode" | That server accepts only its own computer. Switch that server to authenticated mode, then add it to the desktop app. |
| The app: "not a WebAiTeX server (HTTP 301/302/404)" | The address points to something else, such as a reverse proxy that redirects HTTP to HTTPS (use `https://` and port 443), or another site on that port. |
| 403 `Cross-origin request rejected` when signing in or saving, behind a proxy on a port other than 443 | The proxy drops the port from `Host` (nginx's `$host` does). Use `proxy_set_header Host $http_host;` and reload the proxy. The sign-in page names the mismatch. |
| Passkeys are not offered on the VPS | The page is not opened at an origin listed in the passkey settings, or not over HTTPS. Check `webaitex config get passkey` against the address. |
| Locked out after changing the host, port, proxy, cookie or passkey settings in web Settings | Over SSH, restore the value with `webaitex config set <key> <value>` (or `webaitex config unset <key>` for the default), then `scripts/service.sh restart`. `webaitex config get <key>` shows the saved value. |
| A `webaitex://` link does nothing | Another program owns the scheme (the app never replaces it), or the file-manager item is off. Check with `xdg-mime query default x-scheme-handler/webaitex` (Linux), `HKCU\Software\Classes\webaitex` (Windows), or turn the item off and on (macOS). |
| A link for a server that isn't in the app's list | The app offers *Add Server* (prefilled) or *Open in Browser*. It never adds or switches servers silently. |
| Papers do not build | TeX is not on the server's `PATH`. Set Settings → LaTeX → LaTeX environment → TeX bin directory, or fix `PATH` (a service: rerun `scripts/install.sh --service`; a server the app runs: the login shell's profile). |
| A PDF shows as damaged | Another program (often an agent's own `latexmk`) wrote it at the same time. Use **Delete PDF** in the viewer, which deletes it and builds again. To stop an agent from building the paper itself, paste it the prompt from **Copy a prompt for the agent**. Agents should check compilation in their temporary directory with `-outdir`. |
| An AI CLI is "not found" | It was installed after setup. Set up again as above, or set `claudePath` or `codexPath` in the configuration. |
| Apple Silicon is slow, or esbuild fails | Node.js is an x64 build under Rosetta. Install arm64 Node.js, delete `node_modules`, and rerun the installer. |

## 11. Final report

Finish with a short report to the user that covers:

- **What you installed:** a server on this computer, a server on a VPS, a service, the desktop app; the platform and the architecture.
- **Git, Node.js and TeX:** the version of each, checked after the installation: `git --version`, `node --version` (and its path), and `latexmk -v` with `pdflatex --version` (the first line of each), with the TeX distribution and its bin directory.
- **Components:** what you installed or reused (TeX distribution and its bin directory, Claude Code, Codex, bubblewrap, a reverse proxy) and where.
- **Running it:** for a service, the service manager, the definition file, and the commands to start, stop, restart and view logs; for a server the app runs, that the app starts and stops it.
- **Proxy:** the proxy configuration, without secrets.
- **Verification:** each check from [section 8](#8-verify) with its result. List anything you could not verify, with the reason.
- **What the user has to do:** CLI sign-in, sign-in approval, for a VPS the DNS record at the domain's provider (DNS only, not proxied) if you couldn't create it, and adding a passkey after the first sign-in.
- **What to enter in the app**, last and exactly:
  - **This computer:** **Add Server → This computer**; the address `http://127.0.0.1:<port>`; *Run this server with the app* on; the checkout `<path>` (on Windows the path inside WSL).
  - **A VPS:** **Add Server → Another server**; the address `https://<domain>`. The first sign-in uses **Use a passkey in your browser** once a passkey exists, or the one-time code (`webaitex login <code>` over SSH) until then.
