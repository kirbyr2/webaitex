// Workbench layout: sidebar (activity row + panel, including chat) and the
// document area, resizable side by side or vertically; global shortcuts.
import { lastZone } from '../focuszone.js';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { visibleActivities, visibleAgents, activityIds, activityLayout, AGENT_IDS } from '../../shared/activity.js';
import { useStore, setState, getState } from '../store.js';
import { t } from '../i18n.js';
import { scheduleWorkspaceSave, findNote, activeTab, updateTab, toast, openPath, openDirectoryWorkspace, saveActivityLayout } from '../actions.js';
import { IconFiles, IconSearch, IconWarning, IconGpt, IconClaude, IconGit, IconSettings, IconTerminal, IconTrash, IconRecent } from './icons.jsx';
import { openContextMenu } from './ContextMenu.jsx';
import { RecentPanel } from '../repository-browser/RecentPanel.jsx';
import { matchesKey, keyBinding, settingsInUse } from '../prefs.js';
import { registerKeyAction, runKeyAction, availableActions } from '../keyactions.js';
import { noteKeyAction } from '../desktopmenu.js';
import { tabViewShortcut, returnSwapShortcut, undoShortcut } from '../shortcuts.js';
import { syncOpenTabs } from '../edithistory.js';
import { toggleSidebarPin, setSidebarAutoHide, toggleDocFullscreen, toggleFocus, setDocHidden } from '../layoutmodes.js';
import { RepoOverview } from './RepoOverview.jsx';
import { ExpandButton } from './ExpandButton.jsx';
import { keyLabel } from '../prefs.js';
import { ContextMenuHost } from './ContextMenu.jsx';
import { GestureTip } from './GestureTip.jsx';
import { TerminalPanel } from './Terminal.jsx';
import { FileTree } from './FilesPanel.jsx';
import { HomeBrowser } from '../repository-browser/HomeBrowser.jsx';
import { DesktopHome, nativeProjects } from './Projects.jsx';
import { ChoiceDialog } from '../repository-browser/transfer.jsx';
import { ShareDialog } from './ShareDialog.jsx';
import { SearchPanel, DiagnosticsPanel, GitPanel } from './Panels.jsx';
import { SettingsPanel } from './Settings.jsx';
import { AgentPanel } from './AgentPanel.jsx';
import { DocumentArea, reverseSync, forwardSync, syncMarkdown, syncHtml } from './DocumentArea.jsx';
import { viewerApis, editorApis } from '../panes.js';
import { agentName } from '../agentnames.js';
import { AgentIcon } from './AgentIcon.jsx';
import { hint } from '../hint.js';

const ACTIVITY_MIME = 'application/x-webaitex-activity';

/**
 * A narrow vertical strip flush against the sidebar's outer edge (the window
 * edge on its side): a click pins / auto-hides the sidebar; a drag (past a
 * small threshold) moves it to the other side.
 */
function SidebarEdgeStrip({ onMoveStart }) {
  const autoHide = useStore((s) => !!s.sidebarAutoHide);
  const swapped = useStore((s) => (s.sessionSwap != null ? s.sessionSwap : !!settingsInUse(s).swapPanels));
  const key = keyLabel(keyBinding('toggleSidebar'));
  const edge = swapped ? t('right') : t('left');
  const tip = autoHide
    ? `${t('Pin the sidebar')} (${key})\n${t('Drag: {a}', { a: t('move the sidebar to the other side') })}`
    : `${t('Hide the sidebar')} (${key})\n${t('It then appears when you hover the {edge} edge of the window.', { edge })}\n${t('Drag: {a}', { a: t('move the sidebar to the other side') })}`;
  return (
    <button class={`sidebar-edge-strip ${autoHide ? 'auto' : 'pinned'}`} data-action="sidebar-pin" {...hint(tip)} aria-label={autoHide ? t('Pin the sidebar') : t('Hide the sidebar')} aria-pressed={!autoHide}
      onPointerDown={(e) => { if (e.button === 0) onMoveStart(e, { onClick: toggleSidebarPin }); }}
      onClick={(e) => { if (e.detail === 0) toggleSidebarPin(); /* keyboard; pointer clicks come from the move gesture */ }}>
      <span class="strip-grip" aria-hidden="true" />
    </button>
  );
}

function ActivityBar({ onMoveStart }) {
  const visible = useStore((s) => visibleActivities(activityLayout(s)));
  const [drag, setDrag] = useState(null); // { id, at: insertion index | null, trash: bool }
  const scrollRef = useRef();
  const [overflow, setOverflow] = useState(false);
  // The row scrolls only when its icons overflow: recompute on resize and when the icon list changes.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    for (const c of el.children) ro.observe(c);
    return () => ro.disconnect();
  }, [visible.join(',')]);
  // A vertical mouse wheel scrolls the overflowing row sideways (down = right), without Shift.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return undefined;
    const wheel = (e) => {
      if (el.scrollWidth <= el.clientWidth + 1 || e.ctrlKey || e.metaKey) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return; // horizontal input already scrolls natively
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.clientWidth : 1;
      const before = el.scrollLeft;
      el.scrollLeft += e.deltaY * unit;
      if (el.scrollLeft !== before || (e.deltaY < 0 ? before > 0 : before < el.scrollWidth - el.clientWidth)) e.preventDefault();
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const activity = useStore((s) => s.activity || 'files');
  const repo = useStore((s) => s.repo);
  // Set once the Repositories screen shows a directory.
  const browserPath = useStore((s) => s.browserPath || null);
  const errorCount = useStore((s) => {
    const tab = (s.tabs || []).find((x) => x.id === s.activeTabId);
    if (tab && tab.type === 'paper') return ((s.paperStatus || {})[tab.root] || {}).errors || 0;
    return Object.values(s.paperStatus || {}).reduce((a, p) => a + (p.errors || 0), 0);
  });
  useStore((s) => JSON.stringify((s.settings || {}).agentAppearance || null)); // names and icons follow Settings
  const running = useStore((s) => Object.entries(s.chats || {}).filter(([, c]) => c && c.running).map(([k]) => k.split(':')[0]));
  const items = [
    { id: 'files', icon: <IconFiles size={20} />, label: t('Files') },
    { id: 'search', icon: <IconSearch size={20} />, label: t('Search'), needsRepo: true },
    { id: 'diagnostics', icon: <IconWarning size={20} />, label: t('Build Diagnostics'), badge: errorCount, needsRepo: true },
    { id: 'codex', icon: <AgentIcon agent="codex" size={20} />, label: agentName('codex'), needsRepo: true, busy: running.includes('codex') },
    { id: 'claude', icon: <AgentIcon agent="claude" size={20} />, label: agentName('claude'), needsRepo: true, busy: running.includes('claude') },
    { id: 'antigravity', icon: <AgentIcon agent="antigravity" size={20} />, label: agentName('antigravity'), needsRepo: true, busy: running.includes('antigravity') },
    { id: 'terminal', icon: <IconTerminal size={20} />, label: t('Terminal') },
    { id: 'git', icon: <IconGit size={20} />, label: t('Git'), needsRepo: true },
  ];
  const isAgent = (id) => AGENT_IDS.includes(id);
  const isDisabled = (it) => {
    if (!it.needsRepo) return false;
    if (!repo) return !(isAgent(it.id) && browserPath); // Repositories screen: agents work in the shown directory
    return repo.directoryOnly && !isAgent(it.id);
  };
  const onActivity = (it) => {
    // Only the New Git Repository form prefills a repository-creation request.
    if (!repo && isAgent(it.id)) { openDirectoryWorkspace(browserPath, it.id); return; }
    setState({ activity: it.id, ...(isAgent(it.id) ? { lastAgent: it.id } : {}) });
    scheduleWorkspaceSave();
  };
  const settingsItem = { id: 'settings', icon: <IconSettings size={20} />, label: t('Settings') };
  const home = !repo || repo.directoryOnly;
  // The repository picker (and a folder workspace) shows only the tools it can use.
  const shown = visible.map((id) => items.find((item) => item.id === id)).filter((it) => it && !(home && (it.id === 'files' || isDisabled(it))));
  // The Repositories screen's own panel: recently opened repositories and the folder tree.
  // Also in a folder workspace (an agent started from the picker): the same panel, so the
  // picker's folders stay at hand while the agent works in its own directory.
  if (home) shown.unshift({ id: 'recent', icon: <IconRecent size={20} />, label: t('Recently opened Git repositories'), fixed: true });

  // Drag an icon along the row to reorder it, or onto the trash to hide it.
  const insertionAt = (e) => {
    const icons = [...scrollRef.current.querySelectorAll('[data-activity]')];
    let at = icons.length;
    for (let i = 0; i < icons.length; i += 1) {
      const r = icons[i].getBoundingClientRect();
      if (e.clientX < r.left + r.width / 2) { at = i; break; }
    }
    return at;
  };
  const dropOnRow = (e) => {
    e.preventDefault();
    const id = e.dataTransfer.getData(ACTIVITY_MIME) || (drag && drag.id);
    const at = insertionAt(e);
    setDrag(null);
    if (!activityIds.includes(id)) return;
    // `at` counts the shown icons; hidden ones keep their places.
    const next = visible.filter((x) => x !== id);
    const after = shown.slice(at).map((it) => it.id).find((x) => x !== id);
    next.splice(after ? next.indexOf(after) : (() => { const last = shown.slice(0, at).map((it) => it.id).filter((x) => x !== id).pop(); return last ? next.indexOf(last) + 1 : 0; })(), 0, id);
    if (next.join(',') !== visible.join(',')) saveActivityLayout(next);
  };
  const hide = (id) => { setDrag(null); saveActivityLayout(visible.filter((x) => x !== id)); };
  const markerLeft = (() => {
    if (!drag || drag.at == null || !scrollRef.current) return null;
    const icons = [...scrollRef.current.querySelectorAll('[data-activity]')];
    const box = scrollRef.current.getBoundingClientRect();
    if (!icons.length) return 4;
    const r = drag.at < icons.length ? icons[drag.at].getBoundingClientRect() : icons[icons.length - 1].getBoundingClientRect();
    return (drag.at < icons.length ? r.left - 2 : r.right + 1) - box.left + scrollRef.current.scrollLeft;
  })();
  return (
    <div class={`activity-bar ${drag ? 'dragging-icon' : ''}`} role="tablist" {...hint(t('Drag to the other side: {a}', { a: t('swap the sidebar and the document') }))}
      onPointerDown={(e) => {
        // Empty background of the icon row (not an icon, the trash or the row's scrollbar) moves the sidebar.
        if (e.button !== 0 || window.innerWidth <= 760 || e.target.closest('button, .act-trash, .menu')) return;
        const sc = scrollRef.current;
        if (sc && sc.contains(e.target) && e.clientY > sc.getBoundingClientRect().top + sc.clientHeight) return;
        onMoveStart(e);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        // Settings → UI at the toolbar icon layout: in a repository, in repository mode (update24).
        const s = getState();
        const inRepo = !!(s.repo && s.repo.path && !s.repo.directoryOnly);
        openContextMenu(e, [{ label: t('Panel icon layout'), onClick: () => openSettingsAt('ui', 'activity-layout', { repoMode: inRepo }) }], { className: 'activity-context' });
      }}>
      <div class={`activity-scroll ${overflow ? 'overflowing' : ''}`} ref={scrollRef}
        onDragOver={(e) => { if (!e.dataTransfer.types.includes(ACTIVITY_MIME)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; const at = insertionAt(e); setDrag((d) => (d && d.at === at && !d.trash ? d : { ...(d || {}), at, trash: false })); }}
        onDrop={dropOnRow}>
        {shown.map((it) => (
          <button key={it.id} data-activity={it.id} role="tab" aria-selected={activity === it.id || (it.fixed && activity === 'files')} class={`act ${activity === it.id || (it.fixed && activity === 'files') ? 'on' : ''} ${it.id} ${drag && drag.id === it.id ? 'drag-src' : ''}`} title={it.label} disabled={isDisabled(it)}
            aria-label={it.label} onClick={() => onActivity(it)} draggable={!it.fixed}
            onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(ACTIVITY_MIME, it.id); setDrag({ id: it.id, at: null, trash: false }); }}
            onDragEnd={() => setDrag(null)}>
            {it.icon}
            {it.badge ? <span class="act-badge">{it.badge}</span> : null}
            {it.busy ? <span class="act-busy" /> : null}
          </button>
        ))}
        {markerLeft != null && <span class="act-insert" style={{ left: `${markerLeft}px` }} aria-hidden="true" />}
      </div>
      <button key="settings" role="tab" aria-selected={activity === 'settings'} class={`act settings ${activity === 'settings' ? 'on' : ''}`} title={settingsItem.label}
        aria-label={settingsItem.label} onClick={() => onActivity(settingsItem)}>{settingsItem.icon}</button>
      {drag && <div class={`act-trash ${drag.trash ? 'over' : ''}`} role="button" aria-label={t('Hide from toolbar')}
        onDragOver={(e) => { if (!e.dataTransfer.types.includes(ACTIVITY_MIME)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (!drag.trash) setDrag({ ...drag, trash: true, at: null }); }}
        onDragLeave={() => setDrag((d) => (d ? { ...d, trash: false } : d))}
        onDrop={(e) => { e.preventDefault(); hide(e.dataTransfer.getData(ACTIVITY_MIME) || drag.id); }}>
        <IconTrash size={16} /> {t('Hide from toolbar')}
      </div>}
    </div>
  );
}

/** Open Settings at a page (and scroll to a section). */
export function openSettingsAt(page, anchor = null, { repoMode = false } = {}) {
  const s = getState();
  const repo = repoMode && s.repo && s.repo.path && !s.repo.directoryOnly ? s.repo.path : null;
  setState({ activity: 'settings', settingsPage: page, settingsAnchor: anchor ? { id: anchor, at: Date.now() } : null, settingsRepoMode: repo ? { page, repo } : null });
}

function SidebarPanel() {
  const activity = useStore((s) => s.activity || 'files');
  const repo = useStore((s) => s.repo);
  if (activity === 'terminal') return null; // TerminalPanel stays mounted beside this
  if ((!repo || repo.directoryOnly) && (activity === 'recent' || activity === 'files')) return <RecentPanel />;
  if (!repo && activity !== 'settings') return <HomeTools />;
  switch (activity) {
    case 'files': return repo.directoryOnly ? <HomeTools /> : <FileTree />;
    case 'search': return <SearchPanel />;
    case 'diagnostics': return <DiagnosticsPanel />;
    case 'codex': return <AgentPanel key="codex" agent="codex" />;
    case 'claude': return <AgentPanel key="claude" agent="claude" />;
    case 'antigravity': return <AgentPanel key="antigravity" agent="antigravity" />;
    case 'git': return <GitPanel />;
    case 'settings': return <SettingsPanel />;
    default: return null;
  }
}

/**
 * The home screen's tool panel when no tool is selected: where agents and the
 * terminal start (the folder shown in the file browser), and how to open a
 * repository.
 */
function HomeTools() {
  const repo = useStore((s) => s.repo);
  const dir = useStore((s) => (s.repo && s.repo.directoryOnly ? s.repo.path : s.browserPath) || '');
  // The agents' buttons in the sidebar's order, without a hidden agent.
  const agents = useStore((s) => visibleAgents(activityLayout(s)).join(',')).split(',').filter(Boolean);
  return (
    <div class="panel home-tools">
      <div class="panel-title">{t('Repositories')}</div>
      <div class="panel-body pad">
        <p>{t('Choose a Git repository in the file browser and press Open, or create a new one.')}</p>
        <div class="section-label">{repo && repo.directoryOnly ? t('Agent working directory') : t('Shown folder')}</div>
        <code class="home-dir" title={dir}>{dir}</code>
        <p class="muted small">{t('Codex, Claude Code and the terminal start in this folder.')}</p>
        <div class="browser-actions">
          {agents.map((a) => (
            <button key={a} class="btn small" data-agent={a} disabled={!dir} onClick={() => {
              if (repo && repo.directoryOnly) setState({ activity: a, lastAgent: a });
              else openDirectoryWorkspace(dir, a);
            }}><AgentIcon agent={a} size={15} /> {agentName(a)}</button>
          ))}
          <button class="btn small" disabled={!dir} onClick={() => setState({ activity: 'terminal' })}><IconTerminal size={15} /> {t('Terminal')}</button>
        </div>
      </div>
    </div>
  );
}

/** Cmd/Ctrl+Option/Alt+J: from the full source editor jump to the PDF; otherwise open the full source. */
async function syncShortcut() {
  const tab = activeTab();
  if (!tab || (tab.type !== 'paper' && tab.type !== 'markdown' && tab.type !== 'html')) return;
  const el = document.activeElement;
  if (tab && tab.type === 'markdown') { syncMarkdown(tab); return; }
  if (tab && tab.type === 'html') { syncHtml(tab); return; }
  const inMainEditor = el && el.closest && el.closest('.tex-pane') && !el.closest('.quote-editor');
  if (inMainEditor) {
    const ed = editorApis.get(tab.id);
    const cur = ed?.current?.editor()?.cursor();
    if (cur) forwardSync(tab, tab.texFile || tab.root, cur.line, cur.column);
    return;
  }
  const inline = getState().focusedInlineEdit;
  if (inline && el && el.closest && el.closest('.quote-editor')) {
    updateTab(tab.id, { texFile: inline.file, view: tab.view === 'pdf' ? 'split' : tab.view, reveal: { file: inline.file, line: inline.line, at: Date.now() } });
    return;
  }
  const viewer = viewerApis.get(tab.id);
  const sel = viewer && viewer.current ? viewer.current.selection() : null;
  if (sel && sel.rects.length) {
    const r = sel.rects[0];
    reverseSync(tab, { page: r.page, x: r.x + 1, y: r.y + r.h / 2 });
    return;
  }
  // Fall back to the active note, if any.
  const s = getState();
  const note = findNote(s.activeNoteId, s);
  if (note && note.source) {
    updateTab(tab.id, { texFile: note.source.file, view: tab.view === 'pdf' ? 'split' : tab.view, reveal: { file: note.source.file, line: note.source.startLine, at: Date.now() } });
    return;
  }
  toast(t('Select a passage in the PDF first.'));
}

export function Workbench() {
  const layout = useStore((s) => s.layout || { sidebarSize: 400 });
  const repo = useStore((s) => s.repo);
  // The saved default side, unless swapped for this workspace session by dragging the sidebar.
  const swapped = useStore((s) => (s.sessionSwap != null ? s.sessionSwap : !!settingsInUse(s).swapPanels));
  const activity = useStore((s) => s.activity || 'files');
  const rootRef = useRef();
  const [moving, setMoving] = useState(null); // { target: bool } while the sidebar is dragged
  // Sidebar auto-hide: hovering the docking edge briefly reveals it as an overlay; it hides
  // again a moment after the pointer has left both the edge and the sidebar.
  const autoHide = useStore((s) => !!s.sidebarAutoHide);
  const peek = useStore((s) => !!s.sidebarPeek);
  const asideRef = useRef();
  useEffect(() => {
    if (!autoHide) return undefined;
    let showT = null;
    let hideT = null;
    const menuOpen = () => !!document.querySelector('.sidebar .menu, .menu.ctx, .context-menu');
    const onMove = (e) => {
      const r = rootRef.current && rootRef.current.getBoundingClientRect();
      if (!r) return;
      const right = rootRef.current.classList.contains('swapped');
      const atEdge = e.clientY >= r.top && e.clientY <= r.bottom && (right ? e.clientX >= r.right - 6 : e.clientX <= r.left + 6);
      const a = asideRef.current && asideRef.current.getBoundingClientRect();
      const peeking = getState().sidebarPeek;
      const inside = peeking && a && e.clientX >= a.left && e.clientX <= a.right && e.clientY >= a.top && e.clientY <= a.bottom;
      if (atEdge || inside || (peeking && menuOpen())) {
        clearTimeout(hideT); hideT = null;
        if (!peeking && atEdge && !showT) showT = setTimeout(() => { showT = null; setState({ sidebarPeek: true }); }, 180);
      } else {
        clearTimeout(showT); showT = null;
        if (peeking && !hideT) hideT = setTimeout(() => { hideT = null; if (!menuOpen()) setState({ sidebarPeek: false }); }, 450);
      }
    };
    const onOut = (e) => { if (!e.relatedTarget && getState().sidebarPeek && !hideT) { clearTimeout(showT); showT = null; hideT = setTimeout(() => { hideT = null; setState({ sidebarPeek: false }); }, 450); } };
    window.addEventListener('pointermove', onMove, true);
    document.addEventListener('mouseout', onOut);
    return () => { clearTimeout(showT); clearTimeout(hideT); window.removeEventListener('pointermove', onMove, true); document.removeEventListener('mouseout', onOut); setState({ sidebarPeek: false }); };
  }, [autoHide]);
  const docHidden = useStore((s) => !!s.docHidden) && !!repo && !repo.directoryOnly;
  // Undo histories follow the open document tabs (released with their tabs or the repository).
  const tabs = useStore((s) => s.tabs || []);
  useEffect(() => { syncOpenTabs(repo && repo.path, repo ? tabs : []); }, [repo && repo.path, tabs]);

  useEffect(() => {
    const onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const zone = lastZone();
      if (mod && !e.altKey && !e.shiftKey && (e.key === 'f' || e.key === 'F') && zone.kind !== 'chat') {
        if (findInDocument()) { e.preventDefault(); noteKeyAction('find'); }
      }
      // On a hovered or focused word of a Note quotation the shortcut belongs to that quotation (Edit code here).
      const onQuoteWord = !!document.querySelector('.note-quote[data-source=yes] .quote-word:hover')
        || !!(document.activeElement && document.activeElement.closest && document.activeElement.closest('.note-quote .quote-word'));
      // Print (fixed Mod+P): never the browser's print of the workbench; the tab prints itself when it can.
      if (!e.isComposing && matchesKey(e, 'Mod+P')) {
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat && runKeyAction('print')) noteKeyAction('print');
        return;
      }
      if (returnSwapShortcut(e)) return;
      if (undoShortcut(e)) return;
      // Sidebar pinning, document full screen, Focus and Open Settings: each chord acts once
      // (no repeats, not while composing), through the same entry as the desktop menu bar.
      for (const id of ['toggleSidebar', 'docFullscreen', 'focusMode', 'openSettings']) {
        if (e.isComposing || !matchesKey(e, keyBinding(id))) continue;
        if (!availableActions()[id]) continue;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) { noteKeyAction(id); runKeyAction(id); }
        return;
      }
      if (matchesKey(e, keyBinding('sync')) && !onQuoteWord) {
        e.preventDefault();
        syncShortcut();
      }
      // Esc in a Note's quote editor ends the editing (QuoteEditor.jsx); the popup stays.
      if (e.key === 'Escape' && getState().popupNoteId && !e.defaultPrevented && !(e.target && e.target.closest && e.target.closest('.quote-editor'))) setState({ popupNoteId: null });
      tabViewShortcut(e);
    };
    // Find (Mod+F, and Edit → Find in the desktop app): the last clicked document pane
    // (a pane of a split view) gets the find bar; elsewhere the Search panel opens.
    const findInDocument = () => {
      const zone = lastZone();
      const tab = (zone.tabId && (getState().tabs || []).find((x) => x.id === zone.tabId)) || activeTab();
      if (tab && ['paper', 'pdf', 'markdown', 'html', 'djvu'].includes(tab.type)) {
        window.dispatchEvent(new CustomEvent('webaitex:find', { detail: tab.id }));
        return true;
      }
      if (repo && !repo.directoryOnly) { setState({ activity: 'search' }); return true; }
      return false;
    };
    window.addEventListener('keydown', onKey, true);
    const off = [
      registerKeyAction('find', findInDocument),
      registerKeyAction('toggleSidebar', toggleSidebarPin),
      registerKeyAction('docFullscreen', toggleDocFullscreen),
      registerKeyAction('focusMode', toggleFocus),
      registerKeyAction('sync', syncShortcut),
      registerKeyAction('openSettings', () => setState({ activity: 'settings' })),
    ];
    return () => { window.removeEventListener('keydown', onKey, true); for (const f of off) f(); };
  }, [repo]);

  const size = layout.sidebarSize || 400;
  const startDrag = (e) => {
    e.preventDefault();
    const rect = rootRef.current.getBoundingClientRect();
    document.body.classList.add('dragging');
    const move = (ev) => {
      const v = swapped ? rect.right - ev.clientX : ev.clientX - rect.left;
      setState((s) => ({ layout: { ...s.layout, sidebarSize: Math.max(240, Math.min(rect.width - 240, v)) } }));
    };
    const up = () => { document.body.classList.remove('dragging'); window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); scheduleWorkspaceSave(); };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };

  // Drag the sidebar by the empty space of its icon row toward the opposite edge: a dashed outline
  // shows where it lands; dropping there swaps sidebar and document for this
  // workspace session. Esc or releasing elsewhere leaves both in place.
  const startMove = (e, { onClick = null } = {}) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    let target = false;
    let started = false;
    const over = (ev) => {
      const r = rootRef.current.getBoundingClientRect();
      // The opposite outer edge: past the middle of the workbench, on the side away from the sidebar.
      return swapped ? ev.clientX < r.left + r.width * 0.5 : ev.clientX > r.left + r.width * 0.5;
    };
    const move = (ev) => {
      if (!started && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      started = true;
      target = over(ev);
      setMoving({ target });
    };
    const finish = (commit) => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('keydown', key, true);
      document.body.classList.remove('dragging');
      setMoving(null);
      if (commit && started && target) setState({ sessionSwap: !swapped });
      else if (commit && !started && onClick) onClick(); // a click, not a drag
    };
    const up = () => finish(true);
    const key = (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); } };
    document.body.classList.add('dragging');
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('keydown', key, true);
  };

  return (
    <div class={`workbench ${swapped ? 'swapped' : ''} ${moving ? 'moving-sidebar' : ''} ${autoHide ? 'sidebar-auto' : ''} ${autoHide && peek ? 'sidebar-peek' : ''} ${docHidden ? 'doc-hidden' : ''}`} ref={rootRef}>
      <aside class="sidebar" ref={asideRef} style={{ width: `${size}px` }} aria-hidden={autoHide && !peek ? 'true' : undefined}>
        <SidebarEdgeStrip onMoveStart={startMove} />
        <ActivityBar onMoveStart={startMove} />
        <div class="sidebar-panel"><SidebarPanel /><TerminalPanel visible={activity === 'terminal'} /></div>
      </aside>
      {!autoHide && !docHidden && <div class="splitter h main-split" onMouseDown={startDrag} />}
      {(!docHidden || autoHide) && (
        <main class="main">{repo?.directoryOnly ? <HomeBrowser key={repo.path} workspace={repo} /> : repo ? (docHidden ? <RepoOverview /> : <DocumentArea />) : nativeProjects ? <DesktopHome /> : <HomeBrowser key="home" />}</main>
      )}
      {docHidden && (
        <ExpandButton />
      )}
      {moving && moving.target && <div class={`sidebar-drop-outline ${swapped ? 'left' : 'right'}`} style={{ width: `${size}px` }} aria-hidden="true" />}
      <ContextMenuHost />
      <GestureTip />
      <ChoiceDialog />
      <ShareDialog />
    </div>
  );
}
