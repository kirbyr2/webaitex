# Installer WebAiTeX

[English](en.md) · [简体中文](zh.md) · [繁體中文](zh-Hant.md) · [日本語](ja.md) · [Français](fr.md) · [Deutsch](de.md) · [Русский](ru.md)

<!-- install-table: written by scripts/releasenotes.mjs docs -->
Seul le **serveur** est indispensable : il compile vos articles et fait tourner les agents et le terminal. L’**app de bureau** est facultative : n’importe quel navigateur, sur un ordinateur ou un téléphone, peut la remplacer, sans rien installer.

**L’ordinateur du serveur a d’abord besoin de Node.js, Git, Python 3 et TeX ; un agent de programmation, avec le prompt ci-dessous, les installe pour vous.**

| Serveur | Utilisé depuis | Installer, et ce qu’il faut |
| --- | --- | --- |
| **Sur cet ordinateur** | l’app de bureau de cet ordinateur, qui le démarre et l’arrête, ou un navigateur de cet ordinateur | [macOS](#this-computer-macos) <sub>Node.js, Git, MacTeX</sub><br>[Windows (dans WSL 2)](#this-computer-windows) <sub>WSL 2, puis Node.js, Git, Python 3, TeX Live dedans</sub><br>[Linux](#this-computer-linux) <sub>Node.js, Git, Python 3, TeX Live</sub> |
| **Sur un VPS** | n’importe quel navigateur (ordinateur ou téléphone) et/ou l’app de bureau de vos ordinateurs ; le VPS le fait tourner comme service HTTPS toujours actif, sans app installée | [VPS Linux](#vps-by-hand) <sub>Node.js, Git, Python 3, TeX Live</sub> |

Un agent de programmation peut aussi installer le serveur : le prompt est en tête de [2. Un serveur sur cet ordinateur](#this-computer) et de [3. Un serveur sur un VPS](#vps).

| **App de bureau (facultative)** | macOS | Windows | Linux |
| --- | --- | --- | --- |
| | [Apple Silicon](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-mac-arm64.zip) · [Intel](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-mac-x64.zip) | [x64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-win-x64-setup.exe) · [arm64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-win-arm64-setup.exe) | [x86_64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-linux-x86_64.tar.gz) · [aarch64](https://github.com/kirbyr2/webaitex/releases/download/v0.5.8/WebAiTeX-0.5.8-linux-aarch64.tar.gz) |

Lequel choisir : sur un Mac, **menu Pomme → À propos de ce Mac** indique la puce (*Apple M…* : Apple Silicon) ; sous Windows, **Paramètres → Système → Informations système → Type du système** indique *processeur x64* ou *processeur ARM* ; sous Linux, `uname -m` affiche `x86_64` ou `aarch64`.
<!-- /install-table -->

Les agents de programmation ont leur propre guide, plus détaillé : [INSTALL_AGENT.md](../../INSTALL_AGENT.md).

<a id="app"></a>
## 1. L’app de bureau (facultative)

L’app de bureau est facultative : chaque serveur fonctionne aussi dans un navigateur, sur un ordinateur ou un téléphone, sans rien installer. Si vous n’utilisez qu’un navigateur, passez à la section 2 ou 3.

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

Téléchargez le fichier avec votre navigateur (ou le bouton **Télécharger** de l’app, voir la section 4) ; aucune commande n’est nécessaire. Ensuite :

- **macOS :** décompressez le fichier, placez `WebAiTeX.app` dans Applications (ou `~/Applications`) et ouvrez-la. L’app n’est pas signée par un développeur enregistré : si macOS refuse de l’ouvrir, allez dans **Réglages Système → Confidentialité et sécurité** et choisissez **Ouvrir quand même**.
- **Windows :** lancez le programme d’installation. Il installe pour vous seul, sans droits d’administrateur, dans `%LOCALAPPDATA%\Programs\WebAiTeX` par défaut (modifiable pendant l’installation), ajoute WebAiTeX au menu Démarrer et, sauf si vous décochez la case, place un raccourci sur le bureau. Comme il n’est pas signé, Windows SmartScreen avertit une fois : choisissez **Informations complémentaires → Exécuter quand même**.
- **Linux :** décompressez le dossier où vous voulez, par exemple dans `~/.local/share/webaitex-desktop/app`, et lancez `webaitex-desktop` qui s’y trouve. À chaque démarrage, l’app s’ajoute au menu des applications, qui ouvre aussi les liens `webaitex://` et les entrées `.webaitex`. S’il s’arrête avec un message sur le *SUID sandbox helper*, voyez [INSTALL_AGENT.md](../../INSTALL_AGENT.md#6b-the-desktop-app) (un profil AppArmor ; n’utilisez jamais `--no-sandbox`).

À sa première ouverture, la liste des serveurs de l’app est vide. Choisissez **Installer un serveur…** sous la liste, puis où tourne votre serveur : sur cet ordinateur (section 2) ou sur un VPS (section 3). Une fois installé, fermez le guide avec × et ajoutez le serveur avec **+ Ajouter un serveur**.

<a id="this-computer"></a>
## 2. Un serveur sur cet ordinateur

L’app démarre ce serveur quand vous ouvrez une fenêtre dessus et l’arrête quand vous fermez la dernière. Aucun service en arrière-plan n’est nécessaire. Pour l’utiliser plutôt depuis un navigateur de cet ordinateur, installez-le comme service : `scripts/install.sh --service` au lieu de `scripts/install.sh` ci-dessous, puis ouvrez `http://127.0.0.1:9328`.

### Avec un agent de programmation (recommandé)

Ouvrez Claude Code, Codex ou un autre agent de programmation dans un terminal de cet ordinateur et collez ce prompt (il est aussi dans **Installer un serveur → Sur cet ordinateur** de l’app, avec **Copier le prompt**) :

```text
Install a WebAiTeX server on this computer for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on this computer). When you're done, tell me what to enter in the app.
```

L’agent installe tout et vous dit quoi saisir dans l’app.

### À la main

Node.js doit être au moins la version du `package.json` de WebAiTeX (`engines`) et être trouvé par un nouveau shell de connexion : l’app démarre le serveur avec le `PATH` de votre shell de connexion.

En option partout : les CLI d’IA [Claude Code](https://docs.anthropic.com/en/docs/claude-code), [Codex](https://github.com/openai/codex) et [Antigravity](https://antigravity.google/) (`curl -fsSL https://antigravity.google/cli/install.sh | bash`), connectées une fois dans un terminal.

Une conversation Codex ne peut être utilisée que dans un seul programme à la fois : tant que ChatGPT, ou Codex dans un terminal, l’a ouverte, elle ne peut pas être utilisée dans WebAiTeX, et inversement. Quittez d’abord complètement l’autre programme (⌘Q sur un Mac ; fermer sa fenêtre ne suffit pas).

<a id="this-computer-macos"></a>
#### macOS

Prérequis : les outils en ligne de commande (`xcode-select --install`), [Node.js](https://nodejs.org/) (par exemple `brew install node`) et TeX ([MacTeX](https://tug.org/mactex/) ou [TinyTeX](https://yihui.org/tinytex/)).

Puis, dans un terminal :

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-windows"></a>
#### Windows (dans WSL 2)

Prérequis : WSL 2 avec Ubuntu comme distribution par défaut ; dedans, Git, Python 3, Node.js et TeX Live comme sous [Linux](#this-computer-linux).

D’abord, dans un PowerShell administrateur (redémarrez si on vous le demande, puis ouvrez **Ubuntu** depuis le menu Démarrer et créez votre utilisateur Linux) :

```powershell
wsl --install -d Ubuntu
```

Puis, dans WSL, installez le reste comme sous [Linux](#this-computer-linux) et lancez :

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

<a id="this-computer-linux"></a>
#### Linux

Prérequis : Git, Python 3, Node.js (une version LTS actuelle, par exemple avec [nvm](https://github.com/nvm-sh/nvm)), TeX Live avec `latexmk`, et en option bubblewrap.

Puis, dans un terminal :

```sh
git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh
```

### Dans l’app

**Ajouter un serveur → Cet ordinateur**. Cela remplit `http://127.0.0.1:9328`, active **Lancer ce serveur avec l’app** et utilise le dépôt `~/.local/share/webaitex`. Choisissez **Ajouter un serveur** : l’app démarre le serveur, vérifie qu’il fonctionne en mode local et ne l’enregistre qu’ensuite. Puis **Se connecter**. S’il manque quelque chose, l’app dit quoi et donne la commande qui le corrige.

<a id="vps"></a>
## 3. Un serveur sur un VPS

Sur un VPS, le serveur tourne comme service en arrière-plan, toujours actif, et vous vous connectez avec une clé d’accès ou un code à usage unique. Vous pouvez l’utiliser depuis l’app, n’importe quel navigateur et votre téléphone. Seul le serveur est installé sur le VPS, pas l’app.

### Avec un agent de programmation (recommandé)

Connectez-vous au VPS par SSH, lancez-y un agent de programmation et collez ce prompt (il est aussi dans **Installer un serveur → Sur un autre ordinateur (un VPS)** de l’app) :

```text
Install a WebAiTeX server on my server for the WebAiTeX desktop app, following https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md (a server for the desktop app, on a VPS), including HTTPS for my domain and passkeys. When you're done, tell me the address to enter in the app and anything I have to do myself.
```

L’agent installe le serveur, le certificat HTTPS et les réglages des clés d’accès. Ce qu’il ne peut pas faire pour vous, comme créer l’enregistrement DNS chez le fournisseur de votre domaine, figure dans son rapport final.

<a id="vps-by-hand"></a>
### À la main

1. Installez les prérequis comme à [la section 2 (Linux)](#this-computer-linux), puis :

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

**L’app.** Chaque serveur exige une version exacte de l’app. Quand l’app ne correspond pas à un serveur, elle le signale pour ce serveur et propose **Télécharger** : le fichier de cette version pour votre ordinateur s’ouvre dans le navigateur ; remplacez l’app comme à la section 1 (vos réglages sont gardés). **Ouvrir la page de la version** a les mêmes fichiers. Pour un serveur lancé par l’app, l’avis donne aussi la commande de mise à jour de ce serveur (ci-dessous), avec **Copier les commandes de mise à jour** ; après l’avoir lancée, redémarrez le backend.

**Un serveur.** Dans son dépôt (sous Windows : dans WSL) :

```sh
cd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh
```

Ajoutez `--service` pour un serveur qui tourne comme service (un VPS) : il le reconstruit et le redémarre en gardant ses réglages. Vos dépôts, réglages, connexions et clés d’accès sont conservés.
