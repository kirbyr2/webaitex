// How an agent's CLI was installed, told from where its executable really
// lives, and the command that updates it that way. The command is only shown
// and typed into the Terminal for the user; nothing here runs it.
import fs from 'node:fs';
import path from 'node:path';

/** An executable as the service finds it (its PATH), or null. */
export function findExecutable(name, env = process.env) {
  const ok = (f) => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } };
  if (name.includes('/')) return ok(name) ? path.resolve(name) : null;
  for (const dir of String(env.PATH || '').split(path.delimiter)) if (dir && ok(path.join(dir, name))) return path.join(dir, name);
  return null;
}

const upTo = (p, part) => { const i = p.indexOf(part); return i < 0 ? null : p.slice(0, i + part.length); };

/**
 * { method, command, folder } for an executable: found (its path in PATH) and
 * real (its links followed). folder: what an update writes to. method null:
 * not recognized. cli: { pkg, own } (its npm package, its own update command).
 */
export function installMethod({ agent, found, real, cli }) {
  // Homebrew first: a formula can hold a node_modules of its own.
  const brew = /^(.*\/(Cellar|Caskroom))\/([^/]+)\//.exec(real);
  if (brew) return { method: 'homebrew', command: `brew upgrade ${brew[2] === 'Caskroom' ? '--cask ' : ''}${brew[3]}`, folder: null };
  if (agent === 'antigravity') return { method: 'own', command: cli.own, folder: path.dirname(real) };
  const either = (re) => [real, found].find((p) => re.test(p));
  if (either(/\/\.bun\//)) return { method: 'bun', command: `bun add -g ${cli.pkg}@latest`, folder: upTo(either(/\/\.bun\//), '/.bun') };
  const pnpm = either(/\/\.?pnpm\//); // (its commands are scripts, not links)
  if (pnpm) return { method: 'pnpm', command: `pnpm add -g ${cli.pkg}@latest`, folder: pnpm === found ? path.dirname(found) : upTo(pnpm, pnpm.includes('/pnpm/') ? '/pnpm' : '/.pnpm') };
  if (agent === 'claude' && /\/(\.local\/share\/claude|\.claude\/(local|bin|downloads))\//.test(real)) return { method: 'official', command: 'claude update', folder: path.dirname(real) };
  const global = `/lib/node_modules/${cli.pkg}/`;
  if (real.includes(global) && !/\/(\.volta|_npx)\//.test(real)) return { method: 'npm', command: `npm install -g ${cli.pkg}@latest`, folder: real.slice(0, real.indexOf(global) + '/lib/node_modules'.length) };
  return { method: null, command: cli.own || `npm install -g ${cli.pkg}@latest`, folder: null };
}

const writable = (dir) => { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; } };

/** The update command for the CLI the service uses: { command, method }. sudo where its folder is not the service account's to write. */
export function updateCommand(agent, cli, { executable, env = process.env, canWrite = writable } = {}) {
  const found = findExecutable(executable, env);
  if (!found) return { command: cli.own || `npm install -g ${cli.pkg}@latest`, method: null };
  let real = found;
  try { real = fs.realpathSync(found); } catch { /* as found */ }
  const m = installMethod({ agent, found, real, cli });
  // (Homebrew refuses to run as root.)
  return { command: m.folder && !canWrite(m.folder) ? `sudo ${m.command}` : m.command, method: m.method };
}
