# WebAiTeX のインストール

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

<!-- install-table: written by scripts/releasenotes.mjs docs -->
必要なのは**サーバー**だけです。論文をビルドし、エージェントとターミナルを動かします。**デスクトップアプリ**は任意です。代わりに、コンピュータやスマートフォンのどのブラウザでも、何もインストールせずに使えます。

**サーバーのコンピュータには、先に Node.js、Git、Python 3、TeX が必要です。下のプロンプトをコーディングエージェントに渡せば、それらもインストールしてくれます。**

| サーバー | 使い方 | インストールと必要なもの |
| --- | --- | --- |
| **このコンピュータ** | このコンピュータのデスクトップアプリ（サーバーを起動・停止します）、またはこのコンピュータのブラウザ | [macOS](#this-computer-macos) <sub>Node.js、Git、MacTeX</sub><br>[Windows（WSL 2 の中）](#this-computer-windows) <sub>WSL 2、その中に Node.js、Git、Python 3、TeX Live</sub><br>[Linux](#this-computer-linux) <sub>Node.js、Git、Python 3、TeX Live</sub> |
| **VPS** | 任意のブラウザ（コンピュータやスマートフォン）や、自分のコンピュータのデスクトップアプリから。VPS にアプリは入れず、常時動く HTTPS サービスとして動かします | [Linux VPS](#vps-by-hand) <sub>Node.js、Git、Python 3、TeX Live</sub> |

サーバーのインストールはコーディングエージェントに任せることもできます。プロンプトは [2. このコンピュータのサーバー](#this-computer) と [3. VPS のサーバー](#vps) の冒頭にあります。

| **デスクトップアプリ（任意）** | macOS | Windows | Linux |
| --- | --- | --- | --- |
| | [Apple Silicon](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-mac-arm64.zip) · [Intel](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-mac-x64.zip) | [x64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-win-x64-setup.exe) · [arm64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-win-arm64-setup.exe) | [x86_64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-linux-x86_64.tar.gz) · [aarch64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-linux-aarch64.tar.gz) |

どれを選ぶか：Mac では **Apple メニュー → この Mac について** にチップが表示されます（Apple M… なら Apple Silicon）。Windows では **設定 → システム → バージョン情報 → システムの種類** に「x64 ベース プロセッサ」または「ARM ベース プロセッサ」と表示されます。Linux では `uname -m` が `x86_64` または `aarch64` を出力します。
<!-- /install-table -->

コーディングエージェント向けには、より詳しい専用ガイドがあります：[INSTALL_AGENT.md](../../INSTALL_AGENT.md)。

<a id="app"></a>
## 1. デスクトップアプリ（任意）

デスクトップアプリは任意です。どのサーバーも、コンピュータやスマートフォンのブラウザから、何もインストールせずに使えます。ブラウザだけを使う場合は、第 2 節か第 3 節に進んでください。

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

ブラウザでファイルをダウンロードします（またはアプリの **ダウンロード** ボタン、第 4 節を参照）。コマンドは要りません。そのあと：

- **macOS：**ファイルを展開し、`WebAiTeX.app` を「アプリケーション」（または `~/Applications`）に移動して開きます。アプリは登録済みの開発者によって署名されていません。macOS が開くのを拒否した場合は、**システム設定 → プライバシーとセキュリティ** で **このまま開く** を選んでください。
- **Windows：**インストーラを実行します。管理者権限なしで自分のユーザーだけに、既定では `%LOCALAPPDATA%\Programs\WebAiTeX` にインストールします（インストール時に変更できます）。スタートメニューに WebAiTeX を追加し、チェックを外さない限りデスクトップにショートカットも作ります。署名がないため Windows SmartScreen が一度警告します。**詳細情報 → 実行** を選んでください。
- **Linux：**フォルダを任意の場所（例：`~/.local/share/webaitex-desktop/app`）に展開し、その中の `webaitex-desktop` を起動します。アプリは起動するたびにアプリケーションメニューに自分を追加し、`webaitex://` リンクと `.webaitex` エントリもそこから開きます。*SUID sandbox helper* に関するメッセージで止まる場合は、[INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) を参照してください（AppArmor プロファイル。`--no-sandbox` は使わないでください）。

アプリを初めて開くと、サーバーの一覧は空です。一覧の下の **サーバーをセットアップ…** を選び、サーバーを動かす場所を選びます：このコンピュータ（第 2 節）か VPS（第 3 節）です。インストールできたら × でガイドを閉じ、**+ サーバーを追加** で追加します。

<a id="this-computer"></a>
## 2. このコンピュータのサーバー

このサーバーのウインドウを開くとアプリがサーバーを起動し、最後のウインドウを閉じると停止します。バックグラウンドサービスは不要です。代わりにこのコンピュータのブラウザから使う場合は、サービスとしてインストールします。下の `scripts/install.sh` の代わりに `scripts/install.sh --service` を実行し、`http://127.0.0.1:9328` を開きます。

### コーディングエージェントで（推奨）

このコンピュータのターミナルで Claude Code、Codex などのコーディングエージェントを開き、次のプロンプトを貼り付けます（アプリの **サーバーをセットアップ → このコンピュータに** にもあり、**プロンプトをコピー** で使えます）：

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). When you're done, tell me what to enter in the app.
```

エージェントが必要なものをすべてインストールし、アプリに入力する内容を教えてくれます。

### 手作業で

Node.js は WebAiTeX の `package.json`（`engines`）のバージョン以上で、新しいログインシェルから見つかる必要があります。アプリはログインシェルの `PATH` でサーバーを起動するためです。

どのプラットフォームでも任意：AI CLI の [Claude Code](https://docs.anthropic.com/en/docs/claude-code)、[Codex](https://github.com/openai/codex)、[Antigravity](https://antigravity.google/) (`curl -fsSL https://antigravity.google/cli/install.sh | bash`)。ターミナルで一度サインインします。

Codex の会話を同時に使えるプログラムは 1 つだけです。ChatGPT（またはターミナルの Codex）で開いている間は WebAiTeX では使えず、その逆も同じです。先にもう一方のプログラムを完全に終了してください（Mac では ⌘Q。ウインドウを閉じるだけでは足りません）。

<a id="this-computer-macos"></a>
#### macOS

前提条件：コマンドラインツール（`xcode-select --install`）、[Node.js](https://nodejs.org/)（例：`brew install node`）、TeX（[MacTeX](https://tug.org/mactex/) または [TinyTeX](https://yihui.org/tinytex/)）。

次に、ターミナルで：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-windows"></a>
#### Windows（WSL 2 の中）

前提条件：WSL 2 と Ubuntu（既定のディストリビューション）。その中に、[Linux](#this-computer-linux) と同じく Git、Python 3、Node.js、TeX Live。

まず管理者の PowerShell で（再起動を求められたら再起動し、スタートメニューから **Ubuntu** を開いて Linux ユーザーを作成します）：

```powershell
wsl --install -d Ubuntu
```

次に WSL の中で、残りを [Linux](#this-computer-linux) と同じくインストールしてから：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-linux"></a>
#### Linux

前提条件：Git、Python 3、Node.js（現在の LTS。例：[nvm](https://github.com/nvm-sh/nvm) で）、`latexmk` を含む TeX Live、必要なら bubblewrap。

次に、ターミナルで：

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### アプリで

**サーバーを追加 → このコンピュータ**。`http://127.0.0.1:9328` が入力され、**このサーバーをアプリと一緒に実行** がオンになり、チェックアウト `~/.local/share/webaitex` が使われます。**サーバーを追加** を選ぶと、アプリはサーバーを起動し、ローカルモードで動いていることを確かめてから保存します。次に **接続** します。足りないものがあれば、アプリがそれと、直すためのコマンドを示します。

<a id="vps"></a>
## 3. VPS のサーバー

VPS ではサーバーがバックグラウンドサービスとして常に動き、パスキーかワンタイムコードでサインインします。アプリ、どのブラウザ、スマートフォンからも使えます。VPS にはサーバーだけを入れ、アプリは入れません。

### コーディングエージェントで（推奨）

SSH で VPS に接続し、そこでコーディングエージェントを起動して、次のプロンプトを貼り付けます（アプリの **サーバーをセットアップ → 別のコンピュータ（VPS）に** にもあります）：

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

エージェントがサーバー、HTTPS 証明書、パスキーの設定をインストールします。ドメインのプロバイダでの DNS レコード作成など、エージェントにできないことは最終報告に挙げられます。

<a id="vps-by-hand"></a>
### 手作業で

1. [第 2 節（Linux）](#this-computer-linux)のとおり前提条件をインストールしてから：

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

**アプリ。**サーバーはそれぞれ特定のアプリのバージョンを必要とします。アプリがあるサーバーと合わないと、そのサーバーについて通知し、**ダウンロード** を示します。そのバージョンのこのコンピュータ用ファイルがブラウザで開くので、第 1 節のとおりアプリを置き換えます（設定は残ります）。**リリースページを開く** にも同じファイルがあります。アプリと一緒に実行するサーバーでは、通知にそのサーバーのアップデートコマンド（下記）と **アップデートコマンドをコピー** もあります。実行したらバックエンドを再起動してください。

**サーバー。**そのチェックアウトで（Windows では WSL の中で）：

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

サービスとして動くサーバー（VPS）では `--service` を付けます。設定を残したまま再ビルドし、再起動します。リポジトリ、設定、サインイン、パスキーはそのまま残ります。
