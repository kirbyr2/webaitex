// update36: what to install, in one table, wherever a first install starts:
// the top of every release's notes, README's Installation and each install
// guide. The notes are written by scripts/releasenotes.mjs, outside
// electron/, so a change of the notes doesn't change the desktop app.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  LANGS, DOCS, ANCHORS, BEGIN, END, docBlock, installIntro, desktopVersion, releaseNotes, serverSection, desktopSection, desktopUnchanged,
  INSTALL_HEADING, SERVER_HEADING, CHANGES_HEADING, DESKTOP_HEADING,
} from '../scripts/releasenotes.mjs';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const { PLATFORMS, fileName, HOWTO_EN, AGENT_PROMPT } = require('../electron/src/shared/releasefiles.js');
const VERSION = JSON.parse(read('electron/package.json')).version;
const SIX = PLATFORMS.map((p) => fileName(VERSION, p.key));

test('every download link in README and the seven guides names electron/package.json\'s version and one of the six files', () => {
  assert.equal(desktopVersion(), VERSION);
  for (const f of ['README.md', ...LANGS.map((l) => `docs/install/${l}.md`)]) {
    const links = [...read(f).matchAll(/https:\/\/github\.com\/kirbyr2\/webaitex\/releases\/download\/[^\s)]+/g)].map((m) => m[0]);
    assert.equal(links.length, 6, `${f}: six download links`);
    assert.deepEqual(links.map((u) => u.split('/').pop()).sort(), [...SIX].sort(), f);
    for (const u of links) assert.ok(u.startsWith(`https://github.com/kirbyr2/webaitex/releases/download/v${VERSION}/WebAiTeX-${VERSION}-`), `${f}: ${u}`);
    assert.doesNotMatch(read(f), /releases\/latest\/download\//, `${f}: never latest/download (server-only releases have no files)`);
  }
});

test('README and every guide carry the table as written (node scripts/releasenotes.mjs docs), its links to their own anchors', () => {
  for (const d of DOCS) {
    const text = read(d.file);
    assert.ok(text.includes(docBlock(d)), `${d.file} is out of date: run node scripts/releasenotes.mjs docs`);
    assert.equal(text.split(BEGIN).length, 2, d.file);
    // Each Install link and the agent line's sections lead to anchors the guide has.
    const guide = read(`docs/install/${d.lang}.md`);
    for (const a of Object.values(ANCHORS)) assert.ok(guide.includes(`<a id="${a}"></a>`), `${d.lang}: #${a}`);
    const block = text.slice(text.indexOf(BEGIN), text.indexOf(END));
    const targets = [...block.matchAll(/\]\(([^)]*#[\w-]+)\)/g)].map((m) => m[1]);
    assert.deepEqual(targets, Object.values(ANCHORS).map(d.guide), d.file);
  }
  // README: the table first under Installation; the platform table under Requirements is gone.
  const readme = read('README.md');
  assert.ok(readme.includes(`## Installation\n\n${BEGIN}\n`));
  const req = readme.slice(readme.indexOf('## Requirements'), readme.indexOf('## Installation'));
  assert.doesNotMatch(req, /\| Platform \|/);
  assert.match(req, /Node\.js 20 or newer/, 'the rest of Requirements stays');
  // Each guide: the table replaces the opening paragraph, before section 1.
  for (const lang of LANGS) {
    const g = read(`docs/install/${lang}.md`);
    assert.ok(g.indexOf(BEGIN) < g.indexOf('<a id="app"></a>'), lang);
    assert.ok(g.indexOf(END) < g.indexOf('## 1.'), lang);
  }
});

test('the table: only the server is required, by role (this computer, a VPS), then the optional desktop app\'s downloads', () => {
  const t = installIntro({ version: '9.8.7', guide: (a) => `G#${a}` });
  assert.match(t, /^Only the \*\*server\*\* is required: it builds your papers and runs the agents and the terminal\. The \*\*desktop app\*\* is optional: any browser, on a computer or a phone, can be used instead, with nothing to install\./);
  assert.ok(t.includes('**The server\'s computer needs Node.js, Git, Python 3 and TeX first; a coding agent with the prompt below installs them for you.**'));
  assert.doesNotMatch(t, /you install both/);
  const rows = t.split('\n').filter((l) => l.startsWith('|'));
  assert.equal(rows[0], '| Server | Used from | Install, and what it needs |');
  assert.equal(rows[2], '| **On this computer** | the desktop app on this computer, which starts and stops it, or a browser on this computer | [macOS](G#this-computer-macos) <sub>Node.js, Git, MacTeX</sub><br>[Windows (in WSL 2)](G#this-computer-windows) <sub>WSL 2, then Node.js, Git, Python 3, TeX Live in it</sub><br>[Linux](G#this-computer-linux) <sub>Node.js, Git, Python 3, TeX Live</sub> |');
  assert.match(rows[3], /^\| \*\*On a VPS\*\* \| any browser \(computer or phone\) and\/or the desktop app on your own computers; the VPS runs it as an always-on HTTPS service, with no app installed there \| \[Linux VPS\]\(G#vps-by-hand\) <sub>Node\.js, Git, Python 3, TeX Live<\/sub> \|$/);
  // The desktop app: macOS, Windows and Linux only, the six versioned files.
  assert.equal(rows[4], '| **Desktop app (optional)** | macOS | Windows | Linux |');
  const u = (k) => `https://github.com/kirbyr2/webaitex/releases/download/v9.8.7/${fileName('9.8.7', k)}`;
  assert.equal(rows[6], `| | [Apple Silicon](${u('mac-arm64')}) · [Intel](${u('mac-x64')}) | [x64](${u('win-x64')}) · [arm64](${u('win-arm64')}) | [x86_64](${u('linux-x86_64')}) · [aarch64](${u('linux-aarch64')}) |`);
  assert.equal(rows.length, 7);
  assert.match(t, /About This Mac.*System type.*uname -m/);
  assert.match(t, /A coding agent can install the server instead: the prompt is at the top of \[2\. A server on this computer\]\(G#this-computer\) and \[3\. A server on a VPS\]\(G#vps\)\./);
  // Every language has the same tables, translated: the same links in the same places.
  const shape = (s) => s.split('\n').filter((l) => l.startsWith('|')).map((l) => [...l.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1]));
  for (const lang of LANGS) {
    const x = installIntro({ lang, version: '9.8.7', guide: (a) => `G#${a}` });
    assert.deepEqual(shape(x), shape(t), lang);
    assert.equal((x.match(/\*\*[^*]+\*\*/g) || []).length, (t.match(/\*\*[^*]+\*\*/g) || []).length, `${lang}: the same bold words`);
    assert.match(x.split('\n\n')[1], /^\*\*.*Node\.js.*Git.*Python 3.*TeX.*\*\*$/, `${lang}: the bold sentence`);
  }
  // From the release notes: the English guide on GitHub.
  assert.match(installIntro({ version: '9.8.7' }), /\[macOS\]\(https:\/\/github\.com\/kirbyr2\/webaitex\/blob\/main\/docs\/install\/en\.md#this-computer-macos\)/);
});

test('the guides: section 1 says the desktop app is optional, section 2 how a browser on this computer uses the server, section 3 that the VPS has no app', () => {
  const en = read('docs/install/en.md');
  assert.match(en, /<a id="app"><\/a>\n## 1\. The desktop app \(optional\)\n\nThe desktop app is optional: every server also works in a browser/);
  assert.match(en, /To use it from a browser on this computer instead, install it as a service: `scripts\/install\.sh --service`/);
  assert.match(en, /Nothing but the server is installed on the VPS\./);
  for (const lang of LANGS) {
    const g = read(`docs/install/${lang}.md`);
    assert.match(g, /<a id="app"><\/a>\n## 1\. [^\n]+[（(][^)）]+[)）]\n/, `${lang}: (optional) in section 1's title`);
    const s2 = g.slice(g.indexOf('<a id="this-computer"></a>'), g.indexOf('<a id="this-computer"></a>') + 900);
    assert.ok(s2.includes('scripts/install.sh --service') && s2.includes('http://127.0.0.1:9328'), lang);
  }
});

test('each guide splits By hand by system, each with its anchor, prerequisites and the install command; section 3\'s By hand has its own', () => {
  const clone = 'git clone https://github.com/kirbyr2/webaitex.git ~/.local/share/webaitex && cd ~/.local/share/webaitex && scripts/install.sh';
  for (const lang of LANGS) {
    const g = read(`docs/install/${lang}.md`);
    const part = (a, b) => g.slice(g.indexOf(`<a id="${a}"></a>`), b ? g.indexOf(`<a id="${b}"></a>`) : undefined);
    const mac = part(ANCHORS.mac, ANCHORS.win);
    const win = part(ANCHORS.win, ANCHORS.linux);
    const linux = part(ANCHORS.linux, ANCHORS.vpsSection);
    assert.match(mac, /^<a id="this-computer-macos"><\/a>\n#### macOS\n/, lang);
    assert.match(mac, /xcode-select --install[\s\S]*```sh\n.*scripts\/install\.sh\n```/, lang);
    assert.match(win, /^<a id="this-computer-windows"><\/a>\n#### Windows/, lang);
    assert.ok(win.indexOf('wsl --install -d Ubuntu') < win.indexOf(clone), `${lang}: WSL first, then the same command inside it`);
    assert.match(linux, /^<a id="this-computer-linux"><\/a>\n#### Linux\n/, lang);
    assert.ok(linux.includes('nvm') && linux.includes(clone), lang);
    assert.match(g, /<a id="vps-by-hand"><\/a>\n### [^\n]+\n\n1\. [^\n]*\]\(#this-computer-linux\)[^\n]*\n\n\s+```sh\n.*scripts\/install\.sh --service/, lang);
    assert.equal(g.split(clone).length - 1, 4, `${lang}: the command under each system and for the VPS`);
  }
});

test('the release notes: the table at the top, then Update the server, What\'s new; the Desktop app section has the instructions without the links', () => {
  const notes = releaseNotes({ message: 'Release 9.9.9: things\n\nCo-Authored-By: x\n', mode: 'release', version: '9.8.7' });
  assert.ok(notes.startsWith(`${INSTALL_HEADING}\n\n${installIntro({ version: '9.8.7' })}`));
  const at = (s) => notes.indexOf(s);
  assert.ok(at('**The server\'s computer needs') < at('| **On this computer** |') && at('| **On a VPS** |') < at('| **Desktop app (optional)** |'));
  assert.ok(at('| **Desktop app (optional)** |') < at(SERVER_HEADING) && at(SERVER_HEADING) < at(CHANGES_HEADING) && at(CHANGES_HEADING) < at('Release 9.9.9: things'));
  assert.ok(notes.includes(serverSection()));
  assert.doesNotMatch(notes, /A first install/, 'the table replaces that line');
  assert.doesNotMatch(notes, /desktop app is unchanged/);
  assert.equal(SERVER_HEADING, '## Update the server');
  const srv = serverSection();
  assert.ok(srv.includes('```sh\ncd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh --service\n```'));
  assert.ok(srv.includes('```sh\ncd ~/.local/share/webaitex && git pull --ff-only && scripts/install.sh\n```'));
  assert.ok(srv.includes(`\`\`\`text\n${AGENT_PROMPT} (https://github.com/kirbyr2/webaitex/blob/main/INSTALL_AGENT.md#9-update)\n\`\`\``));
  assert.match(read('INSTALL_AGENT.md'), /^## 9\. Update$/m, 'the anchor #9-update');
  // A release that changes only the server: the same top, and the desktop version it needs (its links are that version's files).
  const skip = releaseNotes({ message: 'Release 9.9.9: x', mode: 'skip', version: '9.8.7' });
  assert.ok(skip.startsWith(`${INSTALL_HEADING}\n\n`));
  assert.ok(skip.includes('/releases/download/v9.8.7/WebAiTeX-9.8.7-mac-arm64.zip'));
  assert.ok(skip.trimEnd().endsWith(desktopUnchanged('9.8.7')));
  assert.equal(desktopUnchanged('9.8.7'), 'The desktop app is unchanged: this version needs desktop app [9.8.7](https://github.com/kirbyr2/webaitex/releases/tag/v9.8.7).');
  // Desktop app: what to do with each file, no links, no commands.
  const d = desktopSection();
  assert.ok(d.startsWith(`${DESKTOP_HEADING}\n`));
  assert.equal(DESKTOP_HEADING, '## Desktop app');
  for (const p of ['darwin', 'win32', 'linux']) assert.ok(d.includes(HOWTO_EN[p]), p);
  assert.match(d, /Open Anyway/);
  assert.match(d, /SmartScreen/);
  assert.doesNotMatch(d, /\]\(http|```/);
});

/** A step's run script from the workflow, run with gh and git stubbed. */
function runStep(name, { release = null, env = {} } = {}) {
  const wf = read('.github/workflows/desktop.yml');
  const step = wf.slice(wf.indexOf(`- name: ${name}`));
  const body = step.slice(step.indexOf('run: |') + 'run: |'.length).split('\n');
  const lines = [];
  for (const l of body.slice(1)) { if (l.trim() && !l.startsWith('          ')) break; lines.push(l.slice(10)); }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-notes-'));
  try {
    for (const f of ['scripts/releasenotes.mjs', 'electron/src/shared/releasefiles.js', 'electron/src/shared/identity.js', 'electron/package.json']) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.copyFileSync(path.join(ROOT, f), path.join(dir, f));
    }
    const log = path.join(dir, 'gh.log');
    if (release != null) fs.writeFileSync(path.join(dir, 'existing.md'), release);
    const stubs = [
      `gh() { echo "gh $*" >> "${log}"; case "$1 $2" in`,
      `  "release view") if [ ! -f "${dir}/existing.md" ]; then return 1; fi; if [ "$4" = "--json" ]; then cat "${dir}/existing.md"; fi ;;`,
      `  "release create"|"release edit") for a in "$@"; do if [ "$prev" = "--notes-file" ]; then cp "$a" "${dir}/notes.out"; fi; prev="$a"; done ;;`,
      'esac; }',
      'git() { printf \'Release 0.9.1: things\\n\\nCo-Authored-By: x\\n\'; }',
    ].join('\n');
    const r = spawnSync('bash', ['-c', `set -e\n${stubs}\n${lines.join('\n')}`], { cwd: dir, env: { ...process.env, ...env }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
    const notes = fs.existsSync(path.join(dir, 'notes.out')) ? fs.readFileSync(path.join(dir, 'notes.out'), 'utf8') : null;
    return { calls, notes };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

test('the workflow: every release page opens with the table (a server-only one names its desktop version); publish adds Desktop app once', { skip: process.platform === 'win32' }, () => {
  const wf = read('.github/workflows/desktop.yml');
  assert.doesNotMatch(wf, /serverNotesSection|releaseNotesSection|NOTES_HEADING/, 'no notes from electron/');
  const message = 'Release 0.9.1: things\n\nCo-Authored-By: x\n';
  const page = runStep('Create the GitHub Release', { env: { TAG: 'v0.9.1', MODE: 'release' } });
  assert.ok(page.calls.some((c) => c.startsWith('gh release create v0.9.1 --verify-tag --title WebAiTeX 0.9.1')));
  assert.equal(page.notes, releaseNotes({ message, mode: 'release' }));
  const skip = runStep('Create the GitHub Release', { env: { TAG: 'v0.9.1', MODE: 'skip' } });
  assert.equal(skip.notes, releaseNotes({ message, mode: 'skip' }));
  assert.ok(skip.notes.startsWith(INSTALL_HEADING) && skip.notes.includes(desktopUnchanged()));
  // publish: on a page made by release-page, Desktop app is added once, after the rest.
  const edited = runStep('Attach to the GitHub Release', { release: page.notes, env: { VERSION: '0.9.1' } });
  assert.ok(edited.calls.some((c) => c.startsWith('gh release edit v0.9.1 --notes-file')));
  assert.ok(edited.notes.startsWith(page.notes.trimEnd()));
  assert.ok(edited.notes.includes(desktopSection()));
  assert.ok(edited.notes.indexOf(CHANGES_HEADING) < edited.notes.indexOf(DESKTOP_HEADING));
  assert.ok(edited.calls.at(-1).startsWith('gh release upload v0.9.1 release/'));
  const again = runStep('Attach to the GitHub Release', { release: edited.notes, env: { VERSION: '0.9.1' } });
  assert.ok(!again.calls.some((c) => /gh release (edit|create)/.test(c)));
  // No release yet (kept for safety): the whole notes, Desktop app last.
  const created = runStep('Attach to the GitHub Release', { env: { VERSION: '0.9.1' } });
  assert.ok(created.notes.startsWith(INSTALL_HEADING));
  assert.ok(created.notes.includes(desktopSection()));
  assert.equal(created.notes.split(DESKTOP_HEADING).length, 2);
});
