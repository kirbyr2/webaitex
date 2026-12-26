# Установка WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

<!-- install-table: written by scripts/releasenotes.mjs docs -->
Обязателен только **сервер**: он собирает статьи и запускает агентов и терминал. **Настольное приложение** необязательно: вместо него подойдёт любой браузер на компьютере или телефоне, ничего устанавливать не нужно.

**На компьютере сервера сначала нужны Node.js, Git, Python 3 и TeX; агент для программирования с запросом ниже установит их за вас.**

| Сервер | Откуда пользоваться | Установка и что нужно |
| --- | --- | --- |
| **На этом компьютере** | из настольного приложения на этом компьютере, которое запускает и останавливает его, или из браузера на этом компьютере | [macOS](#this-computer-macos) <sub>Node.js, Git, MacTeX</sub><br>[Windows (в WSL 2)](#this-computer-windows) <sub>WSL 2, в ней Node.js, Git, Python 3, TeX Live</sub><br>[Linux](#this-computer-linux) <sub>Node.js, Git, Python 3, TeX Live</sub> |
| **На VPS** | из любого браузера (компьютер или телефон) и/или из настольного приложения на ваших компьютерах; на VPS приложение не ставится, сервер работает как постоянная служба HTTPS | [Linux VPS](#vps-by-hand) <sub>Node.js, Git, Python 3, TeX Live</sub> |

Установить сервер может и агент для программирования: запрос — в начале разделов [2. Сервер на этом компьютере](#this-computer) и [3. Сервер на VPS](#vps).

| **Настольное приложение (необязательно)** | macOS | Windows | Linux |
| --- | --- | --- | --- |
| | [Apple Silicon](https://github.com/kirbyr2/webaitex/releases/download/v0.5.5/WebAiTeX-0.5.5-mac-arm64.zip) · [Intel](https://github.com/kirbyr2/webaitex/releases/download/v0.5.5/WebAiTeX-0.5.5-mac-x64.zip) | [x64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.5/WebAiTeX-0.5.5-win-x64-setup.exe) · [arm64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.5/WebAiTeX-0.5.5-win-arm64-setup.exe) | [x86_64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.5/WebAiTeX-0.5.5-linux-x86_64.tar.gz) · [aarch64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.5/WebAiTeX-0.5.5-linux-aarch64.tar.gz) |

Какой выбрать: на Mac **меню Apple → Об этом Mac** показывает чип (*Apple M…* — это Apple Silicon); в Windows **Параметры → Система → О системе → Тип системы** показывает *процессор x64* или *процессор на базе ARM*; в Linux `uname -m` выводит `x86_64` или `aarch64`.
<!-- /install-table -->

У агентов для программирования есть своё, более подробное руководство: [INSTALL_AGENT.md](../../INSTALL_AGENT.md).

<a id="app"></a>
## 1. Настольное приложение (необязательно)

Настольное приложение необязательно: любой сервер работает и в браузере на компьютере или телефоне, ничего устанавливать не нужно. Если вы пользуетесь только браузером, переходите к разделу 2 или 3.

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

Скачайте файл браузером (или кнопкой **Скачать** в приложении, см. раздел 4); никакие команды не нужны. Затем:

- **macOS:** распакуйте файл, переместите `WebAiTeX.app` в «Программы» (или `~/Applications`) и откройте его. Приложение не подписано зарегистрированным разработчиком: если macOS отказывается его открыть, откройте **Системные настройки → Конфиденциальность и безопасность** и выберите **Всё равно открыть**.
- **Windows:** запустите установщик. Он устанавливает приложение только для вас, без прав администратора, по умолчанию в `%LOCALAPPDATA%\Programs\WebAiTeX` (это можно изменить при установке), добавляет WebAiTeX в меню «Пуск» и, если не снять флажок, создаёт ярлык на рабочем столе. Windows SmartScreen один раз предупредит о нём, потому что он не подписан: выберите **Подробнее → Выполнить в любом случае**.
- **Linux:** распакуйте папку в любое место, например в `~/.local/share/webaitex-desktop/app`, и запустите в ней `webaitex-desktop`. При каждом запуске приложение добавляет себя в меню приложений, через которое открываются и ссылки `webaitex://`, и записи `.webaitex`. Если он останавливается с сообщением о *SUID sandbox helper*, см. [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) (профиль AppArmor; никогда не используйте `--no-sandbox`).

При первом открытии список серверов в приложении пуст. Выберите **Настроить сервер…** под списком и укажите, где работает ваш сервер: на этом компьютере (раздел 2) или на VPS (раздел 3). Когда он установлен, закройте руководство кнопкой × и добавьте сервер кнопкой **+ Добавить сервер**.

<a id="this-computer"></a>
## 2. Сервер на этом компьютере

Приложение запускает этот сервер, когда вы открываете на нём окно, и останавливает, когда вы закрываете последнее. Фоновая служба не нужна. Чтобы вместо этого пользоваться им из браузера на этом компьютере, установите его как службу: `scripts/install.sh --service` вместо `scripts/install.sh` ниже, затем откройте `http://127.0.0.1:9328`.

### С агентом для программирования (рекомендуется)

Откройте Claude Code, Codex или другого агента для программирования в терминале на этом компьютере и вставьте этот запрос (он есть и в приложении — **Настроить сервер → На этом компьютере**, с кнопкой **Скопировать запрос**):

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). When you're done, tell me what to enter in the app.
```

Агент установит всё необходимое и скажет, что ввести в приложении.

### Вручную

Node.js должен быть версии из `package.json` WebAiTeX (`engines`) или новее, и его должна находить новая оболочка входа: приложение запускает сервер с `PATH` вашей оболочки входа.

По желанию, везде: CLI ИИ [Claude Code](https://docs.anthropic.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) и [Antigravity](https://antigravity.google/) (`curl -fsSL https://antigravity.google/cli/install.sh | bash`), один раз выполнив в них вход в терминале.

Разговор Codex можно использовать только в одной программе одновременно: пока он открыт в ChatGPT или в Codex в терминале, в WebAiTeX он недоступен, и наоборот. Сначала полностью закройте другую программу (⌘Q на Mac; закрыть окно недостаточно).

<a id="this-computer-macos"></a>
#### macOS

Что нужно заранее: Command Line Tools (`xcode-select --install`), [Node.js](https://nodejs.org/) (например, `brew install node`) и TeX ([MacTeX](https://tug.org/mactex/) или [TinyTeX](https://yihui.org/tinytex/)).

Затем в терминале:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-windows"></a>
#### Windows (внутри WSL 2)

Что нужно заранее: WSL 2 с Ubuntu как дистрибутивом по умолчанию; внутри неё — Git, Python 3, Node.js и TeX Live, как в [Linux](#this-computer-linux).

Сначала в PowerShell от имени администратора (перезагрузите компьютер, если попросит, затем откройте **Ubuntu** из меню «Пуск» и создайте пользователя Linux):

```powershell
wsl --install -d Ubuntu
```

Затем внутри WSL установите остальное, как в [Linux](#this-computer-linux), и выполните:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-linux"></a>
#### Linux

Что нужно заранее: Git, Python 3, Node.js (текущий выпуск LTS, например через [nvm](https://github.com/nvm-sh/nvm)), TeX Live с `latexmk` и, по желанию, bubblewrap.

Затем в терминале:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### В приложении

**Добавить сервер → Этот компьютер**. Будет подставлен `http://127.0.0.1:9328`, включено **Запускать этот сервер вместе с приложением** и использована рабочая копия `~/.local/share/webaitex`. Нажмите **Добавить сервер**: приложение запускает сервер, проверяет, что он работает в локальном режиме, и только тогда сохраняет его. Затем **Подключиться**. Если чего-то не хватает, приложение скажет, чего именно, и даст команду, которая это исправит.

<a id="vps"></a>
## 3. Сервер на VPS

На VPS сервер работает как фоновая служба, всегда включённая, а вход выполняется с ключом доступа или одноразовым кодом. Пользоваться им можно из приложения, из любого браузера и с телефона. На VPS устанавливается только сервер, приложение не нужно.

### С агентом для программирования (рекомендуется)

Подключитесь к VPS по SSH, запустите там агента для программирования и вставьте этот запрос (он есть и в приложении — **Настроить сервер → На другом компьютере (VPS)**):

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

Агент установит сервер, сертификат HTTPS и настройки ключей доступа. То, что он не может сделать за вас, например создать DNS-запись у поставщика вашего домена, он перечислит в итоговом отчёте.

<a id="vps-by-hand"></a>
### Вручную

1. Установите необходимое, как в [разделе 2 (Linux)](#this-computer-linux), затем:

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

**Приложение.** Каждому серверу нужна ровно одна версия приложения. Когда приложение не подходит к серверу, оно сообщает об этом для этого сервера и предлагает **Скачать**: файл этой версии для вашего компьютера откроется в браузере; замените им приложение, как в разделе 1 (настройки сохранятся). На **странице выпуска** те же файлы. Для сервера, который запускает приложение, уведомление также даёт команду обновления этого сервера (ниже) с кнопкой **Скопировать команды обновления**; после неё перезапустите бэкенд.

**Сервер.** В его рабочей копии (в Windows — в WSL):

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

Добавьте `--service` для сервера, работающего как служба (VPS): он пересобирается и перезапускается с сохранением настроек. Ваши репозитории, настройки, входы и ключи доступа сохраняются.
