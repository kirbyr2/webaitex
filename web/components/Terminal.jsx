// Sidebar Terminal: an interactive shell on the VPS that starts in the same
// working directory as Codex and Claude Code (the open repository, or the
// directory shown on the repository creation screen). Each repository keeps
// its shell until the page closes (update39).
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

function Shell({ cwd, shown, visible, onExit, command }) {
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
  return <div class="terminal-host" ref={host} hidden={!shown} />;
}

/** Whose shell is shown: a repository's (or an agent folder's) own, or the one of the folder browser, which goes along with the folder. */
const shellOf = (s) => (s.repo ? s.repo.path : '');

/** Kept mounted while hidden, so the shells survive switching sidebar panels and repositories. */
export function TerminalPanel({ visible }) {
  const cwd = useStore(terminalCwd);
  const id = useStore(shellOf);
  const command = useStore((s) => s.terminalCommand || null);
  const [shells, setShells] = useState({}); // id → { cwd, n: counts its shells, exited }
  const cur = shells[id];
  const start = (dir) => setShells((all) => ({ ...all, [id]: { cwd: dir, n: all[id] ? all[id].n + 1 : 0, exited: false } }));
  useEffect(() => { if (visible && cwd && (!cur || cur.cwd !== cwd)) start(cwd); }, [visible, cwd, id]);
  // A command for a shell that has ended starts a new one.
  useEffect(() => { if (command && cur && cur.exited && command.at !== lastCommand) start(cur.cwd); }, [command && command.at]);
  return (
    <>
      {!cur && visible && <div class="panel"><div class="panel-title">{t('Terminal')}</div><div class="panel-body pad muted">{t('Choose a folder or open a repository first.')}</div></div>}
      <div class="panel terminal-panel" hidden={!visible || !cur}>
        {cur && (
          <div class="panel-title">
            <span>{t('Terminal')}</span>
            <code class="terminal-cwd ellipsis" title={cur.cwd}>{cur.cwd}</code>
            <button class="btn icon tiny" title={t('New shell')} aria-label={t('New shell')} onClick={() => start(cwd || cur.cwd)}><IconRefresh size={14} /></button>
          </div>
        )}
        {Object.entries(shells).map(([k, x]) => (
          <Shell key={`${k}:${x.n}`} cwd={x.cwd} shown={k === id} visible={visible && k === id} command={k === id ? command : null}
            onExit={() => setShells((all) => (all[k] && all[k].n === x.n ? { ...all, [k]: { ...all[k], exited: true } } : all))} />
        ))}
        {cur && cur.exited && <div class="terminal-exited"><button class="btn small" onClick={() => start(cur.cwd)}>{t('Start a new shell')}</button></div>}
      </div>
    </>
  );
}
