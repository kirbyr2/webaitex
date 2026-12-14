# 安装 WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md)

WebAiTeX 由两部分组成：你下载的**桌面应用**，以及完成实际工作（编译、智能体、终端）的**服务器**。服务器可以运行在你的电脑上、VPS 上，或两者都有；应用保存一个服务器列表，并在各自的窗口中打开每台服务器。浏览器也可以使用服务器。

编程智能体有一份更详细的专用指南：[INSTALL_AGENT.md](../../INSTALL_AGENT.md)。

<a id="app"></a>
## 1. 应用

从[最新发布](https://github.com/kirbyr2/webaitex/releases/latest)下载适合你平台的应用（只修改了服务器的发布不含应用文件；这时请选择包含这些文件的最新一次发布）：

| 平台 | 文件 |
| --- | --- |
| macOS，Apple Silicon | `WebAiTeX-<version>-mac-arm64.zip` |
| macOS，Intel | `WebAiTeX-<version>-mac-x64.zip` |
| Windows（x64） | `WebAiTeX-<version>-win-x64-setup.exe` |
| Windows（arm64） | `WebAiTeX-<version>-win-arm64-setup.exe` |
| Linux（x86_64） | `WebAiTeX-<version>-linux-x86_64.tar.gz` |
| Linux（aarch64） | `WebAiTeX-<version>-linux-aarch64.tar.gz` |

选哪一个：Windows 上看 **设置 → 系统 → 系统信息 → 系统类型**，显示“基于 x64 的处理器”或“基于 ARM 的处理器”；Linux 上运行 `uname -m`，输出 `x86_64` 或 `aarch64`；Mac 上看 **Apple 菜单 → 关于本机** 中的芯片（Apple M… 即 Apple Silicon）。

**用命令安装**（推荐）：把 `<version>` 换成发布的版本号，例如 `0.3.1`，然后把对应平台的代码块粘贴到终端（Windows 上为 PowerShell）。它会下载、安装并打开应用；以后再次运行时，会替换应用并保留你的设置。

**macOS（Apple Silicon）:**

```sh
pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/' && osascript -e 'quit app "WebAiTeX"'; while pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/'; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications
curl -fLO "$base/WebAiTeX-$v-mac-arm64.zip" && rm -rf ~/Applications/"WebAiTeX.app" && ditto -x -k "WebAiTeX-$v-mac-arm64.zip" ~/Applications
open ~/Applications/"WebAiTeX.app"
```

**macOS（Intel）:**

```sh
pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/' && osascript -e 'quit app "WebAiTeX"'; while pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/'; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications
curl -fLO "$base/WebAiTeX-$v-mac-x64.zip" && rm -rf ~/Applications/"WebAiTeX.app" && ditto -x -k "WebAiTeX-$v-mac-x64.zip" ~/Applications
open ~/Applications/"WebAiTeX.app"
```

**Windows（x64）:**

```powershell
Stop-Process -Name webaitex-desktop -ErrorAction SilentlyContinue; Wait-Process -Name webaitex-desktop -ErrorAction SilentlyContinue
$v = '<version>'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-x64-setup.exe"
Invoke-WebRequest "https://github.com/kirbyr2/webaitex/releases/download/v$v/WebAiTeX-$v-win-x64-setup.exe" -OutFile $f
Start-Process $f -ArgumentList '/S' -Wait; Remove-Item $f
$d = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'WebAiTeX' | Select-Object -First 1).InstallLocation; if (-not $d) { $d = "$env:LOCALAPPDATA\Programs\WebAiTeX" }
Start-Process (Join-Path $d 'webaitex-desktop.exe')
```

**Windows（arm64）:**

```powershell
Stop-Process -Name webaitex-desktop -ErrorAction SilentlyContinue; Wait-Process -Name webaitex-desktop -ErrorAction SilentlyContinue
$v = '<version>'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-arm64-setup.exe"
Invoke-WebRequest "https://github.com/kirbyr2/webaitex/releases/download/v$v/WebAiTeX-$v-win-arm64-setup.exe" -OutFile $f
Start-Process $f -ArgumentList '/S' -Wait; Remove-Item $f
$d = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'WebAiTeX' | Select-Object -First 1).InstallLocation; if (-not $d) { $d = "$env:LOCALAPPDATA\Programs\WebAiTeX" }
Start-Process (Join-Path $d 'webaitex-desktop.exe')
```

**Linux（x86_64）:**

```sh
pkill -x webaitex-desktop; while pgrep -x webaitex-desktop >/dev/null; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/.local/share/webaitex-desktop ~/.local/share/applications
curl -fLO "$base/WebAiTeX-$v-linux-x86_64.tar.gz" && tar -xzf "WebAiTeX-$v-linux-x86_64.tar.gz" && rm -rf ~/.local/share/webaitex-desktop/app && mv WebAiTeX-linux-x86_64 ~/.local/share/webaitex-desktop/app
printf '[Desktop Entry]\nType=Application\nName=WebAiTeX\nExec=%s %%U\nIcon=%s\nMimeType=x-scheme-handler/webaitex;application/x-webaitex-entry;\nCategories=Office;\n' "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" "$HOME/.local/share/webaitex-desktop/app/icon.png" > ~/.local/share/applications/webaitex-desktop.desktop
nohup "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" >/dev/null 2>&1 &
```

**Linux（aarch64）:**

```sh
pkill -x webaitex-desktop; while pgrep -x webaitex-desktop >/dev/null; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/.local/share/webaitex-desktop ~/.local/share/applications
curl -fLO "$base/WebAiTeX-$v-linux-aarch64.tar.gz" && tar -xzf "WebAiTeX-$v-linux-aarch64.tar.gz" && rm -rf ~/.local/share/webaitex-desktop/app && mv WebAiTeX-linux-aarch64 ~/.local/share/webaitex-desktop/app
printf '[Desktop Entry]\nType=Application\nName=WebAiTeX\nExec=%s %%U\nIcon=%s\nMimeType=x-scheme-handler/webaitex;application/x-webaitex-entry;\nCategories=Office;\n' "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" "$HOME/.local/share/webaitex-desktop/app/icon.png" > ~/.local/share/applications/webaitex-desktop.desktop
nohup "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" >/dev/null 2>&1 &
```

**手动安装：**

- **macOS：**解压文件，把 `WebAiTeX.app` 移到 `~/Applications`。应用没有经过注册开发者签名，因此用浏览器下载后 macOS 会拒绝打开它；在“终端”中运行一次 `xattr -cr ~/Applications/"WebAiTeX.app"`，然后再打开。
- **Windows：**运行安装程序。它只为你本人安装，不需要管理员权限，默认装到 `%LOCALAPPDATA%\Programs\WebAiTeX`，安装时可以更改；它把 WebAiTeX 加入“开始”菜单，除非你取消勾选，还会在桌面放一个快捷方式。由于没有签名，Windows SmartScreen 会警告一次：选择 **更多信息 → 仍要运行**。
- **Linux：**把压缩包解压到 `~/.local/share/webaitex-desktop/app`，然后启动其中的 `webaitex-desktop`。如果它因 *SUID sandbox helper* 相关的消息而停止，请参阅 [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app)（一个 AppArmor 配置；切勿使用 `--no-sandbox`）。

应用第一次打开时，服务器列表是空的。选择列表下方的 **设置服务器…**，再选择服务器运行的位置：本机（第 2 节）或 VPS（第 3 节）。安装好之后，用 × 关闭向导，再用 **+ 添加服务器** 添加它。

<a id="this-computer"></a>
## 2. 本机上的服务器

当你在应用中打开连接到这台服务器的窗口时，应用会启动它；关闭最后一个窗口后会停止它。不需要后台服务。

### 借助编程智能体（推荐）

在本机的终端中打开 Claude Code、Codex 或其他编程智能体，粘贴下面的提示（应用的 **设置服务器 → 在这台计算机上** 中也有，可用 **复制提示**）：

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). Before installing the backend, check for Node.js and Git, install whichever is missing, and verify both with `node --version` and `git --version`. On macOS, if Git reports missing developer tools, follow INSTALL_AGENT.md: run `xcode-select --install`, ask me to confirm the system dialog, and continue only once `git --version` works. When you're done, tell me what to enter in the app.
```

智能体会安装所需的一切，并告诉你在应用中填写什么。

### 手动安装

前提条件：

- **macOS：**命令行工具（`xcode-select --install`）、[Node.js](https://nodejs.org/)（例如 `brew install node`）以及 TeX（[MacTeX](https://tug.org/mactex/) 或 [TinyTeX](https://yihui.org/tinytex/)）。
- **Linux：**Git、Python 3、Node.js（当前 LTS 版本，例如通过 [nvm](https://github.com/nvm-sh/nvm) 安装）、带 `latexmk` 的 TeX Live，以及可选的 bubblewrap。
- **Windows：**WSL 2 和 Ubuntu（在管理员 PowerShell 中运行 `wsl --install -d Ubuntu`），并设为默认发行版；然后**在 WSL 中**按 Linux 的方式安装其余部分。
- 各平台可选：AI 命令行工具 [Claude Code](https://docs.anthropic.com/en/docs/claude-code) 和 [Codex](https://github.com/openai/codex)，在终端中登录一次。

Node.js 必须满足 WebAiTeX `package.json` 中 `engines` 的版本要求，并且新的登录 shell 能找到它：应用使用你的登录 shell 的 `PATH` 启动服务器。

然后在终端中运行（Windows 上在 WSL 中）：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### 在应用中

**添加服务器 → 本机**。它会填入 `http://127.0.0.1:9328`，打开 **随应用运行此服务器**，并使用检出目录 `~/.local/share/webaitex`。选择 **保存**，然后 **连接**。如果缺少什么，应用会说明缺少的内容，并给出修复它的命令。

<a id="vps"></a>
## 3. VPS 上的服务器

在 VPS 上，服务器作为后台服务一直运行，你用通行密钥或一次性代码登录。你可以在应用、任意浏览器和手机上使用它。

### 借助编程智能体（推荐）

用 SSH 连接到 VPS，在那里启动一个编程智能体，粘贴下面的提示（应用的 **设置服务器 → 在另一台计算机（VPS）** 中也有）：

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

智能体会安装服务器、HTTPS 证书和通行密钥设置。它无法替你完成的事情，例如在域名服务商处创建 DNS 记录，会列在它的最终报告中。

### 手动安装

1. 按第 2 节（Linux）安装前提条件，然后运行：

   ```sh
   git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh --service
   ```

2. **一个以 VPS 为终点的 HTTPS 域名。**为你的域名（例如 `latex.example.org`）创建指向 VPS 的 DNS 记录。使用 Cloudflare 等服务商时，设为**仅 DNS**，不要代理。然后在 WebAiTeX 前面放一个使用 Let's Encrypt 证书的反向代理，转发到 `127.0.0.1:9328` 并开启 WebSocket。使用 [Caddy](https://caddyserver.com/) 时，完整配置如下：

   ```
   latex.example.org {
     reverse_proxy 127.0.0.1:9328
   }
   ```

   如果所有设备都是你自己的，也可以用 [Tailscale](https://tailscale.com/)：`tailscale serve --bg 9328` 会给服务器一个 `https://…ts.net` 地址，不需要域名，也不需要开放端口。
3. **通行密钥域名：**

   ```sh
   webaitex config set passkey '{"rpId":"latex.example.org","origins":["https://latex.example.org"]}'
   scripts/service.sh restart
   ```

纯 IP 地址无法使用通行密钥：浏览器只允许在带域名的 HTTPS 上使用它们。这种情况下仍可以通过 SSH 隧道用一次性代码登录。

### 在应用中

**添加服务器 → 其他服务器**，输入地址，例如 `https://latex.example.org`。在服务器页面上登录：第一次用一次性代码（在 VPS 上通过 SSH 运行页面显示的 `webaitex login <code>`），有了通行密钥之后用 **在浏览器中使用通行密钥**。在 **设置 → 登录与安全 → 通行密钥** 中添加通行密钥。

<a id="update"></a>
## 4. 更新

**应用。**每台服务器要求一个确定的应用版本。当应用与某台服务器不匹配时，它会针对那台服务器提示，并提供 **复制更新命令**：把它们粘贴到终端（Windows 上为 PowerShell），应用会退出、更新并重新打开。对于随应用运行的服务器，同一次粘贴会先更新服务器的检出目录。**打开发布页面** 显示同样的命令。

**服务器。**在它的检出目录中（Windows 上在 WSL 中）：

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

以服务方式运行的服务器（VPS）加上 `--service`：它会重新构建并重启服务，保留设置。你的仓库、设置、登录和通行密钥都会保留。
