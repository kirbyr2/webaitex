// Updating a CLI with one tap on a phone (update44 §4), with stand-ins for
// npm, the CLIs and the registry: it runs once on the server, goes on without
// the page, shows on other devices, and ends in the new version reloaded or in
// a reason with Retry. No way to the Terminal on a phone; where the update
// needs `sudo` or isn't recognized, the page says so and gives the command.
import './fixtures/pageaddress.mjs';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { startWorkbench, skip, sleep, ROOT } from './fixtures/workbench.mjs';

let wb = null; let registry = null; let dir = null; let versionFile = null; let plan = null; let runs = null;
const ACCOUNT = os.userInfo().username;
before(async () => {
  if (skip) return;
  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-onetap-')));
  versionFile = path.join(dir, 'version'); plan = path.join(dir, 'plan.sh'); runs = path.join(dir, 'runs.log');
  fs.writeFileSync(versionFile, '2.0.0');
  const cli = (file, version, fake) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "${version}"; exit 0; fi\nexec ${path.join(ROOT, 'test/fixtures', fake)} "$@"\n`, { mode: 0o755 }); return file; };
  const claude = cli(path.join(dir, 'lib/node_modules/@anthropic-ai/claude-code/cli.sh'), `$(cat ${versionFile}) (Claude Code)`, 'fake-claude.mjs');
  const codex = cli(path.join(dir, 'tools/codex'), 'codex-cli 2.0.0', 'fake-codex.mjs');
  const agy = cli(path.join(dir, 'system/agy'), '2.0.0', 'fake-agy.mjs');
  fs.chmodSync(path.dirname(agy), 0o555); // not the service account's to write: sudo
  // npm: what an update does is in plan.sh; each run is written down.
  fs.mkdirSync(path.join(dir, 'bin')); fs.writeFileSync(path.join(dir, 'bin/npm'), `#!/bin/sh\n[ "$1" = prefix ] && { echo /elsewhere; exit; }\necho "$*" >> ${runs}\n. ${plan}\n`, { mode: 0o755 });
  registry = http.createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ version: '2.1.0' })); });
  await new Promise((r) => registry.listen(0, '127.0.0.1', r));
  const at = `http://127.0.0.1:${registry.address().port}`;
  wb = await startWorkbench({ files: { 'a.md': '# A\n' }, config: { claudePath: claude, codexPath: codex, antigravityPath: agy }, env: { PATH: `${path.join(dir, 'bin')}:${process.env.PATH}`, WEBAITEX_NPM_REGISTRY: at, WEBAITEX_AGY_MANIFESTS: at, WEBAITEX_LATEST_CHECK: '0', WEBAITEX_CLI_UPDATE_TIMEOUT_MS: '6000', SHELL: '/bin/bash', PS1: '$ ' } });
  for (const target of ['claude', 'codex', 'antigravity']) await wb.post('/api/updates/check', { target });
});
after(async () => { if (wb) await wb.close(); if (registry) registry.close(); if (dir) { fs.chmodSync(path.join(dir, 'system'), 0o755); fs.rmSync(dir, { recursive: true, force: true }); } });
afterEach(async () => { if (wb) await wb.reset(); });

const SECTION = '#cli-version[data-agent=claude]';
const TAP = `${SECTION} [data-action=update-cli]`;
const count = () => (fs.existsSync(runs) ? fs.readFileSync(runs, 'utf8').trim().split('\n').filter(Boolean).length : 0);
const text = (page, sel) => page.eval(`(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || ''`);
const is = (page, state) => page.waitFor(`document.querySelector('${SECTION} .cli-version')?.dataset.cliState === '${state}'`, 12000);
async function begin(script) { fs.writeFileSync(versionFile, '2.0.0'); fs.rmSync(runs, { force: true }); fs.writeFileSync(plan, script); await wb.restart(); await wb.get('/api/updates/notices'); /* (they show once per start) */ }
/** An agent's settings page, on a phone or a computer. */
async function settings(page, agent = 'claude', phone = true) {
  if (phone) { await page.click('[data-action=open-drawer]'); await page.waitFor(`!!document.querySelector('.m-drawer [aria-label=Settings]')`); await page.eval(`document.querySelector('.m-drawer [aria-label=Settings]').click()`); } else await page.click('.act.settings');
  await page.waitFor(`!!document.querySelector('.settings-cat, .agent-signin')`);
  // (Settings opens where it was left: back to the list.)
  while (await page.eval(`!!document.querySelector('.agent-signin')`)) { await page.click('.settings-back'); await sleep(200); }
  if (!(await page.eval(`!!document.querySelector('.settings-cat[data-agent=${agent}]')`))) { await page.eval(`document.querySelector('.settings-cat[data-page=agents]').click()`); await page.waitFor(`!!document.querySelector('.settings-cat[data-agent=${agent}]')`); }
  await page.eval(`document.querySelector('.settings-cat[data-agent=${agent}]').click()`);
  await page.waitFor(`!!document.querySelector('#cli-version[data-agent=${agent}] .cli-version') && !!document.querySelector('.agent-signin .agent-status')`);
}

test('one tap: once however often it is pressed; it goes on while the phone is away and shows on the computer; then the new version is reloaded, a working conversation last', { skip, timeout: 120000 }, async () => {
  await begin(`echo fetching; sleep 3; printf 2.1.0 > ${versionFile}; echo changed 1 package`);
  const desk = await wb.open('a.md');
  await wb.claude(desk);
  wb.script({ blocks: [{ type: 'text', text: 'One.' }, { type: 'sleep', ms: 9000 }, { type: 'text', text: 'Two.' }] });
  await wb.ask(desk, 'work');
  await desk.waitFor(`document.querySelector('.agent-panel .messages').textContent.includes('One.')`);
  const line = await wb.tunnel();
  const phone = await wb.open('a.md', { phone: true, base: line.base });
  await settings(phone);
  await is(phone, 'update');
  assert.equal(await text(phone, TAP), 'Update to 2.1.0');
  assert.deepEqual(await phone.eval(`[...document.querySelectorAll('${SECTION} [data-cli-version]')].map((e) => e.textContent)`), ['2.0.0', '2.1.0']);
  if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/onetap.png`, await phone.screenshot());
  await phone.eval(`(() => { const b = document.querySelector('${TAP}'); b.click(); b.click(); b.click(); })()`);
  await is(phone, 'updating');
  assert.equal(await text(phone, TAP), 'Updating…');
  assert.equal(await phone.eval(`document.querySelector('${TAP}').disabled`), true);
  // Another request changes nothing: one runs, and a page can't name a command.
  await wb.post('/api/updates/run', { agent: 'claude', command: `touch ${dir}/mine` });
  line.cut();
  await settings(desk, 'claude', false);
  await is(desk, 'updating');
  assert.match(await text(desk, SECTION), /Updating to 2\.1\.0 on the server/);
  assert.equal(await desk.eval(`document.querySelectorAll('${SECTION} [data-action=update-in-terminal]').length`), 0);
  await is(desk, 'current');
  assert.match(await text(desk, SECTION), /Updated to 2\.1\.0/);
  line.mend();
  await is(phone, 'current');
  assert.equal(await phone.eval(`document.querySelector('${SECTION} [data-cli-version=installed]').textContent`), '2.1.0');
  assert.equal(count(), 1);
  assert.equal(fs.existsSync(path.join(dir, 'mine')), false);
  // The conversation at work finished its reply undisturbed.
  await wb.claude(desk);
  await desk.waitFor(`document.querySelector('.agent-panel .messages').textContent.includes('Two.')`, 15000);
  assert.deepEqual([...phone.errors, ...desk.errors], []);
});

test('one that fails: why, its output, the old version kept, and Retry; one that changes nothing; one that takes too long', { skip, timeout: 120000 }, async () => {
  await begin('printf "npm error code EACCES\\n\\033[31mnpm error\\033[0m no space\\n" >&2; exit 243');
  const phone = await wb.open('a.md', { phone: true });
  await settings(phone);
  await phone.click(TAP);
  await is(phone, 'failed');
  assert.match(await text(phone, '.cli-failed p'), /^The update failed\. The command ended with an error \(243\)\. Version 2\.0\.0 stays in use\.$/);
  assert.equal(await phone.eval(`document.querySelector('.cli-failed details').open`), false);
  await phone.click('.cli-failed summary');
  assert.match(await text(phone, '[data-update-output]'), /^\$ .*npm install -g .*@anthropic-ai\/claude-code@latest\nnpm error code EACCES\nnpm error no space$/);
  if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/onetap-failed.png`, await phone.screenshot());
  // Also there after coming back later.
  await phone.goto(wb.url('a.md')); await settings(phone); await is(phone, 'failed');
  assert.equal(await text(phone, TAP), 'Retry');
  fs.writeFileSync(plan, 'exit 0');
  await phone.click(TAP);
  await phone.waitFor(`(document.querySelector('.cli-failed p') || {}).textContent?.includes('version 2.0.0 is still installed')`, 12000);
  fs.writeFileSync(plan, `echo $$ > ${dir}/pid; sleep 60 & echo $! >> ${dir}/pid; wait`);
  await phone.click(TAP);
  await phone.waitFor(`(document.querySelector('.cli-failed p') || {}).textContent?.includes('was stopped')`, 15000);
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  assert.deepEqual(fs.readFileSync(path.join(dir, 'pid'), 'utf8').trim().split('\n').map((p) => alive(Number(p))), [false, false], 'nothing of it goes on');
  fs.writeFileSync(plan, `printf 2.1.0 > ${versionFile}`);
  await phone.click(TAP);
  await is(phone, 'current');
  assert.equal(await phone.eval(`!!document.querySelector('.cli-failed')`), false);
  assert.equal(count(), 4);
  assert.deepEqual(phone.errors, []);
});

test('a phone never leads to the Terminal; with sudo or an unknown installation there is no button, but why, the command and where to run it', { skip, timeout: 120000 }, async () => {
  await begin('exit 1');
  const phone = await wb.open('a.md', { phone: true });
  for (const agent of ['claude', 'codex', 'antigravity']) {
    await phone.goto(wb.url('a.md')); await settings(phone, agent);
    await phone.waitFor(`document.querySelector('#cli-version .cli-version')?.dataset.cliState === 'update'`);
    for (const [w, h] of [[390, 844], [844, 390]]) {
      await phone.screen(w, h); await sleep(250);
      const page = await phone.eval(`(() => { const root = document.querySelector('#cli-version').parentElement; return { text: root.textContent, buttons: [...root.querySelectorAll('.agent-signin button, #cli-version button')].map((b) => b.dataset.action) }; })()`);
      assert.doesNotMatch(page.text, /terminal/i, agent);
      assert.match(page.text, new RegExp(`Run it on the server as ${ACCOUNT}, the account WebAiTeX runs as\\.`));
      assert.deepEqual(page.buttons, ['copy-command', 'check-again', ...(agent === 'claude' ? ['update-cli'] : ['copy-command']), 'check-updates'], agent);
      const section = await text(phone, '#cli-version');
      if (agent === 'codex') assert.match(section, /does not recognize how Codex was installed.*npm install -g @openai\/codex@latest/);
      if (agent === 'antigravity') assert.match(section, /needs administrator rights.*sudo \S*agy update.*by an account that may use sudo/);
    }
    if (process.env.SHOTS) { await phone.screen(390, 844); await sleep(200); fs.writeFileSync(`${process.env.SHOTS}/onetap-${agent}.png`, await phone.screenshot()); }
  }
  for (const agent of ['codex', 'antigravity']) await assert.rejects(wb.post('/api/updates/run', { agent }), /cannot update this CLI|409/);
  await assert.rejects(wb.post('/api/updates/run', { agent: 'constructor' }), /Unknown agent|400/);
  assert.equal(count(), 0);
  assert.deepEqual(phone.errors, []);
});

test('on a computer: signing in is typed at the prompt and waits for Enter; a command with sudo is copied where the Terminal cannot use it', { skip, timeout: 120000 }, async () => {
  await begin('exit 1');
  const page = await wb.open('a.md');
  const screen = () => page.eval(`[...document.querySelectorAll('.terminal-host .xterm-rows > div')].map((d) => d.textContent.replace(/\\u00a0/g, ' ')).join('').trimEnd()`);
  await settings(page, 'claude', false);
  const command = await text(page, '.agent-signin code');
  assert.match(command, /claude-code\/cli\.sh auth login$/, 'this very program, which no shell would find by its name');
  await page.click('[data-action=sign-in-cli]');
  await wb.until(async () => (await screen()).endsWith(command), 10000, 'the command at the prompt');
  await sleep(800);
  assert.ok((await screen()).endsWith(command), 'and nothing after it');
  // A program running there: nothing typed, and a message.
  await page.key('u', 'KeyU', 85, 2); await page.press('sleep 20'); await page.key('Enter', 'Enter', 13); await sleep(400);
  await settings(page, 'claude', false);
  await page.click('[data-action=sign-in-cli]');
  await page.waitFor(`[...document.querySelectorAll('.toast')].some((e) => e.textContent.includes('A program is running in the Terminal'))`);
  assert.doesNotMatch(await screen(), /auth login$/);
  await page.key('c', 'KeyC', 67, 2);
  // sudo: the server runs with NoNewPrivileges (bin/webaitex.js), so Copy is the button.
  await settings(page, 'antigravity', false);
  await page.waitFor(`document.querySelector('#cli-version .cli-version')?.dataset.cliState === 'update'`);
  const { status } = await wb.get('/api/updates/cli', { agent: 'antigravity' });
  assert.equal(status.how.sudo, true);
  assert.equal(status.how.terminal, process.platform !== 'linux');
  if (!status.how.terminal) {
    assert.equal(await page.eval(`document.querySelectorAll('#cli-version [data-action=update-in-terminal]').length`), 0);
    assert.equal(await text(page, '#cli-version .btn.primary'), 'Copy');
    assert.match(await text(page, '#cli-version'), /Run it in another terminal there, by an account that may use sudo\./);
  }
  if (process.env.SHOTS) fs.writeFileSync(`${process.env.SHOTS}/sudo-copy.png`, await page.screenshot());
  assert.deepEqual(page.errors, []);
});
