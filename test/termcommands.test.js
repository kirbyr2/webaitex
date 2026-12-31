// The commands WebAiTeX offers for a terminal, really run with stand-ins
// (fixtures/clistands.mjs): each reaches the very program the service uses,
// in the built-in Terminal's shell and in another terminal, also where that
// shell finds another program first, and in every shell that is here
// (WEBAITEX_TEST_SHELLS: more of them, by path).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { shq } from '../shared/shellquote.js';
import { PKG, inShell, program, registry } from './fixtures/clistands.mjs';

// The account's home for this file: set before the server's modules read it.
const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'webaitex-term-')));
const HOME = path.join(tmp, "home of Mei's");
fs.mkdirSync(HOME);
process.env.HOME = HOME;
delete process.env.WEBAITEX_CONFIG_DIR; delete process.env.XDG_CONFIG_HOME; delete process.env.CODEX_HOME; delete process.env.CLAUDE_CONFIG_DIR;
const { terminalPlaces } = await import('../server/shells.js');
const { updateCommand, ownUpdateCommand, signInCommand, cliProgram, webaitexCommand, findExecutable, installCommand } = await import('../server/cliinstall.js');

const CLIS = { codex: { pkg: PKG.codex }, claude: { pkg: PKG.claude, own: 'claude update' }, antigravity: { own: 'agy update' } };
const NAME = { codex: 'codex', claude: 'claude', antigravity: 'agy' };
const real = (n) => { try { return execFileSync('/bin/sh', ['-c', `command -v ${n}`], { encoding: 'utf8' }).trim(); } catch { return null; } };
const BASE = '/usr/local/bin:/usr/bin:/bin';
const nodeDir = path.dirname(process.execPath);
const shells = [...new Set(['bash', 'zsh', 'fish'].map(real).filter(Boolean).concat((process.env.WEBAITEX_TEST_SHELLS || '').split(':').filter(Boolean)))];
const haveNpm = !!real('npm');

let reg = null; const log = path.join(tmp, 'calls.log');
before(async () => { reg = await registry(tmp); fs.writeFileSync(path.join(HOME, '.npmrc'), `registry=${reg.url}\naudit=false\nfund=false\nupdate-notifier=false\n`); });
after(() => { if (reg) reg.close(); try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* fish, where there is one, still writes its completions */ } });

/** The startup files of every shell: folders put first in the PATH, and variables. */
function startup({ first = [], set = {} } = {}) {
  const sh = [...first.map((d) => `export PATH=${shq(d)}:"$PATH"`), ...Object.entries(set).map(([k, v]) => `export ${k}=${shq(v)}`)].join('\n');
  for (const f of ['.bashrc', '.bash_profile', '.zshrc', '.profile']) fs.writeFileSync(path.join(HOME, f), `${sh}\n`);
  fs.mkdirSync(path.join(HOME, '.config/fish'), { recursive: true });
  fs.writeFileSync(path.join(HOME, '.config/fish/config.fish'), [...first.map((d) => `set -gx PATH ${shq(d)} $PATH`), ...Object.entries(set).map(([k, v]) => `set -gx ${k} ${shq(v)}`)].join('\n'));
}
/** The service's environment, and the two terminals a command is run in: [shell arguments, environment]. */
const service = (dirs, extra = {}) => ({ HOME, USER: 'mei', LANG: 'C.UTF-8', TERM: 'dumb', PATH: [...dirs, nodeDir, BASE].join(':'), ...extra });
const terminals = (env, shell) => [['-i'], ['-l', '-i']].map((args, i) => ({ name: `${path.basename(shell)}, ${i ? 'another terminal' : 'the Terminal'}`, args, env: i ? { HOME, USER: 'mei', LANG: 'C.UTF-8', TERM: 'dumb', PATH: `${BASE}:/usr/sbin:/sbin` } : env }));
/** What the names lead to in that shell, as the service (with this environment) asks it. */
async function placesIn(shell, env) {
  const was = { ...process.env };
  for (const k of Object.keys(process.env)) delete process.env[k];
  Object.assign(process.env, env, { SHELL: shell });
  try { return await terminalPlaces({ fresh: true }); } finally { for (const k of Object.keys(process.env)) delete process.env[k]; Object.assign(process.env, was); }
}
const version = async (file, env) => (await inShell('/bin/sh', [], `${shq(file)} --version`, env)).out.trim();
const calls = () => { const s = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''; fs.rmSync(log, { force: true }); return s.trim(); };

test('updating with the CLI’s own command and signing in reach the program the service uses, in every shell, also with another one first', { timeout: 120000 }, async () => {
  const mine = path.join(HOME, 'my tools/it’s "here" \\ $HOME/bin');
  const other = path.join(HOME, 'other/bin');
  for (const [agent, name] of Object.entries(NAME)) { program(path.join(mine, name), { log, vars: ['CODEX_HOME', 'CLAUDE_CONFIG_DIR'] }); program(path.join(other, name), { log }); }
  for (const shell of shells) {
    for (const [label, first, plain] of [['only that one', [mine], true], ['another one first', [mine, other], false], ['none', [], false]]) {
      startup({ first });
      const env = service([mine]);
      const places = await placesIn(shell, env);
      assert.ok(places[0] && places[1], `${shell} answers`);
      for (const agent of ['claude', 'antigravity', 'codex']) {
        const file = path.join(mine, NAME[agent]);
        const opts = { executable: NAME[agent], env, places };
        const signIn = await signInCommand(agent, NAME[agent], opts);
        const program_ = await cliProgram(agent, NAME[agent], opts);
        assert.equal(program_ === NAME[agent], plain, `${label}: ${program_}`);
        const update = agent === 'codex' ? null : (await updateCommand(agent, CLIS[agent], opts)).command;
        for (const term of terminals(env, shell)) {
          calls();
          const r = await inShell(shell, term.args, signIn, term.env);
          const got = calls();
          assert.ok(got.startsWith(`${file} ${{ claude: 'auth login', codex: 'login --device-auth', antigravity: 'login --no-browser' }[agent]}`), `${term.name}, ${label}: ${signIn}\n${got}\n${r.out}`);
          if (!update) continue;
          fs.writeFileSync(`${file}.version`, '2.0.0');
          const u = await inShell(shell, term.args, update, term.env);
          assert.equal(await version(file, env), '2.1.0', `${term.name}, ${label}: ${update}\n${u.out}`);
          assert.equal(await version(path.join(other, NAME[agent]), env), '2.0.0', 'the other one is left alone');
        }
      }
    }
  }
});

test('a CLI path of its own in Settings, and the service’s own folder for the CLI’s sign-in', async () => {
  const shell = shells[0];
  const file = program(path.join(HOME, 'own path', 'codex-nightly'), { log, vars: ['CODEX_HOME'] });
  program(path.join(HOME, 'plain/codex'), { log, vars: ['CODEX_HOME'] });
  startup({ first: [path.join(HOME, 'plain')] });
  let env = service([path.join(HOME, 'plain')], { CODEX_HOME: path.join(HOME, 'codex of the service') });
  let places = await placesIn(shell, env);
  for (const [executable, runs] of [[file, file], ['codex', path.join(HOME, 'plain/codex')]]) {
    const command = await signInCommand('codex', executable, { env, places });
    for (const term of terminals(env, shell)) {
      calls(); await inShell(shell, term.args, command, term.env);
      assert.equal(calls(), `${runs} login --device-auth CODEX_HOME=${env.CODEX_HOME}`, `${term.name}: ${command}`);
    }
  }
  // The other way round: only the shell has one.
  startup({ first: [path.join(HOME, 'plain')], set: { CODEX_HOME: '/elsewhere' } });
  env = service([path.join(HOME, 'plain')]);
  places = await placesIn(shell, env);
  const command = await signInCommand('codex', 'codex', { env, places });
  assert.equal(command, 'env -u CODEX_HOME codex login --device-auth');
  for (const term of terminals(env, shell)) { calls(); await inShell(shell, term.args, command, term.env); assert.equal(calls(), `${path.join(HOME, 'plain/codex')} login --device-auth CODEX_HOME=`); }
});

test('npm: the update goes into the folder of the CLI the service uses, whichever npm the shell finds; the same from the server itself', { skip: !haveNpm && 'no npm', timeout: 180000 }, async () => {
  const shell = shells[0];
  const root = path.join(HOME, '.nvm/versions/node/v24 (mine)');
  const env = service([path.join(root, 'bin')]);
  startup();
  const old = async () => { const r = await inShell('/bin/sh', [], `npm install -g --prefix ${shq(root)} ${PKG.codex}@2.0.0`, env); assert.equal(r.code, 0, r.out); };
  await old();
  const file = findExecutable('codex', env);
  assert.equal(file, path.join(root, 'bin/codex'));
  assert.equal(await version(file, env), '2.0.0');
  // (a stand-in for another npm that the shell finds first: used, it fails the test)
  const wrong = path.join(HOME, 'wrong'); fs.mkdirSync(wrong, { recursive: true }); fs.writeFileSync(path.join(wrong, 'npm'), '#!/bin/sh\n[ "$1" = prefix ] && echo /nowhere && exit\necho the wrong npm; exit 9\n', { mode: 0o755 });
  for (const first of [[], [wrong]]) {
    startup({ first });
    const how = await updateCommand('codex', CLIS.codex, { executable: 'codex', env, places: await placesIn(shell, env) });
    assert.equal(how.method, 'npm'); assert.equal(how.sudo, false);
    assert.ok(how.command.includes(`--prefix ${shq(root)}`), how.command);
    for (const term of terminals(env, shell)) {
      await old();
      const r = await inShell(shell, term.args, how.command, term.env);
      assert.equal(await version(file, env), '2.1.0', `${term.name}: ${how.command}\n${r.out}`);
    }
  }
  await old();
  const own = await ownUpdateCommand('codex', CLIS.codex, { executable: 'codex', env });
  await inShell('/bin/sh', [], own.command, env);
  assert.equal(await version(file, env), '2.1.0', own.command);
  // The shell's own npm installs there by default: the short command.
  fs.appendFileSync(path.join(HOME, '.npmrc'), `prefix=${root}\n`);
  startup({ first: [path.join(root, 'bin')] });
  try {
    const how = await updateCommand('codex', CLIS.codex, { executable: 'codex', env, places: await placesIn(shell, env) });
    assert.equal(how.command, `npm install -g ${PKG.codex}@latest`);
    const install = await installCommand('codex', CLIS.codex, { env, places: await placesIn(shell, env) });
    assert.equal(install.command, `npm install -g ${PKG.codex}`);
  } finally { fs.writeFileSync(path.join(HOME, '.npmrc'), fs.readFileSync(path.join(HOME, '.npmrc'), 'utf8').replace(/^prefix=.*\n/m, '')); }
});

test('webaitex: the plain name, with the service’s own configuration folder where it has one', async () => {
  const shell = shells[0];
  const bin = path.join(HOME, 'wbin'); program(path.join(bin, 'webaitex'), { log, vars: ['WEBAITEX_CONFIG_DIR'] });
  startup({ first: [bin] });
  const env = service([]);
  const places = await placesIn(shell, env);
  assert.equal(await webaitexCommand({ configDir: path.join(HOME, '.config/webaitex'), places }), 'webaitex');
  const own = path.join(HOME, 'my “conf” dir');
  const command = await webaitexCommand({ configDir: own, places });
  for (const sh of shells) {
    calls(); await inShell(sh, ['-l', '-i'], `${command} login 7K3M9R2DXP`, terminals(env, sh)[1].env);
    assert.equal(calls(), `${path.join(bin, 'webaitex')} login 7K3M9R2DXP WEBAITEX_CONFIG_DIR=${own}`, sh);
  }
  // Not found there: by its path.
  startup();
  const byPath = await webaitexCommand({ configDir: path.join(HOME, '.config/webaitex'), places: await placesIn(shell, env) });
  assert.match(byPath, /\/bin\/webaitex\.js'?$/);
  const r = await inShell(shell, ['-l', '-i'], `${byPath} --version`, { ...terminals(env, shell)[1].env, PATH: `${nodeDir}:${BASE}` });
  assert.match(r.out, /^\d+\.\d+\.\d+$/m);
});

test('resuming a conversation, undoing a setting and updating WebAiTeX, from folders and with values no shell may take apart', async () => {
  const require = createRequire(import.meta.url);
  const { serverUpdateCommand } = require('../electron/src/shared/releasefiles.js');
  const { checkCheckout } = require('../electron/src/shared/checkout.js');
  const odd = "it's \"my\" $papers & (more)\\x";
  const bin = path.join(HOME, 'obin');
  for (const n of ['webaitex', 'git', 'codex']) { fs.mkdirSync(bin, { recursive: true }); fs.writeFileSync(path.join(bin, n), `#!/bin/sh\nprintf '%s|' ${n} "$PWD" "$@" >> ${shq(log)}\nprintf '\\n' >> ${shq(log)}\n`, { mode: 0o755 }); }
  const project = path.join(HOME, odd); fs.mkdirSync(path.join(project, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(project, 'scripts/install.sh'), `#!/bin/sh\nprintf '%s|' install "$PWD" "$@" >> ${shq(log)}\n`, { mode: 0o755 });
  startup({ first: [bin] });
  const passkey = JSON.stringify({ rpId: 'latex.example.org', origins: ["https://it's.example"] });
  for (const shell of shells) {
    const run = async (command) => { calls(); const r = await inShell(shell, ['-l', '-i'], command, terminals(service([bin]), shell)[1].env, HOME); return calls() || r.out; };
    assert.equal(await run(`cd ${shq(project)} && codex resume ${shq('0199-ab')}`), `codex|${project}|resume|0199-ab|`, shell);
    assert.equal(await run(`webaitex config set passkey ${shq(passkey)}`), `webaitex|${HOME}|config|set|passkey|${passkey}|`, shell);
    for (const dir of [project, `~/${odd}`]) assert.equal(await run(serverUpdateCommand({ service: true, dir })), `git|${project}|pull|--ff-only|\ninstall|${project}|--service|`, `${shell}: ${dir}`);
    assert.equal(await run(checkCheckout(`~/${odd}`, { exists: (p) => p.endsWith('bin/webaitex.js') }).command), `install|${project}|`, shell);
  }
});

test('typed at the prompt of the built-in Terminal in every shell: not run before Enter, and not while a program runs', { skip: !real('python3') && 'no python3', timeout: 120000 }, async () => {
  const { attachTerminal } = await import('../server/terminal.js');
  const until = async (f, what) => { for (let i = 0; i < 150; i += 1) { if (f()) return; await new Promise((r) => setTimeout(r, 100)); } assert.fail(what()); };
  startup();
  for (const shell of shells) {
    const was = process.env.SHELL; process.env.SHELL = shell;
    const ws = Object.assign(new EventEmitter(), { readyState: 1, close() {} }); let out = ''; const typed = [];
    ws.send = (d, o) => { if (o && o.binary) out += d; else { const m = JSON.parse(d); if (m.type === 'typed') typed.push(m.ok); } };
    attachTerminal(ws, { cwd: HOME, rows: 24, cols: 200 }); process.env.SHELL = was;
    const say = (m) => ws.emit('message', JSON.stringify(m), false);
    const mark = path.join(HOME, 'ran');
    try {
      say({ type: 'type', text: `touch\r\n ${shq(mark)}`, id: 1 });
      await until(() => typed.length === 1 && out.includes('touch'), () => `${shell}: ${out}`);
      assert.equal(typed[0], true);
      await new Promise((r) => setTimeout(r, 700));
      assert.equal(fs.existsSync(mark), false, `${shell}: nothing runs by itself`);
      say({ type: 'input', data: '\r' });
      await until(() => fs.existsSync(mark), () => `${shell}: Enter runs it: ${out}`);
      say({ type: 'input', data: 'sleep 30\r' }); await new Promise((r) => setTimeout(r, 6000));
      say({ type: 'type', text: 'echo into-the-program', id: 2 });
      await until(() => typed.length === 2, () => shell);
      assert.equal(typed[1], false, shell);
      assert.ok(!out.includes('into-the-program'), shell);
    } finally { ws.emit('close'); fs.rmSync(mark, { force: true }); }
  }
});
