# Установка WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

WebAiTeX состоит из двух частей: **настольного приложения**, которое вы скачиваете, и **сервера**, который выполняет работу (сборки, агенты, терминал). Сервер может работать на вашем компьютере, на VPS или и там и там; приложение хранит список серверов и открывает каждый в своих окнах. С сервером работает и браузер.

У агентов для программирования есть своё, более подробное руководство: [INSTALL_AGENT.md](../../INSTALL_AGENT.md).

<a id="app"></a>
## 1. Приложение

Скачайте приложение для своей платформы из [последнего выпуска](https://github.com/kirbyr2/webaitex/releases/latest) (в выпуске, где изменился только сервер, файлов приложения нет; тогда возьмите самый новый выпуск, где они есть):

| Платформа | Файл |
| --- | --- |
| macOS, Apple Silicon | `WebAiTeX-<version>-mac-arm64.zip` |
| macOS, Intel | `WebAiTeX-<version>-mac-x64.zip` |
| Windows (x64) | `WebAiTeX-<version>-win-x64-setup.exe` |
| Windows (arm64) | `WebAiTeX-<version>-win-arm64-setup.exe` |
| Linux (x86_64) | `WebAiTeX-<version>-linux-x86_64.tar.gz` |
| Linux (aarch64) | `WebAiTeX-<version>-linux-aarch64.tar.gz` |

Какой выбрать: в Windows **Параметры → Система → О системе → Тип системы** показывает *процессор x64* или *процессор на базе ARM*; в Linux `uname -m` выводит `x86_64` или `aarch64`; на Mac **меню Apple → Об этом Mac** показывает чип (*Apple M…* — это Apple Silicon).

**Командами** (рекомендуется): замените `<version>` на версию выпуска, например `0.3.1`, и вставьте блок для своей платформы в терминал (в Windows — в PowerShell). Он скачивает приложение, устанавливает и открывает его; при повторном запуске заменяет приложение, сохраняя ваши настройки.

**macOS (Apple Silicon):**

```sh
pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/' && osascript -e 'quit app "WebAiTeX"'; while pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/'; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications
curl -fLO "$base/WebAiTeX-$v-mac-arm64.zip" && rm -rf ~/Applications/"WebAiTeX.app" && ditto -x -k "WebAiTeX-$v-mac-arm64.zip" ~/Applications
open ~/Applications/"WebAiTeX.app"
```

**macOS (Intel):**

```sh
pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/' && osascript -e 'quit app "WebAiTeX"'; while pgrep -qf '[W]ebAiTeX.app/Contents/MacOS/'; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/Applications
curl -fLO "$base/WebAiTeX-$v-mac-x64.zip" && rm -rf ~/Applications/"WebAiTeX.app" && ditto -x -k "WebAiTeX-$v-mac-x64.zip" ~/Applications
open ~/Applications/"WebAiTeX.app"
```

**Windows (x64):**

```powershell
Stop-Process -Name webaitex-desktop -ErrorAction SilentlyContinue; Wait-Process -Name webaitex-desktop -ErrorAction SilentlyContinue
$v = '<version>'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-x64-setup.exe"
Invoke-WebRequest "https://github.com/kirbyr2/webaitex/releases/download/v$v/WebAiTeX-$v-win-x64-setup.exe" -OutFile $f
Start-Process $f -ArgumentList '/S' -Wait; Remove-Item $f
$d = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'WebAiTeX' | Select-Object -First 1).InstallLocation; if (-not $d) { $d = "$env:LOCALAPPDATA\Programs\WebAiTeX" }
Start-Process (Join-Path $d 'webaitex-desktop.exe')
```

**Windows (arm64):**

```powershell
Stop-Process -Name webaitex-desktop -ErrorAction SilentlyContinue; Wait-Process -Name webaitex-desktop -ErrorAction SilentlyContinue
$v = '<version>'; $f = Join-Path $env:TEMP "WebAiTeX-$v-win-arm64-setup.exe"
Invoke-WebRequest "https://github.com/kirbyr2/webaitex/releases/download/v$v/WebAiTeX-$v-win-arm64-setup.exe" -OutFile $f
Start-Process $f -ArgumentList '/S' -Wait; Remove-Item $f
$d = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue | Where-Object DisplayName -eq 'WebAiTeX' | Select-Object -First 1).InstallLocation; if (-not $d) { $d = "$env:LOCALAPPDATA\Programs\WebAiTeX" }
Start-Process (Join-Path $d 'webaitex-desktop.exe')
```

**Linux (x86_64):**

```sh
pkill -x webaitex-desktop; while pgrep -x webaitex-desktop >/dev/null; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/.local/share/webaitex-desktop ~/.local/share/applications
curl -fLO "$base/WebAiTeX-$v-linux-x86_64.tar.gz" && tar -xzf "WebAiTeX-$v-linux-x86_64.tar.gz" && rm -rf ~/.local/share/webaitex-desktop/app && mv WebAiTeX-linux-x86_64 ~/.local/share/webaitex-desktop/app
printf '[Desktop Entry]\nType=Application\nName=WebAiTeX\nExec=%s %%U\nIcon=%s\nMimeType=x-scheme-handler/webaitex;application/x-webaitex-entry;\nCategories=Office;\n' "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" "$HOME/.local/share/webaitex-desktop/app/icon.png" > ~/.local/share/applications/webaitex-desktop.desktop
nohup "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" >/dev/null 2>&1 &
```

**Linux (aarch64):**

```sh
pkill -x webaitex-desktop; while pgrep -x webaitex-desktop >/dev/null; do sleep 1; done
v=<version>; base=https://github.com/kirbyr2/webaitex/releases/download/v$v
tmp=$(mktemp -d) && cd "$tmp" && mkdir -p ~/.local/share/webaitex-desktop ~/.local/share/applications
curl -fLO "$base/WebAiTeX-$v-linux-aarch64.tar.gz" && tar -xzf "WebAiTeX-$v-linux-aarch64.tar.gz" && rm -rf ~/.local/share/webaitex-desktop/app && mv WebAiTeX-linux-aarch64 ~/.local/share/webaitex-desktop/app
printf '[Desktop Entry]\nType=Application\nName=WebAiTeX\nExec=%s %%U\nIcon=%s\nMimeType=x-scheme-handler/webaitex;application/x-webaitex-entry;\nCategories=Office;\n' "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" "$HOME/.local/share/webaitex-desktop/app/icon.png" > ~/.local/share/applications/webaitex-desktop.desktop
nohup "$HOME/.local/share/webaitex-desktop/app/webaitex-desktop" >/dev/null 2>&1 &
```

**Вручную:**

- **macOS:** распакуйте файл и переместите `WebAiTeX.app` в `~/Applications`. Приложение не подписано зарегистрированным разработчиком, поэтому после скачивания через браузер macOS отказывается его открывать; один раз выполните в Терминале `xattr -cr ~/Applications/"WebAiTeX.app"`, затем откройте его.
- **Windows:** запустите установщик. Он устанавливает приложение только для вас, без прав администратора, по умолчанию в `%LOCALAPPDATA%\Programs\WebAiTeX` (это можно изменить при установке), добавляет WebAiTeX в меню «Пуск» и, если не снять флажок, создаёт ярлык на рабочем столе. Windows SmartScreen один раз предупредит о нём, потому что он не подписан: выберите **Подробнее → Выполнить в любом случае**.
- **Linux:** распакуйте архив в `~/.local/share/webaitex-desktop/app` и запустите там `webaitex-desktop`. Если он останавливается с сообщением о *SUID sandbox helper*, см. [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) (профиль AppArmor; никогда не используйте `--no-sandbox`).

При первом открытии список серверов в приложении пуст. Выберите **Настроить сервер…** под списком и укажите, где работает ваш сервер: на этом компьютере (раздел 2) или на VPS (раздел 3). Когда он установлен, закройте руководство кнопкой × и добавьте сервер кнопкой **+ Добавить сервер**.

<a id="this-computer"></a>
## 2. Сервер на этом компьютере

Приложение запускает этот сервер, когда вы открываете на нём окно, и останавливает, когда вы закрываете последнее. Фоновая служба не нужна.

### С агентом для программирования (рекомендуется)

Откройте Claude Code, Codex или другого агента для программирования в терминале на этом компьютере и вставьте этот запрос (он есть и в приложении — **Настроить сервер → На этом компьютере**, с кнопкой **Скопировать запрос**):

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). When you're done, tell me what to enter in the app.
```

Агент установит всё необходимое и скажет, что ввести в приложении.

### Вручную

Что нужно заранее:

- **macOS:** Command Line Tools (`xcode-select --install`), [Node.js](https://nodejs.org/) (например, `brew install node`) и TeX ([MacTeX](https://tug.org/mactex/) или [TinyTeX](https://yihui.org/tinytex/)).
- **Linux:** Git, Python 3, Node.js (текущий выпуск LTS, например через [nvm](https://github.com/nvm-sh/nvm)), TeX Live с `latexmk` и, по желанию, bubblewrap.
- **Windows:** WSL 2 с Ubuntu (`wsl --install -d Ubuntu` в PowerShell от имени администратора), выбранный дистрибутивом по умолчанию; затем всё как в Linux, **внутри WSL**.
- По желанию, везде: CLI ИИ [Claude Code](https://docs.anthropic.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) и [Antigravity](https://antigravity.google/) (`curl -fsSL https://antigravity.google/cli/install.sh | bash`), один раз выполнив в них вход в терминале.

Node.js должен быть версии из `package.json` WebAiTeX (`engines`) или новее, и его должна находить новая оболочка входа: приложение запускает сервер с `PATH` вашей оболочки входа.

Затем в терминале (в Windows — в WSL):

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### В приложении

**Добавить сервер → Этот компьютер**. Будет подставлен `http://127.0.0.1:9328`, включено **Запускать этот сервер вместе с приложением** и использована рабочая копия `~/.local/share/webaitex`. Нажмите **Добавить сервер**: приложение запускает сервер, проверяет, что он работает в локальном режиме, и только тогда сохраняет его. Затем **Подключиться**. Если чего-то не хватает, приложение скажет, чего именно, и даст команду, которая это исправит.

<a id="vps"></a>
## 3. Сервер на VPS

На VPS сервер работает как фоновая служба, всегда включённая, а вход выполняется с ключом доступа или одноразовым кодом. Пользоваться им можно из приложения, из любого браузера и с телефона.

### С агентом для программирования (рекомендуется)

Подключитесь к VPS по SSH, запустите там агента для программирования и вставьте этот запрос (он есть и в приложении — **Настроить сервер → На другом компьютере (VPS)**):

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

Агент установит сервер, сертификат HTTPS и настройки ключей доступа. То, что он не может сделать за вас, например создать DNS-запись у поставщика вашего домена, он перечислит в итоговом отчёте.

### Вручную

1. Установите необходимое, как в разделе 2 (Linux), затем:

   ```sh
   git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh --service
   ```

2. **Домен с HTTPS, ведущий на VPS.** Создайте DNS-запись для своего домена (например, `latex.example.org`), указывающую на VPS. У Cloudflare и похожих поставщиков выберите **DNS only**, без проксирования. Затем поставьте перед WebAiTeX обратный прокси с сертификатом Let's Encrypt, перенаправляющий на `127.0.0.1:9328` с включённым WebSocket. С [Caddy](https://caddyserver.com/) вся конфигурация такая:

   ```
   latex.example.org {
     reverse_proxy 127.0.0.1:9328
   }
   ```

   Если все устройства ваши, альтернатива — [Tailscale](https://tailscale.com/): `tailscale serve --bg 9328` даёт серверу адрес `https://…ts.net` без домена и открытых портов.
3. **Домен ключей доступа:**

   ```sh
   webaitex config set passkey '{"rpId":"latex.example.org","origins":["https://latex.example.org"]}'
   scripts/service.sh restart
   ```

С голым IP-адресом ключи доступа не работают: браузеры разрешают их только по HTTPS на доменном имени. Там по-прежнему можно входить с одноразовым кодом через SSH-туннель.

### В приложении

**Добавить сервер → Другой сервер** и введите адрес, например `https://latex.example.org`. Войдите на странице сервера: в первый раз — с одноразовым кодом (выполните показанную там команду `webaitex login <code>` по SSH на VPS), а когда у вас появится ключ доступа — кнопкой **Использовать ключ доступа в браузере**. Ключи доступа добавляются в **Настройки → Вход и безопасность → Ключи доступа**.

<a id="update"></a>
## 4. Обновление

**Приложение.** Каждому серверу нужна ровно одна версия приложения. Когда приложение не подходит к серверу, оно сообщает об этом для этого сервера и предлагает **Скопировать команды обновления**: вставьте их в терминал (в Windows — в PowerShell), и приложение закроется, обновится и откроется снова. Для сервера, который запускает приложение, та же вставка сначала обновляет рабочую копию сервера. **Открыть страницу выпуска** показывает те же команды.

**Сервер.** В его рабочей копии (в Windows — в WSL):

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

Добавьте `--service` для сервера, работающего как служба (VPS): он пересобирается и перезапускается с сохранением настроек. Ваши репозитории, настройки, входы и ключи доступа сохраняются.
