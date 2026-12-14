# WebAiTeX のインストール

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md)

WebAiTeX は 2 つの部分からなります。ダウンロードする**デスクトップアプリ**と、実際の処理（ビルド、エージェント、ターミナル）を行う**サーバー**です。サーバーは自分のコンピュータ、VPS、またはその両方で動かせます。アプリはサーバーの一覧を持ち、サーバーごとに専用のウインドウで開きます。ブラウザからもサーバーを使えます。

コーディングエージェント向けには、より詳しい専用ガイドがあります：[INSTALL_AGENT.md](../../INSTALL_AGENT.md)。

<a id="app"></a>
## 1. アプリ

[最新リリース](https://github.com/kirbyr2/webaitex/releases/latest)から、お使いのプラットフォーム用のアプリをダウンロードします（サーバーだけを変更したリリースにはアプリのファイルがありません。その場合は、ファイルがある最新のリリースを選んでください）：

| プラットフォーム | ファイル |
| --- | --- |
| macOS、Apple Silicon | `WebAiTeX-<version>-mac-arm64.zip` |
| macOS、Intel | `WebAiTeX-<version>-mac-x64.zip` |
| Windows（x64） | `WebAiTeX-<version>-win-x64-setup.exe` |
| Windows（arm64） | `WebAiTeX-<version>-win-arm64-setup.exe` |
| Linux（x86_64） | `WebAiTeX-<version>-linux-x86_64.tar.gz` |
| Linux（aarch64） | `WebAiTeX-<version>-linux-aarch64.tar.gz` |

どれを選ぶか：Windows では **設定 → システム → バージョン情報 → システムの種類** に「x64 ベース プロセッサ」または「ARM ベース プロセッサ」と表示されます。Linux では `uname -m` が `x86_64` または `aarch64` を出力します。Mac では **Apple メニュー → この Mac について** にチップが表示されます（Apple M… なら Apple Silicon）。

**コマンドで**（推奨）：`<version>` を `0.3.1` のようなリリースのバージョンに置き換え、プラットフォームに合ったブロックをターミナル（Windows では PowerShell）に貼り付けます。アプリをダウンロードしてインストールし、開きます。あとでもう一度実行すると、設定を残したままアプリを置き換えます。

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

**手作業で：**

- **macOS：**ファイルを展開し、`WebAiTeX.app` を `~/Applications` に移動します。アプリは登録済みの開発者によって署名されていないため、ブラウザでダウンロードすると macOS は開くのを拒否します。「ターミナル」で `xattr -cr ~/Applications/"WebAiTeX.app"` を一度実行してから開いてください。
- **Windows：**インストーラを実行します。管理者権限なしで自分のユーザーだけに、既定では `%LOCALAPPDATA%\Programs\WebAiTeX` にインストールします（インストール時に変更できます）。スタートメニューに WebAiTeX を追加し、チェックを外さない限りデスクトップにショートカットも作ります。署名がないため Windows SmartScreen が一度警告します。**詳細情報 → 実行** を選んでください。
- **Linux：**アーカイブを `~/.local/share/webaitex-desktop/app` に展開し、そこにある `webaitex-desktop` を起動します。*SUID sandbox helper* に関するメッセージで止まる場合は、[INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) を参照してください（AppArmor プロファイル。`--no-sandbox` は使わないでください）。

アプリを初めて開くと、サーバーの一覧は空です。一覧の下の **サーバーをセットアップ…** を選び、サーバーを動かす場所を選びます：このコンピュータ（第 2 節）か VPS（第 3 節）です。インストールできたら × でガイドを閉じ、**+ サーバーを追加** で追加します。

<a id="this-computer"></a>
## 2. このコンピュータのサーバー

このサーバーのウインドウを開くとアプリがサーバーを起動し、最後のウインドウを閉じると停止します。バックグラウンドサービスは不要です。

### コーディングエージェントで（推奨）

このコンピュータのターミナルで Claude Code、Codex などのコーディングエージェントを開き、次のプロンプトを貼り付けます（アプリの **サーバーをセットアップ → このコンピュータに** にもあり、**プロンプトをコピー** で使えます）：

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). Before installing the backend, check for Node.js and Git, install whichever is missing, and verify both with `node --version` and `git --version`. On macOS, if Git reports missing developer tools, follow INSTALL_AGENT.md: run `xcode-select --install`, ask me to confirm the system dialog, and continue only once `git --version` works. When you're done, tell me what to enter in the app.
```

エージェントが必要なものをすべてインストールし、アプリに入力する内容を教えてくれます。

### 手作業で

前提条件：

- **macOS：**コマンドラインツール（`xcode-select --install`）、[Node.js](https://nodejs.org/)（例：`brew install node`）、TeX（[MacTeX](https://tug.org/mactex/) または [TinyTeX](https://yihui.org/tinytex/)）。
- **Linux：**Git、Python 3、Node.js（現在の LTS。例：[nvm](https://github.com/nvm-sh/nvm) で）、`latexmk` を含む TeX Live、必要なら bubblewrap。
- **Windows：**WSL 2 と Ubuntu（管理者の PowerShell で `wsl --install -d Ubuntu`）を既定のディストリビューションにし、残りは Linux と同じく **WSL の中で** インストールします。
- どのプラットフォームでも任意：AI CLI の [Claude Code](https://docs.anthropic.com/en/docs/claude-code) と [Codex](https://github.com/openai/codex)。ターミナルで一度サインインします。

Node.js は WebAiTeX の `package.json`（`engines`）のバージョン以上で、新しいログインシェルから見つかる必要があります。アプリはログインシェルの `PATH` でサーバーを起動するためです。

次に、ターミナルで（Windows では WSL の中で）：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### アプリで

**サーバーを追加 → このコンピュータ**。`http://127.0.0.1:9328` が入力され、**このサーバーをアプリと一緒に実行** がオンになり、チェックアウト `~/.local/share/webaitex` が使われます。**保存** を選び、**接続** します。足りないものがあれば、アプリがそれと、直すためのコマンドを示します。

<a id="vps"></a>
## 3. VPS のサーバー

VPS ではサーバーがバックグラウンドサービスとして常に動き、パスキーかワンタイムコードでサインインします。アプリ、どのブラウザ、スマートフォンからも使えます。

### コーディングエージェントで（推奨）

SSH で VPS に接続し、そこでコーディングエージェントを起動して、次のプロンプトを貼り付けます（アプリの **サーバーをセットアップ → 別のコンピュータ（VPS）に** にもあります）：

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

エージェントがサーバー、HTTPS 証明書、パスキーの設定をインストールします。ドメインのプロバイダでの DNS レコード作成など、エージェントにできないことは最終報告に挙げられます。

### 手作業で

1. 第 2 節（Linux）のとおり前提条件をインストールしてから：

   ```sh
   git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh --service
   ```

2. **VPS で終端する HTTPS のドメイン。**ドメイン（例：`latex.example.org`）に VPS を指す DNS レコードを作成します。Cloudflare などでは、プロキシせず **DNS のみ** にします。次に、Let's Encrypt の証明書を使うリバースプロキシを WebAiTeX の前に置き、WebSocket を有効にして `127.0.0.1:9328` へ転送します。[Caddy](https://caddyserver.com/) なら、設定はこれだけです：

   ```
   latex.example.org {
     reverse_proxy 127.0.0.1:9328
   }
   ```

   デバイスがすべて自分のものなら [Tailscale](https://tailscale.com/) も使えます。`tailscale serve --bg 9328` で、ドメインもポートの開放もなしに `https://…ts.net` のアドレスが付きます。
3. **パスキーのドメイン：**

   ```sh
   webaitex config set passkey '{"rpId":"latex.example.org","origins":["https://latex.example.org"]}'
   scripts/service.sh restart
   ```

IP アドレスだけではパスキーを使えません。ブラウザはドメイン名の HTTPS でしかパスキーを許可しないためです。その場合も、SSH トンネル経由でワンタイムコードによるサインインはできます。

### アプリで

**サーバーを追加 → 別のサーバー** を選び、`https://latex.example.org` のようなアドレスを入力します。サーバーのページでサインインします。最初はワンタイムコード（表示された `webaitex login <code>` を VPS で SSH 経由で実行）、パスキーを作成したあとは **ブラウザでパスキーを使う** です。パスキーは **設定 → ログインとセキュリティ → パスキー** で追加します。

<a id="update"></a>
## 4. アップデート

**アプリ。**サーバーはそれぞれ特定のアプリのバージョンを必要とします。アプリがあるサーバーと合わないと、そのサーバーについて通知し、**アップデートコマンドをコピー** を示します。ターミナル（Windows では PowerShell）に貼り付けると、アプリが終了し、アップデートされ、再び開きます。アプリと一緒に実行するサーバーでは、同じ貼り付けで先にサーバーのチェックアウトもアップデートされます。**リリースページを開く** にも同じコマンドがあります。

**サーバー。**そのチェックアウトで（Windows では WSL の中で）：

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

サービスとして動くサーバー（VPS）では `--service` を付けます。設定を残したまま再ビルドし、再起動します。リポジトリ、設定、サインイン、パスキーはそのまま残ります。
