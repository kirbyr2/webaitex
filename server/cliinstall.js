// How an agent's CLI was installed, told from where its executable really
// lives, and the commands for it: updating it that way, signing in with it,
// installing it. Each reaches the very program WebAiTeX uses, wherever it is
// run: the plain name where that leads to the same program (shells.js), else
// its full path, or the package manager it was installed with. They are shown
// and typed into the Terminal for the user; only the update has a run of its
// own (cliupdate.js, one tap on a phone).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG_DIR } from './config.js';
import { shq } from '../shared/shellquote.js';
import { envPlace, onWindowsDrive, terminalPlaces } from './shells.js';

/** An executable as the service finds it (its PATH), or null. */
export function findExecutable(name, env = process.env) {
  const ok = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } };
  if (name.includes('/')) return ok(name) ? path.resolve(name) : null;
  for (const dir of String(env.PATH || '').split(path.delimiter)) if (dir && !onWindowsDrive(dir) && ok(path.join(dir, name))) return path.join(dir, name);
  return null;
}

const upTo = (p, part) => { const i = p.indexOf(part); return i < 0 ? null : p.slice(0, i + part.length); };

/**
 * { method, root, writes } for an executable: found (its path in PATH) and
 * real (its links followed). root: where that package manager keeps it;
 * writes: the folders an update writes to. method null: not recognized.
 */
export function installMethod({ agent, found, real, pkg }) {
  // Homebrew first: a formula can hold a node_modules of its own.
  const brew = /^(.*)\/(Cellar|Caskroom)\/([^/]+)\//.exec(real);
  if (brew) return { method: 'homebrew', root: brew[1], cask: brew[2] === 'Caskroom', formula: brew[3], writes: [] };
  if (agent === 'antigravity') return { method: 'own', writes: [path.dirname(real)] };
  const either = (re) => [real, found].find((p) => re.test(p));
  if (either(/\/\.bun\//)) { const root = upTo(either(/\/\.bun\//), '/.bun'); return { method: 'bun', root, writes: [root] }; }
  // pnpm's commands are scripts, not links; its folder of them is its home, or bin in it.
  if (either(/\/\.?pnpm\//)) {
    const bin = path.dirname(found);
    return { method: 'pnpm', root: bin, home: path.basename(bin) === 'bin' ? path.dirname(bin) : bin, writes: [bin] };
  }
  if (agent === 'claude' && /\/(\.local\/share\/claude|\.claude\/(local|bin|downloads))\//.test(real)) return { method: 'official', writes: [path.dirname(real)] };
  const global = `/lib/node_modules/${pkg}/`;
  if (real.includes(global) && !/\/(\.volta|_npx)\//.test(real)) {
    const root = real.slice(0, real.indexOf(global)) || '/';
    const modules = path.join(root, 'lib/node_modules');
    return { method: 'npm', root, writes: [modules, path.dirname(path.join(modules, pkg)), path.join(root, 'bin')] };
  }
  return { method: null, writes: [] };
}

const writable = (dir) => { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return !fs.existsSync(dir); } };

/** The names sudo looks up: its own list of folders on Linux (Red Hat's leaves /usr/local out); on macOS it keeps the shell's. */
const SUDO_PATH = fs.existsSync('/etc/redhat-release') ? '/usr/sbin:/usr/bin:/sbin:/bin' : '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
const sudoPlaces = (places, platform) => (platform === 'darwin' ? places : [envPlace({ PATH: SUDO_PATH, HOME: '/root' }, (n) => findExecutable(n, { PATH: SUDO_PATH }))]);
const ownPlace = (env) => envPlace(env, (n) => findExecutable(n, env));

/** Whether sudo can work in the built-in Terminal: not on Linux where the service may not gain privileges. */
export function sudoInTerminal() {
  if (process.platform !== 'linux') return true;
  try { return !/^NoNewPrivs:\s*1/m.test(fs.readFileSync('/proc/self/status', 'utf8')); } catch { return true; }
}

const NAME = { claude: 'claude', codex: 'codex', antigravity: 'agy' };
/** The variable that says where a CLI keeps its sign-in and conversations. */
const HOME_VAR = { claude: 'CLAUDE_CONFIG_DIR', codex: 'CODEX_HOME' };
const every = async (places, f) => { for (const p of places) if (!p || !(await f(p))) return false; return true; };

/** The CLI as a command starts it: its plain name where that is the program the service uses, else its path; with the service's own folder for it where the shell doesn't have that. */
export async function cliProgram(agent, executable, { env = process.env, places = null } = {}) {
  places = places || await terminalPlaces();
  const found = findExecutable(executable, env);
  const word = !found ? executable : await every(places, (p) => p.leads(NAME[agent], found)) ? NAME[agent] : found;
  const v = HOME_VAR[agent];
  const mine = (v && env[v]) || '';
  const differs = v && places.some((p) => (p ? p.vars[v] !== mine : !!mine));
  return `${differs ? `env ${mine ? `${v}=${shq(mine)}` : `-u ${v}`} ` : ''}${shq(word)}`;
}

/** Another folder first in the PATH, for one command. */
const pathWith = (dirs) => `PATH=${[...new Set(dirs)].map(shq).join(':')}:"$PATH"`;

/**
 * The update command for the CLI the service uses: { command, method, sudo }.
 * sudo: where its folders are not the service account's to write; terminal:
 * whether the built-in Terminal can run it. places: where it will be run.
 */
export async function updateCommand(agent, cli, { executable, env = process.env, canWrite = writable, places = null, platform = process.platform } = {}) {
  places = places || await terminalPlaces();
  const own = async (at) => `${await cliProgram(agent, executable, { env, places: at })} update`;
  const found = findExecutable(executable, env);
  const as = (command, method, sudo = false) => ({ command: sudo ? `sudo ${command}` : command, method, sudo, terminal: !sudo || sudoInTerminal() });
  if (!found) return as(cli.own ? await own(places) : `npm install -g ${cli.pkg}@latest`, null);
  let real = found;
  try { real = fs.realpathSync(found); } catch { /* as found */ }
  const m = installMethod({ agent, found, real, pkg: cli.pkg });
  const sudo = m.writes.some((d) => !canWrite(d));
  if (sudo) places = sudoPlaces(places, platform);
  const tool = (name, ...dirs) => dirs.map((d) => findExecutable(path.join(d, name))).find(Boolean) || findExecutable(name, env) || name;
  switch (m.method) {
    case 'homebrew': { // (Homebrew refuses to run as root.)
      const brew = path.join(m.root, 'bin/brew');
      return as(`${await every(places, (p) => p.leads('brew', brew)) ? 'brew' : shq(brew)} upgrade ${m.cask ? '--cask ' : ''}${m.formula}`, m.method);
    }
    case 'bun': {
      const add = `add -g ${cli.pkg}@latest`;
      const same = !sudo && await every(places, (p) => p.has('bun') && (p.vars.BUN_INSTALL || path.join(os.homedir(), '.bun')) === m.root);
      return as(same ? `bun ${add}` : `env BUN_INSTALL=${shq(m.root)} ${shq(tool('bun', path.join(m.root, 'bin')))} ${add}`, m.method, sudo);
    }
    case 'pnpm': {
      const add = `pnpm add -g ${cli.pkg}@latest`;
      const same = !sudo && await every(places, async (p) => (await p.root('pnpm')) === m.root);
      return as(same ? add : `env PNPM_HOME=${shq(m.home)} ${pathWith([m.root, path.dirname(tool('pnpm', m.home, m.root)), path.dirname(tool('node'))].filter(path.isAbsolute))} ${add}`, m.method, sudo);
    }
    case 'npm': {
      const npm = tool('npm', path.join(m.root, 'bin'));
      const to = async (p) => { const r = await p.root('npm'); return !!r && path.resolve(r) === m.root; };
      if (await every(places, to)) return as(`npm install -g ${cli.pkg}@latest`, m.method, sudo);
      const add = `npm install -g --prefix ${shq(m.root)} ${cli.pkg}@latest`;
      if (!path.isAbsolute(npm) || await every(places, (p) => p.leads('npm', npm))) return as(add, m.method, sudo);
      return as(`env ${pathWith([path.dirname(npm)])} ${add}`, m.method, sudo);
    }
    case 'own': case 'official': return as(await own(places), m.method, sudo);
    default: return as(cli.own ? await own(places) : `npm install -g ${cli.pkg}@latest`, null);
  }
}

/** The same update for the server to run by itself, in its own environment and without a shell's startup files. */
export const ownUpdateCommand = (agent, cli, opts) => { const env = (opts && opts.env) || process.env; return updateCommand(agent, cli, { ...opts, places: [ownPlace(env)] }); };

const SIGN_IN = { claude: 'auth login', codex: 'login --device-auth', antigravity: 'login --no-browser' };
export const signInCommand = async (agent, executable, opts) => `${await cliProgram(agent, executable, opts)} ${SIGN_IN[agent]}`;

const INSTALLER = {
  claude: 'curl -fsSL https://claude.ai/install.sh | bash',
  antigravity: 'curl -fsSL https://antigravity.google/cli/install.sh | bash',
};
/** How to install a CLI that is missing: its official installer; Codex with npm, into the folder of the npm the service finds. */
export async function installCommand(agent, cli, { env = process.env, places = null, canWrite = writable, platform = process.platform } = {}) {
  if (INSTALLER[agent]) return { command: INSTALLER[agent], sudo: false, terminal: true };
  const root = await ownPlace(env).root('npm');
  const npm = findExecutable('npm', env);
  if (!root || !npm) return { command: `npm install -g ${cli.pkg}`, sudo: false, terminal: true };
  const sudo = [path.join(root, 'lib/node_modules'), path.join(root, 'bin')].some((d) => !canWrite(d) || (!fs.existsSync(d) && !canWrite(root)));
  places = places || await terminalPlaces();
  if (sudo) places = sudoPlaces(places, platform);
  const same = await every(places, async (p) => (await p.root('npm')) === root);
  const add = same ? `npm install -g ${cli.pkg}` : `npm install -g --prefix ${shq(root)} ${cli.pkg}`;
  const command = same || await every(places, (p) => p.leads('npm', npm)) ? add : `env ${pathWith([path.dirname(npm)])} ${add}`;
  return { command: sudo ? `sudo ${command}` : command, sudo, terminal: !sudo || sudoInTerminal() };
}

const LINK = path.join(os.homedir(), '.local/bin/webaitex'); // (scripts/install.sh)
const BIN = fileURLToPath(new URL('../bin/webaitex.js', import.meta.url));
let webaitex = null;
/** `webaitex` for another terminal of this account: its plain name where it is found, with this service's own configuration folder where it has one. */
export async function webaitexCommand({ configDir = CONFIG_DIR, places = null } = {}) {
  const there = (places || await terminalPlaces())[1];
  const v = (there && there.vars) || {};
  const theirs = v.WEBAITEX_CONFIG_DIR || path.join(v.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'webaitex');
  const program = there && there.has('webaitex') ? 'webaitex' : shq(fs.existsSync(LINK) ? LINK : BIN);
  const command = `${path.resolve(configDir) === path.resolve(theirs) ? '' : `env WEBAITEX_CONFIG_DIR=${shq(path.resolve(configDir))} `}${program}`;
  if (!places) webaitex = command;
  return command;
}
/** For another terminal: the account the service runs as, and its `webaitex` command (as last found out). */
export const terminalInfo = () => ({ account: os.userInfo().username, webaitex: webaitex || 'webaitex' });
