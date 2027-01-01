# WebAiTeX installieren

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

<!-- install-table: written by scripts/releasenotes.mjs docs -->
Nur der **Server** ist nötig: Er kompiliert Ihre Paper und führt die Agenten und das Terminal aus. Die **Desktop-App** ist optional: Jeder Browser, auf einem Computer oder Telefon, kann stattdessen verwendet werden, ohne etwas zu installieren.

**Der Computer des Servers braucht zuerst Node.js, Git, Python 3 und TeX; ein Coding-Agent mit dem Prompt unten installiert sie für Sie.**

| Server | Genutzt von | Installieren, und was er braucht |
| --- | --- | --- |
| **Auf diesem Computer** | der Desktop-App auf diesem Computer, die ihn startet und beendet, oder einem Browser auf diesem Computer | [macOS](#this-computer-macos) <sub>Node.js, Git, MacTeX</sub><br>[Windows (in WSL 2)](#this-computer-windows) <sub>WSL 2, darin Node.js, Git, Python 3, TeX Live</sub><br>[Linux](#this-computer-linux) <sub>Node.js, Git, Python 3, TeX Live</sub> |
| **Auf einem VPS** | jedem Browser (Computer oder Telefon) und/oder der Desktop-App auf Ihren Computern; der VPS betreibt ihn als stets laufenden HTTPS-Dienst, ohne App dort | [Linux-VPS](#vps-by-hand) <sub>Node.js, Git, Python 3, TeX Live</sub> |

Den Server kann auch ein Coding-Agent installieren: Der Prompt steht am Anfang von [2. Ein Server auf diesem Computer](#this-computer) und [3. Ein Server auf einem VPS](#vps).

| **Desktop-App (optional)** | macOS | Windows | Linux |
| --- | --- | --- | --- |
| | [Apple Silicon](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-mac-arm64.zip) · [Intel](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-mac-x64.zip) | [x64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-win-x64-setup.exe) · [arm64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-win-arm64-setup.exe) | [x86_64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-linux-x86_64.tar.gz) · [aarch64](https://github.com/kirbyr2/webaitex/releases/download/v0.6.0/WebAiTeX-0.6.0-linux-aarch64.tar.gz) |

Welche Datei: auf einem Mac zeigt **Apple-Menü → Über diesen Mac** den Chip (*Apple M…* ist Apple Silicon); unter Windows zeigt **Einstellungen → System → Info → Systemtyp** *x64-basierter Prozessor* oder *ARM-basierter Prozessor*; unter Linux gibt `uname -m` `x86_64` oder `aarch64` aus.
<!-- /install-table -->

Coding-Agenten haben eine eigene, ausführlichere Anleitung: [INSTALL_AGENT.md](../../INSTALL_AGENT.md).

<a id="app"></a>
## 1. Die Desktop-App (optional)

Die Desktop-App ist optional: Jeder Server funktioniert auch in einem Browser, auf einem Computer oder Telefon, ohne etwas zu installieren. Wenn Sie nur einen Browser nutzen, gehen Sie weiter zu Abschnitt 2 oder 3.

Laden Sie die App für Ihre Plattform aus dem [neuesten Release](https://github.com/kirbyr2/webaitex/releases/latest) herunter (ein Release, das nur den Server geändert hat, enthält keine App-Dateien; nehmen Sie dann das neueste, das welche enthält):

| Plattform | Datei |
| --- | --- |
| macOS, Apple Silicon | `WebAiTeX-<version>-mac-arm64.zip` |
| macOS, Intel | `WebAiTeX-<version>-mac-x64.zip` |
| Windows (x64) | `WebAiTeX-<version>-win-x64-setup.exe` |
| Windows (arm64) | `WebAiTeX-<version>-win-arm64-setup.exe` |
| Linux (x86_64) | `WebAiTeX-<version>-linux-x86_64.tar.gz` |
| Linux (aarch64) | `WebAiTeX-<version>-linux-aarch64.tar.gz` |

Welche Datei: unter Windows zeigt **Einstellungen → System → Info → Systemtyp** *x64-basierter Prozessor* oder *ARM-basierter Prozessor*; unter Linux gibt `uname -m` `x86_64` oder `aarch64` aus; auf einem Mac zeigt **Apple-Menü → Über diesen Mac** den Chip (*Apple M…* ist Apple Silicon).

Laden Sie die Datei mit dem Browser herunter (oder mit der Schaltfläche **Herunterladen** der App, siehe Abschnitt 4); Befehle sind nicht nötig. Dann:

- **macOS:** Entpacken Sie die Datei, verschieben Sie `WebAiTeX.app` nach „Programme“ (oder `~/Applications`) und öffnen Sie sie. Die App ist nicht von einem registrierten Entwickler signiert: Wenn macOS das Öffnen verweigert, wählen Sie unter **Systemeinstellungen → Datenschutz & Sicherheit** **Dennoch öffnen**.
- **Windows:** Starten Sie das Installationsprogramm. Es installiert nur für Sie, ohne Administratorrechte, standardmäßig nach `%LOCALAPPDATA%\Programs\WebAiTeX` (während der Installation änderbar), fügt WebAiTeX zum Startmenü hinzu und legt, sofern Sie das Häkchen nicht entfernen, eine Verknüpfung auf dem Desktop an. Da es nicht signiert ist, warnt Windows SmartScreen einmal: Wählen Sie **Weitere Informationen → Trotzdem ausführen**.
- **Linux:** Entpacken Sie den Ordner an einen beliebigen Ort, etwa nach `~/.local/share/webaitex-desktop/app`, und starten Sie darin `webaitex-desktop`. Bei jedem Start trägt sich die App ins Anwendungsmenü ein, das auch `webaitex://`-Links und `.webaitex`-Einträge öffnet. Bricht es mit einer Meldung zum *SUID sandbox helper* ab, siehe [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) (ein AppArmor-Profil; verwenden Sie nie `--no-sandbox`).

Beim ersten Öffnen ist die Serverliste der App leer. Wählen Sie unter der Liste **Server einrichten …** und dann, wo Ihr Server läuft: auf diesem Computer (Abschnitt 2) oder auf einem VPS (Abschnitt 3). Ist er installiert, schließen Sie die Anleitung mit × und fügen den Server mit **+ Server hinzufügen** hinzu.

<a id="this-computer"></a>
## 2. Ein Server auf diesem Computer

Die App startet diesen Server, wenn Sie ein Fenster darauf öffnen, und beendet ihn, wenn Sie das letzte schließen. Ein Hintergrunddienst ist nicht nötig. Um ihn stattdessen aus einem Browser auf diesem Computer zu nutzen, installieren Sie ihn als Dienst: `scripts/install.sh --service` statt `scripts/install.sh` unten, dann öffnen Sie `http://127.0.0.1:9328`.

### Mit einem Coding-Agenten (empfohlen)

Öffnen Sie Claude Code, Codex oder einen anderen Coding-Agenten in einem Terminal auf diesem Computer und fügen Sie diesen Prompt ein (er steht auch in der App unter **Server einrichten → Auf diesem Computer**, mit **Prompt kopieren**):

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). When you're done, tell me what to enter in the app.
```

Der Agent installiert alles und sagt Ihnen, was Sie in der App eingeben.

### Von Hand

Node.js muss mindestens die Version aus WebAiTeXs `package.json` (`engines`) haben und von einer neuen Login-Shell gefunden werden: Die App startet den Server mit dem `PATH` Ihrer Login-Shell.

Überall optional: die KI-CLIs [Claude Code](https://docs.anthropic.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) und [Antigravity](https://antigravity.google/) (`curl -fsSL https://antigravity.google/cli/install.sh | bash`), einmal in einem Terminal angemeldet.

Eine Codex-Unterhaltung lässt sich immer nur in einem Programm verwenden: Solange ChatGPT oder Codex in einem Terminal sie geöffnet hat, ist sie in WebAiTeX nicht nutzbar, und umgekehrt. Beenden Sie zuerst das andere Programm vollständig (⌘Q auf einem Mac; das Fenster zu schließen genügt nicht).

<a id="this-computer-macos"></a>
#### macOS

Voraussetzungen: die Command Line Tools (`xcode-select --install`), [Node.js](https://nodejs.org/) (zum Beispiel `brew install node`) und TeX ([MacTeX](https://tug.org/mactex/) oder [TinyTeX](https://yihui.org/tinytex/)).

Dann in einem Terminal:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-windows"></a>
#### Windows (in WSL 2)

Voraussetzungen: WSL 2 mit Ubuntu als Standarddistribution; darin Git, Python 3, Node.js und TeX Live wie unter [Linux](#this-computer-linux).

Zuerst in einer Administrator-PowerShell (starten Sie neu, wenn danach gefragt wird, öffnen Sie dann **Ubuntu** im Startmenü und legen Sie Ihren Linux-Benutzer an):

```powershell
wsl --install -d Ubuntu
```

Dann in WSL den Rest wie unter [Linux](#this-computer-linux) installieren und ausführen:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-linux"></a>
#### Linux

Voraussetzungen: Git, Python 3, Node.js (ein aktuelles LTS-Release, zum Beispiel mit [nvm](https://github.com/nvm-sh/nvm)), TeX Live mit `latexmk` und optional bubblewrap.

Dann in einem Terminal:

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### In der App

**Server hinzufügen → Dieser Computer**. Das trägt `http://127.0.0.1:9328` ein, schaltet **Diesen Server mit der App ausführen** ein und verwendet den Checkout `~/.local/share/webaitex`. Wählen Sie **Server hinzufügen**: Die App startet den Server, prüft, dass er im lokalen Modus läuft, und speichert ihn erst dann. Dann **Verbinden**. Fehlt etwas, sagt die App was und nennt den Befehl, der es behebt.

<a id="vps"></a>
## 3. Ein Server auf einem VPS

Auf einem VPS läuft der Server als Hintergrunddienst, immer, und Sie melden sich mit einem Passkey oder einem Einmalcode an. Sie können ihn aus der App, aus jedem Browser und vom Telefon aus nutzen. Auf dem VPS wird nur der Server installiert, keine App.

### Mit einem Coding-Agenten (empfohlen)

Verbinden Sie sich per SSH mit dem VPS, starten Sie dort einen Coding-Agenten und fügen Sie diesen Prompt ein (er steht auch in der App unter **Server einrichten → Auf einem anderen Computer (einem VPS)**):

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

Der Agent installiert den Server, das HTTPS-Zertifikat und die Passkey-Einstellungen. Was er nicht für Sie erledigen kann, etwa den DNS-Eintrag beim Anbieter Ihrer Domain anzulegen, steht in seinem Abschlussbericht.

<a id="vps-by-hand"></a>
### Von Hand

1. Installieren Sie die Voraussetzungen wie in [Abschnitt 2 (Linux)](#this-computer-linux), dann:

   ```sh
   git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh --service
   ```

2. **Eine Domain mit HTTPS, die auf dem VPS endet.** Legen Sie für Ihre Domain (zum Beispiel `latex.example.org`) einen DNS-Eintrag an, der auf den VPS zeigt. Bei Cloudflare und ähnlichen Anbietern stellen Sie ihn auf **Nur DNS**, nicht über den Proxy. Setzen Sie dann einen Reverse Proxy mit einem Let’s-Encrypt-Zertifikat vor WebAiTeX, der mit eingeschaltetem WebSocket an `127.0.0.1:9328` weiterleitet. Mit [Caddy](https://caddyserver.com/) ist das die ganze Konfiguration:

   ```
   latex.example.org {
     reverse_proxy 127.0.0.1:9328
   }
   ```

   Wenn alle Ihre Geräte Ihnen gehören, ist [Tailscale](https://tailscale.com/) eine Alternative: `tailscale serve --bg 9328` gibt dem Server eine `https://…ts.net`-Adresse ohne Domain und ohne offene Ports.
3. **Die Passkey-Domain:**

   ```sh
   webaitex config set passkey '{"rpId":"latex.example.org","origins":["https://latex.example.org"]}'
   scripts/service.sh restart
   ```

Eine bloße IP-Adresse kann keine Passkeys verwenden: Browser erlauben sie nur über HTTPS mit einem Domainnamen. Dort melden Sie sich weiterhin mit dem Einmalcode an, über einen SSH-Tunnel.

### In der App

**Server hinzufügen → Ein anderer Server**, und geben Sie die Adresse ein, etwa `https://latex.example.org`. Melden Sie sich auf der Seite des Servers an: beim ersten Mal mit dem Einmalcode (führen Sie das angezeigte `webaitex login <code>` per SSH auf dem VPS aus), danach mit **Passkey im Browser verwenden**, sobald Sie einen Passkey haben. Passkeys fügen Sie unter **Einstellungen → Anmeldung und Sicherheit → Passkeys** hinzu.

<a id="update"></a>
## 4. Aktualisieren

**Die App.** Jeder Server verlangt genau eine App-Version. Passt die App nicht zu einem Server, meldet sie das für diesen Server und bietet **Herunterladen** an: Die Datei dieser Version für Ihren Computer öffnet sich im Browser; ersetzen Sie die App damit wie in Abschnitt 1 (Ihre Einstellungen bleiben). **Release-Seite öffnen** hat dieselben Dateien. Bei einem Server, den die App ausführt, nennt der Hinweis auch den Update-Befehl dieses Servers (unten), mit **Update-Befehle kopieren**; starten Sie danach das Backend neu.

**Ein Server.** In seinem Checkout (unter Windows: in WSL):

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

Fügen Sie `--service` hinzu für einen Server, der als Dienst läuft (ein VPS): Er wird neu gebaut und neu gestartet, seine Einstellungen bleiben. Ihre Repositorys, Einstellungen, Anmeldungen und Passkeys bleiben erhalten.
