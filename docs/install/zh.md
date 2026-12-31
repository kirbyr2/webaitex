# 安装 WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

<!-- install-table: written by scripts/releasenotes.mjs docs -->
只有**服务器**是必需的：它编译论文，并运行智能体和终端。**桌面应用**是可选的：任何浏览器（电脑或手机上）都可以代替它，无需安装。

**服务器所在的电脑需要先装好 Node.js、Git、Python 3 和 TeX；把下面的提示交给编程智能体，它会替你安装。**

| 服务器 | 从哪里使用 | 安装及所需软件 |
| --- | --- | --- |
| **本机上** | 本机上的桌面应用（由它启动和停止服务器），或本机上的浏览器 | [macOS](#this-computer-macos) <sub>Node.js、Git、MacTeX</sub><br>[Windows（在 WSL 2 中）](#this-computer-windows) <sub>WSL 2，并在其中安装 Node.js、Git、Python 3、TeX Live</sub><br>[Linux](#this-computer-linux) <sub>Node.js、Git、Python 3、TeX Live</sub> |
| **VPS 上** | 任何浏览器（电脑或手机）和/或你自己电脑上的桌面应用；VPS 上不装应用，服务器作为一直在线的 HTTPS 服务运行 | [Linux VPS](#vps-by-hand) <sub>Node.js、Git、Python 3、TeX Live</sub> |

也可以让编程智能体来安装服务器：提示在 [2. 本机上的服务器](#this-computer) 和 [3. VPS 上的服务器](#vps) 的开头。

| **桌面应用（可选）** | macOS | Windows | Linux |
| --- | --- | --- | --- |
| | [Apple Silicon](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-mac-arm64.zip) · [Intel](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-mac-x64.zip) | [x64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-win-x64-setup.exe) · [arm64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-win-arm64-setup.exe) | [x86_64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-linux-x86_64.tar.gz) · [aarch64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-linux-aarch64.tar.gz) |

选哪一个：Mac 上看 **Apple 菜单 → 关于本机** 中的芯片（Apple M… 即 Apple Silicon）；Windows 上看 **设置 → 系统 → 系统信息 → 系统类型**，显示“基于 x64 的处理器”或“基于 ARM 的处理器”；Linux 上运行 `uname -m`，输出 `x86_64` 或 `aarch64`。
<!-- /install-table -->

编程智能体有一份更详细的专用指南：[INSTALL_AGENT.md](../../INSTALL_AGENT.md)。

<a id="app"></a>
## 1. 桌面应用（可选）

桌面应用是可选的：每台服务器也都能在电脑或手机的浏览器中使用，无需安装任何东西。只用浏览器的话，直接看第 2 或第 3 节。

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

用浏览器下载文件（或者用应用里的 **下载** 按钮，见第 4 节）；不需要任何命令。然后：

- **macOS：**解压文件，把 `WebAiTeX.app` 移到“应用程序”（或 `~/Applications`）并打开。应用没有经过注册开发者签名：如果 macOS 拒绝打开，请到 **系统设置 → 隐私与安全性** 选择 **仍要打开**。
- **Windows：**运行安装程序。它只为你本人安装，不需要管理员权限，默认装到 `%LOCALAPPDATA%\Programs\WebAiTeX`，安装时可以更改；它把 WebAiTeX 加入“开始”菜单，除非你取消勾选，还会在桌面放一个快捷方式。由于没有签名，Windows SmartScreen 会警告一次：选择 **更多信息 → 仍要运行**。
- **Linux：**把文件夹解压到任意位置，例如 `~/.local/share/webaitex-desktop/app`，然后启动其中的 `webaitex-desktop`。应用每次启动时都会把自己加入应用程序菜单，这个菜单项也用来打开 `webaitex://` 链接和 `.webaitex` 项目入口。如果它因 *SUID sandbox helper* 相关的消息而停止，请参阅 [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app)（一个 AppArmor 配置；切勿使用 `--no-sandbox`）。

应用第一次打开时，服务器列表是空的。选择列表下方的 **设置服务器…**，再选择服务器运行的位置：本机（第 2 节）或 VPS（第 3 节）。安装好之后，用 × 关闭向导，再用 **+ 添加服务器** 添加它。

<a id="this-computer"></a>
## 2. 本机上的服务器

当你在应用中打开连接到这台服务器的窗口时，应用会启动它；关闭最后一个窗口后会停止它。不需要后台服务。如果想改用本机的浏览器，请把它安装为服务：用 `scripts/install.sh --service` 代替下面的 `scripts/install.sh`，然后打开 `http://127.0.0.1:9328`。

### 借助编程智能体（推荐）

在本机的终端中打开 Claude Code、Codex 或其他编程智能体，粘贴下面的提示（应用的 **设置服务器 → 在这台计算机上** 中也有，可用 **复制提示**）：

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). When you're done, tell me what to enter in the app.
```

智能体会安装所需的一切，并告诉你在应用中填写什么。

### 手动安装

Node.js 必须满足 WebAiTeX `package.json` 中 `engines` 的版本要求，并且新的登录 shell 能找到它：应用使用你的登录 shell 的 `PATH` 启动服务器。

各平台可选：AI 命令行工具 [Claude Code](https://docs.anthropic.com/en/docs/claude-code)、[Codex](https://github.com/openai/codex) 和 [Antigravity](https://antigravity.google/) (`curl -fsSL https://antigravity.google/cli/install.sh | bash`)，在终端中登录一次。

一个 Codex 对话同一时间只能在一个程序中使用：在 ChatGPT（或终端中的 Codex）中打开时，不能在 WebAiTeX 中使用，反之亦然。请先完全退出另一个程序（在 Mac 上按 ⌘Q；只关闭窗口是不够的）。

<a id="this-computer-macos"></a>
#### macOS

前提条件：命令行工具（`xcode-select --install`）、[Node.js](https://nodejs.org/)（例如 `brew install node`）以及 TeX（[MacTeX](https://tug.org/mactex/) 或 [TinyTeX](https://yihui.org/tinytex/)）。

然后在终端中运行：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-windows"></a>
#### Windows（在 WSL 2 中）

前提条件：WSL 2 和 Ubuntu，并设为默认发行版；在其中按 [Linux](#this-computer-linux) 的方式安装 Git、Python 3、Node.js 和 TeX Live。

首先，在管理员 PowerShell 中运行（如有提示请重启，然后从开始菜单打开 **Ubuntu** 并创建你的 Linux 用户）：

```powershell
wsl --install -d Ubuntu
```

然后在 WSL 中按 [Linux](#this-computer-linux) 的方式安装其余部分，并运行：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-linux"></a>
#### Linux

前提条件：Git、Python 3、Node.js（当前 LTS 版本，例如通过 [nvm](https://github.com/nvm-sh/nvm) 安装）、带 `latexmk` 的 TeX Live，以及可选的 bubblewrap。

然后在终端中运行：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### 在应用中

**添加服务器 → 本机**。它会填入 `http://127.0.0.1:9328`，打开 **随应用运行此服务器**，并使用检出目录 `~/.local/share/webaitex`。选择 **添加服务器**：应用会先启动服务器，确认它运行在本地模式后才保存。然后 **连接**。如果缺少什么，应用会说明缺少的内容，并给出修复它的命令。

<a id="vps"></a>
## 3. VPS 上的服务器

在 VPS 上，服务器作为后台服务一直运行，你用通行密钥或一次性代码登录。你可以在应用、任意浏览器和手机上使用它。VPS 上只安装服务器，不安装应用。

### 借助编程智能体（推荐）

用 SSH 连接到 VPS，在那里启动一个编程智能体，粘贴下面的提示（应用的 **设置服务器 → 在另一台计算机（VPS）** 中也有）：

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

智能体会安装服务器、HTTPS 证书和通行密钥设置。它无法替你完成的事情，例如在域名服务商处创建 DNS 记录，会列在它的最终报告中。

<a id="vps-by-hand"></a>
### 手动安装

1. 按[第 2 节（Linux）](#this-computer-linux)安装前提条件，然后运行：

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

**应用。**每台服务器要求一个确定的应用版本。当应用与某台服务器不匹配时，它会针对那台服务器提示，并提供 **下载**：在浏览器中打开该版本适合你电脑的文件；按第 1 节用它替换应用（你的设置会保留）。**打开发布页面** 有同样的文件。对于随应用运行的服务器，提示里还会给出那台服务器的更新命令（见下文）和 **复制更新命令**；运行后重启后端。

**服务器。**在它的检出目录中（Windows 上在 WSL 中）：

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

以服务方式运行的服务器（VPS）加上 `--service`：它会重新构建并重启服务，保留设置。你的仓库、设置、登录和通行密钥都会保留。
