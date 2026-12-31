// Who has a Codex conversation open, for the notice of one that is in use
// (InUseNotice.jsx). Codex keeps one lock file per conversation under
// $CODEX_HOME/thread-writer-locks while a program uses it. A Codex in a
// terminal leaves its conversations to Codex's background service, which holds
// the locks of several at once: so besides the holder (Linux: /proc/locks) the
// Codexes running in terminals are listed, for the user to quit the right one.
// The background service is never named: ending it cuts all of them off.
// Nothing here ends a process.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';

const codexHome = (home, user) => path.resolve(home || path.join(user || os.homedir(), '.codex'));
const lockDir = () => path.join(codexHome(process.env.CODEX_HOME), 'thread-writer-locks');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

/** Lock files of a conversation (their names carry its id): path → inode. */
function lockFiles(threadId) {
  const out = new Map();
  let names = [];
  try { names = fs.readdirSync(lockDir()); } catch { return out; }
  for (const n of names) if (n.includes(threadId)) { const f = path.join(lockDir(), n); try { out.set(f, fs.statSync(f).ino); } catch { /* gone */ } }
  return out;
}

/** The processes that lock these inodes (Linux). */
function holders(inodes) {
  const pids = new Set();
  for (const line of read('/proc/locks').split('\n')) {
    const m = /^\d+:\s+(?!->)\S+\s+\S+\s+\S+\s+(\d+)\s+[0-9a-f]+:[0-9a-f]+:(\d+)\s/i.exec(line);
    if (m && inodes.has(Number(m[2]))) pids.add(Number(m[1]));
  }
  return [...pids];
}

const argvOf = (pid) => read(`/proc/${pid}/cmdline`).split('\0').filter(Boolean);
/** { ppid, tty: whether it has a terminal, start: ms } */
function statOf(pid) {
  const s = read(`/proc/${pid}/stat`); const f = s.slice(s.lastIndexOf(')') + 2).split(' ');
  if (f.length < 20) return null;
  const boot = Number((/^btime (\d+)$/m.exec(read('/proc/stat')) || [])[1]) || 0;
  return { ppid: Number(f[1]), tty: Number(f[4]) !== 0, start: (boot + Number(f[19]) / 100) * 1000 };
}
/** WebAiTeX's own Codex: a process this server started. */
function own(pid) {
  for (let p = pid, i = 0; p > 1 && i < 20; i += 1) { if (p === process.pid) return true; const s = statOf(p); if (!s) return false; p = s.ppid; }
  return false;
}
const isCodex = (argv) => argv.slice(0, 2).some((a) => /(^|\/)codex(\.js)?$/.test(a));
/** Codex's programs that serve others, not a person at a terminal. */
const SERVES = new Set(['app-server', 'exec-server', 'mcp-server', 'remote-control']);

/** Whether a process keeps its conversations where WebAiTeX's Codex does. */
function sameHome(pid) {
  const env = Object.fromEntries(read(`/proc/${pid}/environ`).split('\0').map((x) => { const i = x.indexOf('='); return [x.slice(0, i), x.slice(i + 1)]; }));
  return codexHome(env.CODEX_HOME, env.HOME) === codexHome(process.env.CODEX_HOME);
}

/** The Codexes in terminals under this account: { pid, start, cwd, here (in the conversation's folder) }, the likeliest first. */
function terminals(threadId, folder) {
  const uid = process.getuid();
  const found = new Map();
  for (const n of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(n)) continue;
    const pid = Number(n);
    try { if (fs.statSync(`/proc/${n}`).uid !== uid) continue; } catch { continue; }
    const argv = argvOf(pid);
    if (!isCodex(argv) || argv.some((a) => SERVES.has(a))) continue;
    const st = statOf(pid);
    if (!st || !st.tty || own(pid) || !sameHome(pid)) continue;
    let cwd = null;
    try { cwd = fs.readlinkSync(`/proc/${n}/cwd`); } catch { /* gone */ }
    found.set(pid, { pid, start: st.start, cwd, here: !!folder && !!cwd && (cwd === folder || cwd.startsWith(`${folder}/`)), named: argv.some((a) => a.includes(threadId)), ppid: st.ppid });
  }
  // One Codex that is two processes (npm's starter and the program): the program.
  for (const x of [...found.values()]) if (found.has(x.ppid)) found.delete(x.ppid);
  return [...found.values()].sort((a, b) => b.named - a.named || b.here - a.here || b.start - a.start).map(({ named, ppid, ...x }) => x);
}

const run = (cmd, args) => new Promise((resolve) => { execFile(cmd, args, { timeout: 5000 }, (e, out) => resolve(e && e.code !== 1 ? null : String(out || '').trim())); });

/**
 * { status, terminals }: 'free' (no program has the conversation open),
 * 'terminal' (a Codex in a terminal has it itself, the only one listed),
 * 'service' (a Codex that serves several: one of the terminals, if any runs)
 * or 'unknown'. folder: the conversation's.
 */
export async function lockHolder(threadId, folder = null) {
  if (!/^[\w-]{8,80}$/.test(threadId || '')) return { status: 'unknown', terminals: [] };
  const files = lockFiles(threadId);
  if (process.platform !== 'linux') {
    if (!files.size) return { status: 'free', terminals: [] };
    // (A file left behind by a program that is gone is open nowhere.)
    const pids = await run('lsof', ['-t', '--', ...files.keys()]);
    return { status: pids === '' ? 'free' : 'unknown', terminals: [] };
  }
  const pids = holders(new Set(files.values()));
  if (!pids.length) return { status: 'free', terminals: [] };
  let real = folder;
  try { real = folder && fs.realpathSync(folder); } catch { /* gone */ }
  const list = terminals(threadId, real);
  const itself = list.filter((x) => pids.includes(x.pid));
  if (itself.length) return { status: 'terminal', terminals: itself };
  const serves = pids.some((p) => !own(p) && isCodex(argvOf(p)));
  return { status: serves ? 'service' : 'unknown', terminals: list };
}
