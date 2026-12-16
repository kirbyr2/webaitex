#!/usr/bin/env node
// The release notes GitHub shows for every v tag (.github/workflows/desktop.yml),
// and the install table that opens them, README's Installation and each
// install guide (docs/install/<lang>.md).
//
// The notes, in this order:
//   the install opening and table (what to install: the desktop app and a server),
//   ## Update the server (both update commands and a prompt for a coding agent),
//   ## What's new (the release commit's message),
//   ## Desktop app (only in a release that builds it: what to do with each file),
//   or, in a release that doesn't, the line naming the desktop version it needs.
//
// The table's download links are the files of the desktop version this
// checkout requires (electron/package.json): `releases/latest/download/`
// can't be used, since a release that changes only the server has none.
//
// This lives outside electron/: the app ships electron/src/shared/releasefiles.js,
// and a change there would change the desktop version (and make everyone
// download the app again) for a change of the notes. The file names, URLs and
// per-platform texts are read from it, unchanged.
//
//   node scripts/releasenotes.mjs page <release|skip> <message file>   the notes the release-page job creates
//   node scripts/releasenotes.mjs desktop                              the Desktop app section (publish job)
//   node scripts/releasenotes.mjs desktop-heading                      its heading
//   node scripts/releasenotes.mjs docs                                 rewrite the table in README and the guides
// test/releasenotes.test.js checks the notes, the workflow and that the docs are up to date.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = require('../electron/src/shared/releasefiles.js');
const { REPO, PLATFORMS, downloadUrl, releasePage, serverUpdateCommand, AGENT_PROMPT, INSTALL_AGENT_UPDATE, HOWTO_EN } = files;

/** The desktop app version this checkout requires (and whose files the table links). */
export const desktopVersion = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'electron', 'package.json'), 'utf8')).version;

export const LANGS = ['en', 'zh', 'zh-Hant', 'ja', 'fr', 'de', 'ru'];
/** The install guide's anchors the Server cells and the agent line open. */
export const ANCHORS = { mac: 'this-computer-macos', win: 'this-computer-windows', linux: 'this-computer-linux', vps: 'vps-by-hand', thisComputer: 'this-computer', vpsSection: 'vps' };
const GUIDE_URL = (lang) => `https://github.com/${REPO}/blob/main/docs/install/${lang}.md`;

/** The opening and table, in each guide's language (the terms of the app's menus and of the guide). */
const TEXT = {
  en: {
    intro: [
      'Only the **server** is required: it builds your papers and runs the agents and the terminal. The **desktop app** is optional: any browser, on a computer or a phone, can be used instead, with nothing to install.',
      '**The server\'s computer needs Node.js, Git, Python 3 and TeX first; a coding agent with the prompt below installs them for you.**',
    ],
    head: ['Server', 'Used from', 'Install, and what it needs'],
    here: 'On this computer', hereUse: 'the desktop app on this computer, which starts and stops it, or a browser on this computer',
    vps: 'On a VPS', vpsUse: 'any browser (computer or phone) and/or the desktop app on your own computers; the VPS runs it as an always-on HTTPS service, with no app installed there',
    sys: { mac: 'macOS', win: 'Windows (in WSL 2)', linux: 'Linux', vps: 'Linux VPS' },
    needs: { mac: 'Node.js, Git, MacTeX', win: 'WSL 2, then Node.js, Git, Python 3, TeX Live in it', linux: 'Node.js, Git, Python 3, TeX Live' },
    app: 'Desktop app (optional)',
    which: 'Which one: on a Mac, **Apple menu → About This Mac** shows the chip (*Apple M…* is Apple Silicon); on Windows, **Settings → System → About → System type** says *x64-based processor* or *ARM-based processor*; on Linux, `uname -m` prints `x86_64` or `aarch64`.',
    agent: (s2, s3) => `A coding agent can install the server instead: the prompt is at the top of ${s2} and ${s3}.`,
    s2: '2. A server on this computer', s3: '3. A server on a VPS',
  },
  zh: {
    intro: [
      '只有**服务器**是必需的：它编译论文，并运行智能体和终端。**桌面应用**是可选的：任何浏览器（电脑或手机上）都可以代替它，无需安装。',
      '**服务器所在的电脑需要先装好 Node.js、Git、Python 3 和 TeX；把下面的提示交给编程智能体，它会替你安装。**',
    ],
    head: ['服务器', '从哪里使用', '安装及所需软件'],
    here: '本机上', hereUse: '本机上的桌面应用（由它启动和停止服务器），或本机上的浏览器',
    vps: 'VPS 上', vpsUse: '任何浏览器（电脑或手机）和/或你自己电脑上的桌面应用；VPS 上不装应用，服务器作为一直在线的 HTTPS 服务运行',
    sys: { mac: 'macOS', win: 'Windows（在 WSL 2 中）', linux: 'Linux', vps: 'Linux VPS' },
    needs: { mac: 'Node.js、Git、MacTeX', win: 'WSL 2，并在其中安装 Node.js、Git、Python 3、TeX Live', linux: 'Node.js、Git、Python 3、TeX Live' },
    app: '桌面应用（可选）',
    which: '选哪一个：Mac 上看 **Apple 菜单 → 关于本机** 中的芯片（Apple M… 即 Apple Silicon）；Windows 上看 **设置 → 系统 → 系统信息 → 系统类型**，显示“基于 x64 的处理器”或“基于 ARM 的处理器”；Linux 上运行 `uname -m`，输出 `x86_64` 或 `aarch64`。',
    agent: (s2, s3) => `也可以让编程智能体来安装服务器：提示在 ${s2} 和 ${s3} 的开头。`,
    s2: '2. 本机上的服务器', s3: '3. VPS 上的服务器',
  },
  'zh-Hant': {
    intro: [
      '只有**伺服器**是必需的：它編譯論文，並執行智慧代理和終端機。**桌面應用程式**是選用的：任何瀏覽器（電腦或手機上）都可以代替它，不需安裝。',
      '**伺服器所在的電腦需要先裝好 Node.js、Git、Python 3 和 TeX；把下面的提示交給程式設計代理，它會替你安裝。**',
    ],
    head: ['伺服器', '從哪裡使用', '安裝及所需軟體'],
    here: '這部電腦上', hereUse: '這部電腦上的桌面應用程式（由它啟動和停止伺服器），或這部電腦上的瀏覽器',
    vps: 'VPS 上', vpsUse: '任何瀏覽器（電腦或手機）和/或你自己電腦上的桌面應用程式；VPS 上不裝應用程式，伺服器作為一直在線的 HTTPS 服務執行',
    sys: { mac: 'macOS', win: 'Windows（在 WSL 2 中）', linux: 'Linux', vps: 'Linux VPS' },
    needs: { mac: 'Node.js、Git、MacTeX', win: 'WSL 2，並在其中安裝 Node.js、Git、Python 3、TeX Live', linux: 'Node.js、Git、Python 3、TeX Live' },
    app: '桌面應用程式（選用）',
    which: '選哪一個：Mac 上看 **Apple 選單 → 關於這台 Mac** 中的晶片（Apple M… 即 Apple Silicon）；Windows 上看 **設定 → 系統 → 關於 → 系統類型**，顯示「x64 型處理器」或「ARM 型處理器」；Linux 上執行 `uname -m`，輸出 `x86_64` 或 `aarch64`。',
    agent: (s2, s3) => `也可以讓程式設計代理來安裝伺服器：提示在 ${s2} 和 ${s3} 的開頭。`,
    s2: '2. 這部電腦上的伺服器', s3: '3. VPS 上的伺服器',
  },
  ja: {
    intro: [
      '必要なのは**サーバー**だけです。論文をビルドし、エージェントとターミナルを動かします。**デスクトップアプリ**は任意です。代わりに、コンピュータやスマートフォンのどのブラウザでも、何もインストールせずに使えます。',
      '**サーバーのコンピュータには、先に Node.js、Git、Python 3、TeX が必要です。下のプロンプトをコーディングエージェントに渡せば、それらもインストールしてくれます。**',
    ],
    head: ['サーバー', '使い方', 'インストールと必要なもの'],
    here: 'このコンピュータ', hereUse: 'このコンピュータのデスクトップアプリ（サーバーを起動・停止します）、またはこのコンピュータのブラウザ',
    vps: 'VPS', vpsUse: '任意のブラウザ（コンピュータやスマートフォン）や、自分のコンピュータのデスクトップアプリから。VPS にアプリは入れず、常時動く HTTPS サービスとして動かします',
    sys: { mac: 'macOS', win: 'Windows（WSL 2 の中）', linux: 'Linux', vps: 'Linux VPS' },
    needs: { mac: 'Node.js、Git、MacTeX', win: 'WSL 2、その中に Node.js、Git、Python 3、TeX Live', linux: 'Node.js、Git、Python 3、TeX Live' },
    app: 'デスクトップアプリ（任意）',
    which: 'どれを選ぶか：Mac では **Apple メニュー → この Mac について** にチップが表示されます（Apple M… なら Apple Silicon）。Windows では **設定 → システム → バージョン情報 → システムの種類** に「x64 ベース プロセッサ」または「ARM ベース プロセッサ」と表示されます。Linux では `uname -m` が `x86_64` または `aarch64` を出力します。',
    agent: (s2, s3) => `サーバーのインストールはコーディングエージェントに任せることもできます。プロンプトは ${s2} と ${s3} の冒頭にあります。`,
    s2: '2. このコンピュータのサーバー', s3: '3. VPS のサーバー',
  },
  fr: {
    intro: [
      'Seul le **serveur** est indispensable : il compile vos articles et fait tourner les agents et le terminal. L’**app de bureau** est facultative : n’importe quel navigateur, sur un ordinateur ou un téléphone, peut la remplacer, sans rien installer.',
      '**L’ordinateur du serveur a d’abord besoin de Node.js, Git, Python 3 et TeX ; un agent de programmation, avec le prompt ci-dessous, les installe pour vous.**',
    ],
    head: ['Serveur', 'Utilisé depuis', 'Installer, et ce qu’il faut'],
    here: 'Sur cet ordinateur', hereUse: 'l’app de bureau de cet ordinateur, qui le démarre et l’arrête, ou un navigateur de cet ordinateur',
    vps: 'Sur un VPS', vpsUse: 'n’importe quel navigateur (ordinateur ou téléphone) et/ou l’app de bureau de vos ordinateurs ; le VPS le fait tourner comme service HTTPS toujours actif, sans app installée',
    sys: { mac: 'macOS', win: 'Windows (dans WSL 2)', linux: 'Linux', vps: 'VPS Linux' },
    needs: { mac: 'Node.js, Git, MacTeX', win: 'WSL 2, puis Node.js, Git, Python 3, TeX Live dedans', linux: 'Node.js, Git, Python 3, TeX Live' },
    app: 'App de bureau (facultative)',
    which: 'Lequel choisir : sur un Mac, **menu Pomme → À propos de ce Mac** indique la puce (*Apple M…* : Apple Silicon) ; sous Windows, **Paramètres → Système → Informations système → Type du système** indique *processeur x64* ou *processeur ARM* ; sous Linux, `uname -m` affiche `x86_64` ou `aarch64`.',
    agent: (s2, s3) => `Un agent de programmation peut aussi installer le serveur : le prompt est en tête de ${s2} et de ${s3}.`,
    s2: '2. Un serveur sur cet ordinateur', s3: '3. Un serveur sur un VPS',
  },
  de: {
    intro: [
      'Nur der **Server** ist nötig: Er kompiliert Ihre Paper und führt die Agenten und das Terminal aus. Die **Desktop-App** ist optional: Jeder Browser, auf einem Computer oder Telefon, kann stattdessen verwendet werden, ohne etwas zu installieren.',
      '**Der Computer des Servers braucht zuerst Node.js, Git, Python 3 und TeX; ein Coding-Agent mit dem Prompt unten installiert sie für Sie.**',
    ],
    head: ['Server', 'Genutzt von', 'Installieren, und was er braucht'],
    here: 'Auf diesem Computer', hereUse: 'der Desktop-App auf diesem Computer, die ihn startet und beendet, oder einem Browser auf diesem Computer',
    vps: 'Auf einem VPS', vpsUse: 'jedem Browser (Computer oder Telefon) und/oder der Desktop-App auf Ihren Computern; der VPS betreibt ihn als stets laufenden HTTPS-Dienst, ohne App dort',
    sys: { mac: 'macOS', win: 'Windows (in WSL 2)', linux: 'Linux', vps: 'Linux-VPS' },
    needs: { mac: 'Node.js, Git, MacTeX', win: 'WSL 2, darin Node.js, Git, Python 3, TeX Live', linux: 'Node.js, Git, Python 3, TeX Live' },
    app: 'Desktop-App (optional)',
    which: 'Welche Datei: auf einem Mac zeigt **Apple-Menü → Über diesen Mac** den Chip (*Apple M…* ist Apple Silicon); unter Windows zeigt **Einstellungen → System → Info → Systemtyp** *x64-basierter Prozessor* oder *ARM-basierter Prozessor*; unter Linux gibt `uname -m` `x86_64` oder `aarch64` aus.',
    agent: (s2, s3) => `Den Server kann auch ein Coding-Agent installieren: Der Prompt steht am Anfang von ${s2} und ${s3}.`,
    s2: '2. Ein Server auf diesem Computer', s3: '3. Ein Server auf einem VPS',
  },
  ru: {
    intro: [
      'Обязателен только **сервер**: он собирает статьи и запускает агентов и терминал. **Настольное приложение** необязательно: вместо него подойдёт любой браузер на компьютере или телефоне, ничего устанавливать не нужно.',
      '**На компьютере сервера сначала нужны Node.js, Git, Python 3 и TeX; агент для программирования с запросом ниже установит их за вас.**',
    ],
    head: ['Сервер', 'Откуда пользоваться', 'Установка и что нужно'],
    here: 'На этом компьютере', hereUse: 'из настольного приложения на этом компьютере, которое запускает и останавливает его, или из браузера на этом компьютере',
    vps: 'На VPS', vpsUse: 'из любого браузера (компьютер или телефон) и/или из настольного приложения на ваших компьютерах; на VPS приложение не ставится, сервер работает как постоянная служба HTTPS',
    sys: { mac: 'macOS', win: 'Windows (в WSL 2)', linux: 'Linux', vps: 'Linux VPS' },
    needs: { mac: 'Node.js, Git, MacTeX', win: 'WSL 2, в ней Node.js, Git, Python 3, TeX Live', linux: 'Node.js, Git, Python 3, TeX Live' },
    app: 'Настольное приложение (необязательно)',
    which: 'Какой выбрать: на Mac **меню Apple → Об этом Mac** показывает чип (*Apple M…* — это Apple Silicon); в Windows **Параметры → Система → О системе → Тип системы** показывает *процессор x64* или *процессор на базе ARM*; в Linux `uname -m` выводит `x86_64` или `aarch64`.',
    agent: (s2, s3) => `Установить сервер может и агент для программирования: запрос — в начале разделов ${s2} и ${s3}.`,
    s2: '2. Сервер на этом компьютере', s3: '3. Сервер на VPS',
  },
};

/** The download links of a system's cell: architecture names linked to the files themselves. */
const ARCHS = { mac: [['Apple Silicon', 'mac-arm64'], ['Intel', 'mac-x64']], win: [['x64', 'win-x64'], ['arm64', 'win-arm64']], linux: [['x86_64', 'linux-x86_64'], ['aarch64', 'linux-aarch64']] };
for (const list of Object.values(ARCHS)) for (const [, key] of list) if (!PLATFORMS.some((p) => p.key === key)) throw new Error(`no build ${key}`);

/**
 * The opening and tables (Markdown, no heading): only the server is
 * required, by role (on this computer, on a VPS), then the optional desktop
 * app's downloads. lang: one of LANGS; version: the desktop version whose
 * files the app cells download; guide(anchor): the link to a section of the
 * install guide.
 */
export function installIntro({ lang = 'en', version = desktopVersion(), guide = (a) => `${GUIDE_URL(lang)}#${a}` } = {}) {
  const T = TEXT[lang];
  if (!T) throw new Error(`no language ${lang}`);
  const app = (sys) => ARCHS[sys].map(([label, key]) => `[${label}](${downloadUrl(version, key)})`).join(' · ');
  const install = (sys, anchor, needs) => `[${T.sys[sys]}](${guide(anchor)}) <sub>${needs}</sub>`;
  return [
    ...T.intro.flatMap((p) => [p, '']),
    `| ${T.head.join(' | ')} |`,
    '| --- | --- | --- |',
    `| **${T.here}** | ${T.hereUse} | ${install('mac', ANCHORS.mac, T.needs.mac)}<br>${install('win', ANCHORS.win, T.needs.win)}<br>${install('linux', ANCHORS.linux, T.needs.linux)} |`,
    `| **${T.vps}** | ${T.vpsUse} | ${install('vps', ANCHORS.vps, T.needs.linux)} |`,
    '',
    T.agent(`[${T.s2}](${guide(ANCHORS.thisComputer)})`, `[${T.s3}](${guide(ANCHORS.vpsSection)})`),
    '',
    `| **${T.app}** | macOS | Windows | Linux |`,
    '| --- | --- | --- | --- |',
    `| | ${app('mac')} | ${app('win')} | ${app('linux')} |`,
    '',
    T.which,
    '',
  ].join('\n');
}

// ---- The notes' sections

export const INSTALL_HEADING = '## Install WebAiTeX';
export const SERVER_HEADING = '## Update the server';
export const CHANGES_HEADING = '## What\'s new';
export const DESKTOP_HEADING = '## Desktop app';

/** Update the server: both update commands and a prompt for a coding agent. */
export function serverSection() {
  return [
    SERVER_HEADING, '',
    'A server installed as a service:', '', '```sh', serverUpdateCommand({ service: true }), '```', '',
    'A server the desktop app runs (This computer):', '', '```sh', serverUpdateCommand(), '```', '',
    'Or copy this prompt to a coding agent on the server:', '', '```text', `${AGENT_PROMPT} (${INSTALL_AGENT_UPDATE})`, '```', '',
  ].join('\n');
}

/** Desktop app (a release that builds it): what to do with each file; the links are in the table above. */
export function desktopSection() {
  return [
    DESKTOP_HEADING, '',
    'Download the file for your computer from the table at the top; nothing to type. Then:', '',
    `- **macOS:** ${HOWTO_EN.darwin}`,
    `- **Windows:** ${HOWTO_EN.win32}`,
    `- **Linux:** ${HOWTO_EN.linux}`,
    '',
  ].join('\n');
}

/** The line of a release that doesn't build the app. */
export const desktopUnchanged = (version = desktopVersion()) => `The desktop app is unchanged: this version needs desktop app [${version}](${releasePage(version)}).`;

/**
 * The notes the release-page job creates: the install table, Update the
 * server, What's new (the commit message), then the unchanged-app line when
 * mode is skip. A release that builds the app gets desktopSection from the
 * publish job, after its files are attached.
 */
export function releaseNotes({ message, mode, version = desktopVersion() }) {
  const out = [INSTALL_HEADING, '', installIntro({ version }), serverSection(), CHANGES_HEADING, '', message.trim(), ''];
  if (mode === 'skip') out.push('', desktopUnchanged(version), '');
  return out.join('\n');
}

// ---- README and the guides: the table between two markers, written by `docs`

export const BEGIN = '<!-- install-table: written by scripts/releasenotes.mjs docs -->';
export const END = '<!-- /install-table -->';
/** The docs that carry the table, with their language and links to the guide. */
export const DOCS = [
  { file: 'README.md', lang: 'en', guide: (a) => `docs/install/en.md#${a}` },
  ...LANGS.map((lang) => ({ file: `docs/install/${lang}.md`, lang, guide: (a) => `#${a}` })),
];
export const docBlock = (d, version = desktopVersion()) => `${BEGIN}\n${installIntro({ lang: d.lang, version, guide: d.guide })}${END}`;

/** A document with its table block replaced (it must have exactly one). */
export function withTable(text, d, version) {
  const i = text.indexOf(BEGIN);
  const j = text.indexOf(END);
  if (i < 0 || j < i || text.indexOf(BEGIN, i + 1) >= 0) throw new Error(`${d.file}: no single install-table block`);
  return text.slice(0, i) + docBlock(d, version) + text.slice(j + END.length);
}

function main(argv) {
  const [cmd, ...args] = argv;
  if (cmd === 'page') {
    const [mode, messageFile] = args;
    if (!['release', 'skip'].includes(mode) || !messageFile) throw new Error('usage: page <release|skip> <message file>');
    process.stdout.write(releaseNotes({ message: fs.readFileSync(messageFile, 'utf8'), mode }));
  } else if (cmd === 'desktop') {
    process.stdout.write(desktopSection());
  } else if (cmd === 'desktop-heading') {
    process.stdout.write(`${DESKTOP_HEADING}\n`);
  } else if (cmd === 'docs') {
    for (const d of DOCS) {
      const f = path.join(ROOT, d.file);
      const before = fs.readFileSync(f, 'utf8');
      const after = withTable(before, d);
      if (after !== before) { fs.writeFileSync(f, after); console.log(`updated ${d.file}`); }
    }
  } else {
    throw new Error('usage: releasenotes.mjs page <release|skip> <message file> | desktop | desktop-heading | docs');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exit(1); }
}
