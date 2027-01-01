# Installing WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

<!-- install-table: written by scripts/releasenotes.mjs docs -->
Only the **server** is required: it builds your papers and runs the agents and the terminal. The **desktop app** is optional: any browser, on a computer or a phone, can be used instead, with nothing to install.

**The server's computer needs Node.js, Git, Python 3 and TeX first; a coding agent with the prompt below installs them for you.**

| Server | Used from | Install, and what it needs |
| --- | --- | --- |
| **On this computer** | the desktop app on this computer, which starts and stops it, or a browser on this computer | [macOS](#this-computer-macos) <sub>Node.js, Git, MacTeX</sub><br>[Windows (in WSL 2)](#this-computer-windows) <sub>WSL 2, then Node.js, Git, Python 3, TeX Live in it</sub><br>[Linux](#this-computer-linux) <sub>Node.js, Git, Python 3, TeX Live</sub> |
| **On a VPS** | any browser (computer or phone) and/or the desktop app on your own computers; the VPS runs it as an always-on HTTPS service, with no app installed there | [Linux VPS](#vps-by-hand) <sub>Node.js, Git, Python 3, TeX Live</sub> |

A coding agent can install the server instead: the prompt is at the top of [2. A server on this computer](#this-computer) and [3. A server on a VPS](#vps).

| **Desktop app (optional)** | macOS | Windows | Linux |
| --- | --- | --- | --- |
| | [Apple Silicon](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-mac-arm64.zip) · [Intel](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-mac-x64.zip) | [x64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-win-x64-setup.exe) · [arm64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-win-arm64-setup.exe) | [x86_64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-linux-x86_64.tar.gz) · [aarch64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-linux-aarch64.tar.gz) |

Which one: on a Mac, **Apple menu → About This Mac** shows the chip (*Apple M…* is Apple Silicon); on Windows, **Settings → System → About → System type** says *x64-based processor* or *ARM-based processor*; on Linux, `uname -m` prints `x86_64` or `aarch64`.
<!-- /install-table -->

Coding agents have their own, more detailed guide: [INSTALL_AGENT.md](../../INSTALL_AGENT.md).

<a id="app"></a>
## 1. The desktop app (optional)

The desktop app is optional: every server also works in a browser, on a computer or a phone, with nothing to install. If you use only a browser, go on to section 2 or 3.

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

Download the file with your browser (or the app's **Download** button, see section 4); no commands are needed. Then:

- **macOS:** unzip the file, move `WebAiTeX.app` to Applications (or `~/Applications`) and open it. The app is not signed by a registered developer: if macOS refuses to open it, go to **System Settings → Privacy & Security** and choose **Open Anyway**.
- **Windows:** run the installer. It installs for you only, without administrator rights, into `%LOCALAPPDATA%\Programs\WebAiTeX` by default, changeable during installation, adds WebAiTeX to the Start menu and, unless you untick it, puts a shortcut on the desktop. Windows SmartScreen warns about it once because it is not signed: choose **More info → Run anyway**.
- **Linux:** unpack the folder anywhere, for example to `~/.local/share/webaitex-desktop/app`, and start `webaitex-desktop` in it. At each start the app adds itself to the applications menu, which also opens `webaitex://` links and `.webaitex` entries. If it stops with a message about the *SUID sandbox helper*, see [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) (an AppArmor profile; never use `--no-sandbox`).

When the app opens for the first time, its list of servers is empty. Choose **Set Up a Server…** under the list and pick where your server runs: on this computer (section 2) or on a VPS (section 3). Once it's installed, close the guide with × and add the server with **+ Add Server**.

<a id="this-computer"></a>
## 2. A server on this computer

The app starts this server when you open a window on it and stops it when you close the last one. No background service is needed. To use it from a browser on this computer instead, install it as a service: `scripts/install.sh --service` in place of `scripts/install.sh` below, then open `http://127.0.0.1:9328`.

### With a coding agent (recommended)

Open Claude Code, Codex or another coding agent in a terminal on this computer and paste this prompt (the app's **Set Up a Server → On this computer** has it too, with **Copy Prompt**):

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). When you're done, tell me what to enter in the app.
```

The agent installs everything and tells you what to enter in the app.

### By hand

Node.js must be the version in WebAiTeX's `package.json` (`engines`) or newer, and it must be found by a new login shell: the app starts the server with your login shell's `PATH`.

Optional everywhere: the AI CLIs [Claude Code](https://docs.anthropic.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) and [Antigravity](https://antigravity.google/) (`curl -fsSL https://antigravity.google/cli/install.sh | bash`), signed in once in a terminal.

A Codex conversation can be used in one program at a time: while ChatGPT, or Codex in a terminal, has it open, it cannot be used in WebAiTeX, and the other way round. Quit the other program completely first (⌘Q on a Mac; closing its window is not enough).

<a id="this-computer-macos"></a>
#### macOS

Prerequisites: the Command Line Tools (`xcode-select --install`), [Node.js](https://nodejs.org/) (for example `brew install node`), and TeX ([MacTeX](https://tug.org/mactex/) or [TinyTeX](https://yihui.org/tinytex/)).

Then, in a terminal:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-windows"></a>
#### Windows (inside WSL 2)

Prerequisites: WSL 2 with Ubuntu as the default distribution; inside it, Git, Python 3, Node.js and TeX Live as on [Linux](#this-computer-linux).

First, in an administrator PowerShell (restart if asked, then open **Ubuntu** from the Start menu and create your Linux user):

```powershell
wsl --install -d Ubuntu
```

Then, inside WSL, install the rest as on [Linux](#this-computer-linux) and run:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-linux"></a>
#### Linux

Prerequisites: Git, Python 3, Node.js (a current LTS release, for example with [nvm](https://github.com/nvm-sh/nvm)), TeX Live with `latexmk`, and optionally bubblewrap.

Then, in a terminal:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### In the app

**Add Server → This computer**. It fills in `http://127.0.0.1:9328`, turns on **Run this server with the app** and uses the checkout `~/.local/share/webaitex`. Choose **Add Server**: the app starts the server, checks that it runs in local mode and only then saves it. Then **Connect**. If something is missing, the app says what and gives the command that fixes it.

<a id="vps"></a>
## 3. A server on a VPS

On a VPS the server runs as a background service, always on, and you sign in with a passkey or a one-time code. You can use it from the app, from any browser and from your phone. Nothing but the server is installed on the VPS.

### With a coding agent (recommended)

Connect to the VPS with SSH, start a coding agent there, and paste this prompt (the app's **Set Up a Server → On another computer (a VPS)** has it too):

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

The agent installs the server, the HTTPS certificate and the passkey settings. What it can't do for you, such as creating the DNS record at your domain's provider, is listed in its final report.

<a id="vps-by-hand"></a>
### By hand

1. Install the prerequisites as in [section 2 (Linux)](#this-computer-linux), then:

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

**The app.** Each server requires one exact app version. When the app doesn't match a server, it says so for that server and offers **Download**: it opens that version's file for your computer in the browser; replace the app with it as in section 1 (your settings are kept). **Open Release Page** has the same files. For a server the app runs, the notice also gives that server's update command (below), with **Copy Update Commands**; after running it, restart the backend.

**A server.** In its checkout (on Windows: in WSL):

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

Add `--service` for a server that runs as a service (a VPS): it rebuilds and restarts it, keeping its settings. Your repositories, settings, sign-ins and passkeys are kept.
