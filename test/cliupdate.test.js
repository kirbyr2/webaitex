// Agent CLI updates (update38 §18, update44 §4): the command that matches the
// installation, typed into the Terminal and never run there; on phones one tap
// that makes the server run it; and Reload. (termcommands.test.js really runs
// the commands themselves.)
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, q, ROOT } from './fixtures/workbench.mjs';
import { updateCommand } from '../server/cliinstall.js';

const CLIS = { codex: { pkg: '@openai/codex' }, claude: { pkg: '@anthropic-ai/claude-code', own: 'claude update' }, antigravity: { pkg: undefined, own: 'agy update' } };

test('the update command matches how the CLI was installed, found through the service\'s PATH and links', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-cli-'));
  let n = 0;
  /** An installation: the executable at `real`, a link (or a script of its own) to it at `bin`. */
  const how = async (agent, name, real, bin, { script = false, canWrite, there = true, platform = 'darwin' } = {}) => {
    const root = path.join(tmp, String(n++));
    const file = path.join(root, real); const link = path.join(root, bin);
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, '#!/bin/sh\n', { mode: 0o755 });
    if (link !== file) { fs.mkdirSync(path.dirname(link), { recursive: true }); if (script) fs.writeFileSync(link, '#!/bin/sh\n', { mode: 0o755 }); else fs.symlinkSync(file, link); }
    // The shells: where the plain names lead to the same programs, and where they don't.
    const m = /^(.*)\/lib\/node_modules\//.exec(file);
    const place = { has: () => there, leads: () => there, vars: { CODEX_HOME: process.env.CODEX_HOME || '', CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR || '', BUN_INSTALL: there && real.includes('.bun') ? path.join(root, 'home/me/.bun') : '' }, root: async (pm) => (!there ? '/elsewhere' : pm === 'npm' ? m && m[1] : path.dirname(link)) };
    const r = await updateCommand(agent, CLIS[agent], { executable: name, env: { PATH: `/nonexistent:${path.dirname(link)}`, CODEX_HOME: process.env.CODEX_HOME, CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR }, places: [place, place], platform, ...(canWrite ? { canWrite } : {}) });
    return [r.method, r.command.replaceAll(root, '')];
  };
  const npm = 'npm install -g @openai/codex@latest';
  try {
    const module = 'lib/node_modules/@openai/codex/bin/codex.js';
    assert.deepEqual(await how('codex', 'codex', `usr/${module}`, 'usr/bin/codex'), ['npm', npm]);
    assert.deepEqual(await how('codex', 'codex', `home/me/.nvm/versions/node/v24.1.0/${module}`, 'home/me/.nvm/versions/node/v24.1.0/bin/codex'), ['npm', npm]);
    assert.deepEqual(await how('codex', 'codex', `opt/homebrew/${module}`, 'opt/homebrew/bin/codex'), ['npm', npm], 'npm of a Homebrew Node');
    assert.deepEqual(await how('claude', 'claude', 'usr/lib/node_modules/@anthropic-ai/claude-code/cli.js', 'usr/bin/claude'), ['npm', 'npm install -g @anthropic-ai/claude-code@latest']);
    assert.deepEqual(await how('codex', 'codex', 'opt/homebrew/Cellar/codex/0.1.0/bin/codex', 'opt/homebrew/bin/codex'), ['homebrew', 'brew upgrade codex']);
    assert.deepEqual(await how('claude', 'claude', 'opt/homebrew/Caskroom/claude-code/2.0.0/claude', 'opt/homebrew/bin/claude'), ['homebrew', 'brew upgrade --cask claude-code']);
    assert.deepEqual(await how('codex', 'codex', 'home/me/.local/share/pnpm/global/5/node_modules/@openai/codex/bin/codex.js', 'home/me/.local/share/pnpm/codex', { script: true }), ['pnpm', 'pnpm add -g @openai/codex@latest']);
    assert.deepEqual(await how('codex', 'codex', 'home/me/.bun/install/global/node_modules/@openai/codex/bin/codex.js', 'home/me/.bun/bin/codex'), ['bun', 'bun add -g @openai/codex@latest']);
    assert.deepEqual(await how('claude', 'claude', 'home/me/.local/share/claude/versions/2.0.1', 'home/me/.local/bin/claude'), ['official', 'claude update']);
    assert.deepEqual(await how('antigravity', 'agy', 'home/me/.local/bin/agy', 'home/me/.local/bin/agy'), ['own', 'agy update']);
    // A folder the service account cannot write to; Homebrew never runs as root.
    const no = { canWrite: () => false };
    assert.deepEqual(await how('codex', 'codex', `usr/${module}`, 'usr/bin/codex', no), ['npm', `sudo ${npm}`]);
    assert.deepEqual(await how('codex', 'codex', 'opt/homebrew/Cellar/codex/0.1.0/bin/codex', 'opt/homebrew/bin/codex', no), ['homebrew', 'brew upgrade codex']);
    // The plain names lead elsewhere: the CLI's own path, or its package manager told where it is.
    const far = { there: false };
    assert.deepEqual(await how('codex', 'codex', `usr/${module}`, 'usr/bin/codex', far), ['npm', 'npm install -g --prefix /usr @openai/codex@latest']);
    assert.deepEqual(await how('claude', 'claude', 'opt/homebrew/Caskroom/claude-code/2.0.0/claude', 'opt/homebrew/bin/claude', far), ['homebrew', '/opt/homebrew/bin/brew upgrade --cask claude-code']);
    assert.deepEqual(await how('antigravity', 'agy', 'home/me/.local/bin/agy', 'home/me/.local/bin/agy', far), ['own', '/home/me/.local/bin/agy update']);
    assert.deepEqual(await how('codex', 'codex', 'home/me/.bun/install/global/node_modules/@openai/codex/bin/codex.js', 'home/me/.bun/bin/codex', far), ['bun', 'env BUN_INSTALL=/home/me/.bun bun add -g @openai/codex@latest']);
    // Not recognized: the default command (the section says so).
    assert.deepEqual(await how('codex', 'codex', 'opt/tools/codex', 'opt/tools/codex', no), [null, npm]);
    assert.deepEqual(await how('claude', 'claude', 'opt/tools/claude', 'opt/tools/claude'), [null, 'claude update']);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

test('nothing on the server runs an update command but the one tap, which makes its own', () => {
  const files = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]));
  const naming = files('server').filter((f) => /(claude|agy) update|npm install -g|pnpm add -g|bun add -g|brew upgrade/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepEqual(naming.sort(), ['server/agents/antigravity.js', 'server/cliinstall.js', 'server/updates.js'], 'the first only in what it says to the user');
  assert.doesNotMatch(fs.readFileSync(path.join(ROOT, 'server/cliinstall.js'), 'utf8'), /child_process/);
  const users = files('server').filter((f) => /startUpdate\(/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
  assert.deepEqual(users.sort(), ['server/cliupdate.js', 'server/server.js']);
  // No page can make the Terminal run something: it types, and Enter is the user's.
  const web = files('web').filter((f) => /\.jsx?$/.test(f)).map((f) => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
  assert.doesNotMatch(web, /terminalCommand: \{[^}]*run/);
  assert.equal(web.match(/terminalCommand: \{/g).length, 1, 'only typeInTerminal');
  assert.equal(fs.readFileSync(path.join(ROOT, 'server/updates.js'), 'utf8').match(/execFile\(/g).length, 1, 'only --version is run');
});

let wb = null; let registry = null; let versionFile = null; let dir = null;
before(async () => {
  if (skip) return;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-cliver-'));
  versionFile = path.join(dir, 'version');
  fs.writeFileSync(versionFile, '2.0.0');
  // Claude Code as npm installs it: its version from a file, else the fake.
  const cli = path.join(dir, 'lib/node_modules/@anthropic-ai/claude-code/cli.sh');
  fs.mkdirSync(path.dirname(cli), { recursive: true });
  fs.writeFileSync(cli, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "$(cat ${versionFile}) (Claude Code)"; exit 0; fi\nexec ${path.join(ROOT, 'test/fixtures/fake-claude.mjs')} "$@"\n`, { mode: 0o755 });
  registry = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ version: '2.1.0' })); });
  await new Promise((r) => registry.listen(0, '127.0.0.1', r));
  wb = await startWorkbench({ files: { 'a.md': '# A\n' }, config: { claudePath: cli }, env: { WEBAITEX_NPM_REGISTRY: `http://127.0.0.1:${registry.address().port}`, WEBAITEX_LATEST_CHECK: '0', SHELL: '/bin/bash', PS1: '$ ' } });
});
after(async () => { if (wb) await wb.close(); if (registry) registry.close(); if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
afterEach(async () => { if (wb) await wb.reset(); });

let CMD = ''; // (npm told where this one is: no shell's own npm installs there)
before(() => { CMD = `npm install -g --prefix ${dir} @anthropic-ai/claude-code@latest`; });
const SECTION = '#cli-version[data-agent=claude]';
const state = (page) => page.eval(`document.querySelector('${SECTION} .cli-version')?.dataset.cliState || null`);
const screenText = (page) => page.eval(`[...document.querySelectorAll('.terminal-host .xterm-rows > div')].map((d) => d.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n').replace(/\\n+$/, '')`);
const count = (s, x) => s.replace(/\n/g, '').split(x).length - 1;
async function openSection(page) {
  await page.click('.act.settings');
  await page.waitFor(`!!document.querySelector('.settings-cat, ${SECTION}')`);
  if (await page.eval(`!!document.querySelector('.settings-cat[data-page=agents]')`)) { await page.click('.settings-cat[data-page=agents]'); await page.waitFor(`!!document.querySelector('.settings-cat[data-agent=claude]')`); }
  if (!(await page.eval(`!!document.querySelector('${SECTION}')`))) await page.eval(`document.querySelector('.settings-cat[data-agent=claude]').click()`);
  // Complete, the sign-in above it too: that moves this section down when it comes.
  await page.waitFor(`!!document.querySelector('${SECTION} .cli-version') && !!document.querySelector('.agent-signin .agent-status')`);
}

test('from the notice and the model list to the section; the command typed once, not run; not while a program runs; Reload after an update', { skip }, async () => {
  await wb.post('/api/updates/check', { target: 'claude' });
  await wb.restart(); // (local mode owes the notices once per start)
  const page = await wb.open('a.md');
  // The notice names the agent and links; no command, no reload in it.
  await page.waitFor(`!!document.querySelector('[data-update-notices] [data-agent=claude]')`);
  const notice = await page.eval(`document.querySelector('[data-update-notices] [data-agent=claude]').textContent`);
  assert.equal(notice, 'Claude Code has an update.Go to settingsRemind me later');
  await page.click('[data-update-notices] [data-agent=claude] [data-action=open-cli-version]');
  await page.waitFor(`document.querySelector('${SECTION} .cli-version')?.dataset.cliState === 'update' && !document.querySelector('[data-update-notices]')`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${SECTION} [data-cli-version]')].map((e) => [e.dataset.cliVersion, e.textContent])`), [['installed', '2.0.0'], ['latest', '2.1.0']]);
  assert.equal(await page.eval(`document.querySelector('${SECTION} [data-update-command]').textContent`), CMD);
  if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/cli-version.png`, await page.screenshot());
  // The model list links there too.
  await wb.claude(page);
  await page.click('.agent-panel[data-agent=claude] .model-btn', { button: 'right' });
  await page.waitFor(`!!document.querySelector('.model-list-view [data-action=open-cli-version]')`);
  assert.equal(await page.eval(`document.querySelectorAll('.model-list-view .pop-title button').length`), 2, 'Back and CLI version');
  await page.click('.model-list-view [data-action=open-cli-version]');
  await page.waitFor(`document.querySelector('${SECTION} .cli-version')?.dataset.cliState === 'update' && !document.querySelector('.model-list-view')`);
  // Typed at the prompt, not run, once.
  await page.click(`${SECTION} [data-action=update-in-terminal]`);
  const typed = async () => count(await screenText(page), CMD);
  await wb.until(async () => await typed() === 1, 10000, 'the command at the prompt');
  await sleep(700);
  const text = await screenText(page);
  assert.ok(text.replace(/\n/g, '').endsWith(CMD), `the cursor at its end, nothing after it: ${JSON.stringify(text)}`);
  await openSection(page); await page.click('[data-activity=terminal]'); await sleep(600);
  assert.equal(await typed(), 1, 'not again on switching panels');
  // Editable: cleared, then a program in the foreground.
  await page.key('u', 'KeyU', 85, 2);
  await wb.until(async () => await typed() === 0, 5000, 'the line cleared');
  await page.press('sleep 30'); await page.key('Enter', 'Enter', 13);
  await sleep(500);
  await openSection(page);
  await page.click(`${SECTION} [data-action=update-in-terminal]`);
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('A program is running in the Terminal'))`);
  await sleep(400);
  assert.equal(await typed(), 0);
  // It still runs; ended, a click types again.
  await page.key('c', 'KeyC', 67, 2); await sleep(300);
  assert.match(await screenText(page), /\^C/);
  await openSection(page);
  await page.click(`${SECTION} [data-action=update-in-terminal]`);
  await wb.until(async () => await typed() === 1, 5000, 'typed after it ended');
  // Updated in an outside terminal: Reload is offered on return; a busy conversation goes on, then switches.
  await page.key('u', 'KeyU', 85, 2);
  wb.script({ blocks: [{ type: 'text', text: 'One.' }, { type: 'sleep', ms: 5000 }, { type: 'text', text: 'Two.' }] });
  await wb.ask(page, 'work');
  await page.waitFor(`document.querySelector('.agent-panel .messages').textContent.includes('One.')`);
  fs.writeFileSync(versionFile, '2.1.0');
  await openSection(page);
  await page.waitFor(`document.querySelector('${SECTION} .cli-version')?.dataset.cliState === 'reload'`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${SECTION} [data-cli-version]')].map((e) => [e.dataset.cliVersion, e.textContent])`), [['installed', '2.1.0'], ['running', '2.0.0'], ['latest', '2.1.0']]);
  await page.click(`${SECTION} [data-action=reload-cli]`);
  await page.waitFor(`document.querySelector('${SECTION} .cli-version')?.dataset.cliState === 'current'`);
  assert.match(await page.eval(`document.querySelector('${SECTION}').textContent`), /Up to date/);
  await wb.claude(page);
  await page.waitFor(`document.querySelector('.agent-panel .messages').textContent.includes('Two.')`, 10000);
  assert.deepEqual(page.errors, []);
});

test('a phone: no notice about the CLIs and no command; the versions with the update by one tap (clionetap.test.js), and Reload when it is due', { skip }, async () => {
  fs.writeFileSync(versionFile, '2.0.0');
  await wb.post('/api/updates/check', { target: 'claude' });
  await wb.restart();
  const page = await wb.open('a.md', { phone: true });
  await sleep(2500);
  assert.equal(await page.eval(`!!document.querySelector('[data-update-notices]')`), false);
  const section = async () => {
    await page.eval(`document.querySelector('[data-action=settings], [data-action=open-settings], [aria-label=Settings]')?.click()`);
  };
  await page.click('[data-action=open-drawer]');
  await page.waitFor(`!!document.querySelector('.m-drawer [aria-label=Settings]')`);
  await section();
  await page.waitFor(`document.querySelectorAll('.settings-cat').length > 0`);
  if (!(await page.eval(`!!document.querySelector('.settings-cat[data-agent=claude]')`))) await page.eval(`[...document.querySelectorAll('.settings-cat')].find((b) => /Agents/.test(b.textContent)).click()`);
  await page.waitFor(`!!document.querySelector('.settings-cat[data-agent=claude]')`);
  await page.eval(`document.querySelector('.settings-cat[data-agent=claude]').click()`);
  await page.waitFor(`document.querySelector('${SECTION} .cli-version')?.dataset.cliState === 'update'`);
  for (const [w, h] of [[390, 844], [844, 390]]) {
    await page.screen(w, h); await sleep(300);
    assert.equal(await page.eval(`document.querySelector('${SECTION}').textContent`), 'CLI versionInstalled 2.0.0Latest 2.1.0Update to 2.1.0 Check for updates now');
  }
  await page.screen(390, 844);
  fs.writeFileSync(versionFile, '2.1.0');
  await page.eval(`window.dispatchEvent(new Event('focus'))`);
  await page.waitFor(`!!document.querySelector('${SECTION} [data-action=reload-cli]')`);
  assert.deepEqual(await page.eval(`[...document.querySelectorAll('${SECTION} button')].map((b) => b.dataset.action)`), ['reload-cli', 'check-updates']);
  await page.click(`${SECTION} [data-action=reload-cli]`);
  await page.waitFor(`document.querySelector('${SECTION} .cli-version')?.dataset.cliState === 'current'`);
  assert.equal(await page.eval(`document.querySelector('${SECTION}').textContent`), 'CLI versionInstalled 2.1.0Latest 2.1.0 Check for updates nowUp to date');
});

/** Copies go to window.__copied; the clicks are real. */
const watchCopies = (page) => page.eval(`(() => { window.__copied = []; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (x) => { window.__copied.push(x); } } }); })()`);

test('Copy beside the update command: the whole command, "Copied" for a moment, nothing typed into the Terminal', { skip }, async () => {
  const page = await wb.open('a.md');
  await watchCopies(page);
  // Each CLI's own command, long and with sudo too, as it is shown (every answer has the present one, also one asked for earlier).
  await page.eval(`(() => { const real = window.fetch; window.fetch = async (u, o) => { const r = await real(u, o); if (!String(u).includes('/api/updates/cli')) return r; const v = await r.json(); v.status = { ...v.status, installed: '2.0.0', running: '2.0.0', latest: '2.1.0', update: true, reload: false, how: { method: 'npm', command: window.__command, sudo: window.__command.startsWith('sudo'), terminal: true } }; return new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } }); }; })()`);
  for (const command of [CMD, 'sudo npm install -g @openai/codex@latest', 'brew upgrade --cask antigravity-cli']) {
    await page.eval(`window.__command = ${q(command)}; window.dispatchEvent(new Event('focus'))`);
    await openSection(page);
    await page.eval(`window.dispatchEvent(new Event('focus'))`);
    await page.waitFor(`document.querySelector('${SECTION} [data-update-command]')?.textContent === ${q(command)}`);
    const box = await page.eval(`(() => { const c = document.querySelector('${SECTION} .copy-command').getBoundingClientRect(); const b = document.querySelector('${SECTION} [data-action=copy-command]').getBoundingClientRect(); return { right: c.right - b.right, inside: b.top >= c.top && b.bottom <= c.bottom }; })()`);
    assert.ok(box.right < 20 && box.inside, `at the right end of the command: ${JSON.stringify(box)}`);
    await page.eval(`window.__copied = []`);
    await page.click(`${SECTION} [data-action=copy-command]`);
    await page.waitFor(`document.querySelector('${SECTION} [data-action=copy-command]').textContent === 'Copied'`);
    assert.deepEqual(await page.eval('window.__copied'), [command]);
    await page.waitFor(`document.querySelector('${SECTION} [data-action=copy-command]').getAttribute('aria-label') === 'Copy the update command'`, 4000);
  }
  if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/cli-copy.png`, await page.screenshot());
  assert.match(await page.eval(`document.querySelector('${SECTION} .row-actions .primary').textContent`), /Update in Terminal/);
  await page.click('[data-activity=terminal]');
  await page.waitFor(`!!document.querySelector('.terminal-host .xterm-rows')`);
  await sleep(1000);
  assert.doesNotMatch(await screenText(page), /install|upgrade/);
  assert.deepEqual(page.errors, []);
});

test('the recovery commands of a setting that can lock you out: each with its Copy, the dialog stays and nothing is saved', { skip }, async () => {
  const configured = async () => { const { settings } = await wb.get('/api/settings'); return [settings.host, settings.port]; };
  const before = await configured();
  assert.ok(before[1], JSON.stringify(before));
  for (const phone of [false, true]) {
    const page = await wb.open('a.md', { phone });
    await watchCopies(page);
    if (phone) { await page.click('[data-action=open-drawer]'); await page.waitFor(`!!document.querySelector('.m-drawer [aria-label=Settings]')`); await page.eval(`document.querySelector('.m-drawer [aria-label=Settings]').click()`); } else await page.click('.act.settings');
    await page.waitFor(`!!document.querySelector('.settings-cat[data-page=login]')`);
    await page.eval(`document.querySelector('.settings-cat[data-page=login]').click()`);
    await page.waitFor(`!!document.querySelector('.listen-address input')`);
    // (The panel slides in on a phone, and the settings may still be loading: until both values are taken.)
    await page.waitFor(`(() => { const [h, p] = document.querySelectorAll('.listen-address input'); const save = [...document.querySelectorAll('.listen-address button')].find((b) => /Save/.test(b.textContent)); if (h.value === '::1' && p.value === '9555' && !save.disabled) { save.click(); return true; } const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }; set(h, '::1'); set(p, '9555'); return false; })()`);
    await page.waitFor(`document.querySelectorAll('.modal [data-undo-command]').length === 2`);
    const shown = await page.eval(`[...document.querySelectorAll('.modal [data-undo-command] code')].map((e) => e.textContent)`);
    assert.match(shown[0], /^env WEBAITEX_CONFIG_DIR=\S+ \S*webaitex(\.js)? config set host \S+$/);
    assert.match(shown[1], /^env WEBAITEX_CONFIG_DIR=\S+ \S*webaitex(\.js)? config set port \d+$/);
    for (const i of [1, 2]) await page.eval(`document.querySelectorAll('.modal [data-undo-command] [data-action=copy-command]')[${i - 1}].click()`);
    await sleep(150);
    assert.deepEqual(await page.eval('window.__copied'), shown);
    if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/recovery-copy${phone ? '-phone' : ''}.png`, await page.screenshot());
    assert.equal(await page.eval(`document.querySelectorAll('.modal [data-undo-command]').length`), 2, 'the dialog stays');
    assert.deepEqual(await configured(), before, 'nothing saved');
    await page.key('Escape', 'Escape', 27);
    await page.waitFor(`!document.querySelector('.modal')`);
    assert.deepEqual(await configured(), before);
  }
});
