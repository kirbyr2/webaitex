# Installer WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md)

WebAiTeX se compose de deux parties : l’**app de bureau**, que vous téléchargez, et un **serveur**, qui fait le travail (compilations, agents, terminal). Le serveur peut tourner sur votre ordinateur, sur un VPS, ou les deux ; l’app garde une liste de serveurs et ouvre chacun dans ses propres fenêtres. Un navigateur fonctionne aussi avec un serveur.

Les agents de programmation ont leur propre guide, plus détaillé : [INSTALL_AGENT.md](../../INSTALL_AGENT.md).

<a id="app"></a>
## 1. L’app

Téléchargez l’app pour votre plateforme depuis la [dernière version](https://github.com/kirbyr2/webaitex/releases/latest) (une version qui n’a modifié que le serveur n’a pas de fichiers d’app ; prenez alors la plus récente qui en a) :

| Plateforme | Fichier |
| --- | --- |
| macOS, Apple Silicon | `WebAiTeX-<version>-mac-arm64.zip` |
| macOS, Intel | `WebAiTeX-<version>-mac-x64.zip` |
| Windows (x64) | `WebAiTeX-<version>-win-x64-setup.exe` |
| Windows (arm64) | `WebAiTeX-<version>-win-arm64-setup.exe` |
| Linux (x86_64) | `WebAiTeX-<version>-linux-x86_64.tar.gz` |
| Linux (aarch64) | `WebAiTeX-<version>-linux-aarch64.tar.gz` |

Lequel choisir : sous Windows, **Paramètres → Système → Informations système → Type du système** indique *processeur x64* ou *processeur ARM* ; sous Linux, `uname -m` affiche `x86_64` ou `aarch64` ; sur un Mac, **menu Pomme → À propos de ce Mac** indique la puce (*Apple M…* : Apple Silicon).

**Avec les commandes** (recommandé) : remplacez `<version>` par le numéro de la version, par exemple `0.3.1`, et collez le bloc de votre plateforme dans un terminal (PowerShell sous Windows). Il télécharge l’app, l’installe et l’ouvre ; relancé plus tard, il remplace l’app et garde vos réglages.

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

**À la main :**

- **macOS :** décompressez le fichier et déplacez `WebAiTeX.app` dans `~/Applications`. L’app n’est pas signée par un développeur enregistré, donc macOS refuse de l’ouvrir après un téléchargement par le navigateur ; lancez une fois `xattr -cr ~/Applications/"WebAiTeX.app"` dans le Terminal, puis ouvrez-la.
- **Windows :** lancez le programme d’installation. Il installe pour vous seul, sans droits d’administrateur, dans `%LOCALAPPDATA%\Programs\WebAiTeX` par défaut (modifiable pendant l’installation), ajoute WebAiTeX au menu Démarrer et, sauf si vous décochez la case, place un raccourci sur le bureau. Comme il n’est pas signé, Windows SmartScreen avertit une fois : choisissez **Informations complémentaires → Exécuter quand même**.
- **Linux :** décompressez l’archive dans `~/.local/share/webaitex-desktop/app` et lancez `webaitex-desktop` qui s’y trouve. S’il s’arrête avec un message sur le *SUID sandbox helper*, voyez [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) (un profil AppArmor ; n’utilisez jamais `--no-sandbox`).

À sa première ouverture, la liste des serveurs de l’app est vide. Choisissez **Installer un serveur…** sous la liste, puis où tourne votre serveur : sur cet ordinateur (section 2) ou sur un VPS (section 3). Une fois installé, fermez le guide avec × et ajoutez le serveur avec **+ Ajouter un serveur**.

<a id="this-computer"></a>
## 2. Un serveur sur cet ordinateur

L’app démarre ce serveur quand vous ouvrez une fenêtre dessus et l’arrête quand vous fermez la dernière. Aucun service en arrière-plan n’est nécessaire.

### Avec un agent de programmation (recommandé)

Ouvrez Claude Code, Codex ou un autre agent de programmation dans un terminal de cet ordinateur et collez ce prompt (il est aussi dans **Installer un serveur → Sur cet ordinateur** de l’app, avec **Copier le prompt**) :

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). Before installing the backend, check for Node.js and Git, install whichever is missing, and verify both with `node --version` and `git --version`. On macOS, if Git reports missing developer tools, follow INSTALL_AGENT.md: run `xcode-select --install`, ask me to confirm the system dialog, and continue only once `git --version` works. When you're done, tell me what to enter in the app.
```

L’agent installe tout et vous dit quoi saisir dans l’app.

### À la main

Prérequis :

- **macOS :** les outils en ligne de commande (`xcode-select --install`), [Node.js](https://nodejs.org/) (par exemple `brew install node`) et TeX ([MacTeX](https://tug.org/mactex/) ou [TinyTeX](https://yihui.org/tinytex/)).
- **Linux :** Git, Python 3, Node.js (une version LTS actuelle, par exemple avec [nvm](https://github.com/nvm-sh/nvm)), TeX Live avec `latexmk`, et en option bubblewrap.
- **Windows :** WSL 2 avec Ubuntu (`wsl --install -d Ubuntu` dans un PowerShell administrateur), définie comme distribution par défaut ; puis tout le reste comme sous Linux, **dans WSL**.
- En option partout : les CLI d’IA [Claude Code](https://docs.anthropic.com/en/docs/claude-code) et [Codex](https://github.com/openai/codex), connectées une fois dans un terminal.

Node.js doit être au moins la version du `package.json` de WebAiTeX (`engines`) et être trouvé par un nouveau shell de connexion : l’app démarre le serveur avec le `PATH` de votre shell de connexion.

Puis, dans un terminal (sous Windows : dans WSL) :

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### Dans l’app

**Ajouter un serveur → Cet ordinateur**. Cela remplit `http://127.0.0.1:9328`, active **Lancer ce serveur avec l’app** et utilise le dépôt `~/.local/share/webaitex`. Choisissez **Enregistrer**, puis **Se connecter**. S’il manque quelque chose, l’app dit quoi et donne la commande qui le corrige.

<a id="vps"></a>
## 3. Un serveur sur un VPS

Sur un VPS, le serveur tourne comme service en arrière-plan, toujours actif, et vous vous connectez avec une clé d’accès ou un code à usage unique. Vous pouvez l’utiliser depuis l’app, n’importe quel navigateur et votre téléphone.

### Avec un agent de programmation (recommandé)

Connectez-vous au VPS par SSH, lancez-y un agent de programmation et collez ce prompt (il est aussi dans **Installer un serveur → Sur un autre ordinateur (un VPS)** de l’app) :

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

L’agent installe le serveur, le certificat HTTPS et les réglages des clés d’accès. Ce qu’il ne peut pas faire pour vous, comme créer l’enregistrement DNS chez le fournisseur de votre domaine, figure dans son rapport final.

### À la main

1. Installez les prérequis comme à la section 2 (Linux), puis :

   ```sh
   git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh --service
   ```

2. **Un domaine en HTTPS qui aboutit au VPS.** Créez pour votre domaine (par exemple `latex.example.org`) un enregistrement DNS qui pointe vers le VPS. Avec Cloudflare et des fournisseurs semblables, réglez-le sur **DNS uniquement**, sans proxy. Placez ensuite devant WebAiTeX un reverse proxy avec un certificat Let’s Encrypt, qui transmet à `127.0.0.1:9328` avec WebSocket activé. Avec [Caddy](https://caddyserver.com/), voici toute la configuration :

   ```
   latex.example.org {
     reverse_proxy 127.0.0.1:9328
   }
   ```

   Si tous vos appareils sont à vous, [Tailscale](https://tailscale.com/) est une alternative : `tailscale serve --bg 9328` donne au serveur une adresse `https://…ts.net` sans domaine ni port ouvert.
3. **Le domaine des clés d’accès :**

   ```sh
   webaitex config set passkey '{"rpId":"latex.example.org","origins":["https://latex.example.org"]}'
   scripts/service.sh restart
   ```

Une simple adresse IP ne permet pas les clés d’accès : les navigateurs ne les autorisent qu’en HTTPS sur un nom de domaine. Vous pouvez quand même vous y connecter avec le code à usage unique, via un tunnel SSH.

### Dans l’app

**Ajouter un serveur → Un autre serveur**, puis saisissez l’adresse, par exemple `https://latex.example.org`. Connectez-vous sur la page du serveur : la première fois avec le code à usage unique (exécutez par SSH sur le VPS le `webaitex login <code>` affiché), puis avec **Utiliser une clé d’accès dans votre navigateur** une fois que vous avez une clé d’accès. Ajoutez des clés d’accès dans **Paramètres → Connexion et sécurité → Clés d’accès**.

<a id="update"></a>
## 4. Mettre à jour

**L’app.** Chaque serveur exige une version exacte de l’app. Quand l’app ne correspond pas à un serveur, elle le signale pour ce serveur et propose **Copier les commandes de mise à jour** : collez-les dans un terminal (PowerShell sous Windows) et l’app se ferme, se met à jour et se rouvre. Pour un serveur lancé par l’app, le même collage met d’abord à jour le dépôt du serveur. **Ouvrir la page de la version** montre les mêmes commandes.

**Un serveur.** Dans son dépôt (sous Windows : dans WSL) :

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

Ajoutez `--service` pour un serveur qui tourne comme service (un VPS) : il le reconstruit et le redémarre en gardant ses réglages. Vos dépôts, réglages, connexions et clés d’accès sont conservés.
