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
- **Views.** TeX, PDF and **Split** views, with optional synchronized scrolling. **Settings → Reader defaults** chooses the view a paper opens in (PDF, Source or Split; a paper without a PDF yet opens in Split) and the view of Markdown and HTML files (Preview, Source or Split). It applies to plain opens (the file tree, the repository overview, Open Recent, a project entry); a link or SyncTeX to a line, a Note and an open tab keep their own view, and a `.tex` file other than the paper's root opens in its source.
- **PDF reader.** Page thumbnails, the document outline, zoom, find, internal links with a return position, and standalone reader tabs for any PDF.
- **Trimmed reading.** **Hide margins and page headers** (on by default; the PDF tab's “…” menu, on phones too, and Settings → Reader defaults for new views) shows each PDF page without its white margins, running heads, running feet and page numbers, so the text is larger. It works on any PDF, not only TeX output:
  - A low-resolution render finds the ink; the text finds the running heads and feet: the outermost line at the top or bottom, set off by a gap, recurring at the same height on most pages, and a page number (`12`, `xii`, `Page 12`, `12 / 40`), starting or ending with one, or repeated. Only that line (and a rule next to it) is hidden; footnotes never are. Text turned 90° in a side margin on only one page or a few (an arXiv identifier) is hidden too. When nothing is recognized, only the white margins go.
  - Twoside documents get odd and even boxes of the same size, mirrored; oneside documents one box. A page whose content goes further (a wide figure, a margin note) shows it: content is never cut. Slides, landscape and differently sized pages stay whole. The first pages give the box at once, the rest are analysed in the background, and the result is cached per PDF version. At fit width the usual page fills the width; a page that shows more has the same scale (the same text size) and is wider, centred, and the view scrolls sideways.
  - A blue line marks each page break where something is hidden. Click it (tap on a phone) to show that break for now. Drag a page's edge (on a phone: long-press, then drag) to adjust the margins of every page; it snaps to the automatic position and to the page's edge, and in a twoside document the left and right edges mirror between odd and even pages. An edge set by hand is where you put it on every page, even if that cuts into the text (line numbers, a watermark, marks in the margin); edges you have not dragged stay automatic, and one dragged back to its automatic position is automatic again. Adjusted margins belong to the PDF (`.webaitex-local/pdf-margins.json`, the same on every device, kept after rebuilds); **Reset Margins** in the “…” menu returns to the automatic ones.
  - Everything keeps page coordinates: Notes, find, SyncTeX in both directions, links and the reading position. A target in a hidden part (a match in a running head) shows its page whole. Print, Download and Open in the system app use the original PDF.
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
- Notes are numbered and can carry screenshots and images. They live in **drafts**: one draft per message, with tabs, drag-and-drop between drafts, and **Preview & edit message** to see exactly what will be sent. Every window and device open on the repository shows the same drafts: a Note written or deleted in one appears or goes in the others at once.
- From a Note's quotation, **Edit code here** opens the TeX source at that word.

### Agents

- **Codex** and **Claude Code** each have their own panel with the conversation, a composer and the history list. Conversations can be renamed, pinned or hidden, and their terminal resume command can be copied.
- **Model, effort and speed** for each conversation, read from the installed CLIs. Every setting belongs to its conversation: model, effort, speed, the permission mode, Codex's working mode and the network switches. Changing one never changes other conversations. A new conversation starts from **Settings → Agent defaults** (model, effort, speed; anything not set there is the CLI's own default), with the permission mode at *Native session setting* and both network switches on. While a conversation is empty, a notice in its history shows the settings it will use.
- **Permissions.** The shield button under the composer shows the conversation's mode as an icon (gray for the asking modes, Accept edits, Auto and Deny all; a clipboard for Plan; amber for Allow all; a red warning for Full access). Each mode is listed once:
  - Codex: a working mode (Default, or Plan, which is read-only) and an approval policy: *Ask for untrusted commands* (`untrusted`), *Ask when needed* (`on-request`), **Allow all (in sandbox)**, **Deny all** (`never`) and **Full access (no sandbox)**.
  - Claude Code: the CLI's own permission modes, with `bypassPermissions` as **Allow all (in sandbox)** and `dontAsk` as **Deny all**, plus **Full access (no sandbox)**.
  - **Allow all (in sandbox)** keeps the agent in its sandbox and approves requests without asking. Claude Code runs in `bypassPermissions` inside WebAiTeX's bubblewrap sandbox; it is unavailable without the sandbox or when a Claude Code policy turns `bypassPermissions` off. Codex keeps `on-request` and its workspace-write sandbox, and WebAiTeX approves every request; Codex's requests are mostly sandbox escalations, so an approved command runs outside the sandbox.
  - **Full access (no sandbox)** is the agent's own unrestricted mode: Claude Code's `bypassPermissions` without bubblewrap, Codex's `never` with `danger-full-access`. The agent can then change anything the account can, including WebAiTeX's settings, its service and `~/.claude`, so WebAiTeX asks for confirmation once per conversation. It takes effect from the next turn.
  - Tool and command approvals appear in the chat. A card offers the agent's own answers (Claude Code: Allow, **Remember this rule** when the CLI suggests one, Deny; Codex: Allow, Allow for session, Deny) and **Chat permissions ▾**, the same menu as the shield button.
  - **Changing the mode while the agent works.** The task, its history and open requests stay. Allow all and Deny all apply at once: WebAiTeX answers the open requests and the later ones of the running turn itself, and each automatic answer leaves a line in the chat ("Allowed automatically: Bash · Allow all (in sandbox)"). Questions to you (AskUserQuestion, Codex's questions) are never answered automatically. Claude Code's other modes switch the running process with its `set_permission_mode` request; Full access, leaving it, and Codex's approval policy apply from the next turn, and the menu shows both the mode of this turn and the one selected for the next. A switch that fails is reported in the chat, and the previous mode stays.
- **Network.** Codex: **Allow network access** (on by default) sets the workspace-write sandbox's network access; Plan stays offline, and Full access always has network. Claude Code: **Web tools (WebFetch, WebSearch)** (on by default) disables only these two tools when off, in every mode; shell commands can still reach the network, since Claude Code itself needs it for its API calls. Both apply from the next turn.
- **While an agent works:**
  - **Send** reads **Queue** (with the Notes' count: **Queue (3)**) and queues the next message, which is delivered when the reply ends. Queued messages go out one per turn, in order; × on one turns it back into a draft. Send also reads Queue while anything is left in the queue (a failed item, for example), since a message then goes behind it.
  - A Note's Send shows the same state as the panel, for its agent: Queue, Send at, or Send. The other agent's small button follows that agent's state (its tooltip says "Queue for Codex", and the icon has a dot while it would queue).
  - **Steer** hands a queued message to the running reply.
  - **BTW** (Claude Code) asks a side question. A Note offers it too, left of its Claude Send (when Claude's button leads), under the same rule as the panel: Claude is replying in a conversation with an id and the draft isn't empty. It sends text only (disabled with "Text only" when the draft holds an image); Cmd/Ctrl+Enter in the Note asks it.
  - **Stop** ends the turn.
- **The queue is kept by the server**, one per conversation, the same on every device. It is sent with every browser closed and survives a server restart.
- **Usage limits.** When an agent reports a usage limit (Claude Code's `rate_limit_event`, Codex's `rate_limits`), the conversation stays busy until the reset, and its queue goes out by itself one minute after it. The time is an absolute instant: the agent's text and the time zones of the server, the browser or the phone never move it; each device shows it in its own local time.
  - **Queued automatically**, at the head of the queue: when the limited turn had already done work, Claude Code's continuation ("Your usage limit has reset. Continue the task you were working on…"), for both agents; when it was refused before doing anything, your message again.
  - While messages wait, a line above the queue reads "1 message sends at 11:51 PM · in 3 h 20 min" (the count includes the continuation and a refused message), with **Force send now** for when the limit is already gone (another account, an upgrade, an early reset), and Send reads **Queue**. The time can't be edited. Clicking it opens this hold's two switches, **Notify me when it starts** and **Notify me when it finishes**.
  - With nothing waiting (× on the last message), the agent is still limited: the line reads "Usage limit reached · resets at 11:51 PM · in 3 h 20 min" in a muted style, without Force send now or the switches, and Send reads **Send at 11:51 PM** (a message written now is held). After the reset the line goes. Emptying a paused queue unpauses it the same way.
  - A message refused again with a later reset goes back to the head with the new time; after three refusals in a row the queue pauses ("Paused after 3 rejected tries") until Force send now. A forced send does not count.
  - Notices: the event **Usage limit** in Settings → Notifications (Telegram on by default; its help text says when each fires) sends *limit hit* (once per agent and reset, naming where it happened first, with the limit, the start time and the queue's first line; a limit without a reset time also notifies, at most once per agent per hour), *started* (not when the queue was emptied) and *paused*; *finished* goes through the channels of Long task finished. Each names the agent, repository and conversation, with a link that opens it, and shows times as "11:51 PM (in 3 h 20 min)" in the time zone of the browser last used with the server.
  - A limit without a reset time is shown, and nothing is held. WebAiTeX never lets the CLI wait inside a request (`CLAUDE_CODE_RETRY_WATCHDOG` is removed from its environment), so every limit ends the turn.
  - Queued messages use the conversation's settings at the moment they go out. For runs that should finish unattended, choose **Allow all (in sandbox)**: a request that needs approval otherwise waits for you, with the usual notification.
- **Send to Claude / Send to Codex** in the file tree's context menu (also for several items picked with ⌘/Ctrl-click or Shift-click, and for folders) puts each path into the prompt as a link (`[name](<path>)`), at the cursor of the agent's last focused prompt or Note, else at the end of the prompt. The agent reads the files itself; nothing is attached.
- **Goals.** The agents' native goal mode (`/goal`): set a completion condition and the agent keeps working until it is met. An indicator shows the goal's state, and the Goal menu sets, edits or clears it (Codex goals can also be paused and resumed).
- **Suggestions.** A suggested next message after each reply; press **Tab** to accept it. This can be turned off per agent.
- **Editing, retrying and branching.** Edit and resend an earlier message, retry a reply with another model or effort (both rewind the conversation natively), branch a conversation from a reply, or recall your last prompt with ↑.
- **Images.** Images an agent returns as image content (for example a generated image, or a picture a tool showed it) are previewed inline and can be downloaded. File paths in a reply are links that open the file.

### Reviewing changes

- In **Direct** mode, agent edits are applied immediately. **Changes** compares the typeset paper before and after.
- In **Review** mode, every change waits for you. The changes view shows typeset Before and After excerpts, which you accept or reject one by one.

### Workspace and tools

- **Search** across the repository, with regular expressions.
- **Server updates**: an open page (also a desktop app's window) notices that the server was updated when it reconnects. A visible page shows "WebAiTeX was updated to X · Reload" (Reload saves first); a hidden page reloads by itself when no editor has unsaved edits.
- **Deleting goes to a trash.** Delete in the file tree or the repository browser asks nothing; the toast that follows has **Undo**. Several picked rows in the file tree (⌘/Ctrl+click, Shift+click) go together: **Delete {n} items** in their menu, or the Delete key (⌘⌫ on the Mac) in the tree, with one toast and one Undo. **Recently Deleted** (the trash button above the file tree, and in the repository browser) lists what was deleted: who deleted it (you, or an agent and its conversation), when, its size and the days left, with a filter over the name and folder. Items have checkboxes and a select-all for **Restore** and **Delete Permanently** (one or several; a name taken again asks Replace, Keep Both or Cancel, with Apply to all), and **Empty Trash** empties it.
  - A repository's deletions go to its own `.webaitex-local/trash/`. Everything else (whole repositories, folders outside a repository, a folder workspace's files) goes to `trash/` in the server's configuration directory. Each item is a folder with `meta.json` and the content under its own name.
  - Items are removed 30 days after their deletion, and each trash is kept under 1 GB (oldest first). The server cleans up at start, daily for the recent repositories, and when a repository is opened. An entry larger than 1 GB can only be deleted permanently (WebAiTeX asks).
  - Files an agent deletes go to the trash too, from the snapshots WebAiTeX already takes of a task (nothing extra is read or scanned): Markdown files in any task, and text files up to 2 MB of the paper a turn targets. Not covered: other files deleted in a turn without a paper, binaries, files over 2 MB, files created and deleted in the same task, and anything outside the repository (Git still has what was committed). A terminal command's deletions don't go to the trash. Rejecting an agent's deletion in the review removes its trash item, and restoring it from the trash rejects it in the review.
- **A file deleted under an open tab** (by an agent, Git, another program) keeps its content readable: the tab title is struck through, and a bar says **This file was deleted**, with **Close** and **Restore**, which uses the first that applies: the tab's unsaved edits, the deletion's trash item, the text the tab holds, or the version at Git's `HEAD` (**Restore from Git**, also for PDFs and images); with none of these, only Close. Saving never writes a deleted file back by itself. The check runs about a second after the change, so editors that save by deleting and recreating aren't flagged. When the file comes back (Undo, `git checkout`, an agent), the bar goes and the tab reloads.
- **Git**: stage, unstage, discard, commit, view history and restore, and create or switch branches.
- **Terminal**: an interactive shell in the repository.
- **Share links** (authenticated mode): give someone read-only access to a file without an account. Links have a lifetime and can be revoked.
- **Print…** (⌘P on macOS, Ctrl+P elsewhere; fixed, not configurable) in a tab's File menu, the desktop apps' File menu and the phone's file menu. The page takes the key, so the browser never prints the workbench.
  - **PDF**: the PDF the tab shows opens on its own (a new browser tab with the browser's PDF viewer; in the desktop apps the system's PDF app), to print with all the usual options. During a build, the last built PDF opens.
  - **Markdown**: the rendered document, with math, images and code, dark on white, titled with the file name.
  - **HTML**: the page as authored, from the preview frame (or alone in a new tab, if the frame can't print).
  - DjVu, source files, images and diffs can't be printed (DjVu: download the file to print it).
- **Project entries**: a small `.webaitex` file opens its repository, and optionally one of its documents, from the repository browser's **Open** button or with a double-click on a desktop that has a WebAiTeX app ([details](#project-entries)).
- **Mobile layout**: on a phone, one document fills the screen. Rectangle Notes go straight to an agent, and the drawer holds files, chat and history. The magnifying glass in the reading toolbar searches the document (PDFs, compiled LaTeX, DjVu with a text layer, Markdown and HTML), with highlighted matches, a match count and previous/next buttons; rotating a PDF or DjVu page is in the **…** menu there.
- **Notifications**: workbench popups, optional Telegram and e-mail (SMTP) messages for sign-in codes, sign-ins, an agent waiting for your input, long tasks that have finished, and usage limits, and native system notifications in the [desktop apps](#desktop-apps-optional).
- **Shortcuts**: every keyboard shortcut and Note gesture can be rebound under **Settings → Shortcuts and gestures**.

### Appearance

WebAiTeX is light or dark as the browser says (`prefers-color-scheme`), and follows a switch at once. Chrome sets it under **Settings → Appearance → Mode**, Firefox under **Website appearance**; Safari and phone browsers follow the system. The desktop apps have **View → Appearance** (System, Light, Dark), saved on that computer for all its windows. Light or dark is never a server setting; the server's `theme` is the UI style, and each style has both. PDF and DjVu pages keep their own colors.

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

The server and the web app are installed from source: there are no prebuilt packages or installers for them, you build them on your own machine, which takes a minute, and use WebAiTeX in the browser you already have or in a desktop app. Electron Remote for Apple Silicon Macs may be downloaded from this repository's [GitHub Releases](https://github.com/kirbyr2/webaitex/releases) and nowhere else; Electron Local, and Electron Remote on other platforms and Intel Macs, you build yourself from `electron/`. The core project has no Electron dependency.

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

`electron/` is a separate npm project that builds two desktop apps from the same code. Its Electron dependencies are installed into `electron/node_modules` only, and only when you build an app. On an Apple Silicon Mac you download Electron Remote instead (below). Electron Local is always built from the checkout that runs its server, and Remote elsewhere on the computer that runs it; [INSTALL_AGENT.md](INSTALL_AGENT.md#the-desktop-apps-electron-local-and-electron-remote) has the full steps for each platform, including the launcher, the Linux sandbox and Windows.

**Download Electron Remote (Apple Silicon Mac).** At every release that changes `electron/`, GitHub Actions (`.github/workflows/desktop.yml`) builds Electron Remote on an Apple Silicon Mac (it runs no test suite: the tests run before the release, `npm test` below; only the app's smoke test runs before packaging), signs it ad hoc and attaches it to the release on [GitHub Releases](https://github.com/kirbyr2/webaitex/releases) as `WebAiTeX-Remote-<version>-mac-arm64.zip` (`WebAiTeX Remote.app`). Electron Local, Intel Macs, Linux and Windows are not built. If that run fails, it can be repeated for the same tag (Actions → Desktop apps → Run workflow, or `gh workflow run desktop.yml -f tag=v<version>`), which replaces the zip on that release. Install with `curl`, which adds no quarantine attribute, so macOS opens the ad-hoc-signed app without a prompt. Set `v` to the desktop version the server requires (see *Versions*); the command replaces the old app in `~/Applications` and keeps its settings:

```sh
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications
curl -fLO "$base/WebAiTeX-Remote-$v-mac-arm64.zip" && rm -rf ~/Applications/"WebAiTeX Remote.app" && ditto -x -k "WebAiTeX-Remote-$v-mac-arm64.zip" ~/Applications
```

A zip downloaded with a browser gets the quarantine attribute: after unzipping, run `xattr -cr ~/Applications/"WebAiTeX Remote.app"`. Each desktop release's page on GitHub has an **Install on an Apple Silicon Mac** section with these commands for its version, plus a first line that quits the running app (and waits for it) and a last one that opens the new one: the same lines as the app's **Copy Update Commands**.

**Build Electron Local (every platform).** Electron Local runs the server of a checkout on this computer, so it is built from that checkout, which is updated first (a downloaded app would still need it). On a Mac:

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
cd electron && npm ci && npm run package:local
rm -rf ~/Applications/"WebAiTeX.app" && mkdir -p ~/Applications && ditto "out/WebAiTeX-darwin-$(node -p process.arch)/WebAiTeX.app" ~/Applications/"WebAiTeX.app"
```

Use your checkout's folder if it is elsewhere. Linux and Windows install the built app as in [INSTALL_AGENT.md 6D](INSTALL_AGENT.md#6d-install-the-built-desktop-app).

- **Electron Local** (`WebAiTeX`) runs the server of a local checkout while it is open, started with `--local` on `127.0.0.1` unless its `desktop.json` says otherwise. If a WebAiTeX server already answers on its port, it shows that one and leaves it running.
- **Electron Remote** (`WebAiTeX Remote`) connects to an existing server. The first launch asks for the protocol (HTTP or HTTPS), the host (a name, an IPv4 or an IPv6 address) and the port. The app remembers the address and your sign-in session and reconnects at the next start. **File → Change Server Address…** changes the address. You sign in on the server's own page, as in a browser, and certificates are checked normally. On an HTTPS server with passkeys, its passkey button is **Use a passkey in your browser** (the system browser confirms the passkey and the app receives the session); the in-page **Sign in with a passkey** isn't shown there, since Electron can't reach the system's passkeys (iCloud Keychain, Google Password Manager).

**Versions.** The server and the desktop app have separate versions. The server's is `version` in the root `package.json`, bumped at every release; the desktop app's is `version` in `electron/package.json` (Electron Local and Remote share it). The desktop version changes only in a release that changes something under `electron/` (tests under `electron/test/` do not count, since they are not part of the app), and then it is set to that release's server version, not to the next number of a series of its own. So desktop versions skip numbers: the desktop app stays 0.2.7 through server releases 0.2.8 to 0.2.11, and becomes 0.2.12 in the release that next changes `electron/`. A desktop version thus names the release whose `electron/` code it is: the tag `v<desktop version>` is its source. **Each server requires exactly one desktop app version**: `electron/package.json`'s version in the server's own release, which the server reports as `desktopVersion` before sign-in (`GET /api/auth`) and `webaitex status` prints as *Required desktop app version*. Two checks keep this simple. At release, a test fails when the desktop version is greater than the server version, or differs from it after a change to `electron/`. In the desktop app, the installed version must equal the server's required version exactly; nothing else is compared. For example, a server 0.2.10 that changed only the server still requires desktop app 0.2.9: only 0.2.9 matches, and both 0.2.8 and a later 0.2.11 do not. To get the required app on an Apple Silicon Mac, download that version from GitHub Releases (the release `v<required version>` carries it); elsewhere, build it from the server's release, the tag `v<server version>`: its `electron/` is exactly the required version, whichever side was newer. About and the version notice are one window: the app's name and the versions (the desktop app's, the connected server's, the required desktop version and whether the app matches), then either the description with **OK** or, on a mismatch, the commands for this computer, the download on an Apple Silicon Mac (with the update of the checkout for Electron Local) and the build elsewhere, with **Copy Update Commands** (the default), **Open Update Guide**, **Later** and **Ignore This Version**; [INSTALL_AGENT.md section 9](INSTALL_AGENT.md#9-update) explains the steps. On a Mac, the commands that install the app (Remote's download, Local's build) quit the app first and open the new one last, so one paste into Terminal does it all, as the window says; after copying, a confirmation offers **Open Terminal**. For the download, **Open Release Page** (the release `v<required version>`, with the same commands) replaces Open Update Guide, and the window says how to install a zip downloaded with a browser (`xattr -cr`). On a mismatch it opens by itself at launch, when the app comes back from the background and a window opens (the Dock or tray icon, opening a project), when the connected server's version or requirement changes, and in Remote after Change Server Address: once per such event, one window for all windows (another event or About brings it to the front). **Later** reminds at the next of these; **Ignore This Version** stops the reminders for that required version on this computer (in Remote for that server), stored in the app's own settings, until the server requires another version. About always shows the mismatch and its buttons, ignored or not. A browser loads the server's own web interface and needs no check. The web interface shows the server's version beside the logo on the sign-in screen, in the repository overview and, on a phone, at the bottom of the drawer.

**Menu bar.** Both apps have a native menu bar that runs the same actions as the page's keys, with the keys shown next to them. They are the shortcuts configured in **Settings → Shortcuts and gestures**, so a changed or removed key changes the menu too (the menu only shows them; the page still handles each key once). **File**: New Window, Open Repository or Folder…, Open Project Entry…, Open Recent (Local), **Open Link…**, Save, **Print…** (⌘P, for the tabs that can be printed), Settings (Windows, Linux; on macOS in the app menu), **Root…** and Change Server Address… (Remote), the file manager integration, **Keep Running When the Window Is Closed**, **Open Projects in a New Window** and **Show System Notifications**. **Edit**: the usual items and Find. **View**: Show Source, Show Preview, Show Split View, Jump Between Source and Preview, Swap with the Return Position, **Appearance** (System, Light, Dark; see [Appearance](#appearance)), and reload and zoom. **Window**: Pin or Auto-Hide the Sidebar, Document Full Screen, Focus Mode, Previous Tab and Next Tab. An item is disabled when it does not apply to the focused window, for example before sign-in. Settings → Shortcuts and gestures warns when a key you choose is one of the menu bar's own keys.

**Multiple windows.** **File → New Window** (Command-N on macOS, Ctrl-Shift-N elsewhere; also in the Dock menu and the Windows taskbar's jump list) opens another window, each with its own repository. A project opened from the system, Open Recent or a link goes to the window that already shows its repository, otherwise to the last used window; with **Open Projects in a New Window** it gets a new window instead. Clicking the app icon brings back the last used window and never opens another one. The windows, their repositories, sizes and positions are restored at the next start, moved back onto a visible display when one was disconnected. All windows of Electron Remote share one server and one sign-in: **Change Server Address…** reloads every window after a confirmation, and signing out (or a session revoked on the server) sends every window to the sign-in screen; signing in from any window restores them all.

Both apps follow WebAiTeX's language setting (the menus switch as soon as you change it), keep WebAiTeX's own context menus and keyboard shortcuts, and use the WebAiTeX logo. Their pages run sandboxed, with context isolation and without Node.js.

**Native notifications.** The apps show the workbench notifications (an agent waiting for input or approval, long tasks that finished or are still running) as system notifications only while no WebAiTeX window is in focus. While one is in focus, that window shows the usual workbench popup instead, never both. **Show System Notifications** in the File menu turns them off for this computer (the choice made in web Settings before 0.2.7 is carried over once). They use the event selection, pauses and sound setting under **Settings → Notifications**. Clicking a notification opens the window that shows its repository, else the window that showed it, and opens the agent conversation it is about. There is no push service: notifications arrive only while the app runs and is connected to its server.

**Closing and quitting.** With **Keep Running When the Window Is Closed** (File menu, or the tray or menu bar icon), closing the last window keeps the app running in the background with a tray icon (Windows, Linux) or a menu bar icon (macOS); **Quit** in that icon's menu, or the app's Quit command, stops it and its notifications. It is on by default on macOS and Windows and off on Linux, where not every desktop shows tray icons. Electron Local keeps its server running while the app runs in the background. Browser, Telegram and e-mail notifications are unchanged.

**Opening projects in Electron Local.** The server's files are this computer's, so Electron Local has no repository browser of its own. Its home screen and **File** menu use the system's folder dialogs (Finder's on macOS, File Explorer's on Windows, the desktop's file chooser on Linux): **Open Repository or Folder…**, **Open Project Entry…**, **New Git Repository…** (the usual form with the `.gitignore` and `.latexmkrc` templates; existing files are kept) and **Create Project Entry…**. **File → Open Recent** lists the recently opened repositories; one that was moved or deleted is reported and can be removed from the list, and **Clear Recent Projects** empties it. A folder that is not a Git repository can be initialized, or opened for Codex or Claude Code; a folder inside a repository opens that repository. Inside a repository, the file tree and everything else work as before. On Windows the server runs inside WSL 2: a folder on a drive (`D:\Papers` → `/mnt/d/Papers`) or inside WSL (`\\wsl.localhost\Ubuntu\home\…` → `/home/…`) is translated to the server's path and checked before anything opens; folders in another WSL distribution, on other network shares, or under a custom automount root other than `/mnt/` are refused with an explanation. In a browser and in Electron Remote the repository browser is unchanged, since the files belong to the server.

**Opening from the system.** Both apps open a folder or a `.webaitex` entry that you drop on their window, or on their icon where the system supports it (macOS Dock icon; on Windows and Linux, a launcher or shortcut that passes the path), that you pass on the command line, or that a file manager hands over. If the app is already running, that instance comes to the front; the open waits until the page is loaded and, if needed, signed in, and never starts a second server. **File → Show “Open in WebAiTeX” in …** adds, on request, explicit actions to the file manager and removes them again: **Open in WebAiTeX** and **Copy WebAiTeX Link** (see [Links](#links)) as Finder Quick Actions on macOS (`~/Library/Services`), context-menu commands and an *Open with* handler for `.webaitex` files on Windows (in the current user's registry, `HKCU\Software\Classes`), and Nautilus scripts, a Dolphin service menu and Nemo actions on Linux, with a MIME type for `.webaitex` files. The same switch registers the `webaitex://` link handler (macOS declares it in the app's `Info.plist`; Windows `HKCU\Software\Classes\webaitex`; Linux `x-scheme-handler/webaitex` in the hidden `.desktop` file). How folders open by default is not changed; `.webaitex` files and `webaitex://` links get the app as their default only where no other program is, and otherwise `.webaitex` files appear under *Open with*. This needs the packaged app.

**The local root in Electron Remote.** If you keep the server's tree in sync with a folder on your computer (Syncthing, Nextcloud, …), set that folder as this computer's root with **File → Root…**. Electron Remote then opens a local folder or `.webaitex` entry by turning its path into one relative to the local root, such as `Math/Algebra`, which the server resolves against its own [root](#server-root-and-local-root). With `/Users/mei/Papers` or `D:\Papers` as the local root, double-clicking `Math/Algebra/Algebra.webaitex` opens `Math/Algebra` under the server root. A folder outside the local root, or one that is not on the server (not synced yet, or moved), is explained, with **Root…**. The local root is saved on this computer, per server. Paired folders from earlier versions become the local root on upgrade; if the pairing was made for another server folder than the current server root, the app asks once whether to keep it. WebAiTeX does not sync files itself.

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

WebAiTeX doesn't migrate data from older versions. If something left by an older version misbehaves, reinstall and delete the `.webaitex-local/` folder in each repository (or use **Reset WebAiTeX state…** in the repository overview or on the repository's entry in Recent). `.webaitex` project entries are your own files and stay.

The installer keeps the service's mode and port. `webaitex status` shows the version that is running. The desktop apps need a new copy (Electron Remote downloaded on an Apple Silicon Mac; Electron Local, and Remote elsewhere, rebuilt) only when the release notes say so or the app shows its update dialog (see *Versions* under [Desktop apps](#desktop-apps-optional)); their settings (`desktop.json`, the server address, the sign-in session, the local root and the windows) are kept, and so is a file-manager integration you added. See [INSTALL_AGENT.md](INSTALL_AGENT.md#9-update).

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
webaitex config get|set|unset <key> [<value>]  Read or change one setting, checked like web Settings
webaitex --version
```

## Operating modes

The same code runs in two modes. The mode is chosen when the server starts, on the service's command line (`--local`) or with `WEBAITEX_MODE=local`. It cannot be changed from the browser.

| | Authenticated mode (default) | Local mode (`--local`) |
| --- | --- | --- |
| For | Servers, VPSs, shared machines, any remote access, browsers and Electron Remote alike | A personal computer used only from its own browser, and Electron Local's own server |
| Sign-in | Browser sign-in approved from a terminal ([below](#signing-in)) | None |
| Reachable from | Wherever you expose it (SSH tunnel, HTTPS reverse proxy) | This computer only |
| Share links | Yes | No (nobody else could open them); direct and WebAiTeX links work |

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

The same rules apply to the repository browser's **Open** button (and a double-click on the entry there), to a double-click or drop in the desktop apps, and, through the [local root](#server-root-and-local-root), to Electron Remote. Entries contain only relative paths, so they keep working when the folder is synced to another computer or moved as a whole.

## Server root and local root

**Root** in web Settings (`fileBrowserRoot`) is the root of your WebAiTeX tree on the server. Links and entries store paths relative to it, and the repository browser starts there; empty means the service user's home directory. To move a tree, move the folder on the server, then change the root: relative links and entries keep working.

The root is not a security boundary: AI agents can read anything the WebAiTeX user can, and the Terminal is an unrestricted shell. Files outside the root open normally; only their link, share and entry items are disabled. Everything else (browsing, every file operation, opening repositories and files, the recent list) is unrestricted, so you can move a downloaded file from `~/Downloads` into the tree, or move a repository in with **Move into the root…** in its menu.

Electron Remote has a second root, this computer's **local root** (**File → Root…**): the folder on this computer that holds the same tree, saved for this server only. With both set, `papers/algebra/main.tex` names the same file everywhere, and different computers can use different local roots. Electron Local needs no local root; its server root is already a folder on this computer (on Windows, the WSL path is translated).

Each value has one place where it is set, and each place shows the others read-only with a button to where they live: web Settings → Root (server root; in Electron it also shows the local root with **Set this computer's root…**), **Root…** (local root; shows the server root with **Open the server root setting** and **Server address…**), and **Change Server Address…** (shows the local root and a cached copy of the server root with **Refresh**). The cached copy lets the app convert links before sign-in; it is filled after sign-in, updated whenever the page sees another value, and never read from the unauthenticated `/api/auth`. When it changes, the dialog says so once.

## Links

| Kind | Looks like | Opens in | Use it for |
| --- | --- | --- | --- |
| Direct link | `https://latex.example.org/?repo=papers%2Falgebra&file=main.tex` | any browser, or the desktop app | the general form; works on every device, including phones |
| `webaitex://` link | `webaitex://latex.example.org:443/open?repo=papers%2Falgebra&file=main.tex` | the desktop app | notes (Obsidian and similar) on a computer with the app |
| Share link | `https://…/s/<token>` | any browser, without signing in | letting someone read one file |
| `.webaitex` entry | a file next to the project | the app that opens the file | double-clicking in a file manager |

Direct and `webaitex://` links name the server and a repository and file relative to the server root, so they keep working when the tree moves; old links with an absolute `repo` still open. Each context menu that offers **Copy direct link** (the file tree for files and folders, the repository name, the document tab's **…** menu, the repository list) also offers **Copy WebAiTeX link**, each also as Markdown, for example `[main.tex](webaitex://…) ([web](https://…))`: the link is percent-encoded so that Markdown editors treat it as one URL, and the `https://` part works on a phone. In the file manager, **Copy WebAiTeX Link** does the same for a file or folder on this computer: Electron Local uses the server root, Electron Remote the local root, so a link copied from a synced folder names the server copy. Items outside the root have no link.

**Which program opens a link.** The system gives a `webaitex://` link to one registered app. Electron Remote opens links for the server it is connected to, Electron Local links for its own local server. A link for the other edition's server is handed to it; a link for a server neither opens offers **Open in Browser**, and in Remote **Connect to This Server…**, which always asks first and shows the full address. A link to the current server with an expired session goes through sign-in first. The target opens like a project from the file manager: in the window that shows its repository, or the last used one.

**In the app.** **File → Open Link…** takes a direct link or a `webaitex://` link (or drop one on a window). A share link or another site is explained and not opened.

**In a browser.** When a browser opens a direct link from outside, a small prompt offers **Open in app**, **Always open in the app** and **Don't show again**. It disappears after about ten seconds, never on phones and tablets, and never inside the desktop apps. With **Always open in the app**, later direct links hand off to the app automatically; the tab then offers **Stay in the browser** and **Stop opening links in the app**. Telegram and email notification links stay `https://`, so they work everywhere.

**Synced folders and Obsidian.** With the tree synced between the server and this computer and the local root set in Electron Remote, links copied from the web file tree or from the local file manager both name the server copy. Pasted into an Obsidian note as Markdown, they open that copy in Electron Remote.

Examples: in Electron Local on a laptop, right-click `main.tex` in Finder → **Copy WebAiTeX Link** gives `webaitex://127.0.0.1:9328/open?repo=papers%2Falgebra&file=main.tex`. In Electron Remote with the local root `~/Sync/Tree`, the same action on `~/Sync/Tree/papers/algebra/main.tex` gives `webaitex://latex.example.org:443/open?repo=papers%2Falgebra&file=main.tex`.

## Signing in

This section applies to authenticated mode. WebAiTeX has no passwords. A browser, phone or Electron Remote signs in with a one-time code approved from a shell on the server, or with a [passkey](#passkeys). Both give the same kind of session.

### One-time code

1. Open WebAiTeX. The sign-in page shows a command such as `webaitex login 7K3M9R2DXP`. The request expires after five minutes.
2. Run that command over SSH as the WebAiTeX user. It shows the request time, the browser's reported outbound IP address and its device details. Type `y` to approve.
3. Paste the response code into the browser that made the request. The code works once, only in that browser, and expires within 60 seconds.

### Passkeys

A passkey signs you in with Face ID, Touch ID, Windows Hello, a device PIN or a security key, without SSH and without a user name. WebAiTeX uses standard WebAuthn: discoverable credentials, user verification required, no attestation. The server stores each passkey's public key, name and dates (`passkeys.json` in the configuration directory); the private key and the biometric check stay with your credential provider (iCloud Keychain, Google Password Manager, Windows Hello, a password manager or a security key).

**Set up** (once, in **Settings → Login and Security → Passkeys**):

1. Passkeys need HTTPS and a domain name (`http://localhost` also works, for testing). Enter the **passkey domain** (RP ID), such as `latex.example.org`, and every **origin** that browsers use to open WebAiTeX, such as `https://latex.example.org`. Behind a [reverse proxy](#remote-access) these are the public name and address, not the backend's. On a port other than 443 the origin includes the port, for example `https://latex.example.org:4443`. The settings are saved as `"passkey": { "rpId": …, "origins": [ … ] }` in `config.json`. A page opened at any other address, such as an IP address or an SSH tunnel, keeps the one-time code.
2. **Add a passkey** within five minutes of signing in. Later, adding one needs a fresh authorization first: confirm with a passkey you already have, or approve the request in a terminal with `webaitex login <code>` (the terminal shows that the request is for adding a passkey, and it cannot sign anyone in).

The domain cannot be changed later without making the existing passkeys unusable: a passkey belongs to the domain it was created for.

**Sign in:** choose **Sign in with a passkey** on the sign-in page (in Electron Remote: **Use a passkey in your browser**). With a provider that syncs passkeys, a passkey created on one device is offered on your others: with iCloud Keychain, one created on a Mac is offered on an iPhone or iPad signed in to the same Apple Account, which confirms it with Face ID or Touch ID. The one-time code stays on the sign-in page for devices, browsers and addresses without passkeys.

**Manage:** the list shows each passkey's name, creation date, last use and how many sessions it signed in. **Remove** deletes the passkey on the server and ends the sessions signed in with it at once (also `webaitex passkeys revoke <id>` on the server). Deleting a passkey from a device's password manager does **not** remove it on the server or sign anything out, so remove it in WebAiTeX as well. Where the browser supports it, removing a passkey in WebAiTeX also tells that browser's provider that it no longer exists.

What was tested: registration, sign-in with a synced copy on a second device, re-authorization, removal, expiry and the one-time-code fallback, with software authenticators in automated tests and Chrome's virtual authenticator. Real iCloud Keychain sync, Face ID and Touch ID, Windows Hello and Android were not tested. Electron Remote adds **Use a passkey in your browser**: the app opens the server's page in your default browser, both show the same short code (such as `K7-42`), you approve with your passkey there, and the app signs in. Nothing comes back through a URL or a local listener; the app asks the server about every two seconds with a secret that never leaves it, and the server sets the app's session cookie in that answer. The request expires after five minutes. Only the app is signed in; the browser stays as it was. The one-time code remains available.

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
  - Set the Host header to the public host name and port, overwrite any incoming forwarding headers, and keep the backend port private. On a port other than 443, a `Host` header without the port makes every write request, sign-in included, fail with 403 `Cross-origin request rejected`; WebAiTeX then shows the cause and the nginx line on the sign-in page.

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
  proxy_set_header Host $http_host;   # keeps the port; $host drops it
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
  - Codex uses its native `workspace-write` sandbox, with the repository as the only writable root; network access follows the conversation's switch (on by default).
  - Plan mode is read-only.
  - **Full access (no sandbox)**, chosen per conversation, removes both: Claude Code runs without `bwrap`, Codex with `danger-full-access`.
  - Without a working `bwrap`, Claude Code runs unconfined. That is always the case on macOS, where bubblewrap does not exist. The shield (permissions) menu of the Claude Code panel says which applies.
  - Codex's native sandbox works on Linux, WSL 2 and macOS.
- A running task stays bound to the paper it started from, even if you switch tabs.

## Where settings live

- **Web Settings** hold the server's settings (`config.json` on the server): the same in every browser and both desktop apps.
- **The desktop app's menu bar** holds this computer's settings: Root… (Remote), Keep Running When the Window Is Closed, the file manager integration, Open Projects in a New Window and Show System Notifications.
- **Each repository's `.webaitex-local/`** holds its tabs and their views (the “…” menu's choices, such as trimmed reading), drafts and per-document state, such as adjusted PDF margins, and its trash.
- **This browser** keeps only its own switches, such as desktop notifications for a background tab and **Always open in the app**.

## Configuration

Global settings are stored in `~/.config/webaitex/config.json` (or `$XDG_CONFIG_HOME/webaitex`, or `$WEBAITEX_CONFIG_DIR`). Most of them can be changed in **Settings**. `webaitex config` prints the file's location. The same directory can hold an `environment` file with variables for the server and the programs it starts, such as a [proxy](#proxy).

Edit the file by hand only while the server is stopped, because the server keeps the configuration in memory and rewrites the file. Over SSH, `webaitex config get <key>`, `webaitex config set <key> <value>` and `webaitex config unset <key>` check values like web Settings, print the old and new value and say whether a restart is needed (`unset` restores the default; `passkey` takes JSON).

In the table, **restart** marks keys that apply after a restart, and **lockout** keys whose wrong value can lock you out. Web Settings show what will happen before saving one of those and how to undo it, for example `webaitex config set port 9328` over SSH, then `scripts/service.sh restart`.

| Key | Default | Meaning |
| --- | --- | --- |
| `host`, `port` | `127.0.0.1`, `9328` | **Restart, lockout.** Listening address. `WEBAITEX_HOST`/`WEBAITEX_PORT` and `--host`/`--port` override them. In local mode the host must be a loopback address. |
| `language` | `en` | `en`, `zh`, `zh-Hant`, `ja`, `fr` or `de`. |
| `theme` | `default` | The UI style, shared by every device (currently only `default`). Independent of light and dark, which each device chooses ([Appearance](#appearance)); every style has both. |
| `autoBuild` | `true` | Default build mode for newly opened repositories (automatic or manual). |
| `reviewMode` | `direct` | Default for newly opened repositories: `direct` or `review`. |
| `texmfHome` | — | A personal texmf tree for builds (`TEXMFHOME`), for example with your own packages and a shared `.bib` file. |
| `bibInputs` | — | Extra BibTeX search directories (`BIBINPUTS`). |
| `texBinDir` | — | A TeX bin directory put first on `PATH` for builds, SyncTeX, formula previews and `kpsewhich` (Settings → LaTeX → LaTeX environment). Empty uses the service's `PATH`. |
| `fileBrowserRoot` | home directory | The [root](#server-root-and-local-root) (Settings → Root): links and entries are relative to it, and the repository browser starts here. |
| `agentDefaults` | CLI defaults | `{ model, effort, speed }` per agent for new conversations. Each conversation's own settings are saved with the repository's workspace. |
| `predictNext` | on for both | Suggested next messages, per agent. |
| `sandbox` | `auto` | `auto` confines Claude Code with `bwrap` when `bwrap` works on the machine; `off` never uses it. |
| `sessionDays` | `180` | **Lockout.** Lifetime of sign-in sessions (authenticated mode). |
| `passkey` | not set | **Lockout.** `{ "rpId": "latex.example.org", "origins": ["https://latex.example.org"] }`: the passkey domain and the origins where passkeys work (Settings → Login and Security). |
| `cookieSecure` | `auto` | **Lockout.** `auto`, `true` or `false`. |
| `trustProxy`, `trustedProxies` | `true`, `["127.0.0.1", "::1"]` | **Lockout.** Which peers may send `X-Forwarded-*` headers. |
| `tlsCert`, `tlsKey` | — | **Restart.** Serve HTTPS directly. |
| `latexmkPath`, `synctexPath`, `claudePath`, `codexPath` | command names | Alternative executables. |
| `notifications` | off | Telegram and SMTP channels and the events each one receives (Settings → Notifications). |

`webaitex status` shows the address the running server actually listens on. It also shows the saved configuration when that differs, for example after a change in Settings.

`autoBuild` and `reviewMode` only apply to repositories opened for the first time. Each repository's own values are changed from the PDF toolbar's **…** menu.

Each repository keeps its local state in `.webaitex-local/`. It holds the build and review modes, open tabs and layout, drafts, comparison PDFs, attachments and the trash (`trash/`). WebAiTeX adds `.webaitex-local` to `.git/info/exclude`, and to `.stignore` when the repository is synced with Syncthing, so this state is never committed or synced.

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

The desktop apps' tests (`electron/test/`) need no Electron; `smoke.test.js` loads both apps' main process with a stand-in `electron` module, so a broken import or a missing name fails there. `test/e2e.test.js` drives the web interface in headless Chrome or Chromium from the system (`$CHROME`, else found on `PATH`; skipped without one) against a local server and a stand-in Claude Code, also with a phone's touch screen; its SyncTeX test needs `latexmk`. `test/trim.test.js` checks trimmed reading on the PDFs in `test/fixtures/trim/` (each built from the `.tex` beside it) with pdf.js and `@napi-rs/canvas` (pdfjs-dist's optional dependency). To run the apps from the source tree:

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

Release checklist:

1. Bump `version` in the root `package.json` (and `package-lock.json`).
2. When something under `electron/` other than `electron/test/` changed since the last release, set `electron/package.json` (and `electron/package-lock.json`) to the new server version; otherwise leave it. `npm test` fails when `electron/` changed and the desktop version is not the server version.
3. Nothing else declares desktop compatibility: the server requires exactly the desktop version in its `electron/package.json`. `npm test` also fails when that version is greater than the server version. When step 2 changed the desktop version, say in the release notes that every desktop app must be rebuilt from this release's tag.
4. `npm run sync-shared` after changing `shared/links.js`, then `npm test` and `npm run build`.
5. Commit the release as one commit, tag it `v<server version>` (`git tag -a v0.2.8 -m "Release 0.2.8"`), and push the commit and the tag together: `git push origin main --tags`.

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
