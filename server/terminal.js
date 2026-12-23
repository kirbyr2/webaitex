// Interactive shells for the sidebar Terminal.
//
// A small Python helper owns the pseudo-terminal, so no native Node addon is
// needed. It relays bytes between its stdio and the PTY and applies window
// size changes received on file descriptor 3 ("rows cols\n" per change); to
// "front\n" there it answers 1 or 0 on descriptor 4: whether the shell itself
// is in the foreground, not a program it runs.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HttpError } from './files.js';

const HELPER = String.raw`
import os, pty, sys, select, struct, fcntl, termios, signal
rows, cols, shell = int(sys.argv[1]), int(sys.argv[2]), sys.argv[3]
pid, fd = pty.fork()
if pid == 0:
    os.execvp(shell, [shell, '-i'])
def size(r, c):
    try: fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack('HHHH', r, c, 0, 0))
    except OSError: pass
size(rows, cols)
buf = b''
def at_prompt():
    # The shell itself in the foreground: nothing it started holds the terminal.
    try: return os.tcgetpgrp(fd) == pid
    except OSError: return False
inputs = [0, fd, 3]
while True:
    try: ready, _, _ = select.select(inputs, [], [])
    except InterruptedError: continue
    if fd in ready:
        try: data = os.read(fd, 65536)
        except OSError: data = b''
        if not data: break
        os.write(1, data)
    if 0 in ready:
        data = os.read(0, 65536)
        if not data:
            os.kill(pid, signal.SIGHUP)
            inputs.remove(0)
        else:
            while data:
                n = os.write(fd, data)
                data = data[n:]
    if 3 in ready:
        data = os.read(3, 4096)
        if not data: inputs.remove(3)
        buf += data
        while b'\n' in buf:
            line, buf = buf.split(b'\n', 1)
            if line == b'front':
                os.write(4, b'1' if at_prompt() else b'0')
                continue
            try:
                r, c = (int(x) for x in line.split())
                size(r, c)
            except ValueError: pass
_, status = os.waitpid(pid, 0)
sys.exit(os.waitstatus_to_exitcode(status) & 255)
`;

const STARTUP_MS = 5000;
const terminals = new Set();
const clampSize = (n, lo, hi, d) => (Number.isInteger(n) && n >= lo && n <= hi ? n : d);

export function terminalDirectory(dir) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir)) throw new HttpError(400, 'An absolute starting directory is required');
  let real;
  try { real = fs.realpathSync(dir); } catch { throw new HttpError(404, 'Starting directory not found'); }
  if (!fs.statSync(real).isDirectory()) throw new HttpError(400, 'Not a directory');
  // Keep the path the agents were started with (it may be a symlink).
  return path.resolve(dir);
}

function userShell() {
  const candidates = [process.env.SHELL, (() => { try { return os.userInfo().shell; } catch { return null; } })(), '/bin/bash', '/bin/sh'];
  return candidates.find((s) => s && path.isAbsolute(s) && fs.existsSync(s));
}

/** Attach a new shell to a WebSocket. Output is binary; control messages are JSON. */
export function attachTerminal(ws, { cwd, rows, cols, sessionId }) {
  const dir = terminalDirectory(cwd);
  const shell = userShell();
  const proc = spawn('python3', ['-c', HELPER, String(clampSize(rows, 2, 500, 24)), String(clampSize(cols, 2, 1000, 80)), shell], {
    cwd: dir,
    env: { ...process.env, TERM: 'xterm-256color', COLORTERM: 'truecolor', PWD: dir, WEBAITEX_TERMINAL: '1' },
    stdio: ['pipe', 'pipe', 'pipe', 'pipe', 'pipe'],
  });
  const entry = { ws, proc, sessionId };
  terminals.add(entry);
  const close = () => {
    terminals.delete(entry);
    try { proc.stdin.end(); } catch { /* closed */ }
    try { proc.kill('SIGHUP'); } catch { /* exited */ }
  };
  proc.stdout.on('data', (d) => { if (ws.readyState === 1) ws.send(d, { binary: true }); });
  proc.stderr.on('data', (d) => { if (ws.readyState === 1) ws.send(d, { binary: true }); });
  proc.on('error', (e) => {
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'error', message: `Could not start the terminal: ${e.message}` }));
    ws.close();
  });
  proc.on('close', (code) => {
    terminals.delete(entry);
    if (ws.readyState === 1) { ws.send(JSON.stringify({ type: 'exit', code })); ws.close(1000, 'Shell exited'); }
  });
  // A command to type at the prompt, for the user to run with Enter: only while no program runs in the
  // terminal. A shell that has just started gets a moment (its startup files run programs too).
  const asked = [];
  proc.stdio[4].on('data', (d) => { for (const c of String(d)) { const f = asked.shift(); if (f) f(c === '1'); } });
  const atPrompt = () => new Promise((resolve) => { asked.push(resolve); proc.stdio[3].write('front\n'); });
  const started = Date.now();
  const typeAtPrompt = async (text, id) => {
    let free = await atPrompt();
    while (!free && Date.now() - started < STARTUP_MS && ws.readyState === 1) { await new Promise((r) => setTimeout(r, 150)); free = await atPrompt(); }
    if (free) proc.stdin.write(text.replace(/[\r\n]+/g, ' '));
    if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'typed', id, ok: free }));
  };
  for (const s of [proc.stdio[3], proc.stdio[4], proc.stdin]) s.on('error', () => { /* the shell ended */ });
  ws.on('message', (data, isBinary) => {
    if (isBinary) { proc.stdin.write(data); return; }
    let m; try { m = JSON.parse(String(data)); } catch { return; }
    if (m.type === 'input' && typeof m.data === 'string') proc.stdin.write(m.data);
    else if (m.type === 'type' && typeof m.text === 'string') typeAtPrompt(m.text, m.id);
    else if (m.type === 'resize') proc.stdio[3].write(`${clampSize(m.rows, 2, 500, 24)} ${clampSize(m.cols, 2, 1000, 80)}\n`);
  });
  ws.on('close', close);
  ws.send(JSON.stringify({ type: 'ready', cwd: dir, shell }));
  return entry;
}

/** Close the shells of revoked browser sessions. */
export function closeTerminals(sessionIds) {
  for (const t of [...terminals]) {
    if (!sessionIds || sessionIds.includes(t.sessionId)) {
      try { t.ws.close(4401, 'Session revoked'); } catch { /* closed */ }
      try { t.proc.kill('SIGHUP'); } catch { /* exited */ }
      terminals.delete(t);
    }
  }
}
