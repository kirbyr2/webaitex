# Installing WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md)

WebAiTeX has two parts: the **desktop app**, which you download, and a **server**, which does the work (builds, agents, the terminal). The server can run on your computer, on a VPS, or both; the app keeps a list of servers and opens each in its own windows. A browser works with a server too.

Coding agents have their own, more detailed guide: [INSTALL_AGENT.md](../../INSTALL_AGENT.md).

<a id="app"></a>
## 1. The app

Download the app for your platform from the [latest release](https://github.com/kirbyr2/webaitex/releases/latest) (a release that changed only the server has no app files; then take the newest one that has them):

| Platform | File |
| --- | --- |
| macOS, Apple Silicon | `WebAiTeX-<version>-mac-arm64.zip` |
| macOS, Intel | `WebAiTeX-<version>-mac-x64.zip` |
| Windows (x64) | `WebAiTeX-<version>-win-x64-setup.exe` |
| Windows (arm64) | `WebAiTeX-<version>-win-arm64-setup.exe` |
| Linux (x86_64) | `WebAiTeX-<version>-linux-x86_64.tar.gz` |
| Linux (aarch64) | `WebAiTeX-<version>-linux-aarch64.tar.gz` |

Which one: on Windows, **Settings → System → About → System type** says *x64-based processor* or *ARM-based processor*; on Linux, `uname -m` prints `x86_64` or `aarch64`; on a Mac, **Apple menu → About This Mac** shows the chip (*Apple M…* is Apple Silicon).

**With the commands** (recommended): replace `<version>` with the release's version, such as `0.3.1`, and paste the block for your platform into a terminal (PowerShell on Windows). It downloads the app, installs it and opens it; run again later, it replaces the app and keeps your settings.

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

**By hand:**

- **macOS:** unzip the file and move `WebAiTeX.app` to `~/Applications`. The app is not signed by a registered developer, so macOS refuses to open it after a browser download; run `xattr -cr ~/Applications/"WebAiTeX.app"` in Terminal once, then open it.
- **Windows:** run the installer. It installs for you only, without administrator rights, into `%LOCALAPPDATA%\Programs\WebAiTeX` by default, changeable during installation, adds WebAiTeX to the Start menu and, unless you untick it, puts a shortcut on the desktop. Windows SmartScreen warns about it once because it is not signed: choose **More info → Run anyway**.
- **Linux:** unpack the archive into `~/.local/share/webaitex-desktop/app` and start `webaitex-desktop` there. If it stops with a message about the *SUID sandbox helper*, see [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) (an AppArmor profile; never use `--no-sandbox`).

When the app opens for the first time, its list of servers is empty. Choose **Set Up a Server…** under the list and pick where your server runs: on this computer (section 2) or on a VPS (section 3). Once it's installed, close the guide with × and add the server with **+ Add Server**.

<a id="this-computer"></a>
## 2. A server on this computer

The app starts this server when you open a window on it and stops it when you close the last one. No background service is needed.

### With a coding agent (recommended)

Open Claude Code, Codex or another coding agent in a terminal on this computer and paste this prompt (the app's **Set Up a Server → On this computer** has it too, with **Copy Prompt**):

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). Before installing the backend, check for Node.js and Git, install whichever is missing, and verify both with `node --version` and `git --version`. On macOS, if Git reports missing developer tools, follow INSTALL_AGENT.md: run `xcode-select --install`, ask me to confirm the system dialog, and continue only once `git --version` works. When you're done, tell me what to enter in the app.
```

The agent installs everything and tells you what to enter in the app.

### By hand

Prerequisites:

- **macOS:** the Command Line Tools (`xcode-select --install`), [Node.js](https://nodejs.org/) (for example `brew install node`), and TeX ([MacTeX](https://tug.org/mactex/) or [TinyTeX](https://yihui.org/tinytex/)).
- **Linux:** Git, Python 3, Node.js (a current LTS release, for example with [nvm](https://github.com/nvm-sh/nvm)), TeX Live with `latexmk`, and optionally bubblewrap.
- **Windows:** WSL 2 with Ubuntu (`wsl --install -d Ubuntu` in an administrator PowerShell), set as the default distribution; then everything as on Linux, **inside WSL**.
- Optional everywhere: the AI CLIs [Claude Code](https://docs.anthropic.com/en/docs/claude-code) and [Codex](https://github.com/openai/codex), signed in once in a terminal.

Node.js must be the version in WebAiTeX's `package.json` (`engines`) or newer, and it must be found by a new login shell: the app starts the server with your login shell's `PATH`.

Then, in a terminal (on Windows: in WSL):

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### In the app

**Add Server → This computer**. It fills in `http://127.0.0.1:9328`, turns on **Run this server with the app** and uses the checkout `~/.local/share/webaitex`. Choose **Save**, then **Connect**. If something is missing, the app says what and gives the command that fixes it.

<a id="vps"></a>
## 3. A server on a VPS

On a VPS the server runs as a background service, always on, and you sign in with a passkey or a one-time code. You can use it from the app, from any browser and from your phone.

### With a coding agent (recommended)

Connect to the VPS with SSH, start a coding agent there, and paste this prompt (the app's **Set Up a Server → On another computer (a VPS)** has it too):

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

The agent installs the server, the HTTPS certificate and the passkey settings. What it can't do for you, such as creating the DNS record at your domain's provider, is listed in its final report.

### By hand

1. Install the prerequisites as in section 2 (Linux), then:

   ```sh
   git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh --service
   ```

2. **A domain with HTTPS that ends on the VPS.** Create a DNS record for your domain (for example `latex.example.org`) pointing at the VPS. With Cloudflare and similar providers, set it to **DNS only**, not proxied. Then put a reverse proxy with a Let's Encrypt certificate in front of WebAiTeX, forwarding to `127.0.0.1:9328` with WebSocket on. With [Caddy](https://caddyserver.com/), this is the whole configuration:

   ```
   latex.example.org {
     reverse_proxy 127.0.0.1:9328
   }
   ```

   If all your devices are yours, [Tailscale](https://tailscale.com/) is an alternative: `tailscale serve --bg 9328` gives the server an `https://…ts.net` address without a domain or open ports.
3. **The passkey domain:**

   ```sh
   webaitex config set passkey '{"rpId":"latex.example.org","origins":["https://latex.example.org"]}'
   scripts/service.sh restart
   ```

A bare IP address can't use passkeys: browsers allow them only over HTTPS on a domain name. There you can still sign in with the one-time code, through an SSH tunnel.

### In the app

**Add Server → Another server**, and enter the address, such as `https://latex.example.org`. Sign in on the server's page: the first time with the one-time code (run the `webaitex login <code>` it shows over SSH on the VPS), or with **Use a passkey in your browser** once you have a passkey. Add passkeys in **Settings → Login and Security → Passkeys**.

<a id="update"></a>
## 4. Updating

**The app.** Each server requires one exact app version. When the app doesn't match a server, it says so for that server and offers **Copy Update Commands**: paste them into a terminal (PowerShell on Windows) and the app quits, updates and opens again. For a server the app runs, the same paste first updates the server's checkout. **Open Release Page** shows the same commands.

**A server.** In its checkout (on Windows: in WSL):

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

Add `--service` for a server that runs as a service (a VPS): it rebuilds and restarts it, keeping its settings. Your repositories, settings, sign-ins and passkeys are kept.
