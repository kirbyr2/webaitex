# WebAiTeX

WebAiTeX is a self-hosted, PDF-first LaTeX workbench for mathematicians. It runs on your own Linux machine or VPS (x86-64 or ARM64), and you use it from a browser.

You read the typeset paper, mark a step of a proof, and ask **Codex** or **Claude Code** about it. The agent can then edit the source, and you review the typeset result without leaving the PDF.

WebAiTeX drives the official `codex` and `claude` command-line tools you already have. It adds no prompt of its own, and it keeps no chat database: conversations are the CLIs' own history, so you can continue any of them in a terminal.

The interface is available in English, 简体中文, 繁體中文, 日本語, Français and Deutsch.

- [Features](#features)
- [Requirements](#requirements)
- [Installation](#installation)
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
- **Mobile layout**: on a phone, one document fills the screen. Rectangle Notes go straight to an agent, and the drawer holds files, chat and history.
- **Notifications**: optional Telegram and e-mail (SMTP) messages for sign-in codes, sign-ins, an agent waiting for your input, and long tasks that have finished.
- **Shortcuts**: every keyboard shortcut and Note gesture can be rebound under **Settings → Shortcuts and gestures**.

The [mouse, trackpad and keyboard guide](docs/tutorial/en.md) describes every gesture and shortcut. It is also available in [简体中文](docs/tutorial/zh.md), [繁體中文](docs/tutorial/zh-Hant.md), [日本語](docs/tutorial/ja.md), [Français](docs/tutorial/fr.md) and [Deutsch](docs/tutorial/de.md).

## Requirements

- Linux with an ordinary (non-root) user account.
- Node.js 20 or newer, npm and Git.
- TeX Live or TinyTeX with `latexmk` and `synctex`. The installer does not require them: if they are not on `PATH`, it finishes with a note, and you can set the TeX bin directory later in **Settings → LaTeX → LaTeX environment**.
- Optional:
  - The agents: [Codex CLI](https://github.com/openai/codex) and/or [Claude Code](https://docs.anthropic.com/en/docs/claude-code).
  - `bubblewrap` (`bwrap`), which confines Claude Code's writes to the repository.
  - systemd, to run WebAiTeX as a user service.

## Installation

Install as the user who will run WebAiTeX. Nothing is installed system-wide and `sudo` is never used.

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex
cd ~/.local/share/webaitex
scripts/install.sh --service
```

The installer:

1. Checks the requirements and reports missing optional tools.
2. Runs `npm ci` and `npm run build`.
3. Links the `webaitex` command into `~/.local/bin`. Set `WEBAITEX_BIN_DIR` to choose another directory.
4. With `--service`, writes, enables and starts the systemd **user** unit `~/.config/systemd/user/webaitex.service` (with `NoNewPrivileges=yes`).

The unit copies your shell's `PATH`, so it finds `latexmk`, `claude` and `codex` the same way your shell does. Run the installer again after installing a new CLI somewhere else. For TeX alone, setting the TeX bin directory in **Settings → LaTeX → LaTeX environment** is enough.

A user service stops when you log out. To keep it running:

```sh
loginctl enable-linger "$USER"
```

Without systemd, start the server any way you like:

```sh
webaitex serve                      # 127.0.0.1:9328
webaitex serve --host 127.0.0.1 --port 9400
```

WebAiTeX refuses to run as root. It also re-executes itself with `no_new_privs` (via `setpriv`), so neither the server nor the agents it starts can gain privileges through `sudo` or setuid programs.

### Upgrading

```sh
cd ~/.local/share/webaitex && git pull && scripts/install.sh --service
```

### Uninstalling

```sh
systemctl --user disable --now webaitex.service
rm ~/.config/systemd/user/webaitex.service ~/.local/bin/webaitex
rm -rf ~/.local/share/webaitex      # the program
rm -rf ~/.config/webaitex           # settings and sign-in sessions
```

Each repository keeps its WebAiTeX state in `.webaitex-local/`; delete those folders as well if you want.

### Command-line reference

```
webaitex [serve] [--host HOST] [--port PORT]   Start the server (default 127.0.0.1:9328)
webaitex status                                Show whether the server runs and where it listens
webaitex login <request-code>                  Inspect and approve a browser sign-in
webaitex sessions                              List signed-in browser sessions
webaitex revoke <session-id>... | --all        Revoke sessions (takes effect immediately)
webaitex config                                Show the configuration file location and its contents
webaitex --version
```

## Signing in

WebAiTeX has no passwords. A browser is approved from a shell on the server:

1. Open WebAiTeX. The sign-in page shows a command such as `webaitex login 7K3M9R2DXP`. The request expires after five minutes.
2. Run that command over SSH as the WebAiTeX user. It shows the request time, the browser's reported outbound IP address and its device details. Type `y` to approve.
3. Paste the response code into the browser that made the request. The code works once, only in that browser, and expires within 60 seconds.

- After sign-in, the browser holds an HttpOnly, SameSite=Strict session cookie. The cookie is marked Secure over HTTPS.
- Sessions last 180 days by default.
- A browser that has not been used for 30 days must verify again before access is restored. It can verify with a code sent through Telegram or e-mail, if configured, or with the SSH approval again.
- Sign-in requests and attempts are rate-limited. Pending requests are discarded when the server restarts.
- **Settings → Login and Security → Signed-in devices** lists your sessions with their recent activity. You can revoke one session, all others, or all of them, or use `webaitex sessions` and `webaitex revoke` on the server.
- Revocation takes effect immediately, including for open live connections and terminals.

## Remote access

WebAiTeX listens on `127.0.0.1:9328` by default. To use it from another computer, either:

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
  - Without a working `bwrap`, Claude Code runs unconfined. The shield (permissions) menu of the Claude Code panel says which applies.
- A running task stays bound to the paper it started from, even if you switch tabs.

## Configuration

Global settings are stored in `~/.config/webaitex/config.json` (or `$XDG_CONFIG_HOME/webaitex`, or `$WEBAITEX_CONFIG_DIR`). Most of them can be changed in **Settings**. `webaitex config` prints the file's location.

Edit the file by hand only while the server is stopped, because the server keeps the configuration in memory and rewrites the file.

| Key | Default | Meaning |
| --- | --- | --- |
| `host`, `port` | `127.0.0.1`, `9328` | Listening address. Changes apply after a restart. `WEBAITEX_HOST`/`WEBAITEX_PORT` and `--host`/`--port` override them. |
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
| `sessionDays` | `180` | Lifetime of sign-in sessions. |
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

- Run WebAiTeX as a dedicated, unprivileged user if the machine is shared.
- Keep it on loopback behind an SSH tunnel or an HTTPS reverse proxy.
- Revoke sessions you no longer use.

The agents are sandboxed as described under [Agents](#agents). Share links give read-only access to the single file they were created for, until they expire or are revoked.

## Development

```sh
npm ci
npm run build                                  # bundle web/ into dist/
WEBAITEX_CONFIG_DIR=/tmp/webaitex-dev node bin/webaitex.js serve --port 9400
```

Use a separate `WEBAITEX_CONFIG_DIR` for a development server, so that its sessions and settings stay apart from your own installation. Approve the development browser with `WEBAITEX_CONFIG_DIR=/tmp/webaitex-dev node bin/webaitex.js login <code>`.

Code layout:

- `bin/webaitex.js`: the command-line entry point.
- `server/`: the Node.js HTTP and WebSocket server, builds, SyncTeX, Git, files, sign-in, notifications, and the Codex (`codex app-server`) and Claude Code (`claude -p --input-format stream-json`) drivers.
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
