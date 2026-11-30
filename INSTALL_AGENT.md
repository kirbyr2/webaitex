# WebAiTeX installation guide for coding agents

This guide is for a coding agent (Claude Code, Codex or similar) that installs, configures, updates or verifies WebAiTeX on the user's machine. Follow it in order. Human readers can use it too, but the [README](README.md) is the main user documentation.

WebAiTeX is distributed **as source code only**. There are no prebuilt packages, installers or desktop applications. You build it on the target machine, and it always runs as a **background service** that the user opens in their existing web browser. Do not install Electron or create a desktop wrapper.

## Ground rules

- Install everything as the ordinary user who will run WebAiTeX. WebAiTeX refuses to run as root. Its scripts never use `sudo`.
- Before you run anything that needs administrator rights (system packages, WSL installation, MacTeX), tell the user what it does and get their consent. If you cannot answer a password prompt, give the user the exact command to run, or ask them to run it with `! <command>` in your session.
- **Never handle credentials.** The user signs in to Claude Code and Codex. Do not read, copy or print tokens, and never put credentials in the WebAiTeX checkout. Proxy URLs may contain passwords: do not echo them back.
- Preserve existing state when you reinstall or update: the configuration directory (`~/.config/webaitex/`), the repositories and their `.webaitex-local/` folders, the AI CLIs' own state (`~/.claude*`, `~/.codex`), and any local changes in the checkout.
- Reuse tools that are already installed when they meet the requirements. Do not install a second Node.js, TeX distribution or CLI unless the existing one is unusable, and if so, say why.
- At the end, report what you installed, what you changed, what you verified, and anything you could not verify (see [Final report](#9-final-report)).

### Are you running inside WebAiTeX?

If you are running inside WebAiTeX (its Claude Code or Codex panel, or its Terminal), restarting or reinstalling the service kills your own process. Check first:

```sh
echo "${WEBAITEX_TERMINAL:-}"                     # 1 inside the WebAiTeX terminal
cat /proc/self/cgroup 2>/dev/null | grep -i webaitex  # Linux/WSL: a webaitex.service cgroup
ps -o command= -p "$PPID"                         # macOS/Linux: look for bin/webaitex.js up the process tree
```

If you are inside the service, do not restart it, reinstall it or update the installed checkout. Prepare everything else, then give the user the exact commands to run in a separate terminal.

## 1. Choose the configuration with the user

Ask about these choices before you install. When the user has no preference, use the recommended option.

| Choice | Options | Recommendation |
| --- | --- | --- |
| Operating mode | **Local**: no sign-in, browsers on this computer only. **Authenticated**: browser sign-in approved from a terminal, for remote use (SSH tunnel or HTTPS reverse proxy). | Local on a single-user laptop or desktop (macOS, Windows/WSL 2, Linux desktop). Authenticated on a server, a VPS, a shared machine, or for any access from another device. |
| Port | Default `9328` | Keep the default unless it is in use. |
| AI CLIs | Claude Code, Codex, both, or neither | What the user has subscriptions for. |
| TeX | Existing distribution, TeX Live / MacTeX (full), or TinyTeX (small) | Reuse an existing one. Otherwise a full TeX Live or MacTeX if disk space allows (about 5–8 GB), or TinyTeX. |
| Proxy | None, or an HTTP(S) proxy URL | Only if the user needs one to reach the AI services or the package registries. |
| Install location | `~/.local/share/webaitex` | Keep the default. |

Local mode is a security decision. Anyone who can use a browser on this computer as this user gets the same power as a shell, because the Terminal panel is a real shell. Local mode is not suitable for machines shared with other people, and it must never be exposed through a reverse proxy or port forwarding. (WebAiTeX refuses proxied requests in local mode.)

## 2. Detect the environment

Run these commands and record the results:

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

| Target | Supported | Service manager | Notes |
| --- | --- | --- | --- |
| Linux x64 | yes | systemd user unit | Any current distribution with systemd. |
| Linux arm64 | yes | systemd user unit | For example a Raspberry Pi 4/5 or an ARM VPS. |
| macOS Intel | yes | launchd LaunchAgent | Homebrew prefix `/usr/local`. |
| macOS Apple Silicon | yes | launchd LaunchAgent | Use **native arm64** Node.js. Homebrew prefix `/opt/homebrew`. |
| Windows x64 / arm64 | WSL 2 only | systemd inside WSL 2 | Install everything inside the WSL distribution and open the browser on Windows. |
| Native Windows, WSL 1 | no | — | Use WSL 2. |

Use the architecture of the environment that actually runs Node.js. On Apple Silicon, `node -p process.arch` must print `arm64`. If it prints `x64`, Node.js is an Intel build running under Rosetta: install the arm64 build. Never copy `node_modules` or `dist/` between machines or architectures. `npm ci` recreates `node_modules` for the machine it runs on.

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

With nvm, Node.js lives under `~/.nvm`. That is fine: the service records the absolute path of the `node` it was installed with. After switching Node.js versions, rerun `scripts/install.sh --service`.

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

1. Install the Command Line Tools if `git --version` asks for them: `xcode-select --install`. They provide Git and Python 3.
2. Install Node.js with [Homebrew](https://brew.sh/) (`brew install node`) or the official installer from <https://nodejs.org/>. Homebrew lives in `/opt/homebrew` on Apple Silicon and in `/usr/local` on Intel. Make sure the right `brew shellenv` runs in `~/.zprofile`.
3. TeX: [MacTeX](https://tug.org/mactex/) (`brew install --cask mactex-no-gui`, which needs an administrator password and about 5 GB), or TinyTeX as above (in `~/Library/TinyTeX`). MacTeX puts its programs in `/Library/TeX/texbin`. The service adds that directory to its `PATH` automatically.
4. bubblewrap does not exist on macOS. Claude Code then runs without WebAiTeX's write confinement. Codex uses its own macOS sandbox. Tell the user about this.

### Windows: WSL 2

1. In PowerShell, check for WSL: `wsl --status` and `wsl --list --verbose`.
2. If WSL is missing, run this in an **administrator** PowerShell: `wsl --install -d Ubuntu`. Restart Windows if asked, then create the Linux user when Ubuntu first starts.
3. Make sure the distribution uses version 2: `wsl --set-version Ubuntu 2`.
4. Enable systemd inside the distribution, then restart WSL:

   ```sh
   printf '[boot]\nsystemd=true\n' | sudo tee -a /etc/wsl.conf
   ```

   In PowerShell: `wsl --shutdown`. Open the distribution again and check with `systemctl --user status`.
5. Do everything else **inside WSL**, following the Linux instructions: Node.js, Git, Python, TeX, the AI CLIs and WebAiTeX.
   - `command -v node npm` must not point to `/mnt/c/...`, which is a Windows program. The installer refuses Windows Node.js.
6. Keep the user's paper repositories in the Linux file system, such as `~/papers`, not under `/mnt/c`. File watching and builds are slow or unreliable on `/mnt/c`.
7. The Windows browser reaches the service at `http://127.0.0.1:9328` or `http://localhost:9328` through WSL's localhost forwarding.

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

WebAiTeX uses the CLIs as they are found on the service's `PATH`. If you install a CLI after installing the service, rerun `scripts/install.sh --service` (or `scripts/service.sh install`) so that the service gets the new `PATH`.

## 5. Proxy (optional)

Configure a proxy only if the user needs one. Use the user's own proxy URL, and do not assume that a proxy makes an AI service available or permitted where the user is.

- **During installation:** export the variables in the shell that runs the installer, so that `git`, `npm` and the CLI installers use them:

  ```sh
  export HTTPS_PROXY=http://proxy.example:3128 HTTP_PROXY=http://proxy.example:3128 NO_PROXY=localhost,127.0.0.1,::1
  ```

- **For the running service:** create `~/.config/webaitex/environment` (or `$WEBAITEX_CONFIG_DIR/environment`) with mode 600, then restart the service:

  ```sh
  umask 077; cat > ~/.config/webaitex/environment <<'EOF'
  HTTPS_PROXY=http://proxy.example:3128
  HTTP_PROXY=http://proxy.example:3128
  EOF
  scripts/service.sh restart
  ```

  - The server loads this file at startup and passes the variables to the AI CLIs, Git and the terminal it starts. When a proxy is set, it adds `localhost,127.0.0.1,::1` to `NO_PROXY`, so local traffic stays local.
  - The file has one `KEY=VALUE` per line, and `#` starts a comment. A variable already set in the service's own environment takes precedence. The service log lists the variable names it applied, never their values.
  - The same file works with systemd and launchd, and it survives reinstalls and updates.
- Check connectivity through the CLIs themselves, for example by starting a short conversation in WebAiTeX. A successful `curl` to an API host does not mean the CLI is signed in or allowed to use the service.

## 6. Get the source and install

For a fresh installation:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex
cd ~/.local/share/webaitex
scripts/install.sh --check                  # platform and dependency summary; changes nothing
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

The mode is part of the service command line (`webaitex serve --local`). It can also come from `WEBAITEX_MODE=local`. Without `--local` or `--auth`, a reinstall keeps the mode and port of the existing service, and a new service uses authenticated mode.

### Managing the service

| Task | Any platform | Linux / WSL 2 equivalent | macOS equivalent |
| --- | --- | --- | --- |
| State | `scripts/service.sh status` | `systemctl --user status webaitex` | `launchctl print gui/$(id -u)/io.github.kirbyr2.webaitex` |
| Start | `scripts/service.sh start` | `systemctl --user start webaitex` | `launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/io.github.kirbyr2.webaitex.plist` |
| Stop | `scripts/service.sh stop` | `systemctl --user stop webaitex` | `launchctl bootout gui/$(id -u)/io.github.kirbyr2.webaitex` |
| Restart | `scripts/service.sh restart` | `systemctl --user restart webaitex` | `launchctl kickstart -k gui/$(id -u)/io.github.kirbyr2.webaitex` |
| Logs | `scripts/service.sh logs [-f]` | `journalctl --user -u webaitex` | `~/Library/Logs/WebAiTeX/webaitex.log` |
| Change mode or port | `scripts/service.sh install --local` (or `--auth`, `--port N`) | | |
| Remove | `scripts/service.sh uninstall` | | |

Run `scripts/service.sh` from the installed checkout. `webaitex status` shows the running version, the mode and the listening address.

### Starting with Windows (WSL 2)

With systemd and lingering, the service starts whenever the WSL distribution starts. Windows does not start WSL by itself at sign-in, and it may stop an idle distribution. Verify the actual behavior:

1. Close all WSL terminals and wait a minute.
2. Open `http://127.0.0.1:9328` in the Windows browser.

If the user wants WebAiTeX available after Windows sign-in without opening a terminal, create a logon task in PowerShell. Replace `Ubuntu` with the distribution name from `wsl -l -v`:

```powershell
schtasks /Create /TN "WebAiTeX (WSL)" /SC ONLOGON /RL LIMITED /TR "wsl.exe -d Ubuntu --exec /bin/sh -c 'exec sleep infinity'"
```

The task keeps the distribution, and with it the service, running. To remove it: `schtasks /Delete /TN "WebAiTeX (WSL)" /F`.

## 7. Verify

Run these checks from the installed checkout and report each result.

1. **Versions and service:**

   ```sh
   node bin/webaitex.js --version            # the checkout's version
   node bin/webaitex.js status               # the running server: version, mode, address
   scripts/service.sh status
   ```

   The version that `status` reports must match `--version`. If it does not, the service still runs the old code: restart it.

2. **Mode:**

   ```sh
   curl -s http://127.0.0.1:9328/api/auth   # "mode":"local" or "mode":"auth"
   ```

   - **Local mode:** the response says `"authenticated":true`, and opening `http://127.0.0.1:9328` shows the workbench (the repository browser) without a sign-in page. A request with a foreign `Host` header must be refused:
     `curl -s -o /dev/null -w '%{http_code}\n' -H 'Host: example.com' http://127.0.0.1:9328/api/auth` prints `403`.
   - **Authenticated mode:** the browser shows a sign-in page with a command `webaitex login <code>`. The **user** runs it in a terminal on the machine, checks the details, approves, and pastes the response code into the browser. Do not approve sign-ins on the user's behalf.

3. **Browser:** the user opens the address in their usual browser (on Windows, the Windows browser). Confirm that the UI loads. If you have a headless browser, you can check it yourself.

4. **TeX** (if installed):
   - Check that `latexmk -v` and `kpsewhich article.cls` work in the service's environment. WebAiTeX shows the detected tools under Settings → LaTeX → LaTeX environment.
   - For an end-to-end check, create a small test repository, for example `~/webaitex-test` with `git init` and a `main.tex` containing `\documentclass{article}\begin{document}Hello $x^2$.\end{document}`. Open it in WebAiTeX and confirm that the PDF builds.
   - Then Cmd/Ctrl+click in the PDF: it should jump to the source line (SyncTeX).
   - Delete the test repository afterwards if the user wishes.

5. **AI CLIs** (if installed): Settings → Agents shows each CLI as found and signed in. Sending a first message uses the user's quota, so ask before you do it.

6. **Terminal:** the Terminal panel opens a shell in a repository. This needs `python3`.

7. **Restart resilience:**
   - Run `scripts/service.sh restart`, then `node bin/webaitex.js status`.
   - On Linux, check that `loginctl show-user "$USER" -p Linger` says `yes`, if the user wants the service to run without a login session.

## 8. Update

1. Find the installed checkout: the `ExecStart` line of `~/.config/systemd/user/webaitex.service`, or `ProgramArguments` in the macOS plist. It is usually `~/.local/share/webaitex`.
2. Check its state: `git status --short`, `git branch -vv`, `git log -1 --oneline`. If there are local changes, do not discard them. Ask the user, or stash them with a descriptive message and report it.
3. Get the requested revision. Use `git pull --ff-only` for the current branch, or `git fetch --tags && git checkout <tag>` for a specific release.
4. Rebuild and restart: `scripts/install.sh --service`. It keeps the existing mode and port. Add `--local` or `--auth` only when the user wants a different mode.
5. Verify as in [section 7](#7-verify). The running version from `webaitex status` must be the new one.
6. If the update fails, check out the previous commit (recorded in step 2) and run `scripts/install.sh --service` again.

The update keeps settings, sessions, notification channels, share links, repositories, `.webaitex-local/` state and the CLIs' credentials. In authenticated mode, browsers stay signed in, but pending sign-in requests are discarded by the restart.

## Uninstall

```sh
scripts/service.sh uninstall              # stop and remove the service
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
| `webaitex status` says "Not running" while the page works | The configuration directory path is too long for a Unix socket (about 100 characters), or the status command used a different `WEBAITEX_CONFIG_DIR` than the service. |
| Local mode answers 403 | The request came from another computer, through a proxy, with a foreign `Host` name, or from another user account (Linux). Open `http://127.0.0.1:<port>` or `http://localhost:<port>` on the same computer. For remote access, use authenticated mode. |
| WSL: the Windows browser cannot connect | Check `wsl -l -v` (version 2, running), and test `curl.exe http://127.0.0.1:9328/api/auth` in PowerShell. If localhost forwarding is disabled in `%UserProfile%\.wslconfig` (`localhostForwarding=false`), re-enable it. In mirrored networking mode, a refused local-mode request means that Windows traffic does not arrive as loopback: use NAT mode or authenticated mode. |
| macOS: `launchctl bootstrap` fails with error 5 | The job was still unloading. Run `scripts/service.sh install` again. Over SSH without a GUI login, the script uses the `user/<uid>` domain. |
| Papers do not build | TeX is not on the service's `PATH`. Set Settings → LaTeX → LaTeX environment → TeX bin directory, or fix `PATH` and rerun `scripts/install.sh --service`. |
| An AI CLI is "not found" | It was installed after the service. Rerun `scripts/install.sh --service`, or set `claudePath` or `codexPath` in the configuration. |
| Apple Silicon is slow, or esbuild fails | Node.js is an x64 build under Rosetta. Install arm64 Node.js, delete `node_modules`, and rerun the installer. |

## 9. Final report

Finish with a short report to the user that covers:

- **Platform:** the OS, the architecture, and the Node.js version and its path.
- **Mode and address:** the mode, the URL, and how to sign in (authenticated mode).
- **Service:** the service manager, the definition file, and the commands to start, stop, restart and view logs.
- **Components:** what you installed or reused (TeX distribution and its bin directory, Claude Code, Codex, bubblewrap) and where.
- **Proxy:** the proxy configuration, without secrets.
- **Verification:** each check from [section 7](#7-verify) with its result. List anything you could not verify, with the reason, and what the user still has to do (CLI sign-in, browser sign-in approval, Windows logon task).
