// Stand-ins for who has a Codex conversation open (Linux): Codex's background
// service, which holds the lock files of several, and Codexes in terminals of
// their own (a pseudo-terminal each), which hold none.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const HOLD = 'import fcntl, sys, time\nfs = [open(f, "a") for f in sys.argv[1:] if f.endswith(".lock")]\nfor f in fs: fcntl.flock(f, fcntl.LOCK_EX)\ntime.sleep(600)\n';
const exe = (w, name) => { const f = path.join(w.tmp, 'codex-cli', name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, HOLD); return f; };
const wait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const locked = (f) => { const { ino } = fs.statSync(f); return fs.readFileSync('/proc/locks', 'utf8').split('\n').some((l) => l.includes(`:${ino} `)); };
export const lockFile = (w, id) => { const dir = path.join(w.tmp, 'codex-home', 'thread-writer-locks'); fs.mkdirSync(dir, { recursive: true }); return path.join(dir, `${id}.lock`); };

/** The background service (or another program: name) with these conversations open, at once: { pid, stop() }, which removes the lock files as Codex does. */
export function service(w, ids, { name = 'codex', args = ['app-server'] } = {}) {
  const files = ids.map((id) => lockFile(w, id));
  for (const f of files) fs.writeFileSync(f, '');
  const p = spawn('python3', [exe(w, name), ...args, ...files], { stdio: 'ignore' });
  if (process.platform === 'linux') for (let i = 0; i < 200 && !files.every(locked); i += 1) wait(25);
  return { pid: p.pid, stop() { p.kill('SIGKILL'); for (const f of files) fs.rmSync(f, { force: true }); } };
}

/** Codex in a terminal, started in a folder: { pid, ended (a promise), stop() }. */
export async function terminal(w, { cwd, args = [], itself = [] }) {
  const p = spawn('python3', ['-c', 'import os, pty, sys\npid, fd = pty.fork()\nif pid == 0: os.execvp("python3", ["python3", *sys.argv[1:]])\nprint(pid, flush=True)\nos.waitpid(pid, 0)\n', exe(w, 'codex'), ...args, ...itself.map((id) => lockFile(w, id))], { cwd, env: { ...process.env, CODEX_HOME: path.join(w.tmp, 'codex-home') }, stdio: ['ignore', 'pipe', 'inherit'] });
  const pid = Number(await new Promise((r) => p.stdout.once('data', (d) => r(String(d)))));
  return { pid, ended: new Promise((r) => p.once('exit', r)), stop() { try { process.kill(pid, 'SIGKILL'); } catch { /* ended */ } } };
}
