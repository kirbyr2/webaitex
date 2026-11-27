// Release a Codex conversation's writer lock held by an external Codex CLI
// process (Linux). Codex keeps one lock file per thread under
// $CODEX_HOME/thread-writer-locks; the holder is found through /proc/locks
// (the lock file's inode). Only a confirmed Codex CLI process that holds the
// lock of this conversation alone is offered, with the exact command
// WebAiTeX will run (SIGTERM: a normal exit request).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';

const codexHome = () => process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
const lockDir = () => path.join(codexHome(), 'thread-writer-locks');

/** Lock files of a thread (their names carry its id). */
function lockFiles(threadId) {
  let names = [];
  try { names = fs.readdirSync(lockDir()); } catch { return []; }
  return names.filter((n) => n.includes(threadId)).map((n) => path.join(lockDir(), n));
}

/** pid → inodes it locks, from /proc/locks. */
function procLocks() {
  const out = new Map();
  let text = '';
  try { text = fs.readFileSync('/proc/locks', 'utf8'); } catch { return out; }
  for (const line of text.split('\n')) {
    const m = /^\d+:\s+(?:->\s+)?\S+\s+\S+\s+\S+\s+(\d+)\s+([0-9a-f]+):([0-9a-f]+):(\d+)\s/i.exec(line);
    if (!m) continue;
    const pid = Number(m[1]);
    if (!out.has(pid)) out.set(pid, new Set());
    out.get(pid).add(Number(m[4]));
  }
  return out;
}

function cmdline(pid) {
  try { return fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean); } catch { return null; }
}

/** The tokens of an owner (so a confirmation cannot apply to a different owner). */
const tokenOf = (o) => crypto.createHash('sha256').update(`${o.pid}|${o.start}|${o.inode}|${o.threadId}`).digest('hex').slice(0, 24);

function startTime(pid) {
  try { return fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1].split(' ')[19]; } catch { return null; }
}

/**
 * The owner of a thread's writer lock:
 *   { status: 'free' } | { status: 'unavailable', reason } |
 *   { status: 'owned', pid, command, processCommand, token }
 * `ownPids`: processes of WebAiTeX itself (its Codex app server), never offered.
 */
export function lockOwner(threadId, ownPids = []) {
  if (process.platform !== 'linux') return { status: 'unavailable', reason: 'Releasing a session is available on Linux only.' };
  if (!/^[\w-]{8,80}$/.test(threadId || '')) return { status: 'unavailable', reason: 'Unknown conversation.' };
  const files = lockFiles(threadId);
  if (!files.length) return { status: 'free' };
  const inodes = new Map();
  for (const f of files) { try { inodes.set(fs.statSync(f).ino, f); } catch { /* gone */ } }
  const locks = procLocks();
  const holders = [...locks.entries()].filter(([, set]) => [...set].some((i) => inodes.has(i)));
  if (!holders.length) return { status: 'free' };
  if (holders.length > 1) return { status: 'unavailable', reason: 'Several processes hold this lock; WebAiTeX cannot tell which one to stop.' };
  const [pid, held] = holders[0];
  if (ownPids.includes(pid)) return { status: 'unavailable', reason: 'WebAiTeX’s own Codex app server holds this conversation. Stop the running reply instead.' };
  const argv = cmdline(pid);
  if (!argv) return { status: 'unavailable', reason: 'The lock owner could not be inspected.' };
  const isCodex = argv.some((a) => /(^|\/)codex(\.js)?$/.test(a) || /@openai\/codex/.test(a));
  if (!isCodex) return { status: 'unavailable', reason: `The lock is held by a process that is not a Codex CLI (${argv[0]}).` };
  // Dedicated to this conversation: it holds no other thread's writer lock.
  let allThreadInodes = new Set();
  try { for (const n of fs.readdirSync(lockDir())) { try { allThreadInodes.add(fs.statSync(path.join(lockDir(), n)).ino); } catch { /* gone */ } } } catch { /* none */ }
  const others = [...held].filter((i) => allThreadInodes.has(i) && !inodes.has(i));
  if (others.length) return { status: 'unavailable', reason: 'This Codex process also serves other conversations; stopping it would interrupt them.' };
  if (argv.some((a) => a === 'app-server')) return { status: 'unavailable', reason: 'The lock is held by a Codex app server, which can serve several conversations.' };
  const inode = [...held].find((i) => inodes.has(i));
  const owner = { pid, start: startTime(pid), inode, threadId };
  return { status: 'owned', pid, command: `kill -TERM ${pid}`, processCommand: argv.join(' '), token: tokenOf(owner) };
}

/**
 * Run the shown command after re-checking that the same process still holds
 * the same lock; then wait until the lock is free.
 */
export async function releaseLock(threadId, pid, token, ownPids = []) {
  const now = lockOwner(threadId, ownPids);
  if (now.status === 'free') return { status: 'free' };
  if (now.status !== 'owned') return { status: 'unavailable', reason: now.reason };
  if (now.pid !== Number(pid) || now.token !== token) return { status: 'changed', owner: now };
  await new Promise((resolve, reject) => execFile('kill', ['-TERM', String(now.pid)], (e) => (e ? reject(new Error(`kill failed: ${e.message}`)) : resolve())));
  for (let i = 0; i < 50; i += 1) {
    await new Promise((r) => setTimeout(r, 200));
    if (lockOwner(threadId, ownPids).status === 'free') return { status: 'released' };
  }
  return { status: 'unavailable', reason: 'The process was asked to exit but still holds the lock.' };
}
