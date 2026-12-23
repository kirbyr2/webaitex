// Sidebar Terminal: an interactive shell on the VPS that starts in the same
// working directory as Codex and Claude Code (the open repository, or the
// directory shown on the repository creation screen).
import { useEffect, useRef, useState } from 'preact/hooks';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { useStore } from '../store.js';
import { t } from '../i18n.js';
import { toast } from '../actions.js';
import { IconRefresh } from './icons.jsx';
import { terminalTheme, onSchemeChange } from '../colorscheme.js';

/** The directory new shells start in for the current workspace. */
export function terminalCwd(s) {
  if (s.repo) return s.repo.path;
  return s.browserPath || (s.terminalCommand && s.serverInfo && s.serverInfo.home) || null;
}

let lastCommand = 0; // the last command handed to a shell (terminalCommand.at)

function Shell({ cwd, visible, onExit, command }) {
  const host = useRef();
  const term = useRef(null);
  const fit = useRef(null);
  const ws = useRef(null);
  const sendRef = useRef(null);
  const pendingCommand = useRef(null);
  useEffect(() => {
    // Each command once, also when the shell is replaced (another folder); an ended shell leaves it to the next.
    if (!command || command.at === lastCommand || (ws.current && ws.current.readyState > 1)) return;
    lastCommand = command.at;
    // run: false types the command at the prompt for the user to read and run with Enter, unless a program runs there.
    const m = command.run === false ? { type: 'type', text: command.text, id: command.at } : { type: 'input', data: `${command.text}\r` };
    if (ws.current && ws.current.readyState === 1) sendRef.current(m);
    else pendingCommand.current = m;
  }, [command && command.at]);
  useEffect(() => {
    // The theme's terminal colors (light or dark with the device), switched live.
    const x = new Terminal({
      cursorBlink: true, fontSize: 13, scrollback: 5000, convertEol: false,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      theme: terminalTheme(),
    });
    const offScheme = onSchemeChange(() => { x.options.theme = terminalTheme(); });
    const f = new FitAddon();
    x.loadAddon(f);
    x.open(host.current);
    term.current = x;
    fit.current = f;
    try { f.fit(); } catch { /* hidden */ }
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sock = new WebSocket(`${proto}//${location.host}/ws/terminal?${new URLSearchParams({ cwd, rows: x.rows, cols: x.cols })}`);
    sock.binaryType = 'arraybuffer';
    ws.current = sock;
    const send = (m) => { if (sock.readyState === 1) sock.send(JSON.stringify(m)); };
    sendRef.current = send;
    sock.addEventListener('open', () => {
      // A command handed over before the shell connected (an agent sign-in, or an install command to type).
      const m = pendingCommand.current;
      if (m) { pendingCommand.current = null; setTimeout(() => send(m), 300); }
    });
    sock.onmessage = (e) => {
      if (typeof e.data !== 'string') { x.write(new Uint8Array(e.data)); return; }
      let m; try { m = JSON.parse(e.data); } catch { return; }
      if (m.type === 'exit') { x.write(`\r\n\x1b[2m[${t('Shell exited')}${m.code ? ` (${m.code})` : ''}]\x1b[0m\r\n`); onExit(); }
      if (m.type === 'typed' && !m.ok) toast(t('A program is running in the Terminal, so nothing was typed. Click again once it ends.'), 'info', 8000);
      if (m.type === 'error') x.write(`\r\n\x1b[31m${m.message}\x1b[0m\r\n`);
    };
    sock.onclose = (e) => { if (e.code !== 1000) { x.write(`\r\n\x1b[2m[${t('Terminal disconnected')}]\x1b[0m\r\n`); onExit(); } };
    const input = x.onData((data) => send({ type: 'input', data }));
    const resize = x.onResize(({ rows, cols }) => send({ type: 'resize', rows, cols }));
    const ro = new ResizeObserver(() => { if (host.current && host.current.offsetParent) { try { f.fit(); } catch { /* hidden */ } } });
    ro.observe(host.current);
    return () => { offScheme(); ro.disconnect(); input.dispose(); resize.dispose(); try { sock.close(1000); } catch { /* closed */ } x.dispose(); };
  }, [cwd]);
  useEffect(() => {
    if (!visible) return;
    requestAnimationFrame(() => { try { fit.current?.fit(); } catch { /* hidden */ } term.current?.focus(); });
  }, [visible]);
  return <div class="terminal-host" ref={host} />;
}

/** Kept mounted while hidden so the shell survives switching sidebar panels. */
export function TerminalPanel({ visible }) {
  const cwd = useStore(terminalCwd);
  const command = useStore((s) => s.terminalCommand || null);
  const [generation, setGeneration] = useState(0);
  const [exited, setExited] = useState(false);
  const [started, setStarted] = useState(null);
  useEffect(() => { if (visible && cwd && started !== cwd) { setStarted(cwd); setExited(false); } }, [visible, cwd]);
  // A command for a shell that has ended starts a new one.
  useEffect(() => { if (command && exited && command.at !== lastCommand) { setExited(false); setGeneration((g) => g + 1); } }, [command && command.at]);
  if (!started) return visible ? <div class="panel"><div class="panel-title">{t('Terminal')}</div><div class="panel-body pad muted">{t('Choose a folder or open a repository first.')}</div></div> : null;
  return (
    <div class="panel terminal-panel" hidden={!visible}>
      <div class="panel-title">
        <span>{t('Terminal')}</span>
        <code class="terminal-cwd ellipsis" title={started}>{started}</code>
        <button class="btn icon tiny" title={t('New shell')} aria-label={t('New shell')} onClick={() => { setExited(false); setStarted(cwd || started); setGeneration((g) => g + 1); }}><IconRefresh size={14} /></button>
      </div>
      <Shell key={`${started}:${generation}`} cwd={started} visible={visible} command={command} onExit={() => setExited(true)} />
      {exited && <div class="terminal-exited"><button class="btn small" onClick={() => { setExited(false); setGeneration((g) => g + 1); }}>{t('Start a new shell')}</button></div>}
    </div>
  );
}
