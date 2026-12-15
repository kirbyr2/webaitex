// Confine agent writes to the selected repository.
//
// Claude Code runs inside bubblewrap: the whole file system is mounted
// read-only, the repository and the CLI's own state directories are mounted
// writable, and /tmp is a private directory of the session (so WebAiTeX can
// preview files an agent writes there). bubblewrap also sets no_new_privs, so
// sudo cannot elevate. Codex cannot run inside bubblewrap here (its own Linux
// sandbox needs a fresh user namespace, which cannot be nested), so Codex is
// confined by its native workspace-write sandbox instead (see codex.js).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadConfig } from './config.js';

let bwrapOk = null;

export function bwrapAvailable() {
  if (bwrapOk !== null) return bwrapOk;
  const mode = loadConfig().sandbox;
  if (mode === 'off') { bwrapOk = false; return bwrapOk; }
  const r = spawnSync('bwrap', ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', '--tmpfs', '/tmp', '--', 'true'], { timeout: 10000 });
  bwrapOk = r.status === 0;
  return bwrapOk;
}

export function sandboxStatus() {
  return { claude: bwrapAvailable() ? 'bubblewrap' : 'none', codex: 'codex-native-workspace-write', antigravity: 'agy-native' };
}

/** Wrap a command so that it can only write to `repo` (plus CLI state dirs). */
export function wrapForRepo(cmd, args, repo, { stateDirs = [], tmpDir = null } = {}) {
  if (!bwrapAvailable()) return { cmd, args, sandboxed: false };
  const home = os.homedir();
  const b = ['--ro-bind', '/', '/', '--dev', '/dev', '--proc', '/proc', ...(tmpDir ? ['--bind', tmpDir, '/tmp'] : ['--tmpfs', '/tmp']), '--die-with-parent', '--new-session'];
  const writable = new Set([repo]);
  try { writable.add(fs.realpathSync(repo)); } catch { /* keep */ }
  for (const d of stateDirs) writable.add(d.startsWith('~') ? path.join(home, d.slice(1)) : d);
  for (const w of writable) b.push('--bind-try', w, w);
  b.push('--chdir', repo, '--');
  return { cmd: 'bwrap', args: [...b, cmd, ...args], sandboxed: true };
}

export const CLAUDE_STATE_DIRS = ['~/.claude', '~/.claude.json', '~/.claude.json.backup', '~/.cache', '~/.local/state', '~/.local/share/claude', '~/.config/claude', '~/.npm'];

const liveTempDirs = new Set();
const tempBase = () => path.join(os.tmpdir(), 'webaitex-agents');

/** A private temporary directory for one agent session (removed on close). */
export function sessionTempDir(agent) {
  const base = tempBase();
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  // The owner's pid is part of the name so that a later server can remove
  // directories left behind by one that crashed.
  const dir = fs.mkdtempSync(path.join(base, `${agent}-${process.pid}-`));
  liveTempDirs.add(dir);
  return dir;
}

/** Remove session directories whose server process no longer exists. */
export function sweepOrphanTempDirs() {
  let names = [];
  try { names = fs.readdirSync(tempBase()); } catch { return; }
  for (const name of names) {
    const m = /^(?:claude|codex|antigravity)-(\d+)-/.exec(name);
    if (!m || Number(m[1]) === process.pid) continue;
    try { process.kill(Number(m[1]), 0); continue; } catch (e) { if (e.code === 'EPERM') continue; }
    try { fs.rmSync(path.join(tempBase(), name), { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

export function releaseSessionTempDir(dir) {
  if (!dir) return;
  liveTempDirs.delete(dir);
  fs.rm(dir, { recursive: true, force: true }, () => {});
}

/** On shutdown: the process exits before asynchronous removals would finish. */
export function removeSessionTempDirsSync() {
  // An agent that is still exiting may write while the directory is removed.
  for (const dir of liveTempDirs) { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 40 }); } catch { /* swept at next start */ } }
  liveTempDirs.clear();
}
