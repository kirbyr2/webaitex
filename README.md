# WebAiTeX

WebAiTeX is a self-hosted, PDF-first LaTeX workbench for mathematicians. It runs as a background service on your own computer or server, and you use it from a web browser. It supports Linux (x64 and ARM64), macOS (Intel and Apple Silicon) and Windows through WSL 2.

You read the typeset paper, mark a step of a proof, and ask **Codex** or **Claude Code** about it. The agent can then edit the source, and you review the typeset result without leaving the PDF.

WebAiTeX drives the official `codex` and `claude` command-line tools you already have. It adds no prompt of its own, and it keeps no chat database: conversations are the CLIs' own history, so you can continue any of them in a terminal.

The interface is available in English, 简体中文, 繁體中文, 日本語, Français and Deutsch.

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
- [Operating modes](#operating-modes)
- [Signing in](#signing-in)
- [Remote access](#remote-access)
- [Agents](#agents)
- [Configuration](#configuration)
- [Security model](#security-model)
- [Development](#development)
- [Author and credits](#author-and-credits)
- [License](#license)

## Features

### Papers and PDFs

- **Repositories.** Each paper project is a Git repository on the server. A repository browser lets you open existing repositories, create new ones (or let an agent create one), and upload, download, move and extract files.
- **Builds.** Builds use `latexmk` and honour the project's `.latexmkrc`, including `$out_dir`. They can be automatic after every change or manual. **Build Diagnostics** lists errors and warnings with their source lines and shows the full log.
- **SyncTeX in both directions.** Cmd/Ctrl+click in the PDF jumps to the source. Cmd+Control+J (macOS) or Ctrl+Alt+J (Windows/Linux) jumps from the source to the PDF.
- **Views.** TeX, PDF and **Split** views, with optional synchronized scrolling.
- **PDF reader.** Page thumbnails, the document outline, zoom, find, internal links with a return position, and standalone reader tabs for any PDF.
- **Other documents.**
  - Markdown files open with Source, Preview and Split views and two-way navigation.
  - Static HTML files open with a sandboxed preview.
  - DjVu files open with their text layer and outline.
  - Plain text files open in the source editor.
- **Document layout.**
  - Drag a tab to show two documents side by side.
  - Swap the sidebar and the document area.
  - Switch to document full screen or Focus mode.
  - Reopened tabs restore their reading positions.
- **Source editor.** CodeMirror 6 with LaTeX completion, previews of `\ref` and `\cite` targets on hover, find and replace, and selectable file encodings.

### Notes: asking about a precise place in the paper

- In the PDF or a preview, a **Note** quotes text, frames a rectangle (a formula, a diagram), or marks a point. In the source editor, it quotes a range or marks a position.
- Mouse and trackpad shortcuts create Notes without changing tools, for example a middle-drag, a right-drag, or Shift and Space with the left button. Every gesture can be rebound in Settings.
- A rectangle over a displayed formula quotes the whole display from the source.
- Each Note is sent with its source location from SyncTeX (`File: path:line`) and the quoted passage.
- Notes are numbered and can carry screenshots and images. They live in **drafts**: one draft per message, with tabs, drag-and-drop between drafts, and **Preview & edit message** to see exactly what will be sent.
- From a Note's quotation, **Edit code here** opens the TeX source at that word.

### Agents

- **Codex** and **Claude Code** each have their own panel with the conversation, a composer and the history list. Conversations can be renamed, pinned or hidden, and their terminal resume command can be copied.
- **Model, effort and speed** for each conversation, read from the installed CLIs. Defaults for new conversations are in Settings.
- **Permissions.**
  - Codex: a working mode (Default, or Plan, which is read-only) and an approval policy.
  - Claude Code: the CLI's own permission modes.
  - Tool and command approvals appear in the chat.
- **While an agent works:**
  - **Send** queues the next message, which is delivered when the reply ends.
  - **Steer** hands a queued message to the running reply.
  - **BTW** (Claude Code) asks a side question.
  - **Stop** ends the turn.
- **Goals.** The agents' native goal mode (`/goal`): set a completion condition and the agent keeps working until it is met. An indicator shows the goal's state, and the Goal menu sets, edits or clears it (Codex goals can also be paused and resumed).
- **Suggestions.** A suggested next message after each reply; press **Tab** to accept it. This can be turned off per agent.
- **Editing, retrying and branching.** Edit and resend an earlier message, retry a reply with another model or effort (both rewind the conversation natively), branch a conversation from a reply, or recall your last prompt with ↑.
- **Images.** Images an agent returns as image content (for example a generated image, or a picture a tool showed it) are previewed inline and can be downloaded. File paths in a reply are links that open the file.

### Reviewing changes

- In **Direct** mode, agent edits are applied immediately. **Changes** compares the typeset paper before and after.
- In **Review** mode, every change waits for you. The changes view shows typeset Before and After excerpts, which you accept or reject one by one.

### Workspace and tools

- **Search** across the repository, with regular expressions.
- **Git**: stage, unstage, discard, commit, view history and restore, and create or switch branches.
- **Terminal**: an interactive shell in the repository.
- **Share links**: give someone read-only access to a file without an account. Links have a lifetime and can be revoked.
- **Project entries**: a small `.webaitex` file opens its repository, and optionally one of its documents, from the repository browser's **Open** button or with a double-click on a desktop that has a WebAiTeX app ([details](#project-entries)).
- **Mobile layout**: on a phone, one document fills the screen. Rectangle Notes go straight to an agent, and the drawer holds files, chat and history. The magnifying glass in the reading toolbar searches the document (PDFs, compiled LaTeX, DjVu with a text layer, Markdown and HTML), with highlighted matches, a match count and previous/next buttons; rotating a PDF or DjVu page is in the **…** menu there.
- **Notifications**: workbench popups, optional Telegram and e-mail (SMTP) messages for sign-in codes, sign-ins, an agent waiting for your input, and long tasks that have finished, and native system notifications in the [desktop apps](#desktop-apps-optional).
- **Shortcuts**: every keyboard shortcut and Note gesture can be rebound under **Settings → Shortcuts and gestures**.

The [mouse, trackpad and keyboard guide](docs/tutorial/en.md) describes every gesture and shortcut. It is also available in [简体中文](docs/tutorial/zh.md), [繁體中文](docs/tutorial/zh-Hant.md), [日本語](docs/tutorial/ja.md), [Français](docs/tutorial/fr.md) and [Deutsch](docs/tutorial/de.md).

## Requirements

| Platform | Architectures | Browser (background service) | Electron Local | Electron Remote |
| --- | --- | --- | --- | --- |
| Linux | x64, ARM64 | systemd user unit | desktop app | desktop app |
| macOS | Intel, Apple Silicon | launchd LaunchAgent | desktop app | desktop app |
| Windows | x64, ARM64 | systemd inside **WSL 2** | native app, server inside WSL 2 | native app, no WSL |

The WebAiTeX server runs on Linux, macOS and, on Windows, inside a WSL 2 distribution; native Windows and WSL 1 cannot run it. In a browser installation on Windows, open WebAiTeX in a Windows browser at `http://127.0.0.1:9328`. The two optional desktop apps are described under [Desktop apps](#desktop-apps-optional).

- An ordinary (non-root) user account.
- Node.js 20 or newer (the current LTS release is recommended), npm, Git and Python 3.9 or newer (for the built-in terminal). On Apple Silicon, use a native arm64 Node.js.
- TeX Live, MacTeX or TinyTeX with `latexmk` and `synctex`. The installer does not require them: if they are not on `PATH`, it finishes with a note, and you can set the TeX bin directory later in **Settings → LaTeX → LaTeX environment**.
- Optional:
  - The agents: [Codex CLI](https://github.com/openai/codex) and/or [Claude Code](https://docs.anthropic.com/en/docs/claude-code).
  - `bubblewrap` (`bwrap`, Linux and WSL), which confines Claude Code's writes to the repository.

WebAiTeX is distributed as source code only. There are no prebuilt packages, installers or desktop applications: you build it on your own machine, which takes a minute, and use it in the browser you already have, or in a desktop app that you build yourself from `electron/`. The core project has no Electron dependency.

## Installation

### With a coding agent

[INSTALL_AGENT.md](INSTALL_AGENT.md) is written for coding agents such as Claude Code or Codex. Ask your agent to follow it, for example:

> Install WebAiTeX on this machine following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md

The agent asks which of three options you want and installs only what that option needs:

- **Browser:** the WebAiTeX server as a background service (systemd or launchd) that you open in your web browser. It uses authenticated mode, whether you later connect with a browser or with Electron Remote; the agent uses local mode only if you ask for it.
- **Electron Local:** a desktop app with its own WebAiTeX server. It starts the server with `--local` when it opens and stops it when it quits, without a background service or a browser. It is a choice for your own computer and has nothing to do with a server you install on a VPS. On Windows the server runs inside WSL 2.
- **Electron Remote:** a desktop client for an existing WebAiTeX server, for example one on a VPS. It installs and runs no server, and needs no TeX, Python, AI CLIs or WSL.

The agent installs the missing dependencies (Node.js, TeX, the AI CLIs, WSL 2 on Windows) with your consent, configures an optional proxy, builds the app you chose, and verifies the result. You sign in to the AI CLIs yourself. The same guide covers switching the authentication mode from the command line and updates, which keep the current mode and settings.

### By hand

Install as the user who will run WebAiTeX. Nothing is installed system-wide, and the scripts never use `sudo`. On Windows, run these commands inside WSL 2.

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex
cd ~/.local/share/webaitex
scripts/install.sh --check              # what is installed and what is missing; changes nothing
scripts/install.sh --service            # authenticated mode (browser sign-in), for a browser or Electron Remote
```

Add `--local` only for a personal computer that you use from its own browser, without sign-in (see [Operating modes](#operating-modes)).

Then open <http://127.0.0.1:9328>.

The installer:

1. Detects the platform and architecture, and checks Node.js, npm, Git and Python. It also warns about an Intel Node.js under Rosetta on Apple Silicon, or a Windows `node` inside WSL.
2. Runs `npm ci` and `npm run build`.
3. Links the `webaitex` command into `~/.local/bin`. Set `WEBAITEX_BIN_DIR` to choose another directory.
4. With `--service`, installs, enables and (re)starts the background service through `scripts/service.sh`, and waits until it answers:
   - **Linux and WSL 2:** the systemd **user** unit `~/.config/systemd/user/webaitex.service`, with `NoNewPrivileges=yes`. It also enables lingering, so the service runs without a login session and starts at boot. Use `--no-linger` to skip that.
   - **macOS:** the LaunchAgent `~/Library/LaunchAgents/io.github.kirbyr2.webaitex.plist`. It starts at login, restarts after a crash, and logs to `~/Library/Logs/WebAiTeX/webaitex.log`.

`--port N` sets another port. Without `--local` or `--auth`, reinstalling keeps the mode and port of the existing service. A new service uses authenticated mode.

The service copies your shell's `PATH`, so it finds `latexmk`, `claude` and `codex` the same way your shell does. On macOS it also adds `/Library/TeX/texbin` (MacTeX), and under WSL it leaves out the Windows directories (`/mnt/c/...`). Run the installer again after installing a new CLI somewhere else. For TeX alone, setting the TeX bin directory in **Settings → LaTeX → LaTeX environment** is enough.

On Windows, WSL starts the service when the distribution starts. [INSTALL_AGENT.md](INSTALL_AGENT.md#starting-with-windows-wsl-2) shows how to start it automatically when you sign in to Windows.

### Desktop apps (optional)

`electron/` is a separate npm project that builds two desktop apps from the same code. Its Electron dependencies are installed into `electron/node_modules` only, and only when you build an app. You build the app on the computer that runs it; [INSTALL_AGENT.md](INSTALL_AGENT.md#the-desktop-apps-electron-local-and-electron-remote) has the full steps for each platform, including the launcher, the Linux sandbox and Windows.

- **Electron Local** (`WebAiTeX`) runs the server of a local checkout while it is open, started with `--local` on `127.0.0.1` unless its `desktop.json` says otherwise. If a WebAiTeX server already answers on its port, it shows that one and leaves it running.
- **Electron Remote** (`WebAiTeX Remote`) connects to an existing server. The first launch asks for the protocol (HTTP or HTTPS), the host (a name, an IPv4 or an IPv6 address) and the port. The app remembers the address and your sign-in session and reconnects at the next start. **File → Change Server Address…** changes the address. You sign in on the server's own page, as in a browser, and certificates are checked normally.

**Versions.** The desktop app and its server are upgraded separately. About shows both, labeled *Desktop app* and *Connected server*, also when they are the same; when they differ, the app says so once per server and version pair in a session (**Continue** dismisses it). The web interface shows the server's version beside the logo on the sign-in screen, in the repository overview and, on a phone, at the bottom of the drawer.

Both apps have native menus for their platform, follow WebAiTeX's language setting (the menus switch as soon as you change it), keep WebAiTeX's own context menus and keyboard shortcuts, and use the WebAiTeX logo. Their pages run sandboxed, with context isolation and without Node.js.

**Native notifications.** The apps show the workbench notifications (an agent waiting for input or approval, long tasks that finished or are still running) as system notifications while the window is minimized, in the background or not in focus. While it is in focus you get the usual workbench popup instead, never both. They use the event selection, pauses and sound setting under **Settings → Notifications**, where the app adds its own switches. Clicking a notification brings the window back and opens the repository and the agent conversation it is about. There is no push service: notifications arrive only while the app runs and is connected to its server.

**Closing and quitting.** With **Keep Running When the Window Is Closed** (File menu, tray or menu bar icon, or Settings → Notifications), closing the window keeps the app running in the background with a tray icon (Windows, Linux) or a menu bar icon (macOS); **Quit** in that icon's menu, or the app's Quit command, stops it and its notifications. It is on by default on macOS and Windows and off on Linux, where not every desktop shows tray icons. Electron Local keeps its server running while the app runs in the background. Browser, Telegram and e-mail notifications are unchanged.

**Opening projects in Electron Local.** The server's files are this computer's, so Electron Local has no repository browser of its own. Its home screen and **File** menu use the system's folder dialogs (Finder's on macOS, File Explorer's on Windows, the desktop's file chooser on Linux): **Open Repository or Folder…**, **Open Project Entry…**, **New Git Repository…** (the usual form with the `.gitignore` and `.latexmkrc` templates; existing files are kept) and **Create Project Entry…**. **File → Open Recent** lists the recently opened repositories; one that was moved or deleted is reported and can be removed from the list, and **Clear Recent Projects** empties it. A folder that is not a Git repository can be initialized, or opened for Codex or Claude Code; a folder inside a repository opens that repository. Inside a repository, the file tree and everything else work as before. On Windows the server runs inside WSL 2: a folder on a drive (`D:\Papers` → `/mnt/d/Papers`) or inside WSL (`\\wsl.localhost\Ubuntu\home\…` → `/home/…`) is translated to the server's path and checked before anything opens; folders in another WSL distribution, on other network shares, or under a custom automount root other than `/mnt/` are refused with an explanation. In a browser and in Electron Remote the repository browser is unchanged, since the files belong to the server.

**Opening from the system.** Both apps open a folder or a `.webaitex` entry that you drop on their window, or on their icon where the system supports it (macOS Dock icon; on Windows and Linux, a launcher or shortcut that passes the path), that you pass on the command line, or that a file manager hands over. If the app is already running, that instance comes to the front; the open waits until the page is loaded and, if needed, signed in, and never starts a second server. **File → Show “Open in WebAiTeX” in …** (or Settings → Desktop app) adds, on request, an explicit action to the file manager and removes it again: a Finder Quick Action on macOS (`~/Library/Services`), a folder context-menu command and an *Open with* handler for `.webaitex` files on Windows (in the current user's registry, `HKCU\Software\Classes`), and a Nautilus script, a Dolphin service menu and a Nemo action on Linux, with a MIME type for `.webaitex` files. How folders open by default is not changed; `.webaitex` files get the app as their default only where none is set, and otherwise appear under *Open with*. This needs the packaged app.

**Paired folders in Electron Remote.** If you keep the server's files in sync with a folder on your computer (Syncthing, Nextcloud, …), Electron Remote can open the same project on the server when you open a local folder or entry. After the first connection it shows the server's starting directory (`fileBrowserRoot`, or the service user's home directory) and asks once for the local folder that corresponds to it; the pair is saved on this computer for that server and can be changed under **File → Paired Folders…** or Settings → Desktop app. A local folder (or the folder of an empty entry, or the repository of a document entry) is turned into a path relative to the local folder, such as `Math/Algebra`, and resolved against the paired server folder, whatever folder the repository browser shows. With `/Users/mei/Papers` or `D:\Papers` paired to `/srv/papers`, double-clicking `Math/Algebra/Algebra.webaitex` opens `/srv/papers/Math/Algebra`. The server checks that the target exists and is a repository before it opens. A target outside the pairing, missing on the server (not synced yet, or moved), or a starting directory that changed since pairing, shows both paths with **Review pairing** and **Browse the server**. WebAiTeX does not sync files itself.

Platform notes, honestly stated: notification delivery, permissions and click handling were tested with automated tests that stand in for Electron, not on real macOS, Windows or Linux desktops. On macOS the system asks once whether WebAiTeX may show notifications (System Settings → Notifications); an app you build yourself is not signed by a developer ID, and macOS may list or treat it differently from a signed app. On Windows, notifications are attributed to the app ID `io.github.kirbyr2.webaitex` (or `.remote`); Windows may only show them for apps that have a Start menu shortcut. The same holds for opening projects: the native dialogs, drops on the window or icon, the file-manager actions (macOS Quick Action, Windows registry commands, Nautilus/Dolphin/Nemo files), `open-file` events and the WSL path translation were tested with unit tests and a simulated desktop bridge in a browser, not inside Electron on real macOS, Windows or Linux desktops. Whether a given Linux file manager or desktop offers the actions depends on that desktop.

```sh
cd electron
npm ci                                  # Electron and @electron/packager (Node.js 22.12 or newer)
node scripts/desktop-config.js          # Electron Local only: write desktop.json for this checkout
npm run package:local                   # or: npm run package:remote; the app is in electron/out/
```

### Managing the service

```sh
scripts/service.sh status               # service manager state, version, mode and address
scripts/service.sh restart | stop | start
scripts/service.sh logs [-f]            # journalctl (Linux, WSL) or the log file (macOS)
scripts/service.sh install --local      # switch the mode (or --auth, --port N)
scripts/service.sh uninstall
```

You can also run the server in the foreground, for example to try it:

```sh
webaitex serve                          # authenticated mode, 127.0.0.1:9328
webaitex serve --local --port 9400      # local mode on another port
```

WebAiTeX refuses to run as root. On Linux, it also re-executes itself with `no_new_privs` (via `setpriv`), so neither the server nor the agents it starts can gain privileges through `sudo` or setuid programs.

### Proxy

To let the AI CLIs, Git and the terminal reach the internet through a proxy, put the variables in `~/.config/webaitex/environment` and restart the service:

```sh
HTTPS_PROXY=http://proxy.example:3128
HTTP_PROXY=http://proxy.example:3128
```

The server loads this file at startup and adds `localhost,127.0.0.1,::1` to `NO_PROXY`. Variables that are already set in the service's environment take precedence. The file works the same with systemd and launchd, and it is kept across updates.

### Upgrading

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh --service
```

The installer keeps the service's mode and port. `webaitex status` shows the version that is running. For the desktop apps, rebuild and reinstall the app after updating the source; their settings (`desktop.json`, the server address, the sign-in session and the paired folders) are kept, and so is a file-manager integration you added. See [INSTALL_AGENT.md](INSTALL_AGENT.md#9-update).

### Uninstalling

```sh
scripts/service.sh uninstall
rm ~/.local/bin/webaitex
rm -rf ~/.local/share/webaitex      # the program
rm -rf ~/.config/webaitex           # settings and sign-in sessions
```

Each repository keeps its WebAiTeX state in `.webaitex-local/`; delete those folders as well if you want. `.webaitex` project entries are ordinary files of your repositories and stay. Before removing a desktop app, turn off **File → Show “Open in WebAiTeX” in …** if you turned it on ([INSTALL_AGENT.md](INSTALL_AGENT.md#10-uninstall) lists the files and registry keys).

### Command-line reference

```
webaitex [serve] [--host HOST] [--port PORT] [--local]
                                               Start the server (default 127.0.0.1:9328);
                                               --local (or WEBAITEX_MODE=local): local mode
webaitex status                                Show whether the server runs, its mode and where it listens
webaitex login <request-code>                  Inspect and approve a browser sign-in
webaitex sessions                              List signed-in browser sessions
webaitex revoke <session-id>... | --all        Revoke sessions (takes effect immediately)
webaitex passkeys                              List registered passkeys and the passkey domain
webaitex passkeys revoke <passkey-id>... | --all
                                               Remove passkeys and end the sessions signed in with them
webaitex config                                Show the configuration file location and its contents
webaitex --version
```

## Operating modes

The same code runs in two modes. The mode is chosen when the server starts, on the service's command line (`--local`) or with `WEBAITEX_MODE=local`. It cannot be changed from the browser.

| | Authenticated mode (default) | Local mode (`--local`) |
| --- | --- | --- |
| For | Servers, VPSs, shared machines, any remote access, browsers and Electron Remote alike | A personal computer used only from its own browser, and Electron Local's own server |
| Sign-in | Browser sign-in approved from a terminal ([below](#signing-in)) | None |
| Reachable from | Wherever you expose it (SSH tunnel, HTTPS reverse proxy) | This computer only |

In local mode, WebAiTeX:

- Listens on a loopback address only. It refuses to start with `--host` set to another address, and a non-loopback `host` saved for authenticated mode is replaced by `127.0.0.1`.
- Accepts connections only from loopback addresses, and only with a `Host` header of `localhost`, `127.0.0.1` or `[::1]`. This protects against DNS rebinding.
- Refuses any request that carries reverse-proxy headers (`X-Forwarded-For`, `Forwarded`, …), so it cannot be published through a proxy by mistake.
- Refuses API calls and WebSocket connections that the browser marks as coming from another website (`Origin`, `Sec-Fetch-Site`).
- On Linux and WSL, also refuses connections from processes of other user accounts on the same machine.
- Has no sign-in pages, sessions or verification codes. **Settings → Login and Security** shows the mode instead.

Local mode trusts every program running as your user on the computer, and the Terminal panel is a real shell. Use authenticated mode on any machine that other people use.

## Project entries

A project entry is a file with the extension `.webaitex` that opens a repository in WebAiTeX:

- **Empty** (zero bytes): opens the directory that contains it. **New Git Repository** creates an empty `.webaitex` at the repository root by default (a checkbox in its form; an existing one is kept).
- **A document entry** is JSON with two relative paths: `{"repository": ".", "open": "main.tex"}`. `repository` is resolved from the directory that contains the entry, then `open` from that repository's root. An entry with `open` must also have `repository`; `{"repository": ".."}` alone opens a repository without a document.

If the repository is missing or not a Git repository, WebAiTeX says so and opens nothing. If the repository is valid but the document is missing or outside it, the repository opens with a message about the document.

**Create Project Entry…** is in the repository browser's toolbar and its menus, in the file tree's menu (right-click empty space: the open repository, even when a subfolder is selected; right-click a file: **Create WebAiTeX Entry for This File…**), and in Electron Local's File menu. It suggests a name from the document or the folder, saves at the repository root unless you choose another folder (then `repository` is recalculated from there), shows the repository and document it will open and its exact contents, and never replaces an existing file: with a name that is taken it suggests another one, such as `main 2.webaitex`. A repository can have several named entries.

Nested repositories work as expected. With `Papers/` and `Papers/Algebra/` both Git repositories and the entry in `Papers/Algebra/`, `{"repository":".","open":"main.tex"}` opens the `Algebra` workspace and `{"repository":"..","open":"Algebra/main.tex"}` opens the `Papers` workspace; both show the same document.

The same rules apply to the repository browser's **Open** button (and a double-click on the entry there), to a double-click or drop in the desktop apps, and, through [paired folders](#desktop-apps-optional), to Electron Remote. Entries contain only relative paths, so they keep working when the folder is synced to another computer or moved as a whole.

## Signing in

This section applies to authenticated mode. WebAiTeX has no passwords. A browser, phone or Electron Remote signs in with a one-time code approved from a shell on the server, or with a [passkey](#passkeys). Both give the same kind of session.

### One-time code

1. Open WebAiTeX. The sign-in page shows a command such as `webaitex login 7K3M9R2DXP`. The request expires after five minutes.
2. Run that command over SSH as the WebAiTeX user. It shows the request time, the browser's reported outbound IP address and its device details. Type `y` to approve.
3. Paste the response code into the browser that made the request. The code works once, only in that browser, and expires within 60 seconds.

### Passkeys

A passkey signs you in with Face ID, Touch ID, Windows Hello, a device PIN or a security key, without SSH and without a user name. WebAiTeX uses standard WebAuthn: discoverable credentials, user verification required, no attestation. The server stores each passkey's public key, name and dates (`passkeys.json` in the configuration directory); the private key and the biometric check stay with your credential provider (iCloud Keychain, Google Password Manager, Windows Hello, a password manager or a security key).

**Set up** (once, in **Settings → Login and Security → Passkeys**):

1. Passkeys need HTTPS and a domain name (`http://localhost` also works, for testing). Enter the **passkey domain** (RP ID), such as `latex.example.org`, and every **origin** that browsers use to open WebAiTeX, such as `https://latex.example.org`. Behind a [reverse proxy](#remote-access) these are the public name and address, not the backend's. The settings are saved as `"passkey": { "rpId": …, "origins": [ … ] }` in `config.json`. A page opened at any other address, such as an IP address or an SSH tunnel, keeps the one-time code.
2. **Add a passkey** within five minutes of signing in. Later, adding one needs a fresh authorization first: confirm with a passkey you already have, or approve the request in a terminal with `webaitex login <code>` (the terminal shows that the request is for adding a passkey, and it cannot sign anyone in).

The domain cannot be changed later without making the existing passkeys unusable: a passkey belongs to the domain it was created for.

**Sign in:** choose **Sign in with a passkey** on the sign-in page. With a provider that syncs passkeys, a passkey created on one device is offered on your others: with iCloud Keychain, one created on a Mac is offered on an iPhone or iPad signed in to the same Apple Account, which confirms it with Face ID or Touch ID. The one-time code stays on the sign-in page for devices, browsers and addresses without passkeys.

**Manage:** the list shows each passkey's name, creation date, last use and how many sessions it signed in. **Remove** deletes the passkey on the server and ends the sessions signed in with it at once (also `webaitex passkeys revoke <id>` on the server). Deleting a passkey from a device's password manager does **not** remove it on the server or sign anything out, so remove it in WebAiTeX as well. Where the browser supports it, removing a passkey in WebAiTeX also tells that browser's provider that it no longer exists.

What was tested: registration, sign-in with a synced copy on a second device, re-authorization, removal, expiry and the one-time-code fallback, with software authenticators in automated tests and Chrome's virtual authenticator. Real iCloud Keychain sync, Face ID and Touch ID, Windows Hello and Android were not tested. Electron Remote shows the same sign-in page; whether the system's passkeys can be used inside it depends on Electron and the platform and was not verified, so the one-time code remains available there.

### Sessions

- After sign-in, the browser holds an HttpOnly, SameSite=Strict session cookie. The cookie is marked Secure over HTTPS.
- Sessions last 180 days by default.
- A browser that has not been used for 30 days must verify again before access is restored. It can verify with a code sent through Telegram or e-mail, if configured, with the SSH approval again, or by signing in with a passkey.
- Sign-in requests and attempts are rate-limited. Pending requests are discarded when the server restarts.
- **Settings → Login and Security → Signed-in devices** lists your sessions with their recent activity. You can revoke one session, all others, or all of them, or use `webaitex sessions` and `webaitex revoke` on the server.
- Revocation takes effect immediately, including for open live connections and terminals.

## Remote access

Remote access requires authenticated mode. WebAiTeX listens on `127.0.0.1:9328` by default. To use it from another computer, either:

- **SSH tunnel**: run `ssh -N -L 9328:127.0.0.1:9328 you@your-server`, then open <http://127.0.0.1:9328>.
- **Reverse proxy**: keep WebAiTeX on loopback and put a TLS-terminating reverse proxy in front of it.
  - The proxy must forward WebSocket upgrades for `/ws`, which carries live updates and the terminal.
  - WebAiTeX accepts `X-Forwarded-For` and `X-Forwarded-Proto` only from the addresses in `trustedProxies` (loopback by default).
  - Set the Host header to the public host name, overwrite any incoming forwarding headers, and keep the backend port private.

Caddy:

```
latex.example.org {
  reverse_proxy 127.0.0.1:9328
}
```

nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:9328;
  proxy_http_version 1.1;
  proxy_set_header Upgrade $http_upgrade;
  proxy_set_header Connection "upgrade";
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_set_header X-Forwarded-For $remote_addr;
}
```

To serve HTTPS directly instead, set `tlsCert` and `tlsKey` (paths to PEM files).

In a browser, open the proxy's address. In [Electron Remote](#desktop-apps-optional), enter its protocol, host and port (for example HTTPS, `latex.example.org`, 443), or HTTP, `127.0.0.1` and the tunnel's port for an SSH tunnel. The certificate must be one that the operating system trusts.

## Agents

Each CLI handles its own sign-in, so sign in once on the server over SSH:

```sh
claude                    # follow the login prompt
codex login --device-auth
```

The agent panels and Settings show whether each CLI is signed in.

- **Messages are exactly what you see.** **Send ▾ → Preview & edit message** shows the Markdown and images that will be sent. WebAiTeX adds no system prompt or instructions.
  - A message with one Note starts with `File: path:line` (or `path:first–last`), followed by the quoted passage as `> ` lines and your question.
  - With several Notes, each is numbered `[1]`, `[2]`, … and an optional general comment comes last.
- **History is the CLIs' own**: Claude Code sessions in `~/.claude/projects/` and Codex threads through `codex app-server`.
  - A conversation started in the browser can be continued in a terminal, and the other way round. The history menu copies the exact resume command.
  - A Codex conversation is released after each turn, so the terminal can resume it.
- **Model, effort and speed** are passed to the CLI natively:
  - Codex: `turn/start` parameters.
  - Claude Code: `--model`, `--effort` and fast mode.
  - Values you have not set leave the CLI's own defaults.
- **Working directory and sandbox.** Agents run in the repository root. They can read anywhere the WebAiTeX user can, but they can write only inside the repository.
  - Claude Code runs inside `bwrap` with a read-only root file system; the repository and the CLI's own state directories are writable.
  - Codex uses its native `workspace-write` sandbox, with the repository as the only writable root and network access off.
  - Plan mode is read-only.
  - Without a working `bwrap`, Claude Code runs unconfined. That is always the case on macOS, where bubblewrap does not exist. The shield (permissions) menu of the Claude Code panel says which applies.
  - Codex's native sandbox works on Linux, WSL 2 and macOS.
- A running task stays bound to the paper it started from, even if you switch tabs.

## Configuration

Global settings are stored in `~/.config/webaitex/config.json` (or `$XDG_CONFIG_HOME/webaitex`, or `$WEBAITEX_CONFIG_DIR`). Most of them can be changed in **Settings**. `webaitex config` prints the file's location. The same directory can hold an `environment` file with variables for the server and the programs it starts, such as a [proxy](#proxy).

Edit the file by hand only while the server is stopped, because the server keeps the configuration in memory and rewrites the file.

| Key | Default | Meaning |
| --- | --- | --- |
| `host`, `port` | `127.0.0.1`, `9328` | Listening address. Changes apply after a restart. `WEBAITEX_HOST`/`WEBAITEX_PORT` and `--host`/`--port` override them. In local mode the host must be a loopback address. |
| `language` | `en` | `en`, `zh`, `zh-Hant`, `ja`, `fr` or `de`. |
| `autoBuild` | `true` | Default build mode for newly opened repositories (automatic or manual). |
| `reviewMode` | `direct` | Default for newly opened repositories: `direct` or `review`. |
| `texmfHome` | — | A personal texmf tree for builds (`TEXMFHOME`), for example with your own packages and a shared `.bib` file. |
| `bibInputs` | — | Extra BibTeX search directories (`BIBINPUTS`). |
| `texBinDir` | — | A TeX bin directory put first on `PATH` for builds, SyncTeX, formula previews and `kpsewhich` (Settings → LaTeX → LaTeX environment). Empty uses the service's `PATH`. |
| `fileBrowserRoot` | home directory | Where the repository browser starts. |
| `agentDefaults` | CLI defaults | `{ model, effort, speed }` per agent for new conversations. |
| `predictNext` | on for both | Suggested next messages, per agent. |
| `sandbox` | `auto` | `auto` confines Claude Code with `bwrap` when `bwrap` works on the machine; `off` never uses it. |
| `sessionDays` | `180` | Lifetime of sign-in sessions (authenticated mode). |
| `passkey` | not set | `{ "rpId": "latex.example.org", "origins": ["https://latex.example.org"] }`: the passkey domain and the origins where passkeys work (Settings → Login and Security). |
| `cookieSecure` | `auto` | `auto`, `true` or `false`. |
| `trustProxy`, `trustedProxies` | `true`, `["127.0.0.1", "::1"]` | Which peers may send `X-Forwarded-*` headers. |
| `tlsCert`, `tlsKey` | — | Serve HTTPS directly. |
| `latexmkPath`, `synctexPath`, `claudePath`, `codexPath` | command names | Alternative executables. |
| `notifications` | off | Telegram and SMTP channels and the events each one receives (Settings → Notifications). |

`webaitex status` shows the address the running server actually listens on. It also shows the saved configuration when that differs, for example after a change in Settings.

`autoBuild` and `reviewMode` only apply to repositories opened for the first time. Each repository's own values are changed from the PDF toolbar's **…** menu.

Each repository keeps its local state in `.webaitex-local/`. It holds the build and review modes, open tabs and layout, drafts, comparison PDFs and attachments. WebAiTeX adds `.webaitex-local` to `.git/info/exclude`, and to `.stignore` when the repository is synced with Syncthing, so this state is never committed or synced.

## Security model

WebAiTeX gives a signed-in browser the same power as an SSH session for the WebAiTeX user. In particular, the Terminal panel is an unsandboxed shell. Treat browser sessions accordingly:

- Run WebAiTeX as a dedicated, unprivileged user if the machine is shared, and use authenticated mode there.
- Keep it on loopback behind an SSH tunnel or an HTTPS reverse proxy.
- Revoke sessions you no longer use.

Electron Remote holds a signed-in session like a browser does; sign out on the server's page to end it.

In local mode, any browser and any program of your user account on the computer has that power without signing in. The checks under [Operating modes](#operating-modes) keep out other computers, other websites and (on Linux) other accounts. Local mode is not a substitute for authenticated mode on a shared or remotely reachable machine.

The agents are sandboxed as described under [Agents](#agents). Share links give read-only access to the single file they were created for, until they expire or are revoked.

## Development

```sh
npm ci
npm run build                                  # bundle web/ into dist/
WEBAITEX_CONFIG_DIR=/tmp/webaitex-dev node bin/webaitex.js serve --port 9400
```

Use a separate `WEBAITEX_CONFIG_DIR` for a development server, so that its sessions and settings stay apart from your own installation. Approve the development browser with `WEBAITEX_CONFIG_DIR=/tmp/webaitex-dev node bin/webaitex.js login <code>`, or add `--local` to skip sign-in.

```sh
npm test                                       # tests (node:test): operating modes, environment file, desktop apps
```

The desktop apps' tests (`electron/test/`) need no Electron. To run the apps from the source tree:

```sh
cd electron && npm ci
npm run start:local                            # Electron Local, with desktop.json (node scripts/desktop-config.js)
npm run start:remote                           # Electron Remote
WEBAITEX_DESKTOP_CONFIG_DIR=/tmp/wtx-remote npm run start:remote   # with separate settings
```

To try the service scripts without touching your own service, give the instance another name and configuration directory. Keep the directory path short, because the control socket inside it must fit the Unix socket path limit:

```sh
WEBAITEX_SERVICE_NAME=webaitex-dev WEBAITEX_CONFIG_DIR=~/.cache/wtx-dev scripts/service.sh install --local --port 9400 --no-linger
WEBAITEX_SERVICE_NAME=webaitex-dev scripts/service.sh uninstall
```

Code layout:

- `bin/webaitex.js`: the command-line entry point.
- `scripts/install.sh`, `scripts/service.sh`: the installer and the systemd/launchd service management.
- `test/`: automated tests (`npm test`).
- `electron/`: the optional desktop apps (a separate npm project): `src/shared/` (menus, languages, window and security policy, preload), `src/local/` (Electron Local's server supervisor), `src/remote/` and `src/pages/` (Electron Remote's connection dialog), `scripts/` (packaging, icons, `desktop-config.js`).
- `INSTALL_AGENT.md`: installation, update and verification steps for coding agents.
- `server/`: the Node.js HTTP and WebSocket server, builds, SyncTeX, Git, files, sign-in and local mode (`localmode.js`), notifications, and the Codex (`codex app-server`) and Claude Code (`claude -p --input-format stream-json`) drivers.
- `shared/`: code used by both the server and the client, such as the message format and TeX parsing helpers.
- `web/`: the Preact client, with pdf.js, CodeMirror 6, xterm.js and KaTeX. `scripts/build.js` bundles it with esbuild.
- `web/locales/`: interface translations. English strings are the keys.
- `docs/tutorial/`: the mouse, trackpad and keyboard guide.
- `branding/`: the logo and model marks. `node branding/build-logo.cjs` and `node branding/build-model-icons.cjs` regenerate them. Both scripts need Chrome and `npm install --no-save puppeteer-core`.

## Author and credits

WebAiTeX is written and maintained by [kirbyr2](https://github.com/kirbyr2). Questions, bug reports and suggestions are welcome as [GitHub issues](https://github.com/kirbyr2/webaitex/issues).

WebAiTeX was developed with the help of [Claude Code](https://claude.com/claude-code), Anthropic's agentic coding tool.

OpenAI, Codex, Claude and Claude Code are trademarks of their respective owners. WebAiTeX is an independent project and is not affiliated with or endorsed by OpenAI or Anthropic. The small agent marks in the interface only show which tool wrote a reply, and they are not covered by the MIT license.

## License

MIT. Copyright (c) 2026 kirbyr2. See [LICENSE](LICENSE).
