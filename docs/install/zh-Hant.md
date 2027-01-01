# 安裝 WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

<!-- install-table: written by scripts/releasenotes.mjs docs -->
只有**伺服器**是必需的：它編譯論文，並執行智慧代理和終端機。**桌面應用程式**是選用的：任何瀏覽器（電腦或手機上）都可以代替它，不需安裝。

**伺服器所在的電腦需要先裝好 Node.js、Git、Python 3 和 TeX；把下面的提示交給程式設計代理，它會替你安裝。**

| 伺服器 | 從哪裡使用 | 安裝及所需軟體 |
| --- | --- | --- |
| **這部電腦上** | 這部電腦上的桌面應用程式（由它啟動和停止伺服器），或這部電腦上的瀏覽器 | [macOS](#this-computer-macos) <sub>Node.js、Git、MacTeX</sub><br>[Windows（在 WSL 2 中）](#this-computer-windows) <sub>WSL 2，並在其中安裝 Node.js、Git、Python 3、TeX Live</sub><br>[Linux](#this-computer-linux) <sub>Node.js、Git、Python 3、TeX Live</sub> |
| **VPS 上** | 任何瀏覽器（電腦或手機）和/或你自己電腦上的桌面應用程式；VPS 上不裝應用程式，伺服器作為一直在線的 HTTPS 服務執行 | [Linux VPS](#vps-by-hand) <sub>Node.js、Git、Python 3、TeX Live</sub> |

也可以讓程式設計代理來安裝伺服器：提示在 [2. 這部電腦上的伺服器](#this-computer) 和 [3. VPS 上的伺服器](#vps) 的開頭。

| **桌面應用程式（選用）** | macOS | Windows | Linux |
| --- | --- | --- | --- |
| | [Apple Silicon](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-mac-arm64.zip) · [Intel](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-mac-x64.zip) | [x64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-win-x64-setup.exe) · [arm64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-win-arm64-setup.exe) | [x86_64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-linux-x86_64.tar.gz) · [aarch64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-linux-aarch64.tar.gz) |

選哪一個：Mac 上看 **Apple 選單 → 關於這台 Mac** 中的晶片（Apple M… 即 Apple Silicon）；Windows 上看 **設定 → 系統 → 關於 → 系統類型**，顯示「x64 型處理器」或「ARM 型處理器」；Linux 上執行 `uname -m`，輸出 `x86_64` 或 `aarch64`。
<!-- /install-table -->

程式設計代理有一份更詳細的專用指南：[INSTALL_AGENT.md](../../INSTALL_AGENT.md)。

<a id="app"></a>
## 1. 桌面應用程式（選用）

桌面應用程式是選用的：每部伺服器也都能在電腦或手機的瀏覽器中使用，不需安裝任何東西。只用瀏覽器的話，直接看第 2 或第 3 節。

從[最新發行版本](https://github.com/kirbyr2/webaitex/releases/latest)下載適合你平台的應用程式（只修改了伺服器的發行版本不含應用程式檔案；這時請選擇含有這些檔案的最新一次發行）：

| 平台 | 檔案 |
| --- | --- |
| macOS，Apple Silicon | `WebAiTeX-<version>-mac-arm64.zip` |
| macOS，Intel | `WebAiTeX-<version>-mac-x64.zip` |
| Windows（x64） | `WebAiTeX-<version>-win-x64-setup.exe` |
| Windows（arm64） | `WebAiTeX-<version>-win-arm64-setup.exe` |
| Linux（x86_64） | `WebAiTeX-<version>-linux-x86_64.tar.gz` |
| Linux（aarch64） | `WebAiTeX-<version>-linux-aarch64.tar.gz` |

選哪一個：Windows 上看 **設定 → 系統 → 關於 → 系統類型**，顯示「x64 型處理器」或「ARM 型處理器」；Linux 上執行 `uname -m`，輸出 `x86_64` 或 `aarch64`；Mac 上看 **Apple 選單 → 關於這台 Mac** 中的晶片（Apple M… 即 Apple Silicon）。

用瀏覽器下載檔案（或用應用程式裡的 **下載** 按鈕，見第 4 節）；不需要任何指令。然後：

- **macOS：**解壓縮檔案，把 `WebAiTeX.app` 移到「應用程式」（或 `~/Applications`）並開啟。應用程式沒有經過註冊開發者簽署：如果 macOS 拒絕開啟，請到 **系統設定 → 隱私權與安全性** 選擇 **強制打開**。
- **Windows：**執行安裝程式。它只為你本人安裝，不需要系統管理員權限，預設裝到 `%LOCALAPPDATA%\Programs\WebAiTeX`，安裝時可以變更；它把 WebAiTeX 加入「開始」功能表，除非你取消勾選，還會在桌面放一個捷徑。由於沒有簽署，Windows SmartScreen 會警告一次：選擇 **其他資訊 → 仍要執行**。
- **Linux：**把資料夾解壓縮到任意位置，例如 `~/.local/share/webaitex-desktop/app`，然後啟動其中的 `webaitex-desktop`。應用程式每次啟動時都會把自己加入應用程式選單，這個選單項目也用來開啟 `webaitex://` 連結和 `.webaitex` 專案入口。如果它因 *SUID sandbox helper* 相關的訊息而停止，請參閱 [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app)（一個 AppArmor 設定檔；切勿使用 `--no-sandbox`）。

應用程式第一次開啟時，伺服器清單是空的。選擇清單下方的 **設定伺服器…**，再選擇伺服器執行的位置：這部電腦（第 2 節）或 VPS（第 3 節）。安裝好之後，用 × 關閉指南，再用 **+ 新增伺服器** 加入它。

<a id="this-computer"></a>
## 2. 這部電腦上的伺服器

當你在應用程式中開啟連到這部伺服器的視窗時，應用程式會啟動它；關閉最後一個視窗後會停止它。不需要背景服務。如果想改用這部電腦的瀏覽器，請把它安裝為服務：用 `scripts/install.sh --service` 取代下面的 `scripts/install.sh`，然後開啟 `http://127.0.0.1:9328`。

### 借助程式設計代理（建議）

在這部電腦的終端機中開啟 Claude Code、Codex 或其他程式設計代理，貼上下面的提示（應用程式的 **設定伺服器 → 在這部電腦上** 中也有，可用 **複製提示**）：

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). When you're done, tell me what to enter in the app.
```

代理會安裝所需的一切，並告訴你在應用程式中填寫什麼。

### 手動安裝

Node.js 必須符合 WebAiTeX `package.json` 中 `engines` 的版本要求，而且新的登入 shell 要能找到它：應用程式使用你的登入 shell 的 `PATH` 啟動伺服器。

各平台選用：AI 命令列工具 [Claude Code](https://docs.anthropic.com/en/docs/claude-code)、[Codex](https://github.com/openai/codex) 和 [Antigravity](https://antigravity.google/) (`curl -fsSL https://antigravity.google/cli/install.sh | bash`)，在終端機中登入一次。

一個 Codex 對話同一時間只能在一個程式中使用：在 ChatGPT（或終端機中的 Codex）中開啟時，不能在 WebAiTeX 中使用，反之亦然。請先完全結束另一個程式（在 Mac 上按 ⌘Q；只關閉視窗是不夠的）。

<a id="this-computer-macos"></a>
#### macOS

先決條件：命令列工具（`xcode-select --install`）、[Node.js](https://nodejs.org/)（例如 `brew install node`）以及 TeX（[MacTeX](https://tug.org/mactex/) 或 [TinyTeX](https://yihui.org/tinytex/)）。

然後在終端機中執行：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-windows"></a>
#### Windows（在 WSL 2 中）

先決條件：WSL 2 和 Ubuntu，並設為預設發行版；在其中依 [Linux](#this-computer-linux) 的方式安裝 Git、Python 3、Node.js 和 TeX Live。

首先，在系統管理員 PowerShell 中執行（如有提示請重新開機，然後從開始功能表開啟 **Ubuntu** 並建立你的 Linux 使用者）：

```powershell
wsl --install -d Ubuntu
```

然後在 WSL 中依 [Linux](#this-computer-linux) 的方式安裝其餘部分，並執行：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-linux"></a>
#### Linux

先決條件：Git、Python 3、Node.js（目前的 LTS 版本，例如透過 [nvm](https://github.com/nvm-sh/nvm) 安裝）、含 `latexmk` 的 TeX Live，以及選用的 bubblewrap。

然後在終端機中執行：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### 在應用程式中

**新增伺服器 → 這部電腦**。它會填入 `http://127.0.0.1:9328`，開啟 **隨應用程式執行此伺服器**，並使用取出目錄 `~/.local/share/webaitex`。選擇 **新增伺服器**：應用程式會先啟動伺服器，確認它以本機模式執行後才儲存。然後 **連線**。如果缺少什麼，應用程式會說明缺少的內容，並提供修正它的指令。

<a id="vps"></a>
## 3. VPS 上的伺服器

在 VPS 上，伺服器作為背景服務持續執行，你用通行密鑰或一次性代碼登入。你可以在應用程式、任何瀏覽器和手機上使用它。VPS 上只安裝伺服器，不安裝應用程式。

### 借助程式設計代理（建議）

用 SSH 連線到 VPS，在那裡啟動一個程式設計代理，貼上下面的提示（應用程式的 **設定伺服器 → 在另一部電腦（VPS）** 中也有）：

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

代理會安裝伺服器、HTTPS 憑證和通行密鑰設定。它無法替你完成的事情，例如在網域服務商處建立 DNS 記錄，會列在它的最終報告中。

<a id="vps-by-hand"></a>
### 手動安裝

1. 依[第 2 節（Linux）](#this-computer-linux)安裝先決條件，然後執行：

   ```sh
   git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh --service
   ```

2. **一個以 VPS 為終點的 HTTPS 網域。**為你的網域（例如 `latex.example.org`）建立指向 VPS 的 DNS 記錄。使用 Cloudflare 等服務商時，設為**僅 DNS**，不要代理。然後在 WebAiTeX 前面放一個使用 Let's Encrypt 憑證的反向代理，轉送到 `127.0.0.1:9328` 並開啟 WebSocket。使用 [Caddy](https://caddyserver.com/) 時，完整設定如下：

   ```
   latex.example.org {
     reverse_proxy 127.0.0.1:9328
   }
   ```

   如果所有裝置都是你自己的，也可以用 [Tailscale](https://tailscale.com/)：`tailscale serve --bg 9328` 會給伺服器一個 `https://…ts.net` 位址，不需要網域，也不需要開放連接埠。
3. **通行密鑰網域：**

   ```sh
   webaitex config set passkey '{"rpId":"latex.example.org","origins":["https://latex.example.org"]}'
   scripts/service.sh restart
   ```

單純的 IP 位址無法使用通行密鑰：瀏覽器只允許在有網域名稱的 HTTPS 上使用它們。這種情況下仍可透過 SSH 通道用一次性代碼登入。

### 在應用程式中

**新增伺服器 → 其他伺服器**，輸入位址，例如 `https://latex.example.org`。在伺服器頁面上登入：第一次用一次性代碼（在 VPS 上透過 SSH 執行頁面顯示的 `webaitex login <code>`），有了通行密鑰之後用 **在瀏覽器中使用通行金鑰**。在 **設定 → 登入與安全性 → 通行密鑰** 中新增通行密鑰。

<a id="update"></a>
## 4. 更新

**應用程式。**每部伺服器要求一個確定的應用程式版本。當應用程式與某部伺服器不相符時，它會針對那部伺服器提示，並提供 **下載**：在瀏覽器中開啟該版本適合你電腦的檔案；依第 1 節用它取代應用程式（你的設定會保留）。**開啟發行頁面** 有同樣的檔案。對於隨應用程式執行的伺服器，提示裡還會給出那部伺服器的更新指令（見下文）和 **複製更新指令**；執行後重新啟動後端。

**伺服器。**在它的取出目錄中（Windows 上在 WSL 中）：

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

以服務方式執行的伺服器（VPS）加上 `--service`：它會重新建置並重新啟動服務，保留設定。你的存放庫、設定、登入和通行密鑰都會保留。
