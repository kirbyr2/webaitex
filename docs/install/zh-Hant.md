# 安裝 WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md)

WebAiTeX 由兩部分組成：你下載的**桌面應用程式**，以及完成實際工作（編譯、智慧代理、終端機）的**伺服器**。伺服器可以在你的電腦上、VPS 上，或兩者都有；應用程式保存一份伺服器清單，並在各自的視窗中開啟每部伺服器。瀏覽器也可以使用伺服器。

程式設計代理有一份更詳細的專用指南：[INSTALL_AGENT.md](../../INSTALL_AGENT.md)。

<a id="app"></a>
## 1. 應用程式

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

**用指令安裝**（建議）：把 `<version>` 換成發行版本號，例如 `0.3.1`，然後把對應平台的程式碼區塊貼到終端機（Windows 上為 PowerShell）。它會下載、安裝並開啟應用程式；之後再次執行時，會取代應用程式並保留你的設定。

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

**手動安裝：**

- **macOS：**解壓縮檔案，把 `WebAiTeX.app` 移到 `~/Applications`。應用程式沒有經過註冊開發者簽署，因此用瀏覽器下載後 macOS 會拒絕開啟；在「終端機」中執行一次 `xattr -cr ~/Applications/"WebAiTeX.app"`，然後再開啟。
- **Windows：**執行安裝程式。它只為你本人安裝，不需要系統管理員權限，預設裝到 `%LOCALAPPDATA%\Programs\WebAiTeX`，安裝時可以變更；它把 WebAiTeX 加入「開始」功能表，除非你取消勾選，還會在桌面放一個捷徑。由於沒有簽署，Windows SmartScreen 會警告一次：選擇 **其他資訊 → 仍要執行**。
- **Linux：**把壓縮檔解壓縮到 `~/.local/share/webaitex-desktop/app`，然後啟動其中的 `webaitex-desktop`。如果它因 *SUID sandbox helper* 相關的訊息而停止，請參閱 [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app)（一個 AppArmor 設定檔；切勿使用 `--no-sandbox`）。

應用程式第一次開啟時，伺服器清單是空的。選擇清單下方的 **設定伺服器…**，再選擇伺服器執行的位置：這部電腦（第 2 節）或 VPS（第 3 節）。安裝好之後，用 × 關閉指南，再用 **+ 新增伺服器** 加入它。

<a id="this-computer"></a>
## 2. 這部電腦上的伺服器

當你在應用程式中開啟連到這部伺服器的視窗時，應用程式會啟動它；關閉最後一個視窗後會停止它。不需要背景服務。

### 借助程式設計代理（建議）

在這部電腦的終端機中開啟 Claude Code、Codex 或其他程式設計代理，貼上下面的提示（應用程式的 **設定伺服器 → 在這部電腦上** 中也有，可用 **複製提示**）：

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). Before installing the backend, check for Node.js and Git, install whichever is missing, and verify both with `node --version` and `git --version`. On macOS, if Git reports missing developer tools, follow INSTALL_AGENT.md: run `xcode-select --install`, ask me to confirm the system dialog, and continue only once `git --version` works. When you're done, tell me what to enter in the app.
```

代理會安裝所需的一切，並告訴你在應用程式中填寫什麼。

### 手動安裝

先決條件：

- **macOS：**命令列工具（`xcode-select --install`）、[Node.js](https://nodejs.org/)（例如 `brew install node`）以及 TeX（[MacTeX](https://tug.org/mactex/) 或 [TinyTeX](https://yihui.org/tinytex/)）。
- **Linux：**Git、Python 3、Node.js（目前的 LTS 版本，例如透過 [nvm](https://github.com/nvm-sh/nvm) 安裝）、含 `latexmk` 的 TeX Live，以及選用的 bubblewrap。
- **Windows：**WSL 2 和 Ubuntu（在系統管理員 PowerShell 中執行 `wsl --install -d Ubuntu`），並設為預設發行版；然後**在 WSL 中**依 Linux 的方式安裝其餘部分。
- 各平台選用：AI 命令列工具 [Claude Code](https://docs.anthropic.com/en/docs/claude-code) 和 [Codex](https://github.com/openai/codex)，在終端機中登入一次。

Node.js 必須符合 WebAiTeX `package.json` 中 `engines` 的版本要求，而且新的登入 shell 要能找到它：應用程式使用你的登入 shell 的 `PATH` 啟動伺服器。

然後在終端機中執行（Windows 上在 WSL 中）：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### 在應用程式中

**新增伺服器 → 這部電腦**。它會填入 `http://127.0.0.1:9328`，開啟 **隨應用程式執行此伺服器**，並使用取出目錄 `~/.local/share/webaitex`。選擇 **儲存**，然後 **連線**。如果缺少什麼，應用程式會說明缺少的內容，並提供修正它的指令。

<a id="vps"></a>
## 3. VPS 上的伺服器

在 VPS 上，伺服器作為背景服務持續執行，你用通行密鑰或一次性代碼登入。你可以在應用程式、任何瀏覽器和手機上使用它。

### 借助程式設計代理（建議）

用 SSH 連線到 VPS，在那裡啟動一個程式設計代理，貼上下面的提示（應用程式的 **設定伺服器 → 在另一部電腦（VPS）** 中也有）：

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

代理會安裝伺服器、HTTPS 憑證和通行密鑰設定。它無法替你完成的事情，例如在網域服務商處建立 DNS 記錄，會列在它的最終報告中。

### 手動安裝

1. 依第 2 節（Linux）安裝先決條件，然後執行：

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

**應用程式。**每部伺服器要求一個確定的應用程式版本。當應用程式與某部伺服器不相符時，它會針對那部伺服器提示，並提供 **複製更新指令**：把它們貼到終端機（Windows 上為 PowerShell），應用程式會結束、更新並重新開啟。對於隨應用程式執行的伺服器，同一次貼上會先更新伺服器的取出目錄。**開啟發行頁面** 顯示同樣的指令。

**伺服器。**在它的取出目錄中（Windows 上在 WSL 中）：

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

以服務方式執行的伺服器（VPS）加上 `--service`：它會重新建置並重新啟動服務，保留設定。你的存放庫、設定、登入和通行密鑰都會保留。
